import path from "node:path";
import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { defaultConfig, loadConfig } from "../project/config.js";
import {
  applyGeminiRequestPolicy,
  applyGeminiServiceTier,
  directServiceTierHeaders,
  geminiRequestRoute,
  vertexServiceTierHeaders,
  type GeminiRequestPolicy,
} from "../project/gemini-request.js";
import { applyGeminiSafetySettings, isGeminiModelId } from "../project/gemini-safety.js";
import { writeWriterLog } from "../project/logs.js";
import { loadSessionState } from "../project/session.js";
import { selectWriterHistory, serializedChars } from "../prompt/history.js";
import { loadLedger, loadSpec, ledgerPathFor, loadLedgerBeatCheckpoint } from "../workflow/spec.js";

export const writerContextType = "pi-creative-writing-context";

const diagnostics = new Map<string, Record<string, unknown>>();
const key = (ctx: ExtensionContext) =>
  `${ctx.cwd}\0${ctx.sessionManager?.getSessionId() ?? "default"}`;
export const getConversationDiagnostics = (ctx: ExtensionContext) => diagnostics.get(key(ctx));

async function workingContext(root: string) {
  const [state, config] = await Promise.all([loadSessionState(root), loadConfig(root)]);
  if (!state.activeSpec || !config.conversation.enabled) return undefined;
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  const beat =
    state.polish?.beat ??
    state.correction?.beat ??
    (ledger.activeBeat === null ? undefined : ledger.activeBeat + 1);
  const checkpoint = beat ? await loadLedgerBeatCheckpoint(ledger.path, beat - 1) : undefined;
  return {
    config,
    text: JSON.stringify({
      spec: state.activeSpec,
      target: path.relative(root, spec.target),
      beat: beat ?? null,
      state: beat ? ledger.states[beat - 1] : "all beats passed",
      executionScope: state.executionScope,
      polish: state.polish && { beat: state.polish.beat, instruction: state.polish.instruction },
      lineEdit: state.lineEdit && {
        instruction: state.lineEdit.instruction,
        currentBeat: state.lineEdit.currentBeat,
      },
      correction: state.correction && {
        beat: state.correction.beat,
        instruction: state.correction.instruction,
      },
      checkpoint,
    }),
  };
}

function stop(ctx: ExtensionContext, error: unknown) {
  const message = `Writer context stopped this request: ${(error as Error).message}`;
  // Pi catches extension exceptions and otherwise proceeds with the original context. Abort
  // explicitly rather than throwing from the hook and accidentally sending the full transcript.
  ctx.abort();
  ctx.ui.notify(message, "error");
  diagnostics.set(key(ctx), { ...diagnostics.get(key(ctx)), blocked: true, error: message });
}

export function registerConversationHooks(pi: ExtensionAPI): void {
  pi.on("session_before_compact", async (event, ctx) => {
    if (event.reason === "manual") return;
    try {
      const state = await loadSessionState(ctx.cwd);
      if (state.activeSpec && (await loadConfig(ctx.cwd)).conversation.enabled) {
        // Automatic summarization otherwise sends the unfiltered transcript through a
        // separate model request, defeating the bounded foreground context policy.
        return { cancel: true };
      }
    } catch (error) {
      stop(ctx, error);
      return { cancel: true };
    }
  });
  pi.on("context", async (event, ctx) => {
    const withoutWriterContexts = event.messages.filter(
      (message) => !(message.role === "custom" && message.customType === writerContextType),
    );
    const latestWriterContext = event.messages.findLastIndex(
      (message) => message.role === "custom" && message.customType === writerContextType,
    );
    const messages = event.messages.filter(
      (message, index) =>
        !(message.role === "custom" && message.customType === writerContextType) ||
        index === latestWriterContext,
    );
    try {
      const working = await workingContext(ctx.cwd);
      if (!working) {
        diagnostics.delete(key(ctx));
        ctx.ui.setStatus("writer-context", undefined);
        return withoutWriterContexts.length === event.messages.length
          ? undefined
          : { messages: withoutWriterContexts };
      }
      const selected = selectWriterHistory(messages, working.config.conversation, working.text);
      diagnostics.set(key(ctx), {
        beforeChars: selected.beforeChars,
        afterChars: selected.afterChars,
        omittedMessages: selected.omittedMessages,
        authorDirections: selected.authorDirections,
        pinnedAuthorNotes: working.config.conversation.authorNotes,
        historyLimit: working.config.conversation.maxHistoryChars,
        requestLimit: working.config.conversation.maxRequestChars,
        blocked: false,
      });
      ctx.ui.setStatus(
        "writer-context",
        `Writer context · ${selected.afterChars.toLocaleString()} chars · ${selected.omittedMessages} messages omitted`,
      );
      return { messages: selected.messages };
    } catch (error) {
      stop(ctx, error);
      return { messages: [] };
    }
  });

  pi.on("before_provider_headers", async (event, ctx) => {
    const provider = ctx.model?.provider;
    if ((provider !== "google-vertex" && provider !== "google") || !isGeminiModelId(ctx.model?.id))
      return;
    let policy: GeminiRequestPolicy = defaultConfig.provider.gemini;
    try {
      policy = (await loadConfig(ctx.cwd)).provider.gemini;
    } catch {
      policy = defaultConfig.provider.gemini;
    }
    const headers =
      provider === "google-vertex"
        ? vertexServiceTierHeaders(policy.serviceTier)
        : directServiceTierHeaders(policy.serviceTier);
    if (!headers) return;
    for (const [name, value] of Object.entries(headers)) {
      const present = Object.keys(event.headers).some(
        (existing) => existing.toLowerCase() === name.toLowerCase(),
      );
      if (!present) event.headers[name] = value;
    }
  });

  pi.on("before_provider_request", async (event, ctx) => {
    let policy: GeminiRequestPolicy = defaultConfig.provider.gemini;
    try {
      policy = (await loadConfig(ctx.cwd)).provider.gemini;
    } catch {
      policy = defaultConfig.provider.gemini;
    }
    const provider = ctx.model?.provider;
    const payload = applyGeminiRequestPolicy(event.payload, policy, provider);
    let logLevel = defaultConfig.logs.level;
    try {
      logLevel = (await loadConfig(ctx.cwd)).logs.level;
    } catch {
      // Config errors surface through the writer context flow below.
    }
    try {
      const state = await loadSessionState(ctx.cwd);
      if (!state.activeSpec) return payload === event.payload ? undefined : payload;
      const config = await loadConfig(ctx.cwd);
      logLevel = config.logs.level;
      if (!config.conversation.enabled) return payload === event.payload ? undefined : payload;
      const payloadChars = serializedChars(payload);
      const route = geminiRequestRoute(event.payload, provider);
      diagnostics.set(key(ctx), {
        ...diagnostics.get(key(ctx)),
        payloadChars,
        estimatedPayloadTokens: Math.ceil(payloadChars / 4),
        requestLimit: config.conversation.maxRequestChars,
        geminiRoute: route,
        geminiSafetyThreshold: policy.safety.enabled ? policy.safety.threshold : "inherit",
        geminiSafetyApplied:
          applyGeminiSafetySettings(event.payload, policy.safety, provider) !== event.payload,
        geminiServiceTier: policy.serviceTier,
        geminiOpenrouterServiceTier: policy.openrouterServiceTier,
        geminiServiceTierApplied:
          applyGeminiServiceTier(
            event.payload,
            route === "openrouter" ? policy.openrouterServiceTier : policy.serviceTier,
            provider,
          ) !== event.payload,
      });
      void writeWriterLog(ctx.cwd, logLevel, {
        event: "request",
        severity: "info",
        fields: {
          kind: "conversation",
          route,
          model: provider && ctx.model ? `${provider}/${ctx.model.id}` : undefined,
        },
        payload,
      });
      if (payloadChars > config.conversation.maxRequestChars) {
        const error = new Error(
          `Serialized provider request is ${payloadChars} characters, above conversation.max_request_chars (${config.conversation.maxRequestChars}). Inspect /writer context status; reduce current input, system assets, or tool output, or explicitly raise the budget.`,
        );
        await writeWriterLog(ctx.cwd, logLevel, {
          event: "request-guard",
          severity: "error",
          fields: {
            route,
            model: provider && ctx.model ? `${provider}/${ctx.model.id}` : undefined,
            payloadChars,
            limit: config.conversation.maxRequestChars,
          },
          error: error.message,
          payload,
        });
        throw error;
      }
    } catch (error) {
      stop(ctx, error);
      return;
    }
    return payload === event.payload ? undefined : payload;
  });

  pi.on("message_end", async (event, ctx) => {
    const message = event.message;
    if (message?.role !== "assistant" || message.stopReason !== "error") return;
    let logLevel = defaultConfig.logs.level;
    try {
      logLevel = (await loadConfig(ctx.cwd)).logs.level;
    } catch {
      return;
    }
    await writeWriterLog(ctx.cwd, logLevel, {
      event: "stream-error",
      severity: "error",
      fields: {
        model: `${message.provider}/${message.model}`,
        rawStopReason: message.rawStopReason ?? null,
        responseId: message.responseId ?? null,
      },
      error: message.errorMessage,
      usage: message.usage
        ? {
            input: message.usage.input + message.usage.cacheRead + message.usage.cacheWrite,
            output: message.usage.output,
            total: message.usage.totalTokens,
          }
        : undefined,
    });
  });
}

import { createHash } from "node:crypto";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { beatCalloutGrammar } from "../workflow/markers.js";
import { replaceActiveBeat } from "../workflow/draft.js";
import {
  acceptActiveBeat,
  commitActiveBeat,
  openActiveBeat,
  validateActiveBeat,
} from "../workflow/beat-transaction.js";
import { invalidateBeatVerification, transitionLedgerBeat } from "../workflow/spec.js";
import { isolatedGeminiRequestOptions } from "../project/gemini-request.js";
import { writeWriterLog } from "../project/logs.js";
import { loadActiveTransaction } from "../workflow/transaction.js";
import { recordBeatContinuity } from "../timeline/continuity.js";
import {
  isRefusalError,
  parseBeatCandidate,
  refusalErrorPrefix,
  writerSubmitBeatTool,
} from "./candidate.js";
import { buildExecutionPrompt } from "./prompt.js";
import {
  type WriterBeatCandidate,
  type WriterExecutionAttempt,
  type WriterExecutionResult,
} from "./types.js";

type ExecutionModel = NonNullable<ExtensionContext["model"]>;

function sessionId(root: string, spec: string): string {
  return `writer-${createHash("sha256").update(`${root}\0${spec}`).digest("hex").slice(0, 24)}`;
}

function priorOutput(
  response: Awaited<ReturnType<ExtensionContext["modelRegistry"]["complete"]>>,
): string {
  return response.content
    .map((item) =>
      item.type === "text"
        ? item.text
        : item.type === "toolCall"
          ? JSON.stringify({ name: item.name, arguments: item.arguments })
          : "",
    )
    .filter(Boolean)
    .join("\n");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Writer execution cancelled.", "AbortError");
}

async function persistCandidate(root: string, candidate: WriterBeatCandidate, signal: AbortSignal) {
  throwIfAborted(signal);
  let transaction = await loadActiveTransaction(root);
  const state = transaction.ledger.states[transaction.beatIndex];
  if (state === "validating" || state === "blocked")
    await invalidateBeatVerification(transaction.ledger.path, transaction.beatIndex);
  await replaceActiveBeat(
    root,
    transaction.spec.target,
    transaction.beatIndex,
    candidate.prose,
    { location: candidate.location, time: candidate.time },
    transaction.config.manuscript.template,
    beatCalloutGrammar(transaction.config),
  );
  const validation = await validateActiveBeat(root);
  if (!validation.validation.ok) return validation.validation;
  throwIfAborted(signal);
  transaction = await loadActiveTransaction(root);
  for (const item of candidate.evidence.sort((left, right) => left.criterion - right.criterion)) {
    throwIfAborted(signal);
    await acceptActiveBeat(root, item.criterion, item.evidence);
  }
  if (transaction.config.continuity.requireOnCommit && candidate.continuity) {
    throwIfAborted(signal);
    await recordBeatContinuity({
      root,
      config: transaction.config,
      target: transaction.spec.target,
      beatIndex: transaction.beatIndex,
      input: candidate.continuity,
    });
  }
  return validation.validation;
}

async function blockValidatingBeat(root: string): Promise<void> {
  const transaction = await loadActiveTransaction(root);
  if (transaction.ledger.states[transaction.beatIndex] === "validating")
    await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "blocked");
}

export async function executeActiveBeat(options: {
  ctx: ExtensionContext;
  model: ExecutionModel;
  signal: AbortSignal;
  onAttempt: (attempt: WriterExecutionAttempt, omittedSources: string[]) => Promise<void>;
}): Promise<WriterExecutionResult> {
  let transaction = await loadActiveTransaction(options.ctx.cwd);
  if (transaction.ledger.states[transaction.beatIndex] === "pending")
    await openActiveBeat(options.ctx.cwd);
  transaction = await loadActiveTransaction(options.ctx.cwd);
  const beat = transaction.beatIndex + 1;
  const attempts = 1 + transaction.config.execution.repairAttempts;
  const logLevel = transaction.config.logs.level;
  const logModel = `${options.model.provider}/${options.model.id}`;
  let repair: { diagnostics: string[]; priorOutput?: string } | undefined;
  let overInputBudget = false;
  const logAttempt = async (attempt: WriterExecutionAttempt, payload?: unknown): Promise<void> => {
    await writeWriterLog(options.ctx.cwd, logLevel, {
      event: "execution-attempt",
      severity: attempt.outcome === "candidate" ? "info" : "error",
      fields: {
        beat: attempt.beat,
        attempt: attempt.attempt,
        outcome: attempt.outcome,
        model: logModel,
      },
      error: attempt.error,
      usage: attempt.usage
        ? {
            input: attempt.usage.input + attempt.usage.cacheRead + attempt.usage.cacheWrite,
            output: attempt.usage.output,
            total: attempt.usage.totalTokens,
          }
        : undefined,
      payload,
    });
  };
  for (let index = 0; index < attempts; index++) {
    throwIfAborted(options.signal);
    const prompt = await buildExecutionPrompt(options.ctx.cwd, repair);
    const maxOutputTokens = Math.min(prompt.maxOutputTokens, options.model.maxTokens);
    let response;
    const isolated = isolatedGeminiRequestOptions(
      options.model.provider,
      transaction.config.provider.gemini,
    );
    try {
      response = await options.ctx.modelRegistry.complete(
        options.model,
        {
          systemPrompt: prompt.systemPrompt,
          messages: [{ role: "user", content: prompt.userPrompt, timestamp: Date.now() }],
          tools: [writerSubmitBeatTool],
        },
        {
          signal: options.signal,
          maxTokens: maxOutputTokens,
          toolChoice: "auto",
          cacheRetention: "short",
          sessionId: sessionId(options.ctx.cwd, transaction.spec.path),
          onPayload: (payload: unknown) => {
            const next = isolated.onPayload(payload);
            void writeWriterLog(options.ctx.cwd, logLevel, {
              event: "request",
              severity: "info",
              fields: { kind: "execution", beat, model: logModel },
              payload: next,
            });
            return next;
          },
          ...(isolated.headers ? { headers: isolated.headers } : {}),
        },
      );
    } catch (error) {
      const attempt: WriterExecutionAttempt = {
        beat,
        attempt: index + 1,
        estimatedInputTokens: prompt.estimatedInputTokens,
        maxOutputTokens,
        outcome: "error",
        error: (error as Error).message,
      };
      await options.onAttempt(attempt, prompt.omittedSources);
      await logAttempt(attempt);
      throw error;
    }
    overInputBudget ||=
      response.usage.input + response.usage.cacheRead + response.usage.cacheWrite >
      transaction.config.execution.maxEstimatedInputTokens;
    if (response.stopReason === "error" || response.stopReason === "aborted") {
      const message = response.errorMessage ?? `Writer generation ${response.stopReason}.`;
      const attempt: WriterExecutionAttempt = {
        beat,
        attempt: index + 1,
        estimatedInputTokens: prompt.estimatedInputTokens,
        maxOutputTokens,
        usage: response.usage,
        outcome: "error",
        error: message,
      };
      await options.onAttempt(attempt, prompt.omittedSources);
      await logAttempt(attempt, response);
      throw new Error(message);
    }
    let candidate;
    try {
      candidate = parseBeatCandidate(
        response,
        prompt.criteria.length,
        transaction.config.continuity.requireOnCommit,
      );
    } catch (error) {
      const message = (error as Error).message;
      const refused = isRefusalError(error);
      const attempt: WriterExecutionAttempt = {
        beat,
        attempt: index + 1,
        estimatedInputTokens: prompt.estimatedInputTokens,
        maxOutputTokens,
        usage: response.usage,
        outcome: refused ? "refused" : "invalid-output",
        error: message,
      };
      await options.onAttempt(attempt, prompt.omittedSources);
      await logAttempt(attempt, response);
      repair = { diagnostics: [message], priorOutput: priorOutput(response) };
      if (index + 1 === attempts) {
        await blockValidatingBeat(options.ctx.cwd);
        throw new Error(
          refused
            ? `Beat ${beat} was refused by the model: ${message.slice(refusalErrorPrefix.length + 2, refusalErrorPrefix.length + 202)}`
            : `Beat ${beat} produced invalid structured output: ${message}`,
        );
      }
      continue;
    }
    let validation;
    try {
      validation = await persistCandidate(options.ctx.cwd, candidate, options.signal);
    } catch (error) {
      await options.onAttempt(
        {
          beat,
          attempt: index + 1,
          estimatedInputTokens: prompt.estimatedInputTokens,
          maxOutputTokens,
          usage: response.usage,
          outcome: "error",
          error: (error as Error).message,
        },
        prompt.omittedSources,
      );
      throw error;
    }
    if (!validation.ok) {
      const diagnostics = [...validation.errors, ...validation.warnings];
      const attempt: WriterExecutionAttempt = {
        beat,
        attempt: index + 1,
        estimatedInputTokens: prompt.estimatedInputTokens,
        maxOutputTokens,
        usage: response.usage,
        outcome: "validation-failed",
        error: diagnostics.join(" | ") || validation.status,
      };
      await options.onAttempt(attempt, prompt.omittedSources);
      await logAttempt(attempt);
      repair = { diagnostics };
      if (index + 1 === attempts) {
        await blockValidatingBeat(options.ctx.cwd);
        throw new Error(`Beat ${beat} failed mechanical validation: ${diagnostics.join(" | ")}`);
      }
      continue;
    }
    const successAttempt: WriterExecutionAttempt = {
      beat,
      attempt: index + 1,
      estimatedInputTokens: prompt.estimatedInputTokens,
      maxOutputTokens,
      usage: response.usage,
      outcome: "candidate",
    };
    await options.onAttempt(successAttempt, prompt.omittedSources);
    await logAttempt(successAttempt);
    throwIfAborted(options.signal);
    const committed = await commitActiveBeat(options.ctx.cwd);
    return { beat, complete: committed.complete, repaired: index > 0, overInputBudget };
  }
  throw new Error(`Beat ${beat} exhausted its execution attempts.`);
}

import { createHash } from "node:crypto";
import { access, appendFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Context,
  type Model,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { WriterExecutionController } from "../../src/execution/controller.js";
import { loadExecutionManifest } from "../../src/execution/manifest.js";
import { loadLedger } from "../../src/workflow/spec.js";

export interface LlamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  contextWindow: number;
  maxTokens: number;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  repeatPenalty: number;
  thinkingBudgetTokens: number;
  maxPromptGrowthRatio: number;
  maxPromptGrowthTokens: number;
}

interface OpenAIResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string | Record<string, unknown> };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  timings?: Record<string, number>;
}

interface ProviderTrace {
  call: number;
  beat: number;
  repair: boolean;
  startedAt: string;
  latencyMs: number;
  systemHash: string;
  schemaHash: string;
  systemChars: number;
  userChars: number;
  requestChars: number;
  estimatedInputTokens: number;
  providerPromptTokens: number;
  providerCachedTokens: number;
  providerOutputTokens: number;
  providerTotalTokens: number;
  reasoningChars: number;
  maxOutputTokens: number;
  messageCount: number;
  toolCount: number;
  finishReason: string;
  sessionId: string | null;
  timings?: Record<string, number>;
}

function csvCell(value: string | number | boolean): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function usageCsv(traces: ProviderTrace[]): string {
  return [
    [
      "call",
      "beat",
      "repair",
      "prompt_tokens",
      "cached_tokens",
      "uncached_input_tokens",
      "output_tokens",
      "total_tokens",
      "latency_ms",
      "finish_reason",
    ].join(","),
    ...traces.map((trace) =>
      [
        trace.call,
        trace.beat,
        trace.repair,
        trace.providerPromptTokens,
        trace.providerCachedTokens,
        Math.max(0, trace.providerPromptTokens - trace.providerCachedTokens),
        trace.providerOutputTokens,
        trace.providerTotalTokens,
        trace.latencyMs,
        trace.finishReason,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");
}

const integrationRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(integrationRoot, "../..");
const runsRoot = path.join(integrationRoot, ".runs");
const totalBeats = 8;
const hash = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function messageText(context: Context): string {
  const message = context.messages[0];
  invariant(message?.role === "user", "Writer execution must send exactly one user request.");
  invariant(typeof message.content === "string", "Integration runner only accepts text prompts.");
  return message.content;
}

export function configuredValidator(): string {
  return (
    process.env.STORY_SPEC_VALIDATOR ??
    path.resolve(repositoryRoot, "../silly-agents/skills/story-spec/scripts/validate_beat.py")
  );
}

export async function readConfiguration(): Promise<LlamaConfig> {
  return JSON.parse(
    await readFile(path.join(integrationRoot, "config", "llama.cpp.json"), "utf8"),
  ) as LlamaConfig;
}

export async function prepareWorkspace(validator: string): Promise<string> {
  await mkdir(runsRoot, { recursive: true });
  const workspace = path.join(runsRoot, timestampSlug());
  await mkdir(workspace);
  await Promise.all(
    ["lore", "scenes", "spec", "config"].map((directory) =>
      cp(path.join(integrationRoot, directory), path.join(workspace, directory), {
        recursive: true,
      }),
    ),
  );
  await Promise.all([
    mkdir(path.join(workspace, ".pi"), { recursive: true }),
    mkdir(path.join(workspace, ".writer"), { recursive: true }),
  ]);
  const template = await readFile(path.join(workspace, "config", "writer.yaml"), "utf8");
  await Promise.all([
    writeFile(
      path.join(workspace, ".pi", "writer.yaml"),
      template.replace("__STORY_SPEC_VALIDATOR__", JSON.stringify(validator)),
      "utf8",
    ),
    writeFile(
      path.join(workspace, ".writer", "session.json"),
      `${JSON.stringify({ activeSpec: "spec/01.1-10-Spec.md", mode: "draft" }, null, 2)}\n`,
      "utf8",
    ),
  ]);
  return workspace;
}

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok)
    throw new Error(`${url} returned HTTP ${response.status}: ${await response.text()}`);
  return response.json();
}

async function fetchMetrics(baseUrl: string): Promise<string> {
  try {
    const response = await fetch(`${baseUrl}/metrics`, { signal: AbortSignal.timeout(5_000) });
    return response.ok ? await response.text() : `HTTP ${response.status}\n`;
  } catch (error) {
    return `Metrics unavailable: ${(error as Error).message}\n`;
  }
}

function discoverModel(payload: unknown): string {
  const data = (payload as { data?: Array<{ id?: unknown }> }).data;
  const id = data?.[0]?.id;
  invariant(typeof id === "string" && id.length > 0, "llama.cpp /v1/models returned no model id.");
  return id;
}

export function modelDefinition(config: LlamaConfig, modelId: string): Model<"openai-completions"> {
  return {
    id: modelId,
    name: path.basename(modelId),
    api: "openai-completions",
    provider: "llama.cpp",
    baseUrl: `${config.baseUrl}/v1`,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: config.contextWindow,
    maxTokens: config.maxTokens,
  };
}

function contentFromResponse(response: OpenAIResponse): AssistantMessage["content"] {
  const message = response.choices?.[0]?.message;
  invariant(message, "llama.cpp returned no assistant message.");
  const content: AssistantMessage["content"] = [];
  if (message.reasoning_content)
    content.push({ type: "thinking", thinking: message.reasoning_content });
  if (message.content) content.push({ type: "text", text: message.content });
  for (const [index, call] of (message.tool_calls ?? []).entries()) {
    const name = call.function?.name;
    invariant(
      typeof name === "string" && name.length > 0,
      "llama.cpp returned a nameless tool call.",
    );
    const raw = call.function?.arguments ?? {};
    let argumentsValue: unknown = raw;
    if (typeof raw === "string") {
      try {
        argumentsValue = JSON.parse(raw);
      } catch {
        argumentsValue = raw;
      }
    }
    content.push({
      type: "toolCall",
      id: call.id ?? `llama-call-${index + 1}`,
      name,
      arguments: argumentsValue as Record<string, unknown>,
    });
  }
  return content;
}

function stopReason(response: OpenAIResponse): AssistantMessage["stopReason"] {
  if ((response.choices?.[0]?.message?.tool_calls?.length ?? 0) > 0) return "toolUse";
  const reason = response.choices?.[0]?.finish_reason;
  if (reason === "length") return "length";
  return "stop";
}

function createCompletion(options: {
  config: LlamaConfig;
  modelId: string;
  tracePath: string;
  responsePath: string;
  traces: ProviderTrace[];
}) {
  let callCount = 0;
  return async (
    _model: Model<"openai-completions">,
    context: Context,
    requestOptions?: SimpleStreamOptions,
  ): Promise<AssistantMessage> => {
    callCount += 1;
    const userText = messageText(context);
    const beat = Number(/ACTIVE BEAT: (\d+)/.exec(userText)?.[1]);
    invariant(Number.isSafeInteger(beat) && beat > 0, "Could not identify active beat in prompt.");
    const tools = (context.tools ?? []).map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
    const payload = {
      model: options.modelId,
      messages: [
        ...(context.systemPrompt ? [{ role: "system", content: context.systemPrompt }] : []),
        { role: "user", content: userText },
      ],
      tools,
      tool_choice: tools.length ? "required" : undefined,
      temperature: options.config.temperature,
      top_p: options.config.topP,
      top_k: options.config.topK,
      min_p: options.config.minP,
      repeat_penalty: options.config.repeatPenalty,
      thinking_budget_tokens: options.config.thinkingBudgetTokens,
      max_tokens: requestOptions?.maxTokens ?? options.config.maxTokens,
      stream: false,
    };
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const timeoutSignal = AbortSignal.timeout(options.config.timeoutMs);
    const signal = requestOptions?.signal
      ? AbortSignal.any([requestOptions.signal, timeoutSignal])
      : timeoutSignal;
    const httpResponse = await fetch(`${options.config.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.LLAMA_CPP_API_KEY
          ? { authorization: `Bearer ${process.env.LLAMA_CPP_API_KEY}` }
          : {}),
      },
      body: JSON.stringify(payload),
      signal,
    });
    const responseText = await httpResponse.text();
    if (!httpResponse.ok)
      throw new Error(
        `llama.cpp returned HTTP ${httpResponse.status}: ${responseText.slice(0, 2_000)}`,
      );
    const response = JSON.parse(responseText) as OpenAIResponse;
    await appendFile(
      options.responsePath,
      `${JSON.stringify({ call: callCount, beat, repair: userText.includes("REPAIR REQUEST:"), response })}\n`,
      "utf8",
    );
    const usage = response.usage ?? {};
    const promptTokens = usage.prompt_tokens ?? 0;
    const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0;
    const outputTokens = usage.completion_tokens ?? 0;
    const schema = JSON.stringify(context.tools ?? []);
    const requestChars = JSON.stringify(payload).length;
    const trace: ProviderTrace = {
      call: callCount,
      beat,
      repair: userText.includes("REPAIR REQUEST:"),
      startedAt,
      latencyMs: Math.round(performance.now() - started),
      systemHash: hash(context.systemPrompt ?? ""),
      schemaHash: hash(schema),
      systemChars: context.systemPrompt?.length ?? 0,
      userChars: userText.length,
      requestChars,
      estimatedInputTokens: Math.ceil(
        (((context.systemPrompt?.length ?? 0) + userText.length + schema.length) / 4) * 1.15,
      ),
      providerPromptTokens: promptTokens,
      providerCachedTokens: cachedTokens,
      providerOutputTokens: outputTokens,
      providerTotalTokens: usage.total_tokens ?? promptTokens + outputTokens,
      reasoningChars: response.choices?.[0]?.message?.reasoning_content?.length ?? 0,
      maxOutputTokens: requestOptions?.maxTokens ?? options.config.maxTokens,
      messageCount: context.messages.length,
      toolCount: context.tools?.length ?? 0,
      finishReason: response.choices?.[0]?.finish_reason ?? "unknown",
      sessionId: requestOptions?.sessionId ?? null,
      timings: response.timings,
    };
    options.traces.push(trace);
    await appendFile(options.tracePath, `${JSON.stringify(trace)}\n`, "utf8");
    process.stdout.write(
      `[llama.cpp] call=${trace.call} beat=${beat}${trace.repair ? " repair" : ""} ` +
        `prompt=${promptTokens} output=${outputTokens} latency=${trace.latencyMs}ms\n`,
    );
    return {
      role: "assistant",
      content: contentFromResponse(response),
      api: "openai-completions",
      provider: "llama.cpp",
      model: response.model ?? options.modelId,
      usage: {
        input: Math.max(0, promptTokens - cachedTokens),
        output: outputTokens,
        cacheRead: cachedTokens,
        cacheWrite: 0,
        totalTokens: usage.total_tokens ?? promptTokens + outputTokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: stopReason(response),
      timestamp: Date.now(),
    };
  };
}

async function validateRun(options: {
  workspace: string;
  traces: ProviderTrace[];
  config: LlamaConfig;
  modelId: string;
}) {
  const manifest = await loadExecutionManifest(options.workspace);
  invariant(manifest, "Execution did not write a manifest.");
  invariant(
    manifest.status === "complete",
    `Execution ${manifest.status}: ${manifest.error ?? "unknown failure"}`,
  );
  invariant(
    manifest.completedBeats.length === totalBeats,
    `Execution did not commit all ${totalBeats} beats.`,
  );
  invariant(
    options.traces.length <= totalBeats * 2,
    "Execution exceeded the one-repair-per-beat call ceiling.",
  );
  invariant(
    options.traces.every((trace) => trace.messageCount === 1 && trace.toolCount === 1),
    "A provider request was not an isolated single-turn, single-tool request.",
  );
  invariant(
    new Set(options.traces.map((trace) => trace.systemHash)).size === 1,
    "System prompt changed between beats.",
  );
  invariant(
    new Set(options.traces.map((trace) => trace.schemaHash)).size === 1,
    "Tool schema changed between beats.",
  );
  invariant(
    options.traces.every((trace) => trace.providerPromptTokens <= 9_000),
    "Provider prompt usage exceeded the configured 9,000-token ceiling.",
  );
  invariant(
    options.traces.every(
      (trace) =>
        trace.finishReason === "tool_calls" && trace.providerOutputTokens <= trace.maxOutputTokens,
    ),
    "A provider response did not finish with a bounded tool call.",
  );
  const initial = options.traces.filter((trace) => !trace.repair);
  invariant(initial.length === totalBeats, "Expected exactly one initial request per beat.");
  const baseline = initial[0].providerPromptTokens;
  const growthLimit = Math.max(
    Math.ceil(baseline * options.config.maxPromptGrowthRatio),
    baseline + options.config.maxPromptGrowthTokens,
  );
  invariant(
    Math.max(...initial.map((trace) => trace.providerPromptTokens)) <= growthLimit,
    `Initial prompts grew beyond ${growthLimit} tokens from a ${baseline}-token baseline.`,
  );
  const ledger = await loadLedger(path.join(options.workspace, "spec", "01.1-20-Exec.md"));
  invariant(
    ledger.states.every((state) => state === "passed"),
    "Not every ledger beat passed.",
  );
  const manuscript = await readFile(
    path.join(options.workspace, "scenes", "01-bell-under-ash.md"),
    "utf8",
  );
  invariant(
    [...manuscript.matchAll(/^> \[!tip\]/gm)].length === totalBeats,
    `Manuscript does not contain exactly ${totalBeats} canonical beat markers.`,
  );
  const summary = {
    passed: true,
    backend: options.config.baseUrl,
    model: options.modelId,
    workspace: options.workspace,
    beats: manifest.completedBeats.length,
    calls: options.traces.length,
    repairs: options.traces.filter((trace) => trace.repair).length,
    thinkingBudgetTokensPerCall: options.config.thinkingBudgetTokens,
    providerPromptTokens: options.traces.reduce(
      (total, trace) => total + trace.providerPromptTokens,
      0,
    ),
    providerCachedTokens: options.traces.reduce(
      (total, trace) => total + trace.providerCachedTokens,
      0,
    ),
    providerOutputTokens: options.traces.reduce(
      (total, trace) => total + trace.providerOutputTokens,
      0,
    ),
    reasoningChars: options.traces.reduce((total, trace) => total + trace.reasoningChars, 0),
    minInitialPromptTokens: Math.min(...initial.map((trace) => trace.providerPromptTokens)),
    maxInitialPromptTokens: Math.max(...initial.map((trace) => trace.providerPromptTokens)),
    promptGrowthLimit: growthLimit,
    totalLatencyMs: options.traces.reduce((total, trace) => total + trace.latencyMs, 0),
    outcomes: manifest.attempts.map((attempt) => ({
      beat: attempt.beat,
      attempt: attempt.attempt,
      outcome: attempt.outcome,
      estimatedInputTokens: attempt.estimatedInputTokens,
    })),
    trace: path.join(options.workspace, ".writer", "llama-provider.jsonl"),
    rawResponses: path.join(options.workspace, ".writer", "llama-responses.jsonl"),
    manuscript: path.join(options.workspace, "scenes", "01-bell-under-ash.md"),
  };
  await writeFile(
    path.join(options.workspace, ".writer", "integration-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
  return summary;
}

async function main(): Promise<void> {
  const config = await readConfiguration();
  config.baseUrl = (process.env.LLAMA_CPP_URL ?? config.baseUrl).replace(/\/$/, "");
  const validator = configuredValidator();
  await access(validator);
  await fetchJson(`${config.baseUrl}/health`, 5_000);
  const models = await fetchJson(`${config.baseUrl}/v1/models`, 5_000);
  const modelId =
    process.env.LLAMA_CPP_MODEL ?? (config.model === "auto" ? discoverModel(models) : config.model);
  const workspace = await prepareWorkspace(validator);
  const tracePath = path.join(workspace, ".writer", "llama-provider.jsonl");
  const responsePath = path.join(workspace, ".writer", "llama-responses.jsonl");
  const traces: ProviderTrace[] = [];
  await writeFile(
    path.join(workspace, ".writer", "llama-metrics-before.txt"),
    await fetchMetrics(config.baseUrl),
    "utf8",
  );
  process.stdout.write(
    `[writer-integration] backend=${config.baseUrl}\n` +
      `[writer-integration] model=${modelId}\n` +
      `[writer-integration] workspace=${workspace}\n`,
  );
  const model = modelDefinition(config, modelId);
  const complete = createCompletion({ config, modelId, tracePath, responsePath, traces });
  const context = {
    cwd: workspace,
    model,
    modelRegistry: { complete },
    ui: {
      notify(message: string) {
        process.stdout.write(`[writer] ${message}\n`);
      },
      setStatus(_key: string, value?: string) {
        if (value) process.stdout.write(`[writer] ${value}\n`);
      },
      setWidget() {},
    },
  } as unknown as ExtensionContext;
  const controller = new WriterExecutionController();
  await controller.start(context, "all");
  await controller.whenIdle(workspace);
  await writeFile(
    path.join(workspace, ".writer", "llama-metrics-after.txt"),
    await fetchMetrics(config.baseUrl),
    "utf8",
  );
  const csv = `${usageCsv(traces)}\n`;
  const workspaceCsv = path.join(workspace, ".writer", "llama-usage.csv");
  const requestedCsv = process.env.WRITER_ISOLATED_USAGE_CSV
    ? path.resolve(process.env.WRITER_ISOLATED_USAGE_CSV)
    : undefined;
  if (requestedCsv) await mkdir(path.dirname(requestedCsv), { recursive: true });
  await Promise.all([
    writeFile(workspaceCsv, csv, "utf8"),
    ...(requestedCsv ? [writeFile(requestedCsv, csv, "utf8")] : []),
  ]);
  const summary = await validateRun({ workspace, traces, config, modelId });
  process.stdout.write(`[writer-integration] PASS\n${JSON.stringify(summary, null, 2)}\n`);
  if (process.argv.includes("--clean") || process.env.WRITER_INTEGRATION_CLEAN === "1") {
    await rm(workspace, { recursive: true, force: true });
    process.stdout.write(`[writer-integration] removed ${workspace}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    process.stderr.write(`[writer-integration] FAIL: ${(error as Error).stack ?? error}\n`);
    process.exitCode = 1;
  });

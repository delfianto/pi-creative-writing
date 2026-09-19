import assert from "node:assert/strict";
import { access, appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionFactory,
  type ExtensionContext,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { type AssistantMessage } from "@earendil-works/pi-ai";
import writerExtension from "../../src/index.js";
import { getConversationDiagnostics } from "../../src/pi/conversation.js";
import { loadLedger } from "../../src/workflow/spec.js";
import { findBeatSpans } from "../../src/workflow/markers.js";
import { isCommitReceipt } from "../../src/prompt/history.js";
import {
  configuredValidator,
  prepareWorkspace,
  readConfiguration,
  modelDefinition,
} from "./runner.js";

const sentinel = "OBSOLETE_DRAFT_MUST_NOT_REACH_PROVIDER";
const totalBeats = 8;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const csvCell = (value: string | number) => {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const emptyUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export function seededHistory(
  model: string,
): Array<AssistantMessage | { role: "user"; content: string; timestamp: number }> {
  return Array.from({ length: 10 }, (_, index) => [
    {
      role: "user" as const,
      content: `Historical draft request ${index}. Keep close third person.`,
      timestamp: index * 2,
    },
    {
      role: "assistant" as const,
      content: [
        {
          type: "text" as const,
          text: `${sentinel} ${index}\n${"Obsolete prose from an earlier version. ".repeat(2500)}`,
        },
      ],
      api: "openai-completions" as const,
      provider: "llama.cpp",
      model,
      usage: emptyUsage,
      stopReason: "stop" as const,
      timestamp: index * 2 + 1,
    },
  ]).flat();
}

export function assertToolPairs(payload: Record<string, unknown>): void {
  const pending = new Set<string>();
  const messages = payload.messages as Array<{
    role: string;
    tool_calls?: Array<{ id: string }>;
    tool_call_id?: string;
  }>;
  assert.ok(Array.isArray(messages), "Expected OpenAI-compatible messages");
  for (const message of messages) {
    if (message.role === "assistant") {
      assert.equal(pending.size, 0, "Previous tool calls have no results");
      for (const call of message.tool_calls ?? []) pending.add(call.id);
    }
    if (message.role === "tool") {
      assert.ok(
        message.tool_call_id && pending.has(message.tool_call_id),
        "Orphan tool result in provider payload",
      );
      pending.delete(message.tool_call_id!);
    }
  }
  assert.equal(pending.size, 0, "Incomplete tool exchange in provider payload");
}

export async function runForeground(): Promise<void> {
  const config = await readConfiguration();
  config.baseUrl = (process.env.LLAMA_CPP_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
  const iterations = Number(process.env.WRITER_POLISH_TURNS ?? 7);
  const dialogueStress = process.argv.includes("--dialogue-stress");
  assert.ok(
    Number.isSafeInteger(iterations) && iterations >= 1 && iterations <= 20,
    "WRITER_POLISH_TURNS must be 1–20",
  );
  const validator = configuredValidator();
  await access(validator);
  const modelsResponse = await fetch(`${config.baseUrl}/v1/models`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.ok(modelsResponse.ok, `Model discovery failed: HTTP ${modelsResponse.status}`);
  const models = (await modelsResponse.json()) as { data: Array<{ id: string }> };
  const modelId = process.env.LLAMA_CPP_MODEL ?? models.data[0]?.id;
  assert.ok(modelId, "Server has no model");
  const propsResponse = await fetch(`${config.baseUrl}/props`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.ok(propsResponse.ok, `Server properties failed: HTTP ${propsResponse.status}`);
  const props = (await propsResponse.json()) as {
    default_generation_settings?: { n_ctx?: number };
  };
  const serverContext = props.default_generation_settings?.n_ctx;
  if (serverContext && serverContext > 0)
    config.contextWindow = Math.min(config.contextWindow, serverContext);
  config.maxTokens = Math.min(config.maxTokens, Math.floor(config.contextWindow / 4));
  const workspace = await prepareWorkspace(validator);
  const logRoot = path.join(workspace, ".writer");
  const specPath = path.join(workspace, "spec", "01.1-10-Spec.md");
  const ledgerPath = path.join(workspace, "spec", "01.1-20-Exec.md");
  const manuscriptPath = path.join(workspace, "scenes", "01-bell-under-ash.md");
  const sealedDigest = hash(await readFile(specPath, "utf8"));
  const overridePath = path.join(workspace, "writer.override.yaml");
  const policy = {
    max_history_chars: 32000,
    max_author_chars: 2000,
    recent_turns: 2,
    max_request_chars: 80000,
    author_notes:
      "AUTHOR_PREFERENCE_CANARY: Keep close third person through Asha; preserve informed consent and shared agency.",
  };
  await writeFile(overridePath, stringify({ conversation: policy }));
  const agentDir = path.join(workspace, ".pi-agent");
  await mkdir(agentDir);
  const settingsManager = SettingsManager.inMemory(
    { compaction: { enabled: true }, retry: { enabled: false } },
    { projectTrusted: true },
  );
  const sessionManager = SessionManager.create(workspace, path.join(logRoot, "sessions"));
  const history = seededHistory(modelId);
  for (const message of history) sessionManager.appendMessage(message);
  let phase = "setup";
  let turnCalls = 0;
  let failure: Error | undefined;
  let lastContext: ExtensionContext | undefined;
  let commits = 0;
  let toolErrors = 0;
  let settled = 0;
  let expectedAbort = false;
  let forcedToolName: string | undefined;
  let lastToolError: string | undefined;
  let session: AgentSession | undefined;
  const requests: Array<Record<string, unknown>> = [];
  const responses: Array<{
    call: number;
    phase: string;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    stopReason: string;
  }> = [];
  const phases: Array<Record<string, unknown>> = [];
  const log = (name: string, value: unknown) =>
    appendFile(path.join(logRoot, name), `${JSON.stringify(value)}\n`);
  const observer: ExtensionFactory = (pi) => {
    pi.on("agent_settled", async () => {
      settled++;
    });
    pi.on("context", async (_event, ctx) => {
      lastContext = ctx;
    });
    pi.on("before_provider_request", async (event, ctx) => {
      const payload = event.payload as Record<string, unknown>;
      // Test sampling settings only; the real SDK builds the messages and tool schemas.
      Object.assign(payload, {
        max_tokens: config.maxTokens,
        temperature: config.temperature,
        top_p: config.topP,
        top_k: config.topK,
        min_p: config.minP,
        repeat_penalty: config.repeatPenalty,
        thinking_budget_tokens: 0,
        chat_template_kwargs: { enable_thinking: false },
      });
      if (forcedToolName)
        payload.tool_choice = { type: "function", function: { name: forcedToolName } };
      if (ctx.signal?.aborted) {
        await log("blocked-requests.jsonl", {
          phase,
          diagnostics: getConversationDiagnostics(ctx),
        });
        return;
      }
      try {
        assert.ok(++turnCalls <= 24, `Exceeded 24 model calls in ${phase}`);
        const body = JSON.stringify(payload);
        const diagnostics = getConversationDiagnostics(ctx);
        assert.ok(
          Number(diagnostics?.afterChars) <= policy.max_history_chars,
          "Selected history exceeded its budget",
        );
        assert.ok(
          Number(diagnostics?.beforeChars) > 800_000,
          "Large visible history was not retained between calls",
        );
        assert.ok(!body.includes(sentinel), "Old transcript leaked to the provider");
        assert.ok(body.includes("AUTHOR_PREFERENCE_CANARY"), "Pinned author preference missing");
        assert.ok(
          body.length <= policy.max_request_chars,
          "Provider payload exceeded integration ceiling",
        );
        assertToolPairs(payload);
        const row = {
          call: requests.length + 1,
          phase,
          payloadChars: body.length,
          diagnostics: getConversationDiagnostics(ctx),
        };
        requests.push(row);
        await log("foreground-requests.jsonl", { ...row, payload });
        process.stdout.write(
          `[foreground] ${phase} request=${requests.length} chars=${body.length}\n`,
        );
      } catch (error) {
        failure = error as Error;
        ctx.abort();
      }
      return payload;
    });
    pi.on("message_end", async (event, ctx) => {
      await log("foreground-messages.jsonl", { phase, message: event.message });
      if (event.message.role === "assistant") {
        const { usage, stopReason } = event.message;
        const row = {
          call: responses.length + 1,
          phase,
          inputTokens: usage.input,
          cacheReadTokens: usage.cacheRead,
          cacheWriteTokens: usage.cacheWrite,
          promptTokens: usage.input + usage.cacheRead + usage.cacheWrite,
          outputTokens: usage.output,
          totalTokens: usage.totalTokens,
          stopReason,
        };
        responses.push(row);
        process.stdout.write(
          `[foreground] ${phase} prompt=${row.promptTokens} output=${row.outputTokens} stop=${stopReason}\n`,
        );
        const diagnostics = getConversationDiagnostics(ctx);
        if (
          stopReason === "error" &&
          !expectedAbort &&
          !(phase.startsWith("oversized-") && diagnostics?.blocked)
        )
          failure = new Error(
            String(diagnostics?.error ?? event.message.errorMessage ?? "Provider error"),
          );
      }
    });
    pi.on("tool_result", async (event, ctx) => {
      if (event.toolName === forcedToolName) forcedToolName = undefined;
      await log("foreground-tools.jsonl", {
        phase,
        tool: event.toolName,
        input: event.input,
        isError: event.isError,
        content: event.content,
      });
      if (event.isError) toolErrors++;
      if (event.isError) {
        lastToolError = JSON.stringify(event.content).slice(0, 800);
        expectedAbort = true;
        ctx.abort();
      }
      if (
        ((event.toolName === "writer_manage_active_beat" && event.input.action === "commit") ||
          event.toolName === "writer_submit_active_beat" ||
          event.toolName === "writer_complete_active_beat") &&
        !event.isError &&
        isCommitReceipt(event.details)
      ) {
        commits++;
        // Scope this test to beat transactions. A separate quality-review invocation is not
        // fabricated here; emulate the author interrupting after a completed polish commit.
        if (phase.startsWith("polish-")) {
          expectedAbort = true;
          ctx.abort();
        }
      }
    });
  };
  const loader = new DefaultResourceLoader({
    cwd: workspace,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [writerExtension, observer],
  });
  await loader.reload();
  const runtime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: path.join(agentDir, "models-cache.json"),
    refreshOnCreate: false,
  });
  const model = modelDefinition(config, modelId);
  runtime.registerProvider("llama.cpp", {
    baseUrl: model.baseUrl,
    api: model.api,
    apiKey: process.env.LLAMA_CPP_API_KEY ?? "local-test",
    models: [{ ...model, samplingParams: { temperature: config.temperature } }],
  });
  const summary: Record<string, unknown> = {
    passed: false,
    scenario: process.argv.includes("--guards-only")
      ? "guards-only"
      : dialogueStress
        ? "dialogue-stress"
        : "full-workflow",
    backend: config.baseUrl,
    model: modelId,
    workspace,
    seededHistoryChars: JSON.stringify(history).length,
    contextWindow: config.contextWindow,
    maxOutputTokens: config.maxTokens,
    thinking: "off",
    policy,
    phases,
  };
  process.stdout.write(`[foreground] model=${modelId}\n[foreground] workspace=${workspace}\n`);
  try {
    const created = await createAgentSession({
      cwd: workspace,
      agentDir,
      modelRuntime: runtime,
      model,
      thinkingLevel: "off",
      noTools: "builtin",
      resourceLoader: loader,
      sessionManager,
      settingsManager,
    });
    session = created.session;
    await session.bindExtensions({
      onError: (error) => {
        failure = new Error(`Extension ${error.event}: ${error.error}`);
      },
    });
    assert.equal(
      created.extensionsResult.errors.length,
      0,
      JSON.stringify(created.extensionsResult.errors),
    );
    async function run(command: string, name: string, expectCommit: boolean) {
      phase = name;
      expectedAbort = false;
      turnCalls = 0;
      const beforeCommits = commits;
      const started = Date.now();
      const timeout = setTimeout(() => {
        failure = new Error(`${phase} timed out after ${config.timeoutMs}ms`);
        void session!.abort();
      }, config.timeoutMs);
      try {
        let continuations = 0;
        let instruction = command;
        while (true) {
          const beforeSettled = settled;
          forcedToolName =
            continuations === 0
              ? undefined
              : phase.startsWith("draft-")
                ? "writer_submit_active_beat"
                : phase.startsWith("polish-")
                  ? "writer_apply_polish"
                  : undefined;
          await session!.prompt(instruction);
          // Slash commands enqueue sendUserMessage asynchronously; wait for the resulting
          // agent run to settle, not merely for the command handler to return while idle.
          while (settled === beforeSettled && !failure)
            await new Promise((resolve) => setTimeout(resolve, 25));
          await session!.waitForIdle();
          if (failure) throw failure;
          if (!expectCommit || commits !== beforeCommits || continuations === 4) break;
          // Model-generated prose may end a normal conversational turn before its tool work.
          // Exercise an explicit author follow-up, never silently execute tools for the model.
          instruction = `Continue the requested beat transaction now, without starting another beat. ${lastToolError ? `The previous tool call failed: ${lastToolError} ` : ""}Read the current checkpoint and reuse the prose already drafted in this conversation. If prose has not been saved, call writer_submit_active_beat exactly once with location, time, prose, required continuity, and a top-level evidence array containing one {criterion, evidence} object for every numbered acceptance criterion. If prose was already saved or polished, finish it once through writer_complete_active_beat with the same complete evidence array and continuity. A word-count warning with ok=true is not a hard failure. Stop after the beat commit; final review is outside this test.`;
          continuations++;
          lastToolError = undefined;
          await log("foreground-continuations.jsonl", {
            phase,
            continuation: continuations,
            instruction,
          });
        }
        if (expectCommit)
          assert.equal(commits, beforeCommits + 1, `${phase} did not commit exactly one beat`);
        assert.equal(hash(await readFile(specPath, "utf8")), sealedDigest, "Sealed spec changed");
        phases.push({
          phase,
          calls: turnCalls,
          elapsedMs: Date.now() - started,
          commits: commits - beforeCommits,
          authorContinuations: continuations,
        });
      } finally {
        clearTimeout(timeout);
      }
    }
    const beforeProbe = requests.length;
    try {
      await run("x".repeat(policy.max_history_chars + 1000), "oversized-author-request", false);
      assert.equal(requests.length, beforeProbe, "Oversized author input reached the provider");
      assert.equal(lastContext && getConversationDiagnostics(lastContext)?.blocked, true);
      await writeFile(
        overridePath,
        stringify({ conversation: { ...policy, max_request_chars: 1024 } }),
      );
      await run("Acknowledge this request.", "oversized-provider-request", false);
      assert.equal(requests.length, beforeProbe, "Oversized provider payload reached transport");
      assert.equal(lastContext && getConversationDiagnostics(lastContext)?.blocked, true);
      summary.budgetProbesPassed = true;
    } finally {
      await writeFile(overridePath, stringify({ conversation: policy }));
    }
    if (process.argv.includes("--guards-only")) {
      summary.passed = true;
      return;
    }
    for (let beat = 1; beat <= totalBeats; beat++) {
      await run("/writer execute", `draft-${beat}`, true);
      const ledger = await loadLedger(ledgerPath);
      assert.deepEqual(
        ledger.states,
        Array.from({ length: totalBeats }, (_, index) => (index < beat ? "passed" : "pending")),
      );
    }
    const requestsAtDraft = requests.length;
    for (let iteration = 1; iteration <= iterations; iteration++) {
      const before = findBeatSpans(await readFile(manuscriptPath, "utf8"));
      await run(
        dialogueStress
          ? `/writer polish 1 Make one small meaning-preserving improvement to ${iteration % 2 ? "a sensory description" : "a dialogue tag"}. Keep the same events and word-count target.`
          : `/writer polish 1 Make one small meaning-preserving improvement to ${iteration % 2 ? "a sensory description" : "the rhythm of a narrative phrase"}. Choose a short unquoted phrase outside dialogue, so old_text and new_text contain no quotation marks. Use exactly one localized replacement and include a summary. Keep the same events and word-count target.`,
        `polish-${iteration}`,
        true,
      );
      const after = findBeatSpans(await readFile(manuscriptPath, "utf8"));
      assert.notEqual(after.get(1)?.prose, before.get(1)?.prose, "Polish did not change Beat 1");
      for (let beat = 2; beat <= totalBeats; beat++)
        assert.equal(
          after.get(beat)?.prose,
          before.get(beat)?.prose,
          "Polish changed another beat",
        );
      assert.ok((await loadLedger(ledgerPath)).states.every((state) => state === "passed"));
    }
    const transcript = JSON.stringify(sessionManager.getEntries());
    assert.ok(
      !sessionManager.getEntries().some((entry) => entry.type === "compaction"),
      "Automatic compaction replaced the visible transcript",
    );
    assert.ok(transcript.includes(sentinel), "Filtering erased visible old history");
    assert.ok(
      session.agent.state.messages.some((message) => JSON.stringify(message).includes(sentinel)),
      "Filtering removed history from the live session",
    );
    const successful = responses.filter((row) => row.promptTokens > 0);
    assert.ok(successful.length > 0, "No provider token usage captured");
    assert.ok(
      successful.every((row) => row.promptTokens + config.maxTokens <= config.contextWindow),
      "Request exceeded model context budget",
    );
    const polishResponses = successful.filter((row) => row.phase.startsWith("polish-"));
    const firstPeak = Math.max(
      ...polishResponses.filter((row) => row.phase === "polish-1").map((row) => row.promptTokens),
    );
    const growthLimit = Math.max(
      firstPeak * config.maxPromptGrowthRatio,
      firstPeak + config.maxPromptGrowthTokens,
    );
    assert.ok(
      polishResponses.every((row) => row.promptTokens <= growthLimit),
      `Polish history grew beyond ${growthLimit} tokens`,
    );
    Object.assign(summary, {
      passed: true,
      commits,
      toolErrors,
      calls: requests.length,
      draftingCalls: requestsAtDraft,
      polishCalls: requests.length - requestsAtDraft,
      maxProviderPromptTokens: Math.max(...successful.map((row) => row.promptTokens)),
      providerPromptTokens: successful.reduce((n, row) => n + row.promptTokens, 0),
      providerInputTokens: successful.reduce((n, row) => n + row.inputTokens, 0),
      providerCacheReadTokens: successful.reduce((n, row) => n + row.cacheReadTokens, 0),
      providerCacheWriteTokens: successful.reduce((n, row) => n + row.cacheWriteTokens, 0),
      providerOutputTokens: successful.reduce((n, row) => n + row.outputTokens, 0),
      polishGrowthLimit: growthLimit,
      transcriptChars: transcript.length,
      budgetProbesPassed: true,
    });
  } catch (error) {
    summary.error = (error as Error).stack;
    throw error;
  } finally {
    const usageCsv = [
      [
        "call",
        "phase",
        "input_tokens",
        "cache_read_tokens",
        "cache_write_tokens",
        "prompt_tokens",
        "output_tokens",
        "total_tokens",
        "stop_reason",
      ].join(","),
      ...responses.map((row) =>
        [
          row.call,
          row.phase,
          row.inputTokens,
          row.cacheReadTokens,
          row.cacheWriteTokens,
          row.promptTokens,
          row.outputTokens,
          row.totalTokens,
          row.stopReason,
        ]
          .map(csvCell)
          .join(","),
      ),
    ].join("\n");
    const workspaceCsv = path.join(logRoot, "foreground-usage.csv");
    const requestedCsv = process.env.WRITER_USAGE_CSV
      ? path.resolve(process.env.WRITER_USAGE_CSV)
      : undefined;
    if (requestedCsv) await mkdir(path.dirname(requestedCsv), { recursive: true });
    await Promise.all([
      writeFile(workspaceCsv, `${usageCsv}\n`),
      ...(requestedCsv ? [writeFile(requestedCsv, `${usageCsv}\n`)] : []),
    ]);
    Object.assign(summary, {
      commits,
      toolErrors,
      calls: requests.length,
      responseCount: responses.length,
      maxObservedPromptTokens: Math.max(0, ...responses.map((row) => row.promptTokens)),
      usageCsv: requestedCsv ?? workspaceCsv,
      lastDiagnostics: lastContext ? getConversationDiagnostics(lastContext) : undefined,
    });
    await writeFile(
      path.join(logRoot, "foreground-summary.json"),
      JSON.stringify(summary, null, 2) + "\n",
    );
    await writeFile(
      path.join(logRoot, "foreground-usage.json"),
      JSON.stringify(responses, null, 2) + "\n",
    );
    session?.dispose();
    process.stdout.write(
      `[foreground] ${summary.passed ? "PASS" : "FAIL"} ${path.join(logRoot, "foreground-summary.json")}\n`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  runForeground().catch((error) => {
    process.stderr.write(`${(error as Error).stack}\n`);
    process.exitCode = 1;
  });

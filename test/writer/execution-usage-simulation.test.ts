import assert from "node:assert/strict";
import { appendFile, mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import test from "node:test";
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

const beatCount = 24;
const repairBeats = new Set([5, 10, 15, 20]);
const inputCeiling = 6_000;
const outputCeiling = 4_096;
const conversationSentinel = "NEVER_REPLAY_THIS_PI_TRANSCRIPT_SENTINEL";

interface ProviderTrace {
  call: number;
  beat: number;
  repair: boolean;
  systemHash: string;
  schemaHash: string;
  systemChars: number;
  userChars: number;
  estimatedInputTokens: number;
  providerInputTokens: number;
  cacheReadTokens: number;
  maxOutputTokens: number;
  messageCount: number;
  toolCount: number;
  sessionId: string | null;
  includesConversationSentinel: boolean;
  includesImmediatePredecessor: boolean;
  includesCurrentCandidate: boolean;
  includesOlderBeat: boolean;
}

const hash = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);

function specBeat(number: number): string {
  return [
    `### Beat ${number}: Station movement (~220 words)`,
    "",
    `Mara must cross sector ${number} while preserving the established tension around [[Mara]].`,
    "",
    "### Acceptance",
    "",
    `- Mara visibly enters sector ${number}.`,
    `- The prose includes the beat token BEAT_${number}_TOKEN.`,
    "- The scene remains in close third person.",
  ].join("\n");
}

function ledgerBeat(number: number): string {
  return [
    `## Beat ${number}: Station movement`,
    "",
    "- Status: pending",
    "",
    "### Acceptance",
    "",
    `- [ ] Mara visibly enters sector ${number}.`,
    `- [ ] The prose includes the beat token BEAT_${number}_TOKEN.`,
    "- [ ] The scene remains in close third person.",
  ].join("\n");
}

function proseFor(beat: number, forceRepair: boolean): string {
  const words = Array.from(
    { length: 205 },
    (_, index) => `motion${beat}_${String(index).padStart(3, "0")}`,
  );
  return [
    `BEAT_${beat}_TOKEN`,
    forceRepair ? `FORCE_REPAIR_BEAT_${beat}` : "",
    `Mara entered sector ${beat}, holding the viewpoint close as the station shifted around her.`,
    ...words,
  ]
    .filter(Boolean)
    .join(" ");
}

async function simulationProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-usage-simulation-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  const validator = [
    "import json, pathlib, re, sys",
    "target = pathlib.Path(sys.argv[sys.argv.index('--target') + 1]).read_text()",
    "beat = int(sys.argv[sys.argv.index('--beat') + 1])",
    "bad = f'FORCE_REPAIR_BEAT_{beat}' in target",
    "payload = {'ok': not bad, 'status': 'fail' if bad else 'pass', 'word_count': 220, 'target_words': 220, 'warnings': [], 'errors': ['synthetic repair trigger'] if bad else []}",
    "print(json.dumps(payload))",
  ].join("\n");
  await Promise.all([
    writeFile(
      path.join(root, ".pi", "SYSTEM.md"),
      "Write atmospheric literary suspense with precise physical blocking and close third-person interiority.\n",
    ),
    writeFile(
      path.join(root, ".pi", "APPEND_SYSTEM.md"),
      "Prefer concrete sensory causality over explanation.\n",
    ),
    writeFile(path.join(root, ".pi", "validator.py"), `${validator}\n`),
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      [
        "context:",
        "  recent_scenes: 2",
        "  max_lore_chars: 50000",
        "spec:",
        "  validator: .pi/validator.py",
        "execution:",
        `  max_estimated_input_tokens: ${inputCeiling}`,
        `  max_output_tokens: ${outputCeiling}`,
        "  repair_attempts: 1",
      ].join("\n") + "\n",
    ),
    writeFile(
      path.join(root, "Lore", "Mara.md"),
      `# Mara\n\n${"Mara protects concrete truth and distrusts unexplained certainty. ".repeat(900)}\n`,
    ),
    writeFile(
      path.join(root, "Specs", "9.9.1-10-Spec.md"),
      `---\nstatus: sealed\nsealed: 2026-09-17\ntarget: Scenes/9.9.md\n---\n\n${Array.from({ length: beatCount }, (_, index) => specBeat(index + 1)).join("\n\n")}\n`,
    ),
    writeFile(
      path.join(root, "Specs", "9.9.1-20-Exec.md"),
      `---\nspec: 9.9.1-10-Spec.md\ntarget: Scenes/9.9.md\n---\n\n${Array.from({ length: beatCount }, (_, index) => ledgerBeat(index + 1)).join("\n\n")}\n`,
    ),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/9.9.1-10-Spec.md","mode":"draft"}\n',
    ),
  ]);
  return root;
}

function simulatedModel(): Model<"openai-completions"> {
  return {
    id: "mock-creative-writer",
    name: "Mock Creative Writer",
    api: "openai-completions",
    provider: "test",
    baseUrl: "http://mock.invalid",
    reasoning: false,
    input: ["text"],
    cost: { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 },
    contextWindow: 1_048_576,
    maxTokens: 8_192,
  };
}

function providerResponse(options: {
  beat: number;
  forceRepair: boolean;
  input: number;
  cacheRead: number;
}): AssistantMessage {
  const output = 420;
  return {
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: `mock-${options.beat}-${options.forceRepair ? "repairable" : "valid"}`,
        name: "writer_submit_beat",
        arguments: {
          location: `Station Sector ${options.beat}`,
          time: `${String(8 + Math.floor(options.beat / 60)).padStart(2, "0")}:${String(options.beat % 60).padStart(2, "0")}`,
          prose: proseFor(options.beat, options.forceRepair),
          evidence: [
            {
              criterion: 1,
              evidence: `Mara enters sector ${options.beat} in the opening sentence.`,
            },
            { criterion: 2, evidence: `The prose contains BEAT_${options.beat}_TOKEN.` },
            { criterion: 3, evidence: "The narration remains limited to Mara's perception." },
          ],
        },
      },
    ],
    api: "openai-completions",
    provider: "test",
    model: "mock-creative-writer",
    usage: {
      input: options.input,
      output,
      cacheRead: options.cacheRead,
      cacheWrite: 0,
      totalTokens: options.input + options.cacheRead + output,
      cost: {
        input: (options.input * 0.75) / 1_000_000,
        output: (output * 3.75) / 1_000_000,
        cacheRead: (options.cacheRead * 0.075) / 1_000_000,
        cacheWrite: 0,
        total:
          (options.input * 0.75) / 1_000_000 +
          (output * 3.75) / 1_000_000 +
          (options.cacheRead * 0.075) / 1_000_000,
      },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
  };
}

test("24-beat real-workflow simulation stays bounded and never replays execution history", async () => {
  const root = await simulationProject();
  const tracePath = path.join(root, ".writer", "simulated-provider.jsonl");
  const traces: ProviderTrace[] = [];
  const attempts = new Map<number, number>();
  let call = 0;
  const model = simulatedModel();
  const complete = async (
    _model: Model<"openai-completions">,
    context: Context,
    options?: SimpleStreamOptions,
  ): Promise<AssistantMessage> => {
    call += 1;
    const user = context.messages[0];
    assert.equal(user.role, "user");
    assert.equal(typeof user.content, "string");
    const userText = user.content as string;
    const beat = Number(/ACTIVE BEAT: (\d+)/.exec(userText)?.[1]);
    assert.ok(Number.isSafeInteger(beat) && beat > 0);
    const attempt = (attempts.get(beat) ?? 0) + 1;
    attempts.set(beat, attempt);
    const repair = userText.includes("REPAIR REQUEST:");
    const schema = JSON.stringify(context.tools ?? []);
    const serializedChars = (context.systemPrompt?.length ?? 0) + userText.length + schema.length;
    const estimatedInputTokens = Math.ceil((serializedChars / 4) * 1.15);
    const stableTokens = Math.ceil(((context.systemPrompt?.length ?? 0) + schema.length) / 4);
    const cacheReadTokens = call === 1 ? 0 : Math.min(stableTokens, estimatedInputTokens);
    const providerInputTokens = estimatedInputTokens - cacheReadTokens;
    const olderBeat = beat > 2 ? `BEAT_${beat - 2}_TOKEN` : "NO_OLDER_BEAT";
    const trace: ProviderTrace = {
      call,
      beat,
      repair,
      systemHash: hash(context.systemPrompt ?? ""),
      schemaHash: hash(schema),
      systemChars: context.systemPrompt?.length ?? 0,
      userChars: userText.length,
      estimatedInputTokens,
      providerInputTokens,
      cacheReadTokens,
      maxOutputTokens: options?.maxTokens ?? 0,
      messageCount: context.messages.length,
      toolCount: context.tools?.length ?? 0,
      sessionId: options?.sessionId ?? null,
      includesConversationSentinel: `${context.systemPrompt ?? ""}\n${userText}`.includes(
        conversationSentinel,
      ),
      includesImmediatePredecessor: beat === 1 || userText.includes(`BEAT_${beat - 1}_TOKEN`),
      includesCurrentCandidate: userText.includes(`BEAT_${beat}_TOKEN`),
      includesOlderBeat: beat > 2 && userText.includes(olderBeat),
    };
    traces.push(trace);
    await appendFile(tracePath, `${JSON.stringify(trace)}\n`, "utf8");
    const forceRepair = repairBeats.has(beat) && attempt === 1;
    return providerResponse({
      beat,
      forceRepair,
      input: providerInputTokens,
      cacheRead: cacheReadTokens,
    });
  };
  const notifications: string[] = [];
  const ctx = {
    cwd: root,
    model,
    modelRegistry: { complete },
    ui: {
      notify(message: string) {
        notifications.push(message);
      },
      setStatus() {},
      setWidget() {},
    },
    // This represents a large unrelated Pi transcript. The isolated controller must have no route
    // through which it can reach or replay it.
    sessionMessages: [
      { role: "user", content: `${conversationSentinel} ${"old conversation ".repeat(20_000)}` },
    ],
  } as unknown as ExtensionContext;
  const controller = new WriterExecutionController();
  await controller.start(ctx, "all");
  await controller.whenIdle(root);

  const expectedCalls = beatCount + repairBeats.size;
  assert.equal(traces.length, expectedCalls);
  assert.deepEqual(
    [...attempts.values()],
    Array.from({ length: beatCount }, (_, index) => (repairBeats.has(index + 1) ? 2 : 1)),
  );
  assert.ok(traces.every((trace) => trace.estimatedInputTokens <= inputCeiling));
  assert.ok(traces.every((trace) => trace.maxOutputTokens <= outputCeiling));
  assert.ok(traces.every((trace) => trace.messageCount === 1 && trace.toolCount === 1));
  assert.ok(traces.every((trace) => !trace.includesConversationSentinel));
  assert.ok(
    traces.every((trace) =>
      trace.repair ? trace.includesCurrentCandidate : trace.includesImmediatePredecessor,
    ),
  );
  assert.ok(traces.every((trace) => !trace.includesOlderBeat));
  assert.equal(new Set(traces.map((trace) => trace.systemHash)).size, 1);
  assert.equal(new Set(traces.map((trace) => trace.schemaHash)).size, 1);
  assert.equal(new Set(traces.map((trace) => trace.sessionId)).size, 1);
  assert.equal(traces[0].cacheReadTokens, 0);
  assert.ok(traces.slice(1).every((trace) => trace.cacheReadTokens > 0));

  const initialCalls = traces.filter((trace) => !trace.repair);
  const steadyState = initialCalls.slice(1);
  const smallest = Math.min(...steadyState.map((trace) => trace.estimatedInputTokens));
  const largest = Math.max(...steadyState.map((trace) => trace.estimatedInputTokens));
  assert.ok(largest <= smallest * 1.08, `steady-state prompt spread was ${smallest}-${largest}`);
  const firstHalf = steadyState.slice(0, Math.floor(steadyState.length / 2));
  const secondHalf = steadyState.slice(Math.floor(steadyState.length / 2));
  const mean = (values: ProviderTrace[]) =>
    values.reduce((sum, trace) => sum + trace.estimatedInputTokens, 0) / values.length;
  assert.ok(mean(secondHalf) <= mean(firstHalf) * 1.03);

  const logged = (await readFile(tracePath, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as ProviderTrace);
  assert.deepEqual(logged, traces);
  const manifest = await loadExecutionManifest(root);
  assert.equal(manifest?.status, "complete");
  assert.equal(manifest?.attempts.length, expectedCalls);
  assert.equal(
    manifest?.attempts.filter((attempt) => attempt.outcome === "validation-failed").length,
    repairBeats.size,
  );
  assert.equal(
    manifest?.attempts.filter((attempt) => attempt.outcome === "candidate").length,
    beatCount,
  );
  assert.deepEqual(
    manifest?.completedBeats,
    Array.from({ length: beatCount }, (_, index) => index + 1),
  );
  assert.ok(manifest?.omittedSources.includes("Lore/Mara.md"));
  assert.deepEqual(
    (await loadLedger(path.join(root, "Specs", "9.9.1-20-Exec.md"))).states,
    Array.from({ length: beatCount }, () => "passed"),
  );
  assert.match(notifications.at(-1) ?? "", /committed Beats 1, 2, 3/);
  const manuscript = await readFile(path.join(root, "Scenes", "9.9.md"), "utf8");
  assert.equal([...manuscript.matchAll(/^> \[!tip\]/gm)].length, beatCount);
  assert.equal([...manuscript.matchAll(/BEAT_\d+_TOKEN/g)].length, beatCount);
  assert.doesNotMatch(manuscript, /FORCE_REPAIR_BEAT_/);

  const aggregateInput = traces.reduce(
    (sum, trace) => sum + trace.providerInputTokens + trace.cacheReadTokens,
    0,
  );
  assert.ok(aggregateInput <= expectedCalls * inputCeiling);
  assert.ok(aggregateInput <= largest * expectedCalls);
  assert.equal(
    manifest?.attempts.reduce(
      (sum, attempt) =>
        sum +
        (attempt.usage?.input ?? 0) +
        (attempt.usage?.cacheRead ?? 0) +
        (attempt.usage?.cacheWrite ?? 0),
      0,
    ),
    aggregateInput,
  );
  const summary = {
    beats: beatCount,
    repairs: repairBeats.size,
    calls: traces.length,
    configuredInputCeiling: inputCeiling,
    minRequestTokens: Math.min(...traces.map((trace) => trace.estimatedInputTokens)),
    maxRequestTokens: Math.max(...traces.map((trace) => trace.estimatedInputTokens)),
    aggregateInputTokens: aggregateInput,
    aggregateOutputTokens: manifest?.attempts.reduce(
      (sum, attempt) => sum + (attempt.usage?.output ?? 0),
      0,
    ),
    aggregateCost: manifest?.attempts.reduce(
      (sum, attempt) => sum + (attempt.usage?.cost.total ?? 0),
      0,
    ),
    stableSystemHashes: new Set(traces.map((trace) => trace.systemHash)).size,
    stableSchemaHashes: new Set(traces.map((trace) => trace.schemaHash)).size,
    leakedConversationTurns: traces.filter((trace) => trace.includesConversationSentinel).length,
    leakedOlderBeats: traces.filter((trace) => trace.includesOlderBeat).length,
    detailedTrace: tracePath,
  };
  const summaryPath = path.join(root, ".writer", "simulated-usage-summary.json");
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  assert.deepEqual(JSON.parse(await readFile(summaryPath, "utf8")), summary);
  if (process.env.WRITER_USAGE_VERBOSE === "1")
    process.stdout.write(`[writer-usage-simulation]\n${JSON.stringify(summary, null, 2)}\n`);
});

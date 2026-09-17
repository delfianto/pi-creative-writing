import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { type AssistantMessage } from "@earendil-works/pi-ai";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parseBeatCandidate } from "../../src/execution/candidate.js";
import { WriterExecutionController } from "../../src/execution/controller.js";
import { loadExecutionManifest } from "../../src/execution/manifest.js";
import { buildExecutionPrompt } from "../../src/execution/prompt.js";
import { executeActiveBeat } from "../../src/execution/service.js";
import { loadLedger } from "../../src/workflow/spec.js";

const usage = {
  input: 800,
  output: 120,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 920,
  cost: { input: 0.001, output: 0.001, cacheRead: 0, cacheWrite: 0, total: 0.002 },
};

function response(prose: string, evidence = [{ criterion: 1, evidence: "Mara enters." }]) {
  return {
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: crypto.randomUUID(),
        name: "writer_submit_beat",
        arguments: { location: "Station", time: "08:30", prose, evidence },
      },
    ],
    api: "openai-completions",
    provider: "test",
    model: "writer",
    usage,
    stopReason: "toolUse",
    timestamp: Date.now(),
  } as AssistantMessage;
}

async function project(validatorBody?: string, beats = 1): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-engine-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, ".pi", "SYSTEM.md"), "Write controlled but imaginative prose."),
    writeFile(path.join(root, ".pi", "APPEND_SYSTEM.md"), "Keep the viewpoint close."),
    writeFile(
      path.join(root, ".pi", "validator.py"),
      validatorBody ??
        "import json\nprint(json.dumps({'ok': True, 'status': 'pass', 'word_count': 4, 'target_words': 4, 'warnings': [], 'errors': []}))\n",
    ),
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "spec:\n  validator: .pi/validator.py\nexecution:\n  max_estimated_input_tokens: 16000\n  max_output_tokens: 4096\n  repair_attempts: 1\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.1.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: 2026-09-17\ntarget: Scenes/1.1.md\n---\n\n" +
        Array.from(
          { length: beats },
          (_, index) =>
            `### Beat ${index + 1}: Arrival (~4 words)\n\n### Acceptance\n\n- Mara enters the station.\n`,
        ).join("\n"),
    ),
    writeFile(
      path.join(root, "Specs", "1.1.1-20-Exec.md"),
      "---\nspec: 1.1.1-10-Spec.md\ntarget: Scenes/1.1.md\n---\n\n" +
        Array.from(
          { length: beats },
          (_, index) =>
            `## Beat ${index + 1}: Arrival\n\n- Status: pending\n\n### Acceptance\n\n- [ ] Mara enters the station.\n`,
        ).join("\n"),
    ),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.1.1-10-Spec.md","mode":"draft"}\n',
    ),
  ]);
  return root;
}

function context(root: string, responses: AssistantMessage[]) {
  const requests: unknown[] = [];
  return {
    requests,
    ctx: {
      cwd: root,
      modelRegistry: {
        async complete(_model: unknown, request: unknown) {
          requests.push(request);
          const next = responses.shift();
          if (!next) throw new Error("No fake model response available.");
          return next;
        },
      },
      ui: { notify() {}, setStatus() {}, setWidget() {} },
    } as unknown as ExtensionContext,
    model: {
      provider: "test",
      id: "writer",
      maxTokens: 8_192,
      cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    } as NonNullable<ExtensionContext["model"]>,
  };
}

test("candidate parsing requires exact, non-duplicated criterion coverage", () => {
  assert.equal(parseBeatCandidate(response("Mara enters."), 1, false).prose, "Mara enters.");
  assert.throws(
    () =>
      parseBeatCandidate(
        response("Mara enters.", [
          { criterion: 1, evidence: "one" },
          { criterion: 1, evidence: "duplicate" },
        ]),
        2,
        false,
      ),
    /cover criteria 1-2 exactly once/,
  );
});

test("batch controller rebuilds and commits isolated requests sequentially", async () => {
  const root = await project(undefined, 2);
  const fake = context(root, [
    response("Mara enters the station."),
    response("Mara crosses the station."),
  ]);
  Object.assign(fake.ctx, { model: fake.model });
  const controller = new WriterExecutionController();
  await controller.start(fake.ctx, "all");
  await controller.whenIdle(root);
  const manifest = await loadExecutionManifest(root);
  assert.equal(manifest?.status, "complete");
  assert.deepEqual(manifest?.completedBeats, [1, 2]);
  assert.equal(manifest?.attempts.length, 2);
  assert.equal(fake.requests.length, 2);
  assert.deepEqual((await loadLedger(path.join(root, "Specs", "1.1.1-20-Exec.md"))).states, [
    "passed",
    "passed",
  ]);
});

test("controller cancellation aborts the provider call and records recoverable state", async () => {
  const root = await project();
  const fake = context(root, []);
  Object.assign(fake.ctx, {
    model: fake.model,
    modelRegistry: {
      async complete(_model: unknown, _request: unknown, options: { signal: AbortSignal }) {
        if (!options.signal.aborted)
          await new Promise<void>((resolve) =>
            options.signal.addEventListener("abort", () => resolve(), { once: true }),
          );
        return {
          ...response("unused"),
          content: [],
          stopReason: "aborted",
          errorMessage: "cancelled",
        } as AssistantMessage;
      },
    },
  });
  const controller = new WriterExecutionController();
  await controller.start(fake.ctx, "next");
  assert.equal(controller.cancel(root), true);
  await controller.whenIdle(root);
  const manifest = await loadExecutionManifest(root);
  assert.equal(manifest?.status, "cancelled");
  assert.equal(manifest?.attempts.length, 0);
  assert.deepEqual((await loadLedger(path.join(root, "Specs", "1.1.1-20-Exec.md"))).states, [
    "drafting",
  ]);
});

test("isolated prompt contains only bounded filesystem context and one private tool budget", async () => {
  const root = await project();
  const prompt = await buildExecutionPrompt(root);
  assert.match(prompt.systemPrompt, /creative-writing assistant/);
  assert.match(prompt.userPrompt, /SEALED BEAT CONTRACT/);
  assert.match(prompt.userPrompt, /Mara enters the station/);
  assert.ok(prompt.estimatedInputTokens <= 16_000);
  assert.equal(prompt.maxOutputTokens, 2_048);
  assert.doesNotMatch(prompt.userPrompt, /writer_manage_active_beat|Pi coding/);
});

test("mandatory execution context fails before a provider call when its budget is too small", async () => {
  const root = await project();
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    "spec:\n  validator: .pi/validator.py\nexecution:\n  max_estimated_input_tokens: 10\n",
  );
  await assert.rejects(
    () => buildExecutionPrompt(root),
    /Mandatory Beat 1 execution context exceeds/,
  );
});

test("one isolated candidate passes existing validation, evidence, and commit gates", async () => {
  const root = await project();
  const fake = context(root, [response("Mara enters the station.")]);
  const attempts: unknown[] = [];
  const result = await executeActiveBeat({
    ctx: fake.ctx,
    model: fake.model,
    signal: new AbortController().signal,
    onAttempt: async (attempt) => {
      attempts.push(attempt);
    },
  });
  assert.equal(result.complete, true);
  assert.equal(result.repaired, false);
  assert.equal(fake.requests.length, 1);
  assert.equal(attempts.length, 1);
  const ledger = await loadLedger(path.join(root, "Specs", "1.1.1-20-Exec.md"));
  assert.deepEqual(ledger.states, ["passed"]);
  assert.match(await readFile(path.join(root, "Scenes", "1.1.md"), "utf8"), /Mara enters/);
});

test("mechanical failure receives exactly one isolated repair attempt", async () => {
  const root = await project(
    "import json, pathlib, sys\ntext=pathlib.Path(sys.argv[sys.argv.index('--target')+1]).read_text()\nok='repaired' in text\nprint(json.dumps({'ok': ok, 'status': 'pass' if ok else 'fail', 'word_count': 4, 'target_words': 4, 'warnings': [], 'errors': [] if ok else ['missing repair']}))\n",
  );
  const fake = context(root, [response("bad draft"), response("Mara enters, repaired.")]);
  const outcomes: string[] = [];
  const result = await executeActiveBeat({
    ctx: fake.ctx,
    model: fake.model,
    signal: new AbortController().signal,
    onAttempt: async (attempt) => {
      outcomes.push(attempt.outcome);
    },
  });
  assert.equal(result.repaired, true);
  assert.deepEqual(outcomes, ["validation-failed", "candidate"]);
  assert.equal(fake.requests.length, 2);
  assert.match(JSON.stringify(fake.requests[1]), /missing repair/);
});

test("two invalid structured responses stop at the exact call ceiling", async () => {
  const root = await project();
  const invalid = {
    ...response("ignored"),
    content: [{ type: "text", text: "unstructured prose" }],
    stopReason: "stop",
  } as AssistantMessage;
  const fake = context(root, [invalid, invalid]);
  await assert.rejects(
    () =>
      executeActiveBeat({
        ctx: fake.ctx,
        model: fake.model,
        signal: new AbortController().signal,
        onAttempt: async () => {},
      }),
    /invalid structured output/,
  );
  assert.equal(fake.requests.length, 2);
  assert.deepEqual((await loadLedger(path.join(root, "Specs", "1.1.1-20-Exec.md"))).states, [
    "drafting",
  ]);
});

test("provider errors stop immediately without consuming the repair allowance", async () => {
  const root = await project();
  const failed = {
    ...response("unused"),
    content: [],
    stopReason: "error",
    errorMessage: "provider unavailable",
  } as AssistantMessage;
  const fake = context(root, [failed, response("must not be used")]);
  await assert.rejects(
    () =>
      executeActiveBeat({
        ctx: fake.ctx,
        model: fake.model,
        signal: new AbortController().signal,
        onAttempt: async () => {},
      }),
    /provider unavailable/,
  );
  assert.equal(fake.requests.length, 1);
});

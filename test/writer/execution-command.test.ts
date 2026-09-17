import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { executionCommitDisposition } from "../../src/pi/tools/transaction.js";

async function project(status = "pending"): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-execute-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, ".pi", "SYSTEM.md"), "system"),
    writeFile(path.join(root, ".pi", "APPEND_SYSTEM.md"), "append"),
    writeFile(path.join(root, ".pi", "validator.py"), "print('{}')"),
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "presets:\n  unused-broken:\n    assets:\n      prose: .pi/missing-unused.md\nspec:\n  validator: .pi/validator.py\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.11.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: 2026-08-23\ntarget: Scenes/1.11.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n### Acceptance\n\n- The arrival is shown.\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.11.1-20-Exec.md"),
      `---\nspec: 1.11.1-10-Spec.md\ntarget: Scenes/1.11.md\n---\n\n## Beat 1: Arrival\n\n- Status: ${status}\n\n### Acceptance\n\n- [ ] The arrival is shown.\n`,
    ),
  ]);
  await mkdir(path.join(root, ".writer"));
  await writeFile(
    path.join(root, ".writer", "session.json"),
    '{"activeSpec":"Specs/1.11.1-10-Spec.md","mode":"draft"}\n',
  );
  return root;
}

function environment(root: string, messages: string[]): WriterCommandEnvironment {
  const starts: string[] = [];
  return {
    pi: {
      sendUserMessage(message: string) {
        messages.push(message);
      },
    },
    ctx: {
      cwd: root,
      model: {
        provider: "test",
        id: "writer",
        maxTokens: 8_192,
        cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
      ui: { notify() {}, setStatus() {}, setWidget() {}, confirm: async () => true },
    },
    timelineBootstrap: {},
    writerExecution: {
      start(_ctx: unknown, scope: string) {
        starts.push(scope);
      },
      isRunning() {
        return false;
      },
      starts,
    },
  } as unknown as WriterCommandEnvironment;
}

test("execute starts one isolated beat by default without opening it in the command", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  await writerCommandRegistry.dispatch("execute", env);
  assert.match(
    await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8"),
    /Status: pending/,
  );
  assert.deepEqual((env.writerExecution as unknown as { starts: string[] }).starts, ["next"]);
  assert.deepEqual(messages, []);
});

test("execute next remains an alias for the one-beat boundary", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  await writerCommandRegistry.dispatch("execute next", env);
  assert.deepEqual((env.writerExecution as unknown as { starts: string[] }).starts, ["next"]);
});

test("execute all uses the explicit batch scope", async () => {
  const root = await project();
  const env = environment(root, []);
  await writerCommandRegistry.dispatch("execute all", env);
  assert.deepEqual((env.writerExecution as unknown as { starts: string[] }).starts, ["all"]);
});

test("commit termination follows the explicit execution scope", () => {
  const nextBeat = { beat: 1, complete: false, nextBeat: 2 };
  assert.equal(executionCommitDisposition("all", nextBeat).terminate, false);
  assert.match(executionCommitDisposition("all", nextBeat).text, /Continue full execution/);
  assert.equal(executionCommitDisposition("next", nextBeat).terminate, true);
  assert.match(executionCommitDisposition("next", nextBeat).text, /execute-next boundary/);
  assert.equal(
    executionCommitDisposition("all", { beat: 2, complete: true, nextBeat: null }).terminate,
    false,
  );
  assert.match(
    executionCommitDisposition("all", { beat: 2, complete: true, nextBeat: null }).text,
    /completion pipeline/,
  );
});

test("editing a passed beat asks the skill to classify same-version repair versus contract revision", async () => {
  const root = await project("passed");
  const ledgerPath = path.join(root, "Specs", "1.11.1-20-Exec.md");
  const before = await readFile(ledgerPath, "utf8");
  const messages: string[] = [];
  await writerCommandRegistry.dispatch(
    "beat edit 1 make the reveal quieter",
    environment(root, messages),
  );
  assert.equal(await readFile(ledgerPath, "utf8"), before);
  assert.match(messages[0], /originating at passed Beat 1/);
  assert.match(messages[0], /writer_begin_correction/);
  assert.match(messages[0], /keep this version/);
  assert.match(messages[0], /-10-Spec\.md and -20-Exec\.md/);
  assert.match(messages[0], /affected_beats/);
  assert.match(messages[0], /complete materialized contract/);
  assert.match(messages[0], /affected and previously unfinished beats start pending/);
  assert.match(messages[0], /writer_activate_revision/);
  assert.match(messages[0], /make the reveal quieter/);
});

test("a completed correction continues to renewed quality review instead of stopping at commit", () => {
  const disposition = executionCommitDisposition(
    undefined,
    { beat: 1, complete: true, nextBeat: null },
    true,
  );
  assert.equal(disposition.terminate, false);
  assert.match(disposition.text, /writer_record_gate/);
  assert.match(disposition.text, /writer_finalize/);
});

import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { executionCommitDisposition } from "../../src/pi/tools/transaction.js";
import { loadSessionState } from "../../src/project/session.js";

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
  return {
    pi: {
      sendUserMessage(message: string) {
        messages.push(message);
      },
    },
    ctx: {
      cwd: root,
      isIdle: () => true,
      abort() {},
      waitForIdle: async () => {},
      model: {
        provider: "test",
        id: "writer",
        maxTokens: 8_192,
        cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
      ui: { notify() {}, setStatus() {}, setWidget() {}, confirm: async () => true },
    },
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;
}

test("execute requests visible foreground writing without opening the beat in the command", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  await writerCommandRegistry.dispatch("execute", env);
  assert.match(
    await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8"),
    /Status: pending/,
  );
  assert.equal((await loadSessionState(root)).executionScope, "next");
  assert.equal(messages.length, 1);
  assert.match(messages[0], /only Beat 1/);
  assert.match(messages[0], /main conversation/);
  assert.match(messages[0], /Show the complete beat prose in chat before saving it/);
  assert.match(messages[0], /writer_replace_active_beat/);
  assert.match(messages[0], /record specific evidence/);
  assert.match(messages[0], /Stop immediately after this beat commits/);
  await assert.rejects(readFile(path.join(root, ".writer", "execution.json")), { code: "ENOENT" });
});

test("execute next remains an alias for the one-beat boundary", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  await writerCommandRegistry.dispatch("execute next", env);
  assert.equal((await loadSessionState(root)).executionScope, "next");
  assert.match(messages[0], /only Beat 1/);
});

test("execution and beat edit commands use configured templates", async () => {
  for (const [command, status, key, template] of [
    ["execute", "pending", "execute_next", "Custom {{spec}} beat {{beat}}"],
    ["execute all", "pending", "execute_all", "Custom {{spec}} beat {{beat}}"],
    [
      "beat edit 1 quieter",
      "pending",
      "beat_edit",
      "Custom {{spec}} beat {{beat}}: {{instruction}}",
    ],
    [
      "beat edit 1 quieter",
      "passed",
      "correction",
      "Custom {{spec}} beat {{beat}}: {{instruction}}",
    ],
  ]) {
    const root = await project(status);
    await writeFile(
      path.join(root, "writer.override.yaml"),
      `workflow_prompts:\n  ${key}: ${JSON.stringify(template)}\n`,
    );
    const messages: string[] = [];
    await writerCommandRegistry.dispatch(command, environment(root, messages));
    assert.deepEqual(messages, [
      `Custom Specs/1.11.1-10-Spec.md beat 1${command.startsWith("beat") ? ": quieter" : ""}`,
    ]);
  }
});

test("invalid workflow configuration cannot open an active beat", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    'workflow_prompts:\n  beat_edit: "{{unknown}}"\n',
  );
  const before = await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8");
  await assert.rejects(
    writerCommandRegistry.dispatch("beat edit 1 quieter", environment(root, [])),
    /unknown placeholder/,
  );
  assert.equal(await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8"), before);
});

test("execute all uses the explicit batch scope", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  await writerCommandRegistry.dispatch("execute all", env);
  assert.equal((await loadSessionState(root)).executionScope, "all");
  assert.match(messages[0], /remaining beats/);
  assert.match(messages[0], /refresh writer_get_context from the filesystem/);
  assert.match(messages[0], /do not start them automatically/);
});

test("declining execute all leaves session and ledger unchanged", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  env.ctx.ui.confirm = async () => false;
  const before = await loadSessionState(root);
  await writerCommandRegistry.dispatch("execute all", env);
  assert.deepEqual(await loadSessionState(root), before);
  assert.deepEqual(messages, []);
  assert.match(
    await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8"),
    /Status: pending/,
  );
});

test("execute refuses overlapping foreground turns without changing scope", async () => {
  const root = await project();
  const messages: string[] = [];
  const env = environment(root, messages);
  env.ctx.isIdle = () => false;
  await assert.rejects(writerCommandRegistry.dispatch("execute", env), /Interrupt it/);
  assert.equal((await loadSessionState(root)).executionScope, undefined);
  assert.deepEqual(messages, []);
});

test("execute cancel interrupts the conversation and preserves saved story state", async () => {
  const root = await project();
  const env = environment(root, []);
  await writerCommandRegistry.dispatch("execute", env);
  const before = await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8");
  const events: string[] = [];
  env.ctx.abort = () => {
    events.push("abort");
  };
  env.ctx.waitForIdle = async () => {
    events.push("idle");
  };
  await writerCommandRegistry.dispatch("execute cancel", env);
  assert.deepEqual(events, ["abort", "idle"]);
  assert.deepEqual(await loadSessionState(root), {
    activeSpec: "Specs/1.11.1-10-Spec.md",
    mode: "draft",
  });
  assert.equal(await readFile(path.join(root, "Specs", "1.11.1-20-Exec.md"), "utf8"), before);
});

test("execute status reports filesystem state instead of a stale isolated manifest", async () => {
  const root = await project();
  const env = environment(root, []);
  await writeFile(path.join(root, ".writer", "execution.json"), '{"status":"running"}');
  const notices: string[] = [];
  env.ctx.ui.notify = (message) => {
    notices.push(message);
  };
  await writerCommandRegistry.dispatch("execute status", env);
  assert.match(notices[0], /main conversation \(idle\)/);
  assert.match(notices[0], /Requested scope: none/);
  await writerCommandRegistry.dispatch("execute", env);
  assert.equal((await loadSessionState(root)).executionScope, "next");
});

test("commit termination follows the explicit execution scope", () => {
  const nextBeat = { beat: 1, complete: false, nextBeat: 2 };
  assert.equal(executionCommitDisposition("all", nextBeat).terminate, false);
  assert.match(executionCommitDisposition("all", nextBeat).text, /Continue full execution/);
  assert.equal(executionCommitDisposition("next", nextBeat).terminate, true);
  assert.match(executionCommitDisposition("next", nextBeat).text, /execute-next boundary/);
  assert.equal(
    executionCommitDisposition("all", { beat: 2, complete: true, nextBeat: null }).terminate,
    true,
  );
  assert.match(
    executionCommitDisposition("all", { beat: 2, complete: true, nextBeat: null }).text,
    /review and finalization remain separate/,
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

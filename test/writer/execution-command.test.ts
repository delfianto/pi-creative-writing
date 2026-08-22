import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";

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
      path.join(root, "Specs", "1.11-v1-Spec.md"),
      "---\nstatus: sealed\nsealed: 2026-08-23\ntarget: Scenes/1.11.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n### Acceptance\n\n- The arrival is shown.\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.11-v1-Run.md"),
      `---\nspec: 1.11-v1-Spec.md\ntarget: Scenes/1.11.md\n---\n\n## Beat 1: Arrival\n\n- Status: ${status}\n\n### Acceptance\n\n- [ ] The arrival is shown.\n`,
    ),
  ]);
  await mkdir(path.join(root, ".writer"));
  await writeFile(
    path.join(root, ".writer", "session.json"),
    '{"activeSpec":"Specs/1.11-v1-Spec.md","mode":"draft"}\n',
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
      ui: { notify() {}, setStatus() {}, setWidget() {} },
    },
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;
}

test("execute opens a pending beat and hands one guarded transaction to the model", async () => {
  const root = await project();
  const messages: string[] = [];
  await writerCommandRegistry.dispatch("execute", environment(root, messages));
  assert.match(
    await readFile(path.join(root, "Specs", "1.11-v1-Run.md"), "utf8"),
    /Status: drafting/,
  );
  assert.match(messages[0], /Use the story-spec skill to execute Beat 1/);
  assert.match(messages[0], /writer_manage_active_beat/);
  assert.match(messages[0], /Do not begin the next beat/);
});

test("editing a passed beat requests a new story-spec revision without changing old files", async () => {
  const root = await project("passed");
  const ledgerPath = path.join(root, "Specs", "1.11-v1-Run.md");
  const before = await readFile(ledgerPath, "utf8");
  const messages: string[] = [];
  await writerCommandRegistry.dispatch(
    "beat edit 1 make the reveal quieter",
    environment(root, messages),
  );
  assert.equal(await readFile(ledgerPath, "utf8"), before);
  assert.match(messages[0], /originating at passed Beat 1/);
  assert.match(messages[0], /writer_activate_revision/);
  assert.match(messages[0], /make the reveal quieter/);
});

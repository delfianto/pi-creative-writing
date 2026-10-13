import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry, writerCommands } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { loadSessionState } from "../../src/project/session.js";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-preset-command-"));
  await mkdir(path.join(root, ".pi"));
  await writeFile(path.join(root, ".pi", "writer.yaml"), "presets:\n  literary:\n    assets: {}\n");
  return root;
}

function environment(root: string): WriterCommandEnvironment {
  return {
    pi: { async setModel() {}, setThinkingLevel() {} },
    ctx: {
      cwd: root,
      ui: {
        async select() {
          return "literary";
        },
        notify() {},
        setStatus() {},
        setWidget() {},
      },
    },
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;
}

test("uses the base preset command for interactive and direct activation", async () => {
  const root = await project();
  const commandEnvironment = environment(root);

  await writerCommandRegistry.dispatch("preset", commandEnvironment);
  assert.equal((await loadSessionState(root)).activePreset, "literary");

  await writerCommandRegistry.dispatch("preset literary", commandEnvironment);
  assert.equal((await loadSessionState(root)).activePreset, "literary");
});

test("does not register the old preset use command path", () => {
  assert.equal(
    writerCommands.some((command) => command.path.join(" ") === "preset use"),
    false,
  );
});

test("does not register the old preset status command", () => {
  assert.equal(
    writerCommands.some((command) => command.path.join(" ") === "preset status"),
    false,
  );
});

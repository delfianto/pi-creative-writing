import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { storySpecLabel } from "../../src/project/artifacts.js";
import { listStorySpecs } from "../../src/project/spec-discovery.js";
import { loadSessionState } from "../../src/project/session.js";

test("renders compact chapter and revision labels", () => {
  assert.equal(storySpecLabel("Specs/1.04.1/1.04.1-10-Spec.md"), "1.04.1");
});

test("lists only convention-named story specs recursively", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const specs = path.join(root, "Specs");
  await mkdir(path.join(specs, "Arc-01"), { recursive: true });
  await Promise.all([
    writeFile(path.join(specs, "1.01.1-10-Spec.md"), ""),
    writeFile(path.join(specs, "10.1-10-Spec.md"), ""),
    writeFile(path.join(specs, "Arc-01", "2.3-10-Spec.md"), ""),
    writeFile(path.join(specs, "notes.md"), ""),
    writeFile(path.join(specs, "1.01-v1-Spec.md"), ""),
    writeFile(path.join(specs, "1.01-v1-spec.md"), ""),
    writeFile(path.join(specs, "Chapter-01-v1-Spec.md"), ""),
  ]);

  assert.deepEqual(await listStorySpecs(root, "Specs"), [
    "Specs/1.01.1-10-Spec.md",
    "Specs/10.1-10-Spec.md",
    "Specs/Arc-01/2.3-10-Spec.md",
  ]);
});

test("selects a compact identity while persisting the full spec path", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const directory = path.join(root, "Specs", "1.04.1");
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(directory, { recursive: true }),
  ]);
  await Promise.all([
    writeFile(
      path.join(directory, "1.04.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: now\ntarget: Scenes/1.04.md\n---\n\n### Beat 1: Test (~10 words)\n\n**Acceptance Criteria:**\n\n- The beat works.\n",
    ),
    writeFile(
      path.join(directory, "1.04.1-20-Exec.md"),
      "---\nstatus: pending\n---\n\n## Beat 1: Test\n\n- Status: pending\n\n### Acceptance\n\n- [ ] The beat works.\n",
    ),
  ]);
  const prompts: Array<{ prompt: string; options: string[] }> = [];
  const notifications: string[] = [];
  const environment = {
    pi: {},
    ctx: {
      cwd: root,
      ui: {
        async select(prompt: string, options: string[]) {
          prompts.push({ prompt, options });
          return "1.04.1";
        },
        notify(message: string) {
          notifications.push(message);
        },
        setStatus() {},
        setWidget() {},
      },
    },
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;

  await writerCommandRegistry.dispatch("spec", environment);

  assert.deepEqual(prompts, [{ prompt: "Select story spec:", options: ["1.04.1"] }]);
  assert.equal((await loadSessionState(root)).activeSpec, "Specs/1.04.1/1.04.1-10-Spec.md");
  assert.equal(notifications.at(-1), "Active spec: 1.04.1");
});

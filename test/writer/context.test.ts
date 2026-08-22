import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig } from "../../.pi/extensions/writer/src/config.js";
import { assembleContext } from "../../.pi/extensions/writer/src/context.js";

test("assembles only beat-linked lore and bounded local context", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  await mkdir(path.join(root, "Lore", "Characters"), { recursive: true });
  await mkdir(path.join(root, "Scenes"), { recursive: true });
  await mkdir(path.join(root, "Specs"), { recursive: true });
  const specPath = path.join(root, "Specs", "Chapter-01-v1-Spec.md");
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await writeFile(
    specPath,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n[[Mara]] enters quietly.\n",
  );
  await writeFile(target, "Previous scene prose.");
  await writeFile(
    path.join(root, "Lore", "Characters", "Mara.md"),
    "# Mara\n\nShe hates thunderstorms.",
  );
  await writeFile(path.join(root, "Lore", "Characters", "Calder.md"), "# Calder\n\nNot relevant.");
  const snapshot = await assembleContext({
    root,
    config: defaultConfig,
    spec: { path: specPath, target, sealed: true },
    beatIndex: 0,
  });
  assert.match(snapshot.contract, /\[\[Mara\]\]/);
  assert.equal(snapshot.lore.length, 1);
  assert.equal(snapshot.lore[0].path, "Lore/Characters/Mara.md");
  assert.equal(snapshot.precedingProse, "Previous scene prose.");
  assert.equal(snapshot.activeProse, "");
});

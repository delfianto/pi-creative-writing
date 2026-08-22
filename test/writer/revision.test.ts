import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { activateNextRevision } from "../../src/project/revision.js";
import { loadSessionState } from "../../src/project/session.js";

const spec = (version: number, status = "sealed") =>
  `---\nstatus: ${status}\nsealed: 2026-08-23\ntarget: Scenes/1.11.md\n---\n\n### Beat 1: Revision (~100 words)\n`;
const ledger =
  "---\nspec: 1.11-v2-Spec.md\ntarget: Scenes/1.11.md\n---\n\n## Beat 1: Revision\n\n- Status: pending\n";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-revision-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, "Specs", "1.11-v1-Spec.md"), spec(1)),
    writeFile(path.join(root, "Specs", "1.11-v2-Spec.md"), spec(2)),
    writeFile(path.join(root, "Specs", "1.11-v2-Run.md"), ledger),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.11-v1-Spec.md","mode":"draft"}\n',
    ),
  ]);
  return root;
}

test("activates only the sealed immediate revision and switches to rewrite mode", async () => {
  const root = await project();
  const original = await readFile(path.join(root, "Specs", "1.11-v1-Spec.md"), "utf8");
  assert.equal(await activateNextRevision(root, "Specs/1.11-v2-Spec.md"), "Specs/1.11-v2-Spec.md");
  assert.deepEqual(await loadSessionState(root), {
    activeSpec: "Specs/1.11-v2-Spec.md",
    mode: "rewrite",
  });
  assert.equal(await readFile(path.join(root, "Specs", "1.11-v1-Spec.md"), "utf8"), original);
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Expected revision v3/,
  );
  await writeFile(
    path.join(root, "Specs", "1.11-v3-Spec.md"),
    "---\nstatus: sealed\nsealed: now\ntarget: Scenes/Other.md\n---\n",
  );
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v3-Spec.md"),
    /must retain the active spec's manuscript target/,
  );
});

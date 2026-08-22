import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listStorySpecs } from "../../src/project/spec-discovery.js";

test("lists only convention-named story specs recursively", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const specs = path.join(root, "Specs");
  await mkdir(path.join(specs, "Arc-01"), { recursive: true });
  await Promise.all([
    writeFile(path.join(specs, "1.01-v1-Spec.md"), ""),
    writeFile(path.join(specs, "10-v1-Spec.md"), ""),
    writeFile(path.join(specs, "Arc-01", "2-v3-Spec.md"), ""),
    writeFile(path.join(specs, "notes.md"), ""),
    writeFile(path.join(specs, "1.01-v1-spec.md"), ""),
    writeFile(path.join(specs, "Chapter-01-v1-Spec.md"), ""),
  ]);

  assert.deepEqual(await listStorySpecs(root, "Specs"), [
    "Specs/1.01-v1-Spec.md",
    "Specs/10-v1-Spec.md",
    "Specs/Arc-01/2-v3-Spec.md",
  ]);
});

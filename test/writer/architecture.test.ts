import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const sourceRoot = fileURLToPath(new URL("../../src/", import.meta.url));
const inwardCapabilities = ["project", "workflow", "prompt", "timeline", "shared"];

async function typescriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map(async (entry) => {
        const pathname = path.join(directory, entry.name);
        if (entry.isDirectory()) return typescriptFiles(pathname);
        return entry.isFile() && entry.name.endsWith(".ts") ? [pathname] : [];
      }),
    )
  ).flat();
}

test("keeps the source root as a composition root plus capability directories", async () => {
  const entries = await readdir(sourceRoot, { withFileTypes: true });
  assert.deepEqual(
    entries.filter((entry) => entry.isFile()).map((entry) => entry.name),
    ["index.ts"],
  );
  assert.deepEqual(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(),
    ["execution", "pi", "project", "prompt", "shared", "timeline", "workflow"],
  );
});

test("prevents inward capabilities from importing Pi adapters", async () => {
  for (const capability of inwardCapabilities) {
    for (const pathname of await typescriptFiles(path.join(sourceRoot, capability))) {
      const source = await readFile(pathname, "utf8");
      assert.doesNotMatch(source, /from\s+["'][^"']*(?:^|\/)pi\//m, pathname);
    }
  }
});

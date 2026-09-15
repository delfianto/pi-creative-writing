import { readdir } from "node:fs/promises";
import path from "node:path";
import { storyIdentity } from "./artifacts.js";

const storySpecName = /^\d+(?:\.\d+)?-v\d+-Spec\.md$/;

export async function listStorySpecs(root: string, specsDirectory: string): Promise<string[]> {
  const directory = path.resolve(root, specsDirectory);
  const matches: string[] = [];

  async function visit(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        const entryPath = path.join(current, entry.name);
        if (entry.isDirectory()) return visit(entryPath);
        if (entry.isFile() && (storySpecName.test(entry.name) || storyIdentity(entry.name)))
          matches.push(path.relative(root, entryPath));
      }),
    );
  }

  await visit(directory);
  return matches.sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

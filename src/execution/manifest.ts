import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type WriterExecutionManifest } from "./types.js";

export const executionManifestPath = (root: string): string =>
  path.join(root, ".writer", "execution.json");

export async function loadExecutionManifest(
  root: string,
): Promise<WriterExecutionManifest | undefined> {
  try {
    return JSON.parse(
      await readFile(executionManifestPath(root), "utf8"),
    ) as WriterExecutionManifest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function saveExecutionManifest(
  root: string,
  manifest: WriterExecutionManifest,
): Promise<void> {
  const target = executionManifestPath(root);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export function formatExecutionManifest(manifest: WriterExecutionManifest): string {
  const usage = manifest.attempts.reduce(
    (total, attempt) => ({
      input: total.input + (attempt.usage?.input ?? 0),
      output: total.output + (attempt.usage?.output ?? 0),
      cacheRead: total.cacheRead + (attempt.usage?.cacheRead ?? 0),
      reasoning: total.reasoning + (attempt.usage?.reasoning ?? 0),
      cost: total.cost + (attempt.usage?.cost.total ?? 0),
    }),
    { input: 0, output: 0, cacheRead: 0, reasoning: 0, cost: 0 },
  );
  return [
    `Writer execution: ${manifest.status}`,
    `Scope: ${manifest.scope}`,
    `Model: ${manifest.model}`,
    manifest.activeBeat ? `Active beat: ${manifest.activeBeat}` : "",
    `Committed beats: ${manifest.completedBeats.join(", ") || "none"}`,
    `Calls: ${manifest.attempts.length}`,
    `Tokens: ${usage.input} input · ${usage.cacheRead} cached · ${usage.output} output${usage.reasoning ? ` · ${usage.reasoning} reasoning` : ""}`,
    `Cost: $${usage.cost.toFixed(6)}`,
    manifest.error ? `Error: ${manifest.error}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

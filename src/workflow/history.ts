import { readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parse, stringify } from "yaml";
import { artifactPath } from "../project/artifacts.js";

export async function readOptional(pathname: string): Promise<string> {
  try {
    return await readFile(pathname, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export async function writeAtomic(pathname: string, source: string): Promise<void> {
  const temporary = `${pathname}.${randomUUID()}.tmp`;
  await writeFile(temporary, source, "utf8");
  await rename(temporary, pathname);
}

export function updateMetadata(source: string, fields: Record<string, unknown>): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  const previous = match ? parse(match[1]) : {};
  if (!previous || typeof previous !== "object" || Array.isArray(previous))
    throw new Error("Expected frontmatter mapping.");
  return `---\n${stringify({ ...previous, ...fields })}---\n${source.slice(match?.[0].length ?? 0)}`;
}

export async function appendChange(
  spec: string,
  id: string,
  record: Record<string, unknown>,
): Promise<void> {
  const pathname = artifactPath(spec, "changes");
  const source = await readOptional(pathname);
  if (source.includes(`<!-- change:${id} -->`)) return;
  const payload = JSON.stringify(record, null, 2);
  const fence = "~".repeat(
    Math.max(3, ...[...payload.matchAll(/~+/g)].map((match) => match[0].length + 1)),
  );
  await writeAtomic(
    pathname,
    `${source.trimEnd() || "# Changes"}\n\n<!-- change:${id} -->\n## ${id}\n\n${fence}json\n${payload}\n${fence}\n`,
  );
}

export async function staleGate(spec: string): Promise<void> {
  const pathname = artifactPath(spec, "gate");
  const source = await readOptional(pathname);
  if (source) await writeAtomic(pathname, updateMetadata(source, { status: "stale" }));
}

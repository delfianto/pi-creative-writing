import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { type WriterConfig } from "../project/config.js";
import { digestText, type DiscoveredChapter } from "./model.js";

function optionalFrontmatter(source: string): Record<string, unknown> {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  try {
    const value = parse(match[1]);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function titleFor(source: string, filename: string, data: Record<string, unknown>): string {
  if (typeof data.title === "string" && data.title.trim()) return data.title.trim();
  return /^#\s+(.+)$/m.exec(source)?.[1]?.trim() || path.basename(filename, path.extname(filename));
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

async function markdownFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(
      entries
        .filter((entry) => !entry.name.startsWith("."))
        .map(async (entry) => {
          const pathname = path.join(directory, entry.name);
          if (entry.isDirectory()) return markdownFiles(pathname);
          return entry.isFile() && /\.md$/i.test(entry.name) ? [pathname] : [];
        }),
    );
    return nested.flat();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function discoverChapters(
  root: string,
  config: WriterConfig,
): Promise<DiscoveredChapter[]> {
  const scenes = path.resolve(root, config.paths.scenes);
  const timeline = path.resolve(root, config.continuity.timeline);
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const chapters = await Promise.all(
    (await markdownFiles(scenes))
      .filter((pathname) => path.resolve(pathname) !== timeline)
      .map(async (pathname) => {
        const source = await readFile(pathname, "utf8");
        const data = optionalFrontmatter(source);
        return {
          path: path.relative(root, pathname),
          absolutePath: pathname,
          title: titleFor(source, pathname, data),
          digest: digestText(source),
          chars: source.length,
          words: source.trim() ? source.trim().split(/\s+/).length : 0,
          orderHint: numeric(data.order ?? data.chapter),
        };
      }),
  );
  return chapters.sort((left, right) => {
    if (left.orderHint !== null && right.orderHint !== null && left.orderHint !== right.orderHint)
      return left.orderHint - right.orderHint;
    if (left.orderHint !== null && right.orderHint === null) return -1;
    if (left.orderHint === null && right.orderHint !== null) return 1;
    return collator.compare(left.path, right.path);
  });
}

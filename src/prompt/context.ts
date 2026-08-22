import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../project/config.js";
import { loadTimelineIndex } from "../timeline/repository.js";
import { selectTimelineContext } from "../timeline/retrieval.js";
import { findBeatSpans } from "../workflow/markers.js";
import { type StorySpec } from "../workflow/spec.js";

async function readOptional(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

async function markdownFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map(async (entry) => {
        const item = path.join(directory, entry.name);
        if (entry.isDirectory()) return markdownFiles(item);
        return entry.isFile() && entry.name.endsWith(".md") ? [item] : [];
      }),
    );
    return nested.flat();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function activeBeatContract(spec: string, beatIndex: number): string {
  const number = beatIndex + 1;
  const heading = new RegExp(`^### Beat ${number}:.*$`, "mi").exec(spec);
  if (!heading || heading.index === undefined) return "";
  const start = heading.index;
  const next = /^### Beat \d+:/gim;
  next.lastIndex = start + heading[0].length;
  const end = next.exec(spec)?.index ?? spec.length;
  return spec.slice(start, end).trim();
}

function requestedEntities(contract: string): string[] {
  return [...contract.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)].map((match) =>
    match[1].trim().toLowerCase(),
  );
}

function proseTail(manuscript: string, maxChars = 4_000): string {
  return manuscript.length <= maxChars ? manuscript : manuscript.slice(-maxChars);
}

export interface ContextSnapshot {
  beat: number;
  contract: string;
  precedingProse: string;
  activeProse: string;
  lore: Array<{ path: string; content: string }>;
  style: string;
  continuity: string;
  sources: string[];
}

export async function assembleContext(options: {
  root: string;
  config: WriterConfig;
  spec: StorySpec;
  beatIndex: number;
}): Promise<ContextSnapshot> {
  const specSource = await readFile(options.spec.path, "utf8");
  const contract = activeBeatContract(specSource, options.beatIndex);
  const manuscript = await readOptional(options.spec.target);
  const spans = findBeatSpans(manuscript);
  const precedingProse =
    options.beatIndex > 0 ? (spans.get(options.beatIndex)?.prose ?? "") : proseTail(manuscript);
  const activeProse = spans.get(options.beatIndex + 1)?.prose ?? "";
  const entities = requestedEntities(contract);
  const loreRoot = path.resolve(options.root, options.config.paths.lore);
  const candidates = await markdownFiles(loreRoot);
  let remaining = options.config.context.maxLoreChars;
  const lore: Array<{ path: string; content: string }> = [];
  for (const file of candidates) {
    if (remaining <= 0) break;
    const base = path.basename(file, ".md").toLowerCase();
    if (!entities.includes(base)) continue;
    const content = (await readFile(file, "utf8")).slice(0, remaining);
    lore.push({ path: path.relative(options.root, file), content });
    remaining -= content.length;
  }
  const styleFiles = [options.config.style.system, options.config.style.appendSystem];
  const styleContents = await Promise.all(
    styleFiles.map((file) => readOptional(path.resolve(options.root, file))),
  );
  const style = styleContents.filter(Boolean).join("\n\n");
  const styleSources = styleFiles.filter((_, index) => Boolean(styleContents[index]));
  let continuity = "";
  try {
    continuity = selectTimelineContext(await loadTimelineIndex(options.root, options.config), {
      source: path.relative(options.root, options.spec.target),
      beforeBeat: options.beatIndex + 1,
      terms: entities,
      recent: options.config.context.recentScenes,
      maxChars: options.config.continuity.maxContextChars,
    });
  } catch {
    // Timeline corruption is reported by /writer timeline audit; it must not block normal drafting.
  }
  const sources = [
    path.relative(options.root, options.spec.path),
    ...lore.map((item) => item.path),
    ...styleSources,
    ...(continuity ? [options.config.continuity.timeline] : []),
  ];
  return {
    beat: options.beatIndex + 1,
    contract,
    precedingProse,
    activeProse,
    lore,
    style,
    continuity,
    sources,
  };
}

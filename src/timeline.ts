import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { type WriterConfig } from "./config.js";
import { findBeatSpans } from "./markers.js";

export const TIMELINE_VERSION = 1;
export const EXTRACTION_VERSION = 1;

export interface TimelineThreads {
  opened: string[];
  advanced: string[];
  resolved: string[];
}

export interface TimelineSegment {
  digest?: string;
  label: string;
  storyTime: string | null;
  locations: string[];
  pov: string[];
  summary: string;
  changes: string[];
  threads: TimelineThreads;
  entities: string[];
  warnings: string[];
}

export interface TimelineEntry extends TimelineSegment {
  source: string;
  digest: string;
  title: string;
  narrativeOrder: number;
  segments: TimelineSegment[];
  updatedAt: string;
}

export interface TimelineIndex {
  version: number;
  extractionVersion: number;
  timeline: string;
  updatedAt: string;
  entries: TimelineEntry[];
}

export interface DiscoveredChapter {
  path: string;
  absolutePath: string;
  title: string;
  digest: string;
  chars: number;
  words: number;
  orderHint: number | null;
}

export interface TimelineAudit {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stale: string[];
}

const indexPath = (root: string) => path.join(root, ".writer", "timeline.json");

function stringArray(value: unknown, limit = 12): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => item.trim().slice(0, 500))
    .slice(0, limit);
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : null;
}

function threads(value: unknown): TimelineThreads {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    opened: stringArray(source.opened),
    advanced: stringArray(source.advanced),
    resolved: stringArray(source.resolved),
  };
}

export function normalizeTimelineSegment(value: unknown, fallbackLabel: string): TimelineSegment {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Timeline analysis must be a JSON object.");
  const source = value as Record<string, unknown>;
  const summary = nullableString(source.summary);
  if (!summary) throw new Error("Timeline analysis must include a non-empty summary.");
  return {
    label: nullableString(source.label) ?? fallbackLabel,
    storyTime: nullableString(source.story_time ?? source.storyTime),
    locations: stringArray(source.locations),
    pov: stringArray(source.pov),
    summary: summary.slice(0, 1_200),
    changes: stringArray(source.changes, 10),
    threads: threads(source.threads),
    entities: stringArray(source.entities, 16),
    warnings: stringArray(source.warnings, 10),
  };
}

export function normalizeChapterAnalysis(
  value: unknown,
  fallbackTitle: string,
): TimelineSegment & {
  title: string;
  segments: TimelineSegment[];
} {
  const chapter = normalizeTimelineSegment(value, fallbackTitle);
  const source = value as Record<string, unknown>;
  const title = nullableString(source.title) ?? fallbackTitle;
  const segments = Array.isArray(source.segments)
    ? source.segments
        .slice(0, 64)
        .map((item, index) => normalizeTimelineSegment(item, `Segment ${index + 1}`))
    : [];
  return { ...chapter, title, segments };
}

export function digestText(source: string): string {
  return createHash("sha256").update(source).digest("hex");
}

async function atomicWrite(pathname: string, content: string): Promise<void> {
  await mkdir(path.dirname(pathname), { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, pathname);
}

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
  const heading = /^#\s+(.+)$/m.exec(source)?.[1]?.trim();
  return heading || path.basename(filename, path.extname(filename));
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

async function markdownFiles(directory: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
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

export async function loadTimelineIndex(
  root: string,
  config: WriterConfig,
): Promise<TimelineIndex> {
  try {
    const value = JSON.parse(await readFile(indexPath(root), "utf8")) as TimelineIndex;
    if (value.version !== TIMELINE_VERSION || !Array.isArray(value.entries))
      throw new Error("Unsupported timeline index version.");
    if (value.timeline !== config.continuity.timeline)
      throw new Error(
        `Timeline index targets ${value.timeline}, but configuration targets ${config.continuity.timeline}. Rebuild it.`,
      );
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {
      version: TIMELINE_VERSION,
      extractionVersion: EXTRACTION_VERSION,
      timeline: config.continuity.timeline,
      updatedAt: new Date(0).toISOString(),
      entries: [],
    };
  }
}

function bullets(label: string, values: string[]): string[] {
  return values.length ? [`- ${label}:`, ...values.map((value) => `  - ${value}`)] : [];
}

function renderSegment(segment: TimelineSegment, level: number): string {
  const lines = [
    `${"#".repeat(level)} ${segment.label}`,
    "",
    `- Story time: ${segment.storyTime ?? "unknown"}`,
    `- Location: ${segment.locations.join("; ") || "unknown"}`,
    `- POV: ${segment.pov.join("; ") || "unknown"}`,
    "",
    segment.summary,
    "",
    ...bullets("Changes", segment.changes),
    ...bullets("Threads opened", segment.threads.opened),
    ...bullets("Threads advanced", segment.threads.advanced),
    ...bullets("Threads resolved", segment.threads.resolved),
    ...bullets("Entities", segment.entities),
    ...bullets("Uncertainty", segment.warnings),
  ];
  return lines.join("\n").trimEnd();
}

export function renderTimeline(index: TimelineIndex): string {
  const entries = [...index.entries].sort((a, b) => a.narrativeOrder - b.narrativeOrder);
  const body = entries
    .map((entry) => {
      const chapter = renderSegment({ ...entry, label: entry.title }, 2);
      const segments = entry.segments.map((segment) => renderSegment(segment, 3)).join("\n\n");
      return [
        chapter,
        `\n<!-- writer-source: ${entry.source} | sha256: ${entry.digest} -->`,
        segments,
      ]
        .filter(Boolean)
        .join("\n\n");
    })
    .join("\n\n");
  return [
    "---",
    "type: writer-timeline",
    `version: ${TIMELINE_VERSION}`,
    `updated: ${index.updatedAt}`,
    "---",
    "",
    "# Plot Timeline",
    "",
    "> [!info] Derived continuity index",
    "> This file summarizes manuscript state. The manuscript and sealed story specs remain authoritative.",
    "",
    body || "_No chapters have been indexed._",
    "",
  ].join("\n");
}

export async function saveTimelineIndex(
  root: string,
  config: WriterConfig,
  index: TimelineIndex,
): Promise<void> {
  const normalized: TimelineIndex = {
    ...index,
    version: TIMELINE_VERSION,
    extractionVersion: EXTRACTION_VERSION,
    timeline: config.continuity.timeline,
    updatedAt: new Date().toISOString(),
    entries: [...index.entries].sort((a, b) => a.narrativeOrder - b.narrativeOrder),
  };
  await atomicWrite(indexPath(root), `${JSON.stringify(normalized, null, 2)}\n`);
  await atomicWrite(path.resolve(root, config.continuity.timeline), renderTimeline(normalized));
}

export async function upsertTimelineEntry(
  root: string,
  config: WriterConfig,
  entry: TimelineEntry,
): Promise<void> {
  const index = await loadTimelineIndex(root, config);
  const entries = index.entries.filter((item) => item.source !== entry.source);
  entries.push(entry);
  await saveTimelineIndex(root, config, { ...index, entries });
}

export function selectTimelineContext(
  index: TimelineIndex,
  options: {
    source?: string;
    beforeBeat?: number;
    terms?: string[];
    recent: number;
    maxChars: number;
  },
): string {
  if (options.maxChars <= 0 || !index.entries.length) return "";
  const ordered = [...index.entries].sort((a, b) => a.narrativeOrder - b.narrativeOrder);
  const current = options.source
    ? ordered.findIndex((entry) => entry.source === options.source)
    : ordered.length;
  const boundary = current < 0 ? ordered.length : current;
  const eligible = ordered.slice(0, boundary);
  const recent = eligible.slice(Math.max(0, eligible.length - options.recent));
  if (current >= 0 && options.beforeBeat !== undefined) {
    const currentEntry = ordered[current];
    const priorSegments = currentEntry.segments.filter((segment) => {
      const number = /^Beat\s+(\d+)$/i.exec(segment.label)?.[1];
      return number !== undefined && Number(number) < options.beforeBeat!;
    });
    if (priorSegments.length) {
      recent.push({
        ...currentEntry,
        source: `${currentEntry.source} (prior beats only)`,
        title: `${currentEntry.title} — prior beats`,
        storyTime: priorSegments.at(-1)?.storyTime ?? null,
        locations: priorSegments.at(-1)?.locations ?? [],
        pov: [...new Set(priorSegments.flatMap((segment) => segment.pov))],
        summary: priorSegments
          .map((segment) => `${segment.label}: ${segment.summary}`)
          .join(" ")
          .slice(0, 1_200),
        changes: [...new Set(priorSegments.flatMap((segment) => segment.changes))].slice(-12),
        threads: {
          opened: [...new Set(priorSegments.flatMap((segment) => segment.threads.opened))],
          advanced: [...new Set(priorSegments.flatMap((segment) => segment.threads.advanced))],
          resolved: [...new Set(priorSegments.flatMap((segment) => segment.threads.resolved))],
        },
        entities: [...new Set(priorSegments.flatMap((segment) => segment.entities))],
        warnings: [...new Set(priorSegments.flatMap((segment) => segment.warnings))],
        segments: [],
      });
    }
  }
  const needles = (options.terms ?? []).map((term) => term.toLowerCase()).filter(Boolean);
  const matching = needles.length
    ? eligible.filter((entry) => {
        const haystack = JSON.stringify(entry).toLowerCase();
        return needles.some((term) => haystack.includes(term));
      })
    : [];
  const prioritized = [...recent].reverse().concat([...matching].reverse());
  const selected: TimelineEntry[] = [];
  const seen = new Set<string>();
  let used = 0;
  let omitted = false;
  for (const entry of prioritized) {
    if (seen.has(entry.source)) continue;
    seen.add(entry.source);
    const rendered = `SOURCE: ${entry.source}\n${renderSegment({ ...entry, label: entry.title }, 3)}`;
    if (used + rendered.length + (selected.length ? 2 : 0) > options.maxChars) {
      omitted = true;
      continue;
    }
    selected.push(entry);
    used += rendered.length + (selected.length > 1 ? 2 : 0);
  }
  if (!selected.length && prioritized.length) {
    const suffix = "\n[… entry truncated by configured continuity budget …]";
    return `${`SOURCE: ${prioritized[0].source}\n${renderSegment(
      { ...prioritized[0], label: prioritized[0].title },
      3,
    )}`.slice(0, Math.max(0, options.maxChars - suffix.length))}${suffix}`.slice(
      0,
      options.maxChars,
    );
  }
  const chosen = selected
    .sort((a, b) => a.narrativeOrder - b.narrativeOrder)
    .map(
      (entry) => `SOURCE: ${entry.source}\n${renderSegment({ ...entry, label: entry.title }, 3)}`,
    )
    .join("\n\n");
  const suffix = omitted ? "\n\n[… continuity entries omitted by configured budget …]" : "";
  return `${chosen}${suffix}`.slice(0, options.maxChars);
}

export async function hasCurrentContinuity(
  root: string,
  config: WriterConfig,
  sourcePath: string,
  beat: number,
): Promise<boolean> {
  const source = await readFile(sourcePath, "utf8");
  const relative = path.relative(root, sourcePath);
  const index = await loadTimelineIndex(root, config);
  const entry = index.entries.find(
    (item) => item.source === relative && item.digest === digestText(source),
  );
  if (!entry) return false;
  const spans = findBeatSpans(source);
  const hashedBeatsCurrent = entry.segments.every((segment) => {
    if (!segment.digest) return true;
    const number = /^Beat\s+(\d+)$/i.exec(segment.label)?.[1];
    return (
      number !== undefined && digestText(spans.get(Number(number))?.prose ?? "") === segment.digest
    );
  });
  const active = entry.segments.find((segment) => segment.label === `Beat ${beat}`);
  return Boolean(
    hashedBeatsCurrent &&
    active?.digest &&
    digestText(spans.get(beat)?.prose ?? "") === active.digest,
  );
}

export async function auditTimeline(root: string, config: WriterConfig): Promise<TimelineAudit> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stale: string[] = [];
  let index: TimelineIndex;
  let indexExists = true;
  try {
    if (!(await stat(indexPath(root))).isFile()) indexExists = false;
  } catch {
    indexExists = false;
  }
  if (!indexExists) errors.push(".writer/timeline.json does not exist.");
  try {
    index = await loadTimelineIndex(root, config);
  } catch (error) {
    return { ok: false, errors: [(error as Error).message], warnings, stale };
  }
  try {
    const timelinePath = path.resolve(root, config.continuity.timeline);
    if (!(await stat(timelinePath)).isFile())
      errors.push(`${config.continuity.timeline} is not a file.`);
    else if ((await readFile(timelinePath, "utf8")) !== renderTimeline(index))
      errors.push(`${config.continuity.timeline} is out of sync with .writer/timeline.json.`);
  } catch {
    errors.push(`${config.continuity.timeline} does not exist.`);
  }
  const seen = new Set<string>();
  for (const entry of index.entries) {
    if (seen.has(entry.source)) errors.push(`Duplicate timeline source: ${entry.source}`);
    seen.add(entry.source);
    let source: string;
    try {
      source = await readFile(path.resolve(root, entry.source), "utf8");
    } catch {
      errors.push(`Timeline source does not exist: ${entry.source}`);
      continue;
    }
    if (digestText(source) !== entry.digest) stale.push(entry.source);
    const hashedSegments = entry.segments.filter((segment) => segment.digest);
    if (hashedSegments.length) {
      try {
        const spans = findBeatSpans(source);
        for (const segment of hashedSegments) {
          const number = /^Beat\s+(\d+)$/i.exec(segment.label)?.[1];
          if (
            number === undefined ||
            digestText(spans.get(Number(number))?.prose ?? "") !== segment.digest
          )
            stale.push(`${entry.source}#${segment.label}`);
        }
      } catch (error) {
        errors.push(
          `Cannot validate beat continuity in ${entry.source}: ${(error as Error).message}`,
        );
      }
    }
    if (!entry.summary.trim()) errors.push(`Timeline entry has no summary: ${entry.source}`);
    if (entry.warnings.length)
      warnings.push(...entry.warnings.map((item) => `${entry.source}: ${item}`));
  }
  const discovered = await discoverChapters(root, config);
  for (const chapter of discovered) {
    if (!seen.has(chapter.path)) warnings.push(`Chapter is not indexed: ${chapter.path}`);
  }
  return { ok: errors.length === 0 && stale.length === 0, errors, warnings, stale };
}

import { readFile } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../project/config.js";
import { beatCalloutGrammar, findBeatSpans } from "../workflow/markers.js";
import { digestText, type TimelineEntry, type TimelineIndex } from "./model.js";
import { renderTimelineSegment } from "./render.js";
import { loadTimelineIndex } from "./repository.js";

function contextEntry(entry: TimelineEntry): string {
  return `SOURCE: ${entry.source}\n${renderTimelineSegment({ ...entry, label: entry.title }, 3)}`;
}

function priorBeatEntry(entry: TimelineEntry, beforeBeat: number): TimelineEntry | null {
  const segments = entry.segments.filter((segment) => {
    const number = /^Beat\s+(\d+)$/i.exec(segment.label)?.[1];
    return number !== undefined && Number(number) < beforeBeat;
  });
  if (!segments.length) return null;
  return {
    ...entry,
    source: `${entry.source} (prior beats only)`,
    title: `${entry.title} — prior beats`,
    storyTime: segments.at(-1)?.storyTime ?? null,
    locations: segments.at(-1)?.locations ?? [],
    pov: [...new Set(segments.flatMap((segment) => segment.pov))],
    summary: segments
      .map((segment) => `${segment.label}: ${segment.summary}`)
      .join(" ")
      .slice(0, 1_200),
    changes: [...new Set(segments.flatMap((segment) => segment.changes))].slice(-12),
    threads: {
      opened: [...new Set(segments.flatMap((segment) => segment.threads.opened))],
      advanced: [...new Set(segments.flatMap((segment) => segment.threads.advanced))],
      resolved: [...new Set(segments.flatMap((segment) => segment.threads.resolved))],
    },
    entities: [...new Set(segments.flatMap((segment) => segment.entities))],
    warnings: [...new Set(segments.flatMap((segment) => segment.warnings))],
    segments: [],
  };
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
    const prior = priorBeatEntry(ordered[current], options.beforeBeat);
    if (prior) recent.push(prior);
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
    const rendered = contextEntry(entry);
    if (used + rendered.length + (selected.length ? 2 : 0) > options.maxChars) {
      omitted = true;
      continue;
    }
    selected.push(entry);
    used += rendered.length + (selected.length > 1 ? 2 : 0);
  }
  if (!selected.length && prioritized.length) {
    const suffix = "\n[… entry truncated by configured continuity budget …]";
    return `${contextEntry(prioritized[0]).slice(
      0,
      Math.max(0, options.maxChars - suffix.length),
    )}${suffix}`.slice(0, options.maxChars);
  }
  const chosen = selected
    .sort((a, b) => a.narrativeOrder - b.narrativeOrder)
    .map(contextEntry)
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
  const index = await loadTimelineIndex(root, config);
  const entry = index.entries.find(
    (item) => item.source === path.relative(root, sourcePath) && item.digest === digestText(source),
  );
  if (!entry) return false;
  const spans = findBeatSpans(source, beatCalloutGrammar(config));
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

import { readFile } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../project/config.js";
import { beatCalloutGrammar, findBeatSpans } from "../workflow/markers.js";
import { discoverChapters } from "./discovery.js";
import {
  digestText,
  normalizeTimelineSegment,
  type TimelineEntry,
  type TimelineThreads,
} from "./model.js";
import { loadTimelineIndex, saveTimelineIndex } from "./repository.js";

export interface BeatContinuityInput {
  chapterSummary: string;
  summary: string;
  storyTime?: string;
  changes: string[];
  threads: TimelineThreads;
  entities: string[];
  warnings: string[];
}

export type ContinuityDigestSync = "updated" | "not-indexed" | "stale";

export async function refreshPolishedContinuityDigests(options: {
  root: string;
  config: WriterConfig;
  target: string;
  beat: number;
  beforeSourceDigest: string;
  beforeBeatDigest: string;
  afterSourceDigest: string;
  afterBeatDigest: string;
}): Promise<ContinuityDigestSync> {
  const index = await loadTimelineIndex(options.root, options.config);
  const relative = path.relative(options.root, options.target);
  const entry = index.entries.find((item) => item.source === relative);
  if (!entry) return "not-indexed";
  const segment = entry.segments.find((item) => item.label === `Beat ${options.beat}`);
  if (entry.digest === options.afterSourceDigest && segment?.digest === options.afterBeatDigest) {
    await saveTimelineIndex(options.root, options.config, index);
    return "updated";
  }
  if (
    entry.digest !== options.beforeSourceDigest ||
    !segment?.digest ||
    segment.digest !== options.beforeBeatDigest
  )
    return "stale";
  await saveTimelineIndex(options.root, options.config, {
    ...index,
    entries: index.entries.map((item) =>
      item !== entry
        ? item
        : {
            ...item,
            digest: options.afterSourceDigest,
            updatedAt: new Date().toISOString(),
            segments: item.segments.map((value) =>
              value === segment ? { ...value, digest: options.afterBeatDigest } : value,
            ),
          },
    ),
  });
  return "updated";
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}

export async function recordBeatContinuity(options: {
  root: string;
  config: WriterConfig;
  target: string;
  beatIndex: number;
  input: BeatContinuityInput;
}): Promise<TimelineEntry> {
  if (!options.input.chapterSummary.trim()) throw new Error("chapter_summary cannot be empty.");
  const source = await readFile(options.target, "utf8");
  const number = options.beatIndex + 1;
  const beat = findBeatSpans(source, beatCalloutGrammar(options.config)).get(number);
  if (!beat) throw new Error(`Cannot record continuity: Beat ${number} has no canonical callout.`);
  const relative = path.relative(options.root, options.target);
  const [index, chapters] = await Promise.all([
    loadTimelineIndex(options.root, options.config),
    discoverChapters(options.root, options.config),
  ]);
  const current = index.entries.find((entry) => entry.source === relative);
  const segment = {
    ...normalizeTimelineSegment(
      {
        label: `Beat ${number}`,
        story_time: options.input.storyTime || beat.time,
        locations: [beat.location],
        pov: [],
        summary: options.input.summary,
        changes: options.input.changes,
        threads: options.input.threads,
        entities: options.input.entities,
        warnings: options.input.warnings,
      },
      `Beat ${number}`,
    ),
    digest: digestText(beat.prose),
  };
  const segments = [
    ...(current?.segments.filter((item) => item.label !== segment.label) ?? []),
    segment,
  ].sort((left, right) => {
    const leftNumber = Number(/\d+/.exec(left.label)?.[0] ?? Number.MAX_SAFE_INTEGER);
    const rightNumber = Number(/\d+/.exec(right.label)?.[0] ?? Number.MAX_SAFE_INTEGER);
    return leftNumber - rightNumber;
  });
  const resolved = unique(segments.flatMap((item) => item.threads.resolved));
  const unresolved = (values: string[]) =>
    unique(values).filter(
      (value) => !resolved.some((item) => item.toLowerCase() === value.toLowerCase()),
    );
  const discoveredIndex = chapters.findIndex((chapter) => chapter.path === relative);
  const entry: TimelineEntry = {
    source: relative,
    digest: digestText(source),
    title: current?.title ?? path.basename(relative, path.extname(relative)),
    narrativeOrder:
      current?.narrativeOrder ??
      (discoveredIndex < 0 ? index.entries.length + 1 : discoveredIndex + 1),
    label: current?.label ?? path.basename(relative, path.extname(relative)),
    storyTime: segment.storyTime,
    locations: segment.locations,
    pov: unique(segments.flatMap((item) => item.pov)),
    summary: options.input.chapterSummary.trim().slice(0, 1_200),
    changes: unique(segments.flatMap((item) => item.changes)).slice(-12),
    threads: {
      opened: unresolved(segments.flatMap((item) => item.threads.opened)),
      advanced: unresolved(segments.flatMap((item) => item.threads.advanced)),
      resolved,
    },
    entities: unique(segments.flatMap((item) => item.entities)).slice(0, 24),
    warnings: unique(segments.flatMap((item) => item.warnings)).slice(0, 12),
    segments,
    updatedAt: new Date().toISOString(),
  };
  await saveTimelineIndex(options.root, options.config, {
    ...index,
    entries: [...index.entries.filter((item) => item.source !== relative), entry],
  });
  return entry;
}

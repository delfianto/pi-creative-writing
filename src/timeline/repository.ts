import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../project/config.js";
import {
  EXTRACTION_VERSION,
  TIMELINE_VERSION,
  type TimelineEntry,
  type TimelineIndex,
} from "./model.js";
import { renderTimeline } from "./render.js";

export const timelineIndexPath = (root: string) => path.join(root, ".writer", "timeline.json");

async function atomicWrite(pathname: string, content: string): Promise<void> {
  await mkdir(path.dirname(pathname), { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, pathname);
}

export async function loadTimelineIndex(
  root: string,
  config: WriterConfig,
): Promise<TimelineIndex> {
  try {
    const value = JSON.parse(await readFile(timelineIndexPath(root), "utf8")) as TimelineIndex;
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
  await atomicWrite(timelineIndexPath(root), `${JSON.stringify(normalized, null, 2)}\n`);
  await atomicWrite(path.resolve(root, config.continuity.timeline), renderTimeline(normalized));
}

export async function upsertTimelineEntry(
  root: string,
  config: WriterConfig,
  entry: TimelineEntry,
): Promise<void> {
  const index = await loadTimelineIndex(root, config);
  await saveTimelineIndex(root, config, {
    ...index,
    entries: [...index.entries.filter((item) => item.source !== entry.source), entry],
  });
}

export async function removeTimelineEntry(
  root: string,
  config: WriterConfig,
  source: string,
): Promise<boolean> {
  const index = await loadTimelineIndex(root, config);
  const entries = index.entries.filter((entry) => entry.source !== source);
  if (entries.length === index.entries.length) return false;
  await saveTimelineIndex(root, config, { ...index, entries });
  return true;
}

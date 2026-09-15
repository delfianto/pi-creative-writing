import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../project/config.js";
import { beatCalloutGrammar, findBeatSpans } from "../workflow/markers.js";
import { discoverChapters } from "./discovery.js";
import { digestText, type TimelineAudit } from "./model.js";
import { renderTimeline } from "./render.js";
import { loadTimelineIndex, timelineIndexPath } from "./repository.js";

async function isFile(pathname: string): Promise<boolean> {
  try {
    return (await stat(pathname)).isFile();
  } catch {
    return false;
  }
}

export async function auditTimeline(root: string, config: WriterConfig): Promise<TimelineAudit> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stale: string[] = [];
  if (!(await isFile(timelineIndexPath(root))))
    errors.push(".writer/timeline.json does not exist.");
  let index;
  try {
    index = await loadTimelineIndex(root, config);
  } catch (error) {
    return { ok: false, errors: [(error as Error).message], warnings, stale };
  }
  const timelinePath = path.resolve(root, config.continuity.timeline);
  if (!(await isFile(timelinePath))) errors.push(`${config.continuity.timeline} does not exist.`);
  else if ((await readFile(timelinePath, "utf8")) !== renderTimeline(index))
    errors.push(`${config.continuity.timeline} is out of sync with .writer/timeline.json.`);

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
        const spans = findBeatSpans(source, beatCalloutGrammar(config));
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
  for (const chapter of await discoverChapters(root, config)) {
    if (!seen.has(chapter.path)) warnings.push(`Chapter is not indexed: ${chapter.path}`);
  }
  return { ok: errors.length === 0 && stale.length === 0, errors, warnings, stale };
}

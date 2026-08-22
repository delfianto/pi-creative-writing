import { TIMELINE_VERSION, type TimelineIndex, type TimelineSegment } from "./model.js";

function bullets(label: string, values: string[]): string[] {
  return values.length ? [`- ${label}:`, ...values.map((value) => `  - ${value}`)] : [];
}

export function renderTimelineSegment(segment: TimelineSegment, level: number): string {
  return [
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
  ]
    .join("\n")
    .trimEnd();
}

export function renderTimeline(index: TimelineIndex): string {
  const body = [...index.entries]
    .sort((a, b) => a.narrativeOrder - b.narrativeOrder)
    .map((entry) => {
      const chapter = renderTimelineSegment({ ...entry, label: entry.title }, 2);
      const segments = entry.segments
        .map((segment) => renderTimelineSegment(segment, 3))
        .join("\n\n");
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

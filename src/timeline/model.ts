import { createHash } from "node:crypto";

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

function normalizeThreads(value: unknown): TimelineThreads {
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
    threads: normalizeThreads(source.threads),
    entities: stringArray(source.entities, 16),
    warnings: stringArray(source.warnings, 10),
  };
}

export function normalizeChapterAnalysis(
  value: unknown,
  fallbackTitle: string,
): TimelineSegment & { title: string; segments: TimelineSegment[] } {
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

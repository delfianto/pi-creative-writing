import { type DiscoveredChapter } from "../model.js";
import {
  canonicalCalloutPattern,
  defaultBeatCalloutGrammar,
  type BeatCalloutGrammar,
} from "../../workflow/markers.js";
import { type TimelineBootstrapPreflight } from "./types.js";

export const MAX_TIMELINE_SOURCE_CHARS = 60_000;
const CHUNK_OVERLAP_CHARS = 500;

function markerParts(
  source: string,
  expression: RegExp,
): Array<{ label: string; content: string }> {
  const matches = [...source.matchAll(expression)];
  if (!matches.length) return [];
  return matches.map((match, index) => ({
    label: `Beat ${index + 1}`,
    content: source
      .slice(index === 0 ? 0 : (match.index ?? 0), matches[index + 1]?.index ?? source.length)
      .trim(),
  }));
}

function sceneParts(source: string): Array<{ label: string; content: string }> {
  const separators = [...source.matchAll(/^\*{3,}\s*$/gm)];
  if (!separators.length) return [];
  const parts: Array<{ label: string; content: string }> = [];
  let start = 0;
  for (const separator of separators) {
    const content = source.slice(start, separator.index ?? start).trim();
    if (content) parts.push({ label: `Scene ${parts.length + 1}`, content });
    start = (separator.index ?? start) + separator[0].length;
  }
  const content = source.slice(start).trim();
  if (content) parts.push({ label: `Scene ${parts.length + 1}`, content });
  return parts;
}

function chunkText(
  source: string,
  maxChars: number,
  overlap: number,
  prefix = "Segment",
): Array<{ label: string; content: string }> {
  if (source.length <= maxChars) return [{ label: prefix, content: source }];
  const result: Array<{ label: string; content: string }> = [];
  const effectiveOverlap = Math.min(overlap, Math.max(0, Math.floor(maxChars / 4)));
  let start = 0;
  while (start < source.length) {
    let end = Math.min(source.length, start + maxChars);
    if (end < source.length) {
      const paragraph = source.lastIndexOf("\n\n", end);
      if (paragraph > start + Math.floor(maxChars / 2)) end = paragraph;
    }
    result.push({ label: `${prefix} ${result.length + 1}`, content: source.slice(start, end) });
    if (end >= source.length) break;
    start = Math.max(start + 1, end - effectiveOverlap);
  }
  return result;
}

function packParts(
  parts: Array<{ label: string; content: string }>,
  maxChars: number,
): Array<{ label: string; content: string }> {
  const packed: Array<{ label: string; content: string }> = [];
  for (const part of parts) {
    if (part.content.length > maxChars) {
      packed.push(...chunkText(part.content, maxChars, CHUNK_OVERLAP_CHARS, part.label));
      continue;
    }
    const current = packed.at(-1);
    if (current && current.content.length + part.content.length + 2 <= maxChars) {
      current.label = `${current.label}–${part.label}`;
      current.content += `\n\n${part.content}`;
    } else packed.push({ ...part });
  }
  return packed;
}

export function splitChapterSource(
  source: string,
  maxChars = MAX_TIMELINE_SOURCE_CHARS,
  grammar: BeatCalloutGrammar = defaultBeatCalloutGrammar,
): Array<{ label: string; content: string }> {
  if (source.length <= maxChars) return [{ label: "Chapter", content: source }];
  const beatPattern = canonicalCalloutPattern(grammar);
  const beats = markerParts(source, new RegExp(beatPattern.source, "gim"));
  if (beats.length) return packParts(beats, maxChars);
  const scenes = sceneParts(source);
  if (scenes.length) return packParts(scenes, maxChars);
  return chunkText(source, maxChars, CHUNK_OVERLAP_CHARS);
}

export function timelineBootstrapPreflight(
  chapters: DiscoveredChapter[],
): TimelineBootstrapPreflight {
  const chars = chapters.reduce((total, chapter) => total + chapter.chars, 0);
  const passes = chapters.reduce(
    (total, chapter) => total + Math.max(1, Math.ceil(chapter.chars / MAX_TIMELINE_SOURCE_CHARS)),
    0,
  );
  return {
    chapters: chapters.length,
    words: chapters.reduce((total, chapter) => total + chapter.words, 0),
    chars,
    estimatedInputTokens: Math.ceil(chars / 4),
    estimatedPasses:
      passes + chapters.filter((chapter) => chapter.chars > MAX_TIMELINE_SOURCE_CHARS).length,
    order: chapters.map((chapter) => chapter.path),
  };
}

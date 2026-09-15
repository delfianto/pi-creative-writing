import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "../../project/config.js";
import { beatCalloutGrammar, findBeatSpans, type BeatSpan } from "../../workflow/markers.js";
import {
  type TimelineAnalyzer,
  type TimelineBootstrapChapter,
  type TimelineBootstrapManifest,
  type TimelineBootstrapPreflight,
} from "./types.js";
import { loadTimelineBootstrapManifest, saveTimelineBootstrapManifest } from "./checkpoint.js";
import { discoverChapters } from "../discovery.js";
import {
  digestText,
  EXTRACTION_VERSION,
  TIMELINE_VERSION,
  normalizeChapterAnalysis,
  normalizeTimelineSegment,
  type TimelineEntry,
  type TimelineSegment,
} from "../model.js";
import { selectTimelineContext } from "../retrieval.js";
import { loadTimelineIndex, saveTimelineIndex, timelineIndexPath } from "../repository.js";
import {
  MAX_TIMELINE_SOURCE_CHARS,
  splitChapterSource,
  timelineBootstrapPreflight,
} from "./splitter.js";

export async function prepareTimelineBootstrap(options: {
  root: string;
  config: WriterConfig;
  model: string;
  rebuild?: boolean;
}): Promise<{
  manifest: TimelineBootstrapManifest;
  preflight: TimelineBootstrapPreflight;
}> {
  const chapters = await discoverChapters(options.root, options.config);
  if (!chapters.length)
    throw new Error(`No Markdown chapters found beneath ${options.config.paths.scenes}.`);
  const existing = await loadTimelineBootstrapManifest(options.root);
  if (existing && !options.rebuild && existing.status !== "complete")
    throw new Error("Timeline initialization is incomplete. Use /writer timeline resume.");
  if (existing?.status === "complete" && !options.rebuild)
    throw new Error("Timeline is already initialized. Use /writer timeline rebuild to replace it.");
  if (options.rebuild) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    for (const pathname of [
      path.resolve(options.root, options.config.continuity.timeline),
      timelineIndexPath(options.root),
    ]) {
      try {
        await copyFile(pathname, `${pathname}.${stamp}.bak`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    await saveTimelineIndex(options.root, options.config, {
      version: TIMELINE_VERSION,
      extractionVersion: EXTRACTION_VERSION,
      timeline: options.config.continuity.timeline,
      updatedAt: new Date().toISOString(),
      entries: [],
    });
  } else if ((await loadTimelineIndex(options.root, options.config)).entries.length) {
    throw new Error("Timeline data already exists. Use /writer timeline rebuild to replace it.");
  }
  const now = new Date().toISOString();
  const manifest: TimelineBootstrapManifest = {
    version: 1,
    extractionVersion: EXTRACTION_VERSION,
    timeline: options.config.continuity.timeline,
    model: options.model,
    status: "running",
    startedAt: now,
    updatedAt: now,
    chapters: chapters.map((chapter) => ({
      path: chapter.path,
      digest: chapter.digest,
      chars: chapter.chars,
      words: chapter.words,
      status: "pending",
      attempts: 0,
    })),
  };
  await saveTimelineBootstrapManifest(options.root, manifest);
  return { manifest, preflight: timelineBootstrapPreflight(chapters) };
}

export async function prepareTimelineBootstrapResume(options: {
  root: string;
  config: WriterConfig;
  model: string;
}): Promise<TimelineBootstrapManifest> {
  const manifest = await loadTimelineBootstrapManifest(options.root);
  if (!manifest) throw new Error("Timeline initialization has not been started.");
  if (manifest.status === "complete")
    throw new Error("Timeline initialization is already complete.");
  const discovered = await discoverChapters(options.root, options.config);
  const previous = new Map(manifest.chapters.map((chapter) => [chapter.path, chapter]));
  manifest.chapters = discovered.map((chapter) => {
    const item = previous.get(chapter.path);
    const unchanged = item?.digest === chapter.digest;
    return {
      path: chapter.path,
      digest: chapter.digest,
      chars: chapter.chars,
      words: chapter.words,
      status: unchanged && item?.status === "complete" ? "complete" : "pending",
      attempts: unchanged ? (item?.attempts ?? 0) : 0,
      error: undefined,
    };
  });
  manifest.model = options.model;
  manifest.status = "running";
  manifest.error = undefined;
  await saveTimelineBootstrapManifest(options.root, manifest);
  return manifest;
}

async function analyzeChapter(options: {
  root: string;
  config: WriterConfig;
  chapter: TimelineBootstrapChapter;
  order: number;
  analyzer: TimelineAnalyzer;
  signal?: AbortSignal;
}): Promise<TimelineEntry> {
  const source = await readFile(path.resolve(options.root, options.chapter.path), "utf8");
  const priorContinuity = selectTimelineContext(
    await loadTimelineIndex(options.root, options.config),
    { recent: 1, maxChars: 3_000 },
  );
  const title = path.basename(options.chapter.path, path.extname(options.chapter.path));
  const grammar = beatCalloutGrammar(options.config);
  const parts = splitChapterSource(source, MAX_TIMELINE_SOURCE_CHARS, grammar);
  const partCapsules: TimelineSegment[] = [];
  let singleRaw: unknown;
  for (const part of parts) {
    if (options.signal?.aborted)
      throw new DOMException("Timeline initialization cancelled.", "AbortError");
    const raw = await options.analyzer(
      {
        kind: "source",
        source: options.chapter.path,
        title,
        label: part.label,
        content: part.content,
        priorContinuity,
      },
      options.signal,
    );
    singleRaw = raw;
    partCapsules.push(normalizeTimelineSegment(raw, part.label));
  }
  const chapterAnalysis =
    partCapsules.length === 1
      ? normalizeChapterAnalysis(singleRaw, title)
      : normalizeChapterAnalysis(
          await options.analyzer(
            {
              kind: "rollup",
              source: options.chapter.path,
              title,
              label: "Chapter rollup",
              content: JSON.stringify(partCapsules),
              priorContinuity,
            },
            options.signal,
          ),
          title,
        );
  const extractedSegments =
    parts.length === 1 && chapterAnalysis.segments.length ? chapterAnalysis.segments : partCapsules;
  let spans = new Map<number, BeatSpan>();
  try {
    spans = findBeatSpans(source, grammar);
  } catch {
    // Bootstrap accepts legacy/unstructured manuscripts; only canonical beats receive digests.
  }
  const segments = extractedSegments.map((segment) => {
    const number = /^Beat\s+(\d+)$/i.exec(segment.label)?.[1];
    const span = number === undefined ? undefined : spans.get(Number(number));
    return span ? { ...segment, digest: digestText(span.prose) } : segment;
  });
  return {
    ...chapterAnalysis,
    source: options.chapter.path,
    digest: options.chapter.digest,
    narrativeOrder: options.order,
    segments,
    updatedAt: new Date().toISOString(),
  };
}

export async function runTimelineBootstrap(options: {
  root: string;
  config: WriterConfig;
  manifest: TimelineBootstrapManifest;
  analyzer: TimelineAnalyzer;
  signal?: AbortSignal;
  onProgress?: (manifest: TimelineBootstrapManifest) => void | Promise<void>;
}): Promise<TimelineBootstrapManifest> {
  const { manifest } = options;
  try {
    for (const [index, chapter] of manifest.chapters.entries()) {
      if (chapter.status === "complete") continue;
      if (options.signal?.aborted) {
        manifest.status = "cancelled";
        await saveTimelineBootstrapManifest(options.root, manifest);
        return manifest;
      }
      chapter.status = "processing";
      chapter.attempts += 1;
      chapter.error = undefined;
      await saveTimelineBootstrapManifest(options.root, manifest);
      await options.onProgress?.(manifest);
      try {
        const entry = await analyzeChapter({
          root: options.root,
          config: options.config,
          chapter,
          order: index + 1,
          analyzer: options.analyzer,
          signal: options.signal,
        });
        const current = await readFile(path.resolve(options.root, chapter.path), "utf8");
        if (digestText(current) !== chapter.digest)
          throw new Error("Source changed during analysis; it will be retried on resume.");
        const timeline = await loadTimelineIndex(options.root, options.config);
        await saveTimelineIndex(options.root, options.config, {
          ...timeline,
          entries: [...timeline.entries.filter((item) => item.source !== entry.source), entry],
        });
        chapter.status = "complete";
      } catch (error) {
        if (options.signal?.aborted) {
          chapter.status = "pending";
          manifest.status = "cancelled";
          await saveTimelineBootstrapManifest(options.root, manifest);
          return manifest;
        }
        chapter.status = "failed";
        chapter.error = (error as Error).message;
      }
      await saveTimelineBootstrapManifest(options.root, manifest);
      await options.onProgress?.(manifest);
    }
    const failed = manifest.chapters.filter((chapter) => chapter.status === "failed");
    manifest.status = failed.length ? "failed" : "complete";
    manifest.error = failed.length
      ? `${failed.length} chapter(s) failed; use resume to retry.`
      : undefined;
    await saveTimelineBootstrapManifest(options.root, manifest);
    return manifest;
  } catch (error) {
    manifest.status = options.signal?.aborted ? "cancelled" : "failed";
    manifest.error = (error as Error).message;
    await saveTimelineBootstrapManifest(options.root, manifest);
    return manifest;
  }
}

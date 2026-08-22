export type TimelineBootstrapStatus = "running" | "cancelled" | "complete" | "failed";
export type ChapterBootstrapStatus = "pending" | "processing" | "complete" | "failed";

export interface TimelineBootstrapChapter {
  path: string;
  digest: string;
  chars: number;
  words: number;
  status: ChapterBootstrapStatus;
  attempts: number;
  error?: string;
}

export interface TimelineBootstrapManifest {
  version: number;
  extractionVersion: number;
  timeline: string;
  model: string;
  status: TimelineBootstrapStatus;
  startedAt: string;
  updatedAt: string;
  chapters: TimelineBootstrapChapter[];
  error?: string;
}

export interface TimelineBootstrapPreflight {
  chapters: number;
  words: number;
  chars: number;
  estimatedInputTokens: number;
  estimatedPasses: number;
  order: string[];
}

export interface TimelineAnalysisRequest {
  kind: "source" | "rollup";
  source: string;
  title: string;
  label: string;
  content: string;
  priorContinuity: string;
}

export type TimelineAnalyzer = (
  request: TimelineAnalysisRequest,
  signal?: AbortSignal,
) => Promise<unknown>;

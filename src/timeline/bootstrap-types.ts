export type TimelineInitStatus = "running" | "cancelled" | "complete" | "failed";
export type ChapterInitStatus = "pending" | "processing" | "complete" | "failed";

export interface TimelineInitChapter {
  path: string;
  digest: string;
  chars: number;
  words: number;
  status: ChapterInitStatus;
  attempts: number;
  error?: string;
}

export interface TimelineInitManifest {
  version: number;
  extractionVersion: number;
  timeline: string;
  model: string;
  status: TimelineInitStatus;
  startedAt: string;
  updatedAt: string;
  chapters: TimelineInitChapter[];
  error?: string;
}

export interface TimelineInitPreflight {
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

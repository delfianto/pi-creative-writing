import { type Usage } from "@earendil-works/pi-ai";

export type WriterExecutionScope = "next" | "all";
export type WriterExecutionStatus = "running" | "complete" | "failed" | "cancelled" | "interrupted";

export interface WriterCriterionEvidence {
  criterion: number;
  evidence: string;
}

export interface WriterContinuityCandidate {
  chapterSummary: string;
  summary: string;
  storyTime?: string;
  changes: string[];
  threads: { opened: string[]; advanced: string[]; resolved: string[] };
  entities: string[];
  warnings: string[];
}

export interface WriterBeatCandidate {
  location: string;
  time: string;
  prose: string;
  evidence: WriterCriterionEvidence[];
  continuity?: WriterContinuityCandidate;
}

export interface WriterExecutionAttempt {
  beat: number;
  attempt: number;
  estimatedInputTokens: number;
  maxOutputTokens: number;
  usage?: Usage;
  outcome: "candidate" | "invalid-output" | "refused" | "validation-failed" | "error";
  error?: string;
}

export interface WriterExecutionManifest {
  version: 1;
  status: WriterExecutionStatus;
  scope: WriterExecutionScope;
  spec: string;
  model: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  activeBeat?: number;
  completedBeats: number[];
  attempts: WriterExecutionAttempt[];
  omittedSources: string[];
  error?: string;
}

export interface WriterExecutionResult {
  beat: number;
  complete: boolean;
  repaired: boolean;
  overInputBudget: boolean;
}

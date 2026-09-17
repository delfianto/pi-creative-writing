import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type WriterMode } from "./config.js";

export type WriterExecutionScope = "all" | "next";

export interface WriterPolishEdit {
  oldText: string;
  newText: string;
}

export interface WriterPolishCandidate {
  id: string;
  summary: string;
  edits: WriterPolishEdit[];
  afterDigest: string;
  beforeBeatDigest: string;
  afterBeatDigest: string;
  validation: {
    ok: boolean;
    status: string;
    word_count: number;
    target_words: number;
    warnings: string[];
    errors: string[];
  };
}

export interface WriterPolishState {
  spec: string;
  beat: number;
  instruction: string;
  sourceDigest: string;
  openedAt: string;
  candidate?: WriterPolishCandidate;
}

export interface WriterLineEditBeat {
  beat: number;
  prose: string;
  beforeBeatDigest: string;
  validation: WriterPolishCandidate["validation"];
}

export interface WriterLineEditState {
  spec: string;
  instruction: string;
  sourceDigest: string;
  openedAt: string;
  summary?: string;
  beats?: WriterLineEditBeat[];
  completedBeats?: number[];
  currentBeat?: number;
}

export interface WriterSessionState {
  mode?: WriterMode;
  activeSpec?: string;
  activePreset?: string;
  executionScope?: WriterExecutionScope;
  polish?: WriterPolishState;
  lineEdit?: WriterLineEditState;
  correction?: {
    id: string;
    spec: string;
    beat: number;
    instruction: string;
    openedAt: string;
    beforeDigest: string;
    checkpoint: string;
    executionBefore: string;
    pendingWrite?: { id: string; beforeDigest: string; afterDigest: string };
  };
}
const statePath = (root: string) => path.join(root, ".writer", "session.json");

export async function loadSessionState(root: string): Promise<WriterSessionState> {
  try {
    return JSON.parse(await readFile(statePath(root), "utf8")) as WriterSessionState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function saveSessionState(root: string, state: WriterSessionState): Promise<void> {
  await mkdir(path.dirname(statePath(root)), { recursive: true });
  await writeFile(statePath(root), `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

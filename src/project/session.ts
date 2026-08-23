import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type WriterMode } from "./config.js";

export type WriterExecutionScope = "all" | "next";

export interface WriterSessionState {
  mode?: WriterMode;
  activeSpec?: string;
  activePreset?: string;
  executionScope?: WriterExecutionScope;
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

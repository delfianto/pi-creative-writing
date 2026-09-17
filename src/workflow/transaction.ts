import path from "node:path";
import { loadConfig, type WriterConfig } from "../project/config.js";
import { loadSessionState, type WriterSessionState } from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import { loadLedger, loadSpec, ledgerPathFor, type RunLedger, type StorySpec } from "./spec.js";
import { assertCurrentGate } from "./gate.js";

export interface ActiveWriterTransaction {
  config: WriterConfig;
  state: WriterSessionState;
  spec: StorySpec;
  ledger: RunLedger;
  beatIndex: number;
}

export interface WriterStatus {
  mode: string;
  activePreset: string | null;
  activeSpec: string | null;
  target?: string;
  activeBeat: number | null;
  beatState?: string;
  message?: string;
  runStatus?: string | null;
  polish?: { beat: number; instruction: string } | null;
  lineEdit?: { currentBeat: number | null; instruction: string } | null;
  beatsComplete?: boolean;
  gateCurrent?: boolean;
}

export function renderJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export async function loadWriterStatus(root: string): Promise<WriterStatus> {
  const config = await loadConfig(root);
  await loadWorkspace(root, config);
  const state = await loadSessionState(root);
  const mode = state.mode ?? config.mode;
  if (!state.activeSpec)
    return {
      mode,
      activePreset: state.activePreset ?? null,
      activeSpec: null,
      activeBeat: null,
      message: "No active spec. Use /writer spec <path>.",
    };
  const specPath = path.resolve(root, state.activeSpec);
  const spec = await loadSpec(specPath, root, config.spec.requireSealed);
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  let gateCurrent = false;
  try {
    await assertCurrentGate(root, spec.path, spec.target);
    gateCurrent = true;
  } catch {
    /* Missing or stale gate is reported without blocking status. */
  }
  return {
    mode,
    activePreset: state.activePreset ?? null,
    activeSpec: path.relative(root, spec.path),
    target: path.relative(root, spec.target),
    activeBeat: ledger.activeBeat === null ? null : ledger.activeBeat + 1,
    beatState: ledger.activeBeat === null ? "complete" : ledger.states[ledger.activeBeat],
    runStatus: ledger.runStatus === "complete" && !gateCurrent ? "reviewing" : ledger.runStatus,
    gateCurrent,
    polish: state.polish
      ? { beat: state.polish.beat, instruction: state.polish.instruction }
      : null,
    lineEdit: state.lineEdit
      ? { currentBeat: state.lineEdit.currentBeat ?? null, instruction: state.lineEdit.instruction }
      : null,
    beatsComplete: ledger.activeBeat === null,
  };
}

export async function loadActiveTransaction(root: string): Promise<ActiveWriterTransaction> {
  const config = await loadConfig(root);
  await loadWorkspace(root, config);
  const state = await loadSessionState(root);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec <path> first.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat === null) throw new Error("All beats are already passed.");
  return { config, state, spec, ledger, beatIndex: ledger.activeBeat };
}

export function modelName(ctx: { model?: { provider: string; id: string } }): string {
  if (!ctx.model) throw new Error("Select a model before initializing the timeline.");
  return `${ctx.model.provider}/${ctx.model.id}`;
}

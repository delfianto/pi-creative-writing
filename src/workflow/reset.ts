import { unlink } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../project/config.js";
import { loadSessionState, saveSessionState } from "../project/session.js";
import { removeTimelineEntry } from "../timeline/repository.js";
import { ledgerPathFor, loadLedger, loadSpec, resetRunLedger } from "./spec.js";

export interface ResetPreview {
  spec: string;
  ledger: string;
  target: string;
  review: string;
}

export interface ResetResult extends ResetPreview {
  removedTarget: boolean;
  removedReview: boolean;
  removedTimelineEntry: boolean;
  beatsReset: number;
}

async function removeFile(pathname: string): Promise<boolean> {
  try {
    await unlink(pathname);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function previewActiveSpecReset(root: string): Promise<ResetPreview> {
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = ledgerPathFor(spec.path);
  await loadLedger(ledger);
  return {
    spec: path.relative(root, spec.path),
    ledger: path.relative(root, ledger),
    target: path.relative(root, spec.target),
    review: path.relative(root, spec.path.replace(/-Spec\.md$/, "-Review.md")),
  };
}

export async function resetActiveSpec(root: string): Promise<ResetResult> {
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledgerPath = ledgerPathFor(spec.path);
  const reviewPath = spec.path.replace(/-Spec\.md$/, "-Review.md");
  await loadLedger(ledgerPath);
  const [removedTarget, removedReview] = await Promise.all([
    removeFile(spec.target),
    removeFile(reviewPath),
  ]);
  const ledger = await resetRunLedger(ledgerPath);
  const removedTimelineEntry = await removeTimelineEntry(
    root,
    config,
    path.relative(root, spec.target),
  );
  await saveSessionState(root, { ...state, executionScope: undefined, polish: undefined });
  return {
    spec: path.relative(root, spec.path),
    ledger: path.relative(root, ledgerPath),
    target: path.relative(root, spec.target),
    review: path.relative(root, reviewPath),
    removedTarget,
    removedReview,
    removedTimelineEntry,
    beatsReset: ledger.states.length,
  };
}

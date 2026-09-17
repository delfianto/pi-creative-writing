import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../project/config.js";
import { loadSessionState, saveSessionState } from "../project/session.js";
import { digestText } from "../timeline/model.js";
import { appendChange, staleGate, updateMetadata, writeAtomic } from "./history.js";
import {
  ledgerPathFor,
  loadLedger,
  loadLedgerBeatCheckpoint,
  loadSpec,
  reopenLedgerBeat,
  invalidateBeatVerification,
} from "./spec.js";

export async function openCorrection(
  root: string,
  beat: number,
  instruction: string,
): Promise<void> {
  const state = await loadSessionState(root);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
  if (!Number.isSafeInteger(beat) || beat < 1 || !instruction.trim())
    throw new Error("Correction needs a positive beat and an instruction.");
  if (state.polish && state.polish.beat !== beat) throw new Error("Finish the open polish first.");
  if (state.lineEdit) {
    const completed = new Set(state.lineEdit.completedBeats ?? []);
    const queuedBeat =
      state.lineEdit.currentBeat ??
      state.lineEdit.beats?.find((item) => !completed.has(item.beat))?.beat;
    if (queuedBeat !== beat)
      throw new Error("Use the scene line-edit queue instead of opening another correction.");
  }
  if (
    state.correction &&
    (state.correction.spec !== state.activeSpec || state.correction.beat !== beat)
  )
    throw new Error("Finish the open correction first.");
  const config = await loadConfig(root);
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (!state.correction) {
    if (
      ledger.states[beat - 1] !== "passed" ||
      ledger.states.slice(0, beat - 1).some((value) => value !== "passed")
    )
      throw new Error("Correct only a passed beat before the first unfinished beat.");
    if (
      ledger.states.some(
        (value) => value === "drafting" || value === "validating" || value === "blocked",
      )
    )
      throw new Error("Finish the active beat transaction before opening a correction.");
    const checkpoint = await loadLedgerBeatCheckpoint(ledger.path, beat - 1);
    state.correction = {
      id: `Correction-${randomUUID()}`,
      spec: state.activeSpec,
      beat,
      instruction: instruction.trim(),
      openedAt: new Date().toISOString(),
      beforeDigest: digestText(await readFile(spec.target, "utf8")),
      checkpoint: checkpoint.source,
      executionBefore: await readFile(ledger.path, "utf8"),
    };
    await saveSessionState(root, { ...state, executionScope: undefined });
  }
  const correction = state.correction;
  await appendChange(spec.path, `${correction.id}-opened`, { ...correction, status: "opened" });
  await staleGate(spec.path);
  // Clear final evidence before reopening; prior beat evidence is already archived above.
  const source = await readFile(ledger.path, "utf8");
  const final = source.replace(
    /(^## Final Verification\s*$)([\s\S]*?)(?=^## |$(?![\s\S]))/m,
    (_match, heading: string, body: string) =>
      `${heading}${body.replace(/^- \[x\]/gim, "- [ ]").replace(/^\s+- Evidence:.*(?:\r?\n|$)/gim, "")}`,
  );
  await writeAtomic(ledger.path, updateMetadata(final, { status: "executing", active_beat: beat }));
  if (ledger.states[beat - 1] === "passed") await reopenLedgerBeat(ledger.path, beat - 1);
  else await invalidateBeatVerification(ledger.path, beat - 1);
}

export async function recordCorrectionWrite(
  root: string,
  target: string,
  before: string,
  after: string,
  phase: "prepared" | "applied",
): Promise<void> {
  const state = await loadSessionState(root);
  if (!state.correction) return;
  const beforeDigest = digestText(before);
  const afterDigest = digestText(after);
  let pending = state.correction.pendingWrite;
  if (phase === "prepared") {
    if (!pending || pending.beforeDigest !== beforeDigest || pending.afterDigest !== afterDigest) {
      pending = { id: randomUUID(), beforeDigest, afterDigest };
      state.correction.pendingWrite = pending;
      await saveSessionState(root, state);
    }
  }
  if (!pending || pending.beforeDigest !== beforeDigest || pending.afterDigest !== afterDigest)
    throw new Error("Correction write has no matching prepared journal entry.");
  await appendChange(
    path.resolve(root, state.correction.spec),
    `${state.correction.id}-${pending.id}-${phase}`,
    {
      status: phase,
      at: new Date().toISOString(),
      reason: state.correction.instruction,
      beat: state.correction.beat,
      target: path.relative(root, target),
      beforeDigest,
      afterDigest,
      before,
      after,
    },
  );
  if (phase === "applied") {
    state.correction.pendingWrite = undefined;
    await saveSessionState(root, state);
  }
}

export async function finishCorrection(
  root: string,
  spec: string,
  ledger: string,
  beat: number,
): Promise<void> {
  const state = await loadSessionState(root);
  if (!state.correction || state.correction.beat !== beat) return;
  const checkpoint = await loadLedgerBeatCheckpoint(ledger, beat - 1);
  await appendChange(
    spec,
    `${state.correction.id}-${digestText(checkpoint.source).slice(0, 12)}-verified`,
    {
      status: "verified",
      at: new Date().toISOString(),
      beat,
      checkpoint: checkpoint.source,
    },
  );
}

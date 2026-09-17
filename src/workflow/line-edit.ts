import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig, type WriterConfig } from "../project/config.js";
import {
  loadSessionState,
  saveSessionState,
  type WriterLineEditBeat,
  type WriterLineEditState,
  type WriterSessionState,
} from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import { refreshPolishedContinuityDigests } from "../timeline/continuity.js";
import { digestText } from "../timeline/model.js";
import { openCorrection } from "./correction.js";
import { replaceActiveBeat } from "./draft.js";
import { appendChange } from "./history.js";
import { beatCalloutGrammar, findBeatSpans } from "./markers.js";
import {
  ledgerPathFor,
  loadBeatTargetWords,
  loadLedger,
  loadLedgerBeatCheckpoint,
  loadSpec,
  recordBeatValidation,
  type RunLedger,
  type StorySpec,
} from "./spec.js";
import { validateBeat, type BeatValidationResult } from "./validation.js";

export interface LineEditTransaction {
  root: string;
  config: WriterConfig;
  state: WriterSessionState;
  lineEdit: WriterLineEditState;
  spec: StorySpec;
  ledger: RunLedger;
  source: string;
}

export interface ProposedLineEditBeat {
  beat: number;
  prose: string;
}

export interface LineEditApplyResult {
  changedBeats: number[];
  currentBeat: number;
  summary: string;
}

function candidateSource(
  source: string,
  edits: ProposedLineEditBeat[],
  config: WriterConfig,
): string {
  const spans = findBeatSpans(source, beatCalloutGrammar(config));
  let candidate = source;
  for (const edit of [...edits].sort((left, right) => right.beat - left.beat)) {
    const span = spans.get(edit.beat)!;
    const before = candidate.slice(0, span.start);
    const after = candidate.slice(span.end);
    candidate = `${before}${span.callout}\n\n${edit.prose.trim()}${after ? "\n\n" : "\n"}${after}`;
  }
  return candidate;
}

async function validateCandidate(
  transaction: LineEditTransaction,
  candidate: string,
  beats: number[],
): Promise<Map<number, BeatValidationResult>> {
  const temporary = path.join(
    path.dirname(transaction.spec.target),
    `.${path.basename(transaction.spec.target)}.${process.pid}.${Date.now()}.line-edit.md`,
  );
  await writeFile(temporary, candidate, "utf8");
  try {
    const grammar = beatCalloutGrammar(transaction.config);
    const existingBeats = findBeatSpans(candidate, grammar).size;
    const results = new Map<number, BeatValidationResult>();
    for (const beat of beats) {
      const targetWords = await loadBeatTargetWords(transaction.spec.path, beat - 1);
      const validation = await validateBeat({
        root: transaction.root,
        validator: transaction.config.spec.validator,
        target: temporary,
        beatIndex: beat - 1,
        targetWords,
        existingBeats,
        grammar,
      });
      if (!validation.ok)
        throw new Error(
          `Scene line edit failed mechanical validation for Beat ${beat}: ${validation.errors.join(" | ")}`,
        );
      results.set(beat, validation);
    }
    return results;
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export async function openLineEditTransaction(
  root: string,
  instruction: string,
  now = new Date(),
): Promise<WriterLineEditState> {
  if (!instruction.trim()) throw new Error("A scene line-edit instruction cannot be empty.");
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  await loadWorkspace(root, config);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
  if (state.correction || state.polish || state.lineEdit)
    throw new Error("Finish the open correction, polish, or scene line edit first.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat !== null)
    throw new Error("Scene line edit is available only after every beat has passed.");
  for (let index = 0; index < ledger.states.length; index += 1) {
    const checkpoint = await loadLedgerBeatCheckpoint(ledger.path, index);
    if (!checkpoint.passingValidation || !checkpoint.completeEvidence)
      throw new Error(`Beat ${index + 1} does not have a complete verified checkpoint.`);
  }
  const source = await readFile(spec.target, "utf8");
  const spans = findBeatSpans(source, beatCalloutGrammar(config));
  if (spans.size !== ledger.states.length)
    throw new Error("The scene must contain exactly one canonical span for every spec beat.");
  const lineEdit: WriterLineEditState = {
    spec: path.relative(root, spec.path),
    instruction: instruction.trim(),
    sourceDigest: digestText(source),
    openedAt: now.toISOString(),
  };
  await saveSessionState(root, { ...state, executionScope: undefined, lineEdit });
  return lineEdit;
}

export async function cancelLineEditTransaction(root: string): Promise<boolean> {
  const state = await loadSessionState(root);
  if (!state.lineEdit) return false;
  await saveSessionState(root, { ...state, lineEdit: undefined });
  return true;
}

export async function loadLineEditTransaction(root: string): Promise<LineEditTransaction> {
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  await loadWorkspace(root, config);
  if (!state.activeSpec || !state.lineEdit)
    throw new Error("No scene line-edit transaction is open.");
  if (state.activeSpec !== state.lineEdit.spec)
    throw new Error("The active spec changed after the scene line edit opened.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const [ledger, source] = await Promise.all([
    loadLedger(ledgerPathFor(spec.path)),
    readFile(spec.target, "utf8"),
  ]);
  return { root, config, state, lineEdit: state.lineEdit, spec, ledger, source };
}

async function applyNextLineEdit(root: string): Promise<number | null> {
  let transaction = await loadLineEditTransaction(root);
  const completed = new Set(transaction.lineEdit.completedBeats ?? []);
  const edit = transaction.lineEdit.beats?.find((item) => !completed.has(item.beat));
  if (!edit) {
    await saveSessionState(root, { ...transaction.state, lineEdit: undefined });
    return null;
  }
  if (transaction.lineEdit.currentBeat === edit.beat) return edit.beat;
  const proposedSpan = findBeatSpans(
    transaction.source,
    beatCalloutGrammar(transaction.config),
  ).get(edit.beat)!;
  if (digestText(proposedSpan.prose) !== edit.beforeBeatDigest)
    throw new Error(
      `Beat ${edit.beat} changed after the scene proposal was prepared; cancel and retry the scene line edit.`,
    );
  await openCorrection(root, edit.beat, transaction.lineEdit.instruction);
  transaction = await loadLineEditTransaction(root);
  const before = transaction.source;
  const beforeSpan = findBeatSpans(before, beatCalloutGrammar(transaction.config)).get(edit.beat)!;
  await replaceActiveBeat(
    root,
    transaction.spec.target,
    edit.beat - 1,
    edit.prose,
    { location: beforeSpan.location, time: beforeSpan.time },
    transaction.config.manuscript.template,
    beatCalloutGrammar(transaction.config),
  );
  const after = await readFile(transaction.spec.target, "utf8");
  const afterSpan = findBeatSpans(after, beatCalloutGrammar(transaction.config)).get(edit.beat)!;
  const appliedState = await loadSessionState(root);
  await saveSessionState(root, {
    ...appliedState,
    lineEdit: appliedState.lineEdit
      ? { ...appliedState.lineEdit, currentBeat: edit.beat }
      : undefined,
  });
  const validation = await validateBeat({
    root,
    validator: transaction.config.spec.validator,
    target: transaction.spec.target,
    beatIndex: edit.beat - 1,
    targetWords: await loadBeatTargetWords(transaction.spec.path, edit.beat - 1),
    existingBeats: findBeatSpans(after, beatCalloutGrammar(transaction.config)).size,
    grammar: beatCalloutGrammar(transaction.config),
  });
  await recordBeatValidation(transaction.ledger.path, edit.beat - 1, validation);
  if (!validation.ok)
    throw new Error(
      `Applied Beat ${edit.beat}, but its current manuscript failed mechanical validation: ${validation.errors.join(" | ")}`,
    );
  await refreshPolishedContinuityDigests({
    root,
    config: transaction.config,
    target: transaction.spec.target,
    beat: edit.beat,
    beforeSourceDigest: digestText(before),
    beforeBeatDigest: digestText(beforeSpan.prose),
    afterSourceDigest: digestText(after),
    afterBeatDigest: digestText(afterSpan.prose),
  });
  return edit.beat;
}

export async function applyLineEdit(
  root: string,
  proposed: ProposedLineEditBeat[],
  summary: string,
): Promise<LineEditApplyResult> {
  if (!summary.trim()) throw new Error("A scene line-edit summary cannot be empty.");
  const transaction = await loadLineEditTransaction(root);
  if (transaction.lineEdit.beats)
    throw new Error("The open scene line edit already has a submitted proposal.");
  if (digestText(transaction.source) !== transaction.lineEdit.sourceDigest)
    throw new Error("The scene changed after the line edit opened; cancel and retry.");
  if (!proposed.length) throw new Error("A scene line edit must change at least one beat.");
  const ordered = [...proposed].sort((left, right) => left.beat - right.beat);
  if (new Set(ordered.map((item) => item.beat)).size !== ordered.length)
    throw new Error("A scene line edit cannot submit the same beat twice.");
  const spans = findBeatSpans(transaction.source, beatCalloutGrammar(transaction.config));
  for (const edit of ordered) {
    if (!Number.isSafeInteger(edit.beat) || !spans.has(edit.beat))
      throw new Error(`The scene has no canonical Beat ${edit.beat} span.`);
    if (!edit.prose.trim()) throw new Error(`Scene line edit Beat ${edit.beat} cannot be empty.`);
    if (edit.prose.trim() === spans.get(edit.beat)!.prose)
      throw new Error(`Scene line edit Beat ${edit.beat} does not change the prose.`);
  }
  const candidate = candidateSource(transaction.source, ordered, transaction.config);
  const candidateSpans = findBeatSpans(candidate, beatCalloutGrammar(transaction.config));
  if (
    candidateSpans.size !== spans.size ||
    [...spans].some(([beat, span]) => candidateSpans.get(beat)?.callout !== span.callout)
  )
    throw new Error("A scene line edit must preserve every canonical beat callout.");
  const validations = await validateCandidate(
    transaction,
    candidate,
    ordered.map((item) => item.beat),
  );
  const beats: WriterLineEditBeat[] = ordered.map((item) => ({
    ...item,
    beforeBeatDigest: digestText(spans.get(item.beat)!.prose),
    validation: validations.get(item.beat)!,
  }));
  const id = `LineEdit-${randomUUID()}`;
  await appendChange(transaction.spec.path, `${id}-prepared`, {
    status: "prepared",
    at: new Date().toISOString(),
    instruction: transaction.lineEdit.instruction,
    summary: summary.trim(),
    beats: beats.map((item) => item.beat),
    beforeDigest: transaction.lineEdit.sourceDigest,
    candidateDigest: digestText(candidate),
  });
  await saveSessionState(root, {
    ...transaction.state,
    lineEdit: {
      ...transaction.lineEdit,
      summary: summary.trim(),
      beats,
      completedBeats: [],
    },
  });
  const currentBeat = await applyNextLineEdit(root);
  if (currentBeat === null) throw new Error("The scene line edit produced no changed beat.");
  return { changedBeats: beats.map((item) => item.beat), currentBeat, summary: summary.trim() };
}

export async function advanceLineEditAfterCommit(
  root: string,
  committedBeat: number,
): Promise<number | null> {
  const state = await loadSessionState(root);
  if (!state.lineEdit || state.lineEdit.currentBeat !== committedBeat) return null;
  const completedBeats = [...new Set([...(state.lineEdit.completedBeats ?? []), committedBeat])];
  await saveSessionState(root, {
    ...state,
    lineEdit: { ...state.lineEdit, currentBeat: undefined, completedBeats },
  });
  return applyNextLineEdit(root);
}

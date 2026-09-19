import { hasCurrentContinuity } from "../timeline/retrieval.js";
import { recordBeatContinuity, type BeatContinuityInput } from "../timeline/continuity.js";
import { readFile } from "node:fs/promises";
import { replaceActiveBeat } from "./draft.js";
import { beatCalloutGrammar, findBeatSpans } from "./markers.js";
import { finishCorrection } from "./correction.js";
import { loadSessionState, saveSessionState } from "../project/session.js";
import {
  allAcceptanceCriteriaMet,
  hasPassingValidation,
  loadBeatTargetWords,
  loadLedgerBeatCheckpoint,
  loadLedgerAcceptanceCriteria,
  invalidateBeatVerification,
  recordBeatValidation,
  recordCriterionEvidence,
  transitionLedgerBeat,
  type ValidationRecord,
} from "./spec.js";
import { loadActiveTransaction } from "./transaction.js";
import { validateBeat } from "./validation.js";
import { advanceLineEditAfterCommit } from "./line-edit.js";

export async function openActiveBeat(root: string): Promise<{ beat: number }> {
  const transaction = await loadActiveTransaction(root);
  const state = transaction.ledger.states[transaction.beatIndex];
  if (state === "validating" || state === "blocked")
    throw new Error(
      `Beat ${transaction.beatIndex + 1} is already ${state}. Repair it in place, then validate again; do not reopen it.`,
    );
  await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "drafting");
  return { beat: transaction.beatIndex + 1 };
}

export async function validateActiveBeat(
  root: string,
): Promise<{ beat: number; validation: ValidationRecord }> {
  const transaction = await loadActiveTransaction(root);
  const state = transaction.ledger.states[transaction.beatIndex];
  const words = await loadBeatTargetWords(transaction.spec.path, transaction.beatIndex);
  const grammar = beatCalloutGrammar(transaction.config);
  const spans = findBeatSpans(await readFile(transaction.spec.target, "utf8"), grammar);
  const inheritedLater =
    [...spans.keys()].some((beat) => beat > transaction.beatIndex + 1) &&
    [...spans.keys()]
      .filter((beat) => beat > transaction.beatIndex + 1)
      .every((beat) => transaction.ledger.states[beat - 1] === "passed");
  if (state === "drafting" || state === "blocked")
    await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "validating");
  else if (state !== "validating")
    throw new Error(`Beat ${transaction.beatIndex + 1} must be drafting before validation.`);
  const validation = await validateBeat({
    root,
    validator: transaction.config.spec.validator,
    target: transaction.spec.target,
    beatIndex: transaction.beatIndex,
    targetWords: words,
    existingBeats: transaction.state.correction || inheritedLater ? spans.size : undefined,
    grammar,
  });
  await recordBeatValidation(transaction.ledger.path, transaction.beatIndex, validation);
  return { beat: transaction.beatIndex + 1, validation };
}

export async function acceptActiveBeat(
  root: string,
  criterionNumber: number,
  evidence: string,
): Promise<{ beat: number; criterion: number }> {
  if (!Number.isSafeInteger(criterionNumber) || criterionNumber < 1 || !evidence.trim())
    throw new Error("Acceptance requires a positive criterion number and specific evidence.");
  const transaction = await loadActiveTransaction(root);
  await loadLedgerAcceptanceCriteria(transaction.ledger.path, transaction.beatIndex);
  await recordCriterionEvidence(
    transaction.ledger.path,
    transaction.beatIndex,
    criterionNumber - 1,
    evidence,
  );
  return { beat: transaction.beatIndex + 1, criterion: criterionNumber };
}

export interface BeatEvidenceInput {
  criterion: number;
  evidence: string;
}

function validateEvidence(evidence: BeatEvidenceInput[], criteriaCount: number): void {
  const expected = Array.from({ length: criteriaCount }, (_, index) => index + 1);
  const actual = evidence.map((item) => item.criterion).sort((left, right) => left - right);
  if (
    evidence.some((item) => !Number.isSafeInteger(item.criterion) || !item.evidence.trim()) ||
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  )
    throw new Error(`Evidence must cover criteria 1-${criteriaCount} exactly once.`);
}

export async function completeActiveBeat(
  root: string,
  evidence: BeatEvidenceInput[],
  continuity?: BeatContinuityInput,
): Promise<{
  beat: number;
  complete: boolean;
  nextBeat: number | null;
  validation: ValidationRecord;
}> {
  const transaction = await loadActiveTransaction(root);
  const criteria = (await loadLedgerBeatCheckpoint(transaction.ledger.path, transaction.beatIndex))
    .criteria;
  validateEvidence(evidence, criteria.length);
  if (transaction.config.continuity.requireOnCommit && !continuity)
    throw new Error("This project requires a continuity capsule before commit.");
  const validated = await validateActiveBeat(root);
  if (!validated.validation.ok)
    throw new Error(
      `Beat ${validated.beat} failed mechanical validation: ${validated.validation.errors.join(" | ")}`,
    );
  for (const item of [...evidence].sort((left, right) => left.criterion - right.criterion))
    await acceptActiveBeat(root, item.criterion, item.evidence);
  if (continuity) {
    const current = await loadActiveTransaction(root);
    await recordBeatContinuity({
      root,
      config: current.config,
      target: current.spec.target,
      beatIndex: current.beatIndex,
      input: continuity,
    });
  }
  return { ...(await commitActiveBeat(root)), validation: validated.validation };
}

export async function submitActiveBeat(
  root: string,
  input: {
    location: string;
    time: string;
    prose: string;
    evidence: BeatEvidenceInput[];
    continuity?: BeatContinuityInput;
  },
): ReturnType<typeof completeActiveBeat> {
  let transaction = await loadActiveTransaction(root);
  const criteria = (await loadLedgerBeatCheckpoint(transaction.ledger.path, transaction.beatIndex))
    .criteria;
  validateEvidence(input.evidence, criteria.length);
  if (transaction.config.continuity.requireOnCommit && !input.continuity)
    throw new Error("This project requires a continuity capsule before commit.");
  const state = transaction.ledger.states[transaction.beatIndex];
  if (state === "pending") {
    await openActiveBeat(root);
    transaction = await loadActiveTransaction(root);
  } else if (state === "validating" || state === "blocked") {
    await invalidateBeatVerification(transaction.ledger.path, transaction.beatIndex);
  } else if (state !== "drafting") {
    throw new Error(
      `Beat ${transaction.beatIndex + 1} cannot accept a prose submission from ${state}.`,
    );
  }
  await replaceActiveBeat(
    root,
    transaction.spec.target,
    transaction.beatIndex,
    input.prose,
    { location: input.location, time: input.time },
    transaction.config.manuscript.template,
    beatCalloutGrammar(transaction.config),
  );
  return completeActiveBeat(root, input.evidence, input.continuity);
}

export async function commitActiveBeat(
  root: string,
): Promise<{ beat: number; complete: boolean; nextBeat: number | null }> {
  const transaction = await loadActiveTransaction(root);
  if (!(await hasPassingValidation(transaction.ledger.path, transaction.beatIndex)))
    throw new Error(
      `Beat ${transaction.beatIndex + 1} has no recorded passing mechanical validation.`,
    );
  if (!(await allAcceptanceCriteriaMet(transaction.ledger.path, transaction.beatIndex)))
    throw new Error(
      `Every acceptance criterion for Beat ${transaction.beatIndex + 1} needs evidence before commit.`,
    );
  if (
    transaction.config.continuity.requireOnCommit &&
    !(await hasCurrentContinuity(
      root,
      transaction.config,
      transaction.spec.target,
      transaction.beatIndex + 1,
    ))
  )
    throw new Error(
      `Beat ${transaction.beatIndex + 1} needs a current continuity capsule before commit. Use writer_record_continuity.`,
    );
  await finishCorrection(
    root,
    transaction.spec.path,
    transaction.ledger.path,
    transaction.beatIndex + 1,
  );
  const ledger = await transitionLedgerBeat(
    transaction.ledger.path,
    transaction.beatIndex,
    "passed",
  );
  const session = await loadSessionState(root);
  if (session.correction?.beat === transaction.beatIndex + 1)
    await saveSessionState(root, { ...session, correction: undefined });
  const nextLineEditBeat = await advanceLineEditAfterCommit(root, transaction.beatIndex + 1);
  const currentLedger =
    nextLineEditBeat === null ? ledger : (await loadActiveTransaction(root)).ledger;
  return {
    beat: transaction.beatIndex + 1,
    complete: currentLedger.activeBeat === null,
    nextBeat: currentLedger.activeBeat === null ? null : currentLedger.activeBeat + 1,
  };
}

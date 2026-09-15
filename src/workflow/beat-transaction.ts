import { hasCurrentContinuity } from "../timeline/retrieval.js";
import { readFile } from "node:fs/promises";
import { beatCalloutGrammar, findBeatSpans } from "./markers.js";
import { finishCorrection } from "./correction.js";
import { loadSessionState, saveSessionState } from "../project/session.js";
import {
  allAcceptanceCriteriaMet,
  hasPassingValidation,
  ledgerAcceptanceCoversSpec,
  loadBeatTargetWords,
  loadLedgerAcceptanceCriteria,
  loadSpecAcceptanceCriteria,
  recordBeatValidation,
  recordCriterionEvidence,
  transitionLedgerBeat,
  type ValidationRecord,
} from "./spec.js";
import { loadActiveTransaction } from "./transaction.js";
import { validateBeat } from "./validation.js";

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
  const [sealedCriteria, ledgerCriteria] = await Promise.all([
    loadSpecAcceptanceCriteria(transaction.spec.path, transaction.beatIndex),
    loadLedgerAcceptanceCriteria(transaction.ledger.path, transaction.beatIndex),
  ]);
  if (!ledgerAcceptanceCoversSpec(sealedCriteria, ledgerCriteria))
    throw new Error(
      `Beat ${transaction.beatIndex + 1} acceptance criteria do not preserve its sealed spec prefix.`,
    );
  await recordCriterionEvidence(
    transaction.ledger.path,
    transaction.beatIndex,
    criterionNumber - 1,
    evidence,
  );
  return { beat: transaction.beatIndex + 1, criterion: criterionNumber };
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
  return {
    beat: transaction.beatIndex + 1,
    complete: ledger.activeBeat === null,
    nextBeat: ledger.activeBeat === null ? null : ledger.activeBeat + 1,
  };
}

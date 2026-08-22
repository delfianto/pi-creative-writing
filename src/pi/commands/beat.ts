import {
  allAcceptanceCriteriaMet,
  hasPassingValidation,
  loadBeatTargetWords,
  loadLedgerAcceptanceCriteria,
  loadSpecAcceptanceCriteria,
  recordBeatValidation,
  recordCriterionEvidence,
  transitionLedgerBeat,
} from "../../workflow/spec.js";
import { hasCurrentContinuity } from "../../timeline/retrieval.js";
import { loadActiveTransaction, renderJson } from "../../workflow/transaction.js";
import { validateBeat } from "../../workflow/validation.js";
import { assertNoArguments, type WriterCommand } from "./types.js";

const beatUsage = "/writer beat open|validate|accept|commit";

export const beatCommands = [
  {
    path: ["beat"],
    usage: beatUsage,
    summary: "run the active-beat transaction",
    async execute() {
      throw new Error(`Usage: ${beatUsage}`);
    },
  },
  {
    path: ["beat", "open"],
    usage: "/writer beat open",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat open");
      const transaction = await loadActiveTransaction(ctx.cwd);
      const state = transaction.ledger.states[transaction.beatIndex];
      if (state === "validating" || state === "blocked")
        throw new Error(
          `Beat ${transaction.beatIndex + 1} is already ${state}. Ask the model to repair the active beat, then run /writer beat validate; do not reopen it.`,
        );
      await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "drafting");
      ctx.ui.notify(
        `Beat ${transaction.beatIndex + 1} is now drafting. Draft only beneath its canonical story-spec callout.`,
        "info",
      );
    },
  },
  {
    path: ["beat", "validate"],
    usage: "/writer beat validate",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat validate");
      const transaction = await loadActiveTransaction(ctx.cwd);
      const words = await loadBeatTargetWords(transaction.spec.path, transaction.beatIndex);
      if (
        transaction.ledger.states[transaction.beatIndex] === "drafting" ||
        transaction.ledger.states[transaction.beatIndex] === "blocked"
      )
        await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "validating");
      else if (transaction.ledger.states[transaction.beatIndex] !== "validating")
        throw new Error(`Beat ${transaction.beatIndex + 1} must be drafting before validation.`);
      const result = await validateBeat({
        root: ctx.cwd,
        validator: transaction.config.spec.validator,
        target: transaction.spec.target,
        beatIndex: transaction.beatIndex,
        targetWords: words,
      });
      await recordBeatValidation(transaction.ledger.path, transaction.beatIndex, result);
      ctx.ui.notify(renderJson(result), result.ok ? "info" : "error");
    },
  },
  {
    path: ["beat", "accept"],
    usage: "/writer beat accept <criterion-number> <evidence>",
    async execute(args, { ctx }) {
      const number = Number(args[0]);
      if (!Number.isSafeInteger(number) || number < 1 || !args.slice(1).join(" ").trim())
        throw new Error("Usage: /writer beat accept <criterion-number> <evidence>");
      const transaction = await loadActiveTransaction(ctx.cwd);
      const [sealed, ledger] = await Promise.all([
        loadSpecAcceptanceCriteria(transaction.spec.path, transaction.beatIndex),
        loadLedgerAcceptanceCriteria(transaction.ledger.path, transaction.beatIndex),
      ]);
      if (
        sealed.length !== ledger.length ||
        sealed.some((criterion, index) => criterion !== ledger[index])
      )
        throw new Error(
          `Beat ${transaction.beatIndex + 1} acceptance criteria do not match its sealed spec.`,
        );
      await recordCriterionEvidence(
        transaction.ledger.path,
        transaction.beatIndex,
        number - 1,
        args.slice(1).join(" "),
      );
      ctx.ui.notify(
        `Recorded evidence for Beat ${transaction.beatIndex + 1}, criterion ${number}.`,
        "info",
      );
    },
  },
  {
    path: ["beat", "commit"],
    usage: "/writer beat commit",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer beat commit");
      const transaction = await loadActiveTransaction(ctx.cwd);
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
          ctx.cwd,
          transaction.config,
          transaction.spec.target,
          transaction.beatIndex + 1,
        ))
      )
        throw new Error(
          `Beat ${transaction.beatIndex + 1} needs a current continuity capsule before commit. Use writer_record_continuity.`,
        );
      await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "passed");
      ctx.ui.notify(`Beat ${transaction.beatIndex + 1} passed and was committed.`, "info");
    },
  },
] satisfies readonly WriterCommand[];

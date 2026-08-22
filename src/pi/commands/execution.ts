import path from "node:path";
import { loadConfig } from "../../project/config.js";
import { loadSessionState } from "../../project/session.js";
import { openActiveBeat } from "../../workflow/beat-transaction.js";
import { inspectExecutionReadiness } from "../../workflow/readiness.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { loadActiveTransaction } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { type WriterCommand } from "./types.js";

function executionInstruction(spec: string, beat: number): string {
  return [
    `Use the story-spec skill to execute Beat ${beat} of the already selected sealed spec ${spec}.`,
    "Complete this active beat end-to-end without asking me to operate the ledger commands.",
    "Use writer_get_context before drafting, writer_replace_active_beat for prose, writer_manage_active_beat for validation and acceptance evidence, writer_record_continuity when required, and writer_manage_active_beat to commit.",
    "Treat failed validation or unsupported acceptance evidence as a repair loop. Never edit the sealed spec, run ledger, or manuscript with generic filesystem tools.",
    "Do not begin the next beat in this turn. After committing, report the result and tell me that /writer execute advances the next beat.",
    "If the story-spec skill is unavailable, stop and warn me instead of improvising its workflow.",
  ].join("\n");
}

function editInstruction(spec: string, beat: number, instruction: string): string {
  return [
    `Use the story-spec skill and the writer harness to revise only the active Beat ${beat} of ${spec}.`,
    `Revision request: ${instruction}`,
    "Use writer_get_context, replace the beat only through writer_replace_active_beat, then revalidate, record fresh evidence and continuity when required, and commit.",
    "Never use generic filesystem tools on the manuscript, sealed spec, or run ledger.",
  ].join("\n");
}

function correctionInstruction(spec: string, beat: number, instruction: string): string {
  return [
    `Use the story-spec skill to propose the next revision of ${spec}, originating at passed Beat ${beat}.`,
    `Correction request: ${instruction}`,
    "Preserve the completed sealed spec and run ledger unchanged. Determine which downstream beats are affected, create the next versioned Spec and Run artifacts using story-spec semantics, and do not edit manuscript prose yet.",
    "After the new spec is reviewed and sealed, call writer_activate_revision with its project-relative path. If sealing requires my decision, stop and ask for it.",
    "Do not invent a revision format or bypass the story-spec skill. If that skill is unavailable, stop and warn me.",
  ].join("\n");
}

export const executionCommands = [
  {
    path: ["execute"],
    usage: "/writer execute",
    summary: "execute the active beat end-to-end through the model workflow",
    async execute(args, { ctx, pi }) {
      if (args.length) throw new Error("Usage: /writer execute");
      const readiness = await inspectExecutionReadiness(ctx.cwd);
      if (!readiness.ready)
        throw new Error(
          `Writer execution is not ready:\n${readiness.issues.map((issue) => `- ${issue}`).join("\n")}\nRun /writer config for the full audit.`,
        );
      const transaction = await loadActiveTransaction(ctx.cwd);
      const state = transaction.ledger.states[transaction.beatIndex];
      if (state === "pending") await openActiveBeat(ctx.cwd);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(
        executionInstruction(
          path.relative(ctx.cwd, transaction.spec.path),
          transaction.beatIndex + 1,
        ),
      );
    },
  },
  {
    path: ["beat", "edit"],
    usage: "/writer beat edit <number> <instruction>",
    summary: "revise an active beat or begin a controlled revision of a passed beat",
    async execute(args, { ctx, pi }) {
      const beat = Number(args[0]);
      const instruction = args.slice(1).join(" ").trim();
      if (!Number.isSafeInteger(beat) || beat < 1 || !instruction)
        throw new Error("Usage: /writer beat edit <number> <instruction>");
      const config = await loadConfig(ctx.cwd);
      const state = await loadSessionState(ctx.cwd);
      if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
      const spec = await loadSpec(
        path.resolve(ctx.cwd, state.activeSpec),
        ctx.cwd,
        config.spec.requireSealed,
      );
      const ledger = await loadLedger(ledgerPathFor(spec.path));
      if (beat > ledger.states.length) throw new Error(`Spec has no Beat ${beat}.`);
      const beatIndex = beat - 1;
      const selected = path.relative(ctx.cwd, spec.path);
      if (ledger.states[beatIndex] === "passed") {
        pi.sendUserMessage(correctionInstruction(selected, beat, instruction));
        return;
      }
      if (ledger.activeBeat !== beatIndex)
        throw new Error(
          `Beat ${beat} is not active. Beat ${ledger.activeBeat === null ? "none" : ledger.activeBeat + 1} must complete first.`,
        );
      if (ledger.states[beatIndex] === "pending") await openActiveBeat(ctx.cwd);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(editInstruction(selected, beat, instruction));
    },
  },
] satisfies readonly WriterCommand[];

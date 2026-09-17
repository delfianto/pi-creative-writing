import path from "node:path";
import { loadConfig } from "../../project/config.js";
import { loadSessionState } from "../../project/session.js";
import { openActiveBeat } from "../../workflow/beat-transaction.js";
import { inspectExecutionReadiness } from "../../workflow/readiness.js";
import { cancelPolishTransaction, openPolishTransaction } from "../../workflow/polish.js";
import { cancelLineEditTransaction, openLineEditTransaction } from "../../workflow/line-edit.js";
import { previewActiveSpecReset, resetActiveSpec } from "../../workflow/reset.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { type WriterCommand } from "./types.js";
import { estimateExecutionCost } from "../../execution/controller.js";
import { formatExecutionManifest } from "../../execution/manifest.js";

function editInstruction(spec: string, beat: number, instruction: string): string {
  return [
    `Use the story-spec skill and the writer harness to revise only the active Beat ${beat} of ${spec}.`,
    `Revision request: ${instruction}`,
    "Use writer_get_context, replace the beat only through writer_replace_active_beat, then revalidate, record fresh evidence and continuity when required, and commit.",
    "Never use generic filesystem tools on manuscript prose, the sealed spec, or run ledger. A generic edit may change only valid YAML frontmatter while preserving the manuscript body exactly.",
  ].join("\n");
}

function correctionInstruction(spec: string, beat: number, instruction: string): string {
  return [
    `Use the story-spec skill to classify the correction to ${spec}, originating at passed Beat ${beat}.`,
    `Correction request: ${instruction}`,
    "If the repair fulfills the unchanged contract and preserves established semantic continuity, keep this version. Call writer_begin_correction with the beat and instruction, then writer_get_context, writer_replace_active_beat, and fresh validation, acceptance evidence, continuity, and commit. Correct affected beats sequentially; renew the quality gate afterward.",
    "Only contract or established semantic-continuity changes require the immediate next version. Create a sibling <Chapter>.<Revision> folder with -10-Spec.md and -20-Exec.md. Put project-relative base_spec, one-based affected_beats, contract_changed: true, and the change rationale in the new spec before sealing. Preserve the prior sealed spec and execution ledger.",
    "The sealed -Spec.md is the complete materialized contract, not a patch. Copy unaffected beat contracts exactly. When contract_changed is false, every beat contract must remain exact.",
    "The -20-Exec.md must contain every beat: affected and previously unfinished beats start pending with fresh verification, while unaffected passed beats inherit their passing validation and acceptance evidence exactly.",
    "For a contract revision, activate only after the new spec is reviewed and sealed: call writer_activate_revision with its project-relative path. If sealing requires my decision, stop and ask for it.",
    "Do not invent a revision format or bypass the story-spec skill. If that skill is unavailable, stop and warn me.",
  ].join("\n");
}

function polishInstruction(spec: string, beat: number, instruction: string): string {
  return [
    `Polish only completed Beat ${beat} of ${spec}.`,
    `Polish request: ${instruction}`,
    "Call writer_get_context, then use writer_apply_polish once with exact localized old_text/new_text replacements and a concise summary.",
    "After applying, record fresh acceptance evidence and required continuity, commit the correction, and renew the quality gate before completion.",
    "Preserve the sealed contract, acceptance outcomes, canon, chronology, location, time, and canonical beat callout. Do not rewrite the whole beat or touch another beat.",
    "If the request requires any contract or continuity change, stop and recommend /writer beat edit instead of applying it as polish.",
  ].join("\n");
}

function lineEditInstruction(spec: string, instruction: string): string {
  return [
    `Perform one meaning-preserving line edit of the complete scene targeted by ${spec}.`,
    `Editorial request: ${instruction}`,
    "Call writer_get_scene_for_edit and review the entire scene before proposing changes. Preserve every sealed requirement, event, outcome, viewpoint, chronology, location, time, continuity fact, narrative ordering, and canonical beat callout.",
    "Call writer_apply_scene_line_edit once with the complete replacement prose for every changed beat and a concise overall summary. Omit unchanged beats.",
    "The harness will prevalidate the combined proposal and apply changed beats sequentially. For each active beat, record fresh acceptance evidence and required continuity, then commit; continue until the line-edit queue is complete, renew the quality gate, and finalize.",
    "If the request requires a contract, plot, or established continuity change, stop and recommend /writer beat edit instead of submitting it as a line edit.",
  ].join("\n");
}

export const executionCommands = [
  {
    path: ["execute"],
    usage: "/writer execute [next|all]",
    summary: "execute one beat by default, or explicitly run every remaining beat",
    async execute(args, { ctx, writerExecution }) {
      if (args.length > 1 || (args.length === 1 && args[0] !== "next" && args[0] !== "all"))
        throw new Error("Usage: /writer execute [next|all]");
      const scope = args[0] === "all" ? "all" : "next";
      const status = await loadWriterStatus(ctx.cwd);
      if (status.beatsComplete) {
        ctx.ui.notify(
          "All beats already pass. Complete-target review and finalization remain explicit separate workflows.",
          "info",
        );
        return;
      }
      const readiness = await inspectExecutionReadiness(ctx.cwd);
      if (!readiness.ready)
        throw new Error(
          `Writer execution is not ready:\n${readiness.issues.map((issue) => `- ${issue}`).join("\n")}\nRun /writer config for the full audit.`,
        );
      const transaction = await loadActiveTransaction(ctx.cwd);
      if (!ctx.model) throw new Error("Select a model before running writer execution.");
      if (scope === "all") {
        const beats = transaction.ledger.states
          .slice(transaction.beatIndex)
          .filter((state) => state !== "passed").length;
        const estimate = estimateExecutionCost({
          model: ctx.model,
          beats,
          maxEstimatedInputTokens: transaction.config.execution.maxEstimatedInputTokens,
          maxOutputTokens: transaction.config.execution.maxOutputTokens,
          repairAttempts: transaction.config.execution.repairAttempts,
        });
        const confirmed = await ctx.ui.confirm(
          "Execute all remaining beats?",
          [
            `Model: ${ctx.model.provider}/${ctx.model.id}`,
            `Remaining beats: ${beats}`,
            `Maximum model calls: ${estimate.calls}`,
            `Per-call estimated input ceiling: ${transaction.config.execution.maxEstimatedInputTokens} tokens`,
            `Per-call output ceiling: ${transaction.config.execution.maxOutputTokens} tokens`,
            `Estimated uncached worst-case cost: $${estimate.cost.toFixed(4)}`,
            "Execution stops on the first failed beat and does not run final review.",
          ].join("\n"),
        );
        if (!confirmed) return;
      }
      await writerExecution.start(ctx, scope);
    },
  },
  {
    path: ["execute", "status"],
    usage: "/writer execute status",
    summary: "show isolated writer execution progress, usage, and cost",
    async execute(args, { ctx, writerExecution }) {
      if (args.length) throw new Error("Usage: /writer execute status");
      const manifest = await writerExecution.status(ctx.cwd);
      ctx.ui.notify(
        manifest ? formatExecutionManifest(manifest) : "No writer execution recorded.",
        "info",
      );
    },
  },
  {
    path: ["execute", "cancel"],
    usage: "/writer execute cancel",
    summary: "cancel the active isolated writer execution",
    async execute(args, { ctx, writerExecution }) {
      if (args.length) throw new Error("Usage: /writer execute cancel");
      ctx.ui.notify(
        writerExecution.cancel(ctx.cwd)
          ? "Writer execution cancellation requested."
          : "No writer execution is running.",
        "info",
      );
    },
  },
  {
    path: ["line-edit"],
    usage: "/writer line-edit <instruction>",
    summary: "line-edit the complete passed scene without changing its narrative",
    async execute(args, { ctx, pi }) {
      const instruction = args.join(" ").trim();
      if (!instruction) throw new Error("Usage: /writer line-edit <instruction>");
      const lineEdit = await openLineEditTransaction(ctx.cwd, instruction);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(lineEditInstruction(lineEdit.spec, instruction));
    },
  },
  {
    path: ["line-edit", "cancel"],
    usage: "/writer line-edit cancel",
    async execute(args, { ctx }) {
      if (args.length) throw new Error("Usage: /writer line-edit cancel");
      const cancelled = await cancelLineEditTransaction(ctx.cwd);
      await refreshWriterStatus(ctx);
      ctx.ui.notify(
        cancelled ? "Writer scene line edit cancelled." : "No scene line edit is open.",
        "info",
      );
    },
  },
  {
    path: ["polish"],
    usage: "/writer polish <number> <instruction>",
    summary: "apply a recorded same-version polish to a passed beat, then reverify",
    async execute(args, { ctx, pi }) {
      const beat = Number(args[0]);
      const instruction = args.slice(1).join(" ").trim();
      if (!Number.isSafeInteger(beat) || beat < 1 || !instruction)
        throw new Error("Usage: /writer polish <number> <instruction>");
      const polish = await openPolishTransaction(ctx.cwd, beat, instruction);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(polishInstruction(polish.spec, beat, instruction));
    },
  },
  {
    path: ["polish", "cancel"],
    usage: "/writer polish cancel",
    async execute(args, { ctx }) {
      if (args.length) throw new Error("Usage: /writer polish cancel");
      const cancelled = await cancelPolishTransaction(ctx.cwd);
      await refreshWriterStatus(ctx);
      ctx.ui.notify(cancelled ? "Writer polish cancelled." : "No writer polish is open.", "info");
    },
  },
  {
    path: ["reset"],
    usage: "/writer reset",
    summary: "delete the active manuscript attempt and reset its sealed spec execution",
    async execute(args, { ctx }) {
      if (args.length) throw new Error("Usage: /writer reset");
      const preview = await previewActiveSpecReset(ctx.cwd);
      const confirmed = await ctx.ui.confirm(
        "Reset selected story spec?",
        [
          `Sealed spec remains unchanged: ${preview.spec}`,
          `Run ledger returns every beat to pending: ${preview.ledger}`,
          `Delete manuscript if present: ${preview.target}`,
          `Archive review history; numbered Gate files remain stale: ${preview.review}`,
          "Remove this manuscript's derived timeline entry.",
          "Deleted tracked files can be recovered from Git.",
        ].join("\n"),
      );
      if (!confirmed) return;
      const result = await resetActiveSpec(ctx.cwd);
      await refreshWriterStatus(ctx);
      ctx.ui.notify(
        `Writer execution reset:\n${renderJson(result)}\nDeleted tracked files can be recovered from Git. Untracked files cannot.`,
        "info",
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

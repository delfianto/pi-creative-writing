import path from "node:path";
import { loadConfig } from "../../project/config.js";
import {
  loadSessionState,
  saveSessionState,
  type WriterExecutionScope,
} from "../../project/session.js";
import { openActiveBeat } from "../../workflow/beat-transaction.js";
import { inspectExecutionReadiness } from "../../workflow/readiness.js";
import { cancelPolishTransaction, openPolishTransaction } from "../../workflow/polish.js";
import { cancelLineEditTransaction, openLineEditTransaction } from "../../workflow/line-edit.js";
import { previewActiveSpecReset, resetActiveSpec } from "../../workflow/reset.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { type WriterCommand } from "./types.js";

function executionInstruction(spec: string, beat: number, scope: WriterExecutionScope): string {
  if (scope === "next")
    return [
      `Use the story-spec skill's execute-next workflow for Beat ${beat} of the already selected sealed spec ${spec}.`,
      "Complete exactly this active beat transaction end-to-end without asking me to operate the ledger commands.",
      "Use writer_get_context before drafting, writer_replace_active_beat for prose, writer_manage_active_beat for validation and acceptance evidence, writer_record_continuity when required, and writer_manage_active_beat to commit.",
      "Treat failed validation or unsupported acceptance evidence as a repair loop. Never edit the sealed spec or run ledger with generic filesystem tools. Generic manuscript edit is permitted only for YAML frontmatter; prose must use writer_replace_active_beat.",
      "Stop after this beat commits. Do not open or draft the next beat in this turn.",
      "If the story-spec skill is unavailable, stop and warn me instead of improvising its workflow.",
    ].join("\n");
  return [
    `Use the story-spec skill's full execute workflow for all remaining beats of the already selected sealed spec ${spec}, beginning with active Beat ${beat}.`,
    "Complete every remaining beat as a distinct sequential transaction; do not ask me to invoke /writer execute again between successful beats.",
    "For every beat, use writer_get_context before drafting, writer_replace_active_beat for prose, writer_manage_active_beat for validation and acceptance evidence, writer_record_continuity when required, and writer_manage_active_beat to commit.",
    "After each non-final commit, open the newly active beat with writer_manage_active_beat, call writer_get_context again, and treat that fresh result as authoritative instead of reusing the initial beat brief.",
    "Treat failed validation or unsupported acceptance evidence as a repair loop. Never edit the sealed spec or run ledger with generic filesystem tools. Generic manuscript edit is permitted only for YAML frontmatter; prose must use writer_replace_active_beat.",
    "After the final beat commits, continue through story-spec's completion pipeline, including its complete-target review and correction requirements. Do not claim completion if a required skill, evidence gate, or writer-owned mutation is unavailable.",
    "If the story-spec skill is unavailable, stop and warn me instead of improvising its workflow.",
  ].join("\n");
}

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
    usage: "/writer execute [next]",
    summary: "execute all remaining beats, or explicitly stop after the next beat",
    async execute(args, { ctx, pi }) {
      if (args.length > 1 || (args.length === 1 && args[0] !== "next"))
        throw new Error("Usage: /writer execute [next]");
      const scope: WriterExecutionScope = args[0] === "next" ? "next" : "all";
      const status = await loadWriterStatus(ctx.cwd);
      if (status.beatsComplete && scope === "all") {
        pi.sendUserMessage(
          `Use story-spec's completion pipeline for ${status.activeSpec}: obtain a separate complete-target quality review, record it with writer_record_gate, repair confirmed findings in the same version when the contract is unchanged, and call writer_finalize with Final Verification evidence. Stop and report unavailable required skills or reviewer models; do not fabricate review.`,
        );
        return;
      }
      const readiness = await inspectExecutionReadiness(ctx.cwd);
      if (!readiness.ready)
        throw new Error(
          `Writer execution is not ready:\n${readiness.issues.map((issue) => `- ${issue}`).join("\n")}\nRun /writer config for the full audit.`,
        );
      const transaction = await loadActiveTransaction(ctx.cwd);
      const state = transaction.ledger.states[transaction.beatIndex];
      if (state === "pending") await openActiveBeat(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...transaction.state, executionScope: scope });
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(
        executionInstruction(
          path.relative(ctx.cwd, transaction.spec.path),
          transaction.beatIndex + 1,
          scope,
        ),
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

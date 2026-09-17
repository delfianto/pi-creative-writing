import path from "node:path";
import { loadConfig } from "../../project/config.js";
import { loadSessionState, saveSessionState } from "../../project/session.js";
import { openActiveBeat } from "../../workflow/beat-transaction.js";
import { inspectExecutionReadiness } from "../../workflow/readiness.js";
import { cancelPolishTransaction, openPolishTransaction } from "../../workflow/polish.js";
import { cancelLineEditTransaction, openLineEditTransaction } from "../../workflow/line-edit.js";
import { previewActiveSpecReset, resetActiveSpec } from "../../workflow/reset.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { type WriterCommand } from "./types.js";
import { renderWorkflowPrompt } from "../../project/workflow-prompts.js";

export const executionCommands = [
  {
    path: ["execute"],
    usage: "/writer execute [next|all]",
    summary: "execute one beat by default, or explicitly run every remaining beat",
    async execute(args, { ctx, pi }) {
      if (args.length > 1 || (args.length === 1 && args[0] !== "next" && args[0] !== "all"))
        throw new Error("Usage: /writer execute [next|all]");
      const scope = args[0] === "all" ? "all" : "next";
      if (!ctx.isIdle())
        throw new Error(
          "Writing is already in progress in this conversation. Interrupt it before starting another execution.",
        );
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
        const confirmed = await ctx.ui.confirm(
          "Execute all remaining beats?",
          [
            `Model: ${ctx.model.provider}/${ctx.model.id}`,
            `Remaining beats: ${beats}`,
            "Writing and tool calls remain visible in this conversation. You can interrupt at any time.",
            "Normal Pi conversation usage applies. Final review remains a separate workflow.",
          ].join("\n"),
        );
        if (!confirmed) return;
      }
      await saveSessionState(ctx.cwd, { ...transaction.state, executionScope: scope });
      pi.sendUserMessage(
        renderWorkflowPrompt(
          transaction.config.workflowPrompts,
          scope === "all" ? "execute_all" : "execute_next",
          {
            spec: path.relative(ctx.cwd, transaction.spec.path),
            beat: transaction.beatIndex + 1,
          },
        ),
      );
    },
  },
  {
    path: ["execute", "status"],
    usage: "/writer execute status",
    summary: "show foreground execution scope and filesystem progress",
    async execute(args, { ctx }) {
      if (args.length) throw new Error("Usage: /writer execute status");
      const state = await loadSessionState(ctx.cwd);
      const status = await loadWriterStatus(ctx.cwd);
      ctx.ui.notify(
        `Writer execution uses the main conversation (${ctx.isIdle() ? "idle" : "active"}).\nRequested scope: ${state.executionScope ?? "none"}.\n${renderJson(status)}\nOutput and usage are available in the Pi conversation.`,
        "info",
      );
    },
  },
  {
    path: ["execute", "cancel"],
    usage: "/writer execute cancel",
    summary: "interrupt foreground writing and clear its execution scope",
    async execute(args, { ctx }) {
      if (args.length) throw new Error("Usage: /writer execute cancel");
      const state = await loadSessionState(ctx.cwd);
      if (!state.executionScope) {
        ctx.ui.notify(
          "No writer execution scope is active. Use Pi's normal interrupt to stop the current response.",
          "info",
        );
        return;
      }
      ctx.abort();
      await ctx.waitForIdle();
      await saveSessionState(ctx.cwd, {
        ...(await loadSessionState(ctx.cwd)),
        executionScope: undefined,
      });
      ctx.ui.notify(
        "Writer execution stopped. Saved prose and beat checkpoints are preserved.",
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
      const config = await loadConfig(ctx.cwd);
      const lineEdit = await openLineEditTransaction(ctx.cwd, instruction);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(
        renderWorkflowPrompt(config.workflowPrompts, "line_edit", {
          spec: lineEdit.spec,
          instruction,
        }),
      );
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
      const config = await loadConfig(ctx.cwd);
      const polish = await openPolishTransaction(ctx.cwd, beat, instruction);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(
        renderWorkflowPrompt(config.workflowPrompts, "polish", {
          spec: polish.spec,
          beat,
          instruction,
        }),
      );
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
        pi.sendUserMessage(
          renderWorkflowPrompt(config.workflowPrompts, "correction", {
            spec: selected,
            beat,
            instruction,
          }),
        );
        return;
      }
      if (ledger.activeBeat !== beatIndex)
        throw new Error(
          `Beat ${beat} is not active. Beat ${ledger.activeBeat === null ? "none" : ledger.activeBeat + 1} must complete first.`,
        );
      if (ledger.states[beatIndex] === "pending") await openActiveBeat(ctx.cwd);
      await refreshWriterStatus(ctx);
      pi.sendUserMessage(
        renderWorkflowPrompt(config.workflowPrompts, "beat_edit", {
          spec: selected,
          beat,
          instruction,
        }),
      );
    },
  },
] satisfies readonly WriterCommand[];

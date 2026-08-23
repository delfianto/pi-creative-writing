import { StringEnum, Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { activateNextRevision } from "../../project/revision.js";
import {
  loadSessionState,
  saveSessionState,
  type WriterExecutionScope,
} from "../../project/session.js";
import {
  acceptActiveBeat,
  commitActiveBeat,
  openActiveBeat,
  validateActiveBeat,
} from "../../workflow/beat-transaction.js";
import { renderJson } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { toolError } from "./result.js";

export function executionCommitDisposition(
  scope: WriterExecutionScope | undefined,
  result: { beat: number; complete: boolean; nextBeat: number | null },
): { text: string; terminate: boolean } {
  const continuing = scope === "all";
  return {
    text: result.complete
      ? continuing
        ? `Beat ${result.beat} committed. All beat transactions passed; continue the story-spec completion pipeline before reporting completion.`
        : `Beat ${result.beat} committed. The selected spec has no remaining beats; stop at the requested execute-next boundary.`
      : continuing
        ? `Beat ${result.beat} committed. Continue full execution with Beat ${result.nextBeat}: open it, refresh writer_get_context, and execute its separate transaction.`
        : `Beat ${result.beat} committed. Beat ${result.nextBeat} is pending; stop at the requested execute-next boundary.`,
    terminate: !continuing,
  };
}

export function registerWriterTransactionTool(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: "writer_manage_active_beat",
      label: "Advance active writer beat",
      description:
        "Perform one guarded ledger action for the active beat. Use open before drafting, validate after prose, accept once per criterion with manuscript evidence, and commit only after passing validation, all evidence, and required continuity.",
      parameters: Type.Object({
        action: StringEnum(["open", "validate", "accept", "commit"] as const),
        criterion_number: Type.Optional(
          Type.Number({
            description: "One-based acceptance criterion number; required for accept.",
          }),
        ),
        evidence: Type.Optional(
          Type.String({ description: "Specific manuscript evidence; required for accept." }),
        ),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          if (params.action === "open") {
            const result = await openActiveBeat(ctx.cwd);
            await refreshWriterStatus(ctx);
            return {
              content: [{ type: "text", text: `Beat ${result.beat} is ready for drafting.` }],
              details: result,
            };
          }
          if (params.action === "validate") {
            const result = await validateActiveBeat(ctx.cwd);
            await refreshWriterStatus(ctx);
            return {
              content: [{ type: "text", text: renderJson(result.validation) }],
              details: result,
              isError: !result.validation.ok,
            };
          }
          if (params.action === "accept") {
            if (params.criterion_number === undefined || params.evidence === undefined)
              throw new Error("accept requires criterion_number and evidence.");
            const result = await acceptActiveBeat(
              ctx.cwd,
              params.criterion_number,
              params.evidence,
            );
            return {
              content: [
                {
                  type: "text",
                  text: `Recorded evidence for Beat ${result.beat}, criterion ${result.criterion}.`,
                },
              ],
              details: result,
            };
          }
          const session = await loadSessionState(ctx.cwd);
          const continueExecution = session.executionScope === "all";
          const result = await commitActiveBeat(ctx.cwd);
          if (!continueExecution || result.complete)
            await saveSessionState(ctx.cwd, { ...session, executionScope: undefined });
          await refreshWriterStatus(ctx);
          const disposition = executionCommitDisposition(session.executionScope, result);
          return {
            content: [{ type: "text", text: disposition.text }],
            details: result,
            terminate: disposition.terminate,
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_activate_revision",
      label: "Activate writer revision",
      description:
        "Activate a sealed next-version materialized story spec after story-spec creates its adjacent sealed -Rev.md delta and selective -Run.md ledger. The revision must retain its chapter, target, and beat count and increment the version by exactly one.",
      parameters: Type.Object({
        path: Type.String({ description: "Project-relative path to the sealed revised -Spec.md." }),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const activeSpec = await activateNextRevision(ctx.cwd, params.path);
          await refreshWriterStatus(ctx);
          return {
            content: [
              {
                type: "text",
                text: `Activated ${activeSpec} in rewrite mode. The user can run /writer execute.`,
              },
            ],
            details: { activeSpec, mode: "rewrite" },
            terminate: true,
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
}

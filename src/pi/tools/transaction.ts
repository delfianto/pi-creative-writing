import { Type } from "typebox";
import { StringEnum } from "./schema.js";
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
import { openCorrection } from "../../workflow/correction.js";

export function executionCommitDisposition(
  scope: WriterExecutionScope | undefined,
  result: { beat: number; complete: boolean; nextBeat: number | null },
  correction = false,
  lineEdit = false,
): { text: string; terminate: boolean } {
  if (lineEdit)
    return result.complete
      ? {
          text: `Beat ${result.beat} committed and the scene line edit is complete. Obtain a fresh complete-target quality review, record it with writer_record_gate, and call writer_finalize with Final Verification evidence.`,
          terminate: false,
        }
      : {
          text: `Beat ${result.beat} committed. The harness opened and applied the next scene line-edit change at Beat ${result.nextBeat}; record fresh acceptance evidence and required continuity, then commit it.`,
          terminate: false,
        };
  if (correction && result.complete)
    return {
      text: `Beat ${result.beat} correction committed in the same version. All beats pass; obtain a fresh complete-target quality review, record it with writer_record_gate, and call writer_finalize with Final Verification evidence.`,
      terminate: false,
    };
  const continuing = scope === "all";
  return {
    text: result.complete
      ? continuing
        ? `Beat ${result.beat} committed. All beat transactions passed; stop here. Complete-target review and finalization remain separate author-requested workflows.`
        : `Beat ${result.beat} committed. The selected spec has no remaining beats; stop at the requested execute-next boundary.`
      : continuing
        ? `Beat ${result.beat} committed. Continue full execution with Beat ${result.nextBeat}: open it, refresh writer_get_context, and execute its separate transaction.`
        : `Beat ${result.beat} committed. Beat ${result.nextBeat} is pending; stop at the requested execute-next boundary.`,
    terminate: !continuing || result.complete,
  };
}

export function registerWriterTransactionTool(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: "writer_begin_correction",
      label: "Open same-version correction",
      description:
        "Open a correction of a passed beat against its unchanged sealed contract and established semantic continuity. Archives its checkpoint, invalidates verification and the quality gate, and resumes validating. Changes to the contract require a new spec revision instead.",
      parameters: Type.Object({ beat: Type.Number(), instruction: Type.String() }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          await openCorrection(ctx.cwd, params.beat, params.instruction);
          await refreshWriterStatus(ctx);
          return {
            content: [
              {
                type: "text",
                text: `Beat ${params.beat} correction opened in the same version. Refresh context, repair, validate, record fresh evidence, and commit.`,
              },
            ],
            details: { beat: params.beat },
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
  pi.registerTool(
    defineTool({
      name: "writer_manage_active_beat",
      label: "Advance active writer beat",
      description:
        "Perform one guarded ledger action for the active beat. Use open before drafting, validate after prose, accept once per operational Exec criterion with manuscript evidence, and commit only after passing validation, all evidence, and required continuity. Exec criteria may express the sealed Spec requirements in different wording or granularity.",
      parameters: Type.Object({
        action: StringEnum(["open", "validate", "accept", "commit"] as const),
        criterion_number: Type.Optional(
          Type.Number({
            description: "One-based Exec acceptance item number; required for accept.",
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
            if (!result.validation.ok) return toolError(new Error(renderJson(result.validation)));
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
            await saveSessionState(ctx.cwd, {
              ...(await loadSessionState(ctx.cwd)),
              executionScope: undefined,
            });
          await refreshWriterStatus(ctx);
          const disposition = executionCommitDisposition(
            session.executionScope,
            result,
            !!session.correction,
            !!session.lineEdit,
          );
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
        "Activate a sealed contract revision with its selective execution ledger. Use sibling identity folders, -10-Spec.md with base_spec/affected_beats/contract_changed metadata, and -20-Exec.md. Retain chapter, target, and beat count and increment the version exactly once. Prose-only repairs use writer_begin_correction.",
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

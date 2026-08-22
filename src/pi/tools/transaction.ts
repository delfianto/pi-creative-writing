import { StringEnum, Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { activateNextRevision } from "../../project/revision.js";
import {
  acceptActiveBeat,
  commitActiveBeat,
  openActiveBeat,
  validateActiveBeat,
} from "../../workflow/beat-transaction.js";
import { renderJson } from "../../workflow/transaction.js";
import { refreshWriterStatus } from "../ui.js";
import { toolError } from "./result.js";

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
          const result = await commitActiveBeat(ctx.cwd);
          await refreshWriterStatus(ctx);
          return {
            content: [
              {
                type: "text",
                text: result.complete
                  ? `Beat ${result.beat} committed. The selected spec is complete.`
                  : `Beat ${result.beat} committed. Beat ${result.nextBeat} is now pending; stop this turn.`,
              },
            ],
            details: result,
            terminate: true,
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
        "Activate the sealed next-version story spec after the story-spec skill creates its matching run ledger. The revision must remain beside the active spec, retain its chapter name, and increment the version by exactly one.",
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

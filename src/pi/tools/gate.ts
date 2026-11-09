import { Type } from "typebox";
import { StringEnum } from "./schema.js";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { finalizeExecution, recordGate } from "../../workflow/gate.js";
import { refreshWriterStatus } from "../ui.js";
import { toolError } from "./result.js";

export function registerGateTools(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: "writer_record_gate",
      label: "Record quality-gate review",
      description:
        "Record an actual separate reviewer invocation's complete-target report. Does not invoke a reviewer. Supply its actual model, rule file hashes and exact reviewed manuscript SHA-256. Preserves review attempts; rejects stale snapshots. The report must contain evidence-backed findings, outcomes, and severity tally. A pass means no unresolved blocking findings under the reviewed rules.",
      parameters: Type.Object({
        manuscript_sha256: Type.String(),
        reviewer: Type.String(),
        model: Type.String(),
        rulesets: Type.Array(Type.Object({ path: Type.String(), sha256: Type.String() })),
        verdict: StringEnum(["pass", "fail"] as const),
        report: Type.String(),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const pathname = await recordGate(ctx.cwd, params);
          await refreshWriterStatus(ctx);
          return {
            content: [{ type: "text", text: `Quality review recorded in ${pathname}.` }],
            details: { path: pathname },
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
  pi.registerTool(
    defineTool({
      name: "writer_finalize",
      label: "Finalize verified execution",
      description:
        "Finalize after every beat passes and a current quality gate covers the manuscript, spec, and rulesets. Supply manuscript evidence for every Final Verification checkbox in the Exec ledger in exact order. The spec contains requirements, not tracking checklists. Does not replace review.",
      parameters: Type.Object({
        evidence: Type.Array(Type.Object({ criterion: Type.String(), evidence: Type.String() })),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          await finalizeExecution(ctx.cwd, params.evidence);
          await refreshWriterStatus(ctx);
          return {
            content: [
              {
                type: "text",
                text: "Execution complete with current quality gate and final evidence.",
              },
            ],
            details: {},
            terminate: true,
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
}

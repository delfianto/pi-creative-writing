import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { recordBeatContinuity } from "../../timeline/continuity.js";
import { loadSessionState, saveSessionState } from "../../project/session.js";
import { replaceActiveBeat } from "../../workflow/draft.js";
import { beatCalloutGrammar } from "../../workflow/markers.js";
import { invalidateBeatVerification } from "../../workflow/spec.js";
import { loadActiveTransaction } from "../../workflow/transaction.js";
import { completeActiveBeat, submitActiveBeat } from "../../workflow/beat-transaction.js";
import { applyPolish } from "../../workflow/polish.js";
import { applyLineEdit } from "../../workflow/line-edit.js";
import { toolError } from "./result.js";
import { executionCommitDisposition } from "./transaction.js";
import { refreshWriterStatus } from "../ui.js";

const strings = () => Type.Array(Type.String());
const evidence = () =>
  Type.Array(
    Type.Object({
      criterion: Type.Number({ description: "One-based acceptance criterion number." }),
      evidence: Type.String({ description: "Specific evidence from the submitted prose." }),
    }),
  );
const continuity = () =>
  Type.Optional(
    Type.Object({
      chapter_summary: Type.String(),
      summary: Type.String(),
      story_time: Type.Optional(Type.String()),
      changes: strings(),
      threads: Type.Object({ opened: strings(), advanced: strings(), resolved: strings() }),
      entities: strings(),
      warnings: strings(),
    }),
  );

const continuityInput = (value: {
  chapter_summary: string;
  summary: string;
  story_time?: string;
  changes: string[];
  threads: { opened: string[]; advanced: string[]; resolved: string[] };
  entities: string[];
  warnings: string[];
}) => ({
  chapterSummary: value.chapter_summary,
  summary: value.summary,
  storyTime: value.story_time,
  changes: value.changes,
  threads: value.threads,
  entities: value.entities,
  warnings: value.warnings,
});

async function committedResult(
  ctx: ExtensionContext,
  result: { beat: number; complete: boolean; nextBeat: number | null },
  session: Awaited<ReturnType<typeof loadSessionState>>,
) {
  if (session.executionScope !== "all" || result.complete)
    await saveSessionState(ctx.cwd, {
      ...(await loadSessionState(ctx.cwd)),
      executionScope: undefined,
    });
  await refreshWriterStatus(ctx);
  return executionCommitDisposition(
    session.executionScope,
    result,
    !!session.correction,
    !!session.lineEdit,
  );
}

export function registerWriterWriteTools(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: "writer_submit_active_beat",
      label: "Submit and verify active beat",
      description:
        "Submit the complete visible prose for the active beat with evidence for every acceptance criterion and optional continuity. The harness opens a pending beat when needed, writes only that canonical beat, validates it mechanically, records all evidence and continuity sequentially, and commits only when every gate passes.",
      parameters: Type.Object({
        location: Type.String({
          description:
            "Scene location for the canonical callout. It must be non-empty, single-line, and must not contain the configured callout separator.",
        }),
        time: Type.String({ description: "Scene time in 24-hour HH:MM format." }),
        prose: Type.String({ description: "Complete beat prose without its canonical callout." }),
        evidence: evidence(),
        continuity: continuity(),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const session = await loadSessionState(ctx.cwd);
          const result = await submitActiveBeat(ctx.cwd, {
            location: params.location,
            time: params.time,
            prose: params.prose,
            evidence: params.evidence,
            continuity: params.continuity ? continuityInput(params.continuity) : undefined,
          });
          const disposition = await committedResult(ctx, result, session);
          return {
            content: [
              {
                type: "text",
                text: `Beat ${result.beat} passed mechanical validation, received complete acceptance evidence, and committed. ${disposition.text}`,
              },
            ],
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
      name: "writer_complete_active_beat",
      label: "Verify and commit active beat",
      description:
        "Finish a beat whose prose was already written or polished. The harness validates it mechanically, records the supplied evidence and optional continuity sequentially, and commits only when every gate passes.",
      parameters: Type.Object({ evidence: evidence(), continuity: continuity() }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const session = await loadSessionState(ctx.cwd);
          const result = await completeActiveBeat(
            ctx.cwd,
            params.evidence,
            params.continuity ? continuityInput(params.continuity) : undefined,
          );
          const disposition = await committedResult(ctx, result, session);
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
      name: "writer_apply_scene_line_edit",
      label: "Apply scene-wide line edit",
      description:
        "Submit one complete meaning-preserving editorial proposal for the open scene line-edit transaction. Include the full replacement prose for every changed beat. The harness prevalidates the combined scene, then applies and journals changed beats sequentially; unchanged beats and all canonical callouts remain untouched.",
      parameters: Type.Object({
        beats: Type.Array(
          Type.Object({
            beat: Type.Number({ description: "One-based canonical beat number." }),
            prose: Type.String({
              description:
                "Complete replacement prose for this beat, excluding its canonical callout.",
            }),
          }),
          { description: "Every beat changed by this scene-wide editorial pass." },
        ),
        summary: Type.String({
          description: "Concise description of the scene-wide editorial pass.",
        }),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const result = await applyLineEdit(ctx.cwd, params.beats, params.summary);
          return {
            content: [
              {
                type: "text",
                text: `Prevalidated the scene-wide line edit for Beats ${result.changedBeats.join(", ")} and applied Beat ${result.currentBeat}. Call writer_complete_active_beat once with fresh acceptance evidence and required continuity. The harness will open and apply the next changed beat automatically until the scene pass is complete.`,
              },
            ],
            details: result,
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_apply_polish",
      label: "Apply completed-beat polish",
      description:
        "Apply exact localized replacements inside the completed beat selected by /writer polish. Preserves markers, validates the candidate, records Changes history, and opens same-version revalidation. After applying, record fresh acceptance evidence and continuity when required, then commit and renew the quality gate.",
      parameters: Type.Object({
        edits: Type.Array(
          Type.Object({
            old_text: Type.String({
              description: "Exact text occurring once inside the selected beat.",
            }),
            new_text: Type.String({ description: "Localized replacement text." }),
          }),
          { description: "One or more non-overlapping exact replacements." },
        ),
        summary: Type.String({
          description: "Concise description of what was polished; recorded in the run ledger.",
        }),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const result = await applyPolish(
            ctx.cwd,
            params.edits.map((edit) => ({
              oldText: edit.old_text,
              newText: edit.new_text,
            })),
            params.summary,
          );
          return {
            content: [
              {
                type: "text",
                text: `Applied ${result.id} to Beat ${result.beat}; mechanical validation ${result.validation.status}, continuity ${result.continuity}. Call writer_complete_active_beat once with fresh acceptance evidence and required continuity. Renew the quality gate before completion.`,
              },
            ],
            details: result,
            terminate: false,
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_record_continuity",
      label: "Record writer continuity",
      description:
        "Record a bounded continuity capsule for the active validating beat. Mechanical source path, digest, location, time, beat number, and narrative order are extension-owned. Never invent unknown facts.",
      parameters: Type.Object({
        chapter_summary: Type.String({
          description: "Updated compact causal summary of the chapter through the active beat.",
        }),
        summary: Type.String({ description: "Compact causal summary of the active beat." }),
        story_time: Type.Optional(
          Type.String({ description: "Story-time relation if established; omit when unknown." }),
        ),
        changes: Type.Array(Type.String(), {
          description: "Durable state changes caused by the beat.",
        }),
        threads: Type.Object({
          opened: Type.Array(Type.String()),
          advanced: Type.Array(Type.String()),
          resolved: Type.Array(Type.String()),
        }),
        entities: Type.Array(Type.String(), {
          description: "Important named characters, places, objects, or organizations.",
        }),
        warnings: Type.Array(Type.String(), {
          description: "Ambiguities or possible continuity issues; use an empty list when none.",
        }),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const transaction = await loadActiveTransaction(ctx.cwd);
          const state = transaction.ledger.states[transaction.beatIndex];
          if (state !== "validating" && state !== "blocked")
            throw new Error(
              `Beat ${transaction.beatIndex + 1} must be validating or blocked before continuity is recorded.`,
            );
          const entry = await recordBeatContinuity({
            root: ctx.cwd,
            config: transaction.config,
            target: transaction.spec.target,
            beatIndex: transaction.beatIndex,
            input: {
              chapterSummary: params.chapter_summary,
              summary: params.summary,
              storyTime: params.story_time,
              changes: params.changes,
              threads: params.threads,
              entities: params.entities,
              warnings: params.warnings,
            },
          });
          return {
            content: [
              {
                type: "text",
                text: `Recorded continuity for Beat ${transaction.beatIndex + 1} in ${transaction.config.continuity.timeline}.`,
              },
            ],
            details: { source: entry.source, beat: transaction.beatIndex + 1 },
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_replace_active_beat",
      label: "Replace active beat",
      description:
        "Write or repair prose only in the legal active story-spec beat while it is drafting, validating, or blocked. If the target manuscript does not exist, the tool initializes it from the configured project template when present, then creates missing in-project parent directories. Repair writes clear stale validation and acceptance evidence. The tool creates and verifies its canonical Obsidian callout; it cannot edit another beat or a sealed spec.",
      parameters: Type.Object({
        location: Type.String({
          description:
            "Location displayed in the beat callout. It must be non-empty and contain no newline.",
        }),
        time: Type.String({
          description: "Scene time displayed in the beat callout, using 24-hour HH:MM format.",
        }),
        prose: Type.String({
          description: "The active beat's prose only; do not include the story-spec callout.",
        }),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const transaction = await loadActiveTransaction(ctx.cwd);
          const state = transaction.ledger.states[transaction.beatIndex];
          if (state !== "drafting" && state !== "validating" && state !== "blocked")
            throw new Error(
              `Beat ${transaction.beatIndex + 1} must be drafting, validating, or blocked before prose can be written.`,
            );
          if (state === "validating" || state === "blocked")
            await invalidateBeatVerification(transaction.ledger.path, transaction.beatIndex);
          await replaceActiveBeat(
            ctx.cwd,
            transaction.spec.target,
            transaction.beatIndex,
            params.prose,
            {
              location: params.location,
              time: params.time,
            },
            transaction.config.manuscript.template,
            beatCalloutGrammar(transaction.config),
          );
          return {
            content: [
              {
                type: "text",
                text: `Persisted and verified Beat ${transaction.beatIndex + 1}.${state === "drafting" ? "" : " Cleared stale validation and acceptance evidence."} Validate next with writer_manage_active_beat.`,
              },
            ],
            details: { beat: transaction.beatIndex + 1 },
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
}

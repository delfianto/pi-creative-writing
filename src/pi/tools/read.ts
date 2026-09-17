import path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { assembleContext } from "../../prompt/context.js";
import { loadConfig } from "../../project/config.js";
import { loadSessionState } from "../../project/session.js";
import { loadTimelineIndex } from "../../timeline/repository.js";
import { selectTimelineContext } from "../../timeline/retrieval.js";
import { loadSpec } from "../../workflow/spec.js";
import { loadPolishTransaction } from "../../workflow/polish.js";
import { loadLineEditTransaction } from "../../workflow/line-edit.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { toolError } from "./result.js";

export function registerWriterReadTools(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: "writer_get_scene_for_edit",
      label: "Read scene for line edit",
      description:
        "Read the complete target scene for an explicitly opened scene line-edit transaction, including canonical beat boundaries and the user's editorial instruction.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, _update, ctx) {
        try {
          const transaction = await loadLineEditTransaction(ctx.cwd);
          const result = {
            target: path.relative(ctx.cwd, transaction.spec.target),
            instruction: transaction.lineEdit.instruction,
            manuscript: transaction.source,
          };
          return { content: [{ type: "text", text: renderJson(result) }], details: result };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_get_status",
      label: "Writer status",
      description:
        "Read the active fiction workspace, story spec, and legal active beat without changing files.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, _update, ctx) {
        try {
          const result = await loadWriterStatus(ctx.cwd);
          return { content: [{ type: "text", text: renderJson(result) }], details: result };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_get_context",
      label: "Writer context",
      description:
        "Read the active beat's or open polish beat's bounded, source-cited context without changing files. Use writer_get_scene_for_edit for a whole-scene line-edit transaction.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, _update, ctx) {
        try {
          const state = await loadSessionState(ctx.cwd);
          const transaction = state.polish
            ? await loadPolishTransaction(ctx.cwd)
            : await loadActiveTransaction(ctx.cwd);
          const result = await assembleContext({
            root: ctx.cwd,
            config: transaction.config,
            spec: transaction.spec,
            beatIndex:
              "beatIndex" in transaction ? transaction.beatIndex : transaction.polish.beat - 1,
          });
          return { content: [{ type: "text", text: renderJson(result) }], details: result };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_get_timeline",
      label: "Writer timeline",
      description:
        "Retrieve bounded plot continuity. Use a character, place, object, or plot-thread query for long-range continuity checks; omitted queries return recent chapters.",
      parameters: Type.Object({
        query: Type.Optional(
          Type.String({ description: "Optional comma-separated entities or plot threads." }),
        ),
        recent: Type.Optional(
          Type.Number({ description: "Number of recent chapter capsules to include." }),
        ),
        whole_project: Type.Optional(
          Type.Boolean({
            description:
              "Search across the whole indexed project instead of stopping before the active manuscript.",
          }),
        ),
      }),
      async execute(_id, params, _signal, _update, ctx) {
        try {
          const config = await loadConfig(ctx.cwd);
          const state = await loadSessionState(ctx.cwd);
          const source = state.activeSpec
            ? path.relative(
                ctx.cwd,
                (
                  await loadSpec(
                    path.resolve(ctx.cwd, state.activeSpec),
                    ctx.cwd,
                    config.spec.requireSealed,
                  )
                ).target,
              )
            : undefined;
          const index = await loadTimelineIndex(ctx.cwd, config);
          const text = selectTimelineContext(index, {
            source: params.whole_project ? undefined : source,
            terms: params.query?.split(",").map((item) => item.trim()),
            recent:
              params.recent === undefined
                ? config.context.recentScenes
                : Math.max(0, Math.min(20, Math.floor(params.recent))),
            maxChars: config.continuity.maxContextChars,
          });
          return {
            content: [
              {
                type: "text",
                text: text || "No matching continuity is indexed. Run /writer timeline init first.",
              },
            ],
            details: { entries: index.entries.length, source: config.continuity.timeline },
          };
        } catch (error) {
          return toolError(error);
        }
      },
    }),
  );
}

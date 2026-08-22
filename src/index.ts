import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { loadConfig, presetAssets, type WriterMode } from "./config.js";
import {
  allAcceptanceCriteriaMet,
  hasPassingValidation,
  loadLedgerAcceptanceCriteria,
  loadBeatTargetWords,
  loadLedger,
  loadSpec,
  loadSpecAcceptanceCriteria,
  ledgerPathFor,
  recordCriterionEvidence,
  recordBeatValidation,
  transitionLedgerBeat,
} from "./spec.js";
import { loadSessionState, saveSessionState } from "./session-state.js";
import { validateBeat } from "./validation.js";
import { assembleContext } from "./context.js";
import { loadWorkspace } from "./workspace.js";
import { replaceActiveBeat } from "./draft.js";
import { compileWriterPrompt } from "./prompt.js";
import { resolveOperation } from "./operation.js";
import { commandPath } from "./command-path.js";
import { listStorySpecs } from "./spec-picker.js";
import { writerStatusLabel } from "./writer-status.js";
import { inspectProject } from "./project-status.js";
import { writerHelp } from "./help.js";
import {
  auditTimeline,
  discoverChapters,
  hasCurrentContinuity,
  loadTimelineIndex,
  selectTimelineContext,
} from "./timeline.js";
import {
  createPiTimelineAnalyzer,
  loadTimelineInitManifest,
  markTimelineInitializationCancelled,
  prepareTimelineInitialization,
  prepareTimelineResume,
  runTimelineInitialization,
  timelinePreflight,
  type TimelineInitManifest,
} from "./timeline-init.js";
import { recordBeatContinuity } from "./continuity.js";

async function status(root: string) {
  const config = await loadConfig(root);
  await loadWorkspace(root, config);
  const session = await loadSessionState(root);
  const mode = session.mode ?? config.mode;
  if (!session.activeSpec)
    return {
      mode,
      activeSpec: null,
      activeBeat: null,
      message: "No active spec. Use /writer spec <path>.",
    };
  const specPath = path.resolve(root, session.activeSpec);
  const spec = await loadSpec(specPath, root, config.spec.requireSealed);
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  return {
    mode,
    activeSpec: path.relative(root, spec.path),
    target: path.relative(root, spec.target),
    activeBeat: ledger.activeBeat === null ? null : ledger.activeBeat + 1,
    beatState: ledger.activeBeat === null ? "complete" : ledger.states[ledger.activeBeat],
  };
}

function render(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

async function refreshWriterStatus(ctx: Pick<ExtensionContext, "cwd" | "ui">): Promise<void> {
  ctx.ui.setStatus("writer", undefined);
  try {
    const [config, state] = await Promise.all([loadConfig(ctx.cwd), loadSessionState(ctx.cwd)]);
    ctx.ui.setWidget("writer-status", [writerStatusLabel(state, config.mode)], {
      placement: "aboveEditor",
    });
  } catch {
    ctx.ui.setWidget("writer-status", ["Writer · configuration error"], {
      placement: "aboveEditor",
    });
  }
}

async function activeTransaction(root: string) {
  const config = await loadConfig(root);
  await loadWorkspace(root, config);
  const state = await loadSessionState(root);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec <path> first.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat === null) throw new Error("All beats are already passed.");
  return { config, spec, ledger, beatIndex: ledger.activeBeat };
}

export default function writerExtension(pi: ExtensionAPI) {
  const timelineJobs = new Map<string, AbortController>();
  let extensionActive = true;

  const timelineProgress = (manifest: TimelineInitManifest): string => {
    const complete = manifest.chapters.filter((chapter) => chapter.status === "complete").length;
    const failed = manifest.chapters.filter((chapter) => chapter.status === "failed").length;
    const processing = manifest.chapters.find((chapter) => chapter.status === "processing")?.path;
    return [
      `Timeline initialization: ${manifest.status}`,
      `${complete}/${manifest.chapters.length} chapters complete`,
      failed ? `${failed} failed` : "",
      processing ? `Processing: ${processing}` : "",
      !processing
        ? `Next: ${manifest.chapters.find((chapter) => chapter.status === "pending")?.path ?? "none"}`
        : "",
      `Model: ${manifest.model}`,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const startTimelineJob = async (
    ctx: ExtensionContext,
    manifest: TimelineInitManifest,
  ): Promise<void> => {
    if (!ctx.model) throw new Error("Select a model before initializing the timeline.");
    if (timelineJobs.has(ctx.cwd)) throw new Error("Timeline initialization is already running.");
    const config = await loadConfig(ctx.cwd);
    const analyzer = await createPiTimelineAnalyzer({
      root: ctx.cwd,
      model: ctx.model,
      modelRegistry: ctx.modelRegistry,
    });
    const controller = new AbortController();
    timelineJobs.set(ctx.cwd, controller);
    ctx.ui.setStatus("writer-timeline", "Timeline · starting");
    void runTimelineInitialization({
      root: ctx.cwd,
      config,
      manifest,
      analyzer,
      signal: controller.signal,
      onProgress(current) {
        if (!extensionActive) return;
        const complete = current.chapters.filter((chapter) => chapter.status === "complete").length;
        ctx.ui.setStatus("writer-timeline", `Timeline · ${complete}/${current.chapters.length}`);
      },
    })
      .then(async (result) => {
        const audit =
          result.status === "complete" ? await auditTimeline(ctx.cwd, config) : undefined;
        if (extensionActive)
          ctx.ui.notify(
            `${timelineProgress(result)}${
              audit
                ? `\nAudit: ${audit.ok ? "pass" : "fail"} · ${audit.warnings.length} warning(s)`
                : ""
            }`,
            result.status === "complete" && audit?.ok ? "info" : "warning",
          );
      })
      .catch((error) => {
        if (extensionActive) ctx.ui.notify((error as Error).message, "error");
      })
      .finally(() => {
        timelineJobs.delete(ctx.cwd);
        if (extensionActive) ctx.ui.setStatus("writer-timeline", undefined);
      });
  };

  pi.registerCommand("writer", {
    description:
      "Writing harness commands: help | init | status | config | mode <name> | spec [path] | context | prompt | timeline | beat <open|validate|accept|commit>",
    handler: async (args, ctx) => {
      const [command, ...rest] = args.trim().split(/\s+/);
      try {
        if (command === "init") {
          const config = await loadConfig(ctx.cwd);
          await Promise.all(
            Object.values(config.paths).map((relative) =>
              mkdir(path.resolve(ctx.cwd, relative), { recursive: true }),
            ),
          );
          ctx.ui.notify("Writing-project directories are ready.", "info");
          return;
        }
        if (!command || command === "help") {
          ctx.ui.notify(writerHelp, "info");
          return;
        }
        if (command === "status") {
          ctx.ui.notify(render(await status(ctx.cwd)), "info");
          return;
        }
        if (command === "config") {
          if (rest.length) throw new Error("Usage: /writer config");
          ctx.ui.notify(render(await inspectProject(ctx.cwd)), "info");
          return;
        }
        if (command === "timeline") {
          const action = rest[0] ?? "status";
          if (action === "status") {
            const manifest = await loadTimelineInitManifest(ctx.cwd);
            const config = await loadConfig(ctx.cwd);
            const index = await loadTimelineIndex(ctx.cwd, config);
            ctx.ui.notify(
              manifest
                ? `${timelineProgress(manifest)}\nIndexed entries: ${index.entries.length}\nFile: ${config.continuity.timeline}`
                : `Timeline is not initialized.\nIndexed entries: ${index.entries.length}\nRun /writer timeline init.`,
              "info",
            );
            return;
          }
          if (action === "audit") {
            if (rest.length > 1) throw new Error("Usage: /writer timeline audit");
            const config = await loadConfig(ctx.cwd);
            ctx.ui.notify(render(await auditTimeline(ctx.cwd, config)), "info");
            return;
          }
          if (action === "init") {
            const subcommand = rest[1];
            if (subcommand === "status") {
              const manifest = await loadTimelineInitManifest(ctx.cwd);
              ctx.ui.notify(
                manifest ? timelineProgress(manifest) : "Timeline initialization has not started.",
                "info",
              );
              return;
            }
            if (subcommand === "cancel") {
              timelineJobs.get(ctx.cwd)?.abort();
              await markTimelineInitializationCancelled(ctx.cwd);
              ctx.ui.notify("Timeline initialization cancellation requested.", "warning");
              return;
            }
            if (subcommand === "resume") {
              if (timelineJobs.has(ctx.cwd))
                throw new Error("Timeline initialization is already running.");
              if (!ctx.model)
                throw new Error("Select a model before resuming timeline initialization.");
              const config = await loadConfig(ctx.cwd);
              const manifest = await prepareTimelineResume({
                root: ctx.cwd,
                config,
                model: `${ctx.model.provider}/${ctx.model.id}`,
              });
              await startTimelineJob(ctx, manifest);
              ctx.ui.notify("Timeline initialization resumed in isolated worker sessions.", "info");
              return;
            }
            const rebuild = subcommand === "rebuild";
            if (subcommand && !rebuild)
              throw new Error("Usage: /writer timeline init [status|resume|cancel|rebuild]");
            if (!ctx.model) throw new Error("Select a model before initializing the timeline.");
            if (timelineJobs.has(ctx.cwd))
              throw new Error("Timeline initialization is already running.");
            const config = await loadConfig(ctx.cwd);
            await loadWorkspace(ctx.cwd, config);
            const chapters = await discoverChapters(ctx.cwd, config);
            if (!chapters.length)
              throw new Error(`No Markdown chapters found beneath ${config.paths.scenes}.`);
            const preflight = timelinePreflight(chapters);
            const confirmed = await ctx.ui.confirm(
              rebuild ? "Rebuild plot timeline?" : "Initialize plot timeline?",
              [
                `${preflight.chapters} chapters · ${preflight.words.toLocaleString()} words`,
                `Approximately ${preflight.estimatedInputTokens.toLocaleString()} input tokens across ${preflight.estimatedPasses} isolated passes`,
                `Model: ${ctx.model.provider}/${ctx.model.id}`,
                `Output: ${config.continuity.timeline}`,
                `Order:\n${preflight.order
                  .slice(0, 20)
                  .map((item, index) => `${index + 1}. ${item}`)
                  .join(
                    "\n",
                  )}${preflight.order.length > 20 ? `\n… and ${preflight.order.length - 20} more` : ""}`,
                rebuild ? "Existing timeline data will be backed up before replacement." : "",
              ]
                .filter(Boolean)
                .join("\n"),
            );
            if (!confirmed) return;
            const { manifest } = await prepareTimelineInitialization({
              root: ctx.cwd,
              config,
              model: `${ctx.model.provider}/${ctx.model.id}`,
              rebuild,
            });
            await startTimelineJob(ctx, manifest);
            ctx.ui.notify(
              "Timeline initialization started. Use /writer timeline init status or cancel; failures can be resumed.",
              "info",
            );
            return;
          }
          throw new Error(
            "Usage: /writer timeline [status|audit|init [status|resume|cancel|rebuild]]",
          );
        }
        if (command === "mode") {
          const mode = rest[0] as WriterMode;
          if (
            !new Set<WriterMode>([
              "brainstorm",
              "spec",
              "draft",
              "rewrite",
              "critique",
              "lore",
            ]).has(mode)
          )
            throw new Error("Usage: /writer mode <brainstorm|spec|draft|rewrite|critique|lore>");
          const state = await loadSessionState(ctx.cwd);
          await saveSessionState(ctx.cwd, { ...state, mode });
          await refreshWriterStatus(ctx);
          ctx.ui.notify(`Writer mode: ${mode}`, "info");
          return;
        }
        if (command === "preset") {
          const config = await loadConfig(ctx.cwd);
          const action = rest[0] ?? "status";
          if (action === "list") {
            ctx.ui.notify(
              Object.keys(config.presets).join("\n") || "No presets configured.",
              "info",
            );
            return;
          }
          const state = await loadSessionState(ctx.cwd);
          if (action === "status") {
            ctx.ui.notify(state.activePreset ?? "No active preset.", "info");
            return;
          }
          if (action === "clear") {
            await saveSessionState(ctx.cwd, { ...state, activePreset: undefined });
            await refreshWriterStatus(ctx);
            ctx.ui.notify("Writer preset cleared.", "info");
            return;
          }
          if (action === "use") {
            let name = rest.slice(1).join(" ");
            if (!name) {
              const names = Object.keys(config.presets);
              if (!names.length) throw new Error("No presets configured.");
              const selected = await ctx.ui.select("Select writer preset:", names);
              if (!selected) return;
              name = selected;
            }
            if (!config.presets[name]) throw new Error(`Unknown writer preset: ${name}`);
            const preset = config.presets[name];
            if (preset.model) {
              const separator = preset.model.indexOf("/");
              if (separator < 1 || separator === preset.model.length - 1)
                throw new Error(`Preset ${name} model must use provider/model format.`);
              const provider = preset.model.slice(0, separator);
              const modelId = preset.model.slice(separator + 1);
              const model = ctx.modelRegistry.find(provider, modelId);
              if (!model) throw new Error(`Preset ${name} model is unavailable: ${preset.model}`);
              if (!(await pi.setModel(model)))
                throw new Error(
                  `Pi could not activate ${preset.model}; check provider authentication.`,
                );
            }
            await saveSessionState(ctx.cwd, { ...state, activePreset: name });
            await refreshWriterStatus(ctx);
            ctx.ui.notify(
              `Writer preset: ${name}${preset.model ? ` (${preset.model})` : ""}`,
              "info",
            );
            return;
          }
          throw new Error("Usage: /writer preset list|use <name>|clear|status");
        }
        if (command === "spec") {
          const argument = rest.join(" ");
          if (argument.trim() === "clear") {
            const state = await loadSessionState(ctx.cwd);
            await saveSessionState(ctx.cwd, { ...state, activeSpec: undefined });
            await refreshWriterStatus(ctx);
            ctx.ui.notify("Active writer spec cleared.", "info");
            return;
          }
          let value = commandPath(argument);
          const config = await loadConfig(ctx.cwd);
          if (!value) {
            await loadWorkspace(ctx.cwd, config);
            const options = await listStorySpecs(ctx.cwd, config.paths.specs);
            if (!options.length)
              throw new Error(
                `No story specs found in ${config.paths.specs}. Expected names like 1.01-v1-Spec.md.`,
              );
            const selected = await ctx.ui.select("Select story spec:", options);
            if (!selected) return;
            value = selected;
          }
          const spec = await loadSpec(
            path.resolve(ctx.cwd, value),
            ctx.cwd,
            config.spec.requireSealed,
          );
          await loadLedger(ledgerPathFor(spec.path));
          const state = await loadSessionState(ctx.cwd);
          await saveSessionState(ctx.cwd, {
            ...state,
            activeSpec: path.relative(ctx.cwd, spec.path),
          });
          await refreshWriterStatus(ctx);
          ctx.ui.notify(`Active spec: ${path.relative(ctx.cwd, spec.path)}`, "info");
          return;
        }
        if (command === "context") {
          const transaction = await activeTransaction(ctx.cwd);
          ctx.ui.notify(
            render(
              await assembleContext({
                root: ctx.cwd,
                config: transaction.config,
                spec: transaction.spec,
                beatIndex: transaction.beatIndex,
              }),
            ),
            "info",
          );
          return;
        }
        if (command === "prompt") {
          const transaction = await activeTransaction(ctx.cwd);
          const state = await loadSessionState(ctx.cwd);
          const result = await compileWriterPrompt({
            root: ctx.cwd,
            config: transaction.config,
            mode: state.mode ?? transaction.config.mode,
            spec: transaction.spec,
            beatIndex: transaction.beatIndex,
            basePromptChars: 0,
            operation: resolveOperation(
              state.mode ?? transaction.config.mode,
              transaction.ledger.states[transaction.beatIndex],
            ),
            assetPaths: presetAssets(
              transaction.config,
              state.activePreset,
              resolveOperation(
                state.mode ?? transaction.config.mode,
                transaction.ledger.states[transaction.beatIndex],
              ),
            ),
          });
          ctx.ui.notify(
            render({
              chars: result.chars,
              operation: result.operation,
              estimatedTokens: result.estimatedTokens,
              truncated: result.truncated,
              manifest: result.manifest,
              text: result.text,
            }),
            "info",
          );
          return;
        }
        if (command === "beat" && rest[0] === "open") {
          const transaction = await activeTransaction(ctx.cwd);
          await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "drafting");
          ctx.ui.notify(
            `Beat ${transaction.beatIndex + 1} is now drafting. Draft only beneath its canonical story-spec callout.`,
            "info",
          );
          return;
        }
        if (command === "beat" && rest[0] === "validate") {
          const transaction = await activeTransaction(ctx.cwd);
          const words = await loadBeatTargetWords(transaction.spec.path, transaction.beatIndex);
          if (transaction.ledger.states[transaction.beatIndex] === "drafting")
            await transitionLedgerBeat(
              transaction.ledger.path,
              transaction.beatIndex,
              "validating",
            );
          else if (transaction.ledger.states[transaction.beatIndex] !== "validating")
            throw new Error(
              `Beat ${transaction.beatIndex + 1} must be drafting before validation.`,
            );
          const result = await validateBeat({
            root: ctx.cwd,
            validator: transaction.config.spec.validator,
            target: transaction.spec.target,
            beatIndex: transaction.beatIndex,
            targetWords: words,
          });
          await recordBeatValidation(transaction.ledger.path, transaction.beatIndex, result);
          ctx.ui.notify(render(result), result.ok ? "info" : "error");
          return;
        }
        if (command === "beat" && rest[0] === "commit") {
          const transaction = await activeTransaction(ctx.cwd);
          if (!(await hasPassingValidation(transaction.ledger.path, transaction.beatIndex)))
            throw new Error(
              `Beat ${transaction.beatIndex + 1} has no recorded passing mechanical validation.`,
            );
          if (!(await allAcceptanceCriteriaMet(transaction.ledger.path, transaction.beatIndex)))
            throw new Error(
              `Every acceptance criterion for Beat ${transaction.beatIndex + 1} needs evidence before commit.`,
            );
          if (
            transaction.config.continuity.requireOnCommit &&
            !(await hasCurrentContinuity(
              ctx.cwd,
              transaction.config,
              transaction.spec.target,
              transaction.beatIndex + 1,
            ))
          )
            throw new Error(
              `Beat ${transaction.beatIndex + 1} needs a current continuity capsule before commit. Use writer_record_continuity.`,
            );
          await transitionLedgerBeat(transaction.ledger.path, transaction.beatIndex, "passed");
          ctx.ui.notify(`Beat ${transaction.beatIndex + 1} passed and was committed.`, "info");
          return;
        }
        if (command === "beat" && rest[0] === "accept") {
          const number = Number(rest[1]);
          if (!Number.isSafeInteger(number) || number < 1)
            throw new Error("Usage: /writer beat accept <criterion-number> <evidence>");
          const evidence = rest.slice(2).join(" ");
          const transaction = await activeTransaction(ctx.cwd);
          const [sealed, ledger] = await Promise.all([
            loadSpecAcceptanceCriteria(transaction.spec.path, transaction.beatIndex),
            loadLedgerAcceptanceCriteria(transaction.ledger.path, transaction.beatIndex),
          ]);
          if (
            sealed.length !== ledger.length ||
            sealed.some((criterion, index) => criterion !== ledger[index])
          )
            throw new Error(
              `Beat ${transaction.beatIndex + 1} acceptance criteria do not match its sealed spec.`,
            );
          await recordCriterionEvidence(
            transaction.ledger.path,
            transaction.beatIndex,
            number - 1,
            evidence,
          );
          ctx.ui.notify(
            `Recorded evidence for Beat ${transaction.beatIndex + 1}, criterion ${number}.`,
            "info",
          );
          return;
        }
        if (command === "resume") {
          const current = await status(ctx.cwd);
          const action =
            current.beatState === "pending"
              ? "Run /writer beat open."
              : current.beatState === "drafting"
                ? "Draft only the active beat, then run /writer beat validate."
                : current.beatState === "validating"
                  ? "Repair the active beat if needed, validate again, record each acceptance criterion, then commit."
                  : "Select a spec or inspect /writer status.";
          ctx.ui.notify(`${render(current)}\n\nSafe next action: ${action}`, "info");
          return;
        }
        throw new Error(
          "Usage: /writer help | /writer init | /writer status | /writer config | /writer mode <name> | /writer spec [path] | /writer context | /writer prompt | /writer timeline | /writer beat <open|validate|accept|commit> | /writer resume",
        );
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  });

  pi.on("before_agent_start", async (event, ctx) => {
    try {
      const config = await loadConfig(ctx.cwd);
      await loadWorkspace(ctx.cwd, config);
      const state = await loadSessionState(ctx.cwd);
      if (!state.activeSpec) return;
      const spec = await loadSpec(
        path.resolve(ctx.cwd, state.activeSpec),
        ctx.cwd,
        config.spec.requireSealed,
      );
      const ledger = await loadLedger(ledgerPathFor(spec.path));
      if (ledger.activeBeat === null) return;
      const compiled = await compileWriterPrompt({
        root: ctx.cwd,
        config,
        mode: state.mode ?? config.mode,
        spec,
        beatIndex: ledger.activeBeat,
        basePromptChars: event.systemPrompt.length,
        operation: resolveOperation(state.mode ?? config.mode, ledger.states[ledger.activeBeat]),
        assetPaths: presetAssets(
          config,
          state.activePreset,
          resolveOperation(state.mode ?? config.mode, ledger.states[ledger.activeBeat]),
        ),
        loadedContextPaths: event.systemPromptOptions.contextFiles?.map((file) => file.path),
      });
      if (!compiled.text) return;
      return { systemPrompt: `${event.systemPrompt}\n\n${compiled.text}` };
    } catch {
      // Do not prevent a normal Pi turn when a writing workspace is not active.
      return;
    }
  });

  pi.on("session_start", async (_event, ctx) => {
    await refreshWriterStatus(ctx);
  });

  pi.registerTool(
    defineTool({
      name: "writer_get_status",
      label: "Writer status",
      description:
        "Read the active fiction workspace, story spec, and legal active beat without changing files.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, _update, ctx) {
        try {
          const result = await status(ctx.cwd);
          return { content: [{ type: "text", text: render(result) }], details: result };
        } catch (error) {
          return {
            content: [{ type: "text", text: (error as Error).message }],
            details: {},
            isError: true,
          };
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_get_context",
      label: "Writer context",
      description:
        "Read the active beat's bounded, source-cited drafting context without changing files.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, _update, ctx) {
        try {
          const transaction = await activeTransaction(ctx.cwd);
          const result = await assembleContext({
            root: ctx.cwd,
            config: transaction.config,
            spec: transaction.spec,
            beatIndex: transaction.beatIndex,
          });
          return { content: [{ type: "text", text: render(result) }], details: result };
        } catch (error) {
          return {
            content: [{ type: "text", text: (error as Error).message }],
            details: {},
            isError: true,
          };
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
          return {
            content: [{ type: "text", text: (error as Error).message }],
            details: {},
            isError: true,
          };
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
          const transaction = await activeTransaction(ctx.cwd);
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
          return {
            content: [{ type: "text", text: (error as Error).message }],
            details: {},
            isError: true,
          };
        }
      },
    }),
  );

  pi.registerTool(
    defineTool({
      name: "writer_replace_active_beat",
      label: "Replace active beat",
      description:
        "Write prose only to the legal active story-spec beat. The tool creates and verifies its canonical Obsidian callout; it cannot edit another beat or a sealed spec.",
      parameters: Type.Object({
        location: Type.String({
          description:
            "Location displayed in the beat callout. It must be non-empty and contain no comma or newline.",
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
          const transaction = await activeTransaction(ctx.cwd);
          if (transaction.ledger.states[transaction.beatIndex] !== "drafting")
            throw new Error(
              `Beat ${transaction.beatIndex + 1} must be opened for drafting before prose can be written.`,
            );
          await replaceActiveBeat(transaction.spec.target, transaction.beatIndex, params.prose, {
            location: params.location,
            time: params.time,
          });
          return {
            content: [
              {
                type: "text",
                text: `Persisted and verified Beat ${transaction.beatIndex + 1}. Run /writer beat validate next.`,
              },
            ],
            details: { beat: transaction.beatIndex + 1 },
          };
        } catch (error) {
          return {
            content: [{ type: "text", text: (error as Error).message }],
            details: {},
            isError: true,
          };
        }
      },
    }),
  );

  pi.on("session_shutdown", async () => {
    extensionActive = false;
    for (const controller of timelineJobs.values()) controller.abort();
    timelineJobs.clear();
  });
}

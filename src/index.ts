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
  pi.registerCommand("writer", {
    description:
      "Writing harness commands: help | init | status | config | mode <name> | spec [path] | context | prompt | beat <open|validate|accept|commit>",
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
          "Usage: /writer help | /writer init | /writer status | /writer config | /writer mode <name> | /writer spec [path] | /writer context | /writer prompt | /writer beat <open|validate|accept|commit> | /writer resume",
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
}

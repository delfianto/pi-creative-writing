import path from "node:path";
import { loadConfig, type WriterMode } from "../../project/config.js";
import { loadSessionState, saveSessionState } from "../../project/session.js";
import { listStorySpecs } from "../../project/spec-discovery.js";
import { loadWorkspace } from "../../project/workspace.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { refreshWriterStatus } from "../ui.js";
import { commandPath } from "./path.js";
import { assertNoArguments, type WriterCommand, type WriterCommandEnvironment } from "./types.js";

const writerModes = new Set<WriterMode>([
  "brainstorm",
  "spec",
  "draft",
  "rewrite",
  "critique",
  "lore",
]);
const presetUsage = "/writer preset list|use [name]|status|clear";

async function showPresetStatus(
  args: string[],
  { ctx }: WriterCommandEnvironment,
  usage: string,
): Promise<void> {
  assertNoArguments(args, usage);
  const state = await loadSessionState(ctx.cwd);
  ctx.ui.notify(state.activePreset ?? "No active preset.", "info");
}

export const selectionCommands = [
  {
    path: ["mode"],
    usage: "/writer mode <name>",
    summary: "set brainstorm, spec, draft, rewrite, critique, or lore mode",
    async execute(args, { ctx }) {
      const mode = args[0] as WriterMode;
      if (args.length !== 1 || !writerModes.has(mode))
        throw new Error("Usage: /writer mode <brainstorm|spec|draft|rewrite|critique|lore>");
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...state, mode });
      await refreshWriterStatus(ctx);
      ctx.ui.notify(`Writer mode: ${mode}`, "info");
    },
  },
  {
    path: ["spec"],
    usage: "/writer spec [path]|clear",
    summary: "select, set, or clear the active story spec",
    async execute(args, { ctx }) {
      const argument = args.join(" ");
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
      const spec = await loadSpec(path.resolve(ctx.cwd, value), ctx.cwd, config.spec.requireSealed);
      await loadLedger(ledgerPathFor(spec.path));
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...state, activeSpec: path.relative(ctx.cwd, spec.path) });
      await refreshWriterStatus(ctx);
      ctx.ui.notify(`Active spec: ${path.relative(ctx.cwd, spec.path)}`, "info");
    },
  },
  {
    path: ["preset"],
    usage: presetUsage,
    summary: "manage writing loadouts",
    execute: (args, environment) => showPresetStatus(args, environment, presetUsage),
  },
  {
    path: ["preset", "status"],
    usage: "/writer preset status",
    execute: (args, environment) => showPresetStatus(args, environment, "/writer preset status"),
  },
  {
    path: ["preset", "list"],
    usage: "/writer preset list",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer preset list");
      const config = await loadConfig(ctx.cwd);
      ctx.ui.notify(Object.keys(config.presets).join("\n") || "No presets configured.", "info");
    },
  },
  {
    path: ["preset", "clear"],
    usage: "/writer preset clear",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer preset clear");
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...state, activePreset: undefined });
      await refreshWriterStatus(ctx);
      ctx.ui.notify("Writer preset cleared.", "info");
    },
  },
  {
    path: ["preset", "use"],
    usage: "/writer preset use [name]",
    async execute(args, { ctx, pi }) {
      const config = await loadConfig(ctx.cwd);
      let name = args.join(" ");
      if (!name) {
        const names = Object.keys(config.presets);
        if (!names.length) throw new Error("No presets configured.");
        const selected = await ctx.ui.select("Select writer preset:", names);
        if (!selected) return;
        name = selected;
      }
      const preset = config.presets[name];
      if (!preset) throw new Error(`Unknown writer preset: ${name}`);
      if (preset.model) {
        const separator = preset.model.indexOf("/");
        if (separator < 1 || separator === preset.model.length - 1)
          throw new Error(`Preset ${name} model must use provider/model format.`);
        const model = ctx.modelRegistry.find(
          preset.model.slice(0, separator),
          preset.model.slice(separator + 1),
        );
        if (!model) throw new Error(`Preset ${name} model is unavailable: ${preset.model}`);
        if (!(await pi.setModel(model)))
          throw new Error(`Pi could not activate ${preset.model}; check provider authentication.`);
      }
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...state, activePreset: name });
      await refreshWriterStatus(ctx);
      ctx.ui.notify(`Writer preset: ${name}${preset.model ? ` (${preset.model})` : ""}`, "info");
    },
  },
] satisfies readonly WriterCommand[];

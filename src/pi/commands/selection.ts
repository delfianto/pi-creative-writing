import path from "node:path";
import { storySpecLabel } from "../../project/artifacts.js";
import { loadConfig, type WriterMode } from "../../project/config.js";
import { loadSessionState, saveSessionState } from "../../project/session.js";
import { listStorySpecs } from "../../project/spec-discovery.js";
import { loadWorkspace } from "../../project/workspace.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../../workflow/spec.js";
import { applyPresetModel } from "../preset.js";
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
const presetUsage = "/writer preset [name]|list|clear";

async function activatePreset(
  args: string[],
  { ctx, pi }: WriterCommandEnvironment,
): Promise<void> {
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
  await applyPresetModel(pi, ctx, name, preset, config.thinkingLevel);
  const state = await loadSessionState(ctx.cwd);
  await saveSessionState(ctx.cwd, { ...state, activePreset: name });
  await refreshWriterStatus(ctx);
  const thinking = preset.thinkingLevel ?? config.thinkingLevel;
  ctx.ui.notify(
    `Writer preset: ${name}${preset.model ? ` (${preset.model})` : ""} · thinking ${thinking}`,
    "info",
  );
}

export const selectionCommands = [
  {
    path: ["mode"],
    usage: "/writer mode [name]",
    summary: "select brainstorm, spec, draft, rewrite, critique, or lore mode",
    async execute(args, { ctx }) {
      if (args.length > 1)
        throw new Error("Usage: /writer mode <brainstorm|spec|draft|rewrite|critique|lore>");
      let mode: string | undefined = args[0];
      if (!mode) {
        const selected = await ctx.ui.select("Select writer mode:", [...writerModes]);
        if (!selected) return;
        mode = selected;
      }
      if (!writerModes.has(mode as WriterMode))
        throw new Error("Usage: /writer mode <brainstorm|spec|draft|rewrite|critique|lore>");
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, { ...state, mode: mode as WriterMode });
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
      const currentState = await loadSessionState(ctx.cwd);
      if (currentState.correction || currentState.polish || currentState.lineEdit)
        throw new Error(
          "Finish the open correction, polish, or scene line edit before changing the selected spec.",
        );
      if (argument.trim() === "clear") {
        const state = await loadSessionState(ctx.cwd);
        await saveSessionState(ctx.cwd, {
          ...state,
          activeSpec: undefined,
          executionScope: undefined,
          polish: undefined,
          lineEdit: undefined,
        });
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
            `No story specs found in ${config.paths.specs}. Expected names like 1.04.1/1.04.1-10-Spec.md.`,
          );
        const labels = options.map(storySpecLabel);
        if (new Set(labels).size !== labels.length)
          throw new Error("Story spec chapter/revision identities must be unique.");
        const selected = await ctx.ui.select("Select story spec:", labels);
        if (!selected) return;
        value = options[labels.indexOf(selected)];
      }
      const spec = await loadSpec(path.resolve(ctx.cwd, value), ctx.cwd, config.spec.requireSealed);
      await loadLedger(ledgerPathFor(spec.path));
      const state = await loadSessionState(ctx.cwd);
      await saveSessionState(ctx.cwd, {
        ...state,
        activeSpec: path.relative(ctx.cwd, spec.path),
        executionScope: undefined,
        polish: undefined,
        lineEdit: undefined,
      });
      await refreshWriterStatus(ctx);
      ctx.ui.notify(`Active spec: ${storySpecLabel(spec.path)}`, "info");
    },
  },
  {
    path: ["preset"],
    usage: presetUsage,
    summary: "interactively select, directly activate, list, or clear writing loadouts",
    execute: activatePreset,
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
] satisfies readonly WriterCommand[];

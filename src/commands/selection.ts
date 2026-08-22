import path from "node:path";
import { type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { commandPath } from "../command-path.js";
import { loadConfig, type WriterMode } from "../config.js";
import { loadSessionState, saveSessionState } from "../session-state.js";
import { listStorySpecs } from "../spec-picker.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../spec.js";
import { loadWorkspace } from "../workspace.js";
import { refreshWriterStatus } from "../writer-ui.js";

const writerModes = new Set<WriterMode>([
  "brainstorm",
  "spec",
  "draft",
  "rewrite",
  "critique",
  "lore",
]);

export async function handleSelectionCommand(
  command: string,
  rest: string[],
  ctx: ExtensionCommandContext,
  pi: ExtensionAPI,
): Promise<boolean> {
  if (command === "mode") {
    const mode = rest[0] as WriterMode;
    if (!writerModes.has(mode))
      throw new Error("Usage: /writer mode <brainstorm|spec|draft|rewrite|critique|lore>");
    const state = await loadSessionState(ctx.cwd);
    await saveSessionState(ctx.cwd, { ...state, mode });
    await refreshWriterStatus(ctx);
    ctx.ui.notify(`Writer mode: ${mode}`, "info");
    return true;
  }
  if (command === "preset") {
    const config = await loadConfig(ctx.cwd);
    const action = rest[0] ?? "status";
    if (action === "list") {
      ctx.ui.notify(Object.keys(config.presets).join("\n") || "No presets configured.", "info");
      return true;
    }
    const state = await loadSessionState(ctx.cwd);
    if (action === "status") {
      ctx.ui.notify(state.activePreset ?? "No active preset.", "info");
      return true;
    }
    if (action === "clear") {
      await saveSessionState(ctx.cwd, { ...state, activePreset: undefined });
      await refreshWriterStatus(ctx);
      ctx.ui.notify("Writer preset cleared.", "info");
      return true;
    }
    if (action === "use") {
      let name = rest.slice(1).join(" ");
      if (!name) {
        const names = Object.keys(config.presets);
        if (!names.length) throw new Error("No presets configured.");
        const selected = await ctx.ui.select("Select writer preset:", names);
        if (!selected) return true;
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
      await saveSessionState(ctx.cwd, { ...state, activePreset: name });
      await refreshWriterStatus(ctx);
      ctx.ui.notify(`Writer preset: ${name}${preset.model ? ` (${preset.model})` : ""}`, "info");
      return true;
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
      return true;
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
      if (!selected) return true;
      value = selected;
    }
    const spec = await loadSpec(path.resolve(ctx.cwd, value), ctx.cwd, config.spec.requireSealed);
    await loadLedger(ledgerPathFor(spec.path));
    const state = await loadSessionState(ctx.cwd);
    await saveSessionState(ctx.cwd, { ...state, activeSpec: path.relative(ctx.cwd, spec.path) });
    await refreshWriterStatus(ctx);
    ctx.ui.notify(`Active spec: ${path.relative(ctx.cwd, spec.path)}`, "info");
    return true;
  }
  return false;
}

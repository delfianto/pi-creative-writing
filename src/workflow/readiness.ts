import { stat } from "node:fs/promises";
import path from "node:path";
import { resolveOperation } from "../prompt/operation.js";
import { loadConfig, resolvePromptAssets } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import { loadLedger, loadSpec, ledgerPathFor } from "./spec.js";

export interface ExecutionReadiness {
  ready: boolean;
  issues: string[];
}

async function fileExists(pathname: string): Promise<boolean> {
  try {
    return (await stat(pathname)).isFile();
  } catch {
    return false;
  }
}

export async function inspectExecutionReadiness(root: string): Promise<ExecutionReadiness> {
  const issues: string[] = [];
  try {
    const config = await loadConfig(root);
    await loadWorkspace(root, config);
    const state = await loadSessionState(root);
    if (!state.activeSpec) return { ready: false, issues: ["No active spec is selected."] };
    const spec = await loadSpec(
      path.resolve(root, state.activeSpec),
      root,
      config.spec.requireSealed,
    );
    const ledger = await loadLedger(ledgerPathFor(spec.path));
    if (
      config.manuscript.template &&
      !(await fileExists(path.resolve(root, config.manuscript.template)))
    )
      issues.push(`Manuscript template does not exist: ${config.manuscript.template}.`);
    if (!config.spec.validator) issues.push("spec.validator is not configured.");
    else if (!(await fileExists(path.resolve(root, config.spec.validator))))
      issues.push(`Validator does not exist: ${config.spec.validator}.`);
    if (state.activePreset && !config.presets[state.activePreset])
      issues.push(`Active preset is not configured: ${state.activePreset}.`);
    const mode = state.mode ?? config.mode;
    if (mode !== "draft" && mode !== "rewrite")
      issues.push("Writer mode must be draft or rewrite for execution.");
    if (ledger.activeBeat !== null) {
      const operation = resolveOperation(mode, ledger.states[ledger.activeBeat]);
      const assets = resolvePromptAssets(config, state.activePreset, operation);
      for (const asset of [assets.system, assets.append, ...assets.instructions].filter(
        (item): item is string => Boolean(item),
      )) {
        if (!(await fileExists(path.resolve(root, asset))))
          issues.push(`Active ${operation} asset does not exist: ${asset}.`);
      }
    }
  } catch (error) {
    issues.push((error as Error).message);
  }
  return { ready: issues.length === 0, issues };
}

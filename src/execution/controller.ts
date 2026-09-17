import path from "node:path";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadExecutionManifest, saveExecutionManifest } from "./manifest.js";
import { executeActiveBeat } from "./service.js";
import { type WriterExecutionManifest, type WriterExecutionScope } from "./types.js";
import { loadActiveTransaction } from "../workflow/transaction.js";
import { refreshWriterStatus } from "../pi/ui.js";

interface ExecutionJob {
  controller: AbortController;
  completion: Promise<void>;
}

export function estimateExecutionCost(options: {
  model: NonNullable<ExtensionContext["model"]>;
  beats: number;
  maxEstimatedInputTokens: number;
  maxOutputTokens: number;
  repairAttempts: number;
}): { calls: number; cost: number } {
  const calls = options.beats * (1 + options.repairAttempts);
  const maxOutputTokens = Math.min(options.maxOutputTokens, options.model.maxTokens);
  const cost =
    (calls * options.maxEstimatedInputTokens * options.model.cost.input) / 1_000_000 +
    (calls * maxOutputTokens * options.model.cost.output) / 1_000_000;
  return { calls, cost };
}

export class WriterExecutionController {
  private readonly jobs = new Map<string, ExecutionJob>();
  private active = true;

  isRunning(root: string): boolean {
    return this.jobs.has(root);
  }

  async status(root: string): Promise<WriterExecutionManifest | undefined> {
    const manifest = await loadExecutionManifest(root);
    if (manifest?.status === "running" && !this.isRunning(root))
      return {
        ...manifest,
        status: "interrupted",
        error: manifest.error ?? "The previous Pi process ended while execution was running.",
      };
    return manifest;
  }

  async start(ctx: ExtensionContext, scope: WriterExecutionScope): Promise<void> {
    if (!ctx.model) throw new Error("Select a model before running writer execution.");
    if (this.isRunning(ctx.cwd)) throw new Error("Writer execution is already running.");
    const transaction = await loadActiveTransaction(ctx.cwd);
    const model = ctx.model;
    const now = new Date().toISOString();
    let manifest: WriterExecutionManifest = {
      version: 1,
      status: "running",
      scope,
      spec: path.relative(ctx.cwd, transaction.spec.path),
      model: `${model.provider}/${model.id}`,
      startedAt: now,
      updatedAt: now,
      activeBeat: transaction.beatIndex + 1,
      completedBeats: [],
      attempts: [],
      omittedSources: [],
    };
    await saveExecutionManifest(ctx.cwd, manifest);
    const controller = new AbortController();
    const job: ExecutionJob = { controller, completion: Promise.resolve() };
    this.jobs.set(ctx.cwd, job);
    ctx.ui.setStatus("writer-execution", `Writer · Beat ${manifest.activeBeat}`);
    job.completion = (async () => {
      try {
        while (true) {
          const current = await loadActiveTransaction(ctx.cwd);
          manifest = {
            ...manifest,
            activeBeat: current.beatIndex + 1,
            updatedAt: new Date().toISOString(),
          };
          await saveExecutionManifest(ctx.cwd, manifest);
          const result = await executeActiveBeat({
            ctx,
            model,
            signal: controller.signal,
            onAttempt: async (attempt, omittedSources) => {
              manifest = {
                ...manifest,
                attempts: [...manifest.attempts, attempt],
                omittedSources: [...new Set([...manifest.omittedSources, ...omittedSources])],
                updatedAt: new Date().toISOString(),
              };
              await saveExecutionManifest(ctx.cwd, manifest);
            },
          });
          manifest = {
            ...manifest,
            completedBeats: [...manifest.completedBeats, result.beat],
            activeBeat: result.complete ? undefined : result.beat + 1,
            updatedAt: new Date().toISOString(),
          };
          await refreshWriterStatus(ctx);
          if (result.overInputBudget)
            throw new Error(
              `Provider-reported input exceeded execution.max_estimated_input_tokens after Beat ${result.beat}; remaining batch execution stopped.`,
            );
          if (scope === "next" || result.complete) break;
        }
        manifest = {
          ...manifest,
          status: "complete",
          activeBeat: undefined,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await saveExecutionManifest(ctx.cwd, manifest);
        if (this.active)
          ctx.ui.notify(
            `Writer execution committed Beat${manifest.completedBeats.length === 1 ? "" : "s"} ${manifest.completedBeats.join(", ")}. Run /writer execute status for usage.`,
            "info",
          );
      } catch (error) {
        const cancelled = controller.signal.aborted;
        manifest = {
          ...manifest,
          status: cancelled ? "cancelled" : "failed",
          error: cancelled ? "Execution cancelled by the author." : (error as Error).message,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await saveExecutionManifest(ctx.cwd, manifest);
        if (this.active)
          ctx.ui.notify(
            `${manifest.error}\nRun /writer execute status for the recorded state and usage.`,
            cancelled ? "warning" : "error",
          );
      } finally {
        this.jobs.delete(ctx.cwd);
        if (this.active) ctx.ui.setStatus("writer-execution", undefined);
        await refreshWriterStatus(ctx);
      }
    })();
  }

  async whenIdle(root: string): Promise<void> {
    await this.jobs.get(root)?.completion;
  }

  cancel(root: string): boolean {
    const job = this.jobs.get(root);
    job?.controller.abort();
    return Boolean(job);
  }

  dispose(): void {
    this.active = false;
    for (const job of this.jobs.values()) job.controller.abort();
    this.jobs.clear();
  }
}

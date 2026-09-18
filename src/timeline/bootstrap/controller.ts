import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../../project/config.js";
import { isolatedGeminiRequestOptions } from "../../project/gemini-request.js";
import { auditTimeline } from "../audit.js";
import { createPiTimelineAnalyzer } from "./analyzer.js";
import { runTimelineBootstrap } from "./service.js";
import { type TimelineBootstrapManifest } from "./types.js";

export interface TimelineBootstrapDependencies {
  loadConfig: typeof loadConfig;
  auditTimeline: typeof auditTimeline;
  createAnalyzer: typeof createPiTimelineAnalyzer;
  runBootstrap: typeof runTimelineBootstrap;
}

const defaultDependencies: TimelineBootstrapDependencies = {
  loadConfig,
  auditTimeline,
  createAnalyzer: createPiTimelineAnalyzer,
  runBootstrap: runTimelineBootstrap,
};

export function formatTimelineBootstrapProgress(manifest: TimelineBootstrapManifest): string {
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
}

interface TimelineBootstrapJob {
  controller: AbortController;
  completion: Promise<void>;
}

export class TimelineBootstrapController {
  private readonly jobs = new Map<string, TimelineBootstrapJob>();
  private active = true;

  constructor(private readonly dependencies: TimelineBootstrapDependencies = defaultDependencies) {}

  isRunning(root: string): boolean {
    return this.jobs.has(root);
  }

  async start(ctx: ExtensionContext, manifest: TimelineBootstrapManifest): Promise<void> {
    if (!ctx.model) throw new Error("Select a model before initializing the timeline.");
    if (this.isRunning(ctx.cwd)) throw new Error("Timeline initialization is already running.");
    const config = await this.dependencies.loadConfig(ctx.cwd);
    const analyzer = await this.dependencies.createAnalyzer({
      model: ctx.model,
      modelRegistry: ctx.modelRegistry,
      ...isolatedGeminiRequestOptions(ctx.model.provider, config.provider.gemini),
    });
    const controller = new AbortController();
    const job: TimelineBootstrapJob = { controller, completion: Promise.resolve() };
    this.jobs.set(ctx.cwd, job);
    ctx.ui.setStatus("writer-timeline", "Timeline · starting");
    job.completion = this.dependencies
      .runBootstrap({
        root: ctx.cwd,
        config,
        manifest,
        analyzer,
        signal: controller.signal,
        onProgress: (current) => {
          if (!this.active) return;
          const complete = current.chapters.filter(
            (chapter) => chapter.status === "complete",
          ).length;
          ctx.ui.setStatus("writer-timeline", `Timeline · ${complete}/${current.chapters.length}`);
        },
      })
      .then(async (result) => {
        const audit =
          result.status === "complete"
            ? await this.dependencies.auditTimeline(ctx.cwd, config)
            : undefined;
        if (this.active)
          ctx.ui.notify(
            `${formatTimelineBootstrapProgress(result)}${
              audit
                ? `\nAudit: ${audit.ok ? "pass" : "fail"} · ${audit.warnings.length} warning(s)`
                : ""
            }`,
            result.status === "complete" && audit?.ok ? "info" : "warning",
          );
      })
      .catch((error) => {
        if (this.active) ctx.ui.notify((error as Error).message, "error");
      })
      .finally(() => {
        this.jobs.delete(ctx.cwd);
        if (this.active) ctx.ui.setStatus("writer-timeline", undefined);
      });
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

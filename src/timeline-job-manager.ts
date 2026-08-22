import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "./config.js";
import { auditTimeline } from "./timeline.js";
import {
  createPiTimelineAnalyzer,
  runTimelineInitialization,
  type TimelineInitManifest,
} from "./timeline-init.js";

export interface TimelineJobDependencies {
  loadConfig: typeof loadConfig;
  auditTimeline: typeof auditTimeline;
  createAnalyzer: typeof createPiTimelineAnalyzer;
  runInitialization: typeof runTimelineInitialization;
}

const defaultDependencies: TimelineJobDependencies = {
  loadConfig,
  auditTimeline,
  createAnalyzer: createPiTimelineAnalyzer,
  runInitialization: runTimelineInitialization,
};

export function formatTimelineProgress(manifest: TimelineInitManifest): string {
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

interface TimelineJob {
  controller: AbortController;
  completion: Promise<void>;
}

export class TimelineJobManager {
  private readonly jobs = new Map<string, TimelineJob>();
  private active = true;

  constructor(private readonly dependencies: TimelineJobDependencies = defaultDependencies) {}

  isRunning(root: string): boolean {
    return this.jobs.has(root);
  }

  async start(ctx: ExtensionContext, manifest: TimelineInitManifest): Promise<void> {
    if (!ctx.model) throw new Error("Select a model before initializing the timeline.");
    if (this.isRunning(ctx.cwd)) throw new Error("Timeline initialization is already running.");
    const config = await this.dependencies.loadConfig(ctx.cwd);
    const analyzer = await this.dependencies.createAnalyzer({
      model: ctx.model,
      modelRegistry: ctx.modelRegistry,
    });
    const controller = new AbortController();
    const job: TimelineJob = { controller, completion: Promise.resolve() };
    this.jobs.set(ctx.cwd, job);
    ctx.ui.setStatus("writer-timeline", "Timeline · starting");
    job.completion = this.dependencies
      .runInitialization({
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
            `${formatTimelineProgress(result)}${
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

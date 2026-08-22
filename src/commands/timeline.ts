import { type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../config.js";
import { auditTimeline, discoverChapters, loadTimelineIndex } from "../timeline.js";
import {
  loadTimelineInitManifest,
  markTimelineInitializationCancelled,
  prepareTimelineInitialization,
  prepareTimelineResume,
  timelinePreflight,
} from "../timeline-init.js";
import { formatTimelineProgress, TimelineJobManager } from "../timeline-job-manager.js";
import { loadWorkspace } from "../workspace.js";
import { modelName, renderJson } from "../writer-runtime.js";

export async function handleTimelineCommand(
  rest: string[],
  ctx: ExtensionCommandContext,
  jobs: TimelineJobManager,
): Promise<void> {
  const action = rest[0] ?? "status";
  if (action === "status") {
    const manifest = await loadTimelineInitManifest(ctx.cwd);
    const config = await loadConfig(ctx.cwd);
    const index = await loadTimelineIndex(ctx.cwd, config);
    ctx.ui.notify(
      manifest
        ? `${formatTimelineProgress(manifest)}\nIndexed entries: ${index.entries.length}\nFile: ${config.continuity.timeline}`
        : `Timeline is not initialized.\nIndexed entries: ${index.entries.length}\nRun /writer timeline init.`,
      "info",
    );
    return;
  }
  if (action === "audit") {
    if (rest.length > 1) throw new Error("Usage: /writer timeline audit");
    const config = await loadConfig(ctx.cwd);
    ctx.ui.notify(renderJson(await auditTimeline(ctx.cwd, config)), "info");
    return;
  }
  if (action !== "init")
    throw new Error("Usage: /writer timeline [status|audit|init [status|resume|cancel|rebuild]]");
  const subcommand = rest[1];
  if (subcommand === "status") {
    const manifest = await loadTimelineInitManifest(ctx.cwd);
    ctx.ui.notify(
      manifest ? formatTimelineProgress(manifest) : "Timeline initialization has not started.",
      "info",
    );
    return;
  }
  if (subcommand === "cancel") {
    jobs.cancel(ctx.cwd);
    await markTimelineInitializationCancelled(ctx.cwd);
    ctx.ui.notify("Timeline initialization cancellation requested.", "warning");
    return;
  }
  if (subcommand === "resume") {
    if (jobs.isRunning(ctx.cwd)) throw new Error("Timeline initialization is already running.");
    const config = await loadConfig(ctx.cwd);
    const manifest = await prepareTimelineResume({
      root: ctx.cwd,
      config,
      model: modelName(ctx),
    });
    await jobs.start(ctx, manifest);
    ctx.ui.notify("Timeline initialization resumed in isolated worker contexts.", "info");
    return;
  }
  const rebuild = subcommand === "rebuild";
  if (subcommand && !rebuild)
    throw new Error("Usage: /writer timeline init [status|resume|cancel|rebuild]");
  if (jobs.isRunning(ctx.cwd)) throw new Error("Timeline initialization is already running.");
  const selectedModel = modelName(ctx);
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
      `Model: ${selectedModel}`,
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
    model: selectedModel,
    rebuild,
  });
  await jobs.start(ctx, manifest);
  ctx.ui.notify(
    "Timeline initialization started. Use /writer timeline init status or cancel; failures can be resumed.",
    "info",
  );
}

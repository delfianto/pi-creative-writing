import { type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../config.js";
import { auditTimeline } from "../timeline/audit.js";
import {
  cancelTimelineBootstrap,
  loadTimelineBootstrapManifest,
} from "../timeline/bootstrap/checkpoint.js";
import {
  TimelineBootstrapController,
  formatTimelineBootstrapProgress,
} from "../timeline/bootstrap/controller.js";
import {
  prepareTimelineBootstrap,
  prepareTimelineBootstrapResume,
} from "../timeline/bootstrap/service.js";
import { timelineBootstrapPreflight } from "../timeline/bootstrap/splitter.js";
import { discoverChapters } from "../timeline/discovery.js";
import { loadTimelineIndex } from "../timeline/repository.js";
import { loadWorkspace } from "../workspace.js";
import { modelName, renderJson } from "../writer-runtime.js";

export async function handleTimelineCommand(
  rest: string[],
  ctx: ExtensionCommandContext,
  bootstrap: TimelineBootstrapController,
): Promise<void> {
  const action = rest[0] ?? "status";
  if (action === "status") {
    const manifest = await loadTimelineBootstrapManifest(ctx.cwd);
    const config = await loadConfig(ctx.cwd);
    const index = await loadTimelineIndex(ctx.cwd, config);
    ctx.ui.notify(
      manifest
        ? `${formatTimelineBootstrapProgress(manifest)}\nIndexed entries: ${index.entries.length}\nFile: ${config.continuity.timeline}`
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
    const manifest = await loadTimelineBootstrapManifest(ctx.cwd);
    ctx.ui.notify(
      manifest
        ? formatTimelineBootstrapProgress(manifest)
        : "Timeline initialization has not started.",
      "info",
    );
    return;
  }
  if (subcommand === "cancel") {
    bootstrap.cancel(ctx.cwd);
    await cancelTimelineBootstrap(ctx.cwd);
    ctx.ui.notify("Timeline initialization cancellation requested.", "warning");
    return;
  }
  if (subcommand === "resume") {
    if (bootstrap.isRunning(ctx.cwd))
      throw new Error("Timeline initialization is already running.");
    const config = await loadConfig(ctx.cwd);
    const manifest = await prepareTimelineBootstrapResume({
      root: ctx.cwd,
      config,
      model: modelName(ctx),
    });
    await bootstrap.start(ctx, manifest);
    ctx.ui.notify("Timeline initialization resumed in isolated worker contexts.", "info");
    return;
  }
  const rebuild = subcommand === "rebuild";
  if (subcommand && !rebuild)
    throw new Error("Usage: /writer timeline init [status|resume|cancel|rebuild]");
  if (bootstrap.isRunning(ctx.cwd)) throw new Error("Timeline initialization is already running.");
  const selectedModel = modelName(ctx);
  const config = await loadConfig(ctx.cwd);
  await loadWorkspace(ctx.cwd, config);
  const chapters = await discoverChapters(ctx.cwd, config);
  if (!chapters.length)
    throw new Error(`No Markdown chapters found beneath ${config.paths.scenes}.`);
  const preflight = timelineBootstrapPreflight(chapters);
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
  const { manifest } = await prepareTimelineBootstrap({
    root: ctx.cwd,
    config,
    model: selectedModel,
    rebuild,
  });
  await bootstrap.start(ctx, manifest);
  ctx.ui.notify(
    "Timeline initialization started. Use /writer timeline init status or cancel; failures can be resumed.",
    "info",
  );
}

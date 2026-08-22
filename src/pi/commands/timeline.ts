import { loadConfig } from "../../project/config.js";
import { loadWorkspace } from "../../project/workspace.js";
import { auditTimeline } from "../../timeline/audit.js";
import {
  cancelTimelineBootstrap,
  loadTimelineBootstrapManifest,
} from "../../timeline/bootstrap/checkpoint.js";
import { formatTimelineBootstrapProgress } from "../../timeline/bootstrap/controller.js";
import {
  prepareTimelineBootstrap,
  prepareTimelineBootstrapResume,
} from "../../timeline/bootstrap/service.js";
import { timelineBootstrapPreflight } from "../../timeline/bootstrap/splitter.js";
import { discoverChapters } from "../../timeline/discovery.js";
import { loadTimelineIndex } from "../../timeline/repository.js";
import { modelName, renderJson } from "../../workflow/transaction.js";
import { assertNoArguments, type WriterCommand, type WriterCommandEnvironment } from "./types.js";

const timelineUsage = "/writer timeline [status|audit]";
const bootstrapUsage = "/writer timeline init [status|resume|cancel|rebuild]";

async function showTimelineStatus(
  args: string[],
  { ctx }: WriterCommandEnvironment,
  usage: string,
): Promise<void> {
  assertNoArguments(args, usage);
  const manifest = await loadTimelineBootstrapManifest(ctx.cwd);
  const config = await loadConfig(ctx.cwd);
  const index = await loadTimelineIndex(ctx.cwd, config);
  ctx.ui.notify(
    manifest
      ? `${formatTimelineBootstrapProgress(manifest)}\nIndexed entries: ${index.entries.length}\nFile: ${config.continuity.timeline}`
      : `Timeline is not initialized.\nIndexed entries: ${index.entries.length}\nRun /writer timeline init.`,
    "info",
  );
}

async function showBootstrapStatus(
  args: string[],
  { ctx }: WriterCommandEnvironment,
): Promise<void> {
  assertNoArguments(args, "/writer timeline init status");
  const manifest = await loadTimelineBootstrapManifest(ctx.cwd);
  ctx.ui.notify(
    manifest
      ? formatTimelineBootstrapProgress(manifest)
      : "Timeline initialization has not started.",
    "info",
  );
}

async function startTimelineBootstrap(
  args: string[],
  { ctx, timelineBootstrap }: WriterCommandEnvironment,
  rebuild: boolean,
): Promise<void> {
  assertNoArguments(args, rebuild ? "/writer timeline init rebuild" : bootstrapUsage);
  if (timelineBootstrap.isRunning(ctx.cwd))
    throw new Error("Timeline initialization is already running.");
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
  await timelineBootstrap.start(ctx, manifest);
  ctx.ui.notify(
    "Timeline initialization started. Use /writer timeline init status or cancel; failures can be resumed.",
    "info",
  );
}

export const timelineCommands = [
  {
    path: ["timeline"],
    usage: timelineUsage,
    summary: "inspect the derived continuity index",
    execute: (args, environment) => showTimelineStatus(args, environment, timelineUsage),
  },
  {
    path: ["timeline", "status"],
    usage: "/writer timeline status",
    execute: (args, environment) =>
      showTimelineStatus(args, environment, "/writer timeline status"),
  },
  {
    path: ["timeline", "audit"],
    usage: "/writer timeline audit",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer timeline audit");
      const config = await loadConfig(ctx.cwd);
      ctx.ui.notify(renderJson(await auditTimeline(ctx.cwd, config)), "info");
    },
  },
  {
    path: ["timeline", "init"],
    usage: bootstrapUsage,
    summary: "bootstrap or manage indexing",
    execute: (args, environment) => startTimelineBootstrap(args, environment, false),
  },
  {
    path: ["timeline", "init", "status"],
    usage: "/writer timeline init status",
    execute: showBootstrapStatus,
  },
  {
    path: ["timeline", "init", "cancel"],
    usage: "/writer timeline init cancel",
    async execute(args, { ctx, timelineBootstrap }) {
      assertNoArguments(args, "/writer timeline init cancel");
      timelineBootstrap.cancel(ctx.cwd);
      await cancelTimelineBootstrap(ctx.cwd);
      ctx.ui.notify("Timeline initialization cancellation requested.", "warning");
    },
  },
  {
    path: ["timeline", "init", "resume"],
    usage: "/writer timeline init resume",
    async execute(args, { ctx, timelineBootstrap }) {
      assertNoArguments(args, "/writer timeline init resume");
      if (timelineBootstrap.isRunning(ctx.cwd))
        throw new Error("Timeline initialization is already running.");
      const config = await loadConfig(ctx.cwd);
      const manifest = await prepareTimelineBootstrapResume({
        root: ctx.cwd,
        config,
        model: modelName(ctx),
      });
      await timelineBootstrap.start(ctx, manifest);
      ctx.ui.notify("Timeline initialization resumed in isolated worker contexts.", "info");
    },
  },
  {
    path: ["timeline", "init", "rebuild"],
    usage: "/writer timeline init rebuild",
    execute: (args, environment) => startTimelineBootstrap(args, environment, true),
  },
] satisfies readonly WriterCommand[];

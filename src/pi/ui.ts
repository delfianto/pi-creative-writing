import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { inspectExecutionReadiness } from "../workflow/readiness.js";
import { writerStatusLabel } from "./status.js";

export async function refreshWriterStatus(
  ctx: Pick<ExtensionContext, "cwd" | "ui">,
): Promise<void> {
  ctx.ui.setStatus("writer", undefined);
  try {
    const [config, state, readiness] = await Promise.all([
      loadConfig(ctx.cwd),
      loadSessionState(ctx.cwd),
      inspectExecutionReadiness(ctx.cwd),
    ]);
    ctx.ui.setWidget("writer-status", [writerStatusLabel(state, config.mode, readiness.ready)], {
      placement: "aboveEditor",
    });
  } catch {
    ctx.ui.setWidget("writer-status", ["Writer · configuration error"], {
      placement: "aboveEditor",
    });
  }
}

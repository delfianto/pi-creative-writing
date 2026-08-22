import assert from "node:assert/strict";
import test from "node:test";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { defaultConfig } from "../../src/config.js";
import {
  TimelineJobManager,
  type TimelineJobDependencies,
} from "../../src/timeline-job-manager.js";
import { type TimelineInitManifest } from "../../src/timeline-init.js";

function manifest(): TimelineInitManifest {
  const now = new Date().toISOString();
  return {
    version: 1,
    extractionVersion: 1,
    timeline: "Timeline.md",
    model: "test/model",
    status: "running",
    startedAt: now,
    updatedAt: now,
    chapters: [
      {
        path: "Scenes/1.md",
        digest: "digest",
        chars: 10,
        words: 2,
        status: "pending",
        attempts: 0,
      },
    ],
  };
}

test("timeline job manager owns cancellation and clears UI lifecycle state", async () => {
  const dependencies = {
    async loadConfig() {
      return defaultConfig;
    },
    async auditTimeline() {
      return { ok: true, errors: [], warnings: [], stale: [] };
    },
    async createAnalyzer() {
      return async () => ({});
    },
    async runInitialization(options) {
      await new Promise<void>((resolve) => {
        options.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      options.manifest.status = "cancelled";
      return options.manifest;
    },
  } as TimelineJobDependencies;
  const statuses: Array<string | undefined> = [];
  const ctx = {
    cwd: "/project",
    model: { provider: "test", id: "model" },
    modelRegistry: {},
    ui: {
      setStatus(_id: string, value: string | undefined) {
        statuses.push(value);
      },
      notify() {},
    },
  } as unknown as ExtensionContext;
  const manager = new TimelineJobManager(dependencies);
  await manager.start(ctx, manifest());
  assert.equal(manager.isRunning(ctx.cwd), true);
  assert.equal(manager.cancel(ctx.cwd), true);
  await manager.whenIdle(ctx.cwd);
  assert.equal(manager.isRunning(ctx.cwd), false);
  assert.equal(statuses[0], "Timeline · starting");
  assert.equal(statuses.at(-1), undefined);
});

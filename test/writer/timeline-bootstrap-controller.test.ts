import assert from "node:assert/strict";
import test from "node:test";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { defaultConfig } from "../../src/project/config.js";
import {
  TimelineBootstrapController,
  type TimelineBootstrapDependencies,
} from "../../src/timeline/bootstrap/controller.js";
import { type TimelineBootstrapManifest } from "../../src/timeline/bootstrap/types.js";

function manifest(): TimelineBootstrapManifest {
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

test("timeline bootstrap controller owns cancellation and clears UI lifecycle state", async () => {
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
    async runBootstrap(options) {
      await new Promise<void>((resolve) => {
        options.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      options.manifest.status = "cancelled";
      return options.manifest;
    },
  } as TimelineBootstrapDependencies;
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
  const controller = new TimelineBootstrapController(dependencies);
  await controller.start(ctx, manifest());
  assert.equal(controller.isRunning(ctx.cwd), true);
  assert.equal(controller.cancel(ctx.cwd), true);
  await controller.whenIdle(ctx.cwd);
  assert.equal(controller.isRunning(ctx.cwd), false);
  assert.equal(statuses[0], "Timeline · starting");
  assert.equal(statuses.at(-1), undefined);
});

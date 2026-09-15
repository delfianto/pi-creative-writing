import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadSessionState, saveSessionState } from "../../src/project/session.js";

test("clears the persisted active spec without changing other session state", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await saveSessionState(root, {
    activeSpec: "Specs/1.04.2/1.04.2-10-Spec.md",
    activePreset: "creative",
    mode: "draft",
  });
  const state = await loadSessionState(root);
  await saveSessionState(root, { ...state, activeSpec: undefined });

  assert.deepEqual(await loadSessionState(root), { activePreset: "creative", mode: "draft" });
});

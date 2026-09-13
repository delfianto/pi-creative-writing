import assert from "node:assert/strict";
import test from "node:test";
import { writerStatusLabel } from "../../src/pi/status.js";

test("renders active writer state for Pi's status widget", () => {
  assert.equal(
    writerStatusLabel(
      { activeSpec: "Specs/1.04-v2-Spec.md", activePreset: "indonesian", mode: "draft" },
      "spec",
    ),
    "Writer · Spec: Specs/1.04-v2-Spec.md · Mode: draft · Preset: indonesian",
  );
  assert.equal(writerStatusLabel({}, "draft"), "Writer · Spec: none · Mode: draft");
  assert.equal(
    writerStatusLabel(
      { activeSpec: "Specs/1.04-v2-Spec.md", activePreset: "literary", mode: "rewrite" },
      "draft",
      true,
    ),
    "Writer ✓ · Spec: Specs/1.04-v2-Spec.md · Mode: rewrite · Preset: literary",
  );
  assert.equal(
    writerStatusLabel(
      {
        activeSpec: "Specs/1.04-v2-Spec.md",
        mode: "draft",
        polish: {
          spec: "Specs/1.04-v2-Spec.md",
          beat: 2,
          instruction: "Tighten the reply.",
          sourceDigest: "abc",
          openedAt: "2026-09-14T00:00:00.000Z",
        },
      },
      "draft",
      true,
    ),
    "Writer ✓ · Spec: Specs/1.04-v2-Spec.md · Mode: draft · Polish: Beat 2",
  );
});

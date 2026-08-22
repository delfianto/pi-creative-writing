import assert from "node:assert/strict";
import test from "node:test";
import { findBeatSpans } from "../../src/workflow/markers.js";

test("parses canonical Obsidian beat callouts as stable spans", () => {
  const spans = findBeatSpans(
    "> [!tip] Beat 1 — Observatory, 07:15\n\nA quiet room.\n\n> [!tip] Beat 2 — Great Hall, 08:00\n\nA bell rings.",
  );
  assert.equal(spans.get(1)?.prose, "A quiet room.");
  assert.equal(spans.get(1)?.location, "Observatory");
  assert.equal(spans.get(1)?.time, "07:15");
  assert.equal(spans.get(2)?.prose, "A bell rings.");
});

test("rejects malformed, duplicate, and legacy beat markers", () => {
  assert.throws(() => findBeatSpans("> [!note] Beat 1 — Observatory, 07:15\nProse."));
  assert.throws(() => findBeatSpans("> [!tip] Beat 1 — Observatory, 7:15\nProse."));
  assert.throws(() =>
    findBeatSpans(
      "> [!tip] Beat 1 — Observatory, 07:15\nOne.\n> [!tip] Beat 1 — Hall, 08:00\nTwo.",
    ),
  );
  assert.throws(() => findBeatSpans("<!-- story-spec:beat=1:start -->\nLegacy."));
});

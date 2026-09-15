import assert from "node:assert/strict";
import test from "node:test";
import { findBeatSpans } from "../../src/workflow/markers.js";

test("parses canonical Obsidian beat callouts as stable spans", () => {
  const spans = findBeatSpans(
    "> [!tip] Observatory, 07:15\n\nA quiet room.\n\n> [!tip] Great Hall, 08:00\n\nA bell rings.",
  );
  assert.equal(spans.get(1)?.prose, "A quiet room.");
  assert.equal(spans.get(1)?.location, "Observatory");
  assert.equal(spans.get(1)?.time, "07:15");
  assert.equal(spans.get(2)?.prose, "A bell rings.");
});

test("rejects malformed and legacy beat markers", () => {
  assert.throws(() => findBeatSpans("> [!note] Observatory, 07:15\nProse."));
  assert.throws(() => findBeatSpans("> [!tip] Observatory, 7:15\nProse."));
  assert.throws(() => findBeatSpans("<!-- story-spec:beat=1:start -->\nLegacy."));
});

test("honors a project-configured callout type and separator", () => {
  const grammar = { type: "scene", separator: " -> " };
  const spans = findBeatSpans(
    "> [!scene] Observatory -> 07:15\n\nA quiet room.\n\n> [!scene] Great Hall -> 08:00\n\nA bell rings.",
    grammar,
  );
  assert.equal(spans.get(1)?.location, "Observatory");
  assert.equal(spans.get(2)?.prose, "A bell rings.");
  assert.throws(() => findBeatSpans("> [!tip] Observatory, 07:15\nProse.", grammar));
});

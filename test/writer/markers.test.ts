import assert from "node:assert/strict";
import test from "node:test";
import { findBeatSpans } from "../../.pi/extensions/writer/src/markers.js";

test("parses stable beat spans", () => {
  const spans = findBeatSpans(
    "<!-- story-spec:beat=1:start -->\nA quiet room.\n<!-- story-spec:beat=1:end -->",
  );
  assert.equal(spans.get(1)?.prose, "A quiet room.");
});

test("rejects nested or unmatched beat markers", () => {
  assert.throws(() =>
    findBeatSpans("<!-- story-spec:beat=1:start --><!-- story-spec:beat=2:start -->"),
  );
  assert.throws(() => findBeatSpans("<!-- story-spec:beat=1:end -->"));
});

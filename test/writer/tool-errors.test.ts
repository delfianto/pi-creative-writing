import assert from "node:assert/strict";
import test from "node:test";
import { toolError } from "../../src/pi/tools/result.js";

test("writer failures throw so Pi agent-core records an actual tool error", () => {
  const failure = new Error("Every acceptance criterion needs evidence");
  assert.throws(
    () => toolError(failure),
    (error) => error === failure,
  );
  assert.throws(() => toolError("Validation failed"), /Validation failed/);
});

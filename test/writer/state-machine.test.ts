import assert from "node:assert/strict";
import test from "node:test";
import {
  assertActiveBeat,
  activeBeatIndex,
  transitionBeat,
} from "../../.pi/extensions/writer/src/state-machine.js";

test("only the first non-passed beat is active", () => {
  assert.equal(activeBeatIndex(["passed", "validating", "pending"]), 1);
  assert.doesNotThrow(() => assertActiveBeat(["passed", "pending"], 1));
  assert.throws(() => assertActiveBeat(["passed", "pending"], 0));
});

test("beat transition graph rejects shortcuts", () => {
  assert.equal(transitionBeat("pending", "drafting"), "drafting");
  assert.equal(transitionBeat("validating", "passed"), "passed");
  assert.throws(() => transitionBeat("pending", "passed"));
  assert.throws(() => transitionBeat("passed", "drafting"));
});

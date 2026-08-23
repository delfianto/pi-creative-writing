import assert from "node:assert/strict";
import test from "node:test";
import {
  assertActiveBeat,
  activeBeatIndex,
  transitionBeat,
} from "../../src/workflow/state-machine.js";

test("only the first non-passed beat is active", () => {
  assert.equal(activeBeatIndex(["passed", "validating", "pending"]), 1);
  assert.equal(activeBeatIndex(["passed", "pending", "passed"]), 1);
  assert.doesNotThrow(() => assertActiveBeat(["passed", "pending"], 1));
  assert.throws(() => assertActiveBeat(["passed", "pending"], 0));
});

test("beat transition graph rejects shortcuts", () => {
  assert.equal(transitionBeat("pending", "drafting"), "drafting");
  assert.equal(transitionBeat("validating", "passed"), "passed");
  assert.equal(transitionBeat("validating", "blocked"), "blocked");
  assert.equal(transitionBeat("blocked", "validating"), "validating");
  assert.throws(() => transitionBeat("pending", "passed"));
  assert.throws(() => transitionBeat("passed", "drafting"));
});

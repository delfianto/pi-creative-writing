import assert from "node:assert/strict";
import test from "node:test";
import { assertToolPairs, seededHistory } from "../integration/foreground.js";

test("foreground stress fixture retains over 200k approximate tokens of obsolete visible history", () => {
  const history = seededHistory("test-model");
  assert.equal(history.length, 20);
  assert.ok(JSON.stringify(history).length > 800_000);
  assert.equal(history.filter((message) => message.role === "user").length, 10);
});

test("live request assertion accepts complete parallel tool exchanges and rejects broken ones", () => {
  const call = { role: "assistant", tool_calls: [{ id: "a" }, { id: "b" }] };
  assert.doesNotThrow(() =>
    assertToolPairs({
      messages: [call, { role: "tool", tool_call_id: "b" }, { role: "tool", tool_call_id: "a" }],
    }),
  );
  assert.throws(
    () => assertToolPairs({ messages: [call, { role: "tool", tool_call_id: "b" }] }),
    /Incomplete tool exchange/,
  );
  assert.throws(
    () => assertToolPairs({ messages: [{ role: "tool", tool_call_id: "a" }] }),
    /Orphan tool result/,
  );
  assert.throws(
    () => assertToolPairs({ messages: [call, { role: "assistant" }] }),
    /Previous tool calls/,
  );
});

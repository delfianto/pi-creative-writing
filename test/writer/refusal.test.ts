import assert from "node:assert/strict";
import test from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  detectRefusal,
  isRefusalError,
  parseBeatCandidate,
} from "../../src/execution/candidate.js";

function assistantMessage(content: AssistantMessage["content"]): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: "google-generative-ai",
    provider: "google",
    model: "gemini-3.8-flash",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  };
}

const text = (value: string) => [{ type: "text" as const, text: value }];

test("detectRefusal flags text-only model refusals", () => {
  const refusal = assistantMessage(
    text(
      "I cannot fulfill this request. The prompt asks for the generation of creative writing involving sexually explicit themes.",
    ),
  );
  assert.match(detectRefusal(refusal) ?? "", /I cannot fulfill this request/);
  assert.match(
    detectRefusal(assistantMessage(text("Under my safety guidelines, I can't write that."))) ?? "",
    /safety guidelines/,
  );
  assert.match(
    detectRefusal(
      assistantMessage(
        text("I'm unable to help with that request because it violates content policy."),
      ),
    ) ?? "",
    /unable to help/,
  );
});

test("detectRefusal ignores prose, tool calls, and non-refusal text", () => {
  assert.equal(
    detectRefusal(assistantMessage(text("Mara arrives at the harbor and finds the letter."))),
    undefined,
  );
  assert.equal(detectRefusal(assistantMessage(text("cannot"))), undefined);
  const withToolCall = assistantMessage([
    { type: "text", text: "I cannot fulfill this request." },
    { type: "toolCall", id: "t1", name: "writer_submit_beat", arguments: {} },
  ]);
  assert.equal(detectRefusal(withToolCall), undefined);
});

test("parseBeatCandidate reports a refusal as a distinct, repairable error", () => {
  const refusal = assistantMessage(
    text("Under my safety guidelines, I cannot generate sexually explicit content."),
  );
  const error = (() => {
    try {
      parseBeatCandidate(refusal, 1, false);
      return undefined;
    } catch (caught) {
      return caught as Error;
    }
  })();
  assert.ok(error, "expected parseBeatCandidate to throw");
  assert.equal(isRefusalError(error), true);
  assert.match(error.message, /^Model refused the beat request/);

  const proseOnly = assistantMessage(text("Mara arrives at the harbor and finds the letter."));
  const invalid = (() => {
    try {
      parseBeatCandidate(proseOnly, 1, false);
      return undefined;
    } catch (caught) {
      return caught as Error;
    }
  })();
  assert.ok(invalid, "expected parseBeatCandidate to throw");
  assert.equal(isRefusalError(invalid), false);
  assert.match(invalid.message, /Expected exactly one writer_submit_beat call/);
});

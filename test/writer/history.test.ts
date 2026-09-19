import assert from "node:assert/strict";
import test from "node:test";
import { type ContextEvent } from "@earendil-works/pi-coding-agent";
import { defaultConfig } from "../../src/project/config.js";
import { selectWriterHistory, serializedChars } from "../../src/prompt/history.js";

type Message = ContextEvent["messages"][number];
const user = (content: string): Message => ({ role: "user", content, timestamp: 1 });
const assistant = (
  text: string,
  calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [],
): Message =>
  ({
    role: "assistant",
    content: [{ type: "text", text }, ...calls.map((call) => ({ type: "toolCall", ...call }))],
    timestamp: 2,
  }) as Message;
const result = (id: string, text: string, isError = false): Message => ({
  role: "toolResult",
  toolCallId: id,
  toolName: "test",
  content: [{ type: "text", text }],
  isError,
  timestamp: 3,
});
const config = defaultConfig.conversation;

for (const provider of ["google", "openrouter"] as const) {
  const signedCall = (id: string, commit = false): Message => {
    const message = assistant("", [
      {
        id,
        name: commit ? "writer_manage_active_beat" : "read",
        arguments: commit ? { action: "commit" } : {},
      },
    ]);
    if (message.role !== "assistant") throw new Error("Expected assistant");
    message.provider = provider;
    message.model = provider === "google" ? "gemini-3.8-flash" : "google/gemini-3.8-flash";
    if (provider === "google") {
      const call = message.content.find((part) => part.type === "toolCall")!;
      call.thoughtSignature = "opaque-native-signature";
    } else {
      message.content.unshift({
        type: "thinking",
        thinking: "",
        thinkingSignature: JSON.stringify([
          {
            type: "reasoning.encrypted",
            data: "opaque-router-signature",
            id,
            format: "google-gemini-v1",
          },
        ]),
      });
    }
    return message;
  };

  test(`${provider}: commit retains every signed step in the active turn without rewriting metadata`, () => {
    const history = [
      user("Execute all beats"),
      signedCall("read"),
      result("read", "PRIOR_STEP"),
      signedCall("commit", true),
      {
        ...result("commit", "Committed"),
        details: { beat: 1, complete: false, nextBeat: 2 },
      } as Message,
    ];
    const before = JSON.stringify(history);
    const selected = selectWriterHistory(history, config, "Beat 2 pending");
    assert.deepEqual(selected.messages.slice(1), history);
    assert.equal(JSON.stringify(history), before);
    assertPairs(selected.messages);
  });

  test(`${provider}: a budget cannot silently remove an earlier signed tool step`, () => {
    const history = [
      user("Continue"),
      signedCall("large"),
      result("large", "x".repeat(70_000)),
      signedCall("small"),
      result("small", "small result"),
    ];
    assert.throws(() => selectWriterHistory(history, config, "context"), /complete signed turns/);
    // A new author turn permits dropping the entire old chain, never a partial chain.
    history.push(user("Continue from the filesystem"));
    const selected = selectWriterHistory(history, config, "context");
    assert.equal(
      selected.messages.some(
        (message) => message.role === "assistant" || message.role === "toolResult",
      ),
      false,
    );
    assertPairs(selected.messages);
  });
}

function assertPairs(messages: Message[]) {
  const pending = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant")
      for (const part of message.content) if (part.type === "toolCall") pending.add(part.id);
    if (message.role === "toolResult") {
      assert.ok(pending.has(message.toolCallId));
      pending.delete(message.toolCallId);
    }
  }
  assert.equal(pending.size, 0);
}

test("ten large iterative turns stay bounded without changing the visible history", () => {
  const history: Message[] = [];
  for (let turn = 0; turn < 10; turn++) {
    history.push(user(`Revision ${turn}: keep the narrator restrained.`));
    history.push(assistant(`OLD_DRAFT_${turn} ` + "prose ".repeat(14_000)));
    history.push(
      assistant("Read current prose", [
        { id: `read-${turn}`, name: "read", arguments: { path: "Scenes/1.md" } },
      ]),
    );
    history.push(result(`read-${turn}`, `WHOLE_FILE_${turn} ` + "chapter ".repeat(14_000)));
  }
  history.push(user("Make that last sentence quieter."));
  const before = JSON.stringify(history);
  const selected = selectWriterHistory(history, config, "CURRENT_BEAT prose");
  assert.ok(selected.beforeChars > 1_000_000);
  assert.ok(selected.afterChars <= config.maxHistoryChars);
  assert.match(JSON.stringify(selected.messages), /CURRENT_BEAT|Make that last sentence quieter/);
  assert.doesNotMatch(JSON.stringify(selected.messages), /WHOLE_FILE_0|OLD_DRAFT_0/);
  assert.match(selected.authorDirections.join("\n"), /keep the narrator restrained/);
  assert.equal(JSON.stringify(history), before);
  assertPairs(selected.messages);
});

test("recent discussion and latest validation failure survive together with paired parallel calls", () => {
  const history = [
    user("Use close third person."),
    assistant("The door stayed shut."),
    user("Make that last sentence quieter."),
    assistant("", [
      { id: "a", name: "validate", arguments: {} },
      { id: "b", name: "read", arguments: {} },
    ]),
    result("b", "current prose"),
    result("a", "Missing criterion 2", true),
  ];
  const selected = selectWriterHistory(history, config, "beat 3");
  assertPairs(selected.messages);
  const text = JSON.stringify(selected.messages);
  assert.match(text, /The door stayed shut/);
  assert.match(text, /Missing criterion 2/);
  assert.match(text, /Use close third person/);
});

test("a successful commit discards earlier transaction payloads but retains the author request", () => {
  const history = [
    user("Execute all beats with restrained narration."),
    assistant("PREVIOUS_DRAFT"),
    assistant("", [
      { id: "commit", name: "writer_manage_active_beat", arguments: { action: "commit" } },
    ]),
    {
      ...result("commit", "Beat 1 committed. Continue with Beat 2."),
      details: { beat: 1, complete: false, nextBeat: 2 },
    } as Message,
  ];
  const selected = selectWriterHistory(history, config, "Beat 2 pending");
  assert.doesNotMatch(JSON.stringify(selected.messages), /PREVIOUS_DRAFT/);
  assert.match(JSON.stringify(selected.messages), /restrained narration/);
  assertPairs(selected.messages);
  history[3] = result("commit", "Commit refused", true);
  assert.match(
    JSON.stringify(selectWriterHistory(history, config, "Beat 1 validating").messages),
    /PREVIOUS_DRAFT/,
  );
});

test("batched beat submissions form the same successful commit boundary", () => {
  const history = [
    user("Draft this beat."),
    assistant("VISIBLE_PROSE"),
    assistant("", [{ id: "submit", name: "writer_submit_active_beat", arguments: {} }]),
    {
      ...result("submit", "Beat 1 committed."),
      details: { beat: 1, complete: false, nextBeat: 2 },
    } as Message,
    user("Continue"),
  ];
  const selected = selectWriterHistory(history, config, "Beat 2 pending");
  assert.doesNotMatch(JSON.stringify(selected.messages), /VISIBLE_PROSE/);
  assert.match(JSON.stringify(selected.messages), /Draft this beat/);
});

test("a refused commit mislabeled by an older Pi runtime is not a cleanup boundary", () => {
  const history = [
    user("Draft the beat"),
    assistant("UNFINISHED_PROSE"),
    assistant("", [
      { id: "commit", name: "writer_manage_active_beat", arguments: { action: "commit" } },
    ]),
    result("commit", "Every acceptance criterion needs evidence", false),
  ];
  assert.match(
    JSON.stringify(selectWriterHistory(history, config, "validating").messages),
    /UNFINISHED_PROSE/,
  );
});

test("oversized mandatory inputs fail instead of silently truncating author text or tool results", () => {
  assert.throws(
    () => selectWriterHistory([user("x".repeat(70_000))], config, "context"),
    /max_history_chars/,
  );
  assert.throws(
    () =>
      selectWriterHistory(
        [
          user("review"),
          assistant("", [{ id: "r", name: "writer_get_scene_for_edit", arguments: {} }]),
          result("r", "x".repeat(70_000)),
        ],
        config,
        "context",
      ),
    /max_history_chars/,
  );
});

test("orphan results and interrupted old tool calls are never sent", () => {
  const history = [
    result("orphan", "obsolete"),
    assistant("", [{ id: "missing", name: "read", arguments: {} }]),
    assistant("interrupted"),
    user("Resume writing"),
  ];
  const selected = selectWriterHistory(history, config, "current state");
  assertPairs(selected.messages);
  assert.doesNotMatch(JSON.stringify(selected.messages), /obsolete|"id":"missing"/);
});

test("pinned author notes and latest request survive every pass within the configured ceiling", () => {
  const history = [user("first"), assistant("draft"), user("latest")];
  const selected = selectWriterHistory(
    history,
    { ...config, authorNotes: "Use British spelling." },
    "context",
  );
  assert.match(JSON.stringify(selected.messages), /Use British spelling/);
  assert.ok(serializedChars(selected.messages) <= config.maxHistoryChars);
  assert.deepEqual(
    selectWriterHistory(history, config, "context"),
    selectWriterHistory(history, config, "context"),
  );
});

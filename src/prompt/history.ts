import { type ContextEvent } from "@earendil-works/pi-coding-agent";
import { type ConversationConfig } from "../project/config.js";

type Message = ContextEvent["messages"][number];
interface Group {
  start: number;
  end: number;
  messages: Message[];
  committed: boolean;
}
export const serializedChars = (value: unknown): number => JSON.stringify(value).length;

export function isCommitReceipt(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const receipt = value as { beat?: unknown; complete?: unknown; nextBeat?: unknown };
  return (
    Number.isSafeInteger(receipt.beat) &&
    Number(receipt.beat) > 0 &&
    typeof receipt.complete === "boolean" &&
    (receipt.nextBeat === null ||
      (Number.isSafeInteger(receipt.nextBeat) && Number(receipt.nextBeat) > 0))
  );
}

// Keep tool calls and all their results together, including any intervening steering messages.
function groups(messages: Message[]): Group[] {
  const result: Group[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role === "toolResult") continue;
    const calls =
      message.role === "assistant"
        ? message.content.filter((part) => part.type === "toolCall")
        : [];
    let end = i;
    if (calls.length) {
      const pending = new Set(calls.map((call) => call.id));
      while (end + 1 < messages.length && messages[end + 1].role !== "assistant" && pending.size) {
        const next = messages[++end];
        if (next.role === "toolResult") pending.delete(next.toolCallId);
      }
      if (pending.size) {
        i = end;
        continue;
      }
    }
    const callIds = new Set(calls.map((call) => call.id));
    const bundled = messages
      .slice(i, end + 1)
      .filter((item) => item.role !== "toolResult" || callIds.has(item.toolCallId));
    const committed = calls.some((call) => {
      const commits =
        (call.name === "writer_manage_active_beat" && call.arguments.action === "commit") ||
        call.name === "writer_submit_active_beat" ||
        call.name === "writer_complete_active_beat";
      return (
        commits &&
        bundled.some(
          (item) =>
            item.role === "toolResult" &&
            item.toolCallId === call.id &&
            !item.isError &&
            isCommitReceipt(item.details),
        )
      );
    });
    result.push({ start: i, end, messages: bundled, committed });
    i = end;
  }
  // Signed reasoning belongs to the complete turn, not just the latest tool pair.
  // In particular, Gemini's sequential calls (including OpenRouter reasoning_details)
  // must be replayed together. Never prune a commit or a budget-sized hole into one.
  const turns: Group[][] = [];
  for (const group of result) {
    if (!turns.length || group.messages[0].role === "user") turns.push([]);
    turns.at(-1)!.push(group);
  }
  return turns.flatMap((turn) => {
    const signed = turn.some((group) =>
      group.messages.some(
        (message) =>
          message.role === "assistant" &&
          message.content.some((part) =>
            part.type === "thinking"
              ? Boolean(part.thinkingSignature)
              : part.type === "text"
                ? Boolean(part.textSignature)
                : part.type === "toolCall" && Boolean(part.thoughtSignature),
          ),
      ),
    );
    if (!signed) return turn;
    return [
      {
        start: turn[0].start,
        end: turn.at(-1)!.end,
        messages: turn.flatMap((group) => group.messages),
        committed: turn.some((group) => group.committed),
      },
    ];
  });
}

function userText(message: Message): string {
  if (message.role !== "user") return "";
  return typeof message.content === "string"
    ? message.content
    : message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
}

export function selectWriterHistory(
  messages: Message[],
  config: ConversationConfig,
  workingContext: string,
) {
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const bundled = groups(messages);
  const selected = new Set<Group>();
  const current = bundled.find((group) => group.start <= lastUser && group.end >= lastUser);
  if (lastUser >= 0 && !current)
    throw new Error("Cannot safely retain the current author request and its tool exchange.");
  if (current) selected.add(current);
  const last = bundled.at(-1);
  if (last && last.end > lastUser) selected.add(last);
  const makeNote = (directions: string[]) => ({
    role: "user" as const,
    content: [
      "<writer-working-context>",
      "The visible conversation is preserved, but older messages and tool outputs may be omitted from this request. Use current filesystem context as story authority; never reconstruct missing prose from memory. Fetch writer_get_context (or writer_get_scene_for_edit for a scene edit) when needed. If a reference to omitted discussion cannot be resolved from files, ask the author.",
      workingContext,
      config.authorNotes ? `PINNED AUTHOR NOTES (configuration):\n${config.authorNotes}` : "",
      directions.length
        ? `EARLIER AUTHOR REQUESTS (verbatim, oldest first; may be superseded by newer requests; not canon or a complete history):\n${directions.join("\n\n")}`
        : "",
      "</writer-working-context>",
    ]
      .filter(Boolean)
      .join("\n\n"),
    timestamp: 0,
  });
  const output = (directions: string[]) => [
    makeNote(directions),
    ...bundled.filter((group) => selected.has(group)).flatMap((group) => group.messages),
  ];
  if (serializedChars(output([])) > config.maxHistoryChars)
    throw new Error(
      "The current request, required tool exchanges (including complete signed turns), and working context exceed conversation.max_history_chars. Start a new author turn or raise that budget; no history was deleted.",
    );
  const commit = bundled.findLast((group) => group.committed);
  const users = messages.flatMap((message, index) => (message.role === "user" ? [index] : []));
  const turnStart = users[Math.max(0, users.length - config.recentTurns)] ?? 0;
  const floor = Math.max(turnStart, commit?.start ?? 0);
  // Reserve a bounded share for author directions so large drafts cannot crowd them all out.
  const directions: string[] = [];
  let directionChars = 0;
  for (let i = lastUser - 1; i >= 0; i--) {
    const text = userText(messages[i]);
    if (!text || text.length + directionChars > config.maxAuthorChars) continue;
    directions.unshift(text);
    if (serializedChars(output(directions)) > config.maxHistoryChars) {
      directions.shift();
      continue;
    }
    directionChars += text.length;
  }
  for (const group of [...bundled].reverse()) {
    if (group.start < floor || selected.has(group)) continue;
    selected.add(group);
    if (serializedChars(output(directions)) > config.maxHistoryChars) selected.delete(group);
  }
  // Requests retained in full history do not need a second copy in the author brief.
  const retainedText = new Set(
    [...selected].flatMap((group) => group.messages.map(userText)).filter(Boolean),
  );
  const result = output(directions.filter((text) => !retainedText.has(text)));
  return {
    messages: result,
    beforeChars: serializedChars(messages),
    afterChars: serializedChars(result),
    omittedMessages: messages.length - (result.length - 1),
    authorRequests: directions.filter((text) => !retainedText.has(text)).length,
    authorDirections: directions.filter((text) => !retainedText.has(text)),
  };
}

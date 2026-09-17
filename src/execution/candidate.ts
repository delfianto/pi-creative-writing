import { Type, type AssistantMessage, type Tool, type ToolCall } from "@earendil-works/pi-ai";
import { type WriterBeatCandidate, type WriterContinuityCandidate } from "./types.js";

const stringArray = () => Type.Array(Type.String());

export const writerSubmitBeatTool: Tool = {
  name: "writer_submit_beat",
  description:
    "Submit exactly one complete prose candidate for the active beat, with evidence for every acceptance criterion and continuity only when requested.",
  parameters: Type.Object(
    {
      location: Type.String(),
      time: Type.String({ description: "24-hour HH:MM scene time." }),
      prose: Type.String({ description: "Beat prose without the canonical callout marker." }),
      evidence: Type.Array(
        Type.Object(
          { criterion: Type.Number(), evidence: Type.String() },
          { additionalProperties: false },
        ),
      ),
      continuity: Type.Optional(
        Type.Object(
          {
            chapter_summary: Type.String(),
            summary: Type.String(),
            story_time: Type.Optional(Type.String()),
            changes: stringArray(),
            threads: Type.Object(
              { opened: stringArray(), advanced: stringArray(), resolved: stringArray() },
              { additionalProperties: false },
            ),
            entities: stringArray(),
            warnings: stringArray(),
          },
          { additionalProperties: false },
        ),
      ),
    },
    { additionalProperties: false },
  ),
  constrainedSampling: { type: "json_schema", strict: "prefer" },
};

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${field} must be an object.`);
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) throw new Error(`${field} has unsupported fields: ${extra.join(", ")}.`);
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} cannot be empty.`);
  return value.trim();
}

function strings(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    throw new Error(`${field} must be a string array.`);
  return value.map((item) => item.trim()).filter(Boolean);
}

function continuity(value: unknown): WriterContinuityCandidate | undefined {
  if (value === undefined) return undefined;
  const item = record(value, "continuity");
  exactKeys(
    item,
    ["chapter_summary", "summary", "story_time", "changes", "threads", "entities", "warnings"],
    "continuity",
  );
  const threads = record(item.threads, "continuity.threads");
  exactKeys(threads, ["opened", "advanced", "resolved"], "continuity.threads");
  return {
    chapterSummary: text(item.chapter_summary, "continuity.chapter_summary"),
    summary: text(item.summary, "continuity.summary"),
    storyTime:
      item.story_time === undefined ? undefined : text(item.story_time, "continuity.story_time"),
    changes: strings(item.changes, "continuity.changes"),
    threads: {
      opened: strings(threads.opened, "continuity.threads.opened"),
      advanced: strings(threads.advanced, "continuity.threads.advanced"),
      resolved: strings(threads.resolved, "continuity.threads.resolved"),
    },
    entities: strings(item.entities, "continuity.entities"),
    warnings: strings(item.warnings, "continuity.warnings"),
  };
}

export function parseBeatCandidate(
  response: AssistantMessage,
  criteriaCount: number,
  requireContinuity: boolean,
): WriterBeatCandidate {
  const calls = response.content.filter(
    (item): item is ToolCall => item.type === "toolCall" && item.name === writerSubmitBeatTool.name,
  );
  if (calls.length !== 1)
    throw new Error(
      `Expected exactly one ${writerSubmitBeatTool.name} call; received ${calls.length}.`,
    );
  const args = record(calls[0].arguments, writerSubmitBeatTool.name);
  exactKeys(
    args,
    ["location", "time", "prose", "evidence", "continuity"],
    writerSubmitBeatTool.name,
  );
  if (!Array.isArray(args.evidence)) throw new Error("evidence must be an array.");
  const evidence = args.evidence.map((raw, index) => {
    const item = record(raw, `evidence[${index}]`);
    exactKeys(item, ["criterion", "evidence"], `evidence[${index}]`);
    if (!Number.isSafeInteger(item.criterion) || Number(item.criterion) < 1)
      throw new Error(`evidence[${index}].criterion must be a positive integer.`);
    return {
      criterion: Number(item.criterion),
      evidence: text(item.evidence, `evidence[${index}].evidence`),
    };
  });
  const expected = Array.from({ length: criteriaCount }, (_, index) => index + 1);
  const actual = evidence.map((item) => item.criterion).sort((left, right) => left - right);
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index]))
    throw new Error(`Evidence must cover criteria 1-${criteriaCount} exactly once.`);
  const parsedContinuity = continuity(args.continuity);
  if (requireContinuity && !parsedContinuity)
    throw new Error("This project requires a continuity capsule before commit.");
  return {
    location: text(args.location, "location"),
    time: text(args.time, "time"),
    prose: text(args.prose, "prose"),
    evidence,
    continuity: parsedContinuity,
  };
}

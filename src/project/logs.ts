import { mkdir, appendFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const writerLogLevels = ["off", "errors", "attempts", "full"] as const;
export type WriterLogLevel = (typeof writerLogLevels)[number];
export const defaultWriterLogLevel: WriterLogLevel = "errors";

export function isWriterLogLevel(value: unknown): value is WriterLogLevel {
  return typeof value === "string" && (writerLogLevels as readonly string[]).includes(value);
}

const levelRank: Record<WriterLogLevel, number> = { off: 0, errors: 1, attempts: 2, full: 3 };
type NonOffLevel = Exclude<WriterLogLevel, "off">;

export function writerLogEnabled(level: WriterLogLevel, minimum: NonOffLevel): boolean {
  return levelRank[level] >= levelRank[minimum];
}

export interface WriterLogUsage {
  input?: number;
  output?: number;
  total?: number;
}

export interface WriterLogEntry {
  /** Short machine-stable event name, e.g. "stream-error", "attempt", "request". */
  event: string;
  /** "error" entries log at `errors` level; "info" entries log at `attempts` level and up. */
  severity: "error" | "info";
  fields?: Record<string, string | number | boolean | null | undefined>;
  error?: string;
  usage?: WriterLogUsage;
  /** Provider payload captured with the entry; dumped to disk at `full` level, or on error entries. */
  payload?: unknown;
}

const levelTag = { errors: "errors", attempts: "attempts", full: "full" } as const;

function sanitizeFilename(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "model"
  );
}

function formatEntry(now: Date, entry: WriterLogEntry, payloadPath?: string): string {
  const fields = Object.entries(entry.fields ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`);
  const lines = [
    `${now.toISOString()} [${entry.severity}] ${entry.event}${fields.length ? ` ${fields.join(" ")}` : ""}`,
  ];
  if (entry.error) lines.push(`  error: ${JSON.stringify(entry.error)}`);
  const usage = entry.usage;
  if (
    usage &&
    (usage.input !== undefined || usage.output !== undefined || usage.total !== undefined)
  )
    lines.push(
      `  usage: input=${usage.input ?? 0} output=${usage.output ?? 0} total=${usage.total ?? 0}`,
    );
  if (payloadPath) lines.push(`  payload: .pi/logs/requests/${path.basename(payloadPath)}`);
  return `${lines.join("\n")}\n`;
}

/**
 * Append one readable entry to the daily writer log under `<root>/.pi/logs`.
 *
 * Gating: "error" severity logs at `errors` level and up; "info" at `attempts` and up.
 * Attached payloads are dumped as pretty-printed JSON under `.pi/logs/requests` when the
 * level is `full`, or whenever the entry is an error (the failed request is the whole
 * point of error logs). Logging never throws: a logging failure must never break the
 * writer flow.
 */
export async function writeWriterLog(
  root: string,
  level: WriterLogLevel,
  entry: WriterLogEntry,
): Promise<void> {
  if (level === "off") return;
  if (entry.severity === "info" && !writerLogEnabled(level, "attempts")) return;
  const now = new Date();
  let payloadPath: string | undefined;
  try {
    const requestsDir = path.join(root, ".pi", "logs", "requests");
    if (entry.payload !== undefined && (level === "full" || entry.severity === "error")) {
      await mkdir(requestsDir, { recursive: true });
      payloadPath = path.join(
        requestsDir,
        `${now.toISOString().replace(/[:.]/g, "-")}-${levelTag[level]}-${sanitizeFilename(
          String(entry.fields?.model ?? entry.event),
        )}.json`,
      );
      await writeFile(payloadPath, JSON.stringify(entry.payload, null, 1));
    }
    await mkdir(path.join(root, ".pi", "logs"), { recursive: true });
    await appendFile(
      path.join(root, ".pi", "logs", `writer-${now.toISOString().slice(0, 10)}.log`),
      formatEntry(now, entry, payloadPath),
    );
  } catch {
    // Best effort only.
  }
}

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeWriterLog, writerLogEnabled } from "../../src/project/logs.js";

async function tempRoot(): Promise<string> {
  return fs.mkdtempSync(path.join(os.tmpdir(), "writer-logs-"));
}

function readLog(root: string): string {
  const dir = path.join(root, ".pi", "logs");
  const files = fs.readdirSync(dir).filter((name) => name.startsWith("writer-"));
  assert.equal(files.length, 1, "expected exactly one daily log file");
  return fs.readFileSync(path.join(dir, files[0]), "utf8");
}

test("log level gate ranks off < errors < attempts < full", () => {
  assert.equal(writerLogEnabled("off", "errors"), false);
  assert.equal(writerLogEnabled("errors", "errors"), true);
  assert.equal(writerLogEnabled("errors", "attempts"), false);
  assert.equal(writerLogEnabled("attempts", "attempts"), true);
  assert.equal(writerLogEnabled("full", "full"), true);
});

test("off level writes nothing", async () => {
  const root = await tempRoot();
  await writeWriterLog(root, "off", { event: "stream-error", severity: "error", error: "boom" });
  assert.equal(fs.existsSync(path.join(root, ".pi", "logs")), false);
});

test("error entries log at errors level with readable fields", async () => {
  const root = await tempRoot();
  await writeWriterLog(root, "errors", {
    event: "stream-error",
    severity: "error",
    fields: { model: "google/gemini-3.8-flash", rawStopReason: null },
    error: "Google stream ended without a finish reason",
    usage: { input: 14337, output: 0, total: 14337 },
  });
  const text = readLog(root);
  assert.match(text, /\[error\] stream-error model=google\/gemini-3\.8-flash/);
  assert.match(text, /rawStopReason=null/);
  assert.match(text, /error: "Google stream ended without a finish reason"/);
  assert.match(text, /usage: input=14337 output=0 total=14337/);
});

test("info entries require attempts level", async () => {
  const root = await tempRoot();
  await writeWriterLog(root, "errors", {
    event: "execution-attempt",
    severity: "info",
    fields: { outcome: "candidate" },
  });
  assert.equal(fs.existsSync(path.join(root, ".pi", "logs")), false);
  await writeWriterLog(root, "attempts", {
    event: "execution-attempt",
    severity: "info",
    fields: { outcome: "candidate", model: "google/gemini-3.8-flash" },
  });
  assert.match(readLog(root), /\[info\] execution-attempt outcome=candidate/);
});

test("payloads dump only at full level for info entries, and on error entries otherwise", async () => {
  const root = await tempRoot();
  const payload = { model: "gemini-3.8-flash", contents: [], config: { serviceTier: undefined } };
  await writeWriterLog(root, "attempts", {
    event: "request",
    severity: "info",
    fields: { model: "google/gemini-3.8-flash" },
    payload,
  });
  assert.equal(fs.existsSync(path.join(root, ".pi", "logs", "requests")), false);

  await writeWriterLog(root, "errors", {
    event: "stream-error",
    severity: "error",
    fields: { model: "google/gemini-3.8-flash" },
    error: "dropped",
    payload,
  });
  const dumps = fs.readdirSync(path.join(root, ".pi", "logs", "requests"));
  assert.equal(dumps.length, 1);
  const dumped = JSON.parse(
    fs.readFileSync(path.join(root, ".pi", "logs", "requests", dumps[0]), "utf8"),
  );
  assert.equal(dumped.model, "gemini-3.8-flash");
  assert.match(readLog(root), /payload: \.pi\/logs\/requests\//);

  const fullRoot = await tempRoot();
  await writeWriterLog(fullRoot, "full", {
    event: "request",
    severity: "info",
    fields: { model: "google/gemini-3.8-flash" },
    payload,
  });
  assert.equal(fs.readdirSync(path.join(fullRoot, ".pi", "logs", "requests")).length, 1);
});

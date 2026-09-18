import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { loadBeatTargetWords, loadLedger, loadSpec } from "../../src/workflow/spec.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../integration");

test("live-backend fixture has aligned sealed contracts, ledger states, lore, and budgets", async () => {
  const specPath = path.join(root, "spec", "01.1-10-Spec.md");
  const ledgerPath = path.join(root, "spec", "01.1-20-Exec.md");
  const [spec, source, ledger, writerSource, llamaSource, loreEntries] = await Promise.all([
    loadSpec(specPath, root, true),
    readFile(specPath, "utf8"),
    loadLedger(ledgerPath),
    readFile(path.join(root, "config", "writer.yaml"), "utf8"),
    readFile(path.join(root, "config", "llama.cpp.json"), "utf8"),
    readdir(path.join(root, "lore")),
    access(path.join(root, "runner.ts")),
  ]);
  assert.equal(path.relative(root, spec.target), "scenes/01-midnight-laundromat.md");
  assert.deepEqual(
    await Promise.all([0, 1, 2].map((index) => loadBeatTargetWords(specPath, index))),
    [180, 220, 190],
  );
  assert.deepEqual(ledger.states, ["pending", "pending", "pending"]);
  assert.equal([...source.matchAll(/^### Beat \d+:/gm)].length, ledger.states.length);
  const referencedLore = new Set(
    [...source.matchAll(/\[\[([^\]|]+)/g)].map((match) => `${match[1]}.md`),
  );
  assert.deepEqual([...referencedLore].sort(), loreEntries.sort());

  const writer = parse(writerSource) as Record<string, Record<string, unknown>>;
  assert.equal(writer.spec.validator, "__STORY_SPEC_VALIDATOR__");
  assert.equal(writer.execution.max_estimated_input_tokens, 9_000);
  assert.equal(writer.execution.repair_attempts, 1);
  const llama = JSON.parse(llamaSource) as Record<string, unknown>;
  assert.ok(
    Number.isSafeInteger(llama.thinkingBudgetTokens) && Number(llama.thinkingBudgetTokens) >= 0,
  );
  assert.ok(
    Number.isSafeInteger(llama.contextWindow) &&
      Number(llama.contextWindow) > Number(llama.maxTokens),
  );
  assert.ok(
    Number.isSafeInteger(llama.maxTokens) &&
      Number(llama.maxTokens) >= Number(writer.execution.max_output_tokens),
  );
});

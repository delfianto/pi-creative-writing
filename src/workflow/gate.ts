import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { parse } from "yaml";
import { artifactPath } from "../project/artifacts.js";
import { loadConfig } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import {
  ledgerAcceptanceCoversSpec,
  ledgerPathFor,
  loadLedger,
  loadLedgerBeatCheckpoint,
  loadSpec,
  loadSpecAcceptanceCriteria,
  loadSpecBeatContracts,
} from "./spec.js";
import { readOptional, updateMetadata, writeAtomic } from "./history.js";

export interface GateInput {
  manuscript_sha256: string;
  reviewer: string;
  model: string;
  rulesets: { path: string; sha256: string }[];
  verdict: "pass" | "fail";
  report: string;
}

async function fileDigest(pathname: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(pathname))
    .digest("hex");
}

function projectPath(root: string, value: string): string {
  const resolved = path.resolve(root, value);
  const relative = path.relative(path.resolve(root), resolved);
  if (
    !value.trim() ||
    path.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`)
  )
    throw new Error("Gate ruleset paths must stay within the project.");
  return resolved;
}

async function selected(root: string) {
  const state = await loadSessionState(root);
  if (!state.activeSpec) throw new Error("No active spec.");
  if (state.correction || state.polish)
    throw new Error("Finish the open correction or polish before quality review/finalization.");
  const config = await loadConfig(root);
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat !== null)
    throw new Error("Every beat must pass before quality review/finalization.");
  return { spec, ledger };
}

async function verifyRules(root: string, rulesets: GateInput["rulesets"]): Promise<void> {
  if (!Array.isArray(rulesets) || !rulesets.length)
    throw new Error("Quality review requires identified rulesets.");
  for (const ruleset of rulesets) {
    if (
      !ruleset ||
      typeof ruleset.path !== "string" ||
      typeof ruleset.sha256 !== "string" ||
      (await fileDigest(projectPath(root, ruleset.path))) !== ruleset.sha256
    )
      throw new Error("Quality gate ruleset digest is stale or invalid.");
  }
}

/** Records supplied independent-review evidence; does not impersonate or invoke a reviewer. */
export async function recordGate(root: string, input: GateInput): Promise<string> {
  const { spec, ledger } = await selected(root);
  if (
    !input.reviewer.trim() ||
    !input.model.trim() ||
    !input.report.trim() ||
    !["pass", "fail"].includes(input.verdict)
  )
    throw new Error("Quality review requires reviewer, model, report, and pass/fail verdict.");
  if ((await fileDigest(spec.target)) !== input.manuscript_sha256)
    throw new Error("Quality gate manuscript digest is stale.");
  await verifyRules(root, input.rulesets);
  const pathname = artifactPath(spec.path, "gate");
  const previous = await readOptional(pathname);
  const id = `Gate-${randomUUID()}`;
  const metadata = {
    spec: path.basename(spec.path),
    exec: path.basename(ledger.path),
    target: path.relative(root, spec.target),
    reviewed: new Date().toISOString(),
    status: input.verdict === "pass" ? "resolved" : "open",
    verdict: input.verdict,
    manuscript_sha256: input.manuscript_sha256,
    spec_sha256: await fileDigest(spec.path),
    reviewer: input.reviewer,
    model: input.model,
    rulesets: input.rulesets,
  };
  const payload = JSON.stringify({ ...metadata, report: input.report }, null, 2);
  const fence = "~".repeat(
    Math.max(3, ...[...payload.matchAll(/~+/g)].map((match) => match[0].length + 1)),
  );
  await writeAtomic(
    pathname,
    updateMetadata(
      `${previous.trimEnd()}\n\n## ${id}\n\n${fence}json\n${payload}\n${fence}\n`,
      metadata,
    ),
  );
  await writeAtomic(
    ledger.path,
    updateMetadata(await readFile(ledger.path, "utf8"), { status: "reviewing", active_beat: null }),
  );
  return path.relative(root, pathname);
}

export async function assertCurrentGate(root: string, spec: string, target: string): Promise<void> {
  const source = await readOptional(artifactPath(spec, "gate"));
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source);
  const data = match ? parse(match[1]) : null;
  if (
    !data ||
    data.status !== "resolved" ||
    data.verdict !== "pass" ||
    !data.reviewer ||
    !data.model ||
    data.manuscript_sha256 !== (await fileDigest(target)) ||
    data.spec_sha256 !== (await fileDigest(spec))
  )
    throw new Error(
      "A current passing quality gate is required; review the current manuscript and spec.",
    );
  await verifyRules(root, data.rulesets);
}

export interface FinalEvidence {
  criterion: string;
  evidence: string;
}

export async function finalizeExecution(root: string, evidence: FinalEvidence[]): Promise<void> {
  const { spec, ledger } = await selected(root);
  await assertCurrentGate(root, spec.path, spec.target);
  if ((await loadSpecBeatContracts(spec.path)).length !== ledger.states.length)
    throw new Error("Execution ledger must contain every sealed beat.");
  for (let beat = 0; beat < ledger.states.length; beat++) {
    const checkpoint = await loadLedgerBeatCheckpoint(ledger.path, beat);
    const criteria = await loadSpecAcceptanceCriteria(spec.path, beat);
    if (
      !checkpoint.passingValidation ||
      !checkpoint.completeEvidence ||
      !ledgerAcceptanceCoversSpec(criteria, checkpoint.criteria)
    )
      throw new Error(
        `Beat ${beat + 1} lacks verified acceptance evidence preserving the sealed spec criteria.`,
      );
  }
  const source = await readFile(ledger.path, "utf8");
  const finalBlock =
    /^## Final Verification\s*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(source)?.[1] ?? "";
  const criteria = [...finalBlock.matchAll(/^- \[[ x]\] (.+)$/gim)].map((match) => match[1].trim());
  if (
    criteria.length !== evidence.length ||
    criteria.some(
      (criterion, index) =>
        criterion !== evidence[index].criterion || !evidence[index].evidence.trim(),
    )
  )
    throw new Error("Final evidence must match every Exec Final Verification criterion in order.");
  const section = `## Final Verification\n\n${evidence.map((item) => `- [x] ${item.criterion}\n  - Evidence: ${item.evidence.replace(/\s+/g, " ").trim()}`).join("\n")}\n\n`;
  const matcher = /^## Final Verification\s*\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/m;
  const updated = matcher.test(source)
    ? source.replace(matcher, () => section)
    : `${source.trimEnd()}\n\n${section}`;
  await writeAtomic(
    ledger.path,
    updateMetadata(updated, {
      status: "complete",
      active_beat: null,
      updated: new Date().toISOString(),
    }),
  );
}

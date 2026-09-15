import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { defaultBeatCalloutGrammar, findBeatSpans, type BeatCalloutGrammar } from "./markers.js";
import { WriterError } from "../shared/errors.js";

export interface BeatValidationResult {
  ok: boolean;
  status: "pass" | "warning" | "fail";
  word_count: number;
  target_words: number;
  warnings: string[];
  errors: string[];
}

function run(
  command: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export async function validateBeat(options: {
  root: string;
  validator: string | null;
  target: string;
  beatIndex: number;
  targetWords: number;
  existingBeats?: number;
  grammar?: BeatCalloutGrammar;
}): Promise<BeatValidationResult> {
  if (!options.validator)
    throw new WriterError(
      "spec.validator is not configured. Set it to story-spec/scripts/validate_beat.py in .pi/writer.yaml.",
    );
  const grammar = options.grammar ?? defaultBeatCalloutGrammar;
  const manuscript = await readFile(options.target, "utf8");
  findBeatSpans(manuscript, grammar);
  const validator = path.resolve(options.root, options.validator);
  const result = await run("python3", [
    validator,
    "--target",
    options.target,
    "--beat",
    String(options.beatIndex + 1),
    "--target-words",
    String(options.targetWords),
    // Embedded `=` avoids argparse misreading a `-`-leading separator (e.g. "-" or "->") as a flag.
    `--callout-type=${grammar.type}`,
    `--separator=${grammar.separator}`,
    ...(options.existingBeats === undefined
      ? []
      : ["--existing-beats", String(options.existingBeats)]),
  ]);
  let payload: BeatValidationResult;
  try {
    payload = JSON.parse(result.stdout) as BeatValidationResult;
  } catch {
    throw new WriterError(
      `story-spec validator returned invalid JSON: ${result.stderr || result.stdout}`,
    );
  }
  if (result.code !== 0 && payload.ok)
    throw new WriterError(`story-spec validator exited ${result.code}: ${result.stderr}`);
  return payload;
}

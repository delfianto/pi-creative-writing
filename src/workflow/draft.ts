import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { MalformedBeatMarkersError, WriterError } from "../shared/errors.js";
import {
  containsBeatMarker,
  defaultBeatCalloutGrammar,
  findBeatSpans,
  type BeatCalloutGrammar,
} from "./markers.js";
import { loadSessionState } from "../project/session.js";
import { recordCorrectionWrite } from "./correction.js";
import { staleGate, writeAtomic } from "./history.js";
import { loadLedger, ledgerPathFor, invalidateBeatVerification } from "./spec.js";

export interface BeatCallout {
  location: string;
  time: string;
}

function formatCallout(value: BeatCallout, grammar: BeatCalloutGrammar): string {
  const location = value.location.trim();
  if (!location || /[\r\n]/.test(location))
    throw new WriterError("Beat location must be non-empty and cannot contain newlines.");
  if (location.includes(grammar.separator.trim()))
    throw new WriterError(
      `Beat location cannot contain the configured separator (${JSON.stringify(grammar.separator)}).`,
    );
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time))
    throw new WriterError("Beat time must use 24-hour HH:MM format.");
  return `> [!${grammar.type}] ${location}${grammar.separator}${value.time}`;
}

function assertMarkerOrder(
  manuscript: string,
  beatIndex: number,
  grammar: BeatCalloutGrammar,
): void {
  const actual = [...findBeatSpans(manuscript, grammar).keys()];
  const expected = Array.from({ length: beatIndex }, (_, index) => index + 1);
  if (
    actual.length !== expected.length ||
    actual.some((number, index) => number !== expected[index])
  ) {
    throw new MalformedBeatMarkersError(
      `Before drafting Beat ${beatIndex + 1}, the manuscript must contain only ordered callouts for earlier beats.`,
    );
  }
}

export async function replaceActiveBeat(
  root: string,
  target: string,
  beatIndex: number,
  prose: string,
  callout: BeatCallout,
  template?: string | null,
  grammar: BeatCalloutGrammar = defaultBeatCalloutGrammar,
): Promise<void> {
  if (!prose.trim()) throw new WriterError("Active beat prose cannot be empty.");
  if (containsBeatMarker(prose))
    throw new WriterError(
      "Pass prose only; writer_replace_active_beat owns the story-spec callout marker.",
    );
  const number = beatIndex + 1;
  const marker = formatCallout(callout, grammar);
  const projectRoot = path.resolve(root);
  const targetPath = path.resolve(target);
  const relative = path.relative(projectRoot, targetPath);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new WriterError("The manuscript target must stay within the project directory.");
  let manuscript = "";
  try {
    manuscript = await readFile(targetPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (template) {
      const templatePath = path.resolve(projectRoot, template);
      const templateRelative = path.relative(projectRoot, templatePath);
      if (
        templateRelative === ".." ||
        templateRelative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(templateRelative)
      )
        throw new WriterError("The manuscript template must stay within the project directory.");
      try {
        manuscript = await readFile(templatePath, "utf8");
      } catch (templateError) {
        if ((templateError as NodeJS.ErrnoException).code === "ENOENT")
          throw new WriterError(`Configured manuscript template does not exist: ${template}.`);
        throw templateError;
      }
    }
  }
  const spans = findBeatSpans(manuscript, grammar);
  const beforeSource = manuscript;
  const session = await loadSessionState(root);
  const correction =
    session.correction?.beat === number && session.correction.spec === session.activeSpec;
  const current = spans.get(number);
  const later = [...spans.keys()].find((beat) => beat > number);
  const ledger = session.activeSpec
    ? await loadLedger(ledgerPathFor(path.resolve(root, session.activeSpec)))
    : null;
  const inheritedLater =
    ledger &&
    [...spans.keys()]
      .filter((beat) => beat > number)
      .every((beat) => ledger.states[beat - 1] === "passed");
  if (later && !correction && !inheritedLater)
    throw new MalformedBeatMarkersError(
      `Cannot replace Beat ${number}; Beat ${later} already exists.`,
    );
  if (current) {
    if (correction && current.callout !== marker)
      throw new WriterError("A same-version correction must preserve the canonical beat callout.");
    const before = manuscript.slice(0, current.start);
    const after = manuscript.slice(current.end);
    assertMarkerOrder(before, beatIndex, grammar);
    manuscript = `${before}${marker}\n\n${prose.trim()}${after ? "\n\n" : ""}${after}`;
  } else {
    assertMarkerOrder(manuscript, beatIndex, grammar);
    const separator = manuscript && !manuscript.endsWith("\n") ? "\n\n" : manuscript ? "\n" : "";
    manuscript = `${manuscript}${separator}${marker}\n\n${prose.trim()}\n`;
  }
  const observed = findBeatSpans(manuscript, grammar).get(number);
  if (
    !observed ||
    observed.prose !== prose.trim() ||
    observed.location !== callout.location.trim() ||
    observed.time !== callout.time
  )
    throw new WriterError(`Could not verify the persisted Beat ${number} prose and callout.`);
  await mkdir(path.dirname(targetPath), { recursive: true });
  if (correction && ledger) await invalidateBeatVerification(ledger.path, beatIndex);
  if (session.activeSpec) await staleGate(path.resolve(root, session.activeSpec));
  await recordCorrectionWrite(root, targetPath, beforeSource, manuscript, "prepared");
  await writeAtomic(targetPath, manuscript);
  await recordCorrectionWrite(root, targetPath, beforeSource, manuscript, "applied");
}

import { readFile, writeFile } from "node:fs/promises";
import { MalformedBeatMarkersError, WriterError } from "../shared/errors.js";
import { containsBeatMarker, findBeatSpans } from "./markers.js";

export interface BeatCallout {
  location: string;
  time: string;
}

function formatCallout(beat: number, value: BeatCallout): string {
  const location = value.location.trim();
  if (!location || location.includes(",") || /[\r\n]/.test(location))
    throw new WriterError("Beat location must be non-empty and cannot contain commas or newlines.");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time))
    throw new WriterError("Beat time must use 24-hour HH:MM format.");
  return `> [!tip] Beat ${beat} — ${location}, ${value.time}`;
}

function assertMarkerOrder(manuscript: string, beatIndex: number): void {
  const actual = [...findBeatSpans(manuscript).keys()];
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
  target: string,
  beatIndex: number,
  prose: string,
  callout: BeatCallout,
): Promise<void> {
  if (!prose.trim()) throw new WriterError("Active beat prose cannot be empty.");
  if (containsBeatMarker(prose))
    throw new WriterError(
      "Pass prose only; writer_replace_active_beat owns the story-spec callout marker.",
    );
  const number = beatIndex + 1;
  const marker = formatCallout(number, callout);
  let manuscript = "";
  try {
    manuscript = await readFile(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const spans = findBeatSpans(manuscript);
  const current = spans.get(number);
  const later = [...spans.keys()].find((beat) => beat > number);
  if (later)
    throw new MalformedBeatMarkersError(
      `Cannot replace Beat ${number}; Beat ${later} already exists.`,
    );
  if (current) {
    const before = manuscript.slice(0, current.start);
    const after = manuscript.slice(current.end);
    assertMarkerOrder(before, beatIndex);
    manuscript = `${before}${marker}\n\n${prose.trim()}${after}`;
  } else {
    assertMarkerOrder(manuscript, beatIndex);
    const separator = manuscript && !manuscript.endsWith("\n") ? "\n\n" : manuscript ? "\n" : "";
    manuscript = `${manuscript}${separator}${marker}\n\n${prose.trim()}\n`;
  }
  const observed = findBeatSpans(manuscript).get(number);
  if (
    !observed ||
    observed.prose !== prose.trim() ||
    observed.location !== callout.location.trim() ||
    observed.time !== callout.time
  )
    throw new WriterError(`Could not verify the persisted Beat ${number} prose and callout.`);
  await writeFile(target, manuscript, "utf8");
}

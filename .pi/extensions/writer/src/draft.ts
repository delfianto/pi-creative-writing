import { readFile, writeFile } from "node:fs/promises";
import { MalformedBeatMarkersError, WriterError } from "./errors.js";
import { findBeatSpans } from "./markers.js";

const marker = /<!--\s*story-spec:beat=(\d+):(start|end)\s*-->/g;

function assertMarkerOrder(manuscript: string, beatIndex: number): void {
  const actual = [...manuscript.matchAll(marker)].map((match) => [Number(match[1]), match[2]]);
  const expected = Array.from({ length: beatIndex }, (_, index) => [
    index + 1,
    "start",
    index + 1,
    "end",
  ]).flatMap((entry) => [entry.slice(0, 2), entry.slice(2)]);
  if (
    actual.length !== expected.length ||
    actual.some(
      (entry, index) => entry[0] !== expected[index][0] || entry[1] !== expected[index][1],
    )
  ) {
    throw new MalformedBeatMarkersError(
      `Before drafting Beat ${beatIndex + 1}, the manuscript must contain only complete ordered markers for earlier beats.`,
    );
  }
}

export async function replaceActiveBeat(
  target: string,
  beatIndex: number,
  prose: string,
): Promise<void> {
  if (!prose.trim()) throw new WriterError("Active beat prose cannot be empty.");
  if (marker.test(prose))
    throw new WriterError(
      "Pass prose only; writer_replace_active_beat owns the story-spec markers.",
    );
  marker.lastIndex = 0;
  let manuscript = "";
  try {
    manuscript = await readFile(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const spans = findBeatSpans(manuscript);
  const number = beatIndex + 1;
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
    manuscript = `${before}<!-- story-spec:beat=${number}:start -->\n${prose.trim()}\n<!-- story-spec:beat=${number}:end -->${after}`;
  } else {
    assertMarkerOrder(manuscript, beatIndex);
    const separator = manuscript && !manuscript.endsWith("\n") ? "\n\n" : manuscript ? "\n" : "";
    manuscript = `${manuscript}${separator}<!-- story-spec:beat=${number}:start -->\n${prose.trim()}\n<!-- story-spec:beat=${number}:end -->\n`;
  }
  const observed = findBeatSpans(manuscript).get(number);
  if (!observed || observed.prose !== prose.trim())
    throw new WriterError(`Could not verify the persisted Beat ${number} prose.`);
  await writeFile(target, manuscript, "utf8");
}

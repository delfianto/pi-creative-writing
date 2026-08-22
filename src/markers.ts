import { MalformedBeatMarkersError } from "./errors.js";

export interface BeatSpan {
  start: number;
  end: number;
  prose: string;
}

const marker = /<!--\s*story-spec:beat=(\d+):(start|end)\s*-->/g;

export function findBeatSpans(manuscript: string): Map<number, BeatSpan> {
  const open = new Map<number, { start: number; contentStart: number }>();
  const spans = new Map<number, BeatSpan>();
  for (const match of manuscript.matchAll(marker)) {
    const beat = Number(match[1]);
    const kind = match[2];
    const index = match.index ?? 0;
    if (kind === "start") {
      if (open.size > 0 || spans.has(beat) || open.has(beat))
        throw new MalformedBeatMarkersError(`Beat ${beat} has a duplicate or nested start marker.`);
      open.set(beat, { start: index, contentStart: index + match[0].length });
      continue;
    }
    const start = open.get(beat);
    if (!start)
      throw new MalformedBeatMarkersError(
        `Beat ${beat} has an end marker without a matching start marker.`,
      );
    spans.set(beat, {
      start: start.start,
      end: index + match[0].length,
      prose: manuscript.slice(start.contentStart, index).trim(),
    });
    open.delete(beat);
  }
  if (open.size > 0)
    throw new MalformedBeatMarkersError(
      `Beat ${[...open.keys()].join(", ")} has a start marker without an end marker.`,
    );
  return spans;
}

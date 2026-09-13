import { MalformedBeatMarkersError } from "../shared/errors.js";

export interface BeatSpan {
  start: number;
  contentStart: number;
  end: number;
  prose: string;
  location: string;
  time: string;
  callout: string;
}

const canonicalCallout =
  /^>\s*\[!tip\]\s+Beat\s+(\d+)\s+—\s+([^,\r\n]+),\s+((?:[01]\d|2[0-3]):[0-5]\d)\s*$/;
const calloutMarker = new RegExp(canonicalCallout.source, "gm");
const beatCalloutLine = /^>\s*\[[^\]\r\n]+\]\s+Beat\b[^\r\n]*$/im;
const beatCalloutCandidates = new RegExp(beatCalloutLine.source, "gim");
const legacyMarker = /<!--\s*story-spec:beat=\d+:(?:start|end)\s*-->/i;

export function containsBeatMarker(value: string): boolean {
  return legacyMarker.test(value) || beatCalloutLine.test(value);
}

export function findBeatSpans(manuscript: string): Map<number, BeatSpan> {
  if (legacyMarker.test(manuscript))
    throw new MalformedBeatMarkersError(
      "Legacy HTML beat markers are not supported. Use canonical Obsidian beat callouts.",
    );

  for (const candidate of manuscript.matchAll(beatCalloutCandidates)) {
    if (!canonicalCallout.test(candidate[0]))
      throw new MalformedBeatMarkersError(
        `Malformed beat callout: ${candidate[0]}. Expected "> [!tip] Beat N — Location, HH:MM".`,
      );
  }

  const matches = [...manuscript.matchAll(calloutMarker)];
  const spans = new Map<number, BeatSpan>();
  for (const [index, match] of matches.entries()) {
    const beat = Number(match[1]);
    if (spans.has(beat))
      throw new MalformedBeatMarkersError(`Beat ${beat} has a duplicate callout marker.`);
    const start = match.index ?? 0;
    const contentStart = start + match[0].length;
    const end = matches[index + 1]?.index ?? manuscript.length;
    spans.set(beat, {
      start,
      contentStart,
      end,
      prose: manuscript.slice(contentStart, end).trim(),
      location: match[2].trim(),
      time: match[3],
      callout: match[0].trimEnd(),
    });
  }
  return spans;
}

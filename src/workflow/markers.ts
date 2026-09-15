import { MalformedBeatMarkersError } from "../shared/errors.js";
import type { WriterConfig } from "../project/config.js";

export interface BeatSpan {
  start: number;
  contentStart: number;
  end: number;
  prose: string;
  location: string;
  time: string;
  callout: string;
}

/**
 * The beat callout grammar is project-configurable (`spec.callout_type`,
 * `spec.callout_separator` in `.pi/writer.yaml`) because it must match exactly what the
 * `story-spec` skill's standalone validator is told to expect for the same project. Deriving
 * both sides from one config value, instead of hardcoding the grammar independently in each
 * consumer, is what keeps them from drifting apart.
 */
export interface BeatCalloutGrammar {
  type: string;
  /** Inserted verbatim between location and time; include any desired spacing in the value
   * itself (e.g. ", " for a comma with no leading space, " — " for a spaced em dash). */
  separator: string;
}

export const defaultBeatCalloutGrammar: BeatCalloutGrammar = { type: "tip", separator: ", " };

export function beatCalloutGrammar(config: WriterConfig): BeatCalloutGrammar {
  return { type: config.spec.calloutType, separator: config.spec.calloutSeparator };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function canonicalCalloutPattern(grammar: BeatCalloutGrammar): RegExp {
  const type = escapeRegExp(grammar.type);
  const separator = escapeRegExp(grammar.separator);
  return new RegExp(`^>\\s*\\[!${type}\\]\\s+(.+)${separator}((?:[01]\\d|2[0-3]):[0-5]\\d)\\s*$`);
}

const calloutLine = /^>\s*\[[^\]\r\n]+\][^\r\n]*$/im;
const calloutCandidates = new RegExp(calloutLine.source, "gim");
const legacyMarker = /<!--\s*story-spec:beat=\d+:(?:start|end)\s*-->/i;

export function containsBeatMarker(value: string): boolean {
  return legacyMarker.test(value) || calloutLine.test(value);
}

export function findBeatSpans(
  manuscript: string,
  grammar: BeatCalloutGrammar = defaultBeatCalloutGrammar,
): Map<number, BeatSpan> {
  if (legacyMarker.test(manuscript))
    throw new MalformedBeatMarkersError(
      "Legacy HTML beat markers are not supported. Use canonical Obsidian beat callouts.",
    );

  const canonicalCallout = canonicalCalloutPattern(grammar);
  const calloutMarker = new RegExp(canonicalCallout.source, "gm");

  for (const candidate of manuscript.matchAll(calloutCandidates)) {
    if (!canonicalCallout.test(candidate[0]))
      throw new MalformedBeatMarkersError(
        `Malformed beat callout: ${candidate[0]}. Expected "> [!${grammar.type}] Location${grammar.separator}HH:MM".`,
      );
  }

  const matches = [...manuscript.matchAll(calloutMarker)];
  const spans = new Map<number, BeatSpan>();
  for (const [index, match] of matches.entries()) {
    const beat = index + 1;
    const start = match.index ?? 0;
    const contentStart = start + match[0].length;
    const end = matches[index + 1]?.index ?? manuscript.length;
    spans.set(beat, {
      start,
      contentStart,
      end,
      prose: manuscript.slice(contentStart, end).trim(),
      location: match[1].trim(),
      time: match[2],
      callout: match[0].trimEnd(),
    });
  }
  return spans;
}

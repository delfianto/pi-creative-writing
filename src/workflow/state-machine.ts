import { IllegalBeatTransitionError } from "../shared/errors.js";

export type BeatState = "pending" | "drafting" | "validating" | "passed" | "blocked";

const transitions: Readonly<Record<BeatState, readonly BeatState[]>> = {
  pending: ["drafting"],
  drafting: ["validating"],
  validating: ["passed", "blocked"],
  passed: [],
  blocked: ["validating"],
};

export function transitionBeat(from: BeatState, to: BeatState): BeatState {
  if (!transitions[from].includes(to))
    throw new IllegalBeatTransitionError(`Cannot transition beat from ${from} to ${to}.`);
  return to;
}

export function activeBeatIndex(states: readonly BeatState[]): number | null {
  const index = states.findIndex((state) => state !== "passed");
  return index === -1 ? null : index;
}

export function assertActiveBeat(states: readonly BeatState[], index: number): void {
  const active = activeBeatIndex(states);
  if (active !== index)
    throw new IllegalBeatTransitionError(
      `Beat ${index + 1} cannot execute; Beat ${active === null ? "none" : active + 1} is active.`,
    );
}

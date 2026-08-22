import { type ContextOperation, type WriterMode } from "../project/config.js";
import { type BeatState } from "../workflow/state-machine.js";

export function resolveOperation(mode: WriterMode, beatState: BeatState): ContextOperation {
  if (beatState === "validating") return "validate";
  if (mode === "spec" || mode === "brainstorm" || mode === "lore") return "spec";
  if (mode === "critique") return "review";
  return "draft";
}

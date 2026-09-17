import { type WriterMode } from "../project/config.js";
import { type WriterSessionState } from "../project/session.js";
import { storySpecLabel } from "../project/artifacts.js";

export function writerStatusLabel(
  state: WriterSessionState,
  defaultMode: WriterMode,
  ready = false,
): string {
  const parts = [
    ready ? "Writer ✓" : "Writer",
    `Spec: ${state.activeSpec ? storySpecLabel(state.activeSpec) : "none"}`,
    `Mode: ${state.mode ?? defaultMode}`,
  ];
  if (state.activePreset) parts.push(`Preset: ${state.activePreset}`);
  if (state.polish) parts.push(`Polish: Beat ${state.polish.beat}`);
  if (state.lineEdit)
    parts.push(
      state.lineEdit.currentBeat
        ? `Line edit: Beat ${state.lineEdit.currentBeat}`
        : "Line edit: scene",
    );
  return parts.join(" · ");
}

import { type WriterMode } from "./config.js";
import { type WriterSessionState } from "./session-state.js";

export function writerStatusLabel(state: WriterSessionState, defaultMode: WriterMode): string {
  const parts = [
    "Writer",
    `Spec: ${state.activeSpec ?? "none"}`,
    `Mode: ${state.mode ?? defaultMode}`,
  ];
  if (state.activePreset) parts.push(`Preset: ${state.activePreset}`);
  return parts.join(" · ");
}

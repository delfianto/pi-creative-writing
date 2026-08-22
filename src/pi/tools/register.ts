import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterReadTools } from "./read.js";
import { registerWriterWriteTools } from "./write.js";

export function registerWriterTools(pi: ExtensionAPI): void {
  registerWriterReadTools(pi);
  registerWriterWriteTools(pi);
}

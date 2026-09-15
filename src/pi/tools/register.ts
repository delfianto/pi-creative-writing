import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterReadTools } from "./read.js";
import { registerWriterTransactionTool } from "./transaction.js";
import { registerWriterWriteTools } from "./write.js";
import { registerGateTools } from "./gate.js";

export function registerWriterTools(pi: ExtensionAPI): void {
  registerWriterReadTools(pi);
  registerWriterTransactionTool(pi);
  registerWriterWriteTools(pi);
  registerGateTools(pi);
}

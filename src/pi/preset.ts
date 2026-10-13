import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type WriterPreset,
  type WriterThinkingLevel,
} from "../project/config.js";

type PresetModelContext = Pick<ExtensionContext, "model" | "modelRegistry">;

export async function applyPresetModel(
  pi: Pick<ExtensionAPI, "setModel" | "setThinkingLevel">,
  ctx: PresetModelContext,
  presetName: string,
  preset: WriterPreset | undefined,
  defaultThinkingLevel: WriterThinkingLevel,
): Promise<void> {
  const configuredModel = preset?.model;
  if (configuredModel) {
    const separator = configuredModel.indexOf("/");
    if (separator < 1 || separator === configuredModel.length - 1)
      throw new Error(`Preset ${presetName} model must use provider/model format.`);
    const provider = configuredModel.slice(0, separator);
    const modelId = configuredModel.slice(separator + 1);
    const model = ctx.modelRegistry.find(provider, modelId);
    if (!model) throw new Error(`Preset ${presetName} model is unavailable: ${configuredModel}`);
    const alreadySelected = ctx.model?.provider === model.provider && ctx.model.id === model.id;
    if (!alreadySelected && !(await pi.setModel(model)))
      throw new Error(`Pi could not activate ${configuredModel}; check provider authentication.`);
  }
  pi.setThinkingLevel(preset?.thinkingLevel ?? defaultThinkingLevel);
}

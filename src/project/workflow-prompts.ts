import defaults from "./workflow-prompts.defaults.json" with { type: "json" };
import { WriterConfigError } from "../shared/errors.js";

export type WorkflowPromptName = keyof typeof defaults;
export type WorkflowPrompts = Record<WorkflowPromptName, string>;
type Variables = { spec: string; beat?: number; instruction?: string };

const variables: Record<WorkflowPromptName, readonly (keyof Variables)[]> = {
  execute_next: ["spec", "beat"],
  execute_all: ["spec", "beat"],
  beat_edit: ["spec", "beat", "instruction"],
  correction: ["spec", "beat", "instruction"],
  polish: ["spec", "beat", "instruction"],
  line_edit: ["spec", "instruction"],
};

export const defaultWorkflowPrompts = Object.fromEntries(
  Object.entries(defaults).map(([name, lines]) => [name, lines.join("\n")]),
) as WorkflowPrompts;

export function parseWorkflowPrompts(value: unknown): WorkflowPrompts {
  if (value === undefined) return { ...defaultWorkflowPrompts };
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WriterConfigError("workflow_prompts must be a mapping.");
  const result = { ...defaultWorkflowPrompts };
  for (const [key, template] of Object.entries(value)) {
    if (!Object.hasOwn(defaultWorkflowPrompts, key))
      throw new WriterConfigError(`workflow_prompts has unknown workflow: ${key}.`);
    if (typeof template !== "string" || !template.trim())
      throw new WriterConfigError(`workflow_prompts.${key} must be a non-empty string.`);
    const name = key as WorkflowPromptName;
    for (const match of template.matchAll(/\{\{([^{}]*)\}\}/g)) {
      if (!variables[name].includes(match[1].trim() as keyof Variables))
        throw new WriterConfigError(
          `workflow_prompts.${key} has unknown placeholder: ${match[0]}.`,
        );
    }
    if (/[{}]{2}/.test(template.replace(/\{\{([^{}]*)\}\}/g, "")))
      throw new WriterConfigError(`workflow_prompts.${key} has malformed placeholders.`);
    for (const variable of variables[name]) {
      if (![...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].some((match) => match[1] === variable))
        throw new WriterConfigError(`workflow_prompts.${key} requires {{${variable}}}.`);
    }
    result[name] = template;
  }
  return result;
}

export function renderWorkflowPrompt(
  prompts: WorkflowPrompts,
  name: WorkflowPromptName,
  values: Variables,
): string {
  return prompts[name].replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, key: keyof Variables) => {
    const value = values[key];
    if (value === undefined)
      throw new WriterConfigError(`workflow_prompts.${name} is missing a value for {{${key}}}.`);
    return String(value);
  });
}

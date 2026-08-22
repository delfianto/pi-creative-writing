import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type BuildSystemPromptOptions,
  formatSkillsForPrompt,
} from "@earendil-works/pi-coding-agent";

export async function readPromptAsset(root: string, pathname: string | undefined): Promise<string> {
  return pathname ? readFile(path.resolve(root, pathname), "utf8") : "";
}

function uniqueSections(sections: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  return sections.flatMap((section) => {
    const normalized = section?.trim();
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    return [normalized];
  });
}

export function buildReplacedSystemPrompt(
  replacement: string,
  writerAppend: string,
  options: BuildSystemPromptOptions,
): string {
  let prompt = replacement.trim();
  for (const section of uniqueSections([options.appendSystemPrompt, writerAppend]))
    prompt += `\n\n${section}`;
  if (options.contextFiles?.length) {
    prompt += "\n\n<project_context>\n\nProject-specific instructions and guidelines:\n\n";
    for (const file of options.contextFiles)
      prompt += `<project_instructions path="${file.path}">\n${file.content}\n</project_instructions>\n\n`;
    prompt += "</project_context>\n";
  }
  if ((!options.selectedTools || options.selectedTools.includes("read")) && options.skills?.length)
    prompt += formatSkillsForPrompt(options.skills);
  prompt += `\nCurrent working directory: ${options.cwd.replace(/\\/g, "/")}\n`;
  return prompt;
}

export function appendSystemInstruction(systemPrompt: string, instruction: string): string {
  const normalized = instruction.trim();
  if (!normalized || systemPrompt.includes(normalized)) return systemPrompt;
  return `${systemPrompt}\n\n${normalized}`;
}

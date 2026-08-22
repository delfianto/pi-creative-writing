import { access, stat } from "node:fs/promises";
import path from "node:path";
import { type WriterConfig } from "./config.js";
import { WorkspaceError } from "../shared/errors.js";

export interface Workspace {
  root: string;
  config: WriterConfig;
}

export async function loadWorkspace(root: string, config: WriterConfig): Promise<Workspace> {
  for (const [name, relative] of Object.entries(config.paths)) {
    try {
      if (!(await stat(path.resolve(root, relative))).isDirectory())
        throw new Error("not a directory");
    } catch {
      throw new WorkspaceError(`Configured ${name} directory does not exist: ${relative}`);
    }
  }
  await access(path.join(root, ".pi"));
  return { root, config };
}

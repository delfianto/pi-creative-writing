import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { type TimelineBootstrapManifest } from "./types.js";

const manifestPath = (root: string) => path.join(root, ".writer", "timeline-init.json");

async function atomicJson(pathname: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(pathname), { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, pathname);
}

export async function loadTimelineBootstrapManifest(
  root: string,
): Promise<TimelineBootstrapManifest | null> {
  try {
    return JSON.parse(await readFile(manifestPath(root), "utf8")) as TimelineBootstrapManifest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function saveTimelineBootstrapManifest(
  root: string,
  manifest: TimelineBootstrapManifest,
): Promise<void> {
  manifest.updatedAt = new Date().toISOString();
  await atomicJson(manifestPath(root), manifest);
}

export async function cancelTimelineBootstrap(root: string): Promise<void> {
  const manifest = await loadTimelineBootstrapManifest(root);
  if (!manifest || manifest.status === "complete") return;
  manifest.status = "cancelled";
  manifest.chapters.forEach((chapter) => {
    if (chapter.status === "processing") chapter.status = "pending";
  });
  await saveTimelineBootstrapManifest(root, manifest);
}

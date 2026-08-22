import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { type TimelineInitManifest } from "./bootstrap-types.js";

const manifestPath = (root: string) => path.join(root, ".writer", "timeline-init.json");

async function atomicJson(pathname: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(pathname), { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, pathname);
}

export async function loadTimelineInitManifest(root: string): Promise<TimelineInitManifest | null> {
  try {
    return JSON.parse(await readFile(manifestPath(root), "utf8")) as TimelineInitManifest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function saveTimelineInitManifest(
  root: string,
  manifest: TimelineInitManifest,
): Promise<void> {
  manifest.updatedAt = new Date().toISOString();
  await atomicJson(manifestPath(root), manifest);
}

export async function markTimelineInitializationCancelled(root: string): Promise<void> {
  const manifest = await loadTimelineInitManifest(root);
  if (!manifest || manifest.status === "complete") return;
  manifest.status = "cancelled";
  manifest.chapters.forEach((chapter) => {
    if (chapter.status === "processing") chapter.status = "pending";
  });
  await saveTimelineInitManifest(root, manifest);
}

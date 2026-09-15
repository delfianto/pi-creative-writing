import path from "node:path";

export function storyIdentity(
  specPath: string,
): { chapter: string; version: number; identity: string } | null {
  const match = path.basename(specPath).match(/^(\d+(?:\.\d+)*)\.(\d+)-10-Spec\.md$/);
  if (!match) return null;
  return { chapter: match[1], version: Number(match[2]), identity: `${match[1]}.${match[2]}` };
}

/** Compact user-facing identity while full project-relative paths remain authoritative. */
export function storySpecLabel(specPath: string): string {
  const identity = storyIdentity(specPath);
  return identity?.identity ?? path.basename(specPath);
}

/** Resolve an artifact in the single numbered story identity family. */
export function artifactPath(specPath: string, kind: "exec" | "gate" | "changes"): string {
  if (!storyIdentity(specPath))
    throw new Error(`Expected a numbered story spec ending in -10-Spec.md: ${specPath}`);
  const suffix = { exec: "20-Exec", gate: "30-Gate", changes: "40-Changes" }[kind];
  return specPath.replace(/10-Spec\.md$/, `${suffix}.md`);
}

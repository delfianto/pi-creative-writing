import path from "node:path";

export function storyIdentity(
  specPath: string,
): { chapter: string; version: number; identity: string } | null {
  const match = path.basename(specPath).match(/^(\d+(?:\.\d+)*)\.(\d+)-10-Spec\.md$/);
  if (!match) return null;
  return { chapter: match[1], version: Number(match[2]), identity: `${match[1]}.${match[2]}` };
}

/** New numbered families and existing legacy families share one path resolver. */
export function artifactPath(specPath: string, kind: "exec" | "gate" | "changes"): string {
  if (!specPath.endsWith("-Spec.md"))
    throw new Error(`Expected a story spec ending in -Spec.md: ${specPath}`);
  if (storyIdentity(specPath)) {
    const suffix = { exec: "20-Exec", gate: "30-Gate", changes: "40-Changes" }[kind];
    return specPath.replace(/10-Spec\.md$/, `${suffix}.md`);
  }
  const suffix = { exec: "Run", gate: "Review", changes: "Changes" }[kind];
  return specPath.replace(/Spec\.md$/, `${suffix}.md`);
}

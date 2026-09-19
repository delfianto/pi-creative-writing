import { stat } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "./config.js";

export type ProjectCheckState = "pass" | "warning" | "fail";

export interface ProjectCheck {
  name: string;
  state: ProjectCheckState;
  path?: string;
  message: string;
}

export interface ProjectStatus {
  ready: boolean;
  checks: ProjectCheck[];
}

async function exists(pathname: string, kind: "file" | "directory"): Promise<boolean> {
  try {
    const item = await stat(pathname);
    return kind === "file" ? item.isFile() : item.isDirectory();
  } catch {
    return false;
  }
}

function display(root: string, pathname: string): string {
  const relative = path.relative(root, pathname);
  return relative && !relative.startsWith(`..${path.sep}`) ? relative : pathname;
}

async function checkPath(
  checks: ProjectCheck[],
  root: string,
  name: string,
  pathname: string,
  kind: "file" | "directory",
): Promise<void> {
  const resolved = path.resolve(root, pathname);
  const found = await exists(resolved, kind);
  checks.push({
    name,
    state: found ? "pass" : "fail",
    path: display(root, resolved),
    message: found ? `${kind} is available` : `${kind} does not exist`,
  });
}

export async function inspectProject(root: string): Promise<ProjectStatus> {
  const checks: ProjectCheck[] = [];
  await checkPath(checks, root, ".pi", ".pi", "directory");
  const baseConfig = path.join(root, ".pi", "writer.yaml");
  checks.push({
    name: ".pi/writer.yaml",
    state: (await exists(baseConfig, "file")) ? "pass" : "warning",
    path: ".pi/writer.yaml",
    message: (await exists(baseConfig, "file"))
      ? "shared writer configuration is available"
      : "not found; built-in defaults are in use",
  });

  let config;
  try {
    config = await loadConfig(root);
    checks.push({ name: "configuration", state: "pass", message: "configuration is valid" });
    const safety = config.provider.gemini.safety;
    checks.push({
      name: "provider.gemini.safety_threshold",
      state: "pass",
      message: !safety.enabled
        ? "Gemini safety filters left at provider defaults"
        : `Native Google/Vertex Gemini requests use ${safety.threshold} for harassment, hate speech, sexually explicit, and dangerous content; chat-compatible gateway safety settings are unchanged`,
    });
    const serviceTier = config.provider.gemini.serviceTier;
    const openrouterServiceTier = config.provider.gemini.openrouterServiceTier;
    checks.push({
      name: "provider.gemini.service_tier",
      state: "pass",
      message:
        serviceTier === "inherit" && openrouterServiceTier === "inherit"
          ? "Gemini service tier left at provider defaults"
          : `Gemini service tiers: direct Google/Vertex requests use ${serviceTier}, OpenRouter-routed requests use ${openrouterServiceTier}; other chat-compatible gateways are never sent a tier`,
    });
    checks.push({
      name: "logs.level",
      state: "pass",
      message:
        config.logs.level === "off"
          ? "Writer logs disabled"
          : `Writer logs capture ${config.logs.level === "errors" ? "failures" : config.logs.level === "attempts" ? "every execution attempt" : "every request and response payload"} in .pi/logs`,
    });
  } catch (error) {
    checks.push({
      name: "configuration",
      state: "fail",
      message: (error as Error).message,
    });
    return { ready: false, checks };
  }

  await Promise.all(
    Object.entries(config.paths).map(([name, pathname]) =>
      checkPath(checks, root, `paths.${name}`, pathname, "directory"),
    ),
  );
  await Promise.all([
    checkPath(checks, root, "style.system", config.style.system, "file"),
    checkPath(checks, root, "style.append_system", config.style.appendSystem, "file"),
    ...(config.manuscript.template
      ? [checkPath(checks, root, "manuscript.template", config.manuscript.template, "file")]
      : []),
    ...config.style.rules.map((pathname, index) =>
      checkPath(checks, root, `style.rules[${index}]`, pathname, "file"),
    ),
    ...Object.entries(config.presets).flatMap(([presetName, preset]) =>
      Object.entries(preset.assets).map(([slot, pathname]) =>
        checkPath(checks, root, `presets.${presetName}.assets.${slot}`, pathname, "file"),
      ),
    ),
  ]);
  const timeline = path.resolve(root, config.continuity.timeline);
  const timelineExists = await exists(timeline, "file");
  checks.push({
    name: "continuity.timeline",
    state: timelineExists ? "pass" : "warning",
    path: display(root, timeline),
    message: timelineExists
      ? "derived timeline is available"
      : `not initialized; run /writer timeline init${config.continuity.requireOnCommit ? " before committing beats" : " when continuity indexing is wanted"}`,
  });
  if (config.spec.validator) {
    await checkPath(checks, root, "spec.validator", config.spec.validator, "file");
  } else {
    checks.push({
      name: "spec.validator",
      state: "warning",
      message: "not configured; beat validation is unavailable",
    });
  }
  return { ready: checks.every((check) => check.state !== "fail"), checks };
}

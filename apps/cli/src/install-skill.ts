import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Agents that auto-discover `<dir>/<skill>/SKILL.md`. */
export const SKILL_TARGETS = ["cursor", "claude", "codex", "agents"] as const;
export type SkillTarget = (typeof SKILL_TARGETS)[number];

export function skillsDir(target: SkillTarget, home = os.homedir()): string {
  switch (target) {
    case "cursor":
      return path.join(home, ".cursor", "skills");
    case "claude":
      return path.join(home, ".claude", "skills");
    case "codex":
      return path.join(home, ".codex", "skills");
    case "agents":
      return path.join(home, ".agents", "skills");
    default:
      throw new Error(`unknown skill target: ${target satisfies never}`);
  }
}

export interface InstallSkillResult {
  path: string;
  mode: "symlink" | "copy";
  changed: boolean;
}

/**
 * Install the self-test skill for an agent. Default is a symlink so the skill
 * tracks the repository; `copy` makes a standalone snapshot. An existing entry
 * is only replaced when it already points at this skill (never clobbers a
 * user's own skill of the same name).
 */
export async function installSkill(
  target: SkillTarget,
  source: string,
  opts: { copy?: boolean; home?: string; name?: string } = {},
): Promise<InstallSkillResult> {
  const src = path.resolve(source);
  await fs.access(path.join(src, "SKILL.md")).catch(() => {
    throw new Error(`no SKILL.md in ${src}`);
  });
  const dir = skillsDir(target, opts.home);
  const dest = path.join(dir, opts.name ?? path.basename(src));
  const mode = opts.copy ? "copy" : "symlink";
  await fs.mkdir(dir, { recursive: true });

  const existing = await fs.lstat(dest).catch(() => undefined);
  if (existing) {
    if (existing.isSymbolicLink()) {
      const current = path.resolve(dir, await fs.readlink(dest));
      if (current === src && mode === "symlink") return { path: dest, mode, changed: false };
      if (current !== src) throw new Error(`${dest} already links to ${current}; remove it first`);
    } else {
      const marker = await fs.readFile(path.join(dest, ".runproof"), "utf8").catch(() => undefined);
      if (marker === undefined) throw new Error(`${dest} exists and was not installed by runproof; remove it first`);
    }
    await fs.rm(dest, { recursive: true, force: true });
  }

  if (mode === "symlink") {
    await fs.symlink(src, dest, "dir");
  } else {
    await fs.cp(src, dest, { recursive: true });
    await fs.writeFile(path.join(dest, ".runproof"), `copied from ${src}\n`);
  }
  return { path: dest, mode, changed: true };
}

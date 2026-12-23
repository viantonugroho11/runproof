import fs from "node:fs";
import path from "node:path";

const DENY_PREFIXES = ["/etc", "/root", "/var/log", "/System", "/private/etc", "/Library/Keychains"];

/** True when `child` is `parent` or lives underneath it (segment-aware, not string-prefix). */
export function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function isPathAllowed(target: string, workspaceRoot: string): { allowed: boolean; reason?: string } {
  const resolved = path.resolve(target);
  if (isWithin(resolved, workspaceRoot)) return { allowed: true };
  for (const p of DENY_PREFIXES) {
    if (isWithin(resolved, p)) return { allowed: false, reason: `denied path ${p}` };
  }
  return { allowed: true };
}

/** `p` with every symlink resolved. Missing trailing segments are kept; a dangling link throws. */
function realTarget(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
  }
  // Writing to a dangling link would create its target.
  if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`dangling symlink: ${p}`);
  const parent = path.dirname(p);
  return parent === p ? p : path.join(realTarget(parent), path.basename(p));
}

/**
 * Resolve `rel` against the workspace and refuse anything that escapes it, directly or through a
 * symlink. Code in the sandbox can create links, so call this right before using the path.
 */
export function resolveInWorkspace(workspaceRoot: string, rel: string): string {
  const abs = path.resolve(workspaceRoot, rel);
  if (!isWithin(abs, workspaceRoot) || !isWithin(realTarget(abs), realTarget(path.resolve(workspaceRoot)))) {
    throw new Error(`path escapes sandbox workspace: ${rel}`);
  }
  return abs;
}

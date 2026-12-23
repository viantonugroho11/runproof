import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isWithin, resolveInWorkspace } from "../security/filesystem-policy.js";
import { containerCwd, ensureContainer } from "./docker-runtime.js";
import type { Sandbox } from "./sandbox.js";

const run = promisify(execFile);
const MAX_BYTES = 256 * 1024 * 1024;

/**
 * Docker sandboxes mount a tmpfs over `.sandbox` so code under test cannot touch the audit log.
 * Files a command writes there exist only inside the container.
 */
function onlyInContainer(sb: Sandbox, rel: string): boolean {
  const { workspace, runtime } = sb.spec;
  return runtime === "docker" && isWithin(path.resolve(workspace, rel), path.join(workspace, ".sandbox"));
}

async function inContainer(sb: Sandbox, rel: string, ...command: string[]): Promise<string> {
  // containerCwd maps any workspace path, and refuses the ones that escape.
  const args = ["exec", ensureContainer(sb), ...command, "--", containerCwd(sb, rel)];
  return (await run("docker", args, { maxBuffer: MAX_BYTES })).stdout;
}

/** Read a file a sandboxed command wrote. Throws when it is missing or outside the workspace. */
export async function readWorkspaceFile(sb: Sandbox, rel: string): Promise<string> {
  if (!onlyInContainer(sb, rel)) return fs.readFile(resolveInWorkspace(sb.spec.workspace, rel), "utf8");
  return inContainer(sb, rel, "cat").catch((err: { stderr?: string; message: string }) => {
    throw new Error(`cannot read ${rel} in the sandbox: ${err.stderr?.trim() || err.message}`);
  });
}

/** Identity of a file at one moment; undefined when it cannot be read. */
export async function workspaceFileStamp(sb: Sandbox, rel: string): Promise<string | undefined> {
  try {
    if (onlyInContainer(sb, rel)) return await inContainer(sb, rel, "stat", "-L", "-c", "%i:%s:%y");
    const st = await fs.stat(resolveInWorkspace(sb.spec.workspace, rel), { bigint: true });
    return `${st.ino}:${st.size}:${st.mtimeNs}`;
  } catch {
    return undefined;
  }
}

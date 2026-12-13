import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const nodeSample = path.join(repoRoot, "examples/node-service");

export async function tmpWorkspace(prefix = "runproof-"): Promise<string> {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
}

/**
 * In CI a missing prerequisite must fail loudly instead of silently skipping.
 * Locally the suite skips. `RUNPROOF_REQUIRE_<NAME>=1` flips the behaviour.
 */
export function prerequisite(name: "DOCKER" | "GO" | "BROWSER", available: boolean): boolean {
  if (!available && process.env[`RUNPROOF_REQUIRE_${name}`] === "1") {
    throw new Error(`${name} is required in this environment (RUNPROOF_REQUIRE_${name}=1) but is unavailable`);
  }
  return available;
}

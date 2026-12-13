import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/** Built MCP server: contract tests drive it over stdio, like `runproof run`. Run `pnpm build` first. */
export const serverJs = path.join(repoRoot, "apps/mcp-server/dist/server.js");

export async function tmpWorkspace(prefix = "runproof-cli-"): Promise<string> {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
}

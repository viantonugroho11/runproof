import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const CLIENTS = ["claude", "claude-code", "cursor", "windsurf", "vscode"] as const;
export type Client = (typeof CLIENTS)[number];

export interface ServerEntry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface ConfigTarget {
  file: string;
  /** Top-level key holding the server map. */
  key: "mcpServers" | "servers";
  /** Extra fields some clients require per server. */
  extra?: Record<string, unknown>;
}

export function configTarget(
  client: Client,
  cwd = process.cwd(),
  home = os.homedir(),
  platform = process.platform,
): ConfigTarget {
  switch (client) {
    case "claude": {
      const dir =
        platform === "darwin"
          ? path.join(home, "Library", "Application Support", "Claude")
          : platform === "win32"
            ? path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Claude")
            : path.join(home, ".config", "Claude");
      return { file: path.join(dir, "claude_desktop_config.json"), key: "mcpServers" };
    }
    case "claude-code":
      return { file: path.join(cwd, ".mcp.json"), key: "mcpServers" };
    case "cursor":
      return { file: path.join(home, ".cursor", "mcp.json"), key: "mcpServers" };
    case "windsurf":
      return { file: path.join(home, ".codeium", "windsurf", "mcp_config.json"), key: "mcpServers" };
    case "vscode":
      return { file: path.join(cwd, ".vscode", "mcp.json"), key: "servers", extra: { type: "stdio" } };
    default:
      throw new Error(`unknown client: ${client satisfies never}`);
  }
}

export interface EntryOptions {
  /** Absolute path to apps/mcp-server/dist/server.js. */
  serverJs: string;
  docker?: boolean;
  image?: string;
  /** Host workspace to mount when docker=true. */
  workspace?: string;
  env?: Record<string, string>;
  /** Node binary for the non-docker entry; defaults to the one running the CLI. */
  node?: string;
}

/**
 * Server entry for a client config. In docker mode the MCP server runs in a
 * container, the workspace is mounted at the same absolute path (so paths the
 * agent sends are valid on both sides) and the host Docker socket is shared so
 * the docker sandbox runtime keeps working (sibling containers).
 */
export function serverEntry(opts: EntryOptions): ServerEntry {
  // Absolute node path: GUI clients (Cursor, Claude Desktop) do not load the shell PATH,
  // so a bare "node" from nvm/asdf/volta is often not found.
  if (!opts.docker) return { command: opts.node ?? process.execPath, args: [opts.serverJs], env: opts.env };
  const ws = opts.workspace ?? process.cwd();
  const args = [
    "run",
    "-i",
    "--rm",
    "-v",
    `${ws}:${ws}`,
    "-w",
    ws,
    "-v",
    "/var/run/docker.sock:/var/run/docker.sock",
    "--add-host",
    "host.docker.internal:host-gateway",
  ];
  // Cache under the shared mount so sibling sandbox containers see the same host path.
  const env = { RUNPROOF_CACHE_DIR: path.posix.join(ws, ".sandbox", "cache"), ...(opts.env ?? {}) };
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  args.push(opts.image ?? "runproof-mcp:latest");
  return { command: "docker", args };
}

export function mergeConfig(
  existing: unknown,
  target: ConfigTarget,
  name: string,
  entry: ServerEntry,
): Record<string, unknown> {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const servers = { ...((base[target.key] as Record<string, unknown> | undefined) ?? {}) };
  const clean: Record<string, unknown> = { ...(target.extra ?? {}), command: entry.command, args: entry.args };
  if (entry.env && Object.keys(entry.env).length) clean.env = entry.env;
  servers[name] = clean;
  base[target.key] = servers;
  return base;
}

export async function installConfig(
  client: Client,
  entry: ServerEntry,
  opts: { name?: string; file?: string; dryRun?: boolean; cwd?: string } = {},
): Promise<{ file: string; backup?: string; content: string; changed: boolean }> {
  const target = configTarget(client, opts.cwd);
  if (opts.file) target.file = path.resolve(opts.file);
  const raw = await fs.readFile(target.file, "utf8").catch(() => undefined);
  let existing: unknown = {};
  if (raw !== undefined && raw.trim() !== "") {
    try {
      existing = JSON.parse(raw);
    } catch {
      throw new Error(`refusing to overwrite ${target.file}: it is not valid JSON (fix or move it first)`);
    }
  }
  const merged = mergeConfig(existing, target, opts.name ?? "runproof", entry);
  const content = JSON.stringify(merged, null, 2) + "\n";
  const changed = content !== raw;
  if (opts.dryRun || !changed) return { file: target.file, content, changed };
  await fs.mkdir(path.dirname(target.file), { recursive: true });
  // Client configs often hold API tokens: keep the original permissions (e.g. 0600)
  // on both the backup and the rewritten file; new files default to owner-only.
  const mode = raw !== undefined ? (await fs.stat(target.file)).mode & 0o777 : 0o600;
  let backup: string | undefined;
  if (raw !== undefined) {
    backup = `${target.file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await fs.writeFile(backup, raw, { mode });
    await fs.chmod(backup, mode);
  }
  await fs.writeFile(target.file, content, { mode });
  await fs.chmod(target.file, mode);
  return { file: target.file, backup, content, changed };
}

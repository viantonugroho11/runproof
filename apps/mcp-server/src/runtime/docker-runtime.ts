import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Sandbox } from "./sandbox.js";
import { toHostPath } from "../config/config.js";
import { shq } from "../security/shell-quote.js";

const containers = new Map<string, string>(); // sandbox_id -> container name

export function dockerAvailable(): boolean {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function containerName(sb: Sandbox): string {
  return `runproof-${sb.id}`;
}

/** Cache subdirectories mounted into the container and the env vars pointing tools at them. */
export const CACHE_MOUNTS: Array<{ dir: string; target: string; env: Record<string, string> }> = [
  { dir: "npm", target: "/cache/npm", env: { npm_config_cache: "/cache/npm" } },
  { dir: "pnpm-store", target: "/cache/pnpm-store", env: { npm_config_store_dir: "/cache/pnpm-store" } },
  { dir: "yarn", target: "/cache/yarn", env: { YARN_CACHE_FOLDER: "/cache/yarn" } },
  { dir: "go-build", target: "/cache/go-build", env: { GOCACHE: "/cache/go-build" } },
  { dir: "go-mod", target: "/cache/go-mod", env: { GOMODCACHE: "/cache/go-mod" } },
  { dir: "pip", target: "/cache/pip", env: { PIP_CACHE_DIR: "/cache/pip" } },
];

export interface DockerRunArgsOptions {
  /** uid:gid to run as; omitted = image default user. */
  user?: string;
  /** Proxy URL as seen from inside the container. */
  proxyUrl?: string;
}

/**
 * Pure builder for the long-lived sandbox container's `docker run` argv.
 * Hardening: read-only rootfs, tmpfs scratch, all caps dropped,
 * no-new-privileges, pids/memory/cpu limits, optional seccomp profile.
 */
export function buildRunArgs(sb: Sandbox, opts: DockerRunArgsOptions = {}): string[] {
  const docker = sb.spec.docker ?? { image: "runproof-sandbox:latest", hostPathMap: [], matchHostUser: false };
  const limits = sb.spec.limits;
  const mode = sb.spec.network.mode;
  const hostWorkspace = toHostPath(sb.spec.workspace, docker.hostPathMap);

  const args = [
    "run",
    "-d",
    "--name",
    containerName(sb),
    "--label",
    "runproof.sandbox=" + sb.id,
    "--workdir",
    "/workspace",
    "-v",
    `${hostWorkspace}:/workspace`,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,exec,size=512m",
    // Explicit mode: a tmpfs over an existing directory inherits its mode but belongs to root,
    // so the image's non-root user could not write here.
    "--tmpfs",
    "/workspace/.sandbox:rw,size=512m,mode=1777",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    String(limits.maxProcesses),
    "--memory",
    `${limits.memoryMb}m`,
    "--cpus",
    String(limits.cpuCores),
    "-e",
    "HOME=/tmp",
  ];

  if (docker.seccompProfile) {
    args.push("--security-opt", `seccomp=${docker.seccompProfile}`);
  }
  if (opts.user) args.push("--user", opts.user);

  if (sb.spec.cacheDir) {
    const hostCache = toHostPath(sb.spec.cacheDir, docker.hostPathMap);
    for (const m of CACHE_MOUNTS) {
      args.push("-v", `${path.posix.join(hostCache.split(path.sep).join("/"), m.dir)}:${m.target}`);
      for (const [k, v] of Object.entries(m.env)) args.push("-e", `${k}=${v}`);
    }
  }

  if (mode === "none") {
    args.push("--network", "none");
  } else {
    // Published on loopback only, so http_request/browser_run on the host can reach
    // programs started inside the container without exposing them to the LAN.
    const publishHost = docker.publishHost ?? "127.0.0.1";
    for (const p of sb.spec.ports ?? []) args.push("-p", `${publishHost}:${p}:${p}`);
    // Lets the container reach services and the egress proxy on the host (Linux needs this explicitly).
    args.push("--add-host", "host.docker.internal:host-gateway");
    if (mode === "restricted" && opts.proxyUrl) {
      const noProxy = "localhost,127.0.0.1,::1,host.docker.internal";
      for (const [k, v] of Object.entries({
        HTTP_PROXY: opts.proxyUrl,
        HTTPS_PROXY: opts.proxyUrl,
        http_proxy: opts.proxyUrl,
        https_proxy: opts.proxyUrl,
        NO_PROXY: noProxy,
        no_proxy: noProxy,
      })) {
        args.push("-e", `${k}=${v}`);
      }
    }
  }

  args.push(docker.image, "sleep", "infinity");
  return args;
}

function hostUser(sb: Sandbox): string | undefined {
  if (!sb.spec.docker?.matchHostUser) return undefined;
  if (process.platform !== "linux" || typeof process.getuid !== "function") return undefined;
  return `${process.getuid()}:${process.getgid?.() ?? process.getuid()}`;
}

/**
 * Ensure a long-lived container exists for this sandbox, workspace mounted at /workspace.
 */
export function ensureContainer(sb: Sandbox): string {
  const existing = containers.get(sb.id);
  if (existing) return existing;
  if (!dockerAvailable()) {
    throw new Error("docker runtime requested but docker daemon is unavailable");
  }
  if (sb.spec.cacheDir) {
    for (const m of CACHE_MOUNTS) fs.mkdirSync(path.join(sb.spec.cacheDir, m.dir), { recursive: true });
  }
  const proxyHost = sb.spec.docker?.proxyHost ?? "host.docker.internal";
  const proxyUrl = sb.proxy ? `http://${proxyHost}:${sb.proxy.port}` : undefined;
  const args = buildRunArgs(sb, { user: hostUser(sb), proxyUrl });
  try {
    execFileSync("docker", args, { stdio: "pipe" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const image = sb.spec.docker?.image ?? "runproof-sandbox:latest";
    if (/Unable to find image|No such image|manifest unknown|pull access denied/i.test(msg)) {
      throw new Error(`docker runtime image '${image}' not found. Build it: docker build -t ${image} docker/sandbox`);
    }
    throw new Error(`failed to start sandbox container: ${msg}`);
  }
  containers.set(sb.id, containerName(sb));
  return containerName(sb);
}

export function destroyContainer(sb: Sandbox): void {
  const name = containers.get(sb.id);
  if (!name) return;
  try {
    execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" });
  } catch {
    /* best-effort */
  }
  containers.delete(sb.id);
}

export interface DockerExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Map a server-side cwd inside the workspace to the in-container path. */
export function containerCwd(sb: Sandbox, cwd?: string): string {
  if (!cwd) return "/workspace";
  const rel = path.relative(sb.spec.workspace, path.resolve(sb.spec.workspace, cwd));
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`cwd escapes sandbox workspace: ${cwd}`);
  return rel ? path.posix.join("/workspace", rel.split(path.sep).join("/")) : "/workspace";
}

/**
 * Wrap `command` so it leads its own process group in the container and records the group id in a
 * pidfile. Killing the local `docker exec` client alone would leave the command running.
 */
export function inProcessGroup(id: string, command: string): string {
  return `exec setsid -w /bin/sh -c 'echo $$ > /tmp/${id}.pid; exec /bin/sh -c "$1"' _ ${shq(command)}`;
}

/** Signal the whole group started with `inProcessGroup(id, …)`. */
export function signalInContainer(sb: Sandbox, id: string, signal: "TERM" | "KILL"): Promise<void> {
  return new Promise((resolve) => {
    const c = spawn(
      "docker",
      [
        "exec",
        containerName(sb),
        "/bin/sh",
        "-c",
        `pg="$(cat /tmp/${id}.pid 2>/dev/null)" && { kill -s ${signal} -- "-$pg" 2>/dev/null || kill -s ${signal} "$pg" 2>/dev/null; }; true`,
      ],
      { stdio: "ignore" },
    );
    c.on("close", () => resolve());
    c.on("error", () => resolve());
  });
}

export function dockerExec(
  sb: Sandbox,
  command: string,
  timeoutSeconds: number,
  env: Record<string, string>,
  cwd?: string,
): Promise<DockerExecResult> {
  const name = ensureContainer(sb);
  const id = `cmd_${randomBytes(4).toString("hex")}`;
  // Pass values through the docker CLI's own environment (`-e KEY` without `=value`)
  // so they do not appear in the host process list.
  const envFlags = Object.keys(env).flatMap((k) => ["-e", k]);
  const args = ["exec", "-w", containerCwd(sb, cwd), ...envFlags, name, "/bin/sh", "-c", inProcessGroup(id, command)];
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void signalInContainer(sb, id, "KILL").then(() => child.kill("SIGKILL"));
    }, timeoutSeconds * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout: "", stderr: err.message, timedOut: false });
    });
  });
}

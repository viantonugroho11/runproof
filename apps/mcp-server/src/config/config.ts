import os from "node:os";
import path from "node:path";
import { z } from "zod";

const PathMapEntrySchema = z.object({ from: z.string(), to: z.string() });
export type PathMapEntry = z.infer<typeof PathMapEntrySchema>;

export const ServerConfigSchema = z.object({
  defaultRuntime: z.enum(["process", "docker"]).default("process"),
  defaultTimeoutSeconds: z.number().int().positive().default(300),
  maxProcesses: z.number().int().positive().default(16),
  artifactsDir: z.string().default(".sandbox/artifacts"),
  allowProduction: z.boolean().default(false),
  /** Expose the deprecated logic-only tools (see DEPRECATED_TOOLS). Default true until v1.0 removes them. */
  legacyTools: z.boolean().default(true),
  network: z
    .object({
      mode: z.enum(["none", "restricted", "open"]).default("restricted"),
      allowHosts: z.array(z.string()).default([]),
    })
    .prefault({}),
  docker: z
    .object({
      image: z.string().default("aist-sandbox:latest"),
      /**
       * When the MCP server itself runs inside a container and talks to the host
       * daemon through a mounted socket, bind-mount sources must be *host* paths.
       * Each entry rewrites a server-visible prefix (`from`) to the host prefix (`to`).
       */
      hostPathMap: z.array(PathMapEntrySchema).default([]),
      seccompProfile: z.string().optional(),
      /** Run the container as the invoking uid:gid so bind-mounted files stay writable (Linux). */
      matchHostUser: z.boolean().default(true),
      publishHost: z.string().default("127.0.0.1"),
    })
    .prefault({}),
  proxy: z
    .object({
      enabled: z.boolean().default(true),
      bindHost: z.string().default("127.0.0.1"),
      /** Hostname the sandbox uses to reach the proxy from inside a container. */
      containerHost: z.string().default("host.docker.internal"),
    })
    .prefault({}),
  cache: z
    .object({
      enabled: z.boolean().default(true),
      dir: z.string().default(path.join(os.homedir(), ".cache", "ai-self-test")),
    })
    .prefault({}),
  retryBudget: z
    .object({
      max: z.number().int().positive().default(3),
      windowSeconds: z.number().int().positive().default(60),
    })
    .prefault({}),
  metrics: z
    .object({
      port: z.number().int().nonnegative().optional(),
      host: z.string().default("127.0.0.1"),
    })
    .prefault({}),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export function parsePathMap(raw: string | undefined): PathMapEntry[] | undefined {
  if (!raw) return undefined;
  return raw
    .split(";")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf("=");
      if (idx <= 0) throw new Error(`invalid AI_SELF_TEST_HOST_PATH_MAP entry: ${pair} (want /container=/host)`);
      return { from: pair.slice(0, idx), to: pair.slice(idx + 1) };
    });
}

function num(v: string | undefined): number | undefined {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function bool(v: string | undefined): boolean | undefined {
  if (v === undefined || v === "") return undefined;
  return v === "1" || v.toLowerCase() === "true";
}

function list(v: string | undefined): string[] | undefined {
  if (!v) return undefined;
  return v
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const raw = {
    defaultRuntime: env.AI_SELF_TEST_RUNTIME,
    defaultTimeoutSeconds: num(env.AI_SELF_TEST_TIMEOUT),
    artifactsDir: env.AI_SELF_TEST_ARTIFACTS_DIR,
    allowProduction: env.AI_SELF_TEST_ALLOW_PROD === "1",
    legacyTools: bool(env.AI_SELF_TEST_LEGACY_TOOLS),
    network: {
      mode: env.AI_SELF_TEST_NETWORK_MODE,
      allowHosts: list(env.AI_SELF_TEST_ALLOW_HOSTS),
    },
    docker: {
      image: env.AI_SELF_TEST_DOCKER_IMAGE,
      hostPathMap: parsePathMap(env.AI_SELF_TEST_HOST_PATH_MAP),
      seccompProfile: env.AI_SELF_TEST_SECCOMP_PROFILE,
      matchHostUser: bool(env.AI_SELF_TEST_DOCKER_MATCH_USER),
      publishHost: env.AI_SELF_TEST_DOCKER_PUBLISH_HOST,
    },
    proxy: {
      enabled: bool(env.AI_SELF_TEST_EGRESS_PROXY),
      bindHost: env.AI_SELF_TEST_PROXY_BIND,
      containerHost: env.AI_SELF_TEST_PROXY_CONTAINER_HOST,
    },
    cache: {
      enabled: bool(env.AI_SELF_TEST_CACHE),
      dir: env.AI_SELF_TEST_CACHE_DIR,
    },
    retryBudget: {
      max: num(env.AI_SELF_TEST_RETRY_BUDGET),
      windowSeconds: num(env.AI_SELF_TEST_RETRY_WINDOW_SECONDS),
    },
    metrics: {
      port: num(env.AI_SELF_TEST_METRICS_PORT),
      host: env.AI_SELF_TEST_METRICS_HOST,
    },
  };
  const cleaned = JSON.parse(JSON.stringify(raw));
  return ServerConfigSchema.parse(cleaned);
}

/** Rewrite a server-visible path to the path the Docker daemon sees (see `docker.hostPathMap`). */
export function toHostPath(p: string, map: PathMapEntry[]): string {
  const abs = path.resolve(p);
  let best: PathMapEntry | undefined;
  for (const entry of map) {
    const from = path.resolve(entry.from);
    if (abs === from || abs.startsWith(from + path.sep)) {
      if (!best || from.length > path.resolve(best.from).length) best = entry;
    }
  }
  if (!best) return abs;
  return path.posix.join(best.to, path.relative(path.resolve(best.from), abs).split(path.sep).join("/"));
}

import { randomBytes } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import type { NetworkPolicy } from "../security/network-policy.js";
import type { PathMapEntry } from "../config/config.js";
import { mergeLimits, type ResourceLimits } from "./resource-limits.js";

export interface SandboxDockerOptions {
  image: string;
  hostPathMap: PathMapEntry[];
  seccompProfile?: string;
  matchHostUser: boolean;
  /** Hostname the container uses to reach the host-side egress proxy. */
  proxyHost?: string;
  /** Host interface published ports bind to (default 127.0.0.1). */
  publishHost?: string;
}

export interface SandboxSpec {
  workspace: string;
  runtime: "process" | "docker";
  network: NetworkPolicy;
  limits: Required<ResourceLimits>;
  artifactsDir: string;
  docker?: SandboxDockerOptions;
  /** Host directory holding shared package-manager caches; undefined = caching disabled. */
  cacheDir?: string;
  retryBudget?: { max: number; windowSeconds: number };
  /** Lift the production-URL guard (RUNPROOF_ALLOW_PROD=1). */
  allowProduction?: boolean;
  /** Container ports to publish on 127.0.0.1 (docker runtime only). */
  ports?: number[];
}

export interface TimelineEvent {
  seq: number;
  /** Wall clock, ISO-8601. */
  ts: string;
  /** Milliseconds since sandbox creation, monotonic (performance.now based). */
  t_ms: number;
  kind: string;
  data?: Record<string, unknown>;
}

export interface EgressProxyHandle {
  port: number;
  host: string;
  close(): Promise<void>;
  denials: Array<{ host: string; reason: string; ts: string }>;
}

export interface Sandbox {
  id: string;
  spec: SandboxSpec;
  createdAt: number;
  createdAtMono: number;
  processes: Map<string, unknown>;
  services: Map<string, unknown>;
  destroyed: boolean;
  timeline: TimelineEvent[];
  /** key → timestamps (ms) of recent test_run invocations, for the retry budget. */
  runHistory: Map<string, number[]>;
  proxy?: EgressProxyHandle;
}

const registry = new Map<string, Sandbox>();

export function newSandboxId(): string {
  return `sb_${randomBytes(6).toString("hex")}`;
}

export async function createSandbox(spec: SandboxSpec): Promise<Sandbox> {
  const id = newSandboxId();
  const workspace = path.resolve(spec.workspace);
  const stat = await fs.stat(workspace).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`workspace is not a directory: ${workspace}`);
  const artifactsDir = path.resolve(workspace, spec.artifactsDir, id);
  await fs.mkdir(artifactsDir, { recursive: true });
  const sb: Sandbox = {
    id,
    spec: { ...spec, workspace, artifactsDir, limits: mergeLimits(spec.limits) },
    createdAt: Date.now(),
    createdAtMono: performance.now(),
    processes: new Map(),
    services: new Map(),
    destroyed: false,
    timeline: [],
    runHistory: new Map(),
  };
  registry.set(id, sb);
  return sb;
}

export function getSandbox(id: string): Sandbox {
  const sb = registry.get(id);
  if (!sb) throw new Error(`sandbox not found: ${id}`);
  if (sb.destroyed) throw new Error(`sandbox destroyed: ${id}`);
  return sb;
}

export function findSandbox(id: string): Sandbox | undefined {
  return registry.get(id);
}

export async function destroySandbox(id: string): Promise<void> {
  const sb = registry.get(id);
  if (!sb) return;
  sb.destroyed = true;
  registry.delete(id);
}

export function listSandboxes(): Sandbox[] {
  return [...registry.values()];
}

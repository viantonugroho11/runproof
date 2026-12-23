import { spawn } from "node:child_process";
import type { Sandbox } from "../runtime/sandbox.js";
import { checkCommand } from "../security/command-policy.js";
import { redactSecrets } from "../security/secret-redactor.js";
import { audit } from "./audit-log.js";
import { dockerExec } from "../runtime/docker-runtime.js";
import { sanitizeEnv } from "../security/env-policy.js";
import { proxyEnv } from "../security/egress-proxy.js";
import { resolveInWorkspace } from "../security/filesystem-policy.js";
import { metrics } from "../observability/metrics.js";

export interface RunResult {
  /** "blocked": refused by policy, never started; the reason is in stderr. */
  status: "passed" | "failed" | "timeout" | "blocked";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Redacted stdout before truncation, for parsers. Never return it to a client. */
  fullStdout?: string;
  durationMs: number;
  timedOut: boolean;
}

export interface RunOptions {
  command: string;
  timeoutSeconds?: number;
  env?: Record<string, string>;
  cwd?: string;
}

/** Process groups of running commands, killed if the server exits first. */
const running = new Set<number>();
process.on("exit", () => running.forEach(killGroup));

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

export async function runCommand(sb: Sandbox, opts: RunOptions): Promise<RunResult> {
  const policy = checkCommand(opts.command);
  if (!policy.allowed) {
    metrics.policyDenials.inc({ kind: "command" });
    audit(sb, { kind: "policy_denied", command: opts.command, reason: policy.reason });
    return {
      status: "blocked",
      exitCode: -1,
      stdout: "",
      stderr: `command policy denied: ${policy.reason}`,
      durationMs: 0,
      timedOut: false,
    };
  }
  const timeoutSec = opts.timeoutSeconds ?? sb.spec.limits.timeoutSeconds;
  let cwd: string;
  try {
    cwd = opts.cwd ? resolveInWorkspace(sb.spec.workspace, opts.cwd) : sb.spec.workspace;
  } catch (err) {
    metrics.policyDenials.inc({ kind: "filesystem" });
    return {
      status: "blocked",
      exitCode: -1,
      stdout: "",
      stderr: `filesystem policy denied: ${(err as Error).message}`,
      durationMs: 0,
      timedOut: false,
    };
  }

  if (sb.spec.runtime === "docker") {
    return runInDocker(sb, opts, timeoutSec);
  }

  return new Promise<RunResult>((resolve) => {
    const started = Date.now();
    const env = { ...sandboxEnv(sb), ...(opts.env ?? {}), RUNPROOF_SANDBOX: sb.id };
    const child = spawn("/bin/sh", ["-c", opts.command], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group, so a timeout kills the whole tree and not just `sh`.
      detached: true,
    });
    if (child.pid) running.add(child.pid);
    let timedOut = false;
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killGroup(child.pid);
      // A descendant that left the group can still hold the pipes; stop waiting for it.
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 1_000).unref();
    }, timeoutSec * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (child.pid) running.delete(child.pid);
      const durationMs = Date.now() - started;
      const redactedOut = redactSecrets(stdout);
      const redactedErr = redactSecrets(stderr);
      const status = timedOut ? "timeout" : code === 0 ? "passed" : "failed";
      audit(sb, {
        kind: "command_run",
        command: opts.command,
        status,
        exitCode: code,
        durationMs,
        redactionHits: { ...redactedOut.hits, ...redactedErr.hits },
      });
      resolve({
        status,
        exitCode: code,
        stdout: truncate(redactedOut.output),
        stderr: truncate(redactedErr.output),
        fullStdout: redactedOut.output,
        durationMs,
        timedOut,
      });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        status: "failed",
        exitCode: -1,
        stdout: "",
        stderr: err.message,
        durationMs: Date.now() - started,
        timedOut: false,
      });
    });
  });
}

async function runInDocker(sb: Sandbox, opts: RunOptions, timeoutSec: number): Promise<RunResult> {
  const started = Date.now();
  const env = { ...(opts.env ?? {}), RUNPROOF_SANDBOX: sb.id, NODE_ENV: process.env.NODE_ENV ?? "test" };
  try {
    const r = await dockerExec(sb, opts.command, timeoutSec, env, opts.cwd);
    const durationMs = Date.now() - started;
    const redactedOut = redactSecrets(r.stdout);
    const redactedErr = redactSecrets(r.stderr);
    const status = r.timedOut ? "timeout" : r.exitCode === 0 ? "passed" : "failed";
    audit(sb, {
      kind: "command_run",
      runtime: "docker",
      command: opts.command,
      status,
      exitCode: r.exitCode,
      durationMs,
      redactionHits: { ...redactedOut.hits, ...redactedErr.hits },
    });
    return {
      status,
      exitCode: r.exitCode,
      stdout: truncate(redactedOut.output),
      stderr: truncate(redactedErr.output),
      fullStdout: redactedOut.output,
      durationMs,
      timedOut: r.timedOut,
    };
  } catch (err) {
    return {
      status: "failed",
      exitCode: -1,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - started,
      timedOut: false,
    };
  }
}

/**
 * Environment for a process-runtime child: the host env minus credential-looking
 * variables, plus egress-proxy routing when the sandbox network is restricted.
 */
export function sandboxEnv(sb: Sandbox): Record<string, string> {
  const { env } = sanitizeEnv(process.env);
  env.NODE_ENV = process.env.NODE_ENV ?? "test";
  if (sb.proxy && sb.spec.network.mode === "restricted") {
    Object.assign(env, proxyEnv(`http://${sb.proxy.host}:${sb.proxy.port}`));
  }
  return env;
}

function truncate(s: string, max = 200_000): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n...[truncated ${s.length - max} bytes]`;
}

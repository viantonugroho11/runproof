import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fetch } from "undici";
import type { Sandbox } from "../runtime/sandbox.js";
import { checkCommand } from "../security/command-policy.js";
import { resolveInWorkspace } from "../security/filesystem-policy.js";
import { sandboxEnv } from "./command-executor.js";
import { containerCwd, containerName, ensureContainer } from "../runtime/docker-runtime.js";
import { shq } from "../security/shell-quote.js";
import { record } from "./timeline.js";
import { metrics } from "../observability/metrics.js";

export interface ManagedProcess {
  id: string;
  command: string;
  pid: number | undefined;
  port?: number;
  healthcheck?: string;
  stdout: string;
  stderr: string;
  status: "starting" | "running" | "exited" | "killed";
  exitCode?: number | null;
  child: ChildProcess;
  startedAt: number;
}

export interface StartOptions {
  command: string;
  port?: number;
  healthcheck?: string;
  env?: Record<string, string>;
  cwd?: string;
  timeoutSeconds?: number;
}

export async function startProcess(sb: Sandbox, opts: StartOptions): Promise<ManagedProcess> {
  const policy = checkCommand(opts.command);
  if (!policy.allowed) {
    metrics.policyDenials.inc({ kind: "command" });
    throw new Error(`command policy denied: ${policy.reason}`);
  }
  const id = `proc_${randomBytes(4).toString("hex")}`;
  const cwd = opts.cwd ? resolveInWorkspace(sb.spec.workspace, opts.cwd) : sb.spec.workspace;
  let child: ChildProcess;
  if (sb.spec.runtime === "docker") {
    // Run inside the sandbox container. The in-container PID is written to a
    // pidfile so stopProcess can signal the real process (killing the local
    // `docker exec` client alone would leave it running).
    const name = ensureContainer(sb);
    const env = { ...(opts.env ?? {}), RUNPROOF_SANDBOX: sb.id };
    // setsid gives the program its own process group (pgid = the pid we record), so
    // stopProcess can signal the whole tree; killing only `sh` would orphan children.
    const wrapped = `exec setsid -w /bin/sh -c 'echo $$ > /tmp/${id}.pid; exec /bin/sh -c "$1"' _ ${shq(opts.command)}`;
    child = spawn(
      "docker",
      [
        "exec",
        "-w",
        containerCwd(sb, opts.cwd),
        ...Object.keys(env).flatMap((k) => ["-e", k]),
        name,
        "/bin/sh",
        "-c",
        wrapped,
      ],
      { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
    );
  } else {
    child = spawn("/bin/sh", ["-c", opts.command], {
      cwd,
      env: { ...sandboxEnv(sb), ...(opts.env ?? {}), RUNPROOF_SANDBOX: sb.id },
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group, so stopProcess can signal the whole tree. Otherwise
      // killing `sh` can leave the real program (and its port) running.
      detached: true,
    });
  }
  const proc: ManagedProcess = {
    id,
    command: opts.command,
    pid: child.pid,
    port: opts.port,
    healthcheck: opts.healthcheck,
    stdout: "",
    stderr: "",
    status: "starting",
    child,
    startedAt: Date.now(),
  };
  child.stdout?.on("data", (d) => (proc.stdout += d.toString()));
  child.stderr?.on("data", (d) => (proc.stderr += d.toString()));
  child.on("exit", (code, signal) => {
    proc.status = proc.status === "killed" ? "killed" : "exited";
    proc.exitCode = code;
    record(sb, "process_exited", { process_id: id, exit_code: code, signal });
  });
  sb.processes.set(id, proc);
  record(sb, "process_started", { process_id: id, pid: child.pid, command: opts.command, port: opts.port });

  if (opts.healthcheck) {
    const ok = await waitHealthy(opts.healthcheck, opts.timeoutSeconds ?? 60);
    if (!ok) {
      record(sb, "healthcheck_failed", { process_id: id, url: opts.healthcheck });
      throw new Error(`process ${id} failed healthcheck: ${opts.healthcheck}\nstderr: ${proc.stderr.slice(-1000)}`);
    }
    record(sb, "healthcheck_passed", { process_id: id, url: opts.healthcheck });
  } else {
    await delay(300);
  }
  proc.status = proc.child.exitCode === null ? "running" : "exited";
  return proc;
}

export async function stopProcess(sb: Sandbox, id: string, forceMs = 5000): Promise<void> {
  const proc = sb.processes.get(id) as ManagedProcess | undefined;
  if (!proc) return;
  if (proc.status !== "running" && proc.status !== "starting") return;
  proc.status = "killed";
  if (sb.spec.runtime === "docker") {
    await signalInContainer(sb, id, "TERM");
  }
  signalTree(sb, proc, "SIGTERM");
  const start = Date.now();
  while (proc.child.exitCode === null && Date.now() - start < forceMs) {
    await delay(100);
  }
  if (proc.child.exitCode === null) {
    if (sb.spec.runtime === "docker") await signalInContainer(sb, id, "KILL");
    signalTree(sb, proc, "SIGKILL");
  } else if (sb.spec.runtime !== "docker") {
    // The group leader exited; make sure nothing it spawned outlives it.
    signalTree(sb, proc, "SIGKILL");
  }
}

function signalTree(sb: Sandbox, proc: ManagedProcess, signal: NodeJS.Signals): void {
  if (sb.spec.runtime !== "docker" && proc.pid !== undefined) {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch {
      /* group already gone, or not a group leader */
    }
  }
  try {
    proc.child.kill(signal);
  } catch {
    /* already exited */
  }
}

function signalInContainer(sb: Sandbox, id: string, signal: "TERM" | "KILL"): Promise<void> {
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

async function waitHealthy(url: string, timeoutSec: number): Promise<boolean> {
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { method: "GET" });
      if (r.status >= 200 && r.status < 500) return true;
    } catch {
      /* not up yet */
    }
    await delay(500);
  }
  return false;
}

export function getProcessLogs(
  sb: Sandbox,
  id: string,
  tail?: number,
): { stdout: string; stderr: string; status: string } {
  const proc = sb.processes.get(id) as ManagedProcess | undefined;
  if (!proc) throw new Error(`process not found: ${id}`);
  const tailLines = (s: string, n: number) => s.split("\n").slice(-n).join("\n");
  const n = tail ?? 200;
  return { stdout: tailLines(proc.stdout, n), stderr: tailLines(proc.stderr, n), status: proc.status };
}

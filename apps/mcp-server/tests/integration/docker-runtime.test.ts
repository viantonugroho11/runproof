import { describe, it, expect, afterAll } from "vitest";
import os from "node:os";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { loadConfig } from "../../src/config/config.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { commandRun } from "../../src/tools/command-run.js";
import { programRun, programStop } from "../../src/tools/program-run.js";
import { coverageReport } from "../../src/tools/coverage-report.js";
import { serviceStart } from "../../src/tools/service-start.js";
import { testRun } from "../../src/tools/test-run.js";
import { httpRequest } from "../../src/tools/http-request.js";
import { dockerAvailable } from "../../src/runtime/docker-runtime.js";
import { nodeSample, prerequisite, repoRoot } from "../helpers.js";

const cfg = loadConfig();
function imagePresent(image: string): boolean {
  try {
    execFileSync("docker", ["image", "inspect", image], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const daemonUp = dockerAvailable();
// A daemon without the sandbox image (e.g. CI jobs that don't build it) cannot run these.
const hasDocker = prerequisite("DOCKER", daemonUp && imagePresent(cfg.docker.image));
const ids: string[] = [];

afterAll(async () => {
  for (const id of ids) await sandboxDestroy({ sandbox_id: id }).catch(() => undefined);
});

describe("docker runtime availability guard", () => {
  it.skipIf(daemonUp)("sandbox_create with runtime=docker fails clearly when daemon is down", async () => {
    await expect(sandboxCreate({ workspace: nodeSample, runtime: "docker" }, cfg)).rejects.toThrow(
      /docker daemon is unavailable/,
    );
  });
});

describe.runIf(hasDocker)("docker runtime real isolation", () => {
  it("runs commands inside the container, not on the host", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker" }, cfg);
    ids.push(sb.sandbox_id);
    const r = await commandRun({
      sandbox_id: sb.sandbox_id,
      command: "hostname && pwd && cat /proc/1/cmdline | tr '\\0' ' '",
    });
    expect(r.status).toBe("passed");
    const [host, cwd, pid1] = r.stdout.trim().split("\n");
    expect(host).not.toBe(os.hostname());
    expect(cwd).toBe("/workspace");
    expect(pid1).toContain("sleep");
    const sub = await commandRun({ sandbox_id: sb.sandbox_id, command: "pwd", cwd: "src" });
    expect(sub.stdout.trim()).toBe("/workspace/src");
  }, 120_000);

  it("a timeout kills the command inside the container", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker" }, cfg);
    ids.push(sb.sandbox_id);
    const r = await commandRun({ sandbox_id: sb.sandbox_id, command: "sleep 4242; echo x", timeout_seconds: 2 });
    expect(r).toMatchObject({ status: "timeout", timed_out: true });
    const ps = await commandRun({ sandbox_id: sb.sandbox_id, command: "cat /proc/[0-9]*/cmdline | tr '\\0' ' '" });
    expect(ps.stdout).toContain("sleep infinity");
    expect(ps.stdout).not.toContain("sleep 4242");
    const code = await commandRun({ sandbox_id: sb.sandbox_id, command: "exit 7" });
    expect(code).toMatchObject({ status: "failed", exit_code: 7 });
  }, 120_000);

  it("reads reports written to .sandbox, which only exists inside the container", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker" }, cfg);
    ids.push(sb.sandbox_id);
    const run = (command: string) =>
      testRun({
        sandbox_id: sb.sandbox_id,
        type: "unit",
        command,
        parser: "tap",
        report_file: ".sandbox/r.tap",
      });
    expect(await run("echo 'ok 1 - inside' > .sandbox/r.tap")).toMatchObject({
      status: "passed",
      cases: [{ name: "inside" }],
    });
    expect(await run("true")).toMatchObject({ status: "unknown", parse_error: expect.stringContaining("stale") });
    expect(await run("rm .sandbox/r.tap")).toMatchObject({ status: "unknown" });

    await commandRun({
      sandbox_id: sb.sandbox_id,
      command: "printf 'SF:a.js\\nLF:2\\nLH:1\\nend_of_record\\n' > .sandbox/lcov.info",
    });
    expect(
      await coverageReport({ sandbox_id: sb.sandbox_id, format: "lcov", path: ".sandbox/lcov.info" }),
    ).toMatchObject({ lines: 2, covered: 1 });
  }, 120_000);

  it("a docker service that never becomes healthy fails to start", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample }, cfg);
    ids.push(sb.sandbox_id);
    await expect(
      serviceStart({
        sandbox_id: sb.sandbox_id,
        name: "dead",
        kind: "docker",
        image: cfg.docker.image,
        healthcheck: "http://127.0.0.1:1/health",
        timeout_seconds: 3,
      }),
    ).rejects.toThrow(/failed healthcheck/);
  }, 60_000);

  it("denies privileged syscalls and keeps the rootfs read-only", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker" }, cfg);
    ids.push(sb.sandbox_id);
    for (const cmd of ["mount -t tmpfs none /mnt", "unshare -r true", "touch /usr/pwned", "mknod /tmp/x c 1 3"]) {
      const r = await commandRun({ sandbox_id: sb.sandbox_id, command: cmd });
      expect(r.status, cmd).toBe("failed");
    }
    const tmp = await commandRun({ sandbox_id: sb.sandbox_id, command: "touch /tmp/ok && echo ok" });
    expect(tmp.stdout.trim()).toBe("ok");
  }, 120_000);

  it("hardened seccomp profile is accepted when configured", async () => {
    const hardened = loadConfig({
      ...process.env,
      RUNPROOF_SECCOMP_PROFILE: path.join(repoRoot, "docker/sandbox/seccomp-hardened.json"),
    });
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker" }, hardened);
    ids.push(sb.sandbox_id);
    const r = await commandRun({ sandbox_id: sb.sandbox_id, command: "node -e 'console.log(1+1)'" });
    expect(r.stdout.trim()).toBe("2");
  }, 120_000);

  it("program_run starts the service inside the container and publishes the port", async () => {
    const port = 4900 + Math.floor(Math.random() * 90);
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker", ports: [port] }, cfg);
    ids.push(sb.sandbox_id);
    const p = await programRun({
      sandbox_id: sb.sandbox_id,
      command: "node src/server.js",
      env: { PORT: String(port) },
      healthcheck: `http://127.0.0.1:${port}/health`,
      timeout_seconds: 60,
    });
    const r = await httpRequest({ sandbox_id: sb.sandbox_id, method: "GET", url: `http://127.0.0.1:${port}/health` });
    expect((r as { status?: number }).status).toBe(200);
    const ps = await commandRun({ sandbox_id: sb.sandbox_id, command: "ps -eo args" });
    expect(ps.stdout).toContain("node src/server.js");
    await programStop({ sandbox_id: sb.sandbox_id, process_id: p.process_id });
    const after = await commandRun({ sandbox_id: sb.sandbox_id, command: "ps -eo args" });
    expect(after.stdout).not.toContain("node src/server.js");
  }, 180_000);

  it("network=none has no egress at all", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker", network: "none" }, cfg);
    ids.push(sb.sandbox_id);
    const r = await commandRun({ sandbox_id: sb.sandbox_id, command: "curl -sS --max-time 5 https://example.com" });
    expect(r.status).toBe("failed");
  }, 120_000);

  it("restricted network routes curl through the egress proxy and denies unknown hosts", async () => {
    const sb = await sandboxCreate({ workspace: nodeSample, runtime: "docker", network: "restricted" }, cfg);
    ids.push(sb.sandbox_id);
    const r = await commandRun({
      sandbox_id: sb.sandbox_id,
      command: "curl -sS --max-time 10 https://random.example.com",
    });
    expect(r.status).toBe("failed");
    expect(r.stderr).toMatch(/403|CONNECT/i);
  }, 120_000);
});

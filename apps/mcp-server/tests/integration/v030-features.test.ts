import { describe, it, expect, afterAll, beforeAll } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadConfig } from "../../src/config/config.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { commandRun } from "../../src/tools/command-run.js";
import { testRun, testRunBatch } from "../../src/tools/test-run.js";
import { assertSnapshot as assertAny } from "../../src/tools/assert.js";
import { browserRun } from "../../src/tools/browser-run.js";
import { serviceStop, serviceLogs } from "../../src/tools/service-start.js";
import { logSearch } from "../../src/tools/log-search.js";
import { buildReport as report } from "@ai-self-test/evidence";
import { buildTools, callTool } from "../../src/tool-registry.js";
import { tmpWorkspace, nodeSample } from "../helpers.js";

const cfg = loadConfig({ ...process.env, AI_SELF_TEST_RETRY_BUDGET: "3" });
const hasCurl = (() => {
  try {
    execFileSync("curl", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const created: string[] = [];
async function sandbox(workspace: string, extra: Record<string, unknown> = {}) {
  const sb = await sandboxCreate({ workspace, ...extra }, cfg);
  created.push(sb.sandbox_id);
  return sb;
}

afterAll(async () => {
  for (const id of created) await sandboxDestroy({ sandbox_id: id }).catch(() => undefined);
});

describe("egress proxy + env scrubbing (process runtime)", () => {
  it.runIf(hasCurl)("curl to a non-allowlisted host is denied even though it never touched http_request", async () => {
    const sb = await sandbox(await tmpWorkspace());
    expect(sb.egress_proxy?.port).toBeGreaterThan(0);
    const r = await commandRun({
      sandbox_id: sb.sandbox_id,
      command: "curl -sS --max-time 10 -o /dev/null -w '%{http_code}' https://random.example.com/",
    });
    expect(r.status).toBe("failed");
    expect(r.stderr + r.stdout).toMatch(/403|CONNECT/i);
    const d = await sandboxDestroy({ sandbox_id: sb.sandbox_id });
    created.splice(created.indexOf(sb.sandbox_id), 1);
    expect(d.egress_denials).toBeGreaterThanOrEqual(1);
  });

  it("does not leak credential-looking host env vars into sandbox commands", async () => {
    process.env.AIST_FAKE_API_TOKEN = "super-secret-value";
    try {
      const sb = await sandbox(await tmpWorkspace());
      const r = await commandRun({ sandbox_id: sb.sandbox_id, command: "env" });
      expect(r.stdout).not.toContain("super-secret-value");
      expect(r.stdout).toContain("PATH=");
      const explicit = await commandRun({
        sandbox_id: sb.sandbox_id,
        command: "echo $MY_TOKEN",
        env: { MY_TOKEN: "given" },
      });
      expect(explicit.stdout.trim()).toBe("given");
    } finally {
      delete process.env.AIST_FAKE_API_TOKEN;
    }
  });

  it("cwd cannot escape the workspace", async () => {
    const sb = await sandbox(await tmpWorkspace());
    const c = await commandRun({ sandbox_id: sb.sandbox_id, command: "pwd", cwd: "../.." });
    expect(c.stderr).toMatch(/filesystem policy denied/);
  });

  it("browser_run refuses non-allowlisted URLs before launching a browser", async () => {
    const sb = await sandbox(await tmpWorkspace());
    const r = await browserRun({
      sandbox_id: sb.sandbox_id,
      steps: [{ action: "goto", url: "https://random.example.com/" }],
      headless: true,
      timeout_ms: 5000,
      trace: false,
    });
    expect(r.status).toBe("blocked");
  });
});

describe("flake detection, retry budget, batch", () => {
  let ws: string;
  let sid: string;
  beforeAll(async () => {
    ws = await tmpWorkspace();
    // Fails every 3rd invocation — deterministic "flake".
    await fs.writeFile(
      path.join(ws, "flaky.sh"),
      "n=$(cat .count 2>/dev/null || echo 0); n=$((n+1)); echo $n > .count; [ $((n % 3)) -ne 0 ]\n",
    );
    sid = (await sandbox(ws)).sandbox_id;
  });

  it("detect_flake reports the pass rate and representatives", async () => {
    const r = await testRun({ sandbox_id: sid, type: "unit", command: "sh flaky.sh", runs: 9, mode: "detect_flake" });
    expect(r.status).toBe("failed");
    expect(r.flaky).toBe(true);
    expect(r.flake).toMatchObject({ runs: 9, passes: 6, failures: 3, pass_rate: 0.667 });
    expect(r.flake?.representative_failure?.run).toBe(3);
    expect(r.flake?.representative_pass?.run).toBe(1);
  });

  it("mode=first stops at the first pass but still flags the flake", async () => {
    await fs.writeFile(path.join(ws, ".count"), "2\n"); // next run is #3 → fails, #4 passes
    const r = await testRun({ sandbox_id: sid, type: "unit", command: "sh ./flaky.sh", runs: 3, mode: "first" });
    expect(r.status).toBe("passed");
    expect(r.flaky).toBe(true);
    expect(r.flake?.runs).toBe(2);
    expect(report({ results: [r] }).status).toBe("partially_verified");
  });

  it("blocks the 4th identical test_run within the window", async () => {
    const cmd = "true # budget probe";
    for (let i = 0; i < 3; i++)
      expect((await testRun({ sandbox_id: sid, type: "unit", command: cmd })).status).toBe("passed");
    const blocked = await testRun({ sandbox_id: sid, type: "unit", command: cmd });
    expect(blocked.status).toBe("blocked");
    expect(blocked.reason).toMatch(/^retry_budget_exceeded/);
  });

  it("test_run_batch runs independent tests concurrently, in input order", async () => {
    const tests = [1, 2, 3, 4].map((i) => ({ type: "unit" as const, command: `sleep 1; echo ${i}`, name: `t${i}` }));
    const r = await testRunBatch({ sandbox_id: sid, tests, parallelism: 4 });
    expect(r.results.map((x) => x.name)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(r.results.every((x) => x.status === "passed")).toBe(true);
    expect(r.wall_ms).toBeLessThan(1500 * 1.5 + 500);
  });
});

describe("per-case parser on the node sample", () => {
  it("returns one TestResult per test case", async () => {
    const sb = await sandbox(nodeSample);
    const r = await testRun({
      sandbox_id: sb.sandbox_id,
      type: "unit",
      command: "node --test --test-reporter=tap tests/*.test.js",
      parser: "tap",
    });
    expect(r.status).toBe("passed");
    expect(r.cases).toHaveLength(1);
    expect(r.cases![0]).toMatchObject({ name: "amount validation logic", status: "passed" });
  });

  it("junit reporter via report_file", async () => {
    const sb = await sandbox(nodeSample);
    const r = await testRun({
      sandbox_id: sb.sandbox_id,
      type: "unit",
      command: "node --test --test-reporter=junit --test-reporter-destination=.sandbox/junit.xml tests/*.test.js",
      parser: "junit",
      report_file: ".sandbox/junit.xml",
    });
    expect(r.parse_error).toBeUndefined();
    expect(r.cases?.map((c) => c.status)).toEqual(["passed"]);
  });
});

describe("snapshot via the assert tool", () => {
  it("baseline → match → readable diff", async () => {
    const sb = await sandbox(await tmpWorkspace());
    const base = await assertAny({
      sandbox_id: sb.sandbox_id,
      kind: "snapshot_matches",
      name: "resp",
      actual: { a: 1 },
    });
    expect(base).toMatchObject({ passed: true, created: true });
    expect(
      (await assertAny({ sandbox_id: sb.sandbox_id, kind: "snapshot_matches", name: "resp", actual: { a: 1 } })).passed,
    ).toBe(true);
    const bad = await assertAny({
      sandbox_id: sb.sandbox_id,
      kind: "snapshot_matches",
      name: "resp",
      actual: { a: 2 },
    });
    expect(bad.passed).toBe(false);
    expect((bad as { diff?: string }).diff).toContain('+  "a": 2');
  });
});

describe("trace correlation + timeline + audit (full flow through callTool)", () => {
  it("links a failing request to exactly its log lines and records ordered events", async () => {
    const tools = buildTools(cfg);
    const call = async (name: string, args: unknown) => {
      const r = await callTool(tools, name, args);
      if (!r.ok) throw new Error(`${name}: ${r.error}`);
      return r.result as Record<string, unknown>;
    };
    const port = 4800 + Math.floor(Math.random() * 100);
    const sb = await call("sandbox_create", { workspace: nodeSample });
    const sid = sb.sandbox_id as string;
    created.push(sid);
    await call("service_start", {
      sandbox_id: sid,
      name: "api",
      kind: "process",
      command: `PORT=${port} node src/server.js`,
      healthcheck: `http://localhost:${port}/health`,
    });
    const ok = await call("http_request", { sandbox_id: sid, method: "GET", url: `http://localhost:${port}/health` });
    const bad = await call("http_request", {
      sandbox_id: sid,
      method: "POST",
      url: `http://localhost:${port}/orders`,
      body: { product_id: "P-1", amount: -5 },
    });
    expect(bad.status).toBe(400);
    const rid = bad.request_id as string;
    expect(rid).toMatch(/^[0-9a-f-]{36}$/);
    expect(ok.request_id).not.toBe(rid);

    // give the access log a moment to flush
    await new Promise((r) => setTimeout(r, 100));
    const logs = await logSearch({ sandbox_id: sid, service: "api", request_id: rid });
    expect(logs.matchCount).toBe(1);
    expect(logs.matches[0]!.line).toContain(`request_id=${rid}`);
    const filtered = await serviceLogs({ sandbox_id: sid, name: "api", request_id: rid });
    expect(filtered.stderr.trim().split("\n")).toHaveLength(1);

    const now = new Date().toISOString();
    const timeline = (await call("timeline_get", { sandbox_id: sid })) as { events: unknown };
    const rep = report({
      timeline: timeline.events,
      results: [
        {
          id: "r1",
          name: "reject negative amount returns 422",
          type: "api",
          status: "failed",
          failures: [{ message: "expected 422 got 400", request_id: rid }],
        },
      ],
      evidence: [
        { kind: "http", data: ok, timestamp: now },
        { kind: "http", data: bad, timestamp: now },
        { kind: "log_search", data: logs, timestamp: now },
      ],
    });
    expect(rep.failures[0]!.related_evidence).toHaveLength(2);
    expect(rep.failures[0]!.related_evidence!.map((e) => e.kind)).toEqual(["http", "log_search"]);

    const kinds = (rep.timeline ?? []).map((e) => e.kind);
    const order = ["sandbox_created", "process_started", "healthcheck_passed", "http_request", "http_response"];
    let last = -1;
    for (const k of order) {
      const idx = kinds.indexOf(k, last + 1);
      expect(idx, `timeline missing ${k} after index ${last}: ${kinds.join(",")}`).toBeGreaterThan(last);
      last = idx;
    }
    const seqs = (rep.timeline ?? []).map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const tms = (rep.timeline ?? []).map((e) => e.t_ms);
    expect(tms).toEqual([...tms].sort((a, b) => a - b));

    await serviceStop({ sandbox_id: sid, name: "api" });
    const artifactsDir = sb.artifacts_dir as string;
    await call("sandbox_destroy", { sandbox_id: sid });
    created.splice(created.indexOf(sid), 1);

    const audit = (await fs.readFile(path.join(artifactsDir, "audit.log"), "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .filter((e) => e.kind === "tool_call");
    expect(audit.map((e) => e.tool)).toEqual([
      "sandbox_create",
      "service_start",
      "http_request",
      "http_request",
      "timeline_get",
      "sandbox_destroy",
    ]);
    expect(audit.every((e) => /^[0-9a-f]{64}$/.test(e.input_hash))).toBe(true);
    const timelineFile = await fs.readFile(path.join(artifactsDir, "timeline.jsonl"), "utf8");
    expect(timelineFile).toContain('"kind":"sandbox_destroyed"');
  }, 60_000);
});

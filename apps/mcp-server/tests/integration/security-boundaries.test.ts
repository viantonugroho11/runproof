import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.js";
import { assertSnapshot } from "../../src/tools/assert.js";
import { commandRun } from "../../src/tools/command-run.js";
import { coverageReport } from "../../src/tools/coverage-report.js";
import { dbQuery } from "../../src/tools/db-query.js";
import { httpRequest } from "../../src/tools/http-request.js";
import { programRun } from "../../src/tools/program-run.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { testRun } from "../../src/tools/test-run.js";

let root: string;
let ws: string;
let outside: string;
let sid: string;
let server: http.Server;
let port: number;
let hits: Array<{ url: string; method: string; host: string; headers: http.IncomingHttpHeaders; body: string }> = [];

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-sec-"));
  ws = path.join(root, "ws");
  outside = path.join(root, "outside");
  await fs.mkdir(ws);
  await fs.mkdir(outside);
  sid = (await sandboxCreate({ workspace: ws }, loadConfig())).sandbox_id;
  // 0.0.0.0 reaches this server but is not on the allowlist, so it stands in for an external host.
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const url = req.url ?? "";
      hits.push({ url, method: req.method!, host: req.headers.host!, headers: req.headers, body });
      const to = (status: number, location: string) => res.writeHead(status, { location }).end();
      if (url === "/external") return to(302, `http://0.0.0.0:${port}/secret`);
      if (url === "/hop") return to(302, "/external");
      if (url === "/prod") return to(302, `http://localhost:${port}/api/production`);
      if (url === "/ok") return to(302, "/final");
      if (url === "/keep") return to(307, "/final");
      if (url === "/cross") return to(307, `http://127.0.0.1:${port}/final`);
      if (url === "/loop") return to(302, "/loop");
      if (url === "/file") return to(302, "file:///etc/hosts");
      res.end("done");
    });
  });
  await new Promise<void>((r) => server.listen(0, "0.0.0.0", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await sandboxDestroy({ sandbox_id: sid });
  server.closeAllConnections();
  server.close();
  await fs.rm(root, { recursive: true, force: true });
});

const request = (p: string, extra: Partial<Parameters<typeof httpRequest>[0]> = {}) => {
  hits = [];
  return httpRequest({ sandbox_id: sid, method: "GET", url: `http://localhost:${port}${p}`, ...extra });
};

describe("http_request redirects", () => {
  it.each(["/external", "/hop"])("%s to a host off the allowlist is blocked before it is contacted", async (p) => {
    const r = await request(p);
    expect(r).toMatchObject({ blocked: true, error: expect.stringContaining("not in allowlist") });
    expect(hits.some((h) => h.url === "/secret")).toBe(false);
  });

  it("applies the production guard and refuses other schemes", async () => {
    expect(await request("/prod")).toMatchObject({ blocked: true, error: expect.stringContaining("production") });
    expect(await request("/file")).toMatchObject({ blocked: true });
  });

  it("follows allowed redirects like fetch does", async () => {
    expect(await request("/ok", { method: "POST", body: { a: 1 } })).toMatchObject({ status: 200, body: "done" });
    expect(hits.at(-1)).toMatchObject({ url: "/final", method: "GET", body: "" });
    await request("/keep", { method: "POST", body: { a: 1 } });
    expect(hits.at(-1)).toMatchObject({ url: "/final", method: "POST", body: '{"a":1}' });
    expect((await request("/loop")).error).toMatch(/too many redirects/);
  });

  it("does not forward credentials to another origin", async () => {
    await request("/cross", { headers: { Authorization: "Bearer x", Cookie: "s=1", "x-keep": "1" } });
    const last = hits.at(-1)!;
    expect(last.host).toBe(`127.0.0.1:${port}`);
    expect(last.headers).toMatchObject({ "x-keep": "1" });
    expect(last.headers.authorization).toBeUndefined();
    expect(last.headers.cookie).toBeUndefined();
  });
});

describe("healthcheck", () => {
  it("cannot probe a host off the allowlist", async () => {
    hits = [];
    await expect(
      programRun({ sandbox_id: sid, command: "sleep 5", healthcheck: `http://0.0.0.0:${port}/x`, timeout_seconds: 2 }),
    ).rejects.toThrow(/not in allowlist/);
    expect(hits).toHaveLength(0);
  });
});

describe("symlinks out of the workspace", () => {
  it("report_file created by the command itself is refused", async () => {
    await fs.writeFile(path.join(outside, "r.tap"), "ok 1 - outside secret\n");
    const r = await testRun({
      sandbox_id: sid,
      type: "unit",
      command: `ln -sf ${outside}/r.tap lnk.tap`,
      parser: "tap",
      report_file: "lnk.tap",
    });
    expect(r.parse_error).toMatch(/escapes/);
    expect(JSON.stringify(r)).not.toContain("outside secret");
  });

  it("coverage_report, cwd and db_query are refused", async () => {
    await fs.symlink(outside, path.join(ws, "dir"));
    await fs.writeFile(path.join(outside, "lcov"), "SF:secret\nLF:1\nLH:1\nend_of_record\n");
    await expect(coverageReport({ sandbox_id: sid, format: "lcov", path: "dir/lcov" })).rejects.toThrow(/escapes/);
    expect(await commandRun({ sandbox_id: sid, command: "pwd", cwd: "dir" })).toMatchObject({ status: "blocked" });
    expect(
      await dbQuery({ sandbox_id: sid, engine: "sqlite", connection: { file: "dir/new.db" }, sql: "select 1" }),
    ).toMatchObject({ blocked: true });
  });

  it("a snapshot is never written through a link, dangling or not", async () => {
    await fs.mkdir(path.join(ws, ".sandbox/snapshots"), { recursive: true });
    await fs.symlink(path.join(outside, "planted"), path.join(ws, ".sandbox/snapshots/s.snap"));
    await expect(
      Promise.resolve().then(() =>
        assertSnapshot({ sandbox_id: sid, kind: "snapshot_update", name: "s", actual: "x" } as never),
      ),
    ).rejects.toThrow(/escapes|symlink/);
    await expect(fs.access(path.join(outside, "planted"))).rejects.toThrow();
  });

  it("links that stay inside the workspace still work", async () => {
    await fs.mkdir(path.join(ws, "real"));
    await fs.symlink("real", path.join(ws, "alias"));
    expect(await commandRun({ sandbox_id: sid, command: "true", cwd: "alias" })).toMatchObject({ status: "passed" });
  });
});

describe("db_query", () => {
  const q = (sql: string, file = "app.db") =>
    dbQuery({ sandbox_id: sid, engine: "sqlite", connection: { file }, sql }) as Promise<Record<string, unknown>>;

  it.each([
    "ATTACH DATABASE '/tmp/x.db' AS o",
    "/* hi */ attach '/tmp/x.db' as o",
    "-- hi\nATTACH '/tmp/x.db' AS o",
    "VACUUM INTO '/tmp/x.db'",
    "vacuum/**/main/**/into '/tmp/x.db'",
  ])("refuses %s", async (sql) => {
    expect(await q(sql)).toMatchObject({ blocked: true });
  });

  it("tells product from production", async () => {
    expect((await q("select 'attach'", "products.db")).blocked).toBeUndefined();
    for (const f of ["prod.db", "production.db", "prodDb.sqlite", "my_prod_copy.db"]) {
      expect(await q("select 1", f)).toMatchObject({ blocked: true });
    }
  });
});

describe("timeouts", () => {
  it("kill the whole process tree and return on time", async () => {
    const marker = `7${Math.floor(Math.random() * 1e5)}`;
    const started = Date.now();
    const r = await commandRun({ sandbox_id: sid, command: `sleep ${marker}; echo x`, timeout_seconds: 1 });
    expect(r).toMatchObject({ status: "timeout", timed_out: true });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(execFileSync("ps", ["-axo", "command"]).toString()).not.toContain(`sleep ${marker}`);
  }, 15_000);

  it("cover a background child that keeps the output open", async () => {
    const started = Date.now();
    const r = await commandRun({ sandbox_id: sid, command: "sleep 8 & echo started", timeout_seconds: 1 });
    expect(r.status).toBe("timeout");
    expect(r.stdout).toContain("started");
    expect(Date.now() - started).toBeLessThan(3_000);
  }, 15_000);

  it("a command killed by someone else is failed, not timed out", async () => {
    const r = await commandRun({ sandbox_id: sid, command: "kill -9 $$" });
    expect(r).toMatchObject({ status: "failed", timed_out: false });
  });
});

describe("a command refused by policy", () => {
  it("is blocked, with the reason", async () => {
    expect(await commandRun({ sandbox_id: sid, command: "sudo true" })).toMatchObject({ status: "blocked" });
    for (const runs of [1, 3]) {
      const r = await testRun({ sandbox_id: sid, type: "unit", command: `sudo true ${runs}`, runs, parser: "tap" });
      expect(r).toMatchObject({ status: "blocked", reason: expect.stringContaining("policy denied") });
      expect(r.failures![0]!.message).toContain("policy denied");
    }
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { runEvidence } from "../src/evidence.js";
import type { Flags } from "../src/flags.js";

const exec = promisify(execFile);
const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(cliRoot, "../..");
const shim = path.join(repoRoot, "skills/self-test/scripts/evidence");

const f = (extra: Record<string, string | boolean> = {}): Flags => ({ _: [], ...extra });
const ok = (cmd: string, input: unknown, flags = f()) => {
  const r = runEvidence(cmd, flags, typeof input === "string" ? input : JSON.stringify(input));
  return r;
};

describe("evidence: interpretation commands", () => {
  it("extract-ac reads criteria from markdown", () => {
    const r = ok(
      "extract-ac",
      "## Acceptance criteria\n- Given a cart, when I pay, then an order exists\n- Reject negatives\n",
    );
    expect(r.code).toBe(0);
    const out = r.out as { items: Array<{ id: string; kind: string }> };
    expect(out.items.map((i) => [i.id, i.kind])).toEqual([
      ["AC-1", "gwt"],
      ["AC-2", "list"],
    ]);
  });

  it("extract-ac honours --start-id and rejects a bad one", () => {
    const r = ok("extract-ac", "## AC\n- one\n", f({ "start-id": "5" }));
    expect((r.out as { items: Array<{ id: string }> }).items[0]!.id).toBe("AC-5");
    expect(ok("extract-ac", "x", f({ "start-id": "0" })).code).toBe(2);
  });

  it("detect-ticket ranks keys from collected texts", () => {
    const r = ok("detect-ticket", {
      texts: [
        { kind: "branch", text: "feat/mm-2527-rac" },
        { kind: "commit", text: "MM-2527 add rac" },
      ],
    });
    expect(r.out).toMatchObject({ key: "MM-2527", confidence: "high", question: null });
  });

  it("scope matches related tests with reasons", () => {
    const r = ok("scope", {
      changed: ["src/orders/create.ts"],
      tests: ["src/orders/create.test.ts", "src/users/list.test.ts"],
    });
    expect(r.out).toEqual({
      suggested: [{ path: "src/orders/create.test.ts", reasons: ["co-located", "same feature"] }],
    });
  });

  it("parse-results normalizes TAP output", () => {
    const r = ok("parse-results", "TAP version 13\nok 1 - adds\nnot ok 2 - subtracts\n1..2\n", f({ parser: "tap" }));
    const cases = (r.out as { cases: Array<{ name: string; status: string }> }).cases;
    expect(cases.map((c) => c.status)).toEqual(["passed", "failed"]);
  });

  it("parse-results requires a known parser", () => {
    expect(ok("parse-results", "", f()).code).toBe(2);
    expect(ok("parse-results", "", f({ parser: "nope" })).code).toBe(2);
  });

  it("assert exits 1 when any assertion fails, 0 when all pass", () => {
    expect(ok("assert", { kind: "equals", actual: 1, expected: 1 }).code).toBe(0);
    const r = ok("assert", [
      { kind: "equals", actual: 1, expected: 1 },
      { kind: "equals", actual: 1, expected: 2 },
    ]);
    expect(r.code).toBe(1);
    expect((r.out as { passed: boolean }).passed).toBe(false);
  });

  it("assert refuses snapshot kinds, which need a sandbox", () => {
    const r = ok("assert", { kind: "snapshot_matches", actual: "x", name: "a" });
    expect(r.code).toBe(2);
    expect((r.out as { error: string }).error).toMatch(/sandbox/);
  });

  it("report gives the verdict and exit code; --strict fails partial results", () => {
    const passed = { results: [{ id: "a", name: "a", type: "unit", status: "passed" }] };
    expect(ok("report", passed)).toMatchObject({ code: 0, out: { status: "passed" } });

    const failed = { results: [{ id: "a", name: "a", type: "unit", status: "failed" }] };
    expect(ok("report", failed)).toMatchObject({ code: 1, out: { status: "failed" } });

    const partial = { results: [{ id: "a", name: "a", type: "unit", status: "not_run" }] };
    expect(ok("report", partial).code).toBe(0);
    expect(ok("report", partial, f({ strict: true })).code).toBe(1);
  });

  it("report caps the status when an AC is uncovered", () => {
    const r = ok("report", {
      results: [{ id: "a", name: "a", type: "unit", status: "passed" }],
      ac: [
        { id: "AC-1", criterion: "x", covered_by: ["a"] },
        { id: "AC-2", criterion: "y", covered_by: [] },
      ],
    });
    expect((r.out as { status: string }).status).toBe("partially_verified");
  });

  it("report-diff flags regressions", () => {
    const base = { status: "passed", checks: [{ name: "a", type: "unit", status: "passed" }] };
    const head = { status: "failed", checks: [{ name: "a", type: "unit", status: "failed" }] };
    expect(ok("report-diff", { base, head }).out).toMatchObject({ has_regressions: true });
  });

  it("flip compares base and head test results and exits 1 only when a case failed", () => {
    const base = [{ id: "a", name: "a", type: "unit", status: "failed" }];
    const head = [{ id: "a", name: "a", type: "unit", status: "passed" }];
    expect(ok("flip", { base, head })).toMatchObject({
      code: 0,
      out: { verdict: "proven", summary: { proves_change: 1 } },
    });
    const broken = [{ id: "a", name: "a", type: "unit", status: "failed" }];
    expect(ok("flip", { base, head: broken })).toMatchObject({ code: 1, out: { verdict: "failed" } });
    expect(ok("flip", { base: { results: base }, head: { results: head } }).code).toBe(0);
    expect(ok("flip", { base, head: "nope" }).code).toBe(2);
  });

  it("report-diff accepts baseline history files that wrap the report", () => {
    const base = {
      key: "MM-1@latest",
      report: { status: "passed", checks: [{ name: "a", type: "unit", status: "passed" }] },
    };
    const head = { status: "passed", checks: [{ name: "a", type: "unit", status: "passed" }] };
    expect(ok("report-diff", { base, head }).out).toMatchObject({ has_regressions: false, unchanged: 1 });
  });

  it("baseline-key builds a filename-safe key", () => {
    expect(ok("baseline-key", "", f({ ticket: "MM-1", branch: "feat/MM-1 x" })).out).toEqual({
      key: "MM-1@feat-MM-1-x",
    });
    expect(ok("baseline-key", "", f()).code).toBe(2);
  });

  it("bad JSON, bad shape and unknown commands are input errors", () => {
    expect(ok("report", "nope").code).toBe(2);
    expect(ok("report", { results: "x" }).code).toBe(2);
    expect(ok("frobnicate", "").code).toBe(2);
  });
});

describe("evidence: skill shim", () => {
  // Keep only node on PATH so the shim takes the checkout fallback, not a global install.
  const env = { ...process.env, PATH: [path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter) };

  it("report-diff --base/--head reads saved report files", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-diff-"));
    const base = path.join(dir, "base.json");
    const head = path.join(dir, "head.json");
    await fs.writeFile(
      base,
      JSON.stringify({ report: { status: "passed", checks: [{ name: "a", type: "unit", status: "passed" }] } }),
    );
    await fs.writeFile(
      head,
      JSON.stringify({ status: "failed", checks: [{ name: "a", type: "unit", status: "failed" }] }),
    );
    const { stdout } = await exec(shim, ["report-diff", "--base", base, "--head", head], { env });
    expect(JSON.parse(stdout)).toMatchObject({
      has_regressions: true,
      regressions: [{ name: "a", from: "passed", to: "failed" }],
    });
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("scripts/evidence runs the built CLI from the checkout", async () => {
    const { stdout } = await exec(shim, ["baseline-key", "--ticket", "AB-12"], { env });
    expect(JSON.parse(stdout)).toEqual({ key: "AB-12@detached" });
  });
});

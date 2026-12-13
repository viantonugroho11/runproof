import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { createSandbox } from "../../src/runtime/sandbox.js";
import { coverageReport } from "../../src/tools/coverage-report.js";
import { mergeLimits } from "../../src/runtime/resource-limits.js";

const tmp = "/tmp/runproof-cov-fixtures";
let sb: Awaited<ReturnType<typeof createSandbox>>;

beforeAll(async () => {
  await fs.mkdir(tmp, { recursive: true });
  const istanbul = {
    "src/a.ts": { s: { "0": 1, "1": 1, "2": 0 } },
    "src/b.ts": { s: { "0": 0, "1": 0 } },
  };
  await fs.writeFile(path.join(tmp, "istanbul.json"), JSON.stringify(istanbul));

  const gocover = ["mode: set", "pkg/a.go:1.1,3.2 5 3", "pkg/a.go:4.1,6.2 2 0", "pkg/b.go:1.1,2.2 1 1"].join("\n");
  await fs.writeFile(path.join(tmp, "cover.out"), gocover);

  const lcov = ["SF:src/a.js", "LF:10", "LH:7", "end_of_record", "SF:src/b.js", "LF:4", "LH:4", "end_of_record"].join(
    "\n",
  );
  await fs.writeFile(path.join(tmp, "lcov.info"), lcov);

  sb = await createSandbox({
    workspace: tmp,
    runtime: "process",
    network: { mode: "restricted", allowHosts: [] },
    limits: mergeLimits(),
    artifactsDir: ".sandbox/artifacts",
  });
});

describe("coverage parsers", () => {
  it("parses istanbul", async () => {
    const r = await coverageReport({ sandbox_id: sb.id, format: "istanbul", path: "istanbul.json" });
    expect(r.lines).toBe(5);
    expect(r.covered).toBe(2);
  });
  it("parses gocover", async () => {
    const r = await coverageReport({ sandbox_id: sb.id, format: "gocover", path: "cover.out" });
    expect(r.lines).toBe(8);
    expect(r.covered).toBe(6);
  });
  it("parses lcov", async () => {
    const r = await coverageReport({ sandbox_id: sb.id, format: "lcov", path: "lcov.info" });
    expect(r.lines).toBe(14);
    expect(r.covered).toBe(11);
  });
});

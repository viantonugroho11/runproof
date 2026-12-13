import { describe, it, expect, afterAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config/config.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { commandRun } from "../../src/tools/command-run.js";
import { testRun } from "../../src/tools/test-run.js";
import { buildReport as report, evaluate as assertTool } from "@ai-self-test/evidence";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const sampleDir = path.join(repoRoot, "examples/node-service");
const cfg = loadConfig();

let sandboxId: string | undefined;

afterAll(async () => {
  if (sandboxId) await sandboxDestroy({ sandbox_id: sandboxId });
});

describe("MCP lifecycle: create → run → assert → report", () => {
  it("creates a sandbox and runs a command", async () => {
    const sb = await sandboxCreate({ workspace: sampleDir }, cfg);
    sandboxId = sb.sandbox_id;
    expect(sb.status).toBe("ready");

    const r = await commandRun({ sandbox_id: sb.sandbox_id, command: "echo hello-sandbox" });
    expect(r.status).toBe("passed");
    expect(r.stdout).toContain("hello-sandbox");
  });

  it("rejects dangerous commands via policy", async () => {
    const sb = sandboxId!;
    const r = await commandRun({ sandbox_id: sb, command: "rm -rf /" });
    expect(r.status).toBe("failed");
    expect(r.stderr).toContain("policy denied");
  });

  it("times out long-running commands", async () => {
    const sb = sandboxId!;
    const r = await commandRun({ sandbox_id: sb, command: "sleep 5", timeout_seconds: 1 });
    expect(r.timed_out).toBe(true);
    expect(r.status).toBe("timeout");
  });

  it("test_run normalizes a passing test invocation", async () => {
    const sb = sandboxId!;
    const r = await testRun({
      sandbox_id: sb,
      type: "custom",
      command: "node -e 'console.log(\"ok\")'",
    });
    expect(r.status).toBe("passed");
  });

  it("assert deterministic pass/fail", () => {
    expect(assertTool({ kind: "equals", actual: 1, expected: 1 }).passed).toBe(true);
    expect(assertTool({ kind: "http_status", actual: 500, expected: 201 }).passed).toBe(false);
  });

  it("report classifies partially_verified when e2e is not_run", () => {
    const rep = report({
      results: [
        { id: "u1", name: "unit", type: "unit", status: "passed" },
        { id: "e1", name: "e2e", type: "e2e", status: "not_run" },
      ],
    });
    expect(rep.status).toBe("partially_verified");
  });
});

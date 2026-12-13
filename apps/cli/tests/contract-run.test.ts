import fs from "node:fs/promises";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { fileCheck, runContractFile, type ContractRunOptions } from "../src/contract/runner.js";
import { mcpExecutor } from "../src/contract/executor.js";
import { repoRoot, serverJs, tmpWorkspace } from "./helpers.js";

async function run(file: string, opts: ContractRunOptions = {}) {
  const exec = await mcpExecutor(serverJs);
  try {
    return await runContractFile(file, exec, opts);
  } finally {
    await exec.close();
  }
}

describe("file_assert step", () => {
  it("cannot escape the workspace", async () => {
    const ws = await tmpWorkspace();
    expect((await fileCheck(ws, "/etc/hosts", "exists")).message).toMatch(/path denied/);
    expect((await fileCheck(ws, "../../../etc/hosts", "equals", "")).message).toMatch(/path denied/);
    await fs.symlink("/etc/hosts", path.join(ws, "link"));
    expect((await fileCheck(ws, "link", "contains", "x")).message).toMatch(/path denied/);
  });

  it("checks content inside the workspace", async () => {
    const ws = await tmpWorkspace();
    await fs.writeFile(path.join(ws, "a.json"), '{"name":"x"}');
    expect((await fileCheck(ws, "a.json", "contains", '"x"')).passed).toBe(true);
    expect((await fileCheck(ws, "missing", "not_exists")).passed).toBe(true);
    expect(
      (await fileCheck(ws, "a.json", "json_schema", undefined, { type: "object", required: ["name"] })).passed,
    ).toBe(true);
  });
});

describe("ai-self-test run: contract through the MCP server", () => {
  it("executes the v2 example end-to-end", async () => {
    // Random port: a fixed one collides with parallel or leftover runs on CI.
    const port = 5000 + Math.floor(Math.random() * 500);
    const rep = (await run(path.join(repoRoot, "examples/contracts/orders-api-v2.yaml"), { vars: { port } })) as {
      status: string;
      summary: { total: number; passed: number };
      checks: Array<{ type: string }>;
      failures: unknown[];
    };
    expect(rep.status, JSON.stringify(rep.failures, null, 2)).toBe("passed");
    expect(rep.summary.total).toBe(5);
    expect(new Set(rep.checks.map((c) => c.type))).toEqual(new Set(["unit", "api", "custom"]));
  }, 60_000);

  it("reports declared-but-unexercised levels as not_run and wrong expectations as failed", async () => {
    const ws = await tmpWorkspace();
    const file = path.join(ws, "c.yaml");
    await fs.writeFile(
      file,
      [
        "version: 2",
        "name: levels",
        "test_levels: [unit, e2e]",
        "steps:",
        "  - kind: command",
        "    command: exit 3",
        "    expect_exit: 0",
        "    level: unit",
        "  - kind: assert",
        "    assert_kind: equals",
        "    actual: ${steps.nope.value}",
        "    expected: 1",
      ].join("\n"),
    );
    const rep = (await run(file)) as unknown as {
      status: string;
      checks: Array<{ name: string; type: string; status: string }>;
    };
    expect(rep.status).toBe("failed");
    expect(rep.checks.map((c) => [c.type, c.status])).toEqual([
      ["unit", "failed"],
      ["custom", "blocked"],
      ["e2e", "not_run"],
    ]);
  });
});

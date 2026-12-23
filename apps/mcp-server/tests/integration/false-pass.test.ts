import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.js";
import { commandRun } from "../../src/tools/command-run.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { testRun, type TestRunInput } from "../../src/tools/test-run.js";

let ws: string;
let sid: string;
const run = (input: Omit<TestRunInput, "sandbox_id" | "type">) =>
  testRun({ sandbox_id: sid, type: "unit", ...input } as TestRunInput);

beforeAll(async () => {
  ws = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-false-pass-"));
  sid = (await sandboxCreate({ workspace: ws }, loadConfig())).sandbox_id;
});
afterAll(async () => {
  await sandboxDestroy({ sandbox_id: sid });
  await fs.rm(ws, { recursive: true, force: true });
});

describe("test_run with a parser never passes without per-case evidence", () => {
  it("zero parsed cases is unknown", async () => {
    const r = await run({ command: "echo nothing", parser: "tap" });
    expect(r).toMatchObject({ status: "unknown", parse_error: "parser found no test cases" });
  });

  it("unparseable output is unknown", async () => {
    const r = await run({ command: "echo not json", parser: "vitest" });
    expect(r.status).toBe("unknown");
    expect(r.parse_error).toBeTruthy();
  });

  it("every case skipped is not_run; some skipped still passes", async () => {
    expect((await run({ command: "echo 'ok 1 - a # SKIP'", parser: "tap" })).status).toBe("not_run");
    expect((await run({ command: "printf 'ok 1 - a # SKIP\\nok 2 - b\\n'", parser: "tap" })).status).toBe("passed");
  });

  it("a non-zero exit stays failed even when nothing parses", async () => {
    expect((await run({ command: "echo nothing; exit 3", parser: "tap" })).status).toBe("failed");
  });

  it("a flaky case marks the result flaky", async () => {
    const report = {
      suites: [{ specs: [{ title: "x", tests: [{ status: "flaky", results: [{ status: "passed" }] }] }] }],
    };
    const r = await run({ command: `echo '${JSON.stringify(report)}'`, parser: "playwright" });
    expect(r).toMatchObject({ status: "passed", flaky: true });
  });
});

describe("report_file", () => {
  it("left over from an earlier run is not evidence", async () => {
    await fs.writeFile(path.join(ws, "old.tap"), "ok 1 - from yesterday\n");
    const r = await run({ command: "echo did not write", parser: "tap", report_file: "old.tap" });
    expect(r.status).toBe("unknown");
    expect(r.cases).toBeUndefined();
    expect(r.parse_error).toMatch(/not written by this run/);
  });

  it("rewritten with identical content is accepted", async () => {
    const input = { command: "echo 'ok 1 - same' > same.tap", parser: "tap" as const, report_file: "same.tap" };
    expect((await run(input)).status).toBe("passed");
    expect((await run(input)).status).toBe("passed");
  });

  it("cases come from the attempt being reported, not the last one", async () => {
    const r = await run({
      command: "if [ -f ran ]; then echo 'ok 1 - t' > r.tap; else touch ran; echo 'not ok 1 - t' > r.tap; exit 1; fi",
      parser: "tap",
      report_file: "r.tap",
      runs: 2,
      mode: "detect_flake",
    });
    expect(r).toMatchObject({ status: "failed", flaky: true });
    expect(r.cases!.map((c) => c.status)).toEqual(["failed"]);
  });
});

describe("output longer than the display limit", () => {
  const script = (secret: string) =>
    `for(let i=1;i<=9000;i++)console.log("ok "+i+" - padding padding test "+i);console.log("not ok 9001 - last ${secret}");process.exitCode=1`;

  it("is parsed in full, redacted, and still returned truncated", async () => {
    const token = `ghp_${"a".repeat(36)}`;
    const r = await run({ command: `node -e '${script(token)}'`, parser: "tap" });
    expect(r.cases).toHaveLength(9001);
    expect(r.failures).toHaveLength(1);
    expect(r.failures![0]!.message).toContain("last [REDACTED:github_pat]");
    expect(r.stdout!.length).toBeLessThan(201_000);
    expect(JSON.stringify(r)).not.toContain(token);
  });

  it("command_run does not return the full output", async () => {
    const r = await commandRun({ sandbox_id: sid, command: `node -e '${script("x")}'` });
    expect(JSON.stringify(r).length).toBeLessThan(230_000);
  });
});

import { describe, it, expect } from "vitest";
import { parseJUnit, parseJestLike, parsePlaywright, parseGoTest, parseTap } from "../src/index.js";

describe("junit parser", () => {
  it("parses pass / failure / error / skipped cases", () => {
    const xml = `<?xml version="1.0"?>
<testsuites><testsuite name="s">
  <testcase classname="orders" name="creates" time="0.012"/>
  <testcase classname="orders" name="rejects &lt;0&gt;" time="0.003"><failure message="expected 400">AssertionError: 201 != 400</failure></testcase>
  <testcase classname="orders" name="boom"><error message="TypeError"/></testcase>
  <testcase classname="orders" name="later"><skipped/></testcase>
</testsuite></testsuites>`;
    const r = parseJUnit(xml);
    expect(r.map((c) => c.status)).toEqual(["passed", "failed", "failed", "not_run"]);
    expect(r[0]).toMatchObject({ name: "orders › creates", durationMs: 12 });
    expect(r[1]!.name).toBe("orders › rejects <0>");
    expect(r[1]!.failures![0]!.message).toContain("expected 400");
    expect(r[1]!.failures![0]!.message).toContain("201 != 400");
  });
});

describe("vitest/jest json parser", () => {
  it("returns one result per assertion, tolerating a banner before the JSON", () => {
    const out = `some banner\n${JSON.stringify({
      testResults: [
        {
          name: "/p/a.test.ts",
          assertionResults: [
            { fullName: "math adds", status: "passed", duration: 2 },
            { ancestorTitles: ["math"], title: "divides", status: "failed", failureMessages: ["Expected 2"] },
            { title: "todo", status: "todo" },
          ],
        },
        { name: "/p/broken.test.ts", status: "failed", message: "SyntaxError", assertionResults: [] },
      ],
    })}`;
    const r = parseJestLike(out);
    expect(r.map((c) => [c.name, c.status])).toEqual([
      ["math adds", "passed"],
      ["math › divides", "failed"],
      ["todo", "not_run"],
      ["/p/broken.test.ts", "failed"],
    ]);
  });
});

describe("playwright json parser", () => {
  it("walks nested suites and maps expected/unexpected/skipped/flaky", () => {
    const json = {
      suites: [
        {
          title: "login.spec.ts",
          file: "login.spec.ts",
          specs: [],
          suites: [
            {
              title: "login",
              specs: [
                {
                  title: "ok",
                  file: "login.spec.ts",
                  line: 3,
                  tests: [{ projectName: "chromium", status: "expected", results: [{ duration: 10 }] }],
                },
                {
                  title: "bad",
                  file: "login.spec.ts",
                  line: 9,
                  tests: [{ status: "unexpected", results: [{ duration: 5, error: { message: "timeout" } }] }],
                },
                { title: "flaky", tests: [{ status: "flaky", results: [{ duration: 1 }, { duration: 1 }] }] },
                { title: "skip", tests: [{ status: "skipped", results: [] }] },
              ],
            },
          ],
        },
      ],
    };
    const r = parsePlaywright(JSON.stringify(json));
    expect(r.map((c) => c.status)).toEqual(["passed", "failed", "passed", "not_run"]);
    expect(r[0]!.name).toBe("login › ok [chromium]");
    expect(r[1]!.failures![0]).toMatchObject({ message: "timeout", location: "login.spec.ts:9" });
    expect((r[2] as { flaky?: boolean }).flaky).toBe(true);
  });
});

describe("go test -json parser", () => {
  it("keeps per-test status and failure output", () => {
    const lines = [
      { Action: "run", Package: "ex/order", Test: "TestOK" },
      { Action: "pass", Package: "ex/order", Test: "TestOK", Elapsed: 0.01 },
      { Action: "run", Package: "ex/order", Test: "TestBad" },
      { Action: "output", Package: "ex/order", Test: "TestBad", Output: "=== RUN   TestBad\n" },
      { Action: "output", Package: "ex/order", Test: "TestBad", Output: "    order_test.go:12: want 400 got 201\n" },
      { Action: "fail", Package: "ex/order", Test: "TestBad", Elapsed: 0 },
      { Action: "skip", Package: "ex/order", Test: "TestSkip" },
      { Action: "pass", Package: "ex/order" },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n");
    const r = parseGoTest(lines);
    expect(r.map((c) => [c.name, c.status])).toEqual([
      ["ex/order.TestOK", "passed"],
      ["ex/order.TestBad", "failed"],
      ["ex/order.TestSkip", "not_run"],
    ]);
    expect(r[1]!.failures![0]!.message).toBe("order_test.go:12: want 400 got 201");
  });
});

describe("tap parser", () => {
  it("parses node --test tap output and ignores parent summaries", () => {
    const tap = `TAP version 13
# Subtest: suite
    # Subtest: child ok
    ok 1 - child ok
      ---
      duration_ms: 1.5
      ...
    # Subtest: child bad
    not ok 2 - child bad
      ---
      duration_ms: 2
      error: 'Expected values to be strictly equal'
      ...
    1..2
not ok 1 - suite
  ---
  duration_ms: 5
  ...
# Subtest: skipped one
ok 2 - skipped one # SKIP
1..2`;
    const r = parseTap(tap);
    expect(r.map((c) => [c.name, c.status])).toEqual([
      ["child ok", "passed"],
      ["child bad", "failed"],
      ["skipped one", "not_run"],
    ]);
    expect(r[0]!.durationMs).toBe(2);
    expect(r[1]!.failures![0]!.message).toContain("strictly equal");
  });
});

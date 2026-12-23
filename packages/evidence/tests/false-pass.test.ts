import { describe, it, expect } from "vitest";
import { buildReport, diffReports, evaluate, flipCheck, parseJUnit, parsePlaywright, parseTap } from "../src/index.js";

// Each case here once let a run look better than its evidence.

const pw = JSON.stringify({
  suites: [
    { specs: [{ title: "x", tests: [{ status: "flaky", results: [{ status: "failed" }, { status: "passed" }] }] }] },
  ],
});

describe("report: flaky cases", () => {
  const result = {
    id: "t1",
    name: "e2e",
    type: "e2e" as const,
    status: "passed" as const,
    cases: parsePlaywright(pw),
  };

  it("a flaky case caps the status and is counted", () => {
    const rep = buildReport({ results: [result] });
    expect(rep.status).toBe("partially_verified");
    expect(rep.summary.flaky).toBe(1);
    expect(rep.checks[0]!.flaky).toBe(true);
  });

  it("an AC covered by a flaky case, or by its suite, is unknown", () => {
    const ac = [
      { id: "AC-1", criterion: "case", covered_by: ["t1::x"] },
      { id: "AC-2", criterion: "suite", covered_by: ["t1"] },
    ];
    expect(buildReport({ results: [result], ac }).ac_matrix!.map((a) => a.status)).toEqual(["unknown", "unknown"]);
  });
});

describe("duplicate names", () => {
  const c = (status: string, extra = {}) => ({ id: "x", name: "t", type: "unit", status, ...extra });

  it.each([
    [["failed"], ["failed", "passed"], "failed"],
    [["failed"], ["passed", "failed"], "failed"],
    [["failed", "passed"], ["passed", "passed"], "proven"],
    [["passed", "failed"], ["passed", "passed"], "proven"],
    // The failing twin may simply be gone, so this proves nothing.
    [["failed", "passed"], ["passed"], "unknown"],
    [["passed", "passed"], ["passed", "passed"], "weak"],
  ])("flip base %j head %j -> %s", (base, head, want) => {
    expect(flipCheck({ base: base.map((s) => c(s)), head: head.map((s) => c(s)) }).verdict).toBe(want);
  });

  it("a flaky pass on head does not prove a change", () => {
    expect(flipCheck({ base: [c("failed")], head: [c("passed", { flaky: true })] }).verdict).toBe("unknown");
  });

  it("report-diff sees a regression hidden behind a passing twin", () => {
    const d = diffReports({ checks: [c("passed"), c("passed")] }, { checks: [c("failed"), c("passed")] });
    expect(d.regressions).toHaveLength(1);
  });
});

describe("parsers keep every case", () => {
  it("tap: names containing #", () => {
    const text = [
      "ok 1 - a",
      "not ok 2 - fix bug #12",
      "ok 3 - escaped \\#7",
      "ok 4 - slow # time=12ms",
      "ok 5 - later # SKIP flaky env",
      "not ok 6 - someday # TODO",
      "ok 7 - issue #3 # SKIP",
    ].join("\r\n");
    expect(parseTap(text).map((c) => [c.name, c.status])).toEqual([
      ["a", "passed"],
      ["fix bug #12", "failed"],
      ["escaped #7", "passed"],
      ["slow", "passed"],
      ["later", "not_run"],
      ["someday", "not_run"],
      ["issue #3", "not_run"],
    ]);
  });

  it("junit: raw > inside attributes", () => {
    const xml =
      '<testcase name="a > b"/><testcase name="c"><failure message="1 > 0"/></testcase><testcase name=\'d\'></testcase>';
    expect(parseJUnit(xml).map((c) => [c.name, c.status])).toEqual([
      ["a > b", "passed"],
      ["c", "failed"],
      ["d", "passed"],
    ]);
  });
});

describe("assertions", () => {
  const check = (schema: unknown, actual: unknown) => evaluate({ kind: "json_schema", schema, actual });

  it.each([
    ["enum", { type: "string", enum: ["a"] }, "a", "zzz"],
    ["minimum", { type: "number", minimum: 0 }, 1, -5],
    ["integer", { type: "integer" }, 1, 1.5],
    ["additionalProperties", { type: "object", properties: {}, additionalProperties: false }, {}, { x: 1 }],
    ["pattern", { type: "string", pattern: "^A-" }, "A-1", "B-1"],
    ["format", { type: "string", format: "uuid" }, "7f1c2b9e-0b1a-4c57-9b53-0d3b3a6a5f10", "nope"],
    ["required without type", { required: ["id"] }, { id: 1 }, {}],
    [
      "2020-12 prefixItems",
      { $schema: "https://json-schema.org/draft/2020-12/schema", prefixItems: [{ type: "string" }] },
      ["a"],
      [1],
    ],
  ])("json_schema enforces %s", (_name, schema, good, bad) => {
    expect(check(schema, good)).toMatchObject({ passed: true });
    expect(check(schema, bad).passed).toBe(false);
  });

  it("json_schema fails on a keyword it cannot enforce", () => {
    expect(check({ type: "number", minimun: 0 }, 1)).toMatchObject({
      passed: false,
      message: expect.stringContaining("minimun"),
    });
  });

  it("json_schema can check the same $id twice", () => {
    const schema = { $id: "https://example.test/order", type: "object" };
    expect(check(schema, {}).passed).toBe(true);
    expect(check({ ...schema }, {}).passed).toBe(true);
  });

  it.each(["equals", "not_equals", "contains", "matches", "json_path", "stdout_contains"] as const)(
    "%s without expected never passes",
    (kind) => {
      expect(evaluate({ kind, actual: {}, path: "$.nope" })).toMatchObject({
        passed: false,
        message: expect.stringContaining("expected"),
      });
    },
  );
});

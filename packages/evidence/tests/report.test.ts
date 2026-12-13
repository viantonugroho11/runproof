import { describe, it, expect } from "vitest";
import { buildReport as report } from "../src/index.js";

describe("report aggregation", () => {
  it("reports passed when all pass", () => {
    const r = report({
      results: [
        { id: "1", name: "a", type: "unit", status: "passed" },
        { id: "2", name: "b", type: "e2e", status: "passed" },
      ],
    });
    expect(r.status).toBe("passed");
    expect(r.summary).toMatchObject({ total: 2, passed: 2, failed: 0 });
  });
  it("reports failed when any fail", () => {
    const r = report({
      results: [
        { id: "1", name: "a", type: "unit", status: "passed" },
        { id: "2", name: "b", type: "e2e", status: "failed", failures: [{ message: "boom" }] },
      ],
    });
    expect(r.status).toBe("failed");
    expect(r.failures).toHaveLength(1);
  });
  it("reports partially_verified when e2e not_run", () => {
    const r = report({
      results: [
        { id: "1", name: "a", type: "unit", status: "passed" },
        { id: "2", name: "b", type: "e2e", status: "not_run" },
      ],
    });
    expect(r.status).toBe("partially_verified");
  });
  it("flaky passes and empty runs are never a clean pass", () => {
    const flaky = report({ results: [{ id: "1", name: "a", type: "unit", status: "passed", flaky: true }] });
    expect(flaky.status).toBe("partially_verified");
    expect(flaky.summary.flaky).toBe(1);
    const empty = report({ results: [] });
    expect(empty.status).toBe("partially_verified");
    expect(empty.notes).toContain("no checks were executed");
  });
  it("llm_judgment evidence never contributes to passed", () => {
    const r = report({
      results: [{ id: "1", name: "a", type: "unit", status: "not_run" }],
      evidence: [{ kind: "llm_judgment", data: { verdict: "pass" }, timestamp: "t" }],
    });
    expect(r.status).toBe("partially_verified");
    expect(r.summary.passed).toBe(0);
    expect(r.summary.llm_judgments).toBe(1);
  });
  it("cross-references evidence sharing a request id with the failure", () => {
    const r = report({
      results: [
        {
          id: "1",
          name: "POST /orders",
          type: "api",
          status: "failed",
          failures: [{ message: "expected 201 got 500", request_id: "rid-42" }],
        },
      ],
      evidence: [
        { kind: "http", data: { request_id: "rid-42", status: 500 }, timestamp: "t1" },
        { kind: "log_search", data: { matches: [{ line: "request_id=rid-42 boom" }] }, timestamp: "t2" },
        { kind: "http", data: { request_id: "rid-other", status: 200 }, timestamp: "t3" },
      ],
    });
    expect(r.failures[0]!.request_ids).toEqual(["rid-42"]);
    expect(r.failures[0]!.related_evidence!.map((e) => e.timestamp)).toEqual(["t1", "t2"]);
  });
  it("summarizes per-case results", () => {
    const r = report({
      results: [
        {
          id: "1",
          name: "suite",
          type: "unit",
          status: "failed",
          cases: [
            { id: "c1", name: "x", type: "unit", status: "passed" },
            { id: "c2", name: "y", type: "unit", status: "failed" },
          ],
        },
      ],
    });
    expect(r.cases).toEqual({ total: 2, passed: 1, failed: 1, not_run: 0 });
  });
});

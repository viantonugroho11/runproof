import { describe, it, expect } from "vitest";
import { buildReport as report } from "../src/index.js";

const results = [
  { id: "unit", name: "unit manage-segmentation", type: "unit" as const, status: "passed" as const },
  {
    id: "e2e",
    name: "mm-2527 e2e",
    type: "e2e" as const,
    status: "failed" as const,
    cases: [
      { id: "c1", name: "shows RAC filter chip", type: "e2e" as const, status: "passed" as const },
      { id: "c2", name: "creates segment", type: "e2e" as const, status: "failed" as const },
    ],
  },
  { id: "skip", name: "skipped", type: "e2e" as const, status: "not_run" as const },
];

describe("report AC matrix", () => {
  it("derives a status per AC, including case references", () => {
    const r = report({
      results,
      ticket: { key: "MM-2527", summary: "RAC segmentation", sources: [{ kind: "confluence", ref: "123@14" }] },
      ac: [
        { id: "AC-1", criterion: "a", covered_by: ["unit", "e2e::shows RAC filter chip"] },
        { id: "AC-2", criterion: "b", covered_by: ["e2e::creates segment"] },
        { id: "AC-3", criterion: "c", manual: { reason: "needs live SSO" } },
        { id: "AC-4", criterion: "d" },
        { id: "AC-5", criterion: "e", covered_by: ["unti"] },
        { id: "AC-6", criterion: "f", not_applicable: { reason: "web only" } },
        { id: "AC-7", criterion: "g", covered_by: ["skip"] },
      ],
    });
    const st = Object.fromEntries(r.ac_matrix!.map((a) => [a.id, a.status]));
    expect(st).toEqual({
      "AC-1": "passed",
      "AC-2": "failed",
      "AC-3": "manual",
      "AC-4": "not_covered",
      "AC-5": "unresolved_ref",
      "AC-6": "n_a",
      "AC-7": "not_run",
    });
    expect(r.ticket?.key).toBe("MM-2527");
    expect(r.ac_summary).toMatchObject({ total: 7, passed: 1, failed: 1, not_covered: 1, unresolved_ref: 1 });
  });

  it("an uncovered AC caps an all-green run at partially_verified", () => {
    const r = report({
      results: [results[0]!],
      ac: [
        { id: "AC-1", criterion: "a", covered_by: ["unit"] },
        { id: "AC-2", criterion: "b" },
      ],
    });
    expect(r.status).toBe("partially_verified");
  });

  it("all AC passed or n/a keeps passed", () => {
    const r = report({
      results: [results[0]!],
      ac: [
        { id: "AC-1", criterion: "a", covered_by: ["unit"] },
        { id: "AC-2", criterion: "b", not_applicable: { reason: "x" } },
      ],
    });
    expect(r.status).toBe("passed");
  });

  it("a flaky pass does not satisfy an AC", () => {
    const r = report({
      results: [{ ...results[0]!, flaky: true }],
      ac: [{ id: "AC-1", criterion: "a", covered_by: ["unit"] }],
    });
    expect(r.ac_matrix![0]!.status).toBe("unknown");
  });

  it("reports without ticket/ac are unchanged", () => {
    const r = report({ results: [results[0]!] });
    expect(r).not.toHaveProperty("ticket");
    expect(r).not.toHaveProperty("ac_matrix");
  });

  it("notes AC that rely on a whole suite without per-case results", () => {
    const r = report({ results, ac: [{ id: "AC-1", criterion: "a", covered_by: ["unit", "e2e::creates segment"] }] });
    expect(r.notes).toContain("whole suites without per-case results (unit)");
    const clean = report({ results, ac: [{ id: "AC-1", criterion: "a", covered_by: ["e2e::creates segment"] }] });
    expect(clean.notes).toBeUndefined();
  });

  it("an llm_judgment never makes an AC pass on its own, and a negative one blocks a pass", () => {
    const r = report({
      results: [results[0]!],
      ac: [
        { id: "AC-1", criterion: "message is clear", llm_judgment: { verdict: "pass" } },
        {
          id: "AC-2",
          criterion: "toast wording",
          covered_by: ["unit"],
          llm_judgment: { verdict: "fail", explanation: "jargon" },
        },
        { id: "AC-3", criterion: "copy", covered_by: ["unit"], llm_judgment: { verdict: "pass" } },
        { id: "AC-4", criterion: "copy", covered_by: ["unit"], llm_judgment: { verdict: "not_run" } },
      ],
    });
    const rows = Object.fromEntries(r.ac_matrix!.map((a) => [a.id, a]));
    expect(rows["AC-1"]).toMatchObject({ status: "manual", llm_judgment: { verdict: "pass" } });
    expect(rows["AC-2"]).toMatchObject({ status: "unknown", reason: "checks passed but llm_judgment is fail: jargon" });
    expect(rows["AC-3"]!.status).toBe("passed");
    expect(rows["AC-4"]!.status).toBe("passed");
    expect(r.status).toBe("partially_verified");
  });

  it("rejects malformed AC ids", () => {
    expect(() => report({ results: [], ac: [{ id: "1", criterion: "a" }] })).toThrow();
  });
});

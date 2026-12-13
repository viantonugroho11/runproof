import { describe, it, expect } from "vitest";
import { diffReports, ticketKey } from "../src/index.js";

const run = (status: string, ac: Array<[string, string, string?]>) => ({
  status,
  checks: [{ name: "unit", type: "unit", status: "passed" }],
  ticket: { key: "MM-2527" },
  ac_matrix: ac.map(([id, st, criterion]) => ({ id, status: st, criterion: criterion ?? id })),
});

describe("ticketKey", () => {
  it("is filename-safe", () => {
    expect(ticketKey("MM-2527", "feat/MM-2527-rac segmentation")).toBe("MM-2527@feat-MM-2527-rac-segmentation");
    expect(ticketKey("MM-1", undefined)).toBe("MM-1@detached");
  });
});

describe("diffReports AC", () => {
  it("reports AC regressions, fixes, additions, removals and reworded criteria", () => {
    const d = diffReports(
      run("passed", [
        ["AC-1", "passed"],
        ["AC-2", "failed"],
        ["AC-3", "passed", "old text"],
        ["AC-4", "manual"],
      ]),
      run("failed", [
        ["AC-1", "failed"],
        ["AC-2", "passed"],
        ["AC-3", "passed", "new text"],
        ["AC-5", "not_covered"],
      ]),
    );
    expect(d.ac).toMatchObject({
      regressions: [{ id: "AC-1", from: "passed", to: "failed" }],
      fixed: [{ id: "AC-2", from: "failed", to: "passed" }],
      added: [{ id: "AC-5", status: "not_covered" }],
      removed: [{ id: "AC-4", status: "manual" }],
      criterion_changed: ["AC-3"],
    });
    expect(d.ac?.ticket_changed).toBeUndefined();
  });
  it("omits the AC block for reports without a matrix", () => {
    const plain = { checks: [{ name: "a", type: "unit", status: "passed" }] };
    expect(diffReports(plain, plain).ac).toBeUndefined();
  });
});

describe("report diff", () => {
  it("classifies regressions, fixes, additions and removals", () => {
    const base = {
      status: "passed",
      checks: [
        { name: "create", type: "api", status: "passed" },
        { name: "reject", type: "api", status: "failed" },
        { name: "old", type: "unit", status: "passed" },
        { name: "same", type: "unit", status: "passed" },
      ],
    };
    const head = {
      status: "failed",
      checks: [
        { name: "create", type: "api", status: "failed" },
        { name: "reject", type: "api", status: "passed" },
        { name: "same", type: "unit", status: "passed" },
        { name: "new", type: "e2e", status: "not_run" },
      ],
    };
    const d = diffReports(base, head);
    expect(d.regressions).toEqual([{ name: "create", type: "api", from: "passed", to: "failed" }]);
    expect(d.fixed).toEqual([{ name: "reject", type: "api", from: "failed", to: "passed" }]);
    expect(d.added).toEqual([{ name: "new", type: "e2e", status: "not_run" }]);
    expect(d.removed).toEqual([{ name: "old", type: "unit", status: "passed" }]);
    expect(d.unchanged).toBe(1);
    expect(d.status_change).toEqual({ from: "passed", to: "failed" });
  });
});

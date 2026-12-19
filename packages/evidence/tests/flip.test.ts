import { describe, it, expect } from "vitest";
import { flipCheck, flipVerdict, flipOverall, type FlipCase } from "../src/index.js";

const c = (name: string, status: string, type = "unit") => ({ id: name, name, type, status });
const verdictOf = (base: string | undefined, head: string | undefined) => {
  const b = base === undefined ? [] : [c("t", base)];
  const h = head === undefined ? [] : [c("t", head)];
  return flipCheck({ base: b, head: h }).cases[0]!.verdict;
};

describe("flip verdict table", () => {
  it.each([
    ["failed", "passed", "proves_change"],
    ["passed", "passed", "weak_evidence"],
    [undefined, "passed", "proves_change_new"],
    ["blocked", "passed", "proves_change_new"],
    ["passed", "failed", "failed"],
    ["failed", "failed", "failed"],
    [undefined, "failed", "failed"],
    ["blocked", "failed", "failed"],
    ["passed", "blocked", "failed"],
    ["not_run", "passed", "unknown"],
    ["unknown", "passed", "unknown"],
    ["passed", "not_run", "unknown"],
    ["failed", "unknown", "unknown"],
    [undefined, "not_run", "unknown"],
  ])("base %s, head %s -> %s", (base, head, want) => {
    expect(verdictOf(base, head)).toBe(want);
  });

  it("a case only in base is not run on head -> unknown", () => {
    const r = flipCheck({ base: [c("gone", "failed")], head: [] });
    expect(r.cases).toEqual([{ id: "unit:gone", base: "failed", head: null, verdict: "unknown" }]);
  });

  it("keys by type and name, so same name in different types are separate cases", () => {
    const r = flipCheck({ base: [c("x", "failed", "unit")], head: [c("x", "passed", "api")] });
    expect(r.cases.map((x) => [x.id, x.verdict]).sort()).toEqual([
      ["api:x", "proves_change_new"],
      ["unit:x", "unknown"],
    ]);
  });

  it("reports base and head statuses and counts per verdict", () => {
    const r = flipCheck({
      base: [c("a", "failed"), c("b", "passed"), c("d", "passed")],
      head: [c("a", "passed"), c("b", "passed"), c("e", "passed")],
    });
    const byId = Object.fromEntries(r.cases.map((x) => [x.id, x]));
    expect(byId["unit:a"]).toMatchObject({ base: "failed", head: "passed", verdict: "proves_change" });
    expect(byId["unit:e"]).toMatchObject({ base: null, head: "passed", verdict: "proves_change_new" });
    expect(r.summary).toEqual({
      proves_change: 1,
      proves_change_new: 1,
      weak_evidence: 1,
      failed: 0,
      unknown: 1,
    });
  });
});

describe("flip overall rule", () => {
  const cases = (...verdicts: FlipCase["verdict"][]): FlipCase[] =>
    verdicts.map((verdict, i) => ({ id: `t${i}`, base: null, head: null, verdict }));

  it("is failed when any case failed, even with proof elsewhere", () => {
    expect(flipOverall(cases("proves_change", "failed"))).toBe("failed");
  });
  it("is unknown when every case is unknown or there are no cases", () => {
    expect(flipOverall(cases("unknown", "unknown"))).toBe("unknown");
    expect(flipOverall([])).toBe("unknown");
  });
  it("is weak when any case is weak_evidence and none failed", () => {
    expect(flipOverall(cases("proves_change", "weak_evidence"))).toBe("weak");
    expect(flipOverall(cases("weak_evidence", "unknown"))).toBe("weak");
  });
  it("is proven when cases prove the change and nothing is weak or failed", () => {
    expect(flipOverall(cases("proves_change", "proves_change_new", "unknown"))).toBe("proven");
    expect(flipOverall(cases("proves_change_new"))).toBe("proven");
  });
  it("flipCheck applies the overall rule", () => {
    expect(flipCheck({ base: [c("a", "failed")], head: [c("a", "passed")] }).verdict).toBe("proven");
    expect(flipCheck({ base: [c("a", "passed")], head: [c("a", "passed")] }).verdict).toBe("weak");
    expect(flipCheck({ base: [c("a", "failed")], head: [c("a", "failed")] }).verdict).toBe("failed");
    expect(flipCheck({ base: [], head: [] }).verdict).toBe("unknown");
  });
  it("flipVerdict is exported for direct use", () => {
    expect(flipVerdict("fail", "pass")).toBe("proves_change");
  });
});

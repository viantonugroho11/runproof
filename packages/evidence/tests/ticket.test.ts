import { describe, it, expect } from "vitest";
import { extractKeys, rankTickets } from "../src/index.js";

describe("extractKeys", () => {
  it("parses Jira URL variants and bare keys", () => {
    expect(extractKeys("see https://acme.atlassian.net/browse/MM-2527 pls", "hint")).toEqual(["MM-2527"]);
    expect(
      extractKeys("https://acme.atlassian.net/jira/software/c/projects/MM/boards/1?selectedIssue=MM-12", "hint"),
    ).toEqual(["MM-12"]);
    expect(extractKeys("fix MM-1 and MM-2", "hint")).toEqual(["MM-1", "MM-2"]);
  });
  it("accepts lower-case keys only in branch names", () => {
    expect(extractKeys("feat/mm-2527-rac-segmentation", "branch")).toEqual(["MM-2527"]);
    expect(extractKeys("bump mm-2527 later", "commit")).toEqual([]);
  });
  it("drops encoding/standard look-alikes, or anything outside the allowlist", () => {
    expect(extractKeys("UTF-8 and ISO-8601 and SHA-256", "commit")).toEqual([]);
    expect(extractKeys("ABC-1 MM-2", "commit", new Set(["MM"]))).toEqual(["MM-2"]);
  });
});

describe("rankTickets", () => {
  it("is high confidence when hint and branch agree", () => {
    const r = rankTickets([
      { kind: "hint", text: "https://x.atlassian.net/browse/MM-2527" },
      { kind: "branch", text: "feat/MM-2527-rac" },
    ]);
    expect(r).toMatchObject({ key: "MM-2527", confidence: "high", question: null });
  });
  it("is medium with a single source", () => {
    expect(rankTickets([{ kind: "commit", text: "feat: MM-9 x" }])).toMatchObject({
      key: "MM-9",
      confidence: "medium",
    });
  });
  it("is low when only older commits mention a key", () => {
    expect(rankTickets([{ kind: "commits", text: "MM-3 old" }])).toMatchObject({ key: "MM-3", confidence: "low" });
  });
  it("asks instead of guessing when the top source has several keys", () => {
    const r = rankTickets([{ kind: "branch", text: "feat/MM-1-MM-2" }]);
    expect(r.key).toBeNull();
    expect(r.question).toContain("MM-1");
  });
  it("asks when hint and branch disagree", () => {
    const r = rankTickets([
      { kind: "hint", text: "MM-1" },
      { kind: "branch", text: "feat/MM-2-x" },
    ]);
    expect(r.key).toBeNull();
    expect(r.question).toMatch(/MM-1.*MM-2|MM-2.*MM-1/);
  });
  it("asks when nothing is found", () => {
    expect(rankTickets([{ kind: "branch", text: "main" }])).toMatchObject({ key: null, confidence: "none" });
  });
});

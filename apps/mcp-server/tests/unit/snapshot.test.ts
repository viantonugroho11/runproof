import { describe, it, expect } from "vitest";
import { unifiedDiff } from "@ai-self-test/evidence";
import { evaluateSnapshot, serializeSnapshot, snapshotPath } from "../../src/testing/snapshot.js";
import { tmpWorkspace } from "../helpers.js";

describe("unified diff", () => {
  it("is empty for equal input and marks changed lines", () => {
    expect(unifiedDiff("a\nb", "a\nb")).toBe("");
    const d = unifiedDiff("a\nb\nc", "a\nB\nc");
    expect(d).toContain("-b");
    expect(d).toContain("+B");
    expect(d).toMatch(/^@@ -1,3 \+1,3 @@$/m);
  });
});

describe("snapshot assertions", () => {
  it("serializes objects deterministically", () => {
    expect(serializeSnapshot({ b: 1, a: { d: 2, c: 3 } })).toBe(serializeSnapshot({ a: { c: 3, d: 2 }, b: 1 }));
  });
  it("rejects names that could escape the snapshot dir", () => {
    expect(() => snapshotPath("/ws", "../x")).toThrow(/invalid snapshot name/);
    expect(() => snapshotPath("/ws", "a/b")).toThrow(/invalid snapshot name/);
  });
  it("creates a baseline, matches it, then diffs a breaking change", async () => {
    const ws = await tmpWorkspace();
    const first = await evaluateSnapshot(ws, "snapshot_matches", "order", { id: 1, status: "created" });
    expect(first).toMatchObject({ passed: true, created: true });
    const second = await evaluateSnapshot(ws, "snapshot_matches", "order", { status: "created", id: 1 });
    expect(second).toMatchObject({ passed: true, message: "snapshot matches" });
    const broken = await evaluateSnapshot(ws, "snapshot_matches", "order", { id: 1, status: "CANCELLED" });
    expect(broken.passed).toBe(false);
    expect(broken.diff).toContain('-  "status": "created"');
    expect(broken.diff).toContain('+  "status": "CANCELLED"');
    const updated = await evaluateSnapshot(ws, "snapshot_update", "order", { id: 1, status: "CANCELLED" });
    expect(updated).toMatchObject({ passed: true, updated: true });
    expect((await evaluateSnapshot(ws, "snapshot_matches", "order", { id: 1, status: "CANCELLED" })).passed).toBe(true);
  });
});

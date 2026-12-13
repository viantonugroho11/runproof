import { describe, it, expect } from "vitest";
import { consumeRetryBudget } from "../../src/execution/test-runner.js";
import { hashInput, stableStringify } from "../../src/execution/audit-log.js";
import type { Sandbox } from "../../src/runtime/sandbox.js";

function sb(max = 3, windowSeconds = 60): Sandbox {
  return {
    id: "sb_x",
    spec: {
      workspace: "/w",
      runtime: "process",
      network: { mode: "restricted", allowHosts: [] },
      limits: {} as Sandbox["spec"]["limits"],
      artifactsDir: "/w/.sandbox",
      retryBudget: { max, windowSeconds },
    },
    createdAt: 0,
    createdAtMono: 0,
    processes: new Map(),
    services: new Map(),
    destroyed: false,
    timeline: [],
    runHistory: new Map(),
  };
}

describe("retry budget", () => {
  it("blocks the 4th identical run inside the window", () => {
    const s = sb();
    const t = 1_000_000;
    expect(consumeRetryBudget(s, "pnpm test", undefined, t)).toBeUndefined();
    expect(consumeRetryBudget(s, "pnpm test", undefined, t + 1)).toBeUndefined();
    expect(consumeRetryBudget(s, "pnpm test", undefined, t + 2)).toBeUndefined();
    expect(consumeRetryBudget(s, "pnpm test", undefined, t + 3)).toMatch(/^retry_budget_exceeded/);
  });
  it("keys on (command, cwd) and frees up after the window", () => {
    const s = sb(1, 10);
    expect(consumeRetryBudget(s, "go test ./...", "a", 0)).toBeUndefined();
    expect(consumeRetryBudget(s, "go test ./...", "b", 1)).toBeUndefined();
    expect(consumeRetryBudget(s, "go test ./...", "a", 2)).toMatch(/retry_budget_exceeded/);
    expect(consumeRetryBudget(s, "go test ./...", "a", 10_001)).toBeUndefined();
  });
});

describe("audit input hashing", () => {
  it("is stable across key order and never contains the raw input", () => {
    expect(stableStringify({ b: 1, a: [1, { d: 1, c: 2 }] })).toBe('{"a":[1,{"c":2,"d":1}],"b":1}');
    const h = hashInput({ command: "echo secret-value", sandbox_id: "sb_1" });
    expect(h).toBe(hashInput({ sandbox_id: "sb_1", command: "echo secret-value" }));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("secret");
  });
});

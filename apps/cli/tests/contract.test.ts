import { describe, it, expect } from "vitest";
import path from "node:path";
import { ContractSchema } from "../src/contract/schema.js";
import { interpolate, loadContract } from "../src/contract/runner.js";
import { repoRoot } from "./helpers.js";

describe("contract schema", () => {
  it("accepts the shipped v1 and v2 examples", async () => {
    for (const f of ["orders-api.yaml", "orders-api-v2.yaml", "negative/orders-wrong-expectation.yaml"]) {
      const { contract } = await loadContract(path.join(repoRoot, "examples/contracts", f));
      expect(contract.steps.length).toBeGreaterThan(0);
    }
  });
  it("reports readable validation errors", () => {
    const r = ContractSchema.safeParse({ name: "x", steps: [{ kind: "http" }, { kind: "nope" }] });
    expect(r.success).toBe(false);
  });
  it("defaults version to 1 and vars to {}", () => {
    const c = ContractSchema.parse({ name: "x" });
    expect(c.version).toBe(1);
    expect(c.vars).toEqual({});
    expect(c.stop_on_failure).toBe(false);
  });
});

describe("interpolation", () => {
  const scope = {
    vars: { base: "http://localhost:1", port: 1 },
    steps: { create: { body: { order: { id: "o-1", n: 7 } } } },
  };
  it("substitutes inside strings and preserves types for whole-value placeholders", () => {
    expect(interpolate("${vars.base}/orders/${steps.create.body.order.id}", scope)).toBe(
      "http://localhost:1/orders/o-1",
    );
    expect(interpolate("${steps.create.body.order.n}", scope)).toBe(7);
    expect(interpolate({ a: ["${vars.port}"], b: "x" }, scope)).toEqual({ a: [1], b: "x" });
  });
  it("fails loudly on unresolved placeholders and ignores shell-style ${VAR}", () => {
    expect(() => interpolate("${steps.missing.id}", scope)).toThrow(/unresolved/);
    expect(interpolate("echo ${HOME}", scope)).toBe("echo ${HOME}");
  });
});

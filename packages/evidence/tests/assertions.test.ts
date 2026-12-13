import { describe, it, expect } from "vitest";
import { evaluate } from "../src/index.js";

describe("assertions.evaluate", () => {
  it("equals passes for deep equal", () => {
    expect(evaluate({ kind: "equals", actual: { a: 1 }, expected: { a: 1 } }).passed).toBe(true);
  });
  it("equals fails for mismatch", () => {
    expect(evaluate({ kind: "equals", actual: 1, expected: 2 }).passed).toBe(false);
  });
  it("contains finds substring", () => {
    expect(evaluate({ kind: "contains", actual: "hello world", expected: "world" }).passed).toBe(true);
  });
  it("matches regex", () => {
    expect(evaluate({ kind: "matches", actual: "abc123", expected: "^abc\\d+$" }).passed).toBe(true);
  });
  it("http_status equal", () => {
    expect(evaluate({ kind: "http_status", actual: 201, expected: 201 }).passed).toBe(true);
    expect(evaluate({ kind: "http_status", actual: 500, expected: 201 }).passed).toBe(false);
  });
  it("json_path extracts nested value", () => {
    const r = evaluate({
      kind: "json_path",
      actual: { data: { order: { id: 42 } } },
      path: "$.data.order.id",
      expected: 42,
    });
    expect(r.passed).toBe(true);
  });
  it("json_schema validates object", () => {
    const r = evaluate({
      kind: "json_schema",
      actual: { id: "x", n: 1 },
      schema: {
        type: "object",
        properties: { id: { type: "string" }, n: { type: "number" } },
        required: ["id", "n"],
      },
    });
    expect(r.passed).toBe(true);
  });
  it("stdout_contains and not_contains", () => {
    expect(evaluate({ kind: "stdout_contains", actual: "OK 200", expected: "200" }).passed).toBe(true);
    expect(evaluate({ kind: "stdout_not_contains", actual: "OK", expected: "ERROR" }).passed).toBe(true);
  });
});

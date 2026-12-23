import { z } from "zod";
import { jsonSchemaErrors } from "./json-schema.js";

export const AssertionKindSchema = z.enum([
  "equals",
  "not_equals",
  "contains",
  "matches",
  "json_schema",
  "http_status",
  "json_path",
  "exit_code",
  "stdout_contains",
  "stdout_not_contains",
  "snapshot_matches",
  "snapshot_update",
]);

export type AssertionKind = z.infer<typeof AssertionKindSchema>;

export const AssertionInputSchema = z.object({
  kind: AssertionKindSchema,
  actual: z.unknown(),
  expected: z.unknown().optional(),
  path: z.string().optional(),
  schema: z.unknown().optional(),
  name: z.string().optional().describe("snapshot name (snapshot_* kinds)"),
  sandbox_id: z.string().optional().describe("required for snapshot_* kinds: baselines live in the sandbox workspace"),
});

export type AssertionInput = z.infer<typeof AssertionInputSchema>;

export interface AssertionResult {
  passed: boolean;
  kind: AssertionKind;
  message: string;
  actual?: unknown;
  expected?: unknown;
}

function jsonPath(obj: unknown, path: string): unknown {
  const parts = path
    .replace(/^\$\.?/, "")
    .split(/[.[\]]+/)
    .filter(Boolean);
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null) return undefined;
    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

const NEEDS_EXPECTED: ReadonlySet<AssertionKind> = new Set([
  "equals",
  "not_equals",
  "contains",
  "matches",
  "http_status",
  "json_path",
  "exit_code",
  "stdout_contains",
  "stdout_not_contains",
]);

export function evaluate(input: AssertionInput): AssertionResult {
  const { kind, actual, expected } = input;
  // Without this, a forgotten `expected` compares equal to a missing value.
  if (expected === undefined && NEEDS_EXPECTED.has(kind)) {
    return { passed: false, kind, message: `${kind} needs an expected value`, actual };
  }
  switch (kind) {
    case "equals": {
      const passed = JSON.stringify(actual) === JSON.stringify(expected);
      return { passed, kind, message: passed ? "equal" : "not equal", actual, expected };
    }
    case "not_equals": {
      const passed = JSON.stringify(actual) !== JSON.stringify(expected);
      return { passed, kind, message: passed ? "not equal" : "equal", actual, expected };
    }
    case "contains": {
      const a = String(actual ?? "");
      const e = String(expected ?? "");
      const passed = a.includes(e);
      return { passed, kind, message: passed ? "contains substring" : `missing substring "${e}"` };
    }
    case "matches": {
      const a = String(actual ?? "");
      const pattern = String(expected ?? "");
      const re = new RegExp(pattern);
      const passed = re.test(a);
      return { passed, kind, message: passed ? "matches" : `does not match /${pattern}/` };
    }
    case "http_status":
    case "exit_code": {
      const passed = Number(actual) === Number(expected);
      return {
        passed,
        kind,
        message: passed ? "code matches" : `expected ${expected} got ${actual}`,
        actual,
        expected,
      };
    }
    case "stdout_contains": {
      const passed = String(actual ?? "").includes(String(expected ?? ""));
      return { passed, kind, message: passed ? "stdout contains" : "stdout missing expected substring" };
    }
    case "stdout_not_contains": {
      const passed = !String(actual ?? "").includes(String(expected ?? ""));
      return { passed, kind, message: passed ? "stdout clean" : "stdout contains forbidden substring" };
    }
    case "json_path": {
      const value = jsonPath(actual, input.path ?? "$");
      const passed = JSON.stringify(value) === JSON.stringify(expected);
      return {
        passed,
        kind,
        message: passed ? "path matches" : `path ${input.path} != expected`,
        actual: value,
        expected,
      };
    }
    case "json_schema": {
      const schema = input.schema;
      if (!schema || typeof schema !== "object") {
        return { passed: false, kind, message: "schema not provided or invalid" };
      }
      try {
        const errors = jsonSchemaErrors(schema, actual);
        return { passed: errors.length === 0, kind, message: errors.join("; ") || "matches schema" };
      } catch (err) {
        return { passed: false, kind, message: err instanceof Error ? err.message : "schema validation failed" };
      }
    }
    case "snapshot_matches":
    case "snapshot_update":
      return {
        passed: false,
        kind,
        message: "snapshot assertions need a sandbox; call the assert tool with sandbox_id",
      };
    default:
      return { passed: false, kind, message: "unknown assertion kind" };
  }
}

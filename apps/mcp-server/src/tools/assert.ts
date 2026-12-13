import { AssertionInputSchema, evaluate, type AssertionInput, type AssertionResult } from "@ai-self-test/evidence";
import { evaluateSnapshot } from "../testing/snapshot.js";
import { getSandbox, findSandbox } from "../runtime/sandbox.js";
import { record } from "../execution/timeline.js";

export const AssertToolInputSchema = AssertionInputSchema;
export type AssertToolInput = AssertionInput;

/** Synchronous, pure assertion kinds. Snapshot kinds need `assertAny`. */
export function assertTool(input: AssertToolInput): AssertionResult {
  const r = evaluate(input);
  const sb = input.sandbox_id ? findSandbox(input.sandbox_id) : undefined;
  if (sb && !sb.destroyed) record(sb, "assertion", { kind: input.kind, passed: r.passed });
  return r;
}

/** MCP `assert` handler: every kind, including `snapshot_matches` / `snapshot_update`. */
export async function assertAny(input: AssertToolInput) {
  if (input.kind !== "snapshot_matches" && input.kind !== "snapshot_update") return assertTool(input);
  if (!input.sandbox_id) return { passed: false, kind: input.kind, message: "sandbox_id is required for snapshots" };
  if (!input.name) return { passed: false, kind: input.kind, message: "name is required for snapshots" };
  const sb = getSandbox(input.sandbox_id);
  const r = await evaluateSnapshot(sb.spec.workspace, input.kind, input.name, input.actual);
  record(sb, "assertion", { kind: input.kind, name: input.name, passed: r.passed });
  return r;
}

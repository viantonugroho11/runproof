import { z } from "zod";
import { evaluateSnapshot } from "../testing/snapshot.js";
import { getSandbox } from "../runtime/sandbox.js";
import { record } from "../execution/timeline.js";

/**
 * Snapshot assertions only: they read and write `.sandbox/snapshots/` in the sandbox
 * workspace, which is executor work. Value assertions (equals, http_status, json_path, …)
 * are pure and live in `scripts/evidence assert` / @ai-self-test/evidence.
 */
export const AssertToolInputSchema = z.object({
  sandbox_id: z.string(),
  kind: z.enum(["snapshot_matches", "snapshot_update"]),
  name: z.string().min(1).describe("snapshot name; stored as .sandbox/snapshots/<name>.json"),
  actual: z.unknown().describe("value to compare with, or record as, the snapshot"),
});
export type AssertToolInput = z.infer<typeof AssertToolInputSchema>;

export async function assertSnapshot(input: AssertToolInput) {
  const sb = getSandbox(input.sandbox_id);
  const r = await evaluateSnapshot(sb.spec.workspace, input.kind, input.name, input.actual);
  record(sb, "assertion", { kind: input.kind, name: input.name, passed: r.passed });
  return r;
}

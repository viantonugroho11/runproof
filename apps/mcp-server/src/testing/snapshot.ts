import fs from "node:fs/promises";
import path from "node:path";
import { unifiedDiff } from "@runproof/evidence";
import type { AssertionResult } from "@runproof/evidence";
import { resolveInWorkspace } from "../security/filesystem-policy.js";

export const SNAPSHOT_DIR = ".sandbox/snapshots";
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Deterministic serialization: strings verbatim, everything else as key-sorted JSON. */
export function serializeSnapshot(value: unknown): string {
  if (typeof value === "string") return value.endsWith("\n") ? value : value + "\n";
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

export function snapshotPath(workspace: string, name: string): string {
  if (!NAME_RE.test(name)) throw new Error(`invalid snapshot name "${name}" (letters, digits, . _ - only)`);
  return resolveInWorkspace(workspace, path.join(SNAPSHOT_DIR, `${name}.snap`));
}

/**
 * `snapshot_matches`: first run writes the baseline and passes (flagged `created`);
 * later runs compare and return a unified diff on mismatch.
 * `snapshot_update`: overwrite the baseline unconditionally.
 */
export async function evaluateSnapshot(
  workspace: string,
  kind: "snapshot_matches" | "snapshot_update",
  name: string,
  actual: unknown,
): Promise<AssertionResult & { snapshot: string; created?: boolean; updated?: boolean; diff?: string }> {
  const file = snapshotPath(workspace, name);
  const serialized = serializeSnapshot(actual);
  const existing = await fs.readFile(file, "utf8").catch(() => undefined);
  if (kind === "snapshot_update" || existing === undefined) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, serialized);
    const created = existing === undefined;
    return {
      passed: true,
      kind,
      message: created ? "snapshot baseline created" : "snapshot updated",
      snapshot: file,
      created,
      updated: !created,
    };
  }
  if (existing === serialized) return { passed: true, kind, message: "snapshot matches", snapshot: file };
  const diff = unifiedDiff(existing, serialized, { a: `snapshot/${name}`, b: "actual" });
  return { passed: false, kind, message: `snapshot mismatch for "${name}"`, snapshot: file, diff };
}

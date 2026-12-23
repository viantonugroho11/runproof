// Fail-before / pass-after check: does the head run prove a change against the base run? Pure: no I/O.
import { z } from "zod";
import type { TestStatus } from "./test-result.js";
import { groupBy, worstOf } from "./worst.js";

export const FlipCaseSchema = z
  .object({ id: z.string(), name: z.string(), type: z.string(), status: z.string() })
  .passthrough();
/** Accepts a bare array of cases or a { results } wrapper (the shape `report` takes). */
export const FlipInputSchema = z.preprocess(
  (v) => (v && typeof v === "object" && !Array.isArray(v) && "results" in v ? (v as { results: unknown }).results : v),
  z.array(FlipCaseSchema),
);

export type FlipVerdict = "proves_change" | "proves_change_new" | "weak_evidence" | "failed" | "unknown";
export type FlipOverall = "proven" | "weak" | "unknown" | "failed";

export interface FlipCase {
  /** Same key report-diff uses: type and name. */
  id: string;
  base: string | null;
  head: string | null;
  verdict: FlipVerdict;
}

export interface FlipResult {
  cases: FlipCase[];
  summary: Record<FlipVerdict, number>;
  verdict: FlipOverall;
}

type Side = "pass" | "fail" | "error" | "missing" | "unknown";

/** Maps a raw status to a side. "blocked" is treated as an error (compile/import/setup failure). */
function sideOf(status: string | undefined | null): Side {
  switch (status as TestStatus | undefined) {
    case "passed":
      return "pass";
    case "failed":
      return "fail";
    case "blocked":
      return "error";
    case undefined:
    case null:
      return "missing";
    default:
      // not_run, unknown and anything else we cannot interpret
      return "unknown";
  }
}

/**
 * Per-case verdict table (first matching row wins):
 *   head fail or error                       -> failed          (any base)
 *   base or head unknown / not run / missing on head -> unknown
 *   base fail, head pass                     -> proves_change
 *   base missing or error, head pass         -> proves_change_new  (weaker, flagged)
 *   base pass, head pass                     -> weak_evidence
 *
 * Overall, first match wins:
 *   any failed                 -> failed
 *   no cases, or all unknown   -> unknown
 *   any weak_evidence          -> weak
 *   otherwise                  -> proven
 */
export function flipVerdict(base: Side, head: Side): FlipVerdict {
  if (head === "fail" || head === "error") return "failed";
  if (head !== "pass" || base === "unknown") return "unknown";
  if (base === "fail") return "proves_change";
  if (base === "missing" || base === "error") return "proves_change_new";
  if (base === "pass") return "weak_evidence";
  return "unknown";
}

export function flipOverall(cases: FlipCase[]): FlipOverall {
  if (cases.some((c) => c.verdict === "failed")) return "failed";
  if (cases.length === 0 || cases.every((c) => c.verdict === "unknown")) return "unknown";
  if (cases.some((c) => c.verdict === "weak_evidence")) return "weak";
  return "proven";
}

const key = (c: { type: string; name: string }) => `${c.type}:${c.name}`;

/**
 * Compares base and head runs. Cases present only in base count as not run on head (unknown).
 * Cases sharing a key count as their worst status; if head has fewer of them than base, the one
 * that failed may simply be gone, so a pass there is unknown. A flaky pass is unknown too.
 */
export function flipCheck(input: { base: unknown[]; head: unknown[] }): FlipResult {
  type Row = { name: string; type: string; status: string; flaky?: boolean };
  const settle = (c: Row): Row => (c.flaky && c.status === "passed" ? { ...c, status: "unknown" } : c);
  const base = groupBy((input.base as Row[]).map(settle), key);
  const head = groupBy((input.head as Row[]).map(settle), key);
  const keys = [...new Set([...head.keys(), ...base.keys()])];
  const cases: FlipCase[] = keys.map((k) => {
    const bs = base.get(k) ?? [];
    const hs = head.get(k) ?? [];
    const b = worstOf(bs);
    const h = worstOf(hs);
    const verdict = flipVerdict(sideOf(b?.status), sideOf(h?.status));
    return {
      id: k,
      base: b ? b.status : null,
      head: h ? h.status : null,
      verdict: verdict === "proves_change" && hs.length < bs.length ? "unknown" : verdict,
    };
  });
  const summary: Record<FlipVerdict, number> = {
    proves_change: 0,
    proves_change_new: 0,
    weak_evidence: 0,
    failed: 0,
    unknown: 0,
  };
  for (const c of cases) summary[c.verdict]++;
  return { cases, summary, verdict: flipOverall(cases) };
}

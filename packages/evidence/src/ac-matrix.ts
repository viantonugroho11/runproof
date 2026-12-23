import { z } from "zod";
import { worstOf } from "./worst.js";

export const TicketSourceSchema = z.object({
  kind: z.enum(["jira", "confluence", "user", "other"]),
  ref: z.string().describe("issue key, page id@version, or 'chat'"),
  note: z.string().optional(),
});

export const TicketSchema = z.object({
  key: z.string(),
  summary: z.string().optional(),
  url: z.string().optional(),
  epic: z.string().optional(),
  related: z.array(z.string()).optional(),
  sources: z.array(TicketSourceSchema).optional().describe("where the ticket context and AC came from"),
});

export const AcItemSchema = z.object({
  id: z.string().regex(/^AC-\d+$/, "AC ids look like AC-1"),
  criterion: z.string(),
  covered_by: z
    .array(z.string())
    .default([])
    .describe("result ids, or '<result id>::<case name>' for one parsed test case"),
  manual: z.object({ reason: z.string().min(1) }).optional(),
  not_applicable: z.object({ reason: z.string().min(1) }).optional(),
  llm_judgment: z
    .object({
      verdict: z.enum(["pass", "fail", "unclear", "not_run"]),
      explanation: z.string().optional(),
    })
    .optional()
    .describe("semantic_evaluate result for narrative AC (wording, clarity). Informational: it never makes an AC pass"),
});

export type Ticket = z.infer<typeof TicketSchema>;
export type AcItem = z.infer<typeof AcItemSchema>;

export type AcStatus =
  "passed" | "failed" | "not_run" | "blocked" | "unknown" | "manual" | "n_a" | "not_covered" | "unresolved_ref";

export interface AcRow {
  id: string;
  criterion: string;
  covered_by: string[];
  status: AcStatus;
  reason?: string;
  refs: Array<{ ref: string; status: string }>;
  llm_judgment?: { verdict: string; explanation?: string };
}

type RefStatus = "passed" | "failed" | "not_run" | "blocked" | "unknown" | "missing";

interface ResultLike {
  id: string;
  status: string;
  flaky?: boolean;
  cases?: Array<{ id: string; name: string; status: string; flaky?: boolean }>;
}

function resolveRef(ref: string, byId: Map<string, ResultLike>): RefStatus {
  const sep = ref.indexOf("::");
  const r = byId.get(sep === -1 ? ref : ref.slice(0, sep));
  if (!r) return "missing";
  // A flaky pass is not evidence of a pass.
  const settled = (x: { status: string; flaky?: boolean }) => ({
    status: x.flaky && x.status === "passed" ? "unknown" : x.status,
  });
  if (sep === -1) return settled(r).status as RefStatus;
  const name = ref.slice(sep + 2);
  const c = worstOf((r.cases ?? []).filter((x) => x.name === name || x.id === name).map(settled));
  return c ? (c.status as RefStatus) : "missing";
}

// Worst status wins.
const SEVERITY: RefStatus[] = ["missing", "failed", "blocked", "not_run", "unknown", "passed"];

export function buildAcMatrix(ac: AcItem[], results: ResultLike[]): AcRow[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  return ac.map((item) => {
    const refs = item.covered_by.map((ref) => ({ ref, status: resolveRef(ref, byId) }));
    const judged = item.llm_judgment && item.llm_judgment.verdict !== "not_run" ? item.llm_judgment : undefined;
    const base = {
      id: item.id,
      criterion: item.criterion,
      covered_by: item.covered_by,
      refs,
      ...(item.llm_judgment ? { llm_judgment: item.llm_judgment } : {}),
    };
    if (item.not_applicable) return { ...base, status: "n_a", reason: item.not_applicable.reason };
    if (refs.length === 0) {
      // An LLM judgment alone is never evidence enough.
      if (judged && !item.manual) {
        return {
          ...base,
          status: "manual",
          reason: `only an llm_judgment (${judged.verdict}); needs a deterministic check or human sign-off`,
        };
      }
      return item.manual
        ? { ...base, status: "manual", reason: item.manual.reason }
        : { ...base, status: "not_covered" };
    }
    const worst = SEVERITY.find((s) => refs.some((r) => r.status === s))!;
    if (worst === "missing") {
      const bad = refs.filter((r) => r.status === "missing").map((r) => r.ref);
      return { ...base, status: "unresolved_ref", reason: `unknown reference: ${bad.join(", ")}` };
    }
    // Automated evidence is partial when the AC also declares a manual part.
    if (worst === "passed" && item.manual) return { ...base, status: "manual", reason: item.manual.reason };
    // Checks passed but the semantic judgment disagrees: don't call it passed.
    if (worst === "passed" && judged && judged.verdict !== "pass") {
      const why = judged.explanation ? `: ${judged.explanation}` : "";
      return { ...base, status: "unknown", reason: `checks passed but llm_judgment is ${judged.verdict}${why}` };
    }
    return { ...base, status: worst };
  });
}

export function summarizeAc(rows: AcRow[]) {
  const by = (s: AcStatus) => rows.filter((r) => r.status === s).length;
  return {
    total: rows.length,
    passed: by("passed"),
    failed: by("failed"),
    manual: by("manual"),
    n_a: by("n_a"),
    not_covered: by("not_covered"),
    unresolved_ref: by("unresolved_ref"),
    not_run: by("not_run") + by("blocked") + by("unknown"),
  };
}

/** Anything short of passed / n_a means the ticket is not fully verified. */
export function acFullyVerified(rows: AcRow[]): boolean {
  return rows.every((r) => r.status === "passed" || r.status === "n_a");
}

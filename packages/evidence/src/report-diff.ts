// Compare two reports and build baseline keys. Pure: no I/O.
import { z } from "zod";
import { groupBy, worstOf } from "./worst.js";

export const CheckSchema = z.object({ name: z.string(), type: z.string(), status: z.string() }).passthrough();
export const AcRowSchema = z
  .object({ id: z.string(), criterion: z.string().optional(), status: z.string() })
  .passthrough();
export const ReportLikeSchema = z
  .object({
    status: z.string().optional(),
    checks: z.array(CheckSchema),
    ticket: z.object({ key: z.string() }).passthrough().optional(),
    ac_matrix: z.array(AcRowSchema).optional(),
  })
  .passthrough();
export type ReportLike = z.infer<typeof ReportLikeSchema>;

/** "MM-2527" + "feat/MM-2527-rac" -> "MM-2527@feat-MM-2527-rac" (filename-safe, <= 128 chars). */
export function ticketKey(ticket: string, branch: string | undefined): string {
  const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${safe(ticket)}@${safe(branch ?? "detached") || "detached"}`.slice(0, 128);
}

export interface ReportDiff {
  regressions: Array<{ name: string; type: string; from: string; to: string }>;
  fixed: Array<{ name: string; type: string; from: string; to: string }>;
  changed: Array<{ name: string; type: string; from: string; to: string }>;
  added: Array<{ name: string; type: string; status: string }>;
  removed: Array<{ name: string; type: string; status: string }>;
  unchanged: number;
  status_change?: { from?: string; to?: string };
  /** Present when either report has an AC matrix. Keyed by AC id. */
  ac?: {
    regressions: Array<{ id: string; from: string; to: string }>;
    fixed: Array<{ id: string; from: string; to: string }>;
    changed: Array<{ id: string; from: string; to: string }>;
    added: Array<{ id: string; status: string }>;
    removed: Array<{ id: string; status: string }>;
    criterion_changed: string[];
    ticket_changed?: { from?: string; to?: string };
  };
}

export function diffAc(base: ReportLike, head: ReportLike): ReportDiff["ac"] {
  if (!base.ac_matrix && !head.ac_matrix) return undefined;
  const b = new Map((base.ac_matrix ?? []).map((a) => [a.id, a]));
  const h = new Map((head.ac_matrix ?? []).map((a) => [a.id, a]));
  const out: NonNullable<ReportDiff["ac"]> = {
    regressions: [],
    fixed: [],
    changed: [],
    added: [],
    removed: [],
    criterion_changed: [],
  };
  for (const [id, ha] of h) {
    const ba = b.get(id);
    if (!ba) {
      out.added.push({ id, status: ha.status });
      continue;
    }
    if (ba.criterion !== undefined && ha.criterion !== undefined && ba.criterion !== ha.criterion) {
      out.criterion_changed.push(id);
    }
    if (ba.status === ha.status) continue;
    const entry = { id, from: ba.status, to: ha.status };
    if (ba.status === "passed") out.regressions.push(entry);
    else if (ha.status === "passed") out.fixed.push(entry);
    else out.changed.push(entry);
  }
  for (const [id, ba] of b) if (!h.has(id)) out.removed.push({ id, status: ba.status });
  if (base.ticket?.key !== head.ticket?.key) out.ticket_changed = { from: base.ticket?.key, to: head.ticket?.key };
  return out;
}

/** Pure comparison of two reports, keyed by (type, name). Checks sharing a key count as their worst status. */
export function diffReports(base: ReportLike, head: ReportLike): ReportDiff {
  const k = (c: { name: string; type: string }) => `${c.type}\u0000${c.name}`;
  const index = (r: ReportLike) => new Map([...groupBy(r.checks, k)].map(([key, g]) => [key, worstOf(g)!]));
  const b = index(base);
  const h = index(head);
  const out: ReportDiff = { regressions: [], fixed: [], changed: [], added: [], removed: [], unchanged: 0 };
  for (const [key, hc] of h) {
    const bc = b.get(key);
    if (!bc) {
      out.added.push({ name: hc.name, type: hc.type, status: hc.status });
      continue;
    }
    if (bc.status === hc.status) {
      out.unchanged++;
      continue;
    }
    const entry = { name: hc.name, type: hc.type, from: bc.status, to: hc.status };
    if (bc.status === "passed") out.regressions.push(entry);
    else if (hc.status === "passed") out.fixed.push(entry);
    else out.changed.push(entry);
  }
  for (const [key, bc] of b) if (!h.has(key)) out.removed.push({ name: bc.name, type: bc.type, status: bc.status });
  if (base.status !== head.status) out.status_change = { from: base.status, to: head.status };
  const ac = diffAc(base, head);
  if (ac) out.ac = ac;
  return out;
}

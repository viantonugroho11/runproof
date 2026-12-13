export interface CliCheck {
  id: string;
  name: string;
  type: string;
  status: string;
  durationMs?: number;
  flaky?: boolean;
}

export interface CliReport {
  status: "passed" | "failed" | "partially_verified";
  contract?: string;
  summary: Record<string, number>;
  checks: CliCheck[];
  failures: Array<{ id: string; name: string; failures: Array<{ message: string }> }>;
  ticket?: { key: string; summary?: string };
  ac_matrix?: Array<{ id: string; criterion: string; covered_by: string[]; status: string; reason?: string }>;
}

const ICON: Record<string, string> = { passed: "✔", failed: "✘", not_run: "○", blocked: "■", unknown: "?" };

export function formatSummary(r: CliReport): string {
  const lines = ["", `runproof: ${r.contract ?? "contract"} → ${r.status.toUpperCase()}`];
  if (r.ticket) lines.push(`  ticket ${r.ticket.key}${r.ticket.summary ? ` — ${r.ticket.summary}` : ""}`);
  for (const c of r.checks) {
    const dur = c.durationMs !== undefined ? ` (${c.durationMs}ms)` : "";
    lines.push(`  ${ICON[c.status] ?? "?"} [${c.type}] ${c.name}${dur}${c.flaky ? " — FLAKY" : ""}`);
  }
  for (const f of r.failures) {
    lines.push("", `  ✘ ${f.name}`);
    for (const m of f.failures)
      lines.push(
        ...m.message
          .split("\n")
          .slice(0, 12)
          .map((l) => `      ${l}`),
      );
  }
  if (r.ac_matrix?.length) {
    lines.push("", "  Acceptance criteria");
    for (const a of r.ac_matrix) {
      const by = a.covered_by.length ? a.covered_by.join(", ") : "—";
      const why = a.reason ? ` (${a.reason})` : "";
      lines.push(`  ${ICON[a.status] ?? "·"} ${a.id} ${a.status}${why} — ${by}`);
    }
  }
  const s = r.summary;
  lines.push(
    "",
    `  total ${s.total} · passed ${s.passed} · failed ${s.failed} · not_run ${s.not_run} · blocked ${s.blocked}${s.flaky ? ` · flaky ${s.flaky}` : ""}`,
    "",
  );
  return lines.join("\n");
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** JUnit XML so CI systems (GitHub, GitLab, Jenkins) render per-check results natively. */
export function toJUnit(r: CliReport): string {
  const s = r.summary;
  const byId = new Map(r.failures.map((f) => [f.id, f]));
  const cases = r.checks.map((c) => {
    const time = ((c.durationMs ?? 0) / 1000).toFixed(3);
    const open = `    <testcase classname="${esc(c.type)}" name="${esc(c.name)}" time="${time}"`;
    if (c.status === "passed") return `${open}/>`;
    if (c.status === "not_run") return `${open}>\n      <skipped message="not_run"/>\n    </testcase>`;
    const msg = (byId.get(c.id)?.failures ?? []).map((f) => f.message).join("\n") || c.status;
    const tag = c.status === "failed" ? "failure" : "error";
    return `${open}>\n      <${tag} message="${esc(c.status)}">${esc(msg)}</${tag}>\n    </testcase>`;
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuites name="runproof" tests="${s.total}" failures="${s.failed}" errors="${(s.blocked ?? 0) + (s.unknown ?? 0)}" skipped="${s.not_run}">`,
    `  <testsuite name="${esc(r.contract ?? "contract")}" tests="${s.total}" failures="${s.failed}" errors="${(s.blocked ?? 0) + (s.unknown ?? 0)}" skipped="${s.not_run}">`,
    ...cases,
    `  </testsuite>`,
    `</testsuites>`,
    "",
  ].join("\n");
}

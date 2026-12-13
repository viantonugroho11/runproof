// Ticket key extraction and ranking over already-collected texts. Pure: no I/O.

export type SourceKind = "hint" | "branch" | "commit" | "commits" | "pr";
export type Confidence = "high" | "medium" | "low" | "none";

export interface SourceText {
  kind: SourceKind;
  text: string;
}

export interface Candidate {
  key: string;
  sources: SourceKind[];
}

export interface TicketDetection {
  key: string | null;
  confidence: Confidence;
  candidates: Candidate[];
  question: string | null;
  sources_checked: Array<{ kind: SourceKind; status: "ok" | "empty" | "not_run"; reason?: string }>;
}

// Priority order: earlier kinds win.
export const PRIORITY: SourceKind[] = ["hint", "branch", "commit", "pr", "commits"];

export const KEY_RE = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,7})(?![A-Za-z0-9])/g;
// Jira URLs: /browse/KEY-1, selectedIssue=KEY-1
export const URL_RE = /(?:\/browse\/|selectedIssue=)([A-Za-z][A-Za-z0-9]+-\d+)/g;
// Strings that match the key shape but are never tickets.
export const DENY = new Set([
  "UTF",
  "ISO",
  "SHA",
  "RFC",
  "CVE",
  "HTTP",
  "TLS",
  "X",
  "V",
  "ES",
  "ECMA",
  "GPT",
  "WIN",
  "CP",
]);

export function extractKeys(text: string, kind: SourceKind, allow?: Set<string>): string[] {
  const out: string[] = [];
  const push = (raw: string) => {
    const key = raw.toUpperCase();
    const project = key.split("-")[0]!;
    if (allow ? !allow.has(project) : DENY.has(project)) return;
    if (!out.includes(key)) out.push(key);
  };
  for (const m of text.matchAll(URL_RE)) push(m[1]!);
  // Lower-case keys are only trusted in branch names (feat/mm-2527-x); elsewhere require upper case.
  for (const m of text.matchAll(KEY_RE)) {
    const project = m[1]!;
    if (kind !== "branch" && project !== project.toUpperCase()) continue;
    push(`${project}-${m[2]}`);
  }
  return out;
}

/** Pure ranking over already-collected source texts. */
export function rankTickets(texts: SourceText[], projectKeys?: string[]): Omit<TicketDetection, "sources_checked"> {
  const allow = projectKeys && projectKeys.length ? new Set(projectKeys.map((k) => k.toUpperCase())) : undefined;
  const byKey = new Map<string, Set<SourceKind>>();
  const byKind = new Map<SourceKind, string[]>();
  for (const t of texts) {
    const keys = extractKeys(t.text, t.kind, allow);
    const prev = byKind.get(t.kind) ?? [];
    byKind.set(t.kind, [...prev, ...keys.filter((k) => !prev.includes(k))]);
    for (const k of keys) byKey.set(k, (byKey.get(k) ?? new Set()).add(t.kind));
  }
  const candidates: Candidate[] = [...byKey.entries()]
    .map(([key, s]) => ({ key, sources: PRIORITY.filter((p) => s.has(p)) }))
    .sort(
      (a, b) =>
        PRIORITY.indexOf(a.sources[0]!) - PRIORITY.indexOf(b.sources[0]!) || b.sources.length - a.sources.length,
    );

  if (candidates.length === 0) {
    return {
      key: null,
      confidence: "none",
      candidates,
      question: "No ticket key found in the chat, branch, commits or PR. Which ticket is this change for?",
    };
  }

  const top = PRIORITY.find((p) => (byKind.get(p) ?? []).length > 0)!;
  const topKeys = byKind.get(top)!;
  if (topKeys.length > 1) {
    return {
      key: null,
      confidence: "low",
      candidates,
      question: `Found several ticket keys in the ${top}: ${topKeys.join(", ")}. Which one should this self-test verify?`,
    };
  }

  const best = candidates.find((c) => c.key === topKeys[0])!;
  // A different key at a strong source is a conflict worth asking about.
  const strongConflict = candidates.find(
    (c) => c.key !== best.key && c.sources.some((s) => s === "hint" || s === "branch"),
  );
  if (strongConflict) {
    return {
      key: null,
      confidence: "low",
      candidates,
      question: `The ${best.sources[0]} points at ${best.key} but the ${strongConflict.sources[0]} points at ${strongConflict.key}. Which ticket is this?`,
    };
  }

  let confidence: Confidence;
  if ((top === "hint" || top === "branch") && best.sources.length > 1) confidence = "high";
  else if (top === "hint" || top === "branch" || top === "commit" || top === "pr") confidence = "medium";
  else confidence = "low";

  return { key: best.key, confidence, candidates, question: null };
}

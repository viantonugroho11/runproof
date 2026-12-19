import {
  AssertionInputSchema,
  BuildReportInputSchema,
  PARSERS,
  ReportLikeSchema,
  adfToLines,
  buildReport,
  diffReports,
  evaluate,
  extractAc,
  matchTests,
  parseResults,
  rankTickets,
  storageToLines,
  ticketKey,
  flipCheck,
  FlipInputSchema,
  type ParserName,
  type SourceKind,
  type TestType,
} from "@runproof/evidence";
import { z } from "zod";
import type { Flags } from "./flags.js";

/**
 * `runproof evidence <cmd>`: the Skill's scripts. Each command turns evidence
 * (raw output or JSON the agent already collected through MCP executor tools) into
 * a result. Nothing here runs the code under test, touches the network or a sandbox.
 */

export const EVIDENCE_COMMANDS = [
  "extract-ac",
  "detect-ticket",
  "scope",
  "parse-results",
  "assert",
  "report",
  "report-diff",
  "flip",
  "baseline-key",
] as const;
export type EvidenceCommand = (typeof EVIDENCE_COMMANDS)[number];

export const EVIDENCE_USAGE = `runproof evidence <command> [--in <file>] [options]
  Input is read from --in <file>, or stdin. Output is JSON on stdout.
  Exit 0 = ok, 1 = verdict failed (report, assert), 2 = bad input.

  extract-ac     [--format markdown|storage|adf] [--start-id N]   text  -> { items, unparsed_sections, notes }
  detect-ticket  { texts: [{ kind, text }], project_keys? }             -> { key, confidence, candidates, question }
                 kind: hint | branch | commit | commits | pr
  scope          { changed: [path], tests: [path], keywords?, ticket_key? } -> { suggested: [{ path, reasons }] }
  parse-results  --parser ${PARSERS.join("|")} [--type unit|integration|api|e2e|custom]   raw output -> { cases }
  assert         assertion object, or array of them                  -> { passed, results }   (no snapshot_* kinds)
  report         { results, ac?, ticket?, evidence?, coverage?, notes?, timeline? } -> report  [--strict]
  report-diff    { base: report, head: report }, or --base <file> --head <file>  -> diff with has_regressions
                 a file may hold the report itself or { report } (older history files)
  flip           { base: [case], head: [case] }, or --base <file> --head <file>  -> { cases, summary, verdict }
                 cases are test results (or { results }); verdict: proven | weak | unknown | failed
  baseline-key   --ticket <KEY> [--branch <name>]                    -> { key }
`;

export interface EvidenceResult {
  code: number;
  out: unknown;
}

class InputError extends Error {}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new InputError(`input is not valid JSON: ${err instanceof Error ? err.message : err}`);
  }
}

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const res = schema.safeParse(value);
  if (!res.success) {
    const issues = res.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new InputError(`invalid input: ${issues}`);
  }
  return res.data;
}

const str = (v: Flags[string] | undefined) => (typeof v === "string" ? v : undefined);

const SOURCE_KINDS = ["hint", "branch", "commit", "commits", "pr"] as const satisfies readonly SourceKind[];
const TEST_TYPES = ["unit", "integration", "api", "e2e", "custom"] as const satisfies readonly TestType[];

const DetectTicketSchema = z.object({
  texts: z.array(z.object({ kind: z.enum(SOURCE_KINDS), text: z.string() })),
  project_keys: z.array(z.string()).optional(),
});

const ScopeSchema = z.object({
  changed: z.array(z.string()),
  tests: z.array(z.string()),
  keywords: z.array(z.string()).optional(),
  ticket_key: z.string().optional(),
});

// History files written by the removed baseline_save tool wrap the report as { report, ... }; accept both shapes.
const ReportOrWrapped = z.preprocess(
  (v) => (v && typeof v === "object" && "report" in v && !("checks" in v) ? (v as { report: unknown }).report : v),
  ReportLikeSchema,
);
const ReportDiffSchema = z.object({ base: ReportOrWrapped, head: ReportOrWrapped });
const FlipSchema = z.object({ base: FlipInputSchema, head: FlipInputSchema });

/** Pure dispatcher: command + flags + raw input text -> exit code and JSON output. */
export function runEvidence(cmd: string | undefined, flags: Flags, input: string): EvidenceResult {
  try {
    return dispatch(cmd, flags, input);
  } catch (err) {
    if (err instanceof InputError) return { code: 2, out: { error: err.message } };
    throw err;
  }
}

function dispatch(cmd: string | undefined, flags: Flags, input: string): EvidenceResult {
  switch (cmd as EvidenceCommand) {
    case "extract-ac": {
      const format = str(flags.format) ?? "markdown";
      if (!["markdown", "storage", "adf"].includes(format)) throw new InputError(`unknown --format ${format}`);
      const startId = Number(str(flags["start-id"]) ?? 1);
      if (!Number.isInteger(startId) || startId < 1) throw new InputError("--start-id must be a positive integer");
      const text = format === "storage" ? storageToLines(input) : format === "adf" ? adfToLines(input) : input;
      const { items, unparsed } = extractAc(text, startId);
      return {
        code: 0,
        out: {
          items,
          unparsed_sections: unparsed,
          notes: items.length === 0 ? ["no acceptance criteria recognised; ask the user to paste them"] : [],
        },
      };
    }
    case "detect-ticket": {
      const { texts, project_keys } = parse(DetectTicketSchema, json(input));
      return { code: 0, out: rankTickets(texts, project_keys) };
    }
    case "scope": {
      const s = parse(ScopeSchema, json(input));
      const matched = matchTests(s.changed, s.tests, { keywords: s.keywords, ticketKey: s.ticket_key });
      return { code: 0, out: { suggested: [...matched].map(([path, reasons]) => ({ path, reasons })) } };
    }
    case "parse-results": {
      const parser = str(flags.parser);
      if (!parser || !(PARSERS as readonly string[]).includes(parser)) {
        throw new InputError(`--parser must be one of ${PARSERS.join(", ")}`);
      }
      const type = str(flags.type) ?? "unit";
      if (!(TEST_TYPES as readonly string[]).includes(type)) throw new InputError(`unknown --type ${type}`);
      return { code: 0, out: { cases: parseResults(parser as ParserName, input, type as TestType) } };
    }
    case "assert": {
      const raw = json(input);
      const list = parse(z.array(AssertionInputSchema), Array.isArray(raw) ? raw : [raw]);
      const snap = list.find((a) => a.kind.startsWith("snapshot_"));
      if (snap) throw new InputError(`${snap.kind} needs a sandbox workspace; use the assert MCP tool for snapshots`);
      const results = list.map((a) => evaluate(a));
      const passed = results.every((r) => r.passed);
      return { code: passed ? 0 : 1, out: { passed, results } };
    }
    case "report": {
      const rep = buildReport(parse(BuildReportInputSchema, json(input)));
      const failed = rep.status === "failed" || (rep.status === "partially_verified" && !!flags.strict);
      return { code: failed ? 1 : 0, out: rep };
    }
    case "report-diff": {
      const { base, head } = parse(ReportDiffSchema, json(input));
      const d = diffReports(base, head);
      return {
        code: 0,
        out: { ...d, has_regressions: d.regressions.length > 0 || (d.ac?.regressions.length ?? 0) > 0 },
      };
    }
    case "flip": {
      const { base, head } = parse(FlipSchema, json(input));
      const r = flipCheck({ base, head });
      return { code: r.verdict === "failed" ? 1 : 0, out: r };
    }
    case "baseline-key": {
      const ticket = str(flags.ticket);
      if (!ticket) throw new InputError("--ticket is required");
      return { code: 0, out: { key: ticketKey(ticket, str(flags.branch)) } };
    }
    default:
      throw new InputError(
        cmd ? `unknown evidence command "${cmd}"; one of ${EVIDENCE_COMMANDS.join(", ")}` : EVIDENCE_USAGE.trim(),
      );
  }
}

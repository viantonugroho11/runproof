import type { TestResult, TestStatus, TestType } from "./test-result.js";

/**
 * Framework result normalizers: turn a runner's machine-readable output into one
 * TestResult per test case. Pytest, PHPUnit, Maven/Gradle and `node --test
 * --test-reporter=junit` all emit JUnit XML, so `junit` covers most stacks.
 */
export const PARSERS = ["junit", "vitest", "jest", "playwright", "gotest", "tap"] as const;
export type ParserName = (typeof PARSERS)[number];

interface CaseInit {
  name: string;
  status: TestStatus;
  durationMs?: number;
  message?: string;
  location?: string;
}

function mkCase(type: TestType, idx: number, c: CaseInit): TestResult {
  return {
    id: `case_${idx + 1}`,
    name: c.name,
    type,
    status: c.status,
    durationMs: c.durationMs,
    failures: c.status === "failed" ? [{ message: c.message || "failed", location: c.location }] : undefined,
  };
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml(m[2] ?? m[3] ?? "") : undefined;
}

// Attribute values may contain a raw ">", so quoted strings are matched as units.
const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*?`;
const FAILURE = new RegExp(`<(failure|error)\\b(${ATTRS})(/>|>([\\s\\S]*?)</\\1>)`);

export function parseJUnit(xml: string, type: TestType = "unit"): TestResult[] {
  const out: TestResult[] = [];
  const re = new RegExp(`<testcase\\b(${ATTRS})(/>|>([\\s\\S]*?)</testcase>)`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const open = m[1] ?? "";
    const body = m[3] ?? "";
    const name = attr(open, "name") ?? "(unnamed)";
    const cls = attr(open, "classname");
    const time = attr(open, "time");
    const fail = FAILURE.exec(body);
    const skipped = /<skipped\b/.test(body);
    let status: TestStatus = "passed";
    let message: string | undefined;
    if (fail) {
      status = "failed";
      message = [attr(fail[2] ?? "", "message"), decodeXml((fail[4] ?? "").trim())].filter(Boolean).join("\n");
    } else if (skipped) {
      status = "not_run";
    }
    out.push(
      mkCase(type, out.length, {
        name: cls && !name.startsWith(cls) ? `${cls} › ${name}` : name,
        status,
        durationMs: time !== undefined ? Math.round(Number(time) * 1000) : undefined,
        message,
        location: attr(open, "file"),
      }),
    );
  }
  return out;
}

/** Extract the first top-level JSON object from mixed stdout (runners often print banners). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  throw new Error("no JSON object found in runner output");
}

interface JestAssertion {
  title?: string;
  fullName?: string;
  ancestorTitles?: string[];
  status?: string;
  duration?: number | null;
  failureMessages?: string[];
}

/** Vitest `--reporter=json` and Jest `--json` share this shape. */
export function parseJestLike(text: string, type: TestType = "unit"): TestResult[] {
  const json = extractJson(text) as {
    testResults?: Array<{ name?: string; assertionResults?: JestAssertion[]; message?: string; status?: string }>;
  };
  const out: TestResult[] = [];
  for (const file of json.testResults ?? []) {
    const assertions = file.assertionResults ?? [];
    if (assertions.length === 0 && file.status === "failed") {
      out.push(
        mkCase(type, out.length, {
          name: file.name ?? "(suite)",
          status: "failed",
          message: file.message,
          location: file.name,
        }),
      );
    }
    for (const a of assertions) {
      const status: TestStatus =
        a.status === "passed"
          ? "passed"
          : a.status === "failed"
            ? "failed"
            : a.status === "skipped" || a.status === "pending" || a.status === "todo" || a.status === "disabled"
              ? "not_run"
              : "unknown";
      out.push(
        mkCase(type, out.length, {
          name: a.fullName || [...(a.ancestorTitles ?? []), a.title ?? ""].filter(Boolean).join(" › "),
          status,
          durationMs: a.duration ?? undefined,
          message: (a.failureMessages ?? []).join("\n"),
          location: file.name,
        }),
      );
    }
  }
  return out;
}

interface PwSuite {
  title?: string;
  file?: string;
  specs?: Array<{
    title: string;
    file?: string;
    line?: number;
    tests?: Array<{
      projectName?: string;
      status?: string;
      results?: Array<{ status?: string; duration?: number; error?: { message?: string } }>;
    }>;
  }>;
  suites?: PwSuite[];
}

export function parsePlaywright(text: string, type: TestType = "e2e"): TestResult[] {
  const json = extractJson(text) as { suites?: PwSuite[] };
  const out: TestResult[] = [];
  const walk = (suite: PwSuite, prefix: string[]) => {
    const title = suite.title && suite.title !== suite.file ? [...prefix, suite.title] : prefix;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.[t.results.length - 1];
        const status: TestStatus =
          t.status === "expected"
            ? "passed"
            : t.status === "skipped"
              ? "not_run"
              : t.status === "flaky"
                ? "passed"
                : t.status === "unexpected"
                  ? "failed"
                  : "unknown";
        const name = [...title, spec.title].join(" › ") + (t.projectName ? ` [${t.projectName}]` : "");
        const c = mkCase(type, out.length, {
          name,
          status,
          durationMs: (t.results ?? []).reduce((s, r) => s + (r.duration ?? 0), 0),
          message: last?.error?.message,
          location: spec.file ? `${spec.file}:${spec.line ?? 0}` : undefined,
        });
        if (t.status === "flaky") c.flaky = true;
        out.push(c);
      }
    }
    for (const child of suite.suites ?? []) walk(child, title);
  };
  for (const s of json.suites ?? []) walk(s, []);
  return out;
}

/** `go test -json ./...` — one JSON event per line. */
export function parseGoTest(text: string, type: TestType = "unit"): TestResult[] {
  const outputs = new Map<string, string[]>();
  const results = new Map<string, CaseInit>();
  const order: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let ev: { Action?: string; Package?: string; Test?: string; Elapsed?: number; Output?: string };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!ev.Test) continue;
    const key = `${ev.Package ?? ""}/${ev.Test}`;
    if (ev.Action === "output") {
      const arr = outputs.get(key) ?? [];
      arr.push(ev.Output ?? "");
      outputs.set(key, arr);
    } else if (ev.Action === "pass" || ev.Action === "fail" || ev.Action === "skip") {
      if (!results.has(key)) order.push(key);
      results.set(key, {
        name: `${ev.Package ? ev.Package + "." : ""}${ev.Test}`,
        status: ev.Action === "pass" ? "passed" : ev.Action === "fail" ? "failed" : "not_run",
        durationMs: ev.Elapsed !== undefined ? Math.round(ev.Elapsed * 1000) : undefined,
      });
    }
  }
  return order.map((key, i) => {
    const r = results.get(key)!;
    if (r.status === "failed") {
      r.message = (outputs.get(key) ?? [])
        .filter((l) => !/^(=== RUN|--- FAIL|=== PAUSE|=== CONT)/.test(l.trim()))
        .join("")
        .trim();
    }
    return mkCase(type, i, r);
  });
}

/** TAP 13/14 — the default `node --test` output when stdout is not a TTY. */
export function parseTap(text: string, type: TestType = "unit"): TestResult[] {
  const out: TestResult[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = /^(\s*)(not ok|ok)\s+\d+\s*(?:-\s*)?(.*)$/i.exec(line);
    if (!m) continue;
    // Only "# SKIP", "# TODO" and "# time=" are directives; any other "#" belongs to the name.
    const directive = /(?:^|\s)#\s*(SKIP|TODO)\b.*$/i.exec(m[3]!);
    const name = (directive ? m[3]!.slice(0, directive.index) : m[3]!)
      .replace(/(?:^|\s)#\s*time=.*$/, "")
      .replace(/\\#/g, "#")
      .trim();
    const indent = m[1]!.length;
    // Only count leaves: a subtest summary is followed by deeper-indented children *before* it.
    const prev = lines[i - 1] ?? "";
    const isParentSummary = /^\s*1\.\.\d+/.test(prev) && (/^(\s*)/.exec(prev)?.[1]?.length ?? 0) > indent;
    if (isParentSummary) continue;
    let durationMs: number | undefined;
    let message: string | undefined;
    // YAML diagnostic block
    if (/^\s*---\s*$/.test(lines[i + 1] ?? "")) {
      const block: string[] = [];
      let j = i + 2;
      while (j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j]!)) block.push(lines[j++]!);
      const dur = block.map((l) => /duration_ms:\s*([\d.]+)/.exec(l)).find(Boolean);
      if (dur) durationMs = Math.round(Number(dur[1]));
      const errIdx = block.findIndex((l) => /^\s*error:/.test(l));
      if (errIdx >= 0) {
        message = block
          .slice(errIdx, errIdx + 6)
          .map((l) => l.trim())
          .join("\n");
      }
    }
    const status: TestStatus = directive ? "not_run" : m[2]!.toLowerCase() === "ok" ? "passed" : "failed";
    out.push(mkCase(type, out.length, { name: name || `test ${out.length + 1}`, status, durationMs, message }));
  }
  return out;
}

export function parseResults(parser: ParserName, text: string, type: TestType): TestResult[] {
  switch (parser) {
    case "junit":
      return parseJUnit(text, type);
    case "vitest":
    case "jest":
      return parseJestLike(text, type);
    case "playwright":
      return parsePlaywright(text, type);
    case "gotest":
      return parseGoTest(text, type);
    case "tap":
      return parseTap(text, type);
    default:
      throw new Error(`unknown parser: ${parser satisfies never}`);
  }
}

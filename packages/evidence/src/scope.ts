// Map changed files to related test files. Pure: path string logic only.
import path from "node:path";

export type Framework = "vitest" | "jest" | "playwright" | "gotest" | "pytest" | "node";
export type Reason = "changed" | "co-located" | "same feature" | "ticket key in path" | "keyword in path";

export interface ChangedFile {
  path: string;
  status: string;
}

export interface SuggestedTest {
  path: string;
  reasons: Reason[];
  framework: Framework;
}

export const TEST_RE = /(\.(test|spec)\.[cm]?[jt]sx?$)|(_test\.go$)|(^test_.*\.py$)|(_test\.py$)/;
// Path segments that group code rather than name a feature.
export const CONTAINERS = new Set([
  "src",
  "app",
  "lib",
  "features",
  "modules",
  "pages",
  "components",
  "views",
  "internal",
  "pkg",
  "cmd",
  "tests",
  "test",
  "__tests__",
  "e2e",
  "spec",
]);
export const PACKAGE_ROOTS = new Set(["apps", "packages", "services", "libs"]);
export const UI_RE = /\.(tsx|jsx|vue|svelte|css|scss|less|html)$|(^|\/)(components|pages|views|app)\//;

export function featureOf(file: string): string | null {
  const parts = file.split("/");
  const dirs = parts.slice(0, -1);
  let i = 0;
  if (PACKAGE_ROOTS.has(dirs[0] ?? "")) i = 2;
  while (i < dirs.length && CONTAINERS.has(dirs[i]!)) i++;
  if (i < dirs.length) return dirs[i]!;
  return null;
}

export function stem(file: string): string {
  return path
    .basename(file)
    .replace(/(\.(test|spec))?\.[^.]+$/, "")
    .replace(/_test$/, "")
    .replace(/^test_/, "");
}

export function frameworkOf(
  file: string,
  detected: { vitest: boolean; jest: boolean; playwright: boolean },
): Framework {
  if (file.endsWith(".go")) return "gotest";
  if (file.endsWith(".py")) return "pytest";
  if (detected.playwright && /(^|\/)(e2e|playwright)(\/|[-_.])/.test(file)) return "playwright";
  if (detected.vitest) return "vitest";
  if (detected.jest) return "jest";
  if (detected.playwright && file.endsWith(".spec.ts")) return "playwright";
  return "node";
}

/** Pure matching step: which test files relate to the changed files / ticket. */
export function matchTests(
  changed: string[],
  tests: string[],
  opts: { keywords?: string[]; ticketKey?: string },
): Map<string, Reason[]> {
  const out = new Map<string, Reason[]>();
  const add = (t: string, r: Reason) => {
    const list = out.get(t) ?? [];
    if (!list.includes(r)) list.push(r);
    out.set(t, list);
  };
  const changedSrc = changed.filter((c) => !TEST_RE.test(path.basename(c)));
  const features = new Set(changedSrc.map(featureOf).filter((f): f is string => !!f));
  const keywords = (opts.keywords ?? []).map((k) => k.toLowerCase()).filter((k) => k.length >= 3);
  const key = opts.ticketKey?.toLowerCase();

  for (const t of tests) {
    const lower = t.toLowerCase();
    const tDir = path.dirname(t).replace(/\/(__tests__|tests?)$/, "");
    if (changed.includes(t)) add(t, "changed");
    for (const c of changedSrc) {
      if (path.dirname(c) === tDir && stem(c) === stem(t)) add(t, "co-located");
    }
    if (t.split("/").some((seg) => features.has(seg))) add(t, "same feature");
    if (key && lower.includes(key)) add(t, "ticket key in path");
    if (keywords.some((k) => lower.includes(k))) add(t, "keyword in path");
  }
  return out;
}

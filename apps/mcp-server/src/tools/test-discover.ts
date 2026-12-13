import { z } from "zod";
import path from "node:path";
import fs from "node:fs/promises";
import { getSandbox } from "../runtime/sandbox.js";
import { projectDetect } from "../testing/project-detect.js";

export const TestDiscoverInputSchema = z.object({
  sandbox_id: z.string(),
  framework: z.enum(["auto", "vitest", "jest", "playwright", "gotest", "pytest", "node"]).default("auto"),
});

export type TestDiscoverInput = z.infer<typeof TestDiscoverInputSchema>;

async function walk(dir: string, pattern: RegExp, out: string[], skip: RegExp): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (skip.test(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, pattern, out, skip);
    else if (pattern.test(e.name)) out.push(p);
  }
}

const PATTERNS: Record<string, { fileRe: RegExp; filter: string; command: string }> = {
  vitest: { fileRe: /\.(test|spec)\.[jt]sx?$/, filter: "-t", command: "pnpm vitest run" },
  jest: { fileRe: /\.(test|spec)\.[jt]sx?$/, filter: "-t", command: "pnpm jest" },
  playwright: { fileRe: /\.spec\.[jt]s$/, filter: "--grep", command: "pnpm playwright test" },
  gotest: { fileRe: /_test\.go$/, filter: "-run", command: "go test" },
  pytest: { fileRe: /^test_.*\.py$|.*_test\.py$/, filter: "-k", command: "pytest" },
  node: { fileRe: /\.test\.[cm]?js$/, filter: "", command: "node --test" },
};

const SKIP = /^(node_modules|dist|\.git|coverage|\.next|\.turbo|target|build|\.venv)$/;

export async function testDiscover(input: TestDiscoverInput) {
  const sb = getSandbox(input.sandbox_id);
  let framework = input.framework;
  if (framework === "auto") {
    const info = await projectDetect({ workspace: sb.spec.workspace });
    if (info.testing.vitest) framework = "vitest";
    else if (info.testing.jest) framework = "jest";
    else if (info.testing.playwright) framework = "playwright";
    else if (info.testing.goTest) framework = "gotest";
    else if (info.languages.python) framework = "pytest";
    else framework = "node";
  }
  const spec = PATTERNS[framework];
  if (!spec) throw new Error(`unsupported framework: ${framework}`);
  const files: string[] = [];
  await walk(sb.spec.workspace, spec.fileRe, files, SKIP);
  const rel = files.map((f) => path.relative(sb.spec.workspace, f));
  return {
    framework,
    command: spec.command,
    testFiles: rel.sort(),
    fileCount: rel.length,
    filterExample: spec.filter ? `${spec.command} ${spec.filter} "<name pattern>"` : spec.command,
  };
}

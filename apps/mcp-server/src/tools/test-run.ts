import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { runTest, runTestBatch, type TestRunOptions } from "../execution/test-runner.js";
import { PARSERS } from "@ai-self-test/evidence";

const TestSpecSchema = z.object({
  type: z.enum(["unit", "integration", "api", "e2e", "custom"]),
  command: z.string(),
  timeout_seconds: z.number().int().positive().optional(),
  name: z.string().optional(),
  cwd: z.string().optional().describe("workspace-relative working directory"),
  env: z.record(z.string(), z.string()).optional(),
  runs: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("execute N times; with mode=detect_flake reports pass_rate"),
  mode: z
    .enum(["first", "all", "detect_flake"])
    .optional()
    .describe(
      "first: stop at first pass (flaky if earlier runs failed); all: every run must pass; detect_flake: report pass rate",
    ),
  parser: z.enum(PARSERS).optional().describe("normalize runner output into one TestResult per test case"),
  report_file: z.string().optional().describe("workspace-relative results file for the parser (else stdout)"),
});

export const TestRunInputSchema = TestSpecSchema.extend({ sandbox_id: z.string() });
export type TestRunInput = z.infer<typeof TestRunInputSchema>;

function toOptions(t: z.infer<typeof TestSpecSchema>): TestRunOptions {
  return {
    type: t.type,
    command: t.command,
    timeoutSeconds: t.timeout_seconds,
    name: t.name,
    cwd: t.cwd,
    env: t.env,
    runs: t.runs,
    mode: t.mode,
    parser: t.parser,
    reportFile: t.report_file,
  };
}

export async function testRun(input: TestRunInput) {
  const sb = getSandbox(input.sandbox_id);
  return runTest(sb, toOptions(input));
}

export const TestRunBatchInputSchema = z.object({
  sandbox_id: z.string(),
  tests: z.array(TestSpecSchema).min(1).max(64),
  parallelism: z
    .number()
    .int()
    .min(1)
    .max(64)
    .optional()
    .describe("max concurrent tests; defaults to the sandbox CPU limit"),
});
export type TestRunBatchInput = z.infer<typeof TestRunBatchInputSchema>;

export async function testRunBatch(input: TestRunBatchInput) {
  const sb = getSandbox(input.sandbox_id);
  const started = Date.now();
  const results = await runTestBatch(sb, input.tests.map(toOptions), input.parallelism);
  return { results, wall_ms: Date.now() - started };
}

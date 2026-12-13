import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { runCommand } from "../execution/command-executor.js";

export const CommandRunInputSchema = z.object({
  sandbox_id: z.string(),
  command: z.string(),
  timeout_seconds: z.number().int().positive().optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
});

export type CommandRunInput = z.infer<typeof CommandRunInputSchema>;

export async function commandRun(input: CommandRunInput) {
  const sb = getSandbox(input.sandbox_id);
  const r = await runCommand(sb, {
    command: input.command,
    timeoutSeconds: input.timeout_seconds,
    env: input.env,
    cwd: input.cwd,
  });
  return {
    status: r.status,
    exit_code: r.exitCode,
    stdout: r.stdout,
    stderr: r.stderr,
    duration_ms: r.durationMs,
    timed_out: r.timedOut,
  };
}

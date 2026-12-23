import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { exitInfo, startProcess, stopProcess } from "../execution/process-manager.js";

export const ProgramRunInputSchema = z.object({
  sandbox_id: z.string(),
  command: z.string(),
  port: z.number().int().optional(),
  healthcheck: z.string().url().optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  timeout_seconds: z.number().int().positive().optional(),
});

export type ProgramRunInput = z.infer<typeof ProgramRunInputSchema>;

export async function programRun(input: ProgramRunInput) {
  const sb = getSandbox(input.sandbox_id);
  const proc = await startProcess(sb, {
    command: input.command,
    port: input.port,
    healthcheck: input.healthcheck,
    env: input.env,
    cwd: input.cwd,
    timeoutSeconds: input.timeout_seconds,
  });
  return {
    process_id: proc.id,
    pid: proc.pid,
    status: proc.status,
    ...exitInfo(proc),
    port: proc.port,
    healthcheck: proc.healthcheck,
  };
}

export const ProgramStopInputSchema = z.object({
  sandbox_id: z.string(),
  process_id: z.string(),
});

export type ProgramStopInput = z.infer<typeof ProgramStopInputSchema>;

export async function programStop(input: ProgramStopInput) {
  const sb = getSandbox(input.sandbox_id);
  await stopProcess(sb, input.process_id);
  return { process_id: input.process_id, status: "stopped" };
}

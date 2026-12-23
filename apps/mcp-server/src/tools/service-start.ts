import { z } from "zod";
import { getSandbox, type Sandbox } from "../runtime/sandbox.js";
import {
  assertHealthcheckAllowed,
  exitInfo,
  getProcessLogs,
  startProcess,
  stopProcess,
  waitHealthy,
  type ManagedProcess,
} from "../execution/process-manager.js";
import { runCommand } from "../execution/command-executor.js";
import { shq } from "../security/shell-quote.js";
import { record } from "../execution/timeline.js";
import { redactSecrets } from "../security/secret-redactor.js";

export const ServiceStartInputSchema = z.object({
  sandbox_id: z.string(),
  name: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+$/, "name may only contain letters, digits, '.', '_' and '-'")
    .describe("logical name, e.g. postgres, redis, api"),
  kind: z.enum(["compose", "docker", "process"]).default("process"),
  command: z.string().optional().describe("required when kind=process"),
  composeFile: z.string().optional(),
  composeService: z.string().optional(),
  image: z.string().optional(),
  ports: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  healthcheck: z.string().url().optional(),
  timeout_seconds: z.number().int().positive().optional(),
});

export type ServiceStartInput = z.input<typeof ServiceStartInputSchema>;

type DockerService = { kind: "docker"; container: string };
type ComposeService = { kind: "compose"; file: string; service: string };
type Service = ManagedProcess | DockerService | ComposeService;

function isProcess(svc: Service): svc is ManagedProcess {
  return (svc as ManagedProcess).child !== undefined;
}

export async function serviceStart(raw: ServiceStartInput) {
  const input = ServiceStartInputSchema.parse(raw);
  const sb = getSandbox(input.sandbox_id);
  if (input.kind === "process") {
    if (!input.command) throw new Error("command required for kind=process");
    const proc = await startProcess(sb, {
      command: input.command,
      env: input.env,
      healthcheck: input.healthcheck,
      timeoutSeconds: input.timeout_seconds,
    });
    sb.services.set(input.name, proc);
    record(sb, "service_started", { name: input.name, kind: input.kind, process_id: proc.id });
    return {
      name: input.name,
      kind: input.kind,
      status: proc.status,
      process_id: proc.id,
      pid: proc.pid,
      ...exitInfo(proc),
    };
  }
  if (input.healthcheck) assertHealthcheckAllowed(sb, input.healthcheck);
  const ready = async (status: string) => {
    if (status !== "passed" || !input.healthcheck) return;
    if (await waitHealthy(input.healthcheck, input.timeout_seconds ?? 60)) return;
    record(sb, "healthcheck_failed", { name: input.name, url: input.healthcheck });
    throw new Error(`service ${input.name} failed healthcheck: ${input.healthcheck}`);
  };
  if (input.kind === "compose") {
    const file = input.composeFile ?? "docker-compose.yml";
    const svc = input.composeService ?? input.name;
    const r = await runCommand(sb, {
      command: `docker compose -f ${shq(file)} up -d ${shq(svc)}`,
      timeoutSeconds: input.timeout_seconds ?? 120,
    });
    sb.services.set(input.name, { kind: "compose", file, service: svc });
    record(sb, "service_started", { name: input.name, kind: input.kind, status: r.status });
    await ready(r.status);
    return { name: input.name, kind: input.kind, status: r.status, stdout: r.stdout, stderr: r.stderr };
  }
  if (input.kind === "docker") {
    const image = input.image;
    if (!image) throw new Error("image required for kind=docker");
    const portFlags = (input.ports ?? []).map((p) => `-p ${shq(p)}`).join(" ");
    const envFlags = Object.entries(input.env ?? {})
      .map(([k, v]) => `-e ${shq(`${k}=${v}`)}`)
      .join(" ");
    const containerName = `${sb.id}-${input.name}`;
    const cmd = `docker run -d --rm --name ${shq(containerName)} ${portFlags} ${envFlags} ${shq(image)}`;
    const r = await runCommand(sb, { command: cmd, timeoutSeconds: input.timeout_seconds ?? 60 });
    sb.services.set(input.name, { kind: "docker", container: containerName });
    record(sb, "service_started", { name: input.name, kind: input.kind, image, status: r.status });
    await ready(r.status);
    return {
      name: input.name,
      kind: input.kind,
      status: r.status,
      container: containerName,
      stdout: r.stdout,
      stderr: r.stderr,
    };
  }
  throw new Error(`unsupported kind: ${input.kind satisfies never}`);
}

export const ServiceStopInputSchema = z.object({ sandbox_id: z.string(), name: z.string() });
export type ServiceStopInput = z.infer<typeof ServiceStopInputSchema>;

export async function serviceStop(input: ServiceStopInput) {
  const sb = getSandbox(input.sandbox_id);
  const svc = sb.services.get(input.name) as Service | undefined;
  if (!svc) return { name: input.name, status: "not_found" };
  if (isProcess(svc)) {
    await stopProcess(sb, svc.id);
  } else if (svc.kind === "docker") {
    await runCommand(sb, { command: `docker stop ${shq(svc.container)}` });
  } else if (svc.kind === "compose") {
    await runCommand(sb, { command: `docker compose -f ${shq(svc.file)} stop ${shq(svc.service)}` });
  }
  sb.services.delete(input.name);
  record(sb, "service_stopped", { name: input.name });
  return { name: input.name, status: "stopped" };
}

/** Full (up to `tail` lines) stdout/stderr for any managed service kind. */
export async function readServiceLogs(
  sb: Sandbox,
  name: string,
  tail: number,
): Promise<{ stdout: string; stderr: string; status: string }> {
  const svc = sb.services.get(name) as Service | undefined;
  if (!svc) throw new Error(`service not found: ${name}`);
  if (isProcess(svc)) {
    const logs = getProcessLogs(sb, svc.id, tail);
    return {
      stdout: redactSecrets(logs.stdout).output,
      stderr: redactSecrets(logs.stderr).output,
      status: logs.status,
    };
  }
  const command =
    svc.kind === "docker"
      ? `docker logs --tail ${tail} ${shq(svc.container)}`
      : `docker compose -f ${shq(svc.file)} logs --tail ${tail} ${shq(svc.service)}`;
  const r = await runCommand(sb, { command });
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

export function filterLines(text: string, needle: string): string {
  return text
    .split("\n")
    .filter((l) => l.includes(needle))
    .join("\n");
}

export const ServiceLogsInputSchema = z.object({
  sandbox_id: z.string(),
  name: z.string(),
  tail: z.number().int().positive().optional(),
  request_id: z.string().optional().describe("Only return lines mentioning this request id (see http_request)"),
});
export type ServiceLogsInput = z.infer<typeof ServiceLogsInputSchema>;

export async function serviceLogs(input: ServiceLogsInput) {
  const sb = getSandbox(input.sandbox_id);
  const tail = input.request_id ? 10_000 : (input.tail ?? 200);
  const logs = await readServiceLogs(sb, input.name, tail);
  if (!input.request_id) return logs;
  return {
    ...logs,
    stdout: filterLines(logs.stdout, input.request_id),
    stderr: filterLines(logs.stderr, input.request_id),
    request_id: input.request_id,
  };
}

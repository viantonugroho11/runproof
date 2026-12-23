import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parse as parseYaml } from "yaml";
import { ContractSchema, type Contract, type Step } from "./schema.js";
import { buildReport, evaluate, type ReportResult, type TestType } from "@runproof/evidence";
import type { Executor } from "./executor.js";

type Evidence = { kind: string; data: unknown; timestamp: string };

export async function loadContract(file: string): Promise<{ contract: Contract; dir: string }> {
  const abs = path.resolve(file);
  const raw = await fs.readFile(abs, "utf8");
  const parsed = parseYaml(raw);
  const res = ContractSchema.safeParse(parsed);
  if (!res.success) {
    const issues = res.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`invalid contract ${file}:\n${issues}`);
  }
  return { contract: res.data, dir: path.dirname(abs) };
}

function getPath(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const part of dotted.split(".").filter(Boolean)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const PLACEHOLDER = /\$\{(vars|steps|env)\.([A-Za-z0-9_.-]+)\}/g;

/**
 * Replace `${vars.x}`, `${env.X}`, `${steps.<id>.<path>}` placeholders. A string that
 * is exactly one placeholder keeps the referenced value's type (number, object…).
 */
export function interpolate(
  value: unknown,
  scope: { vars: Record<string, unknown>; steps: Record<string, unknown> },
): unknown {
  const lookup = (ns: string, p: string): unknown => {
    if (ns === "env") return process.env[p];
    if (ns === "vars") return getPath(scope.vars, p);
    return getPath(scope.steps, p);
  };
  if (typeof value === "string") {
    const whole = /^\$\{(vars|steps|env)\.([A-Za-z0-9_.-]+)\}$/.exec(value);
    if (whole) {
      const v = lookup(whole[1]!, whole[2]!);
      if (v === undefined) throw new Error(`unresolved placeholder ${value}`);
      return v;
    }
    return value.replace(PLACEHOLDER, (m, ns: string, p: string) => {
      const v = lookup(ns, p);
      if (v === undefined) throw new Error(`unresolved placeholder ${m}`);
      return typeof v === "string" ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolate(v, scope));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, scope)]));
  }
  return value;
}

/** Env values come from YAML or `--var`, so they may be numbers; tools take strings. */
function strEnv(env: Record<string, unknown> | undefined): Record<string, string> | undefined {
  return env && Object.fromEntries(Object.entries(env).map(([k, v]) => [k, typeof v === "string" ? v : String(v)]));
}

function mkResult(
  step: Step,
  fallbackType: TestType,
  fallbackName: string,
  passed: boolean | "blocked" | "not_run",
  messages: string[],
  extra: Partial<ReportResult> = {},
): ReportResult {
  const status = passed === true ? "passed" : passed === false ? "failed" : passed;
  return {
    id: `c_${randomBytes(4).toString("hex")}`,
    name: step.name ?? fallbackName,
    type: step.level ?? fallbackType,
    status,
    failures: status === "failed" || status === "blocked" ? messages.map((message) => ({ message })) : undefined,
    ...extra,
  } as ReportResult;
}

interface StartOutcome {
  status: string;
  exit_code?: number | null;
  stderr?: string;
}

export interface ContractRunOptions {
  /** Override the contract's workspace (absolute). */
  workspace?: string;
  /** Override/extend the contract's `vars` (e.g. a free port in CI). */
  vars?: Record<string, unknown>;
  onStep?: (index: number, step: Step, outcome: string) => void;
}

/**
 * Execute a contract. Every side effect is an MCP tool call on `exec` (the server owns the
 * sandbox and its policies); judging the results happens here with @runproof/evidence.
 */
export async function runContract(
  contract: Contract,
  contractDir: string,
  exec: Executor,
  opts: ContractRunOptions = {},
) {
  const workspace =
    opts.workspace ??
    (contract.workspace
      ? path.isAbsolute(contract.workspace)
        ? contract.workspace
        : path.resolve(contractDir, contract.workspace)
      : contractDir);

  const sb = await exec.call<{ sandbox_id: string; artifacts_dir?: string }>("sandbox_create", {
    workspace,
    runtime: contract.runtime,
    network: contract.network,
    allowHosts: contract.allow_hosts,
    ports: contract.ports,
  });
  const sid = sb.sandbox_id;
  const results: ReportResult[] = [];
  const evidence: Evidence[] = [];
  const saved: Record<string, unknown> = {};
  const startedProcs: string[] = [];
  const startedServices: string[] = [];
  const stepResults = new Map<number, string[]>();
  const executed = new Set<number>();
  const ev = (kind: string, data: unknown) => evidence.push({ kind, data, timestamp: new Date().toISOString() });

  try {
    for (let i = 0; i < contract.steps.length; i++) {
      const rawStep = contract.steps[i]!;
      let step: Step;
      try {
        step = interpolate(rawStep, { vars: { ...contract.vars, ...(opts.vars ?? {}) }, steps: saved }) as Step;
      } catch (err) {
        results.push(
          mkResult(rawStep, "custom", `step ${i + 1} (${rawStep.kind})`, "blocked", [(err as Error).message]),
        );
        opts.onStep?.(i, rawStep, "blocked");
        if (contract.stop_on_failure) break;
        continue;
      }
      const before = results.length;
      try {
        await executeStep(step, i);
      } catch (err) {
        results.push(mkResult(step, "custom", `step ${i + 1} (${step.kind})`, false, [(err as Error).message]));
      }
      const added = results.slice(before);
      executed.add(i);
      stepResults.set(
        i,
        added.map((r) => r.id),
      );
      const outcome =
        added.length === 0 ? "ok" : added.every((r) => r.status === "passed") ? "passed" : added[0]!.status;
      opts.onStep?.(i, step, outcome);
      if (contract.stop_on_failure && added.some((r) => r.status === "failed" || r.status === "blocked")) break;
    }
  } finally {
    for (const pid of startedProcs.reverse())
      await exec.call("program_stop", { sandbox_id: sid, process_id: pid }).catch(() => undefined);
    for (const svc of startedServices.reverse())
      await exec.call("service_stop", { sandbox_id: sid, name: svc }).catch(() => undefined);
  }

  // Declared-but-unexercised levels are reported, never silently assumed to pass.
  for (const level of contract.test_levels ?? []) {
    if (!results.some((r) => r.type === level)) {
      results.push({
        id: `c_${randomBytes(4).toString("hex")}`,
        name: `${level} level declared in contract but no step executed it`,
        type: level,
        status: "not_run",
      } as ReportResult);
    }
  }

  const ac = contract.ac ? acFromSteps(contract, results, stepResults, executed) : undefined;
  const ticket = contract.ticket ? { ...contract.ticket, sources: contract.sources } : undefined;
  const timeline = await exec
    .call<{ events?: unknown }>("timeline_get", { sandbox_id: sid })
    .then((t) => t.events)
    .catch(() => undefined);
  const finalReport = buildReport({ results, evidence, timeline, notes: contract.name, ticket, ac });
  await exec.call("sandbox_destroy", { sandbox_id: sid }).catch(() => undefined);
  return { ...finalReport, contract: contract.name, sandbox_id: sid, artifacts_dir: sb.artifacts_dir };

  /** A start that worked asserts nothing; one that did not is never silent. */
  function checkStarted(step: Step, name: string, r: StartOutcome): void {
    if (r.status === "running" || r.status === "passed") return;
    const code = r.exit_code != null ? ` (exit ${r.exit_code})` : "";
    const message = `did not start: ${r.status}${code}\n${(r.stderr ?? "").split("\n").slice(-10).join("\n")}`.trim();
    results.push(mkResult(step, "custom", name, r.status === "blocked" ? "blocked" : false, [message]));
  }

  async function executeStep(step: Step, i: number): Promise<void> {
    const label = `step ${i + 1}`;
    switch (step.kind) {
      case "command": {
        const r = await exec.call<{ status?: string; exit_code: number | null; stderr: string; timed_out?: boolean }>(
          "command_run",
          {
            sandbox_id: sid,
            command: step.command,
            cwd: step.cwd,
            env: strEnv(step.env),
            timeout_seconds: step.timeout_seconds,
          },
        );
        ev("command", r);
        if (step.id) saved[step.id] = r;
        if (r.status === "blocked") {
          results.push(mkResult(step, "custom", step.command.slice(0, 80), "blocked", [r.stderr]));
          return;
        }
        // Without expect_exit a success asserts nothing, but a failure is never silent.
        if (step.expect_exit !== undefined || r.exit_code !== 0) {
          const want = step.expect_exit ?? 0;
          const got = r.timed_out ? "a timeout" : r.exit_code;
          const ok = !r.timed_out && r.exit_code === want;
          results.push(
            mkResult(step, "custom", step.command.slice(0, 80), ok, [
              `expected exit ${want}, got ${got}\n${r.stderr.split("\n").slice(-10).join("\n")}`,
            ]),
          );
        }
        return;
      }
      case "test": {
        const r = await exec.call("test_run", {
          sandbox_id: sid,
          type: step.type,
          command: step.command,
          cwd: step.cwd,
          env: strEnv(step.env),
          timeout_seconds: step.timeout_seconds,
          name: step.name,
          runs: step.runs,
          mode: step.mode,
          parser: step.parser,
          report_file: step.report_file,
        });
        if (step.id) saved[step.id] = r;
        results.push(r as ReportResult);
        return;
      }
      case "http": {
        const r = (await exec.call("http_request", {
          sandbox_id: sid,
          method: step.method,
          url: step.url,
          headers: step.headers,
          body: step.body as string | Record<string, unknown> | unknown[] | undefined,
          timeout_ms: step.timeout_ms,
        })) as {
          request_id?: string;
          status?: number;
          body?: unknown;
          headers?: Record<string, string>;
          duration_ms?: number;
          error?: string;
          blocked?: boolean;
        };
        ev("http", r);
        if (step.id) saved[step.id] = r;
        const expect = { ...(step.expect ?? {}), status: step.expect?.status ?? step.expect_status };
        const hasExpect =
          expect.status !== undefined ||
          expect.json_path ||
          expect.body_contains !== undefined ||
          expect.headers ||
          expect.max_duration_ms !== undefined;
        if (!hasExpect && !r.error) return;
        const problems: string[] = [];
        if (r.error) problems.push(`request failed: ${r.error}`);
        else {
          if (expect.status !== undefined) {
            const a = evaluate({ kind: "http_status", actual: r.status, expected: expect.status });
            if (!a.passed) problems.push(a.message);
          }
          for (const [p, want] of Object.entries(expect.json_path ?? {})) {
            const a = evaluate({ kind: "json_path", actual: r.body, path: p, expected: want });
            if (!a.passed) problems.push(`${p}: expected ${JSON.stringify(want)}, got ${JSON.stringify(a.actual)}`);
          }
          if (expect.body_contains !== undefined) {
            const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
            if (!text.includes(expect.body_contains)) problems.push(`body missing "${expect.body_contains}"`);
          }
          for (const [h, want] of Object.entries(expect.headers ?? {})) {
            const got = r.headers?.[h.toLowerCase()];
            if (got !== want) problems.push(`header ${h}: expected "${want}", got "${got}"`);
          }
          if (expect.max_duration_ms !== undefined && (r.duration_ms ?? 0) > expect.max_duration_ms) {
            problems.push(`took ${r.duration_ms}ms > ${expect.max_duration_ms}ms`);
          }
        }
        const rid = r.request_id;
        results.push(
          mkResult(
            step,
            "api",
            `${step.method} ${step.url}`,
            r.blocked ? "blocked" : problems.length === 0,
            problems.map((p) => (rid ? `${p} [request_id=${rid}]` : p)),
            { request_ids: rid ? [rid] : undefined, durationMs: r.duration_ms },
          ),
        );
        return;
      }
      case "assert": {
        const a = evaluate({
          kind: step.assert_kind,
          actual: step.actual,
          expected: step.expected,
          path: step.path,
          schema: step.schema,
        });
        ev("assert", a);
        results.push(mkResult(step, "custom", `${label} assert ${step.assert_kind}`, a.passed, [a.message]));
        return;
      }
      case "snapshot": {
        // Snapshots read and write the sandbox workspace, so they stay an executor call.
        const a = await exec.call<{ passed: boolean; message: string; diff?: string }>("assert", {
          sandbox_id: sid,
          kind: step.update ? "snapshot_update" : "snapshot_matches",
          name: step.snapshot,
          actual: step.actual,
        });
        ev("snapshot", a);
        const diff = a.diff;
        results.push(
          mkResult(step, "custom", `snapshot ${step.snapshot}`, a.passed, [diff ? `${a.message}\n${diff}` : a.message]),
        );
        return;
      }
      case "file_assert": {
        const a = await fileCheck(workspace, step.path, step.file_kind, step.expected, step.schema);
        ev("file_assert", a);
        results.push(mkResult(step, "custom", `file ${step.file_kind} ${step.path}`, a.passed, [a.message]));
        return;
      }
      case "service_start": {
        const name = step.service ?? step.name;
        if (!name) throw new Error(`${label}: service_start needs service or name`);
        const r = await exec.call<StartOutcome>("service_start", {
          sandbox_id: sid,
          name,
          kind: step.type,
          command: step.command,
          image: step.image,
          ports: step.ports,
          env: strEnv(step.env),
          composeFile: step.compose_file,
          composeService: step.compose_service,
          healthcheck: step.healthcheck,
          timeout_seconds: step.timeout_seconds,
        });
        startedServices.push(name);
        ev("service_start", r);
        if (step.id) saved[step.id] = r;
        if (step.type !== "process" || !step.healthcheck) checkStarted(step, `start service ${name}`, r);
        return;
      }
      case "service_stop": {
        const name = step.service ?? step.name;
        if (!name) throw new Error(`${label}: service_stop needs service or name`);
        await exec.call("service_stop", { sandbox_id: sid, name });
        return;
      }
      case "program_start": {
        const p = await exec.call<StartOutcome & { process_id: string }>("program_run", {
          sandbox_id: sid,
          command: step.command,
          port: step.port,
          healthcheck: step.healthcheck,
          cwd: step.cwd,
          env: strEnv(step.env),
          timeout_seconds: step.timeout_seconds,
        });
        startedProcs.push(p.process_id);
        ev("program_start", p);
        if (step.id) saved[step.id] = p;
        // A healthcheck that passed is better evidence than the pid: the program may daemonize.
        if (!step.healthcheck) checkStarted(step, `start ${step.command.slice(0, 80)}`, p);
        return;
      }
      case "program_stop": {
        const pid =
          step.process_id ??
          (step.ref
            ? (getPath(saved, `${step.ref}.process_id`) as string | undefined)
            : startedProcs[startedProcs.length - 1]);
        if (!pid) throw new Error(`${label}: program_stop could not resolve a process id`);
        await exec.call("program_stop", { sandbox_id: sid, process_id: pid });
        const idx = startedProcs.indexOf(pid);
        if (idx >= 0) startedProcs.splice(idx, 1);
        return;
      }
      case "browser": {
        const r = await exec.call<{
          status: string;
          steps: Array<{ status: string; message?: string }>;
          artifacts?: Array<{ name: string; path: string; contentType?: string; sizeBytes?: number }>;
          reason?: unknown;
        }>("browser_run", {
          sandbox_id: sid,
          base_url: step.base_url,
          steps: step.steps,
          trace: step.trace,
          headless: true,
          timeout_ms: 30_000,
        });
        ev("browser", { ...r, console_messages: undefined });
        if (step.id) saved[step.id] = r;
        const failed = r.steps.find((s) => s.status === "failed");
        results.push(
          mkResult(
            step,
            "e2e",
            `browser journey (${step.steps.length} steps)`,
            r.status === "passed"
              ? true
              : r.status === "failed"
                ? false
                : r.status === "blocked"
                  ? "blocked"
                  : "not_run",
            [failed?.message ?? (r.reason !== undefined ? String(r.reason) : r.status)],
            { artifacts: r.artifacts },
          ),
        );
        return;
      }
      case "log_search": {
        const r = await exec.call<{ matchCount: number }>("log_search", {
          sandbox_id: sid,
          service: step.service,
          pattern: step.pattern,
          kind: step.match_kind,
          request_id: step.request_id,
          limit: 200,
        });
        ev("log_search", r);
        if (step.id) saved[step.id] = r;
        if (step.expect_matches) {
          const { min, max } = step.expect_matches;
          const ok = (min === undefined || r.matchCount >= min) && (max === undefined || r.matchCount <= max);
          results.push(
            mkResult(step, "custom", `log_search ${step.service} ${step.pattern ?? step.request_id}`, ok, [
              `expected matches in [${min ?? 0}, ${max ?? "∞"}], got ${r.matchCount}`,
            ]),
          );
        }
        return;
      }
      case "wait":
        await delay(step.ms);
        return;
    }
  }
}

export async function runContractFile(file: string, exec: Executor, opts: ContractRunOptions = {}) {
  const { contract, dir } = await loadContract(file);
  return runContract(contract, dir, exec, opts);
}

/**
 * `file_assert` contract step. The workspace is a host directory (also for the docker
 * runtime, which mounts it), so the file is read here, confined to the workspace.
 */
export async function fileCheck(
  workspace: string,
  rel: string,
  kind: "exists" | "not_exists" | "equals" | "contains" | "matches" | "json_schema",
  expected?: string,
  schema?: unknown,
): Promise<{ passed: boolean; message: string }> {
  const root = await fs.realpath(workspace);
  const abs = path.resolve(root, rel);
  const real = await fs.realpath(abs).catch(() => abs);
  const inside = (p: string) => p === root || p.startsWith(root + path.sep);
  if (!inside(abs) || !inside(real)) return { passed: false, message: `path denied: ${rel} is outside the workspace` };
  const exists = await fs
    .access(abs)
    .then(() => true)
    .catch(() => false);
  if (kind === "exists") return { passed: exists, message: exists ? "exists" : "missing" };
  if (kind === "not_exists") return { passed: !exists, message: !exists ? "absent" : "exists but expected absent" };
  if (!exists) return { passed: false, message: `file not found: ${rel}` };
  const content = await fs.readFile(abs, "utf8");
  if (kind !== "json_schema") return evaluate({ kind, actual: content, expected });
  try {
    return evaluate({ kind: "json_schema", actual: JSON.parse(content), schema });
  } catch (err) {
    return { passed: false, message: `invalid JSON: ${err instanceof Error ? err.message : err}` };
  }
}

/**
 * Turn step-level `covers` into report `ac[].covered_by`. A covering step that
 * produced no result gets one, so the AC shows not_run / unknown instead of
 * looking uncovered: skipped (stop_on_failure) is not_run; a step without an
 * assertion (command with no expect_exit) is unknown.
 */
export function acFromSteps(
  contract: Contract,
  results: ReportResult[],
  stepResults: Map<number, string[]>,
  executed: Set<number>,
) {
  const covered = new Map<string, string[]>();
  contract.steps.forEach((step, i) => {
    if (!step.covers?.length) return;
    let ids = stepResults.get(i) ?? [];
    if (ids.length === 0) {
      const ran = executed.has(i);
      const r = mkResult(step, "custom", `step ${i + 1} (${step.kind})`, ran ? "blocked" : "not_run", [
        ran ? "step covers an AC but made no assertion" : "step did not run",
      ]);
      if (ran) r.status = "unknown";
      results.push(r);
      ids = [r.id];
    }
    for (const cv of step.covers) {
      const acId = typeof cv === "string" ? cv : cv.ac;
      const refs = typeof cv === "string" ? ids : ids.map((id) => `${id}::${cv.case}`);
      covered.set(acId, [...(covered.get(acId) ?? []), ...refs]);
    }
  });
  return (contract.ac ?? []).map((a) => ({ ...a, covered_by: covered.get(a.id) ?? [] }));
}

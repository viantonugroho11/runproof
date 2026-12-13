#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runContractFile } from "./contract/runner.js";
import { mcpExecutor } from "./contract/executor.js";
import { VERSION } from "./version.js";
import { loadConfig } from "@ai-self-test/mcp-server/config";
import { CLIENTS, installConfig, serverEntry, type Client } from "./install-config.js";
import { formatSummary, toJUnit, type CliReport } from "./format.js";
import { parseFlags, parseVars, type Flags } from "./flags.js";
import { SKILL_TARGETS, installSkill, type SkillTarget } from "./install-skill.js";
import { EVIDENCE_USAGE, runEvidence } from "./evidence.js";

const USAGE = `ai-self-test v${VERSION} — self-test toolkit CLI

Usage:
  ai-self-test run <contract.yaml> [--out report.json] [--junit junit.xml] [--workspace <dir>] [--var k=v]... [--quiet]
      Execute a self-test contract (v1 or v2). JSON report on stdout, human summary on stderr.
      Exit 0 = passed | partially_verified (unless --strict), 1 = failed, 2 = usage/contract error.
  ai-self-test doctor                        Check host prerequisites (node, docker, image, playwright, go)
  ai-self-test mcp                           Start the MCP server on stdio (same as ai-self-test-mcp)
  ai-self-test mcp-config [--docker]         Print a client config snippet
  ai-self-test install-config <client> [--docker] [--dry-run] [--file <path>] [--name <server-name>]
      Write the server into a client's config (backup first). Clients: ${CLIENTS.join(", ")}
  ai-self-test install-skill <agent> [--copy] [--source <dir>]
      Make the self-test skill discoverable (symlink by default). Agents: ${SKILL_TARGETS.join(", ")}
  ai-self-test evidence <command> [...]      Turn collected evidence into results (the Skill's scripts)
      Commands: extract-ac, detect-ticket, scope, parse-results, assert, report, report-diff, baseline-key
      Run "ai-self-test evidence help" for inputs and outputs.
  ai-self-test version                       Print version

Env vars: see docs/mcp-tools.md#config-env-vars
`;

function usage(code = 2): never {
  process.stderr.write(USAGE);
  process.exit(code);
}

function serverJsPath(): string {
  const require = createRequire(import.meta.url);
  try {
    return require.resolve("@ai-self-test/mcp-server/server");
  } catch {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../mcp-server/dist/server.js");
  }
}

async function run(flags: Flags): Promise<number> {
  const file = flags._[1];
  if (!file) usage();
  let rep: CliReport;
  // The contract runs through the MCP server (a child process): it executes, the CLI judges.
  const exec = await mcpExecutor(serverJsPath()).catch((err: unknown) => {
    process.stderr.write(`ai-self-test: cannot start the MCP server: ${err instanceof Error ? err.message : err}\n`);
    return undefined;
  });
  if (!exec) return 2;
  try {
    rep = (await runContractFile(file, exec, {
      workspace: typeof flags.workspace === "string" ? path.resolve(flags.workspace) : undefined,
      vars: parseVars(flags.var as string[] | undefined),
      onStep: flags.quiet
        ? undefined
        : (i, step, outcome) =>
            process.stderr.write(`  [${String(i + 1).padStart(2)}] ${step.kind.padEnd(13)} ${outcome}\n`),
    })) as unknown as CliReport;
  } catch (err) {
    process.stderr.write(`ai-self-test: ${err instanceof Error ? err.message : err}\n`);
    return 2;
  } finally {
    await exec.close().catch(() => undefined);
  }
  const json = JSON.stringify(rep, null, 2) + "\n";
  process.stdout.write(json);
  if (typeof flags.out === "string") await fs.writeFile(flags.out, json);
  if (typeof flags.junit === "string") await fs.writeFile(flags.junit, toJUnit(rep));
  if (!flags.quiet) process.stderr.write(formatSummary(rep));
  if (rep.status === "failed") return 1;
  if (rep.status === "partially_verified" && flags.strict) return 1;
  return 0;
}

function probe(cmd: string, args: string[]): string | undefined {
  try {
    return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 })
      .toString()
      .trim();
  } catch {
    return undefined;
  }
}

async function doctor(): Promise<number> {
  // The server's own config loader (public subpath export), so doctor reports what the server will use.
  const cfg = loadConfig();
  const checks: Array<{ name: string; ok: boolean; detail: string; required: boolean }> = [];
  const major = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "node",
    ok: major >= 20,
    detail: process.version + (major >= 20 ? "" : " (need >= 20)"),
    required: true,
  });
  const dockerVer = probe("docker", ["version", "--format", "{{.Server.Version}}"]);
  checks.push({
    name: "docker daemon",
    ok: !!dockerVer,
    detail: dockerVer ?? "unavailable (docker runtime + service_start kind=docker disabled)",
    required: cfg.defaultRuntime === "docker",
  });
  if (dockerVer) {
    const img = probe("docker", ["image", "inspect", "--format", "{{.Id}}", cfg.docker.image]);
    checks.push({
      name: "sandbox image",
      ok: !!img,
      detail: img
        ? cfg.docker.image
        : `${cfg.docker.image} missing — docker build -t ${cfg.docker.image} docker/sandbox`,
      required: cfg.defaultRuntime === "docker",
    });
  }
  let pw: string | undefined;
  try {
    // Resolve playwright the way the MCP server does (it is the server's dependency, not the CLI's).
    const fromServer = createRequire(serverJsPath());
    const { chromium } = fromServer("playwright") as {
      chromium: {
        launch(o: { headless: boolean; timeout: number }): Promise<{ close(): Promise<void>; version(): string }>;
      };
    };
    const browser = await chromium.launch({ headless: true, timeout: 15_000 });
    pw = `chromium ${browser.version()}`;
    await browser.close();
  } catch {
    pw = undefined;
  }
  checks.push({
    name: "playwright chromium",
    ok: !!pw,
    detail: pw ?? "not installed — npx playwright install chromium (browser_run returns not_run)",
    required: false,
  });
  const go = probe("go", ["version"]);
  checks.push({ name: "go", ok: !!go, detail: go ?? "not found (Go projects cannot be tested)", required: false });
  const inContainer = await fs
    .access("/.dockerenv")
    .then(() => true)
    .catch(() => false);
  if (inContainer) {
    const sock = await fs
      .access("/var/run/docker.sock")
      .then(() => true)
      .catch(() => false);
    checks.push({
      name: "running in container",
      ok: cfg.defaultRuntime !== "docker" || sock,
      detail: sock
        ? `docker.sock mounted; host path map: ${cfg.docker.hostPathMap.map((m) => `${m.from}=${m.to}`).join(";") || "(none — mount the workspace at the same path as on the host)"}`
        : "no /var/run/docker.sock — only the process runtime is available",
      required: cfg.defaultRuntime === "docker",
    });
  }
  const summary = {
    version: VERSION,
    runtime: cfg.defaultRuntime,
    network: cfg.network.mode,
    egress_proxy: cfg.proxy.enabled,
    timeout: cfg.defaultTimeoutSeconds,
    checks,
  };
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  for (const c of checks)
    process.stderr.write(`${c.ok ? "✔" : c.required ? "✘" : "!"} ${c.name.padEnd(20)} ${c.detail}\n`);
  return checks.some((c) => c.required && !c.ok) ? 1 : 0;
}

async function readInput(file: string | undefined): Promise<string> {
  if (file) return fs.readFile(file, "utf8");
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function evidence(flags: Flags): Promise<number> {
  const sub = flags._[1];
  if (!sub || sub === "help" || flags.help) {
    process.stdout.write(EVIDENCE_USAGE);
    return sub || flags.help ? 0 : 2;
  }
  let input: string;
  if (sub === "baseline-key") input = "";
  else if (sub === "report-diff" && typeof flags.base === "string" && typeof flags.head === "string") {
    // Saved report files: { base, head } is built here so the dispatcher stays pure.
    const [base, head] = await Promise.all([fs.readFile(flags.base, "utf8"), fs.readFile(flags.head, "utf8")]);
    input = `{"base":${base},"head":${head}}`;
  } else input = await readInput(typeof flags.in === "string" ? flags.in : undefined);
  const { code, out } = runEvidence(sub, flags, input);
  (code === 2 ? process.stderr : process.stdout).write(JSON.stringify(out, null, 2) + "\n");
  return code;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const cmd = flags._[0];
  switch (cmd) {
    case "run":
      process.exit(await run(flags));
      break;
    case "doctor":
      process.exit(await doctor());
      break;
    case "mcp":
    case "dev":
      await import("@ai-self-test/mcp-server/server");
      break;
    case "mcp-config": {
      const entry = serverEntry({
        serverJs: serverJsPath(),
        docker: !!flags.docker,
        image: typeof flags.image === "string" ? flags.image : undefined,
      });
      process.stdout.write(JSON.stringify({ mcpServers: { "ai-self-test": entry } }, null, 2) + "\n");
      process.exit(0);
      break;
    }
    case "install-config": {
      const client = flags._[1] as Client | undefined;
      if (!client || !CLIENTS.includes(client)) usage();
      const entry = serverEntry({
        serverJs: serverJsPath(),
        docker: !!flags.docker,
        image: typeof flags.image === "string" ? flags.image : undefined,
      });
      const r = await installConfig(client, entry, {
        name: typeof flags.name === "string" ? flags.name : undefined,
        file: typeof flags.file === "string" ? flags.file : undefined,
        dryRun: !!flags["dry-run"],
      });
      if (flags["dry-run"]) process.stdout.write(r.content);
      process.stderr.write(
        flags["dry-run"]
          ? `(dry run) would write ${r.file}\n`
          : r.changed
            ? `wrote ${r.file}${r.backup ? ` (backup: ${r.backup})` : ""}\nRestart ${client} to pick up the server.\n`
            : `${r.file} already up to date\n`,
      );
      process.exit(0);
      break;
    }
    case "install-skill": {
      const target = flags._[1] as SkillTarget | undefined;
      if (!target || !SKILL_TARGETS.includes(target)) usage();
      const source =
        typeof flags.source === "string"
          ? flags.source
          : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../skills/self-test");
      const r = await installSkill(target, source, { copy: !!flags.copy });
      process.stderr.write(
        r.changed
          ? `installed ${r.mode} ${r.path}\nRestart ${target} (or start a new chat) to load the skill.\n`
          : `${r.path} already installed\n`,
      );
      process.exit(0);
      break;
    }
    case "evidence":
      process.exit(await evidence(flags));
      break;
    case "version":
    case "--version":
      process.stdout.write(`${VERSION}\n`);
      process.exit(0);
      break;
    case "help":
    case "--help":
    case "-h":
      usage(0);
      break;
    default:
      usage();
  }
}

main().catch((err) => {
  process.stderr.write(`ai-self-test: ${err instanceof Error ? err.message : err}\n`);
  process.exit(1);
});

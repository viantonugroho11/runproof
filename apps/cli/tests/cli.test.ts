import { describe, it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { parseFlags, parseVars } from "../src/flags.js";
import { formatSummary, toJUnit, type CliReport } from "../src/format.js";
import { configTarget, installConfig, mergeConfig, serverEntry } from "../src/install-config.js";
import { installSkill, skillsDir } from "../src/install-skill.js";

const run = promisify(execFile);
const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(cliRoot, "../..");
const cliJs = path.join(cliRoot, "dist/index.js");

const sample: CliReport = {
  status: "failed",
  contract: "orders",
  summary: { total: 3, passed: 1, failed: 1, not_run: 1, blocked: 0, unknown: 0, flaky: 0 },
  checks: [
    { id: "a", name: "create <order>", type: "api", status: "passed", durationMs: 12 },
    { id: "b", name: "reject", type: "api", status: "failed" },
    { id: "c", name: "e2e declared", type: "e2e", status: "not_run" },
  ],
  failures: [{ id: "b", name: "reject", failures: [{ message: 'expected 400 got 201 & "oops"' }] }],
};

describe("flags", () => {
  it("parses positionals, value flags and booleans", () => {
    expect(parseFlags(["run", "c.yaml", "--out", "r.json", "--quiet", "--junit=j.xml"])).toEqual({
      _: ["run", "c.yaml"],
      out: "r.json",
      quiet: true,
      junit: "j.xml",
    });
  });
});

describe("--var", () => {
  it("collects repeatable vars and parses JSON-ish values", () => {
    const f = parseFlags(["run", "c.yaml", "--var", "port=4300", "--var=base=http://x:1/a=b", "--var", "on=true"]);
    expect(f.var).toEqual(["port=4300", "base=http://x:1/a=b", "on=true"]);
    expect(parseVars(f.var as string[])).toEqual({ port: 4300, base: "http://x:1/a=b", on: true });
    expect(() => parseVars(["nokey"])).toThrow(/key=value/);
  });
});

describe("formatting", () => {
  it("renders a human summary with failure details", () => {
    const s = formatSummary(sample);
    expect(s).toContain("orders → FAILED");
    expect(s).toContain("✘ [api] reject");
    expect(s).toContain("expected 400 got 201");
  });
  it("renders escaped JUnit with failures and skips", () => {
    const x = toJUnit(sample);
    expect(x).toContain('tests="3" failures="1" errors="0" skipped="1"');
    expect(x).toContain('name="create &lt;order&gt;" time="0.012"/>');
    expect(x).toContain('<failure message="failed">expected 400 got 201 &amp; &quot;oops&quot;</failure>');
    expect(x).toContain('<skipped message="not_run"/>');
  });
});

describe("install-config", () => {
  it("knows each client's config location and shape", () => {
    expect(configTarget("cursor", "/p", "/h").file).toBe("/h/.cursor/mcp.json");
    expect(configTarget("claude", "/p", "/h", "darwin").file).toBe(
      "/h/Library/Application Support/Claude/claude_desktop_config.json",
    );
    expect(configTarget("claude", "/p", "/h", "linux").file).toBe("/h/.config/Claude/claude_desktop_config.json");
    expect(configTarget("claude-code", "/p", "/h").file).toBe("/p/.mcp.json");
    expect(configTarget("vscode", "/p", "/h")).toMatchObject({
      file: "/p/.vscode/mcp.json",
      key: "servers",
      extra: { type: "stdio" },
    });
  });

  it("merges without clobbering other servers", () => {
    const merged = mergeConfig(
      { mcpServers: { other: { command: "x" } }, theme: "dark" },
      configTarget("cursor"),
      "runproof",
      {
        command: "node",
        args: ["/s.js"],
      },
    );
    expect(merged).toEqual({
      theme: "dark",
      mcpServers: { other: { command: "x" }, runproof: { command: "node", args: ["/s.js"] } },
    });
  });

  it("local entry uses an absolute node path (GUI clients lack the shell PATH)", () => {
    const e = serverEntry({ serverJs: "/srv.js" });
    expect(path.isAbsolute(e.command)).toBe(true);
    expect(e.args).toEqual(["/srv.js"]);
  });

  it("docker entry mounts the workspace at the same path and shares the docker socket", () => {
    const e = serverEntry({ serverJs: "/unused", docker: true, workspace: "/Users/me/proj" });
    expect(e.command).toBe("docker");
    expect(e.args).toContain("/Users/me/proj:/Users/me/proj");
    expect(e.args).toContain("/var/run/docker.sock:/var/run/docker.sock");
    expect(e.args).toContain("RUNPROOF_CACHE_DIR=/Users/me/proj/.sandbox/cache");
    expect(e.args[e.args.length - 1]).toBe("runproof-mcp:latest");
  });

  it("writes the file, backs up the previous one, and is idempotent", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-cfg-"));
    const file = path.join(dir, "mcp.json");
    await fs.writeFile(file, JSON.stringify({ mcpServers: { keep: { command: "k" } } }));
    const entry = { command: "node", args: ["/srv.js"] };
    const first = await installConfig("cursor", entry, { file });
    expect(first.changed).toBe(true);
    expect(first.backup).toBeDefined();
    expect(JSON.parse(await fs.readFile(first.backup!, "utf8"))).toEqual({ mcpServers: { keep: { command: "k" } } });
    const written = JSON.parse(await fs.readFile(file, "utf8"));
    expect(Object.keys(written.mcpServers)).toEqual(["keep", "runproof"]);
    const second = await installConfig("cursor", entry, { file });
    expect(second.changed).toBe(false);
  });

  it("preserves restrictive permissions on the config and its backup", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-cfg-"));
    const file = path.join(dir, "mcp.json");
    await fs.writeFile(file, JSON.stringify({ mcpServers: { s: { env: { TOKEN: "x" } } } }), { mode: 0o600 });
    await fs.chmod(file, 0o600);
    const r = await installConfig("cursor", { command: "node", args: ["/srv.js"] }, { file });
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
    expect((await fs.stat(r.backup!)).mode & 0o777).toBe(0o600);
  });

  it("refuses to overwrite a non-JSON config", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-cfg-"));
    const file = path.join(dir, "mcp.json");
    await fs.writeFile(file, "{ not json");
    await expect(installConfig("cursor", { command: "node", args: [] }, { file })).rejects.toThrow(/not valid JSON/);
  });
});

describe("install-skill", () => {
  const skillSrc = path.join(repoRoot, "skills/self-test");

  it("symlinks the skill into the agent's skills dir and is idempotent", async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-home-"));
    const r = await installSkill("cursor", skillSrc, { home });
    expect(r).toMatchObject({ path: path.join(home, ".cursor/skills/self-test"), mode: "symlink", changed: true });
    expect(await fs.readFile(path.join(r.path, "SKILL.md"), "utf8")).toContain("name: self-test");
    expect((await installSkill("cursor", skillSrc, { home })).changed).toBe(false);
    expect(skillsDir("claude", home)).toBe(path.join(home, ".claude/skills"));
  });

  it("copy mode can be re-run, but never clobbers a foreign skill", async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-home-"));
    const r = await installSkill("agents", skillSrc, { home, copy: true });
    expect((await fs.lstat(r.path)).isSymbolicLink()).toBe(false);
    expect((await installSkill("agents", skillSrc, { home, copy: true })).changed).toBe(true);
    const foreign = path.join(home, ".codex/skills/self-test");
    await fs.mkdir(foreign, { recursive: true });
    await fs.writeFile(path.join(foreign, "SKILL.md"), "mine");
    await expect(installSkill("codex", skillSrc, { home })).rejects.toThrow(/not installed by runproof/);
    expect(await fs.readFile(path.join(foreign, "SKILL.md"), "utf8")).toBe("mine");
  });
});

describe("cli binary", () => {
  it("run: exit 0 + passed on the v2 example, exit 1 on the negative contract, 2 on invalid contracts", async () => {
    const ok = await run("node", [
      cliJs,
      "run",
      path.join(repoRoot, "examples/contracts/orders-api-v2.yaml"),
      "--var",
      `port=${5500 + Math.floor(Math.random() * 400)}`,
      "--quiet",
    ]);
    expect(JSON.parse(ok.stdout).status).toBe("passed");

    const neg = await run("node", [
      cliJs,
      "run",
      path.join(repoRoot, "examples/contracts/negative/orders-wrong-expectation.yaml"),
      "--quiet",
    ]).catch((e: { code: number; stdout: string }) => e);
    expect((neg as { code: number }).code).toBe(1);
    expect(JSON.parse((neg as { stdout: string }).stdout).status).toBe("failed");

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "runproof-bad-"));
    await fs.writeFile(path.join(dir, "bad.yaml"), "name: x\nsteps:\n  - kind: nope\n");
    const bad = await run("node", [cliJs, "run", path.join(dir, "bad.yaml")]).catch(
      (e: { code: number; stderr: string }) => e,
    );
    expect((bad as { code: number }).code).toBe(2);
    expect((bad as { stderr: string }).stderr).toMatch(/invalid contract/);
  }, 90_000);

  it("version and mcp-config", async () => {
    expect((await run("node", [cliJs, "version"])).stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    const cfg = JSON.parse((await run("node", [cliJs, "mcp-config"])).stdout);
    expect(cfg.mcpServers["runproof"].args[0]).toMatch(/mcp-server[/\\]dist[/\\]server\.js$/);
  });
});

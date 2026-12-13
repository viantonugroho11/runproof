import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { shq } from "../../src/security/shell-quote.js";
import { isWithin, isPathAllowed, resolveInWorkspace } from "../../src/security/filesystem-policy.js";
import { evaluateHost, hostMatches, expandHosts } from "../../src/security/network-policy.js";
import { sanitizeEnv, isSecretEnvName } from "../../src/security/env-policy.js";

describe("shell quoting", () => {
  it("round-trips hostile values through /bin/sh unchanged", () => {
    for (const v of ["plain", "with space", "it's", "$(touch /tmp/pwned)", "`id`", "a;b|c&&d", "", "x\ny", '"q"']) {
      const out = execFileSync("/bin/sh", ["-c", `printf %s ${shq(v)}`]).toString();
      expect(out).toBe(v);
    }
  });
  it("leaves safe tokens unquoted", () => {
    expect(shq("docker-compose.yml")).toBe("docker-compose.yml");
    expect(shq("postgres:16")).toBe("postgres:16");
  });
});

describe("filesystem policy", () => {
  it("isWithin is segment-aware, not a string prefix", () => {
    expect(isWithin("/ws/app/file", "/ws/app")).toBe(true);
    expect(isWithin("/ws/app", "/ws/app")).toBe(true);
    expect(isWithin("/ws/app-evil/file", "/ws/app")).toBe(false);
    expect(isWithin("/ws/app/../other", "/ws/app")).toBe(false);
  });
  it("resolveInWorkspace refuses traversal and absolute escapes", () => {
    expect(resolveInWorkspace("/ws/app", "src/a.ts")).toBe("/ws/app/src/a.ts");
    expect(() => resolveInWorkspace("/ws/app", "../secret")).toThrow(/escapes/);
    expect(() => resolveInWorkspace("/ws/app", "/etc/passwd")).toThrow(/escapes/);
    expect(() => resolveInWorkspace("/ws/app", "/Users/me/.ssh/id_rsa")).toThrow(/escapes/);
  });
  it("denies system prefixes outside the workspace", () => {
    expect(isPathAllowed("/etc/shadow", "/ws").allowed).toBe(false);
    expect(isPathAllowed("/etcetera/file", "/ws").allowed).toBe(true);
  });
});

describe("network policy", () => {
  const restricted = (allowHosts: string[] = []) => ({ mode: "restricted" as const, allowHosts });
  it("allows loopback by default in restricted mode", () => {
    expect(evaluateHost("localhost", restricted()).allowed).toBe(true);
    expect(evaluateHost("127.0.0.1", restricted()).allowed).toBe(true);
    expect(evaluateHost("example.com", restricted()).allowed).toBe(false);
  });
  it("supports wildcard entries (subdomains only)", () => {
    expect(hostMatches("api.example.com", "*.example.com")).toBe(true);
    expect(hostMatches("example.com", "*.example.com")).toBe(false);
    expect(hostMatches("evilexample.com", "*.example.com")).toBe(false);
    expect(hostMatches("API.Example.com.", "api.example.com")).toBe(true);
  });
  it("expands presets", () => {
    expect(expandHosts(["@package-registries"])).toContain("registry.npmjs.org");
    expect(evaluateHost("registry.npmjs.org", restricted(["@package-registries"])).allowed).toBe(true);
  });
  it("none blocks everything, open allows everything", () => {
    expect(evaluateHost("localhost", { mode: "none", allowHosts: [] }).allowed).toBe(false);
    expect(evaluateHost("anything.test", { mode: "open", allowHosts: [] }).allowed).toBe(true);
  });
});

describe("env policy", () => {
  it("drops credential-looking variables and keeps toolchain ones", () => {
    const { env, dropped } = sanitizeEnv(
      { PATH: "/bin", HOME: "/h", GITHUB_TOKEN: "x", AWS_SECRET_ACCESS_KEY: "y", DB_PASSWORD: "z", GOPATH: "/g" },
      { scrub: true, passthrough: [] },
    );
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", GOPATH: "/g" });
    expect(dropped.sort()).toEqual(["AWS_SECRET_ACCESS_KEY", "DB_PASSWORD", "GITHUB_TOKEN"]);
  });
  it("honours passthrough and scrub=false", () => {
    expect(sanitizeEnv({ NPM_TOKEN: "t" }, { scrub: true, passthrough: ["NPM_TOKEN"] }).env).toEqual({
      NPM_TOKEN: "t",
    });
    expect(sanitizeEnv({ NPM_TOKEN: "t" }, { scrub: false, passthrough: [] }).env).toEqual({ NPM_TOKEN: "t" });
  });
  it("keeps runproof config vars except API keys", () => {
    expect(isSecretEnvName("RUNPROOF_TIMEOUT")).toBe(false);
    expect(isSecretEnvName("RUNPROOF_LLM_API_KEY")).toBe(true);
  });
});

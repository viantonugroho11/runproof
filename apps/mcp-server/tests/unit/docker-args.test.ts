import { describe, it, expect } from "vitest";
import { buildRunArgs, containerCwd, CACHE_MOUNTS } from "../../src/runtime/docker-runtime.js";
import { mergeLimits } from "../../src/runtime/resource-limits.js";
import type { Sandbox } from "../../src/runtime/sandbox.js";

function fakeSandbox(over: Partial<Sandbox["spec"]> = {}): Sandbox {
  return {
    id: "sb_test",
    spec: {
      workspace: "/workspace/proj",
      runtime: "docker",
      network: { mode: "restricted", allowHosts: [] },
      limits: mergeLimits({ memoryMb: 1024, cpuCores: 1, maxProcesses: 32 }),
      artifactsDir: "/workspace/proj/.sandbox/artifacts/sb_test",
      docker: { image: "runproof-sandbox:latest", hostPathMap: [], matchHostUser: false },
      ...over,
    },
    createdAt: 0,
    createdAtMono: 0,
    processes: new Map(),
    services: new Map(),
    destroyed: false,
    timeline: [],
    runHistory: new Map(),
  };
}

const flagValue = (args: string[], flag: string) => args.filter((_, i) => args[i - 1] === flag);

describe("docker run args", () => {
  it("applies the hardening flags and resource limits", () => {
    const a = buildRunArgs(fakeSandbox());
    expect(a).toContain("--read-only");
    expect(flagValue(a, "--cap-drop")).toEqual(["ALL"]);
    expect(flagValue(a, "--security-opt")).toContain("no-new-privileges");
    expect(flagValue(a, "--memory")).toEqual(["1024m"]);
    expect(flagValue(a, "--cpus")).toEqual(["1"]);
    expect(flagValue(a, "--pids-limit")).toEqual(["32"]);
    expect(a.slice(-3)).toEqual(["runproof-sandbox:latest", "sleep", "infinity"]);
  });

  it("rewrites the bind-mount source through the host path map (MCP server in a container)", () => {
    const sb = fakeSandbox({
      docker: { image: "img", hostPathMap: [{ from: "/workspace", to: "/Users/me/code" }], matchHostUser: false },
    });
    expect(flagValue(buildRunArgs(sb), "-v")).toContain("/Users/me/code/proj:/workspace");
  });

  it("network none disables networking; restricted injects proxy env", () => {
    const none = buildRunArgs(fakeSandbox({ network: { mode: "none", allowHosts: [] } }));
    expect(flagValue(none, "--network")).toEqual(["none"]);
    const restricted = buildRunArgs(fakeSandbox(), { proxyUrl: "http://host.docker.internal:5555" });
    expect(flagValue(restricted, "-e")).toContain("HTTPS_PROXY=http://host.docker.internal:5555");
    expect(flagValue(restricted, "--add-host")).toEqual(["host.docker.internal:host-gateway"]);
  });

  it("publishes requested ports on loopback, mounts caches, seccomp and user", () => {
    const a = buildRunArgs(
      fakeSandbox({
        ports: [4210],
        cacheDir: "/home/me/.cache/runproof",
        docker: { image: "img", hostPathMap: [], matchHostUser: true, seccompProfile: "/p/seccomp.json" },
      }),
      { user: "1000:1000" },
    );
    expect(flagValue(a, "-p")).toEqual(["127.0.0.1:4210:4210"]);
    expect(flagValue(a, "--user")).toEqual(["1000:1000"]);
    expect(flagValue(a, "--security-opt")).toContain("seccomp=/p/seccomp.json");
    const mounts = flagValue(a, "-v");
    for (const m of CACHE_MOUNTS) expect(mounts).toContain(`/home/me/.cache/runproof/${m.dir}:${m.target}`);
  });

  it("maps cwd into the container and refuses escapes", () => {
    const sb = fakeSandbox();
    expect(containerCwd(sb)).toBe("/workspace");
    expect(containerCwd(sb, "pkg/api")).toBe("/workspace/pkg/api");
    expect(() => containerCwd(sb, "../../etc")).toThrow(/escapes/);
  });
});

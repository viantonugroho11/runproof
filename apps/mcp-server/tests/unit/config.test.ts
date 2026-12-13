import { describe, it, expect } from "vitest";
import { loadConfig, parsePathMap, toHostPath } from "../../src/config/config.js";

describe("config", () => {
  it("defaults are safe", () => {
    const c = loadConfig({});
    expect(c.defaultRuntime).toBe("process");
    expect(c.network.mode).toBe("restricted");
    expect(c.proxy.enabled).toBe(true);
    expect(c.allowProduction).toBe(false);
    expect(c.retryBudget).toEqual({ max: 3, windowSeconds: 60 });
    expect(c.metrics.port).toBeUndefined();
  });
  it("parses env overrides", () => {
    const c = loadConfig({
      RUNPROOF_RUNTIME: "docker",
      RUNPROOF_TIMEOUT: "42",
      RUNPROOF_ALLOW_HOSTS: "a.test, b.test ,",
      RUNPROOF_EGRESS_PROXY: "0",
      RUNPROOF_RETRY_BUDGET: "5",
      RUNPROOF_METRICS_PORT: "9464",
      RUNPROOF_HOST_PATH_MAP: "/workspace=/Users/me/proj;/cache=/Users/me/.cache",
      RUNPROOF_DOCKER_IMAGE: "my/sandbox:1",
    });
    expect(c.defaultRuntime).toBe("docker");
    expect(c.defaultTimeoutSeconds).toBe(42);
    expect(c.network.allowHosts).toEqual(["a.test", "b.test"]);
    expect(c.proxy.enabled).toBe(false);
    expect(c.retryBudget.max).toBe(5);
    expect(c.metrics.port).toBe(9464);
    expect(c.docker.image).toBe("my/sandbox:1");
    expect(c.docker.hostPathMap).toHaveLength(2);
  });
  it("rejects malformed path maps", () => {
    expect(() => parsePathMap("nope")).toThrow(/invalid/);
  });
  it("toHostPath rewrites the longest matching prefix only", () => {
    const map = [
      { from: "/workspace", to: "/Users/me/proj" },
      { from: "/workspace/sub", to: "/mnt/sub" },
    ];
    expect(toHostPath("/workspace/src", map)).toBe("/Users/me/proj/src");
    expect(toHostPath("/workspace/sub/x", map)).toBe("/mnt/sub/x");
    expect(toHostPath("/workspace", map)).toBe("/Users/me/proj");
    expect(toHostPath("/workspaces/other", map)).toBe("/workspaces/other");
  });
});

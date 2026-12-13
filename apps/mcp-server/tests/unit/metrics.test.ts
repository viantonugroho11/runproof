import { describe, it, expect } from "vitest";
import { MetricsRegistry, startMetricsServer, metrics } from "../../src/observability/metrics.js";

describe("prometheus exposition", () => {
  it("renders counters, histograms and gauges in text format", () => {
    const m = new MetricsRegistry();
    m.toolCalls.inc({ tool: "test_run", status: "ok" });
    m.toolCalls.inc({ tool: "test_run", status: "ok" });
    m.toolDuration.observe({ tool: "test_run" }, 0.2);
    m.policyDenials.inc({ kind: "egress" });
    m.gauge("runproof_sandboxes_live", "Live sandboxes.", () => 3);
    const out = m.render();
    expect(out).toContain('runproof_tool_calls_total{status="ok",tool="test_run"} 2');
    expect(out).toContain('runproof_tool_duration_seconds_bucket{tool="test_run",le="0.5"} 1');
    expect(out).toContain('runproof_tool_duration_seconds_bucket{tool="test_run",le="0.1"} 0');
    expect(out).toContain('runproof_tool_duration_seconds_count{tool="test_run"} 1');
    expect(out).toContain('runproof_policy_denials_total{kind="egress"} 1');
    expect(out).toContain("# TYPE runproof_sandboxes_live gauge\nrunproof_sandboxes_live 3");
  });

  it("serves /metrics over HTTP", async () => {
    metrics.toolCalls.inc({ tool: "unit_probe", status: "ok" });
    const server = await startMetricsServer(0);
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('tool="unit_probe"');
      expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});

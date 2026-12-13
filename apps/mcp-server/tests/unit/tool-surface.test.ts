import { describe, it, expect } from "vitest";
import { loadConfig } from "../../src/config/config.js";
import { buildTools, callTool } from "../../src/tool-registry.js";

// The server only executes. Logic that interprets evidence lives in @ai-self-test/evidence
// and the Skill's scripts/evidence (docs/rfc-thin-mcp.md).
const REMOVED = [
  "file_assert",
  "report",
  "report_diff",
  "baseline_save",
  "ac_extract",
  "ticket_detect",
  "scope_from_changes",
  "project_detect",
  "semantic_evaluate",
  "contract_run",
];

describe("tool surface", () => {
  const tools = buildTools(loadConfig({}));

  it("exposes only executor tools", () => {
    expect(tools).toHaveLength(21);
    for (const n of REMOVED) expect(tools.map((t) => t.name)).not.toContain(n);
  });

  it("removed tools are unknown", async () => {
    expect(await callTool(tools, "report", { results: [] })).toEqual({ ok: false, error: "unknown tool: report" });
  });

  it("assert accepts snapshot kinds only", async () => {
    const out = await callTool(tools, "assert", { kind: "equals", actual: 1, expected: 1 });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/sandbox_id|snapshot/);
  });
});

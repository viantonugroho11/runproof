import { describe, it, expect } from "vitest";
import { loadConfig } from "../../src/config/config.js";
import { DEPRECATED_TOOLS, buildTools, callTool } from "../../src/tool-registry.js";

const LOGIC_TOOLS = [
  "assert",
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

describe("deprecated logic-only tools", () => {
  it("lists exactly the eleven tools from the RFC", () => {
    expect(Object.keys(DEPRECATED_TOOLS).sort()).toEqual([...LOGIC_TOOLS].sort());
  });

  it("every deprecated tool is registered (no stale names)", () => {
    const names = buildTools(loadConfig({})).map((t) => t.name);
    for (const n of LOGIC_TOOLS) expect(names).toContain(n);
  });

  it("are exposed by default, with a DEPRECATED description prefix", () => {
    const tools = buildTools(loadConfig({}));
    expect(tools).toHaveLength(31);
    for (const t of tools) {
      if (t.name in DEPRECATED_TOOLS)
        expect(t.description).toMatch(/^\[DEPRECATED since 0\.5\.0, removed in 1\.0\.0\./);
      else expect(t.description).not.toMatch(/DEPRECATED/);
    }
  });

  it("AI_SELF_TEST_LEGACY_TOOLS=0 hides them from the tool list and from calls", async () => {
    const tools = buildTools(loadConfig({ AI_SELF_TEST_LEGACY_TOOLS: "0" }));
    expect(tools).toHaveLength(20);
    expect(tools.some((t) => t.name in DEPRECATED_TOOLS)).toBe(false);
    const out = await callTool(tools, "report", { results: [] });
    expect(out).toEqual({ ok: false, error: "unknown tool: report" });
  });

  it("tags results with deprecation metadata and keeps the payload intact", async () => {
    const tools = buildTools(loadConfig({}));
    const out = await callTool(tools, "ac_extract", { text: "## Acceptance criteria\n- one\n" });
    expect(out.ok).toBe(true);
    expect(out.result).toMatchObject({
      items: [{ id: "AC-1", criterion: "one" }],
      deprecated: { since: "0.5.0", removed_in: "1.0.0", replacement: expect.stringContaining("extract-ac") },
    });
  });

  it("assert is deprecated for value kinds only; snapshot kinds stay untagged", async () => {
    const tools = buildTools(loadConfig({}));
    const value = await callTool(tools, "assert", { kind: "equals", actual: 1, expected: 1 });
    expect(value.result).toMatchObject({ passed: true, deprecated: { since: "0.5.0" } });

    const snap = await callTool(tools, "assert", { kind: "snapshot_matches", actual: "x", name: "a" });
    expect(snap.ok).toBe(true);
    expect(snap.result).not.toHaveProperty("deprecated");
  });

  it("executor tools are untouched", async () => {
    const tools = buildTools(loadConfig({}));
    const out = await callTool(tools, "sandbox_destroy", { sandbox_id: "missing" });
    expect(JSON.stringify(out)).not.toContain("deprecated");
  });
});

import path from "node:path";
import { describe, it, expect } from "vitest";
import { ContractSchema, type Contract } from "../src/contract/schema.js";
import { acFromSteps, loadContract, runContract } from "../src/contract/runner.js";
import { mcpExecutor } from "../src/contract/executor.js";
import type { ReportResult } from "@ai-self-test/evidence";
import { repoRoot, serverJs } from "./helpers.js";

const base = {
  version: 3,
  name: "t",
  ac: [
    { id: "AC-1", criterion: "a" },
    { id: "AC-2", criterion: "b" },
  ],
};

describe("contract v3 schema", () => {
  it("rejects covers pointing at an undeclared AC", () => {
    const r = ContractSchema.safeParse({ ...base, steps: [{ kind: "wait", ms: 1, covers: ["AC-9"] }] });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("AC-9 is not declared");
  });
  it("requires version 3 for ticket fields", () => {
    const r = ContractSchema.safeParse({ ...base, version: 2 });
    expect(r.success).toBe(false);
  });
  it("rejects duplicate AC ids", () => {
    expect(ContractSchema.safeParse({ ...base, ac: [base.ac[0], base.ac[0]] }).success).toBe(false);
  });
  it("loads the shipped example", async () => {
    const { contract } = await loadContract(path.join(repoRoot, "examples/contracts/ticket-v3.yaml"));
    expect(contract.ticket?.key).toBe("ORD-12");
  });
});

describe("acFromSteps", () => {
  it("maps step results and cases, and fills in skipped or assertion-less covering steps", () => {
    const contract = ContractSchema.parse({
      ...base,
      steps: [
        { kind: "wait", ms: 1, covers: ["AC-1"] },
        { kind: "wait", ms: 1, covers: [{ ac: "AC-1", case: "c" }] },
        { kind: "command", command: "true", covers: ["AC-2"] },
        { kind: "wait", ms: 1, covers: ["AC-2"] },
      ],
    }) as Contract;
    const results = [{ id: "r1" }, { id: "r2" }] as ReportResult[];
    const ac = acFromSteps(
      contract,
      results,
      new Map([
        [0, ["r1"]],
        [1, ["r2"]],
        [2, []],
      ]),
      new Set([0, 1, 2]),
    );
    expect(ac[0]!.covered_by).toEqual(["r1", "r2::c"]);
    const synth = results.slice(2);
    expect(synth.map((r) => r.status)).toEqual(["unknown", "not_run"]);
    expect(ac[1]!.covered_by).toEqual(synth.map((r) => r.id));
  });
});

describe("contract v3 run", () => {
  it("returns an AC matrix from the example", async () => {
    const { contract, dir } = await loadContract(path.join(repoRoot, "examples/contracts/ticket-v3.yaml"));
    const exec = await mcpExecutor(serverJs);
    const r = await runContract(contract, dir, exec).finally(() => exec.close());
    const st = Object.fromEntries(r.ac_matrix!.map((a) => [a.id, a.status]));
    expect(st).toEqual({ "AC-1": "passed", "AC-2": "manual" });
    expect(r.ticket?.sources?.[0]?.kind).toBe("user");
    expect(r.status).toBe("partially_verified");
  }, 30_000);
});

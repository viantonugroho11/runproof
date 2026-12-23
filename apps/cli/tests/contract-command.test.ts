import { describe, it, expect } from "vitest";
import { ContractSchema } from "../src/contract/schema.js";
import { mcpExecutor } from "../src/contract/executor.js";
import { runContract } from "../src/contract/runner.js";
import { serverJs, tmpWorkspace } from "./helpers.js";

async function run(steps: unknown[]) {
  const exec = await mcpExecutor(serverJs);
  try {
    const contract = ContractSchema.parse({ version: 2, name: "commands", steps });
    return await runContract(contract, await tmpWorkspace(), exec);
  } finally {
    await exec.close();
  }
}

describe("command step without expect_exit", () => {
  it("fails the contract when the command fails", async () => {
    const rep = await run([
      { kind: "command", command: "exit 7" },
      { kind: "command", command: "true", expect_exit: 0 },
    ]);
    expect(rep.status).toBe("failed");
    expect(rep.failures[0]!.failures[0]!.message).toMatch(/expected exit 0, got 7/);
  }, 30_000);

  it("is blocked, not failed, when policy refuses the command", async () => {
    const rep = await run([{ kind: "command", command: "sudo true", expect_exit: -1 }]);
    expect(rep.summary).toMatchObject({ total: 1, blocked: 1 });
    expect(rep.failures[0]!.failures[0]!.message).toMatch(/policy denied/);
  }, 30_000);

  it("adds no check when it succeeds, and an expected non-zero exit passes", async () => {
    const rep = await run([
      { kind: "command", command: "true" },
      { kind: "command", command: "exit 7", expect_exit: 7 },
    ]);
    expect(rep.status).toBe("passed");
    expect(rep.summary.total).toBe(1);
  }, 30_000);
});

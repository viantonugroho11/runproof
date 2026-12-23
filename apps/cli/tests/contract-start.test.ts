import { describe, it, expect } from "vitest";
import { ContractSchema } from "../src/contract/schema.js";
import { mcpExecutor } from "../src/contract/executor.js";
import { runContract } from "../src/contract/runner.js";
import { serverJs, tmpWorkspace } from "./helpers.js";

async function run(step: Record<string, unknown>) {
  const exec = await mcpExecutor(serverJs);
  try {
    const steps = [step, { kind: "command", command: "true", expect_exit: 0 }];
    const contract = ContractSchema.parse({ version: 2, name: "start", steps });
    return await runContract(contract, await tmpWorkspace(), exec);
  } finally {
    await exec.close();
  }
}

describe("a service or program that does not start fails the contract", () => {
  it.each([
    // An invalid reference fails without pulling anything.
    ["docker", { kind: "service_start", name: "db", type: "docker", image: "INVALID IMAGE" }],
    ["compose", { kind: "service_start", name: "db", type: "compose", compose_file: "missing.yml" }],
    ["process", { kind: "service_start", name: "api", type: "process", command: "echo boom >&2; exit 3" }],
    ["program", { kind: "program_start", command: "exit 3" }],
  ])(
    "%s",
    async (_name, step) => {
      const rep = await run(step);
      expect(rep.status).toBe("failed");
      expect(rep.summary).toMatchObject({ total: 2, passed: 1, failed: 1 });
    },
    30_000,
  );

  it("one that starts adds no check", async () => {
    const rep = await run({ kind: "program_start", command: "sleep 20" });
    expect(rep.status).toBe("passed");
    expect(rep.summary.total).toBe(1);
  }, 30_000);
});

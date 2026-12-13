import { z } from "zod";
import path from "node:path";
import type { ServerConfig } from "../config/config.js";
import { runContractFile } from "../contract/runner.js";

export const ContractRunInputSchema = z.object({
  path: z.string().describe("path to a self-test contract YAML (v1, v2 or v3)"),
  workspace: z.string().optional().describe("override the contract's workspace"),
  vars: z.record(z.string(), z.unknown()).optional().describe("override the contract's vars, e.g. { port: 4300 }"),
});
export type ContractRunInput = z.infer<typeof ContractRunInputSchema>;

export async function contractRun(input: ContractRunInput, cfg: ServerConfig) {
  return runContractFile(path.resolve(input.path), cfg, {
    workspace: input.workspace ? path.resolve(input.workspace) : undefined,
    vars: input.vars,
  });
}

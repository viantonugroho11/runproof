import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config/config.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { programRun, programStop } from "../../src/tools/program-run.js";
import { httpRequest } from "../../src/tools/http-request.js";
import { buildReport as report, evaluate as assertTool } from "@ai-self-test/evidence";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const sampleDir = path.join(repoRoot, "examples/node-service");
const cfg = loadConfig();

let sandboxId: string;
let processId: string;
const port = 4123 + Math.floor(Math.random() * 100);

beforeAll(async () => {
  const sb = await sandboxCreate({ workspace: sampleDir }, cfg);
  sandboxId = sb.sandbox_id;
  const p = await programRun({
    sandbox_id: sandboxId,
    command: `node src/server.js`,
    env: { PORT: String(port) },
    healthcheck: `http://localhost:${port}/health`,
    timeout_seconds: 20,
  });
  processId = p.process_id;
}, 30_000);

afterAll(async () => {
  if (processId) await programStop({ sandbox_id: sandboxId, process_id: processId });
  if (sandboxId) await sandboxDestroy({ sandbox_id: sandboxId });
});

describe("orders API e2e (real server)", () => {
  it("GET /health returns 200", async () => {
    const r = await httpRequest({ sandbox_id: sandboxId, method: "GET", url: `http://localhost:${port}/health` });
    expect(assertTool({ kind: "http_status", actual: r.status, expected: 200 }).passed).toBe(true);
  });

  it("POST /orders creates an order (201)", async () => {
    const r = await httpRequest({
      sandbox_id: sandboxId,
      method: "POST",
      url: `http://localhost:${port}/orders`,
      body: { product_id: "P-1", amount: 10000 },
    });
    expect(r.status).toBe(201);
    expect(assertTool({ kind: "json_path", actual: r.body, path: "$.status", expected: "created" }).passed).toBe(true);
  });

  it("POST /orders rejects negative amount (400)", async () => {
    const r = await httpRequest({
      sandbox_id: sandboxId,
      method: "POST",
      url: `http://localhost:${port}/orders`,
      body: { product_id: "P-1", amount: -1 },
    });
    expect(r.status).toBe(400);
  });

  it("produces a passed report", () => {
    const rep = report({
      results: [
        { id: "1", name: "health", type: "api", status: "passed" },
        { id: "2", name: "create", type: "api", status: "passed" },
        { id: "3", name: "invalid", type: "api", status: "passed" },
      ],
    });
    expect(rep.status).toBe("passed");
  });
});

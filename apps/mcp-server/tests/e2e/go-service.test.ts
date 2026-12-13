import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config/config.js";
import { sandboxCreate } from "../../src/tools/sandbox-create.js";
import { sandboxDestroy } from "../../src/tools/sandbox-destroy.js";
import { testRun } from "../../src/tools/test-run.js";
import { programRun, programStop } from "../../src/tools/program-run.js";
import { httpRequest } from "../../src/tools/http-request.js";
import { evaluate as assertTool } from "@ai-self-test/evidence";
import { prerequisite } from "../helpers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const goDir = path.join(repoRoot, "examples/go-service");
const cfg = loadConfig();

let goFound = false;
try {
  execSync("go version", { stdio: "ignore" });
  goFound = true;
} catch {
  goFound = false;
}
const hasGo = prerequisite("GO", goFound);

let sandboxId: string;
let processId: string;
const port = 4520 + Math.floor(Math.random() * 100);

beforeAll(async () => {
  if (!hasGo) return;
  const sb = await sandboxCreate({ workspace: goDir }, cfg);
  sandboxId = sb.sandbox_id;
  const p = await programRun({
    sandbox_id: sandboxId,
    command: "go run ./cmd/api",
    env: { PORT: String(port) },
    healthcheck: `http://localhost:${port}/health`,
    timeout_seconds: 60,
  });
  processId = p.process_id;
}, 120_000);

afterAll(async () => {
  if (!hasGo) return;
  if (processId) await programStop({ sandbox_id: sandboxId, process_id: processId });
  if (sandboxId) await sandboxDestroy({ sandbox_id: sandboxId });
});

describe.runIf(hasGo)("go service e2e", () => {
  it("go test ./... passes", async () => {
    const r = await testRun({ sandbox_id: sandboxId, type: "unit", command: "go test ./..." });
    expect(r.status).toBe("passed");
  });

  it("POST /orders returns 201 for valid input", async () => {
    const r = await httpRequest({
      sandbox_id: sandboxId,
      method: "POST",
      url: `http://localhost:${port}/orders`,
      body: { product_id: "P-1", amount: 5000 },
    });
    expect(assertTool({ kind: "http_status", actual: r.status, expected: 201 }).passed).toBe(true);
  });

  it("POST /orders returns 400 for negative amount", async () => {
    const r = await httpRequest({
      sandbox_id: sandboxId,
      method: "POST",
      url: `http://localhost:${port}/orders`,
      body: { product_id: "P-1", amount: -1 },
    });
    expect(r.status).toBe(400);
  });
});

describe.skipIf(hasGo)("go service e2e", () => {
  it("go not installed; skipped", () => {
    expect(hasGo).toBe(false);
  });
});

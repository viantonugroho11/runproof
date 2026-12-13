#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { zodToJsonSchema } from "./zod-to-json-schema.js";
import { loadConfig } from "./config/config.js";
import { buildTools, callTool } from "./tool-registry.js";
import { startMetricsServer } from "./observability/metrics.js";
import { listSandboxes } from "./runtime/sandbox.js";
import { sandboxDestroy } from "./tools/sandbox-destroy.js";
import { VERSION } from "./version.js";

const cfg = loadConfig();
const tools = buildTools(cfg);

const server = new Server({ name: "ai-self-test", version: VERSION }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const list: Tool[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: zodToJsonSchema(t.schema) as Tool["inputSchema"],
  }));
  return { tools: list };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const out = await callTool(tools, req.params.name, req.params.arguments);
  if (!out.ok) {
    return { content: [{ type: "text", text: JSON.stringify({ error: out.error }) }], isError: true };
  }
  return { content: [{ type: "text", text: JSON.stringify(out.result, null, 2) }] };
});

let shuttingDown = false;
async function shutdown(code: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Never leave sandbox containers, servers, or proxies running after the client goes away.
  for (const sb of listSandboxes()) {
    await sandboxDestroy({ sandbox_id: sb.id }).catch(() => undefined);
  }
  process.exit(code);
}

async function main() {
  if (cfg.metrics.port !== undefined) {
    const m = await startMetricsServer(cfg.metrics.port, cfg.metrics.host);
    const addr = m.address();
    process.stderr.write(
      `[ai-self-test] metrics on http://${cfg.metrics.host}:${typeof addr === "object" && addr ? addr.port : cfg.metrics.port}/metrics\n`,
    );
  }
  const transport = new StdioServerTransport();
  transport.onclose = () => void shutdown(0);
  await server.connect(transport);
  process.on("SIGINT", () => void shutdown(130));
  process.on("SIGTERM", () => void shutdown(143));
  // Let in-flight responses flush before exiting when the client closes stdin.
  process.stdin.on("end", () => setTimeout(() => void shutdown(0), 250));
  process.stderr.write(
    `[ai-self-test] MCP server v${VERSION} ready on stdio (${tools.length} tools${cfg.legacyTools ? "" : ", deprecated tools hidden"})\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`[ai-self-test] fatal: ${err}\n`);
  process.exit(1);
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * Everything the contract runner executes goes through this interface: one MCP tool call.
 * The runner itself only interprets results (via @ai-self-test/evidence), so the CLI never
 * reaches into the server's internals.
 */
export interface Executor {
  call<T = Record<string, unknown>>(tool: string, args: Record<string, unknown>): Promise<T>;
  close(): Promise<void>;
}

export class ToolError extends Error {}

/** Start the MCP server as a child process on stdio and call its tools. */
export async function mcpExecutor(serverJs: string, env: NodeJS.ProcessEnv = process.env): Promise<Executor> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined)),
    stderr: "ignore",
  });
  const client = new Client({ name: "ai-self-test-cli", version: "1" });
  await client.connect(transport);
  return {
    async call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
      // Long steps (test suites, service start) can exceed the SDK's 60s default; tools carry their own timeouts.
      const res = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60 * 60 * 1000 });
      const block = (res.content as Array<{ type: string; text?: string }> | undefined)?.find((c) => c.type === "text");
      const payload: unknown = block?.text ? JSON.parse(block.text) : {};
      if (res.isError) throw new ToolError(`${tool}: ${(payload as { error?: string }).error ?? "failed"}`);
      return payload as T;
    },
    close: () => client.close(),
  };
}

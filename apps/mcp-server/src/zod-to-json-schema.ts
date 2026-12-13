import { z } from "zod";

type JsonSchema = Record<string, unknown>;

/**
 * JSON Schema for an MCP tool's input, built with zod's own converter.
 * - io "input": describe what the caller may send, so fields with defaults stay optional.
 * - draft-07: the dialect MCP clients expect.
 * - unrepresentable "any": transforms and other non-JSON types become {} instead of throwing.
 */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  const out = z.toJSONSchema(schema, { io: "input", target: "draft-07", unrepresentable: "any" }) as JsonSchema;
  delete out.$schema;
  return out;
}

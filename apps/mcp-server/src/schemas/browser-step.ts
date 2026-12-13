import { z } from "zod";

// Shared by browser_run and contract schemas; lives outside tools/ so contracts do not depend on a tool module.
export const BrowserStepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("goto"), url: z.string() }),
  z.object({ action: z.literal("click"), selector: z.string() }),
  z.object({ action: z.literal("fill"), selector: z.string(), value: z.string() }),
  z.object({ action: z.literal("select"), selector: z.string(), value: z.string() }),
  z.object({ action: z.literal("wait_for"), selector: z.string(), timeout_ms: z.number().int().positive().optional() }),
  z.object({ action: z.literal("assert_visible"), selector: z.string() }),
  z.object({ action: z.literal("assert_text"), selector: z.string(), value: z.string() }),
  z.object({ action: z.literal("assert_url"), value: z.string() }),
  z.object({ action: z.literal("screenshot"), name: z.string().optional() }),
]);

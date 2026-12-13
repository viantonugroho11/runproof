import { z } from "zod";
import { BrowserStepSchema } from "../schemas/browser-step.js";
import { PARSERS } from "@ai-self-test/evidence";
import { AcItemSchema, TicketSchema, TicketSourceSchema } from "@ai-self-test/evidence";

const Level = z.enum(["unit", "integration", "api", "e2e", "custom"]);
const Method = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

const Base = z.object({
  id: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional()
    .describe("reference later as ${steps.<id>.<path>}"),
  name: z.string().optional(),
  level: Level.optional(),
  covers: z
    .array(z.union([z.string(), z.object({ ac: z.string(), case: z.string() })]))
    .optional()
    .describe("v3: AC ids this step verifies; { ac, case } narrows to one parsed test case"),
});

export const StepSchema = z.discriminatedUnion("kind", [
  Base.extend({
    kind: z.literal("command"),
    command: z.string(),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    timeout_seconds: z.number().int().positive().optional(),
    expect_exit: z.number().int().optional(),
  }),
  Base.extend({
    kind: z.literal("test"),
    type: Level.default("custom"),
    command: z.string(),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    timeout_seconds: z.number().int().positive().optional(),
    runs: z.number().int().min(1).max(100).optional(),
    mode: z.enum(["first", "all", "detect_flake"]).optional(),
    parser: z.enum(PARSERS).optional(),
    report_file: z.string().optional(),
  }),
  Base.extend({
    kind: z.literal("http"),
    method: Method.default("GET"),
    url: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
    timeout_ms: z.number().int().positive().optional(),
    expect_status: z.number().int().optional().describe("v1 shorthand for expect.status"),
    expect: z
      .object({
        status: z.number().int().optional(),
        json_path: z.record(z.string(), z.unknown()).optional().describe("{ '$.status': 'created' }"),
        body_contains: z.string().optional(),
        headers: z.record(z.string(), z.string()).optional(),
        max_duration_ms: z.number().int().positive().optional(),
      })
      .optional(),
  }),
  Base.extend({
    kind: z.literal("assert"),
    assert_kind: z
      .enum([
        "equals",
        "not_equals",
        "contains",
        "matches",
        "json_schema",
        "http_status",
        "json_path",
        "exit_code",
        "stdout_contains",
        "stdout_not_contains",
      ])
      .default("equals"),
    actual: z.unknown(),
    expected: z.unknown().optional(),
    path: z.string().optional(),
    schema: z.unknown().optional(),
  }),
  Base.extend({
    kind: z.literal("snapshot"),
    snapshot: z.string().describe("snapshot name"),
    actual: z.unknown(),
    update: z.boolean().default(false),
  }),
  Base.extend({
    kind: z.literal("file_assert"),
    path: z.string(),
    file_kind: z.enum(["exists", "not_exists", "equals", "contains", "matches", "json_schema"]),
    expected: z.string().optional(),
    schema: z.unknown().optional(),
  }),
  Base.extend({
    kind: z.literal("service_start"),
    service: z.string().optional().describe("logical name; defaults to name"),
    type: z.enum(["compose", "docker", "process"]).default("process"),
    command: z.string().optional(),
    image: z.string().optional(),
    ports: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    compose_file: z.string().optional(),
    compose_service: z.string().optional(),
    healthcheck: z.string().optional(),
    timeout_seconds: z.number().int().positive().optional(),
  }),
  Base.extend({ kind: z.literal("service_stop"), service: z.string().optional() }),
  Base.extend({
    kind: z.literal("program_start"),
    command: z.string(),
    port: z.number().int().optional(),
    healthcheck: z.string().optional(),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    timeout_seconds: z.number().int().positive().optional(),
  }),
  Base.extend({
    kind: z.literal("program_stop"),
    process_id: z.string().optional(),
    ref: z.string().optional().describe("id of the program_start step"),
  }),
  Base.extend({
    kind: z.literal("browser"),
    base_url: z.string().optional(),
    steps: z.array(BrowserStepSchema).min(1),
    trace: z.boolean().default(false),
  }),
  Base.extend({
    kind: z.literal("log_search"),
    service: z.string(),
    pattern: z.string().optional(),
    match_kind: z.enum(["regex", "substring"]).default("substring"),
    request_id: z.string().optional(),
    expect_matches: z.object({ min: z.number().int().optional(), max: z.number().int().optional() }).optional(),
  }),
  Base.extend({ kind: z.literal("wait"), ms: z.number().int().positive().max(600_000) }),
]);

export type Step = z.infer<typeof StepSchema>;

export const ContractSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    ticket: TicketSchema.omit({ sources: true }).optional(),
    sources: z.array(TicketSourceSchema).optional().describe("where the ticket context and AC came from"),
    ac: z
      .array(AcItemSchema.omit({ covered_by: true }))
      .optional()
      .describe("acceptance criteria; steps point at them with `covers`"),
    name: z.string(),
    workspace: z.string().optional(),
    runtime: z.enum(["process", "docker"]).optional(),
    network: z.enum(["none", "restricted", "open"]).optional(),
    allow_hosts: z.array(z.string()).optional(),
    ports: z.array(z.number().int()).optional(),
    vars: z.record(z.string(), z.unknown()).default({}),
    objective: z.array(z.string()).optional(),
    invariants: z.array(z.string()).optional(),
    test_levels: z.array(Level).optional().describe("declared levels with no executed step are reported not_run"),
    stop_on_failure: z.boolean().default(false),
    steps: z.array(StepSchema).default([]),
  })
  .superRefine((c, ctx) => {
    const declared = new Set((c.ac ?? []).map((a) => a.id));
    if (declared.size !== (c.ac ?? []).length)
      ctx.addIssue({ code: "custom", path: ["ac"], message: "duplicate AC id" });
    const usesV3 = c.ticket || c.ac || c.sources || c.steps.some((st) => st.covers);
    if (usesV3 && c.version !== 3) {
      ctx.addIssue({ code: "custom", path: ["version"], message: "ticket / sources / ac / covers need version: 3" });
    }
    c.steps.forEach((st, i) =>
      (st.covers ?? []).forEach((cv, j) => {
        const id = typeof cv === "string" ? cv : cv.ac;
        if (!declared.has(id)) {
          ctx.addIssue({ code: "custom", path: ["steps", i, "covers", j], message: `${id} is not declared in ac` });
        }
      }),
    );
  });

export type Contract = z.infer<typeof ContractSchema>;

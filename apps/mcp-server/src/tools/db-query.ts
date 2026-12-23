import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { resolveInWorkspace } from "../security/filesystem-policy.js";

export const DbQueryInputSchema = z.object({
  sandbox_id: z.string(),
  engine: z.literal("sqlite"),
  connection: z.object({ file: z.string() }),
  sql: z.string(),
  params: z.array(z.unknown()).optional(),
});

export type DbQueryInput = z.infer<typeof DbQueryInputSchema>;

/** "prod" or "production" anywhere in the path, but not "product(s)". */
const PROD_PATH = /prod(?!uc[te](?!ion))|(?<![a-z])prd(?![a-z])/i;

/** ATTACH and VACUUM INTO open a second file, past the workspace check. One statement runs per call. */
function opensAnotherFile(sql: string): boolean {
  const s = sql.replace(/\/\*[\s\S]*?(\*\/|$)|--[^\n]*/g, " ").trim();
  return /^attach\b/i.test(s) || /^vacuum\b[\s\S]*\binto\b/i.test(s);
}

export async function dbQuery(input: DbQueryInput) {
  const sb = getSandbox(input.sandbox_id);
  let file: string;
  try {
    file = resolveInWorkspace(sb.spec.workspace, input.connection.file);
  } catch (err) {
    return { error: (err as Error).message, blocked: true };
  }

  if (PROD_PATH.test(file)) return { error: "database path looks like production", blocked: true };
  if (opensAnotherFile(input.sql)) {
    return { error: "ATTACH and VACUUM INTO are refused: they open files outside this database", blocked: true };
  }

  let Database: new (path: string) => {
    prepare: (sql: string) => {
      all: (...args: unknown[]) => unknown[];
      run: (...args: unknown[]) => { changes: number; lastInsertRowid: bigint | number };
    };
    close: () => void;
  };
  try {
    const mod = (await import("better-sqlite3" as string)) as { default: typeof Database };
    Database = mod.default;
  } catch (err) {
    return {
      status: "not_run",
      reason: `better-sqlite3 not installed: ${err instanceof Error ? err.message : err}`,
    };
  }
  const started = Date.now();
  const db = new Database(file);
  try {
    const trimmed = input.sql.trim();
    const isSelect = /^\s*(select|pragma|with)\b/i.test(trimmed);
    if (isSelect) {
      const stmt = db.prepare(trimmed);
      const rows = stmt.all(...(input.params ?? []));
      return { rows, rowCount: rows.length, durationMs: Date.now() - started };
    }
    const info = db.prepare(trimmed).run(...(input.params ?? []));
    return {
      rows: [],
      rowCount: info.changes,
      lastInsertRowid: Number(info.lastInsertRowid),
      durationMs: Date.now() - started,
    };
  } finally {
    db.close();
  }
}

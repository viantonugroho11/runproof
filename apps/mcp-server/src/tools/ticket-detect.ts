import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { findSandbox } from "../runtime/sandbox.js";
import { rankTickets, type SourceKind, type SourceText, type TicketDetection } from "@ai-self-test/evidence";

export {
  extractKeys,
  rankTickets,
  type SourceKind,
  type Confidence,
  type SourceText,
  type Candidate,
  type TicketDetection,
} from "@ai-self-test/evidence";

const run = promisify(execFile);

export const TicketDetectInputSchema = z.object({
  sandbox_id: z.string().optional(),
  workspace: z.string().optional().describe("absolute path; used when sandbox_id is not given"),
  hints: z.array(z.string()).default([]).describe("raw strings the agent already has: Jira URLs, chat text, PR titles"),
  project_keys: z
    .array(z.string())
    .optional()
    .describe("allowed Jira project keys (e.g. ['MM']); defaults to AI_SELF_TEST_TICKET_PROJECTS"),
  base_ref: z.string().optional().describe("commits in <base_ref>..HEAD are scanned; default origin/main"),
  use_gh: z.boolean().default(true).describe("read the current PR with `gh pr view` when gh is installed"),
});

export type TicketDetectInput = z.input<typeof TicketDetectInputSchema>;

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, timeout: 10_000, maxBuffer: 1 << 20 });
  return stdout.trim();
}

export async function ticketDetect(raw: TicketDetectInput): Promise<TicketDetection> {
  const input = TicketDetectInputSchema.parse(raw);
  const ws = input.sandbox_id ? findSandbox(input.sandbox_id)?.spec.workspace : input.workspace;
  const texts: SourceText[] = input.hints.map((text) => ({ kind: "hint" as const, text }));
  const checked: TicketDetection["sources_checked"] = [{ kind: "hint", status: input.hints.length ? "ok" : "empty" }];

  const collect = async (kind: SourceKind, fn: () => Promise<string>) => {
    if (!ws) return checked.push({ kind, status: "not_run", reason: "no workspace" });
    try {
      const text = await fn();
      checked.push({ kind, status: text ? "ok" : "empty" });
      if (text) texts.push({ kind, text });
    } catch (e) {
      checked.push({ kind, status: "not_run", reason: (e as Error).message.split("\n")[0] });
    }
  };

  const cwd = ws ? path.resolve(ws) : "";
  await collect("branch", () => git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]));
  await collect("commit", () => git(cwd, ["log", "-1", "--format=%s%n%b"]));
  await collect("commits", () =>
    git(cwd, ["log", "--format=%s%n%b", `${input.base_ref ?? "origin/main"}..HEAD`, "-n", "50"]),
  );
  if (input.use_gh) {
    await collect("pr", async () => {
      const { stdout } = await run("gh", ["pr", "view", "--json", "title,body,headRefName"], {
        cwd,
        timeout: 15_000,
        maxBuffer: 1 << 20,
      });
      const pr = JSON.parse(stdout) as { title?: string; body?: string; headRefName?: string };
      return [pr.title, pr.headRefName, pr.body].filter(Boolean).join("\n");
    });
  } else {
    checked.push({ kind: "pr", status: "not_run", reason: "use_gh=false" });
  }

  const envKeys = process.env.AI_SELF_TEST_TICKET_PROJECTS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { ...rankTickets(texts, input.project_keys ?? envKeys), sources_checked: checked };
}

import { z } from "zod";
import path from "node:path";
import { getSandbox } from "../runtime/sandbox.js";
import { saveArtifact } from "../execution/artifact-manager.js";
import type { Artifact } from "@ai-self-test/evidence";
import { checkProductionUrl } from "../security/command-policy.js";
import { evaluateHost } from "../security/network-policy.js";
import { record } from "../execution/timeline.js";
import { metrics } from "../observability/metrics.js";
import { BrowserStepSchema } from "../schemas/browser-step.js";

export { BrowserStepSchema };

export const BrowserRunInputSchema = z.object({
  sandbox_id: z.string(),
  base_url: z.string().url().optional(),
  steps: z.array(BrowserStepSchema).min(1),
  headless: z.boolean().default(true),
  timeout_ms: z.number().int().positive().default(30_000),
  trace: z.boolean().default(false),
});

export type BrowserRunInput = z.infer<typeof BrowserRunInputSchema>;

interface StepResult {
  index: number;
  action: string;
  status: "passed" | "failed";
  message?: string;
  screenshot?: Artifact;
}

/** Every URL the journey will open must pass the same policy as http_request. */
export function checkBrowserUrls(
  urls: string[],
  base: string | undefined,
  policy: Parameters<typeof evaluateHost>[1],
  allowProduction = false,
): string | undefined {
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(raw, base);
    } catch {
      return `invalid url: ${raw}`;
    }
    if (u.protocol === "about:" || u.protocol === "data:") continue;
    if (!allowProduction) {
      const prod = checkProductionUrl(u.href);
      if (!prod.allowed) return prod.reason;
    }
    const host = evaluateHost(u.hostname, policy);
    if (!host.allowed) return host.reason;
  }
  return undefined;
}

export async function browserRun(input: BrowserRunInput) {
  const sb = getSandbox(input.sandbox_id);
  const gotoUrls = input.steps.flatMap((s) => (s.action === "goto" ? [s.url] : []));
  const denied = checkBrowserUrls(
    input.base_url ? [input.base_url, ...gotoUrls] : gotoUrls,
    input.base_url,
    sb.spec.network,
    sb.spec.allowProduction,
  );
  if (denied) {
    metrics.policyDenials.inc({ kind: "network" });
    record(sb, "browser_blocked", { reason: denied });
    return {
      status: "blocked" as const,
      reason: denied,
      steps: [] as StepResult[],
      artifacts: [] as Artifact[],
    };
  }
  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (err) {
    return {
      status: "not_run" as const,
      reason: `playwright not installed: ${err instanceof Error ? err.message : String(err)}`,
      steps: [] as StepResult[],
      artifacts: [] as Artifact[],
    };
  }

  // Sub-resource requests (scripts, XHR) go through the sandbox egress proxy too.
  const proxy =
    sb.proxy && sb.spec.network.mode === "restricted"
      ? { server: `http://${sb.proxy.host}:${sb.proxy.port}`, bypass: "localhost,127.0.0.1,::1" }
      : undefined;
  const browser = await chromium.launch({ headless: input.headless, proxy });
  const context = await browser.newContext({ baseURL: input.base_url });
  if (input.trace) {
    await context.tracing.start({ screenshots: true, snapshots: true });
  }
  const page = await context.newPage();
  page.on("domcontentloaded", () => record(sb, "browser_dom_ready", { url: page.url() }));
  page.setDefaultTimeout(input.timeout_ms);

  const console_messages: string[] = [];
  page.on("console", (msg) => console_messages.push(`[${msg.type()}] ${msg.text()}`));
  const network_errors: string[] = [];
  page.on("requestfailed", (req) => network_errors.push(`${req.method()} ${req.url()} — ${req.failure()?.errorText}`));

  const artifacts: Artifact[] = [];
  const results: StepResult[] = [];
  let overallStatus: "passed" | "failed" = "passed";
  let failureUrl: string | undefined;

  for (let i = 0; i < input.steps.length; i++) {
    const step = input.steps[i]!;
    try {
      switch (step.action) {
        case "goto":
          await page.goto(step.url);
          break;
        case "click":
          await page.click(step.selector);
          break;
        case "fill":
          await page.fill(step.selector, step.value);
          break;
        case "select":
          await page.selectOption(step.selector, step.value);
          break;
        case "wait_for":
          await page.waitForSelector(step.selector, { timeout: step.timeout_ms ?? input.timeout_ms });
          break;
        case "assert_visible": {
          const el = await page.waitForSelector(step.selector, { state: "visible" });
          if (!el) throw new Error(`not visible: ${step.selector}`);
          break;
        }
        case "assert_text": {
          const text = await page.locator(step.selector).innerText();
          if (!text.includes(step.value)) throw new Error(`text mismatch: got "${text}", expected "${step.value}"`);
          break;
        }
        case "assert_url": {
          const cur = page.url();
          if (!cur.includes(step.value)) throw new Error(`url mismatch: ${cur} does not include ${step.value}`);
          break;
        }
        case "screenshot": {
          const buf = await page.screenshot({ fullPage: true });
          const art = await saveArtifact(sb, `screenshot-${step.name ?? `step-${i}`}.png`, buf, "image/png");
          artifacts.push(art);
          results.push({ index: i, action: step.action, status: "passed", screenshot: art });
          continue;
        }
      }
      results.push({ index: i, action: step.action, status: "passed" });
      record(sb, "browser_step", { index: i, action: step.action, status: "passed", url: page.url() });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      overallStatus = "failed";
      failureUrl = page.url();
      const buf = await page.screenshot({ fullPage: true }).catch(() => null);
      let art: Artifact | undefined;
      if (buf) {
        art = await saveArtifact(sb, `failure-step-${i}.png`, buf, "image/png");
        artifacts.push(art);
      }
      results.push({ index: i, action: step.action, status: "failed", message, screenshot: art });
      record(sb, "browser_step", { index: i, action: step.action, status: "failed", url: failureUrl, message });
      break;
    }
  }

  if (input.trace) {
    const tracePath = path.join(sb.spec.artifactsDir, `trace-${Date.now()}.zip`);
    await context.tracing.stop({ path: tracePath });
    artifacts.push({ name: path.basename(tracePath), path: tracePath, contentType: "application/zip" });
  }

  await context.close();
  await browser.close();

  return {
    status: overallStatus,
    steps: results,
    artifacts,
    console_messages: console_messages.slice(-100),
    network_errors,
    failure_url: overallStatus === "failed" ? failureUrl : undefined,
  };
}

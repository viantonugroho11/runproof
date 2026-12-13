import { z } from "zod";
import { fetch } from "undici";
import { checkProductionUrl } from "../security/command-policy.js";
import { evaluateHost } from "../security/network-policy.js";
import { getSandbox } from "../runtime/sandbox.js";
import { randomUUID } from "node:crypto";
import { record } from "../execution/timeline.js";
import { metrics } from "../observability/metrics.js";

export const HttpRequestInputSchema = z.object({
  sandbox_id: z.string(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]),
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
  timeout_ms: z.number().int().positive().optional(),
  request_id_header: z
    .string()
    .default("x-request-id")
    .describe("Header used for trace correlation; a UUID is injected when the caller does not set it"),
});

export type HttpRequestInput = z.input<typeof HttpRequestInputSchema>;

export async function httpRequest(input: HttpRequestInput) {
  const sb = getSandbox(input.sandbox_id);
  const prod = sb.spec.allowProduction ? { allowed: true as const, reason: undefined } : checkProductionUrl(input.url);
  if (!prod.allowed) {
    metrics.policyDenials.inc({ kind: "production_url" });
    record(sb, "http_blocked", { url: input.url, reason: prod.reason });
    return { error: prod.reason, blocked: true };
  }
  const url = new URL(input.url);
  const hostCheck = evaluateHost(url.hostname, sb.spec.network);
  if (!hostCheck.allowed) {
    metrics.policyDenials.inc({ kind: "network" });
    record(sb, "http_blocked", { url: input.url, reason: hostCheck.reason });
    return { error: hostCheck.reason, blocked: true };
  }

  const ridHeader = (input.request_id_header ?? "x-request-id").toLowerCase();
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) headers[k.toLowerCase()] = v;
  const requestId = headers[ridHeader] ?? randomUUID();
  headers[ridHeader] = requestId;

  const controller = new AbortController();
  const timeoutMs = input.timeout_ms ?? sb.spec.limits.networkTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  record(sb, "http_request", { request_id: requestId, method: input.method, url: input.url });
  try {
    const body =
      input.body === undefined ? undefined : typeof input.body === "string" ? input.body : JSON.stringify(input.body);
    if (typeof input.body === "object" && input.body !== null && !("content-type" in headers)) {
      headers["content-type"] = "application/json";
    }
    const res = await fetch(input.url, {
      method: input.method,
      headers,
      body: input.method === "GET" || input.method === "HEAD" ? undefined : body,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    record(sb, "http_response", { request_id: requestId, status: res.status, duration_ms: Date.now() - started });
    return {
      request_id: requestId,
      status: res.status,
      ok: res.ok,
      headers: Object.fromEntries(res.headers.entries()),
      body: json ?? text,
      duration_ms: Date.now() - started,
      request: { method: input.method, url: input.url },
    };
  } catch (err) {
    record(sb, "http_error", { request_id: requestId, error: err instanceof Error ? err.message : String(err) });
    return {
      request_id: requestId,
      error: err instanceof Error ? err.message : String(err),
      duration_ms: Date.now() - started,
      request: { method: input.method, url: input.url },
    };
  } finally {
    clearTimeout(timer);
  }
}

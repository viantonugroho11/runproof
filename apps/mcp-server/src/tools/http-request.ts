import { z } from "zod";
import { checkUrl, guardedFetch, UrlDeniedError, type UrlDecision } from "../security/guarded-fetch.js";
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
  const deny = (url: string, d: UrlDecision) => {
    metrics.policyDenials.inc({ kind: d.kind ?? "network" });
    record(sb, "http_blocked", { url, reason: d.reason });
    return { error: d.reason, blocked: true };
  };
  const first = checkUrl(input.url, sb.spec);
  if (!first.allowed) return deny(input.url, first);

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
    const res = await guardedFetch(
      input.url,
      {
        method: input.method,
        headers,
        body: input.method === "GET" || input.method === "HEAD" ? undefined : body,
        signal: controller.signal,
      },
      sb.spec,
    );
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
    if (err instanceof UrlDeniedError) {
      return { request_id: requestId, ...deny(err.url, err.decision), duration_ms: Date.now() - started };
    }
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

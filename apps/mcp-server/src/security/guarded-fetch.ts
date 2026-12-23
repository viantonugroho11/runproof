import { fetch, type RequestInit, type Response } from "undici";
import { checkProductionUrl, type PolicyDecision } from "./command-policy.js";
import { evaluateHost, type NetworkPolicy } from "./network-policy.js";

const MAX_REDIRECTS = 20;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = ["authorization", "cookie", "proxy-authorization", "host"];

export interface UrlPolicy {
  network: NetworkPolicy;
  allowProduction?: boolean;
}

export type UrlDecision = PolicyDecision & { kind?: "production_url" | "network" };

/** The one check for every URL this server requests itself: scheme, production guard, allowlist. */
export function checkUrl(raw: string, policy: UrlPolicy): UrlDecision {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { allowed: false, kind: "network", reason: `unsupported url scheme ${url.protocol}` };
  }
  if (!policy.allowProduction) {
    const prod = checkProductionUrl(raw);
    if (!prod.allowed) return { ...prod, kind: "production_url" };
  }
  const host = evaluateHost(url.hostname, policy.network);
  return host.allowed ? host : { ...host, kind: "network" };
}

export class UrlDeniedError extends Error {
  constructor(
    readonly url: string,
    readonly decision: UrlDecision,
  ) {
    super(decision.reason ?? "denied");
  }
}

type GuardedInit = Omit<RequestInit, "headers" | "redirect" | "body"> & {
  /** Lower-case names. */
  headers: Record<string, string>;
  body?: string;
};

/**
 * fetch() that applies the URL policy to every hop. Letting fetch follow redirects itself would
 * check only the first URL, so an allowed host could forward the request anywhere.
 * Throws UrlDeniedError before contacting a denied URL.
 */
export async function guardedFetch(raw: string, init: GuardedInit, policy: UrlPolicy): Promise<Response> {
  let url = raw;
  let method = init.method ?? "GET";
  let body = init.body;
  const headers = { ...init.headers };
  for (let hop = 0; ; hop++) {
    const decision = checkUrl(url, policy);
    if (!decision.allowed) throw new UrlDeniedError(url, decision);
    const res = await fetch(url, { ...init, method, headers, body, redirect: "manual" });
    const location = res.headers.get("location");
    if (!REDIRECTS.has(res.status) || !location) return res;
    await res.body?.cancel();
    if (hop >= MAX_REDIRECTS) throw new Error(`too many redirects (max ${MAX_REDIRECTS})`);

    const next = new URL(location, url);
    // Same rewriting as the fetch standard.
    if (
      (res.status === 303 && method !== "GET" && method !== "HEAD") ||
      ((res.status === 301 || res.status === 302) && method === "POST")
    ) {
      method = "GET";
      body = undefined;
      for (const h of Object.keys(headers)) if (h.startsWith("content-")) delete headers[h];
    }
    if (next.origin !== new URL(url).origin) for (const h of CREDENTIAL_HEADERS) delete headers[h];
    url = next.href;
  }
}

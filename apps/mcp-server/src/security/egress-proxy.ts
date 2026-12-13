import http from "node:http";
import net from "node:net";
import { evaluateHost, type NetworkPolicy } from "./network-policy.js";
import { checkProductionUrl } from "./command-policy.js";
import type { EgressProxyHandle } from "../runtime/sandbox.js";

export interface EgressProxyOptions {
  policy: NetworkPolicy;
  host?: string;
  allowProduction?: boolean;
  onDecision?: (d: { host: string; port: number; allowed: boolean; reason?: string }) => void;
}

function decide(host: string, opts: EgressProxyOptions): { allowed: boolean; reason?: string } {
  const bare = host.replace(/^\[|\]$/g, "");
  const net = evaluateHost(bare, opts.policy);
  if (!net.allowed) return net;
  if (!opts.allowProduction) {
    const prod = checkProductionUrl(`//${bare}`);
    if (!prod.allowed) return prod;
  }
  return { allowed: true };
}

function splitHostPort(authority: string, defaultPort: number): { host: string; port: number } {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(authority);
  if (!m) return { host: authority, port: defaultPort };
  return { host: m[1]!, port: m[2] ? Number(m[2]) : defaultPort };
}

/**
 * Minimal forward proxy that enforces the sandbox network policy at connection
 * level. Handles `CONNECT host:port` (HTTPS / any TCP) and absolute-URI plain
 * HTTP requests. Commands in the sandbox receive HTTP(S)_PROXY pointing here, so
 * `curl https://random.example.com` is denied even though it never touched
 * `http_request`.
 *
 * This is cooperative for the process runtime (a program can ignore proxy env
 * vars); pair with the docker runtime + network "none" for hard isolation.
 */
export function startEgressProxy(opts: EgressProxyOptions): Promise<EgressProxyHandle> {
  const denials: EgressProxyHandle["denials"] = [];
  const deny = (host: string, port: number, reason: string) => {
    denials.push({ host, reason, ts: new Date().toISOString() });
    opts.onDecision?.({ host, port, allowed: false, reason });
  };

  const server = http.createServer((req, res) => {
    req.on("error", () => res.destroy());
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      res.writeHead(400, { "content-type": "text/plain" }).end("runproof egress proxy: absolute URI required\n");
      return;
    }
    const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
    const d = decide(target.hostname, opts);
    if (!d.allowed) {
      deny(target.hostname, port, d.reason ?? "denied");
      res
        .writeHead(403, { "content-type": "text/plain", "x-runproof-proxy": "denied" })
        .end(`runproof egress proxy: ${d.reason}\n`);
      return;
    }
    opts.onDecision?.({ host: target.hostname, port, allowed: true });
    const upstream = http.request(
      {
        host: target.hostname.replace(/^\[|\]$/g, ""),
        port,
        method: req.method,
        path: target.pathname + target.search,
        headers: { ...req.headers, host: target.host },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", (err) => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end(`runproof egress proxy: upstream error: ${err.message}\n`);
    });
    req.pipe(upstream);
  });

  // A client hanging up mid-request must never crash the MCP server.
  server.on("clientError", (_err, socket) => socket.destroy());

  server.on("connect", (req, clientSocket: net.Socket, head: Buffer) => {
    clientSocket.on("error", () => clientSocket.destroy());
    const { host, port } = splitHostPort(req.url ?? "", 443);
    const d = decide(host, opts);
    if (!d.allowed) {
      deny(host, port, d.reason ?? "denied");
      clientSocket.end(
        `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\nx-runproof-proxy: denied\r\n\r\nrunproof egress proxy: ${d.reason}\r\n`,
      );
      return;
    }
    opts.onDecision?.({ host, port, allowed: true });
    const upstream = net.connect(port, host.replace(/^\[|\]$/g, ""), () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on("error", () => {
      if (clientSocket.writable) clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      clientSocket.destroy();
    });
    clientSocket.on("close", () => upstream.destroy());
  });

  const bindHost = opts.host ?? "127.0.0.1";
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, bindHost, () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        host: bindHost,
        denials,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections?.();
            server.close(() => r());
          }),
      });
    });
  });
}

/** Env vars that route a child's HTTP(S) traffic through the proxy. Local hosts bypass it. */
export function proxyEnv(proxyUrl: string): Record<string, string> {
  const noProxy = "localhost,127.0.0.1,::1";
  return {
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    // Node >= 24 honours proxy env vars in fetch/http only with this flag.
    NODE_USE_ENV_PROXY: "1",
  };
}

/**
 * A small reverse proxy/tunnel on 127.0.0.1 for remote notebook runtimes (Colab, Kaggle): Jupyter Server's
 * gateway mode in ACode's local JupyterLab server sends kernel REST + WebSocket traffic to this local address,
 * and the tunnel forwards it to the remote runtime with whatever that runtime needs — Colab's
 * X-Colab-Runtime-Proxy-Token header and colab-runtime-proxy-token query parameter, a Kaggle signed base path,
 * or a Jupyter token — without those secrets ever reaching the page or the local Jupyter config.
 *
 * HTTP requests and WebSocket upgrades both pass through, preserving status, headers, bodies and raw WebSocket
 * frames. The target is asked for on every request, so a provider can refresh an expiring token later without
 * restarting anything. Hop-by-hop headers and any incoming Authorization are dropped; errors are answered as
 * plain 502s that never include the upstream URL (Kaggle's URL embeds a session JWT).
 */
import http from "node:http";
import https from "node:https";
import type { Duplex } from "node:stream";

export interface TunnelTarget {
  /** Upstream HTTP(S) base URL; it may carry a path (Kaggle's /k/…/proxy) and query. */
  url: string;
  /** Headers added to every upstream request (overriding incoming ones with the same name). */
  headers?: Record<string, string>;
  /** Query parameters added to every upstream request (overriding incoming ones with the same key). */
  query?: Record<string, string>;
}

export interface NotebookTunnel {
  /** http://127.0.0.1:<port> — what the local Jupyter gateway points at. */
  url: string;
  port: number;
  close(): Promise<void>;
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** Upstream URL for one incoming request: base path + incoming path, upstream query then injected query. */
export function tunnelUpstreamUrl(baseUrl: string, incomingUrl: string, query?: Record<string, string>): URL {
  const up = new URL(baseUrl);
  const req = new URL(incomingUrl || "/", "http://localhost");
  const basePath = up.pathname.replace(/\/+$/, "");
  let path = `${basePath}${req.pathname.startsWith("/") ? req.pathname : `/${req.pathname}`}`;
  if (!path.startsWith("/")) path = `/${path}`;
  up.pathname = path;
  const params = new URLSearchParams(req.searchParams);
  for (const [k, v] of up.searchParams) params.set(k, v);
  for (const [k, v] of Object.entries(query ?? {})) params.set(k, v);
  up.search = params.toString();
  return up;
}

function outgoingHeaders(incoming: http.IncomingHttpHeaders, target: TunnelTarget, host: string, upgrade: boolean): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  const injected = new Set(Object.keys(target.headers ?? {}).map((k) => k.toLowerCase()));
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined) continue;
    const lk = k.toLowerCase();
    // The local gateway's own auth and any runtime credentials a local page might attach are never forwarded:
    // only what the target asks for below reaches the runtime.
    if (lk === "host" || lk === "authorization" || lk === "x-colab-runtime-proxy-token" || lk === "x-colab-client-agent" || injected.has(lk)) continue;
    if (HOP_BY_HOP.has(lk) && !(upgrade && (lk === "upgrade" || lk === "connection"))) continue;
    out[k] = v;
  }
  for (const [k, v] of Object.entries(target.headers ?? {})) out[k] = v;
  out.host = host;
  if (upgrade) {
    out.connection = "Upgrade";
    out.upgrade = typeof incoming.upgrade === "string" && incoming.upgrade ? incoming.upgrade : "websocket";
  }
  return out;
}

function responseHeaders(upstream: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(upstream)) {
    if (v === undefined) continue;
    if (HOP_BY_HOP.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

const requestUpstream = (
  url: URL,
  options: http.RequestOptions,
  cb?: (res: http.IncomingMessage) => void,
): http.ClientRequest => (url.protocol === "https:" ? https.request(url, options, cb) : http.request(url, options, cb));

export function startNotebookTunnel(provider: TunnelTarget | (() => TunnelTarget | Promise<TunnelTarget>)): Promise<NotebookTunnel> {
  const resolveTarget = typeof provider === "function" ? provider : () => provider;
  const openSockets = new Set<Duplex>();
  const track = (s: Duplex) => {
    openSockets.add(s);
    const done = () => openSockets.delete(s);
    s.once("close", done);
    s.once("error", done);
  };

  const failHttp = (res: http.ServerResponse, code: string | undefined) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ message: `ACode couldn't reach the remote notebook runtime${code ? ` (${code})` : ""}. Check the runtime is still running, then paste a fresh link if it has expired.`, reason: "Bad Gateway" }));
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      let target: TunnelTarget;
      try {
        target = await resolveTarget();
      } catch {
        failHttp(res, undefined);
        return;
      }
      let up: URL;
      try {
        up = tunnelUpstreamUrl(target.url, req.url ?? "/", target.query);
      } catch {
        failHttp(res, undefined);
        return;
      }
      const upReq = requestUpstream(
        up,
        { method: req.method ?? "GET", headers: outgoingHeaders(req.headers, target, up.host, false) },
        (upRes) => {
          if (res.destroyed) {
            upRes.resume();
            return;
          }
          res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, responseHeaders(upRes.headers));
          upRes.pipe(res);
          upRes.on("error", () => res.destroy());
        },
      );
      upReq.on("error", (e: NodeJS.ErrnoException) => failHttp(res, e.code));
      res.on("close", () => {
        if (!res.writableEnded) upReq.destroy();
      });
      req.on("aborted", () => upReq.destroy());
      req.pipe(upReq);
    })();
  });

  server.on("upgrade", (req, socket, head) => {
    track(socket);
    socket.on("error", () => socket.destroy());
    void (async () => {
      let target: TunnelTarget;
      let up: URL;
      try {
        target = await resolveTarget();
        up = tunnelUpstreamUrl(target.url, req.url ?? "/", target.query);
      } catch {
        try {
          socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        } catch {
          /* already gone */
        }
        socket.destroy();
        return;
      }
      const upReq = requestUpstream(up, { method: "GET", headers: outgoingHeaders(req.headers, target, up.host, true) });
      let settled = false;
      const refuse = () => {
        if (settled) return;
        settled = true;
        try {
          if (!socket.destroyed) socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        } catch {
          /* already gone */
        }
        socket.destroy();
      };
      upReq.on("upgrade", (upRes, upSocket, upHead) => {
        settled = true;
        track(upSocket);
        upSocket.on("error", () => {
          socket.destroy();
        });
        socket.on("error", () => upSocket.destroy());
        const lines = [`HTTP/1.1 ${upRes.statusCode ?? 101} ${upRes.statusMessage ?? "Switching Protocols"}`];
        for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(`${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}`);
        try {
          socket.write(`${lines.join("\r\n")}\r\n\r\n`);
          if (upHead?.length) socket.write(upHead);
        } catch {
          upSocket.destroy();
          socket.destroy();
          return;
        }
        if (head?.length) upSocket.write(head);
        upSocket.pipe(socket);
        socket.pipe(upSocket);
        upSocket.on("close", () => socket.destroy());
        socket.on("close", () => upSocket.destroy());
      });
      upReq.on("response", (upRes) => {
        // The upstream declined to upgrade (auth error, wrong path): relay its status and close.
        if (settled) {
          upRes.resume();
          return;
        }
        settled = true;
        try {
          if (!socket.destroyed)
            socket.write(`HTTP/1.1 ${upRes.statusCode ?? 502} ${upRes.statusMessage ?? "Bad Gateway"}\r\nConnection: close\r\n\r\n`);
        } catch {
          /* already gone */
        }
        upRes.resume();
        socket.destroy();
      });
      upReq.on("error", refuse);
      socket.on("close", () => {
        if (!settled) upReq.destroy();
      });
      upReq.end();
    })();
  });

  return new Promise<NotebookTunnel>((resolve, reject) => {
    const onListenError = (e: Error) => reject(e);
    server.once("error", onListenError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onListenError);
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      let closing: Promise<void> | null = null;
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        close() {
          if (!closing)
            closing = new Promise<void>((done) => {
              for (const s of [...openSockets]) {
                try {
                  s.destroy();
                } catch {
                  /* already gone */
                }
              }
              openSockets.clear();
              const s = server as http.Server & { closeAllConnections?: () => void };
              s.closeAllConnections?.();
              try {
                server.close(() => done());
              } catch {
                done();
              }
            });
          return closing;
        },
      });
    });
  });
}

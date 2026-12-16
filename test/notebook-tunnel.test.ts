// The remote-runtime tunnel (notebook-tunnel.ts): a loopback reverse proxy that Jupyter Server's gateway mode
// points at. HTTP requests and raw WebSocket upgrades go to the upstream base (path joined, query merged, auth
// headers/query injected and the local client's own Authorization stripped); dead or refusing upstreams answer
// 502/close without ever naming the upstream link.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import test from "node:test";
import { startNotebookTunnel, tunnelUpstreamUrl, type TunnelTarget } from "../src/runner/notebook-tunnel.js";

const listen = (server: http.Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("no address"));
    });
  });

const closeServer = (server: http.Server, sockets: Set<Duplex> = new Set()): Promise<void> =>
  new Promise((resolve) => {
    for (const s of sockets) {
      try {
        s.destroy();
      } catch {
        /* already gone */
      }
    }
    const s = server as http.Server & { closeAllConnections?: () => void };
    s.closeAllConnections?.();
    server.close(() => resolve());
  });

const closedPort = async (): Promise<number> => {
  const server = http.createServer();
  const port = await listen(server);
  await closeServer(server);
  return port;
};

test("tunnelUpstreamUrl: joins the base path, merges query (base then injected override incoming)", () => {
  const u = tunnelUpstreamUrl("https://kkb.example.net/k/1/jwt/proxy?token=base&keep=1", "/api/kernels/k1/channels?session_id=s1&token=local", {
    "colab-runtime-proxy-token": "pt",
  });
  assert.equal(u.origin, "https://kkb.example.net");
  assert.equal(u.pathname, "/k/1/jwt/proxy/api/kernels/k1/channels");
  assert.equal(u.searchParams.get("session_id"), "s1");
  assert.equal(u.searchParams.get("token"), "base", "the upstream's own token beats an incoming one");
  assert.equal(u.searchParams.get("keep"), "1");
  assert.equal(u.searchParams.get("colab-runtime-proxy-token"), "pt");

  const injectedWins = tunnelUpstreamUrl("https://h.example/proxy", "/api/status?colab-runtime-proxy-token=forged&x=1", { "colab-runtime-proxy-token": "real" });
  assert.equal(injectedWins.searchParams.get("colab-runtime-proxy-token"), "real");
  assert.equal(injectedWins.searchParams.get("x"), "1");

  const slash = tunnelUpstreamUrl("https://h.example/proxy/", "api/status");
  assert.equal(slash.pathname, "/proxy/api/status");
  assert.equal(slash.search, "");

  const root = tunnelUpstreamUrl("https://h.example", "/api/status");
  assert.equal(root.pathname, "/api/status");
});

test("HTTP: forwards method, path, query and body; injects the runtime's headers; replaces the client's own auth", async () => {
  const seen: Array<{ method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }> = [];
  const upstream = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(201, { "content-type": "application/json", "x-upstream": "yes", "x-keep": "1" });
      res.end(JSON.stringify({ ok: true, url: req.url }));
    });
  });
  const upPort = await listen(upstream);
  const base = `http://127.0.0.1:${upPort}`;

  let mode: "colab" | "plain" = "colab";
  const tunnel = await startNotebookTunnel(
    (): TunnelTarget =>
      mode === "colab"
        ? {
            url: `${base}/k/9/jwt/proxy?token=upstreamtok`,
            headers: { "X-Colab-Runtime-Proxy-Token": "ptok", "X-Colab-Client-Agent": "web", Authorization: "token upstreamtok" },
            query: { token: "upstreamtok" },
          }
        : { url: base, query: { keep: "1" } },
  );

  try {
    const r = await fetch(`${tunnel.url}/api/kernels?foo=bar`, {
      method: "POST",
      headers: {
        authorization: "token localsecret",
        "x-colab-runtime-proxy-token": "wrong",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "python3", env: { X: "1" } }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.headers.get("x-upstream"), "yes");
    assert.equal(r.headers.get("x-keep"), "1");
    assert.deepEqual(await r.json(), { ok: true, url: "/k/9/jwt/proxy/api/kernels?foo=bar&token=upstreamtok" });

    const first = seen[0]!;
    assert.equal(first.method, "POST");
    assert.equal(first.body, JSON.stringify({ name: "python3", env: { X: "1" } }));
    assert.equal(first.url, "/k/9/jwt/proxy/api/kernels?foo=bar&token=upstreamtok");
    assert.equal(first.headers.authorization, "token upstreamtok", "the runtime's own auth replaces the local gateway's token");
    assert.equal(first.headers["x-colab-runtime-proxy-token"], "ptok");
    assert.equal(first.headers["x-colab-client-agent"], "web");
    assert.equal(first.headers.host, `127.0.0.1:${upPort}`, "Host is the upstream's, not the tunnel's");

    // The target is resolved per request: switching the runtime's needs takes effect without a restart.
    mode = "plain";
    const r2 = await fetch(`${tunnel.url}/api/status`, {
      headers: { authorization: "token localsecret", "x-colab-runtime-proxy-token": "wrong" },
    });
    assert.equal(r2.status, 201);
    assert.deepEqual(await r2.json(), { ok: true, url: "/api/status?keep=1" });
    const second = seen[1]!;
    assert.equal(second.headers.authorization, undefined, "an incoming Authorization is never forwarded when the target doesn't ask for one");
    assert.equal(second.headers["x-colab-runtime-proxy-token"], undefined);
    assert.equal(second.url, "/api/status?keep=1");
  } finally {
    await tunnel.close();
    await closeServer(upstream);
  }
});

test("HTTP: an unreachable upstream or a failing target answers 502 JSON without leaking the runtime link", async () => {
  const dead = await closedPort();
  const secretUrl = `http://127.0.0.1:${dead}/k/1/SECRET-JWT/proxy?token=supersecret`;
  const tunnel = await startNotebookTunnel({ url: secretUrl });
  try {
    const r = await fetch(`${tunnel.url}/api/status`);
    assert.equal(r.status, 502);
    assert.match(r.headers.get("content-type") ?? "", /application\/json/);
    const text = await r.text();
    assert.match(text, /ACode couldn't reach the remote notebook runtime/);
    assert.ok(!text.includes("SECRET-JWT"), "the signed path must not leak into the error");
    assert.ok(!text.includes("supersecret"));
    assert.ok(!text.includes(`127.0.0.1:${dead}`));
  } finally {
    await tunnel.close();
  }

  const throwing = await startNotebookTunnel(() => {
    throw new Error("no runtime selected");
  });
  try {
    const r = await fetch(`${throwing.url}/api/kernels`);
    assert.equal(r.status, 502);
    const body = (await r.json()) as { message?: string };
    assert.match(body.message ?? "", /ACode couldn't reach the remote notebook runtime/);
    assert.ok(!JSON.stringify(body).includes("no runtime selected"));
  } finally {
    await throwing.close();
  }
});

test("close() stops listening, and a request after close fails to connect", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const upPort = await listen(upstream);
  const tunnel = await startNotebookTunnel({ url: `http://127.0.0.1:${upPort}` });
  const url = `${tunnel.url}/api/status`;
  const before = await fetch(url);
  assert.equal(before.status, 200);
  await tunnel.close();
  await assert.rejects(() => fetch(url));
  await closeServer(upstream);
});

test("WebSocket upgrade: 101 and raw frames pass through, with the same base path, injected headers and stripped local auth", async () => {
  const wsSeen: Array<{ url?: string; headers: http.IncomingHttpHeaders }> = [];
  const upstreamSockets = new Set<Duplex>();
  const upstream = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  upstream.on("upgrade", (req, socket) => {
    upstreamSockets.add(socket);
    socket.on("close", () => upstreamSockets.delete(socket));
    socket.on("error", () => socket.destroy());
    wsSeen.push({ url: req.url, headers: req.headers });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: testaccept\r\nX-Upstream-WS: yes\r\n\r\n");
    socket.on("data", (d) => socket.write(Buffer.concat([Buffer.from("echo:"), d])));
  });
  const upPort = await listen(upstream);
  const tunnel = await startNotebookTunnel({
    url: `http://127.0.0.1:${upPort}/k/1/jwt/proxy?token=wsbase`,
    headers: { Authorization: "token ws-secret" },
    query: { token: "ws-secret", "colab-runtime-proxy-token": "pt" },
  });

  const sock = net.connect(tunnel.port, "127.0.0.1");
  const received: Buffer[] = [];
  sock.on("data", (d) => received.push(d));
  sock.on("error", () => undefined);
  const got = (needle: string) => received.map((b) => b.toString("latin1")).join("").includes(needle);
  const waitFor = async (needle: string): Promise<string> => {
    const end = Date.now() + 5_000;
    while (Date.now() < end) {
      if (got(needle)) return received.map((b) => b.toString("latin1")).join("");
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`timed out waiting for ${needle}; got: ${received.map((b) => b.toString("latin1")).join("")}`);
  };

  try {
    sock.write(
      [
        "GET /api/kernels/kid/channels?session_id=s1 HTTP/1.1",
        `Host: 127.0.0.1:${tunnel.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "Authorization: token local-gateway-token",
        "",
        "",
      ].join("\r\n"),
    );
    const head = await waitFor("\r\n\r\n");
    assert.match(head, /^HTTP\/1\.1 101 Switching Protocols/);
    assert.match(head, /x-upstream-ws: yes/i);
    assert.equal(wsSeen.length, 1);
    const seen = wsSeen[0]!;
    const up = new URL(seen.url ?? "/", "http://x");
    assert.equal(up.pathname, "/k/1/jwt/proxy/api/kernels/kid/channels");
    assert.equal(up.searchParams.get("session_id"), "s1");
    assert.equal(up.searchParams.get("token"), "ws-secret");
    assert.equal(up.searchParams.get("colab-runtime-proxy-token"), "pt");
    assert.equal(seen.headers.authorization, "token ws-secret", "local auth is replaced by the runtime's");
    assert.equal(seen.headers.upgrade, "websocket");
    assert.equal(seen.headers["sec-websocket-key"], "dGhlIHNhbXBsZSBub25jZQ==");
    assert.equal(seen.headers.host, `127.0.0.1:${upPort}`);

    sock.write("ping");
    await waitFor("echo:ping");
  } finally {
    sock.destroy();
    await tunnel.close();
    await closeServer(upstream, upstreamSockets);
  }
});

test("WebSocket upgrade: a dead upstream is refused with 502 and the socket closed", async () => {
  const dead = await closedPort();
  const tunnel = await startNotebookTunnel({ url: `http://127.0.0.1:${dead}/proxy?token=SECRET-TUNNEL-TOKEN` });
  const sock = net.connect(tunnel.port, "127.0.0.1");
  let text = "";
  sock.on("data", (d) => (text += d.toString("latin1")));
  sock.on("error", () => undefined);
  try {
    sock.write(
      [
        "GET /api/kernels/kid/channels?session_id=s1 HTTP/1.1",
        `Host: 127.0.0.1:${tunnel.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ].join("\r\n"),
    );
    const end = Date.now() + 5_000;
    while (Date.now() < end && !text.includes("502")) await new Promise((r) => setTimeout(r, 15));
    assert.match(text, /^HTTP\/1\.1 502 Bad Gateway/);
    assert.ok(!text.includes("SECRET-TUNNEL-TOKEN"));
  } finally {
    sock.destroy();
    await tunnel.close();
  }
});

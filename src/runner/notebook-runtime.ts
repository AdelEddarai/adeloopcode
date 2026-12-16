/**
 * Remote notebook runtimes (Google Colab and Kaggle), as Jupyter servers ACode's own JupyterLab talks to
 * through a local tunnel (notebook-tunnel.ts) and Jupyter Server's gateway mode (jupyter.ts).
 *
 * Both platforms expose a standard Jupyter Server REST + kernel WebSocket API for an active runtime, but not
 * the same way: Colab expects a per-runtime proxy token as a header and query parameter, while Kaggle gives a
 * signed proxy URL (or channels URL) whose path carries the session. This file turns what a person copies from
 * the running runtime into one normalized config, and derives the headers/query the tunnel adds upstream.
 * Everything here is pure, so the parsing rules are tested without a runtime.
 */
export type RemoteRuntimeKind = "colab" | "kaggle";

export interface RemoteRuntimeConfig {
  kind: RemoteRuntimeKind;
  /** HTTP(S) base URL of the remote Jupyter Server (never includes a query string). */
  serverUrl: string;
  /** Jupyter token when one is used (a Kaggle URL's ?token=, or an optional own token). */
  token?: string;
  /** Colab per-runtime proxy token (colab-runtime-proxy-token). */
  proxyToken?: string;
  /** Sent as X-Colab-Client-Agent (Colab's proxy distinguishes clients by it). */
  clientAgent?: string;
  /** Kernel id parsed from a channels URL, when one was given (kept for reference/diagnostics). */
  kernelId?: string;
}

export const REMOTE_RUNTIMES: readonly RemoteRuntimeKind[] = ["colab", "kaggle"];

export function runtimeLabel(kind: RemoteRuntimeKind | "local"): string {
  return kind === "colab" ? "Google Colab" : kind === "kaggle" ? "Kaggle" : "This computer";
}

const asRuntimeKind = (raw: string): RemoteRuntimeKind => {
  const kind = raw.trim().toLowerCase();
  if (kind === "colab" || kind === "google-colab" || kind === "google_colab") return "colab";
  if (kind === "kaggle") return "kaggle";
  throw new Error("That notebook runtime isn't one ACode knows. Choose Google Colab or Kaggle.");
};

const channelKernel = (path: string): string | undefined => {
  const m = /\/api\/kernels\/([^/]+)\/(?:channels|restart|interrupt)(?:\/|$)/i.exec(path) ?? /\/api\/kernels\/([^/]+)\/?$/i.exec(path);
  return m?.[1] ? decodeURIComponent(m[1]) : undefined;
};

/** A pasted link, normalized: ws/wss read as http/https, query parsed, without a trailing slash on the path. */
function readLink(raw: string, kind: RemoteRuntimeKind): URL {
  let input = raw.trim();
  if (
    (input.startsWith('"') && input.endsWith('"')) ||
    (input.startsWith("'") && input.endsWith("'"))
  )
    input = input.slice(1, -1).trim();
  if (!input)
    throw new Error(
      kind === "colab"
        ? "Paste the Colab kernel's channels link from DevTools first (it contains colab-runtime-proxy-token=…)."
        : "Paste Kaggle's Jupyter Server link from Run → Kaggle Jupyter Server first.",
    );
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = `https://${input}`;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("That doesn't look like a link. Paste the full URL you copied from the running runtime.");
  }
  const scheme = url.protocol.toLowerCase();
  if (scheme === "wss:") url.protocol = "https:";
  else if (scheme === "ws:") url.protocol = "http:";
  else if (scheme !== "http:" && scheme !== "https:")
    throw new Error("That link isn't an http(s) or ws(s) link. Copy the runtime's URL again.");
  return url;
}

function baseOf(url: URL, kind: RemoteRuntimeKind): { serverUrl: string; kernelId?: string } {
  let path = url.pathname.replace(/\/+$/, "") || "/";
  let kernelId: string | undefined;
  const marker = path.toLowerCase().indexOf("/api/kernels/");
  if (marker >= 0) {
    kernelId = channelKernel(path.slice(marker));
    path = path.slice(0, marker).replace(/\/+$/, "");
  }
  if (kind === "kaggle" && !/(^|\/)proxy$/i.test(path))
    throw new Error(
      "That link doesn't look like Kaggle's Jupyter Server. In Kaggle open Run → Kaggle Jupyter Server and copy the VS Code Compatible URL (it ends in /proxy), or the …/proxy/api/kernels/…/channels WebSocket URL.",
    );
  if (kind === "colab" && /\/tun\/m\//i.test(path))
    throw new Error(
      "That's Colab's legacy tunnel link, not its Jupyter runtime URL. Open DevTools → Network → WS, find the api/kernels/…/channels request, and copy that full link (with colab-runtime-proxy-token=…).",
    );
  return {
    serverUrl: `${url.protocol}//${url.host}${path === "/" ? "" : path}`,
    ...(kernelId ? { kernelId } : {}),
  };
}

export function parseRemoteRuntime(kindRaw: string, raw: string, tokenRaw = ""): RemoteRuntimeConfig {
  const kind = asRuntimeKind(kindRaw);
  const url = readLink(raw, kind);
  const { serverUrl, kernelId } = baseOf(url, kind);
  const q = url.searchParams;
  const extra = tokenRaw.trim();
  if (kind === "colab") {
    const proxyToken = (q.get("colab-runtime-proxy-token") ?? "").trim() || extra;
    if (!proxyToken)
      throw new Error(
        "That link doesn't include the Colab runtime's proxy token. Copy the full …/api/kernels/…/channels?…&colab-runtime-proxy-token=… link from DevTools → Network → WS, or paste the token separately.",
      );
    const agentRaw = (q.get("colab-client-agent") ?? "").trim();
    const clientAgent = /^[A-Za-z0-9._-]{1,40}$/.test(agentRaw) ? agentRaw : "web";
    return { kind, serverUrl, proxyToken, clientAgent, ...(kernelId ? { kernelId } : {}) };
  }
  const token = extra || (q.get("token") ?? "").trim();
  return { kind, serverUrl, ...(token ? { token } : {}), ...(kernelId ? { kernelId } : {}) };
}

/** What the tunnel adds to each request it forwards upstream, for this runtime. */
export function runtimeTarget(cfg: RemoteRuntimeConfig): { url: string; headers: Record<string, string>; query: Record<string, string> } {
  const headers: Record<string, string> = {};
  const query: Record<string, string> = {};
  if (cfg.kind === "colab" && cfg.proxyToken) {
    headers["X-Colab-Runtime-Proxy-Token"] = cfg.proxyToken;
    headers["X-Colab-Client-Agent"] = cfg.clientAgent || "web";
    query["colab-runtime-proxy-token"] = cfg.proxyToken;
  }
  if (cfg.token) {
    headers["Authorization"] = `token ${cfg.token}`;
    query["token"] = cfg.token;
  }
  return { url: cfg.serverUrl, headers, query };
}

/** Non-secret summary for the UI: which runtime and which host, never the link's token or path. */
export function remoteRuntimeInfo(cfg: RemoteRuntimeConfig): { kind: RemoteRuntimeKind; host: string } {
  let host = "";
  try {
    host = new URL(cfg.serverUrl).host;
  } catch {
    host = "";
  }
  return { kind: cfg.kind, host };
}

/** Stable identity for reusing the in-process tunnel across start/connect calls (never shown or logged). */
export function remoteRuntimeKey(cfg: RemoteRuntimeConfig): string {
  return JSON.stringify([cfg.kind, cfg.serverUrl, cfg.token ?? "", cfg.proxyToken ?? "", cfg.clientAgent ?? "", cfg.kernelId ?? ""]);
}

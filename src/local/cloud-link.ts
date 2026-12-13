import { acodeHome } from "../home-dir.js";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LinkHost, type LinkOptions } from "../runner/host.js";
import { ProviderError, type Completion, type LLM } from "../agent/llm.js";
import type { MachineInfo, MachineTool } from "../types.js";

/**
 * This computer's link to ACode Cloud (M3): the desktop dials out to the
 * cloud brain (through the auth proxy's /link passthrough) with the machine
 * token from the dashboard, stays connected, and answers the brain's calls
 * with this machine's coding tools — via runner/host.ts LinkHost, the same
 * dialer the hosted ACode used. Secrets rule: the token lives only in this
 * file (beside the data, 0600) and is never returned by state().
 */
export interface CloudLinkConfig {
  server: string;
  token: string;
}

export interface CloudLinkStatus {
  configured: boolean;
  server: string | null;
  connected: boolean;
  connecting: boolean;
  owner: { id: string; name: string } | null;
  machine: MachineInfo | null;
  tools: MachineTool[];
  /** Ready hosted models the brain offered at link time (kept after a drop; cleared on disconnect). */
  models: { id: string; label: string; free: boolean }[];
  error: string | null;
}

/** The slice of LinkHost the manager drives (faked in tests). */
export interface LinkHostLike {
  cloudModels?: { id: string; label: string; free: boolean }[];
  connect(): Promise<{
    owner: { id: string; name: string };
    machine: MachineInfo;
    tools: MachineTool[];
    checked: Promise<MachineTool[]>;
  }>;
  closed: Promise<{ code: number; reason: string }>;
  disconnect(): void;
}

export type LinkHostFactory = (opts: {
  server: string;
  token: string;
  log: (line: string) => void;
  importSessions?: LinkOptions["importSessions"];
}) => LinkHostLike;

const defaultFactory: LinkHostFactory = (opts) => new LinkHost(opts);

export function defaultCloudLinkFile(): string {
  return path.join(acodeHome(), "cloud-link.json");
}

const sleep = (ms: number): Promise<void> =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    (t as { unref?: () => void }).unref?.();
  });

/** Normalizes and checks what the person pasted; throws with a sayable reason. */
export function validateCloudLink(serverRaw: string, tokenRaw: string): CloudLinkConfig {
  const server = (serverRaw ?? "").trim().replace(/\/+$/, "");
  let url: URL | null = null;
  try {
    url = new URL(server);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new Error("Enter the ACode Cloud address (like https://acode-proxy.example.workers.dev).");
  }
  const token = (tokenRaw ?? "").replace(/\s+/g, "");
  if (!token) throw new Error("Paste the connect token from your ACode dashboard (Connect a computer).");
  return { server, token };
}

export class CloudLink {
  private config: CloudLinkConfig | null = null;
  private host: LinkHostLike | null = null;
  private generation = 0;
  private driving = false;
  private stopped = false;
  private firstWaiter: ((linked: boolean) => void) | null = null;

  private connected = false;
  private connecting = false;
  private owner: { id: string; name: string } | null = null;
  private machine: MachineInfo | null = null;
  private tools: MachineTool[] = [];
  private models: { id: string; label: string; free: boolean }[] = [];
  private error: string | null = null;
  private retryMs: number;

  constructor(
    private file: string = defaultCloudLinkFile(),
    private makeHost: LinkHostFactory = defaultFactory,
    private log: (line: string) => void = () => {},
    retryBaseMs = 2_000,
    private importSessions?: LinkOptions["importSessions"],
  ) {
    this.retryMs = retryBaseMs;
    this.baseRetryMs = retryBaseMs;
    this.config = this.load();
  }

  private readonly baseRetryMs: number;

  private load(): CloudLinkConfig | null {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { server?: unknown; token?: unknown };
      return validateCloudLink(String(raw.server ?? ""), String(raw.token ?? ""));
    } catch {
      return null;
    }
  }

  private save(cfg: CloudLinkConfig): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(cfg), { mode: 0o600 });
  }

  state(): CloudLinkStatus {
    return {
      configured: !!this.config,
      server: this.config?.server ?? null,
      connected: this.connected,
      connecting: this.connecting,
      owner: this.owner,
      machine: this.machine,
      tools: [...this.tools],
      models: [...this.models],
      error: this.error,
    };
  }

  /** Link again on boot when a config was saved (the app calls this once). */
  start(): void {
    if (this.stopped) return;
    this.kick();
  }

  /** App shutting down: drop the link, keep the saved config for next boot. */
  stop(): void {
    this.stopped = true;
    this.generation++;
    this.host?.disconnect();
    this.host = null;
  }

  /**
   * Save and dial now. Resolves with the state after the first attempt
   * (linked, or the reason it couldn't be), so Settings can say it plainly.
   * A drop afterwards reconnects by itself until disconnect() is called.
   */
  async connect(serverRaw: string, tokenRaw: string): Promise<CloudLinkStatus> {
    const cfg = validateCloudLink(serverRaw, tokenRaw);
    this.save(cfg);
    this.config = cfg;
    this.stopped = false;
    this.retryMs = this.baseRetryMs;
    this.generation++;
    this.host?.disconnect();
    this.host = null;
    this.markDown(null);

    const first = new Promise<boolean>((res) => {
      this.firstWaiter = res;
    });
    this.kick();
    const linked = await Promise.race([first, sleep(25_000).then(() => this.connected)]);
    this.firstWaiter = null;
    if (!linked && !this.error) {
      this.error = "Couldn't reach the cloud server. Check the address and your connection, then try again.";
    }
    return this.state();
  }

  /** Forget the cloud server and token, and stay unlinked. */
  disconnect(): CloudLinkStatus {
    this.config = null;
    this.generation++;
    this.host?.disconnect();
    this.host = null;
    try {
      rmSync(this.file, { force: true });
    } catch {
      /* already gone */
    }
    this.models = [];
    this.retryMs = this.baseRetryMs;
    this.markDown(null);
    return this.state();
  }

  private markDown(reason: string | null): void {
    this.connected = false;
    this.connecting = false;
    this.owner = null;
    this.machine = null;
    this.tools = [];
    this.error = reason;
  }

  private kick(): void {
    if (this.driving || this.stopped || !this.config) return;
    this.driving = true;
    void this.drive()
      .catch(() => {})
      .finally(() => {
        this.driving = false;
        if (this.config && !this.stopped) this.kick();
      });
  }

  private async drive(): Promise<void> {
    while (!this.stopped && this.config) {
      const gen = this.generation;
      const ok = await this.attempt(gen);
      if (this.firstWaiter && gen === this.generation) {
        const w = this.firstWaiter;
        this.firstWaiter = null;
        w(ok);
      }
      if (gen !== this.generation) continue;
      if (this.stopped || !this.config) return;
      if (ok) {
        this.retryMs = this.baseRetryMs;
        const closed = await this.host!.closed;
        if (gen !== this.generation) continue;
        if (this.stopped || !this.config) return;
        this.markDown(closed.reason || "Connection lost");
        this.log(`[cloud-link] link dropped: ${closed.reason}`);
      }
      await sleep(this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 60_000);
    }
  }

  private async attempt(gen: number): Promise<boolean> {
    const cfg = this.config;
    if (!cfg) return false;
    const host = this.makeHost({
      server: cfg.server,
      token: cfg.token,
      log: this.log,
      ...(this.importSessions ? { importSessions: this.importSessions } : {}),
    });
    this.host = host;
    this.connecting = true;
    try {
      const r = await host.connect();
      if (gen !== this.generation || this.stopped) {
        host.disconnect();
        if (this.host === host) this.host = null;
        this.connecting = false;
        return false;
      }
      this.owner = r.owner;
      this.machine = r.machine;
      this.tools = r.tools;
      this.models = host.cloudModels ?? this.models;
      this.connected = true;
      this.connecting = false;
      this.error = null;
      this.log(`[cloud-link] linked to ${cfg.server} as ${r.owner.name}`);
      void r.checked
        .then((tools) => {
          if (gen === this.generation) this.tools = tools;
        })
        .catch(() => {});
      return true;
    } catch (e) {
      this.connecting = false;
      if (gen === this.generation && !this.stopped) {
        this.error = e instanceof Error ? e.message : String(e);
        this.log(`[cloud-link] ${this.error}`);
      }
      if (this.host === host) this.host = null;
      return false;
    }
  }

  /** The saved link's address + token, for the model proxy below. Never part of status(). */
  credentials(): { server: string; token: string } | null {
    return this.config ? { ...this.config } : null;
  }
}

/**
 * ACode's own-model lane on a linked desktop: completions run on the cloud
 * deployment's ready models (the catalogue from the linked frame), through
 * the brain's machine-token API (POST /api/cloud/model-complete). Without a
 * saved link it says so plainly instead of pretending to be a model.
 */
export function cloudProxyLLM(link: CloudLink): LLM {
  const unavailable =
    "Sign in to ACode Cloud first (Settings → Devices → This computer → ACode Cloud) to use ready models — or pick your own coding tool.";
  return {
    async complete(req): Promise<Completion> {
      const creds = link.credentials();
      if (!creds) throw new ProviderError(401, unavailable);
      let res: Response;
      try {
        res = await fetch(`${creds.server.replace(/\/+$/, "")}/api/cloud/model-complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-acode-machine-token": creds.token },
          body: JSON.stringify({ model: req.model, system: req.system, messages: req.messages, tools: req.tools }),
          signal: req.signal,
        });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") throw e;
        throw new ProviderError(0, `Couldn't reach ACode Cloud: ${(e as Error).message}`);
      }
      const body = (await res.json().catch(() => null)) as {
        text?: unknown;
        toolCalls?: unknown;
        finishReason?: unknown;
        usage?: unknown;
        model?: unknown;
        error?: unknown;
      } | null;
      if (!res.ok) throw new ProviderError(res.status, typeof body?.error === "string" ? body.error : `Model call failed (${res.status}).`);
      return {
        text: typeof body?.text === "string" ? body.text : "",
        toolCalls: Array.isArray(body?.toolCalls) ? (body.toolCalls as Completion["toolCalls"]) : [],
        finishReason: typeof body?.finishReason === "string" ? body.finishReason : "stop",
        ...(body?.usage && typeof body.usage === "object" ? { usage: body.usage as Completion["usage"] } : {}),
        ...(typeof body?.model === "string" ? { model: body.model } : {}),
      };
    },
    search: () => Promise.resolve("Web search isn't configured on this deployment yet. Answer from the code and context you have."),
    info: () => {
      const models = link.state().models;
      return Promise.resolve({ model: models[0]?.id ?? "", free: models[0]?.free ?? true, configured: !!link.credentials(), creditsRemaining: null });
    },
    supportsImages: () => Promise.resolve(false),
    models: () => link.state().models,
  };
}

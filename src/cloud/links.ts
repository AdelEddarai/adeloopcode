import { randomUUID } from "node:crypto";
import type http from "node:http";
import WebSocket from "ws";
import type { MachineTool } from "../types.js";
import { LINKED_AGAIN, type LinkedComputer } from "../local/computers.js";

/**
 * ACode Cloud machine registry (M2b): the hosted counterpart of
 * local/computers.ts LocalLinks. Same wire protocol a linked machine speaks
 * (runner/host.ts LinkHost: connect `/link?token=…`, send `hello` with tools,
 * receive `linked`, then `call`/`result`/`progress`/`cancel` and `term`
 * frames) — but multi-owner: every machine belongs to the account its token
 * verified as, and app.ts only ever routes a user to their own machines
 * (`links.machineToken(userId, id)` checks ownership before handing a token out).
 *
 * Verification is injected (`verify`): the dashboard's token table in
 * production, a JSON file in local dev (token-verifier.ts). Plain tokens are
 * never stored here — only the verifier's verdict is kept, per live socket.
 */
export interface VerifiedMachine {
  userId: string;
  userName: string;
  machineId: string;
  machineName?: string;
}

export type MachineTokenVerifier = (token: string) => Promise<VerifiedMachine | null>;

export interface CloudLinkedComputer extends LinkedComputer {
  userId: string;
}

interface Conn {
  ws: WebSocket;
  machineId: string;
  userId: string;
  userName: string;
  name: string;
  platform: string;
  host: string;
  address: string;
  tools: MachineTool[];
  since: number;
  waits: Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>;
}

export class CloudLinks {
  private conns = new Map<string, Conn>();
  onLinked: ((id: string) => void) | null = null;
  onHello: ((id: string, hello: { host: string; platform: string; address: string }) => void) | null = null;
  /** A machine's tool inventory arrived (hello, or a later `tools` frame) — for persisting it (main.ts). */
  onTools: ((id: string, tools: MachineTool[]) => void) | null = null;
  /** Any sign of life from a linked machine (hello, frames, protocol pongs) — for last-seen (main.ts). */
  onActivity: ((id: string) => void) | null = null;
  onGone: ((id: string) => void) | null = null;
  onChange: (() => void) | null = null;
  private termPages = new Map<string, { id: string; send: (m: unknown) => void; gone?: (why: string) => void }>();

  constructor(private opts: {
    verify: MachineTokenVerifier;
    log?: (line: string) => void;
    /** Ready hosted models to hand the machine at link time (main.ts gateway catalogue). */
    models?: () => { id: string; label: string; free: boolean }[];
  }) {}

  private log(line: string): void {
    this.opts.log?.(line);
  }

  /**
   * A machine's socket at the brain's `/link` endpoint. The token rides the
   * query (`/link?token=…`, as LinkHost sends it); messages arriving while
   * verification runs are buffered and replayed in order once it passes.
   */
  accept(ws: WebSocket, req: http.IncomingMessage): void {
    let token = "";
    try {
      token = new URL(req.url ?? "", "http://acode.local").searchParams.get("token") ?? "";
    } catch {
      token = "";
    }
    if (!token) {
      ws.close(4003, "A machine token is required to link.");
      return;
    }

    let verified: VerifiedMachine | null = null;
    let conn: Conn | null = null;
    const pending: string[] = [];
    let settled = false;
    const helloTimer = setTimeout(() => !conn && ws.close(1008, "Expected a hello"), 15_000);

    const address = (req.socket?.remoteAddress ?? "").replace(/^::ffff:/, "").slice(0, 64);

    const handle = (raw: string): void => {
      let m: { kind?: string; machine?: { name?: string; platform?: string }; tools?: MachineTool[]; id?: string; ok?: boolean; value?: unknown; error?: string };
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (m.kind === "hello" && !conn && verified) {
        clearTimeout(helloTimer);
        const { machineId, userId, userName } = verified;
        // The same machine linking again (restart): its old link goes, with its own code.
        this.drop(machineId, "That computer linked again.", LINKED_AGAIN);
        const host = String(m.machine?.name ?? "").slice(0, 60);
        const platform = String(m.machine?.platform ?? "").slice(0, 20);
        const name = (verified.machineName || host || "Computer").slice(0, 60);
        conn = {
          ws,
          machineId,
          userId,
          userName,
          name,
          platform,
          host,
          address,
          tools: Array.isArray(m.tools) ? m.tools : [],
          since: Date.now(),
          waits: new Map(),
        };
        this.conns.set(machineId, conn);
        ws.send(JSON.stringify({ kind: "linked", owner: { id: userId, name: userName }, models: this.opts.models?.() ?? [] }));
        this.log(`[cloud-links] ${name} linked for ${userName}${address ? ` from ${address}` : ""}`);
        this.onHello?.(machineId, { host, platform, address });
        if (Array.isArray(m.tools)) this.onTools?.(machineId, conn.tools);
        this.onLinked?.(machineId);
        this.onActivity?.(machineId);
        this.onChange?.();
        return;
      }
      if (!conn) return;
      this.onActivity?.(conn.machineId);
      if (m.kind === "term") {
        const owner = (m as { owner?: unknown }).owner;
        const page = typeof owner === "string" ? this.termPages.get(owner) : undefined;
        if (page && page.id === conn.machineId) page.send(m);
        return;
      }
      if (m.kind === "tools" && Array.isArray(m.tools)) {
        conn.tools = m.tools;
        this.onTools?.(conn.machineId, conn.tools);
      }
      else if ((m.kind === "result" || m.kind === "progress") && typeof m.id === "string") {
        const w = conn.waits.get(m.id);
        if (!w) return;
        if (m.kind === "progress") return void w.progress?.(m.value);
        clearTimeout(w.timer);
        conn.waits.delete(m.id);
        if (m.ok) w.resolve(m.value);
        else w.reject(new Error(m.error || `${conn.name} couldn't do that.`));
      }
    };

    ws.on("message", (raw) => {
      const text = String(raw);
      if (!settled) pending.push(text);
      else handle(text);
    });
    // Protocol pongs (the machine's 25s keep-alive ping, answered by `ws`
    // itself) never reach handle(): they are still proof of life.
    ws.on("pong", () => {
      if (conn) this.onActivity?.(conn.machineId);
    });
    ws.on("close", () => {
      clearTimeout(helloTimer);
      if (conn && this.conns.get(conn.machineId) === conn) {
        this.drop(conn.machineId, `${conn.name} went offline.`);
        this.log(`[cloud-links] ${conn.name} went offline`);
        this.onGone?.(conn.machineId);
      }
    });
    ws.on("error", () => {});

    void this.opts.verify(token).then(
      (v) => {
        settled = true;
        if (!v) {
          clearTimeout(helloTimer);
          ws.close(4003, "That machine token isn't valid (revoked, or from another account).");
          return;
        }
        verified = v;
        for (const raw of pending.splice(0)) handle(raw);
      },
      () => {
        settled = true;
        clearTimeout(helloTimer);
        ws.close(4003, "That machine token couldn't be checked.");
      },
    );
  }

  private drop(machineId: string, why: string, code = 4002): void {
    const c = this.conns.get(machineId);
    if (!c) return;
    this.conns.delete(machineId);
    this.onChange?.();
    for (const w of c.waits.values()) (clearTimeout(w.timer), w.reject(new Error(why)));
    c.waits.clear();
    for (const [owner, p] of this.termPages) if (p.id === machineId) (this.termPages.delete(owner), p.gone?.(why));
    if (c.ws.readyState === WebSocket.OPEN) c.ws.close(code, why);
  }

  /** A machine removed/revoked: its live link closes now, not only its next one refused. */
  forget(machineId: string): void {
    this.drop(machineId, "This computer was removed from ACode Cloud.");
  }

  /** Every live machine (dashboard/settings views), with its owner. */
  list(): CloudLinkedComputer[] {
    return [...this.conns.values()].map((c) => ({
      id: c.machineId,
      label: c.name,
      connected: true,
      platform: c.platform,
      host: c.host,
      address: c.address,
      tools: c.tools,
      since: c.since,
      userId: c.userId,
    }));
  }

  // ── Terminals on a linked machine (as LocalLinks carries them) ──

  termOpen(id: string, owner: string, send: (m: unknown) => void, gone?: (why: string) => void): void {
    this.termPages.set(owner, { id, send, ...(gone ? { gone } : {}) });
  }

  termSend(id: string, owner: string, m: Record<string, unknown>): void {
    if (this.termPages.get(owner)?.id !== id) return;
    const c = this.conns.get(id);
    if (c?.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify({ ...m, kind: "term", owner }));
  }

  termClose(id: string, owner: string): void {
    if (this.termPages.get(owner)?.id !== id) return;
    this.termPages.delete(owner);
    const c = this.conns.get(id);
    if (c?.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify({ kind: "term", op: "drop", owner }));
  }

  // ── what app.ts asks of the links (the AppOptions.links surface) ──

  /** Any live machine of this person's, as the token app.ts routes by; null when none is linked. */
  tokenFor(userId: string): string | null {
    for (const c of this.conns.values()) if (c.userId === userId) return c.machineId;
    return null;
  }

  connected(id: string): boolean {
    return this.conns.has(id);
  }

  status(id: string): { connected: boolean; tools?: MachineTool[] } {
    const c = this.conns.get(id);
    return c ? { connected: true, tools: c.tools } : { connected: false };
  }

  async owner(id: string): Promise<{ id: string; name: string } | null> {
    const c = this.conns.get(id);
    return c ? { id: c.userId, name: c.userName } : null;
  }

  async machineToken(userId: string, id: string): Promise<{ token: string; label: string } | null> {
    const c = this.conns.get(id);
    return c && c.userId === userId ? { token: c.machineId, label: c.name } : null;
  }

  call<T = unknown>(
    id: string,
    method: string,
    params: Record<string, unknown>,
    ms = 60_000,
    onProgress?: (v: unknown) => void,
    signal?: AbortSignal,
  ): Promise<T> {
    const c = this.conns.get(id);
    if (!c || c.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("That computer isn't connected to ACode Cloud right now."));
    if (signal?.aborted) return Promise.reject(new Error("Stopped."));
    const callId = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const stop = () => {
        if (!c.waits.has(callId)) return;
        clearTimeout(c.waits.get(callId)!.timer);
        c.waits.delete(callId);
        if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify({ kind: "cancel", id: callId }));
        reject(new Error("Stopped."));
      };
      signal?.addEventListener("abort", stop, { once: true });
      const done = <V>(f: (v: V) => void) => (v: V) => (signal?.removeEventListener("abort", stop), f(v));
      resolve = done(resolve) as typeof resolve;
      reject = done(reject);
      const timer = setTimeout(() => (c.waits.delete(callId), reject(new Error(`${c.name} didn't answer in time.`))), ms);
      const refused = (e: Error) =>
        reject(/^Unknown request/.test(e.message) ? new Error(`${c.name} runs an older Friday, which can't do that yet. Update Friday there, then try again.`) : e);
      c.waits.set(callId, { resolve: resolve as (v: unknown) => void, reject: refused, ...(onProgress ? { progress: onProgress } : {}), timer });
      c.ws.send(JSON.stringify({ kind: "call", id: callId, method, params }));
    });
  }

  /** Close every live machine link (tests, shutdown). */
  closeAll(): void {
    for (const id of [...this.conns.keys()]) this.drop(id, "ACode Cloud is stopping.", 1001);
  }
}

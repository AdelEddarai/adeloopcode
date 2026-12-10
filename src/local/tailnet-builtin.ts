import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * Tailscale built into Friday (spec 21, Arun 2026-12-06: "package tailscale within friday too", "also have it auto be activated too").
 *
 * On a computer without Tailscale, Friday starts its own small Tailscale node (tailnet/main.go, built on Tailscale's tsnet: userspace,
 * no VPN, no admin rights) as soon as it opens. It joins the person's own tailnet with their own Tailscale sign-in, in their browser
 * (Friday never sees a credential or holds a key); after that one sign-in it comes back signed in every time Friday opens. It shows on
 * the tailnet as friday-<computer>, lets the tailnet reach this Friday's device listener (TLS end to end, Friday's own pinned
 * certificate), and answers the same status JSON `tailscale status --json` prints, so tailnet.ts reads both one way.
 *
 * A computer that has Tailscale installed uses that one, as before: this never starts beside it.
 */

export interface BuiltinState {
  /** The helper ships with this Friday (a build without Go has none). */
  available: boolean;
  /** The person hasn't turned it off. */
  on: boolean;
  /** Running now, with its control port answering. */
  running: boolean;
  /** Why it isn't, when it tried and failed. */
  error?: string;
}

const exe = process.platform === "win32" ? "friday-tailnet.exe" : "friday-tailnet";
const plat = () => `${process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux"}-${process.arch}`;

/** Where the helper is: FRIDAY_TAILNET_BIN (a stand-in, for tests), the app's Resources/tailnet, else a build beside the source. */
export function builtinBin(env = process.env): string | null {
  if (env.FRIDAY_TAILNET_BIN) return existsSync(env.FRIDAY_TAILNET_BIN) ? env.FRIDAY_TAILNET_BIN : null;
  const res = (process as { resourcesPath?: string }).resourcesPath;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tries = [res && path.join(res, "tailnet", exe), path.join(here, "..", "..", "build", "tailnet", plat(), exe), path.join(here, "..", "build", "tailnet", plat(), exe)].filter((x): x is string => !!x);
  return tries.find((t) => existsSync(t)) ?? null;
}

/** Its name on the tailnet: friday-<this computer>, in the letters a tailnet name takes. */
export const builtinName = (host = process.env.FRIDAY_MACHINE_NAME || hostname()): string =>
  `friday-${host
    .replace(/\.local$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "computer"}`;

export class BuiltinTailnet {
  private child: ChildProcess | null = null;
  private control: { url: string; key: string } | null = null;
  private starting: Promise<void> | null = null;
  private error = "";
  private exposed = new Set<number>();
  private exposedUdp = new Set<number>();
  private stopped = false;
  private restarts = 0;

  constructor(private o: { dir: string; bin?: string | null; name?: string; log?: (l: string) => void }) {}

  get running(): boolean {
    return !!this.control && !!this.child && this.child.exitCode === null;
  }
  get lastError(): string {
    return this.error;
  }

  start(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.stopped = false;
    return (this.starting ??= this.spawn().finally(() => (this.starting = null)));
  }

  private spawn(): Promise<void> {
    const bin = this.o.bin === undefined ? builtinBin() : this.o.bin;
    if (!bin) return Promise.reject(new Error("This Friday was built without its own Tailscale."));
    return new Promise((resolve, reject) => {
      // No logs sent to Tailscale from this node: only the tailnet's own coordination, nothing about what Friday does.
      const child = spawn(bin, ["-dir", this.o.dir, "-hostname", this.o.name ?? builtinName()], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, TS_NO_LOGS_NO_SUPPORT: "true" } });
      this.child = child;
      let done = false;
      const fail = (why: string) => {
        if (done) return;
        done = true;
        this.error = why;
        reject(new Error(why));
      };
      const timer = setTimeout(() => (fail("Friday's Tailscale didn't start in time."), child.kill()), 20_000);
      let err = "";
      child.stderr?.on("data", (d) => (err = (err + String(d)).slice(-2000)));
      createInterface({ input: child.stdout! }).once("line", (line) => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(line) as { control?: string; key?: string };
          if (!j.control || !j.key) throw new Error("no control");
          this.control = { url: `http://${j.control}`, key: j.key };
          this.error = "";
          done = true;
          this.o.log?.(`started as ${this.o.name ?? builtinName()}`);
          resolve();
        } catch {
          fail("Friday's Tailscale said something it shouldn't.");
          child.kill();
        }
      });
      child.on("error", (e) => (clearTimeout(timer), fail(e.message)));
      child.on("exit", (code) => {
        clearTimeout(timer);
        this.control = null;
        this.exposed.clear();
        this.exposedUdp.clear();
        if (this.child === child) this.child = null;
        fail(err.trim().split("\n").pop() || `Friday's Tailscale stopped (${code}).`);
        // Gone by itself (not turned off, not Friday closing): started again, a few times, with a pause between.
        if (!this.stopped && this.restarts < 5) {
          this.restarts++;
          this.o.log?.(`stopped (${code}); starting it again`);
          const t = setTimeout(() => void this.start().catch(() => {}), 3_000 * this.restarts);
          t.unref?.();
        }
      });
    });
  }

  stop(): void {
    this.stopped = true;
    this.control = null;
    this.exposed.clear();
    this.exposedUdp.clear();
    // Its stdin closed is its word to go (main.go); killed as well, should it not.
    this.child?.stdin?.end();
    const c = this.child;
    this.child = null;
    if (c) setTimeout(() => c.exitCode === null && c.kill(), 2_000).unref?.();
  }

  private async ask<T>(method: "GET" | "POST", p: string, body?: unknown): Promise<T> {
    if (!this.control) throw new Error("Friday's Tailscale isn't running.");
    const r = await fetch(this.control.url + p, { method, headers: { "x-friday-tailnet-key": this.control.key, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000) });
    const j = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(j.error || `Friday's Tailscale said ${r.status}.`);
    return j;
  }

  /** The tailnet, as `tailscale status --json` prints it. */
  status(): Promise<object> {
    return this.ask("GET", "/status");
  }
  async login(): Promise<void> {
    await this.ask("POST", "/login");
  }
  async logout(): Promise<void> {
    await this.ask("POST", "/logout");
  }
  /** The tailnet let in to this Friday's device listener on `port`. Once per port while it runs. */
  async expose(port: number): Promise<void> {
    if (this.exposed.has(port)) return;
    await this.ask("POST", "/expose", { port });
    this.exposed.add(port);
  }
  /** The tailnet's datagrams to `port` let in to Friday's on 127.0.0.1 (nearby's "who" and "offer"). Once per port while it runs. */
  async exposeUdp(port: number): Promise<void> {
    if (this.exposedUdp.has(port)) return;
    await this.ask("POST", "/expose-udp", { port });
    this.exposedUdp.add(port);
  }
  /** A loopback UDP port whose datagrams reach a tailnet address ("100.x.y.z:port") through this node, its replies coming back. */
  async forwardUdp(addr: string): Promise<number> {
    return (await this.ask<{ port: number }>("POST", "/forward-udp", { addr })).port;
  }
  /** Whether something answers at a tailnet address ("100.x.y.z:port"), dialled through this node. */
  async probe(addr: string, ms = 3000): Promise<boolean> {
    return (await this.ask<{ ok: boolean }>("POST", "/probe", { addr, ms })).ok === true;
  }
  /** A loopback port that reaches a tailnet address ("100.x.y.z:port") through this node. */
  async forward(addr: string): Promise<number> {
    return (await this.ask<{ port: number }>("POST", "/forward", { addr })).port;
  }
}

/** The one this Friday runs, when it does: tailnet.ts reads the tailnet from it when no Tailscale is installed. */
let current: BuiltinTailnet | null = null;
export const builtinTailnet = (): BuiltinTailnet | null => current;
export const useBuiltin = (b: BuiltinTailnet | null): void => void ((current = b), (ips = []));

/** Its own addresses on the tailnet while it is signed in (kept by keepBuiltin): offered in pairing links, so a computer can reach this one. */
let ips: string[] = [];
export const builtinAddresses = (): string[] => (current?.running ? ips : []);

/** Tailscale's addresses: 100.64.0.0/10 and fd7a:115c:a1e0::/48. */
export const tailnetIp = (a: string): boolean => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(a) || /^fd7a:115c:a1e0:/i.test(a);

/**
 * A dial to another computer's tailnet address (spec 21 phase 2: two computers that both have only Friday's own Tailscale). Friday's
 * own is userspace, so nothing on this computer routes 100.x: the dial goes to a loopback port the helper carries over the tailnet.
 * Null (dial it as it is) for any other address, or when it isn't running: it never runs beside an installed Tailscale, which routes
 * these itself.
 */
export async function builtinRoute(address: string, port: number): Promise<{ host: string; port: number } | null> {
  const b = current;
  if (!tailnetIp(address) || !b?.running) return null;
  return { host: "127.0.0.1", port: await b.forward(`${address.includes(":") ? `[${address}]` : address}:${port}`) };
}

/** The same for a datagram (nearby's "who" and "offer"): a loopback UDP port on 127.0.0.1 that its helper carries, or null. */
export async function builtinUdpRoute(address: string, port: number): Promise<number | null> {
  const b = current;
  if (!tailnetIp(address) || address.includes(":") || !b?.running) return null;
  return b.forwardUdp(`${address}:${port}`);
}

const OFF_KEY = "friday:tailnet:builtin";

/**
 * Whether Friday's own Tailscale may run here: on by default ("also have it auto be activated too"), off once the person turns it off
 * in Settings › Devices. FRIDAY_BUILTIN_TAILNET=0 or 1 decides for a run; a test server (FRIDAY_NO_TELEMETRY=1) never starts it, so no
 * test run joins anything.
 */
export async function builtinWanted(kv: { get(k: string): Promise<string | null> }, env = process.env): Promise<boolean> {
  if (env.FRIDAY_BUILTIN_TAILNET === "0") return false;
  if (env.FRIDAY_BUILTIN_TAILNET !== "1" && env.FRIDAY_NO_TELEMETRY === "1") return false;
  return (await kv.get(OFF_KEY).catch(() => null)) !== "off";
}
export const setBuiltinWanted = (kv: { set(k: string, v: string): Promise<unknown>; del(k: string): Promise<unknown> }, on: boolean) => (on ? kv.del(OFF_KEY) : kv.set(OFF_KEY, "off"));

/**
 * Started by itself when Friday opens, where no Tailscale is installed and the person hasn't turned it off; then, every 20 seconds
 * while it runs and is signed in, the tailnet let in to the device listener (whose port is known once a phone or computer is paired).
 */
export function keepBuiltin(b: BuiltinTailnet, o: { kv: { get(k: string): Promise<string | null> }; installed: () => Promise<boolean>; devicePort: () => Promise<number | null>; /** Nearby's port, whose datagrams it lets in too. */ udpPort?: () => number | null; log?: (l: string) => void; everyMs?: number }): (() => void) & { first: Promise<void> } {
  let gone = false;
  const tick = async () => {
    if (gone || !(await builtinWanted(o.kv))) return;
    if (!b.running) {
      if (await o.installed()) return;
      await b.start().catch((e: Error) => o.log?.(`couldn't start: ${e.message}`));
    }
    if (!b.running) return;
    const st = (await b.status().catch(() => null)) as { BackendState?: string; Self?: { TailscaleIPs?: unknown } } | null;
    if (b === current) ips = st?.BackendState === "Running" && Array.isArray(st.Self?.TailscaleIPs) ? st.Self.TailscaleIPs.filter((a): a is string => typeof a === "string" && /^100\./.test(a) && tailnetIp(a)) : [];
    if (st?.BackendState !== "Running") return;
    const port = await o.devicePort().catch(() => null);
    if (port) await b.expose(port).catch((e: Error) => o.log?.(`couldn't let the tailnet in on ${port}: ${e.message}`));
    const udp = o.udpPort?.();
    if (udp) await b.exposeUdp(udp).catch((e: Error) => o.log?.(`couldn't let the tailnet's nearby in on ${udp}: ${e.message}`));
  };
  // The first look, waited on by a computer started to join another (`--join`): its link may name only a tailnet address, which is
  // reached through this one, so it pairs once this has started rather than before.
  const first = tick()
    .catch(() => {})
    .then(() => void o.installed().then((yes) => yes && o.log?.("Tailscale is installed here, so Friday uses it, not its own")).catch(() => {}));
  const t = setInterval(() => void tick(), o.everyMs ?? 20_000);
  t.unref?.();
  return Object.assign(
    () => {
      gone = true;
      clearInterval(t);
      b.stop();
    },
    { first },
  );
}

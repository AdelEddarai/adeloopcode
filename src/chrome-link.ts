import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import type { WebSocket } from "ws";
import { chromeAsk, goAheadItem, submitKind, type ChromeAsk } from "./chrome-safety.js";
import type { GoAhead } from "./guardrails.js";

/**
 * Friday for Chrome: the person's own Chrome, paired with the Friday on this computer, where their crew mates work alongside
 * them (Arun, 2026-11-30: "I think we build something else like a chrome extension where your crew mates can work along side you
 * in the browser"). The extension is in extension/ at the repository's root, loaded unpacked (Settings › Chrome).
 *
 * Pairing is the phone's (local/phone.ts), made smaller: Settings shows a one-time code, the extension's side panel sends it once
 * and is given a token, of which only a hash is kept here. The extension then reaches Friday on 127.0.0.1 with that token, for a
 * short list of routes (app.ts CHROME_ROUTES), and keeps a socket open (/chrome/ws) down which Friday hands it what a mate does
 * (`command`) and hears back what came of it. Nothing reaches the extension but over that socket, and it acts only in the tabs
 * the person put in a mate's group (extension/background.js).
 */

export interface ChromeKV {
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<unknown>;
  hdel(key: string, field: string): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
}

/** A Chrome paired with this Friday: never its token, only the token's hash. */
export interface ChromeBrowser {
  id: string;
  name: string;
  hash: string;
  at: number;
  seen: number;
}

/** A browser as Settings sees it. */
export type ShownBrowser = Omit<ChromeBrowser, "hash"> & { connected: boolean };

/**
 * The crew mate a command is for: its tab group is named after it, in its colour. In a room (`room`), the group is the room's,
 * shared by everyone in it, so the room's mates work in the same tabs together (Arun, 2026-12-01: "even entire rooms can work with
 * it as well if needed to collabrate too"); the cursor on the page is still the mate's own.
 */
export interface ChromeMate {
  id: string;
  name: string;
  tint: string;
  room?: { id: string; name: string; tint: string };
}

/** What the extension answered. `needs`: the click is one the person says yes to first (the button's own words, read there). */
export interface ChromeReply {
  ok: boolean;
  output: string;
  tab?: number;
  image?: { data: string; mime: string };
  needs?: { label: string; url: string };
}

/** A mesh tool's answer (agent-mesh.ts MeshResult), as much of it as Chrome gives. */
export interface ChromeResult {
  output: string;
  isError?: boolean;
  content?: unknown[];
  /** A go-ahead for the runner to ask the person (runner.ts goAheadTurn): yes calls the tool again with `pass`. */
  goAhead?: { tag: GoAhead; item: string; why: string; pass: string };
}

const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_TTL_MS = 10 * 60_000;
const CODE_TRIES = 5;
const PAIRS_PER_MINUTE = 10;
const HELLO_MS = 10_000;
const PASS_TTL_MS = 15 * 60_000;
/** How long one action may take before the mate hears Chrome didn't answer. */
export const CHROME_DEADLINE_MS: Record<string, number> = { open: 45_000, navigate: 45_000, search: 45_000, back: 45_000, forward: 45_000, reload: 45_000, wait: 20_000, screenshot: 30_000, other: 30_000 };

/** The file Friday leaves in the extension's folder so it pairs by itself, without a code (ChromeLink.stamp). */
export const PAIR_FILE = "pair.json";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** A browser's name as it says it, or "Chrome". */
const nameOf = (raw: unknown) => (typeof raw === "string" && raw.trim() ? raw.trim().replace(/[\u0000-\u001f]/g, "").slice(0, 60) : "Chrome");

export class ChromeLink {
  private codeNow: { code: string; until: number; tries: number } | null = null;
  private pairs: number[] = [];
  private socket: { ws: WebSocket; id: string; name: string; since: number } | null = null;
  private waits = new Map<string, { done: (r: ChromeReply) => void }>();
  private passes = new Map<string, { sid: string; lane: string; ask: ChromeAsk; label: string; until: number }>();
  private cache: Map<string, ChromeBrowser> | null = null;
  private readonly key: string;
  /**
   * The key in the extension's folder (stamp): the extension loaded from there sends it and is paired, no code typed (Arun,
   * 2026-12-01: "easy connecting"). Made new each time Friday starts; anyone who can read that folder is already this computer's
   * person, as anyone who can read Friday's own folder is.
   */
  private readonly autoKey = randomBytes(32).toString("base64url");

  constructor(private o: { kv: ChromeKV; prefix: string; friday: string; log?: (line: string) => void; now?: () => number }) {
    this.key = `${o.prefix}chrome:browsers`;
  }

  private now() {
    return this.o.now?.() ?? Date.now();
  }

  private async browsers(): Promise<Map<string, ChromeBrowser>> {
    if (this.cache) return this.cache;
    const all = await this.o.kv.hgetall(this.key).catch(() => ({}) as Record<string, string>);
    const m = new Map<string, ChromeBrowser>();
    for (const [id, raw] of Object.entries(all)) {
      try {
        m.set(id, JSON.parse(raw) as ChromeBrowser);
      } catch {
        // A row nobody can read pairs nothing.
      }
    }
    return (this.cache = m);
  }

  /** A new code for Settings to show, in place of any before it. */
  newCode(): { code: string; until: number } {
    let code = "";
    for (let i = 0; i < 8; i++) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
    this.codeNow = { code, until: this.now() + CODE_TTL_MS, tries: 0 };
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, until: this.codeNow.until };
  }

  /** The code on screen now, if it still works. */
  shownCode(): { code: string; until: number } | null {
    const c = this.codeNow;
    if (!c || c.until < this.now() || c.tries >= CODE_TRIES) return null;
    return { code: `${c.code.slice(0, 4)}-${c.code.slice(4)}`, until: c.until };
  }

  /**
   * The extension sending the code it was given: a token for it, once. Wrong codes count against the one on screen, which stops
   * working after five; and ten tries a minute from anywhere.
   */
  async pair(code: unknown, name: unknown, auto?: unknown): Promise<{ token: string; id: string } | { status: number; error: string }> {
    const now = this.now();
    this.pairs = this.pairs.filter((t) => now - t < 60_000);
    if (this.pairs.length >= PAIRS_PER_MINUTE) return { status: 429, error: "Too many tries. Wait a minute, then try again." };
    this.pairs.push(now);
    if (auto !== undefined) {
      if (typeof auto !== "string" || !same(auto, this.autoKey)) return { status: 401, error: "This copy of the extension is from an earlier Friday. Reload it in Chrome's extensions page, or pair with a code." };
      return this.mint(name, now);
    }
    const c = this.codeNow;
    if (!c || c.until < now || c.tries >= CODE_TRIES) return { status: 401, error: "That code has run out. Make a new one in Friday › Settings › Chrome." };
    const given = typeof code === "string" ? code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (!same(given.padEnd(8, " ").slice(0, 8), c.code)) {
      c.tries++;
      return { status: 401, error: c.tries >= CODE_TRIES ? "Too many wrong codes. Make a new one in Friday › Settings › Chrome." : "That isn't the code Friday shows." };
    }
    this.codeNow = null;
    return this.mint(name, now);
  }

  private async mint(name: unknown, now: number): Promise<{ token: string; id: string }> {
    const token = randomBytes(32).toString("base64url");
    const id = randomBytes(6).toString("hex");
    const row: ChromeBrowser = { id, name: nameOf(name), hash: sha(token), at: now, seen: now };
    await this.o.kv.hset(this.key, id, JSON.stringify(row));
    (await this.browsers()).set(id, row);
    this.o.log?.(`paired ${row.name}`);
    return { token, id };
  }

  /** The pairing key left in an extension folder Chrome loads from, with where this Friday is. */
  async stamp(dir: string): Promise<void> {
    if (!existsSync(path.join(dir, "manifest.json"))) return;
    await writeFile(path.join(dir, PAIR_FILE), JSON.stringify({ base: this.o.friday, key: this.autoKey }), { mode: 0o600 });
  }

  /** The browser this token is, or null. */
  async check(token: unknown): Promise<ChromeBrowser | null> {
    if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
    const h = sha(token);
    for (const b of (await this.browsers()).values()) if (same(b.hash, h)) return b;
    return null;
  }

  /** A browser forgotten: its token stops working, and its socket closes. */
  async forget(id: string): Promise<boolean> {
    const m = await this.browsers();
    if (!m.has(id)) return false;
    m.delete(id);
    await this.o.kv.hdel(this.key, id);
    if (this.socket?.id === id) this.socket.ws.close(4001, "Forgotten in Friday's Settings");
    return true;
  }

  /** Settings › Chrome: the browsers paired, which is connected now, and the code on screen. */
  async view(): Promise<{ browsers: ShownBrowser[]; code: { code: string; until: number } | null }> {
    const list = [...(await this.browsers()).values()].sort((a, b) => b.seen - a.seen);
    return { browsers: list.map(({ hash: _, ...b }) => ({ ...b, connected: this.socket?.id === b.id })), code: this.shownCode() };
  }

  /** Whether a Chrome is connected now: the chrome tool is offered only then. */
  connected(): boolean {
    return !!this.socket && this.socket.ws.readyState === 1;
  }

  /**
   * A socket from the extension: its first message is its token. One Chrome at a time is the one Friday works in: the newest to
   * connect, the one the person last opened.
   */
  attach(ws: WebSocket, _req?: http.IncomingMessage): void {
    let me: ChromeBrowser | null = null;
    const timer = setTimeout(() => ws.close(4001, "No hello"), HELLO_MS);
    timer.unref?.();
    ws.on("message", (raw) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!me) {
        if (m.t !== "hello") return void ws.close(4001, "Say hello first");
        void this.check(m.token).then(async (b) => {
          clearTimeout(timer);
          if (!b) return void ws.close(4001, "Not paired");
          me = b;
          const was = this.socket;
          this.socket = { ws, id: b.id, name: b.name, since: this.now() };
          if (was && was.ws !== ws) was.ws.close(4000, "Another Chrome connected");
          b.seen = this.now();
          await this.o.kv.hset(this.key, b.id, JSON.stringify(b)).catch(() => {});
          ws.send(JSON.stringify({ t: "ok", friday: this.o.friday, name: b.name }));
          this.o.log?.(`${b.name} connected`);
        });
        return;
      }
      if (m.t === "ping") return void ws.send(JSON.stringify({ t: "pong" }));
      if (m.t === "res" && typeof m.id === "string") {
        const w = this.waits.get(m.id);
        if (!w) return;
        const image = m.image && typeof m.image === "object" ? (m.image as { data?: unknown; mime?: unknown }) : null;
        const needs = m.needs && typeof m.needs === "object" ? (m.needs as { label?: unknown; url?: unknown }) : null;
        w.done({
          ok: m.ok === true,
          output: typeof m.output === "string" ? m.output.slice(0, 60_000) : "",
          ...(typeof m.tab === "number" ? { tab: m.tab } : {}),
          ...(image && typeof image.data === "string" && /^image\/(png|jpeg)$/.test(String(image.mime)) ? { image: { data: image.data, mime: String(image.mime) } } : {}),
          ...(needs && typeof needs.label === "string" ? { needs: { label: needs.label.slice(0, 200), url: typeof needs.url === "string" ? needs.url.slice(0, 2000) : "" } } : {}),
        });
      }
    });
    ws.on("close", () => {
      clearTimeout(timer);
      if (this.socket?.ws !== ws) return;
      this.socket = null;
      // What it was doing ends now, said: nothing waits on a Chrome that went.
      for (const [id, w] of this.waits) (this.waits.delete(id), w.done({ ok: false, output: "Chrome disconnected from Friday before it answered (closed, or the extension reloaded)." }));
    });
    ws.on("error", () => {});
  }

  /** One action, done in the person's Chrome for `mate`: the extension's answer, or why there is none. */
  command(mate: ChromeMate, ask: ChromeAsk, o: { approved?: string; signal?: AbortSignal; ms?: number } = {}): Promise<ChromeReply> {
    const s = this.socket;
    if (!s || s.ws.readyState !== 1) return Promise.resolve({ ok: false, output: "The person's Chrome isn't connected to Friday right now (closed, or the extension is off). Ask them to open Chrome and the Friday side panel, then try again; until then, do it another way." });
    const id = randomBytes(6).toString("hex");
    const ms = o.ms ?? CHROME_DEADLINE_MS[ask.action] ?? CHROME_DEADLINE_MS.other!;
    return new Promise<ChromeReply>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (r: ChromeReply) => {
        this.waits.delete(id);
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", stop);
        resolve(r);
      };
      const stop = () => {
        s.ws.readyState === 1 && s.ws.send(JSON.stringify({ t: "cancel", id }));
        done({ ok: false, output: typeof o.signal?.reason === "string" ? o.signal.reason : "Stopped." });
      };
      if (o.signal?.aborted) return stop();
      o.signal?.addEventListener("abort", stop, { once: true });
      timer = setTimeout(() => done({ ok: false, output: `Chrome didn't answer within ${Math.round(ms / 1000)} seconds: the page may be stuck, or showing a dialog. Read it again.` }), ms);
      timer.unref?.();
      this.waits.set(id, { done });
      s.ws.send(JSON.stringify({ t: "cmd", id, mate, ask, ...(o.approved ? { approved: o.approved } : {}) }));
    });
  }

  /** A go-ahead's pass: the runner calls the tool again with it once the person said yes, for this one action. */
  passFor(sid: string, lane: string, ask: ChromeAsk, label: string): string {
    const now = this.now();
    for (const [k, p] of this.passes) if (p.until < now) this.passes.delete(k);
    const pass = randomBytes(16).toString("hex");
    this.passes.set(pass, { sid, lane, ask, label, until: now + PASS_TTL_MS });
    return pass;
  }

  /** The action a pass was given for, once: on this lane, while it lasts. */
  takePass(sid: string, lane: string, pass: string): { ask: ChromeAsk; label: string } | null {
    const p = this.passes.get(pass);
    if (!p) return null;
    this.passes.delete(pass);
    if (p.sid !== sid || p.lane !== lane || p.until < this.now()) return null;
    return { ask: p.ask, label: p.label };
  }
}

/**
 * The chrome mesh tool (chrome-safety.ts CHROME_TOOL) for crew mates: offered while a Chrome is connected, to a mate in the Crew
 * room or one of its rooms (`mateOf`).
 */
export function chromeTool(link: ChromeLink, crewSid: (sid: string) => Promise<boolean>, mateOf: (sid: string, lane: string) => Promise<ChromeMate | null>) {
  return {
    /**
     * Always, to a crew mate: its coding tool reads the list of tools once, when it starts, so a Chrome that connects later (Friday
     * just restarted, Chrome opened after) was never offered to it (Arun, 2026-12-01: Ivy "Your Chrome is still not connected"
     * with the panel saying Connected). A call while no Chrome is connected says so (command).
     */
    async offered(sid: string): Promise<boolean> {
      return crewSid(sid).catch(() => false);
    },
    async call(sid: string, lane: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ChromeResult> {
      const mate = await mateOf(sid, lane).catch(() => null);
      if (!mate) return { output: "Only a crew mate works in the person's Chrome.", isError: true };
      let approved: string | undefined;
      let ask: ChromeAsk;
      if (typeof args.__pass === "string") {
        const p = link.takePass(sid, lane, args.__pass);
        if (!p) return { output: "That go-ahead was used already or is too old. Read the page again and click again.", isError: true };
        ask = p.ask;
        approved = p.label;
      } else {
        const a = chromeAsk(args);
        if (typeof a === "string") return { output: a, isError: true };
        ask = a;
      }
      const r = await link.command(mate, ask, { ...(approved ? { approved } : {}), ...(signal ? { signal } : {}) });
      if (r.needs) {
        const kind = submitKind(r.needs.label) ?? "outside";
        const { item, why } = goAheadItem(kind, r.needs.label, r.needs.url);
        const pass = link.passFor(sid, lane, { ...ask, ...(r.tab !== undefined ? { tab: r.tab } : {}) }, r.needs.label);
        // Said to the mate only where its runner can't ask (an older Friday, an own model's run): the click isn't done.
        return { output: `${why} That waits for the person's go-ahead, and Friday couldn't ask them from here, so it wasn't clicked. Tell them what you were about to do.`, isError: true, goAhead: { tag: kind, item, why, pass } };
      }
      if (r.image) return { output: r.output, content: [{ type: "image", data: r.image.data, mimeType: r.image.mime }, { type: "text", text: r.output }], ...(r.ok ? {} : { isError: true }) };
      return { output: r.output || (r.ok ? "Done." : "Chrome couldn't do that."), ...(r.ok ? {} : { isError: true }) };
    },
  };
}

/**
 * What the extension reaches with its token (and nothing else): the crew and a mate's chat, a message to a mate, what waits on the
 * person and their answer, stopping a mate (Take back), and keeping a passage in a mate's Knowledge. Each is Friday's own route,
 * passed as Friday's own page would ask it (app.ts chromeEntry), with that route's own checks.
 */
export const CHROME_ROUTES: [string, RegExp][] = [
  ["GET", /^\/api\/chrome\/crew$/],
  ["POST", /^\/api\/chrome\/(keep|forget)$/],
  ["GET", /^\/api\/sessions\/[\w-]{4,40}\/history$/],
  ["POST", /^\/api\/sessions\/[\w-]{4,40}\/instruct$/],
  ["GET", /^\/api\/needs-you$/],
  ["POST", /^\/api\/needs-you\/answer$/],
  ["POST", /^\/api\/teammates\/[\w-]{4,40}\/stop$/],
];

/** An unpacked extension's page or service worker, by its origin (32 letters a–p). */
export const extensionOrigin = (o: unknown): boolean => typeof o === "string" && /^chrome-extension:\/\/[a-p]{32}$/.test(o);

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * How a request reaches Friday as the extension's: "pair" (the code, sent once from its side panel), "token" (one of
 * CHROME_ROUTES, with its token), or null (not the extension's: Friday's usual rules). Only on this computer's own address, and
 * only from an extension's page or with no page at all: another site's page is never let through this way.
 */
export function chromeRequest(method: string, pathname: string, h: { host?: string; origin?: string | string[]; [k: string]: unknown }): "pair" | "token" | null {
  if (!LOCAL_HOST.test(String(h.host ?? ""))) return null;
  const origin = h.origin;
  if (origin !== undefined && !extensionOrigin(origin)) return null;
  if (method === "POST" && pathname === "/api/chrome/pair") return extensionOrigin(origin) ? "pair" : null;
  if (typeof h["x-friday-chrome"] !== "string") return null;
  return CHROME_ROUTES.some(([m, re]) => m === method && re.test(pathname)) ? "token" : null;
}

/** The extension's socket: from an extension's page, on this computer's own address. */
export const chromeSocket = (pathname: string, h: { host?: string; origin?: string }): boolean => pathname === "/chrome/ws" && LOCAL_HOST.test(String(h.host ?? "")) && extensionOrigin(h.origin);

/** The extension's files, as Friday ships them: beside the app's bundle, at the repository's root in development, or FRIDAY_CHROME_EXT. */
export function chromeExtensionSource(here: string, cwd = process.cwd()): string | null {
  const tries = [process.env.FRIDAY_CHROME_EXT, path.join(here, "chrome-extension"), path.join(here, "..", "chrome-extension"), path.join(here, "..", "extension"), path.join(cwd, "extension")];
  for (const t of tries) if (t && existsSync(path.join(t, "manifest.json"))) return t;
  return null;
}

/**
 * The extension copied into Friday's own folder (`dest`), where Chrome loads it from: the same place across Friday's updates, so
 * Load unpacked is done once, and each update's files replace the last's there (Chrome reads them again on its next start, or
 * with the extension's reload).
 */
export async function placeExtension(from: string, dest: string): Promise<string> {
  await rm(dest, { recursive: true, force: true });
  await cp(from, dest, { recursive: true });
  return dest;
}

/**
 * Where Friday puts the extension for Load unpacked: ~/Friday/Friday for Chrome, a folder a person can see and find in the picker
 * Chrome opens (Arun, 2026-11-30: "make the extension folder easy to find and get on mac and others as well because it is hard to
 * load unpacked"). It was ~/.friday/chrome-extension, which macOS and Linux hide from Finder and from that picker.
 */
export const visibleExtensionFolder = (home: string) => path.join(home, "Friday", "Friday for Chrome");

/** Whether the folder holds this build's extension: its manifest the same as the one Friday ships. */
export async function extensionCurrent(from: string, dest: string): Promise<boolean> {
  const [a, b] = await Promise.all([readFile(path.join(from, "manifest.json"), "utf8").catch(() => null), readFile(path.join(dest, "manifest.json"), "utf8").catch(() => null)]);
  return a !== null && a === b;
}

/**
 * The extension put where Settings names it, when it isn't there or is an older build's, and refreshed where an earlier Friday put
 * it (`also`), so a Chrome that loaded it from there still gets this build's when it reloads.
 */
export async function keepExtension(from: string, dest: string, also: readonly string[] = []): Promise<string> {
  if (!(await extensionCurrent(from, dest))) await placeExtension(from, dest);
  for (const old of also) if (existsSync(old) && !(await extensionCurrent(from, old))) await placeExtension(from, old).catch(() => undefined);
  return dest;
}

/** A browser on this computer that takes the extension: its name, its extensions page, and the program that opens that page. */
export interface ChromeBrowserApp {
  id: "chrome" | "edge" | "brave" | "arc" | "vivaldi" | "chromium";
  name: string;
  /** Its extensions page, as its address bar takes it. */
  page: string;
  /** The program, run with the page as its argument (a browser already open hands it to its window). */
  bin: string;
}

/**
 * The browsers on this computer that take a Chrome extension (Chrome first), found where each installs on macOS, Windows and Linux.
 * Arc has no side panel, so the extension's panel won't open there: it is listed last, and Settings says so.
 */
export function chromeBrowsers(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string, has: (p: string) => boolean = existsSync, onPath: (name: string) => string | null = () => null): ChromeBrowserApp[] {
  const out: ChromeBrowserApp[] = [];
  const add = (id: ChromeBrowserApp["id"], name: string, page: string, bins: string[]) => {
    const bin = bins.find((b) => (path.isAbsolute(b) || /^[A-Za-z]:\\/.test(b) ? has(b) : !!onPath(b)));
    if (bin) out.push({ id, name, page, bin: path.isAbsolute(bin) || /^[A-Za-z]:\\/.test(bin) ? bin : onPath(bin)! });
  };
  if (platform === "darwin") {
    // macOS paths with "/" wherever this runs (a test of this on Windows; path.win32 for Windows below).
    const mac = (app: string, exe: string) => ["/Applications", path.posix.join(home, "Applications")].map((d) => path.posix.join(d, `${app}.app`, "Contents", "MacOS", exe));
    add("chrome", "Chrome", "chrome://extensions", mac("Google Chrome", "Google Chrome"));
    add("edge", "Edge", "edge://extensions", mac("Microsoft Edge", "Microsoft Edge"));
    add("brave", "Brave", "brave://extensions", mac("Brave Browser", "Brave Browser"));
    add("vivaldi", "Vivaldi", "vivaldi://extensions", mac("Vivaldi", "Vivaldi"));
    add("chromium", "Chromium", "chrome://extensions", mac("Chromium", "Chromium"));
    add("arc", "Arc", "chrome://extensions", mac("Arc", "Arc"));
  } else if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    const win = (...rest: string[]) => roots.map((r) => path.win32.join(r, ...rest));
    add("chrome", "Chrome", "chrome://extensions", win("Google", "Chrome", "Application", "chrome.exe"));
    add("edge", "Edge", "edge://extensions", win("Microsoft", "Edge", "Application", "msedge.exe"));
    add("brave", "Brave", "brave://extensions", win("BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
    add("vivaldi", "Vivaldi", "vivaldi://extensions", win("Vivaldi", "Application", "vivaldi.exe"));
    add("chromium", "Chromium", "chrome://extensions", win("Chromium", "Application", "chrome.exe"));
  } else {
    add("chrome", "Chrome", "chrome://extensions", ["google-chrome", "google-chrome-stable"]);
    add("edge", "Edge", "edge://extensions", ["microsoft-edge", "microsoft-edge-stable"]);
    add("brave", "Brave", "brave://extensions", ["brave-browser", "brave"]);
    add("vivaldi", "Vivaldi", "vivaldi://extensions", ["vivaldi", "vivaldi-stable"]);
    add("chromium", "Chromium", "chrome://extensions", ["chromium", "chromium-browser"]);
  }
  return out;
}

/**
 * Web walks, the runner's half (spec 19, phase 1; walk.ts, walk-run.ts): `walk.run` walks one width of a planned walk against the
 * project's dev server and records it, and `walk.context` reads the project's own e2e specs that touch the changed pages, for the
 * planner. Recorded by the desktop app this runner runs in (desktop-capture.ts recordWalk, the open-source app's own process), else by
 * Chrome through playwright-core when the runner runs from source (a developer's, the test suite). Never throws: what went wrong is in
 * `error`, which the check shows as Not proven with the one missing thing.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { normalizeWalk, WALK_SIZES, type WalkSpec, type WalkWidth } from "../walk.js";
import { encodeWalk } from "../walk-encode.js";
import { runWalk, whereInStack, whereOf, type WalkDriver, type WalkRun } from "../walk-run.js";
import { canScreenshot, walkInProcess } from "./screenshot.js";

export interface WalkAsk {
  /** The dev server, "http://localhost:3000". */
  base: string;
  spec: WalkSpec;
  width: WalkWidth;
  /** The most this walk may take, in ms. */
  ms: number;
  /** Friday's own address on this computer, never walked. */
  own?: string;
}
export type Walked = (WalkRun & { width: WalkWidth; video?: string; mp4?: string; gif?: string; frame?: string; error?: string }) | { error: string };

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/i;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The ask, checked: a page on this computer, a walk in the step language, a width, and a time limit of at most three minutes. */
export function walkAskOf(params: Record<string, unknown>): WalkAsk | { error: string } {
  let base: URL;
  try {
    base = new URL(String(params.base ?? ""));
  } catch {
    return { error: "The walk needs the dev server's address." };
  }
  if (!/^https?:$/.test(base.protocol) || !LOCAL.test(base.hostname)) return { error: "Only a page served on this computer (localhost) can be walked." };
  const spec = normalizeWalk(params.spec);
  if (!spec) return { error: "That walk has no step to take." };
  const ms = Math.max(5_000, Math.min(180_000, Number(params.ms) || 120_000));
  return { base: base.origin, spec, width: params.width === "phone" ? "phone" : "desktop", ms, ...(typeof params.own === "string" ? { own: params.own } : {}) };
}

/** One width of a walk, recorded. */
export async function walkWeb(params: Record<string, unknown>): Promise<Walked> {
  const ask = walkAskOf(params);
  if ("error" in ask) return ask;
  const inProc = walkInProcess();
  if (inProc) return (await inProc(ask)) as Walked;
  if (canScreenshot()) return { error: "Walks are recorded by a newer Friday desktop app. Update it to walk the page." };
  return walkWithBrowser(ask);
}

// ── Chrome through playwright-core ─────────────────────────────────────────────────────────────────────────────

/** The little of playwright-core used here, described rather than imported (it is a developer's package; runner/preview-check.ts). */
interface PwPage {
  on(event: "console", f: (m: { type(): string; text(): string; location(): { url?: string; lineNumber?: number } }) => void): void;
  on(event: "pageerror", f: (e: Error) => void): void;
  on(event: "response", f: (r: { status(): number; url(): string; request(): { method(): string; resourceType(): string }; text(): Promise<string> }) => void): void;
  on(event: "requestfailed", f: (r: { url(): string; method(): string; failure(): { errorText: string } | null }) => void): void;
  goto(url: string, o: { waitUntil: "load"; timeout: number }): Promise<unknown>;
  evaluate(js: string): Promise<unknown>;
  route(match: string, f: (r: { request(): { isNavigationRequest(): boolean; url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => unknown): Promise<void>;
  mouse: { click(x: number, y: number): Promise<void> };
  keyboard: { insertText(t: string): Promise<void>; press(k: string): Promise<void> };
  emulateMedia(o: { reducedMotion: "reduce" }): Promise<void>;
}
interface PwCdp {
  send(method: string, params?: object): Promise<unknown>;
  on(event: "Page.screencastFrame", f: (e: { data: string; sessionId: number }) => void): void;
}
interface PwContext {
  newPage(): Promise<PwPage>;
  newCDPSession(page: PwPage): Promise<PwCdp>;
  close(): Promise<void>;
}
interface PwBrowser {
  newContext(o: { viewport: { width: number; height: number }; deviceScaleFactor: number; isMobile?: boolean; hasTouch?: boolean }): Promise<PwContext>;
  close(): Promise<void>;
}
interface Pw {
  chromium: { launch(o: { headless: boolean; channel?: string }): Promise<PwBrowser> };
}

async function walkWithBrowser(ask: WalkAsk): Promise<Walked> {
  const name = "playwright-core";
  let pw: Pw;
  try {
    pw = (await import(name)) as Pw;
  } catch {
    return { error: "Walks are recorded by the Friday desktop app. Open this folder there to walk the page." };
  }
  const { width, height } = WALK_SIZES[ask.width];
  let browser: PwBrowser | null = null;
  const started = Date.now();
  try {
    browser = await pw.chromium.launch({ headless: true, ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) });
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.emulateMedia({ reducedMotion: "reduce" }).catch(() => {});
    const origin = ask.base;
    await page.route("**/*", (r) => {
      const to = r.request().url();
      const own = ask.own && to.startsWith(ask.own);
      return (r.request().isNavigationRequest() && new URL(to).origin !== origin) || own ? r.abort() : r.continue();
    });
    const consoleLines: { text: string; where?: string; t: number }[] = [];
    const network: { method: string; url: string; status: number; body?: string; t: number }[] = [];
    page.on("console", (m) => {
      if (m.type() !== "error" || consoleLines.length >= 30) return;
      const loc = m.location();
      // A failed request is said once, in the network list, not again as a console line.
      if (/^Failed to load resource/.test(m.text())) return;
      const where = whereOf(loc.url, loc.lineNumber);
      consoleLines.push({ text: m.text(), ...(where ? { where } : {}), t: Date.now() });
    });
    page.on("pageerror", (e) => {
      const where = whereInStack(e.stack);
      consoleLines.length < 30 && consoleLines.push({ text: `${e.name && e.name !== "Error" ? `${e.name}: ` : ""}${e.message}`, ...(where ? { where } : {}), t: Date.now() });
    });
    page.on("response", (r) => {
      if (r.status() < 400 || network.length >= 30) return;
      const row: { method: string; url: string; status: number; body?: string; t: number } = { method: r.request().method(), url: r.url(), status: r.status(), t: Date.now() };
      network.push(row);
      if (/fetch|xhr/.test(r.request().resourceType()))
        void r.text().then(
          (b) => (row.body = b.slice(0, 400)),
          () => {},
        );
    });
    page.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "";
      if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(why) || network.length >= 30) return;
      network.push({ method: r.method(), url: r.url(), status: 0, body: why, t: Date.now() });
    });
    const frames: [number, string][] = [];
    const cdp = await ctx.newCDPSession(page);
    let t0 = 0;
    let recording = false;
    cdp.on("Page.screencastFrame", (f) => {
      if (recording) frames.push([Date.now() - t0, f.data]);
      void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    const d: WalkDriver = {
      goto: (url) =>
        page.goto(url, { waitUntil: "load", timeout: 30_000 }).then(
          () => null,
          (e: Error) => (/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE/.test(e.message) ? `nothing is serving at ${url}` : `${url} didn't load`),
        ),
      run: <T,>(js: string) => page.evaluate(js) as Promise<T>,
      click: (x, y) => page.mouse.click(x, y),
      insertText: (t) => page.keyboard.insertText(t),
      key: (k) => page.keyboard.press(k === "Space" ? " " : k),
      sleep,
      now: Date.now,
      logs: () => ({ console: consoleLines, network }),
    };
    const walked = await runWalk(d, ask.spec, {
      base: ask.base,
      width,
      height,
      deadline: started + ask.ms,
      begin: () => {
        t0 = Date.now();
        recording = true;
        void cdp.send("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: width, maxHeight: height, everyNthFrame: 1 }).catch(() => {});
        return t0;
      },
    });
    // A still page sends no new frame: one more asked for at the end keeps the last moment in the video.
    await sleep(120);
    await cdp.send("Page.stopScreencast").catch(() => {});
    recording = false;
    if (walked.ok === null && !walked.durationMs) return { ...walked, width: ask.width, error: walked.why ?? "The page couldn't be walked." };
    if (frames[0] && frames[0][0] > 0) frames[0][0] = 0;
    const maker = await ctx.newPage();
    const enc = await encodeWalk((js) => maker.evaluate(js), frames, { width, height, durationMs: walked.durationMs, beats: walked.beats, ...(walked.failAt !== undefined ? { still: walked.failAt } : {}) });
    return { ...walked, width: ask.width, ...(enc.data ? { video: enc.data } : {}), ...(enc.gif ? { gif: enc.gif } : {}), ...(enc.mp4 ? { mp4: enc.mp4 } : {}), ...(enc.still ? { frame: enc.still } : {}), ...(enc.error ? { error: enc.error } : {}) };
  } catch (e) {
    return { error: `Couldn't walk the page: ${(e as Error).message.split("\n")[0]}` };
  } finally {
    await browser?.close().catch(() => {});
  }
}

// ── The project's own e2e specs ────────────────────────────────────────────────────────────────────────────────

const SPEC_FILE = /\.(?:spec|test|cy|e2e)\.[cm]?[jt]sx?$/;
const SPEC_DIRS = ["e2e", "tests/e2e", "test/e2e", "playwright", "cypress/e2e", "cypress/integration", "tests", "test"];
const BROWSER = /\b(page\.goto|cy\.visit|getByRole|getByText|getByLabel)\b/;

/**
 * The project's browser specs (Playwright, Cypress) that visit one of the changed pages, most specific first: at most two, each cut to
 * 6,000 characters. Reads at most 80 files under the usual folders; nothing is run.
 */
export async function walkContext(cwd: string, pages: readonly string[]): Promise<{ e2e: { file: string; text: string }[] }> {
  const found: { file: string; text: string; score: number }[] = [];
  let read = 0;
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (read >= 80 || depth > 3) return;
    const entries = await readdir(path.join(cwd, dir), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (read >= 80) return;
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) await visit(rel, depth + 1);
      else if (SPEC_FILE.test(e.name)) {
        const full = path.join(cwd, rel);
        if (((await stat(full).catch(() => null))?.size ?? 1e9) > 200_000) continue;
        read++;
        const text = await readFile(full, "utf8").catch(() => "");
        if (!BROWSER.test(text)) continue;
        const score = pages.reduce((s, p) => s + (p !== "/" && new RegExp(`["'\`]${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`?#/]`).test(text) ? 3 : p === "/" && /goto\(\s*["'`]\/["'`]|visit\(\s*["'`]\/["'`]/.test(text) ? 1 : 0), 0);
        if (score) found.push({ file: rel, text: text.slice(0, 6000), score });
      }
    }
  };
  for (const d of SPEC_DIRS) await visit(d, 0);
  const seen = new Set<string>();
  return { e2e: found.sort((a, b) => b.score - a.score).filter((f) => (seen.has(f.file) ? false : (seen.add(f.file), true))).slice(0, 2).map(({ file, text }) => ({ file, text })) };
}

export { sleep as walkSleep };

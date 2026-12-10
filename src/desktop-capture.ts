// preview_screenshot's picture (src/agent-mesh.ts, src/runner/screenshot.ts): a page on this computer, drawn in an offscreen
// window of this app's own process and captured. Nothing opens and nothing new shows in the Dock, where each headless Chrome a
// coding tool launched to look at its page put a second Chrome (Arun, 2026-10-19). Offscreen windows draw at 1x, so the picture is
// the size asked for, not twice it on a Retina screen, which is all a model reads anyway.
import { BrowserWindow, nativeImage, session, type NativeImage } from "electron";
import { ownLocalApp } from "./browser-driver.js";
import { encodeScript, GIF_MAX_BYTES, gifTries, walkPage, type ClipMark, type ClipTarget } from "./clip-walk.js";
import { fastStartMp4 } from "./mp4-faststart.js";
import { CLIP, webmWithDuration } from "./preview-check.js";
import { WALK_SIZES } from "./walk.js";
import { encodeWalk } from "./walk-encode.js";
import { runWalk, whereOf } from "./walk-run.js";

export interface CaptureAsk {
  url: string;
  width: number;
  height: number;
  fullPage: boolean;
  /** Also report the page's console errors (a preview check, src/preview-check.ts). */
  console?: boolean;
  /** Friday's own address when it runs on this computer (runner/screenshot.ts): never captured, by name or by a redirect. */
  own?: string;
}

/** `cut`: a whole page taller than MAX_PAGE, captured down to there. */
export type CaptureResult = { data: string; mimeType: string; width: number; height: number; cut?: boolean; errors?: string[] } | { error: string };

/** The tallest whole page captured: taller is cut there (a model shrinks a picture that long until it can't read it anyway). */
const MAX_PAGE = 4000;
/** Over this a PNG goes as a JPEG: Claude takes at most 5 MB a picture. */
const MAX_PNG = 3_500_000;

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
const clamp = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : fallback);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Its own session, in memory: no cookies or storage shared with Friday's window, and nothing a page asks for is granted. */
function shots(own?: unknown) {
  const s = session.fromPartition("friday-screenshots");
  s.setPermissionRequestHandler((_wc, _p, grant) => grant(false));
  // Friday's own page, loaded here, would be Friday's own origin drawn for an agent: its other sessions in the picture, and a
  // clip's walk pressing what it finds there. Every request of these windows to it is refused, whatever led there (the address
  // asked for, a redirect, a frame, a script), as the agents' browser is held off it (Security M3).
  if (typeof own === "string" && own) s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: ownLocalApp(d.url, own) }));
  return s;
}
const OWN_PAGE = "That is Friday's own page, which isn't captured or recorded.";

export async function capturePreview(ask: CaptureAsk): Promise<CaptureResult> {
  let url: URL;
  try {
    url = new URL(String(ask.url));
  } catch {
    return { error: "Give the page's address, e.g. http://localhost:5173/." };
  }
  // Only this computer's pages, whatever asked: the server checks too.
  if (!/^https?:$/.test(url.protocol) || !LOCAL.test(url.hostname)) return { error: "Only a page served on this machine (localhost) can be captured." };
  if (typeof ask.own === "string" && ownLocalApp(url.toString(), ask.own)) return { error: OWN_PAGE };
  const width = clamp(ask.width, 1280, 320, 2560);
  const height = clamp(ask.height, 900, 240, 2000);
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: shots(ask.own), backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  // What the page logs as an error while it loads and draws, for a preview check (Arun, 2026-11-19: "shows you screenshots before
  // you look"). Electron's event carries the level as a word since 35 and as a number before; an uncaught exception arrives as one.
  const errors: string[] = [];
  if (ask.console) {
    wc.on("console-message", (...a: unknown[]) => {
      const d = a[0] as { level?: unknown; message?: unknown };
      const level = typeof d?.level === "string" ? d.level : a[1] === 3 ? "error" : "";
      const message = typeof d?.message === "string" ? d.message : typeof a[2] === "string" ? a[2] : "";
      if (level === "error" && message && errors.length < 20) errors.push(message);
    });
    wc.on("render-process-gone", () => errors.push("The page crashed."));
  }
  try {
    try {
      await Promise.race([wc.loadURL(url.toString()), sleep(30_000).then(() => Promise.reject(new Error("timeout")))]);
    } catch (e) {
      const m = (e as Error).message;
      if (/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(m)) return { error: `Nothing is serving at ${url}. Start its dev server first (in the background), then try again.` };
      // A page still fetching something after 30 seconds is drawn as it stands; one that failed outright isn't.
      if (m !== "timeout" && !/ERR_ABORTED/.test(m)) return { error: `${url} didn't load: ${m}` };
    }
    // Scrollbars hidden, as a Mac shows them; then its fonts, two frames drawn, and a moment for an app that renders after load.
    await wc.insertCSS("::-webkit-scrollbar { display: none !important; }").catch(() => {});
    await Promise.race([wc.executeJavaScript("document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))"), sleep(3000)]).catch(() => {});
    await sleep(300);
    let img: NativeImage;
    let cut = false;
    if (ask.fullPage) {
      // Through the page's debugger, as Chrome's own full-page capture is, so a section sized to the window (100vh) keeps its size.
      const tall = Number(await wc.executeJavaScript("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)").catch(() => height)) || height;
      cut = tall > MAX_PAGE;
      wc.debugger.attach("1.3");
      const r = (await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(height, Math.min(tall, MAX_PAGE)), scale: 1 } })) as { data: string };
      img = nativeImage.createFromBuffer(Buffer.from(r.data, "base64"));
    } else img = await wc.capturePage();
    if (img.isEmpty()) return { error: `${url} drew nothing to capture.` };
    const size = img.getSize();
    const png = img.toPNG();
    const [buf, mimeType] = png.length > MAX_PNG ? [img.toJPEG(80), "image/jpeg"] : [png, "image/png"];
    return { data: buf.toString("base64"), mimeType, width: size.width, height: size.height, ...(cut ? { cut: true } : {}), ...(ask.console ? { errors } : {}) };
  } catch (e) {
    return { error: `The screenshot couldn't be taken: ${(e as Error).message}` };
  } finally {
    win.destroy();
  }
}

// ── Proof clips ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A proof clip (Arun, 2026-11-21: "1. Speed baseline, Today with Tonight, and proof clips."; then "i want this proof clips to be very
 * advanced.... and can be toggled on or off"): a walk through what changed on the page, recorded the way the screenshot is taken, in an
 * offscreen window of this app's own process, with nothing opening on the screen. The walk (src/clip-walk.ts) visits the words the
 * change added, presses what may be pressed among them, and says so; with none on the page, it scrolls the page through.
 *
 * No video library comes with the app, so the clip is made with what Chromium already has. The offscreen window hands over each frame
 * it draws, with when it drew it. Then, in a world of its own on the same page (an isolated world: the page's scripts can't see it, nor
 * it theirs), the frames are played onto a canvas that is never put on the page, with the cursor, ring and captions drawn over them, at
 * the pace they were drawn, while MediaRecorder turns the canvas into WebM. A second window for that would be tidier, but an offscreen
 * window won't load a blank page of its own.
 */
export interface ClipAsk {
  url: string;
  width: number;
  height: number;
  /** Friday's own address when it runs on this computer (runner/screenshot.ts): never recorded, by name or by a redirect. */
  own?: string;
  /** The words the change added, to visit (the runner reads them from the diff). */
  targets?: ClipTarget[];
  /** Where to scroll to instead (the "before" clip, walked to where the "after" one stopped). */
  stops?: number[];
  /** A word kept in the corner the whole clip: "Before". */
  badge?: string;
}
export type ClipResult = { data: string; mimeType: string; width: number; height: number; durationMs: number; marks: ClipMark[]; errors: string[]; stops: number[]; gif?: string; /** The same walk as H.264 in a fast-start MP4, base64, when this app can record one. */ mp4?: string } | { error: string };

/** The frames asked for each second and the most a clip may weigh are the runner's too (src/preview-check.ts CLIP). */
const { fps: FPS, maxBytes: MAX_CLIP } = CLIP;
/** The isolated world the walk and the making run in: any number the page's own scripts don't use (they run in world 0). */
const CLIP_WORLD = 1771;

type Frame = { t: number; jpeg: Buffer };

/** A clip of a page on this computer at this size, walked through what changed, or what went wrong. Never throws. */
export async function recordClip(ask: ClipAsk): Promise<ClipResult> {
  let url: URL;
  try {
    url = new URL(String(ask.url));
  } catch {
    return { error: "Give the page's address, e.g. http://localhost:5173/." };
  }
  // Only this computer's pages, whatever asked: the runner checks too.
  if (!/^https?:$/.test(url.protocol) || !LOCAL.test(url.hostname)) return { error: "Only a page served on this machine (localhost) can be recorded." };
  if (typeof ask.own === "string" && ownLocalApp(url.toString(), ask.own)) return { error: OWN_PAGE };
  const width = clamp(ask.width, 1280, 320, 1920);
  const height = clamp(ask.height, 800, 240, 1200);
  const targets = (Array.isArray(ask.targets) ? ask.targets : []).filter((t) => t && typeof t.text === "string").slice(0, 3).map((t) => ({ text: t.text.slice(0, 80) }));
  const stops = (Array.isArray(ask.stops) ? ask.stops : []).filter((y) => Number.isFinite(y)).slice(0, 3);
  const badge = typeof ask.badge === "string" ? ask.badge.slice(0, 24) : undefined;
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: shots(ask.own), backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.setFrameRate(FPS);
  // A press never takes the page off this app: a link to anywhere else, or a redirect there, is refused.
  const offApp = (e: Electron.Event, to: string) => {
    try {
      if (new URL(to).origin !== url.origin) e.preventDefault();
    } catch {
      e.preventDefault();
    }
  };
  wc.on("will-navigate", offApp);
  wc.on("will-redirect", offApp);
  const errors: string[] = [];
  wc.on("console-message", (...a: unknown[]) => {
    const d = a[0] as { level?: unknown; message?: unknown };
    const level = typeof d?.level === "string" ? d.level : a[1] === 3 ? "error" : "";
    const message = typeof d?.message === "string" ? d.message : typeof a[2] === "string" ? a[2] : "";
    if (level === "error" && message && errors.length < 20) errors.push(message);
  });
  wc.on("render-process-gone", () => errors.push("The page crashed."));
  const frames: Frame[] = [];
  let t0 = 0;
  let recording = false;
  let last: NativeImage | null = null;
  // Only frames drawn while recording are kept; the last one drawn before is the clip's first, so a still page has one too.
  wc.on("paint", (_e, _dirty, image) => {
    if (!recording) return void (last = image);
    if (!image.isEmpty()) frames.push({ t: Date.now() - t0, jpeg: image.toJPEG(80) });
  });
  const run = <T,>(code: string) => wc.executeJavaScriptInIsolatedWorld(CLIP_WORLD, [{ code }]) as Promise<T>;
  try {
    try {
      await Promise.race([wc.loadURL(url.toString()), sleep(30_000).then(() => Promise.reject(new Error("timeout")))]);
    } catch (e) {
      const m = (e as Error).message;
      if (/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(m)) return { error: `Nothing is serving at ${url}. Start its dev server first, then try again.` };
      if (m !== "timeout" && !/ERR_ABORTED/.test(m)) return { error: `${url} didn't load: ${m}` };
    }
    await wc.insertCSS("::-webkit-scrollbar { display: none !important; }").catch(() => {});
    await Promise.race([wc.executeJavaScript("document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))"), sleep(3000)]).catch(() => {});
    await sleep(300);
    t0 = Date.now();
    recording = true;
    const first = last ?? (await wc.capturePage().catch(() => null));
    if (first && !first.isEmpty()) frames.push({ t: 0, jpeg: first.toJPEG(80) });
    // A page that doesn't change draws nothing new: asking for a frame now and then keeps a still page's clip moving in time.
    const tick = setInterval(() => wc.invalidate(), 1000 / FPS);
    let walked;
    try {
      walked = await walkPage({ run, sleep: (ms) => sleep(ms).then(() => {}), now: Date.now }, { t0, width, height, targets, stops });
    } finally {
      clearInterval(tick);
      recording = false;
    }
    if (!frames.length) return { error: `${url} drew nothing to record.` };
    // Made again more lightly when it comes out too heavy to keep beside a chat.
    // The GIF is made once, with the first video: a lighter video doesn't change it.
    let gif: string | undefined;
    for (const bitrate of [2_500_000, 1_200_000, 600_000]) {
      await run("window.__fridayClip = []; 0");
      // In parts, so no one call carries the whole clip.
      for (let i = 0; i < frames.length; i += 20) await run(`window.__fridayClip.push(...${JSON.stringify(frames.slice(i, i + 20).map((f) => [f.t, f.jpeg.toString("base64")]))}); 0`);
      const out = await run<{ data?: string; gif?: string; mp4?: string; error?: string }>(encodeScript({ width, height, durationMs: walked.durationMs, fps: FPS, bitrate, beats: walked.beats, mp4: true, ...(badge ? { badge } : {}), ...(gif === undefined ? { gif: { tries: gifTries(width, height), maxBytes: GIF_MAX_BYTES } } : {}) }));
      if (gif === undefined) gif = out?.gif ?? "";
      if (!out?.data) return { error: out?.error || "The clip couldn't be made." };
      if ((out.data.length * 3) / 4 > MAX_CLIP && bitrate !== 600_000) continue;
      // Its length written in, so a player's bar can seek (MediaRecorder never says it).
      const data = Buffer.from(webmWithDuration(Buffer.from(out.data, "base64"), walked.durationMs)).toString("base64");
      // The MP4 as a player handed a file wants it: one index up front with the duration (MediaRecorder writes it in fragments).
      const mp4 = out.mp4 ? Buffer.from(fastStartMp4(Buffer.from(out.mp4, "base64"))).toString("base64") : undefined;
      return { data, mimeType: "video/webm", width, height, durationMs: walked.durationMs, marks: walked.marks, errors, stops: walked.stops, ...(gif ? { gif } : {}), ...(mp4 ? { mp4 } : {}) };
    }
    return { error: "The clip couldn't be made." };
  } catch (e) {
    return { error: `The clip couldn't be made: ${(e as Error).message}` };
  } finally {
    win.destroy();
  }
}

// ── Web walks ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A web walk (spec 19; walk.ts, walk-run.ts), recorded as a proof clip is: in an offscreen window of this app's own process, nothing
 * opening on the screen. Presses and typing are real input events sent to the window (sendInputEvent, insertText); the page's console
 * errors come from its console, and its failed requests (with a short body for a fetch that answered 400 or more) from its debugger's
 * network domain. The walk's scripts run in the clip's isolated world, so the page's own scripts never see them.
 */
export async function recordWalk(ask: { base: string; spec: import("./walk.js").WalkSpec; width: "desktop" | "phone"; ms: number; own?: string }): Promise<unknown> {
  let base: URL;
  try {
    base = new URL(String(ask.base));
  } catch {
    return { error: "The walk needs the dev server's address." };
  }
  if (!/^https?:$/.test(base.protocol) || !LOCAL.test(base.hostname)) return { error: "Only a page served on this machine (localhost) can be walked." };
  if (typeof ask.own === "string" && ownLocalApp(base.toString(), ask.own)) return { error: OWN_PAGE };
  const { width, height } = WALK_SIZES[ask.width === "phone" ? "phone" : "desktop"];
  const started = Date.now();
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: shots(ask.own), backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.setFrameRate(FPS);
  const offApp = (e: Electron.Event, to: string) => {
    try {
      if (new URL(to).origin !== base.origin) e.preventDefault();
    } catch {
      e.preventDefault();
    }
  };
  wc.on("will-navigate", offApp);
  wc.on("will-redirect", offApp);
  const consoleLines: { text: string; where?: string; t: number }[] = [];
  const network: { method: string; url: string; status: number; body?: string; t: number }[] = [];
  wc.on("console-message", (...a: unknown[]) => {
    const d = a[0] as { level?: unknown; message?: unknown; sourceId?: unknown; lineNumber?: unknown };
    const level = typeof d?.level === "string" ? d.level : a[1] === 3 ? "error" : "";
    const message = typeof d?.message === "string" ? d.message : typeof a[2] === "string" ? a[2] : "";
    const src = typeof d?.sourceId === "string" ? d.sourceId : typeof a[4] === "string" ? (a[4] as string) : undefined;
    const line = typeof d?.lineNumber === "number" ? d.lineNumber : typeof a[3] === "number" ? (a[3] as number) : undefined;
    if (level !== "error" || !message || consoleLines.length >= 30 || /^Failed to load resource/.test(message)) return;
    const where = whereOf(src, line);
    consoleLines.push({ text: message.replace(/^Uncaught\s+/, ""), ...(where ? { where } : {}), t: Date.now() });
  });
  wc.on("render-process-gone", () => consoleLines.push({ text: "The page crashed.", t: Date.now() }));
  // The network, through the page's debugger: what each request was, its status, and a failed fetch's body.
  const reqs = new Map<string, { method: string; url: string; status?: number; xhr?: boolean }>();
  try {
    wc.debugger.attach("1.3");
    await wc.debugger.sendCommand("Network.enable");
    await wc.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }).catch(() => {});
    wc.debugger.on("message", (_e, method, p: Record<string, any>) => {
      if (method === "Network.requestWillBeSent") reqs.set(p.requestId, { method: p.request?.method ?? "GET", url: p.request?.url ?? "", xhr: p.type === "XHR" || p.type === "Fetch" });
      else if (method === "Network.responseReceived") {
        const r = reqs.get(p.requestId);
        if (r) r.status = p.response?.status;
      } else if (method === "Network.loadingFinished") {
        const r = reqs.get(p.requestId);
        if (!r || (r.status ?? 0) < 400 || network.length >= 30) return;
        const row: { method: string; url: string; status: number; body?: string; t: number } = { method: r.method, url: r.url, status: r.status!, t: Date.now() };
        network.push(row);
        if (r.xhr)
          void (wc.debugger.sendCommand("Network.getResponseBody", { requestId: p.requestId }) as Promise<{ body?: string; base64Encoded?: boolean }>).then(
            (b) => (row.body = b.base64Encoded ? "" : String(b.body ?? "").slice(0, 400)),
            () => {},
          );
      } else if (method === "Network.loadingFailed") {
        const r = reqs.get(p.requestId);
        if (!r || p.canceled || /ERR_ABORTED/.test(String(p.errorText)) || network.length >= 30) return;
        network.push({ method: r.method, url: r.url, status: 0, body: String(p.errorText ?? ""), t: Date.now() });
      }
    });
  } catch {
    // Without the debugger the walk still runs; only its failed requests go unseen.
  }
  const frames: Frame[] = [];
  let t0 = 0;
  let recording = false;
  let last: NativeImage | null = null;
  wc.on("paint", (_e, _dirty, image) => {
    if (!recording) return void (last = image);
    if (!image.isEmpty()) frames.push({ t: Date.now() - t0, jpeg: image.toJPEG(80) });
  });
  const isolated = <T,>(code: string) => wc.executeJavaScriptInIsolatedWorld(CLIP_WORLD, [{ code }]) as Promise<T>;
  // A script in a page that is navigating never answers: given up on after a few seconds.
  const run = <T,>(code: string) => Promise.race([isolated<T>(code), sleep(6000).then(() => Promise.reject(new Error("timeout")))]) as Promise<T>;
  const send = (e: Electron.MouseInputEvent | Electron.KeyboardInputEvent) => wc.sendInputEvent(e as never);
  let tick: ReturnType<typeof setInterval> | undefined;
  try {
    const walked = await runWalk(
      {
        goto: async (to) => {
          try {
            await Promise.race([wc.loadURL(to), sleep(30_000).then(() => Promise.reject(new Error("timeout")))]);
            await wc.insertCSS("::-webkit-scrollbar { display: none !important; }").catch(() => {});
            return null;
          } catch (e) {
            const m = (e as Error).message;
            if (/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(m)) return `nothing is serving at ${to}`;
            return m === "timeout" || /ERR_ABORTED/.test(m) ? null : `${to} didn't load`;
          }
        },
        run,
        click: async (x, y) => {
          send({ type: "mouseMove", x, y });
          send({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
          await sleep(40);
          send({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        },
        insertText: (t) => wc.insertText(t),
        key: async (k) => {
          const keyCode = k === "Space" ? "Space" : k === "Escape" ? "Escape" : k;
          send({ type: "keyDown", keyCode });
          if (k === "Enter") send({ type: "char", keyCode: "\r" });
          send({ type: "keyUp", keyCode });
        },
        sleep: (ms) => sleep(ms).then(() => {}),
        now: Date.now,
        logs: () => ({ console: consoleLines, network }),
      },
      ask.spec,
      {
        base: base.origin,
        width,
        height,
        deadline: started + Math.min(180_000, Number(ask.ms) || 120_000),
        begin: () => {
          t0 = Date.now();
          recording = true;
          if (last && !last.isEmpty()) frames.push({ t: 0, jpeg: last.toJPEG(80) });
          tick = setInterval(() => wc.invalidate(), 1000 / FPS);
          return t0;
        },
      },
    );
    clearInterval(tick);
    recording = false;
    if (walked.ok === null && !walked.durationMs) return { ...walked, width: ask.width, error: walked.why ?? "The page couldn't be walked." };
    const enc = await encodeWalk(
      (js) => isolated(js),
      frames.map((f) => [f.t, f.jpeg.toString("base64")] as [number, string]),
      { width, height, durationMs: walked.durationMs, beats: walked.beats, mp4: true, ...(walked.failAt !== undefined ? { still: walked.failAt } : {}) },
    );
    return { ...walked, width: ask.width, ...(enc.data ? { video: enc.data } : {}), ...(enc.gif ? { gif: enc.gif } : {}), ...(enc.mp4 ? { mp4: enc.mp4 } : {}), ...(enc.still ? { frame: enc.still } : {}), ...(enc.error ? { error: enc.error } : {}) };
  } catch (e) {
    return { error: `The walk couldn't be recorded: ${(e as Error).message}` };
  } finally {
    clearInterval(tick);
    try {
      wc.debugger.detach();
    } catch {}
    win.destroy();
  }
}

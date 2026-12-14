/**
 * ACode's desktop app, the open-source edition: the same ACode as `npx github:AdelEddarai/adeloopcode` (start.ts), in a window of
 * its own instead of a browser tab. Built by scripts/build-local-desktop.mts and packaged by electron-builder; released from
 * GitHub Actions (.github/workflows/release.yml).
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, session, shell, systemPreferences } from "electron";
import { powerSaveBlocker } from "electron";
import { MAC_CSS, THEME_WATCH, WIN_CSS } from "../desktop-chrome.js";
import { registerNative } from "../desktop-native.js";
import { feedbackUrl, osName } from "../feedback.js";
import { defaultHome, diagnostics, installProcessLog, logLine, logPath, processLog } from "../diagnostics.js";
import { bootPage, bootPageUrl } from "./boot-page.js";
import { CrashGuard, errorPage, errorPageUrl, goneWords } from "./crash-recovery.js";
import { registerBrowser } from "./desktop-browser.js";
import { registerTray } from "./desktop-tray.js";
import { registerAlwaysOn } from "./desktop-always-on.js";
import { registerBeside } from "./desktop-beside.js";
import { pauseUntil } from "../beside.js";
import { registerQuickStart } from "./desktop-quick.js";
import { registerPointCapture } from "./desktop-point.js";
import { registerPageTools } from "./desktop-devtools.js";
import { registerHosts } from "./desktop-hosts.js";
import { appIconImage, dressDockIcon } from "./app-icon.js";
import { registerScreen } from "../desktop-screen.js";
import { registerTerminal, stopTerminals } from "../desktop-terminal.js";
import { beforeInstall, registerUpdates } from "../desktop-update.js";
import { killTools } from "../runner/spawn-cli.js";
import { setBrowserCaches, sizeOf } from "../runner/storage.js";
import { watchBorrowed } from "./borrowed.js";
import { isOwnUrl } from "./own-url.js";
import { refusesFrameNavigation } from "../frame-guard.js";
import { startLocal, type Started } from "./start.js";
import { KEY_HEADER, keyCookie } from "./local-key.js";
import { setWindowOpener } from "./window-opener.js";
import { capturePreview, recordClip, recordWalk } from "../desktop-capture.js";
import { useInProcessCapture } from "../runner/screenshot.js";
import { VSCODE_HELP, VSCODE_MENUS, type VsMenuItem } from "../vscode-menu.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/**
 * This process's log (diagnostics.ts), first of all: the server, runner and store all run in it, and an error in any of them showed
 * Electron's own dialog with a stack, or nothing, and was written nowhere. Now it is logged to <ACODE_HOME>/diagnostics/acode.log
 * and the app carries on, as the server and the runner do on their own (spec 13; Arun, 2026-11-24: "Go all out and fix these problems").
 */
installProcessLog(defaultHome(), { what: "The desktop app" });
// The page as built ahead (scripts/build-local-desktop.mts), so the app needs no bundler.
process.env.CLIENT_DIR ||= path.join(here, "client");

/**
 * A Mac or Linux app opened from the Dock gets the system's bare PATH, not the one your shell builds, which is where Homebrew,
 * nvm and ~/.local/bin put `claude`, `codex` and the rest. Read once from a login shell, five seconds at most, before anything
 * looks for a coding tool; a slow or broken shell profile leaves the PATH as it was.
 */
const loginPath: Promise<void> =
  process.platform === "win32"
    ? Promise.resolve()
    : new Promise((resolve) => {
        const sh = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
        const child = execFile(sh, ["-ilc", 'printf "__ACODE_PATH__%s__ACODE_PATH__" "$PATH"'], { timeout: 5000, env: { ...process.env, DISABLE_AUTO_UPDATE: "true" } }, (_err, out) => {
          const found = /__ACODE_PATH__(.*?)__ACODE_PATH__/s.exec(String(out ?? ""))?.[1];
          if (found) process.env.PATH = [...new Set([...found.split(":"), ...(process.env.PATH ?? "").split(":")].filter(Boolean))].join(":");
          resolve();
        });
        child.stdin?.end();
      });

let acode: Started | null = null;
let win: BrowserWindow | null = null;
/**
 * The crew, always on (desktop-always-on.ts, spec 24): the quit question, open at login, keep-awake while plugged in, the sleep
 * said. Set once the app is ready. The sessions' own windows are kept here too, so closing the last of ACode's windows is known.
 */
let alwaysOn: ReturnType<typeof registerAlwaysOn> | null = null;
const sessionWins = new Set<BrowserWindow>();
let trayRef: { tell: (title: string, text: string) => void } | null = null;
/** Quitting: the window going isn't a crash to recover from. */
let quitting = false;

/**
 * The window's page dying (out of memory on a long log, a GPU fault, the system killing it) left it white with nothing to press:
 * loaded again at once, three times a minute at most, then a small page of its own with Reload, Copy diagnostics and Show log
 * file (crash-recovery.ts). Each is logged with its reason.
 */
const crashes = new CrashGuard();
function recoverPage(reason: string, exitCode: number): void {
  const w = win;
  if (quitting || !w || w.isDestroyed()) return;
  logLine(reason === "clean-exit" ? "info" : "error", `The window's page ${goneWords(reason)} (${reason}, exit code ${exitCode})`);
  const next = crashes.gone(reason);
  if (next === "none" || !acode) return;
  if (next === "reload") {
    logLine("info", `Reloading the window (${crashes.recent} of ${crashes.max} in a minute)`);
    void w.loadURL(acode.url).catch(() => {});
    return;
  }
  // The error page dying too, again and again: left as it is rather than loaded for ever.
  if (crashes.recent > crashes.max + 2) return;
  logLine("error", `The window's page stopped ${crashes.recent} times in a minute: showing the error page`);
  void w.loadURL(errorPageUrl(errorPage({ reason, times: crashes.max }))).catch(() => {});
}
/**
 * Whether the window shows a page of its own now, the error page or the one shown while ACode starts (boot-page.ts), not the
 * app's: the error page's buttons are answered for it only, and neither gets the app's header styles or its theme watch.
 */
const onErrorPage = (wc: Electron.WebContents) => wc.getURL().startsWith("data:text/html");

// ── Keeping the computer awake while the team works and the person is away ──────────────────────────────────────────────
//
// As the product app keeps it awake while an agent runs (desktop/main.ts syncAwake): here, while away mode is on and the team has
// work in hand (a turn running or queued, a resume or wake due within two hours, a board being worked on), the Mac is kept from
// sleeping when idle, and the app from App Nap (prevent-app-suspension). Closing the lid still sleeps it, which the away switch
// says (Arun, 2026-10-28: "we need to ensure teams can work basically while you are away"). Asked every half minute.
let blocker: number | null = null;
async function syncAwake() {
  const want = !!acode && !!(await acode.awake?.().catch(() => false));
  if (want && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
  else if (!want && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}
setInterval(() => void syncAwake(), 30_000).unref();

/**
 * The window's own buttons: on Windows and Linux the title bar is hidden and its minimise, maximise and close drawn over the page's
 * top right (macOS keeps its traffic lights, set into the header). 38px tall, the height of the window's top row, so they sit in
 * that row and end where the page's panel begins: at 40 they ran 2px over its top edge and onto its rounded corner (Arun,
 * 2026-11-21: "it should sit flush with the header.... and not overlap it"). Clear, so behind them is the row itself in every look,
 * Frosted and a backdrop included, rather than a block of one colour; the symbols in the theme's ink.
 */
const OVERLAY = {
  dark: { color: "#00000000", symbolColor: "#ededed", height: 38 },
  light: { color: "#00000000", symbolColor: "#18181b", height: 38 },
} as const;
/** The window's own colour before the page paints: the page's (--bg). */
const WINDOW_BG = { dark: "#1c1c1c", light: "#fafaf9" } as const;
const themeFile = () => path.join(app.getPath("userData"), "theme");
/** The theme the page last showed, so the window opens in it rather than flashing the other one. */
function lastTheme(): "dark" | "light" {
  try {
    const t = readFileSync(themeFile(), "utf8").trim();
    if (t === "dark" || t === "light") return t;
  } catch {
    // Not chosen yet: the system's.
  }
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
}

/**
 * Frosted glass (Arun, 2026-11-16: "a frosted glass effect"): the window shows the desktop behind it through the system's own
 * blur, the macOS vibrancy the menu bar panel has, Windows 11's acrylic. Kept, so the window opens in it. Elsewhere the page draws
 * its own soft ground instead (html.glass without .glass-native).
 */
const glassFile = () => path.join(app.getPath("userData"), "glass");
const lastGlass = (): boolean => {
  try {
    return readFileSync(glassFile(), "utf8").trim() === "1";
  } catch {
    return false;
  }
};
const GLASS_NATIVE = process.platform === "darwin" || process.platform === "win32";
function setGlass(w: BrowserWindow, on: boolean, theme: "dark" | "light") {
  try {
    if (process.platform === "darwin") w.setVibrancy(on ? "under-window" : null);
    else if (process.platform === "win32") w.setBackgroundMaterial(on ? "acrylic" : "none");
    w.setBackgroundColor(on && GLASS_NATIVE ? "#00000000" : WINDOW_BG[theme]);
  } catch {
    // An older system without the material: the page's own glass ground stands in.
  }
}

/**
 * What a page of ACode's may open: a session in a window of its own (client/session-window.ts: ACode's own address with
 * `window=solo`; Arun, 2026-11-30, mock 2 in ACode Work HQ/product/designs/2026-11-30-sessions-plus), sized for one session, with
 * the main window's locked-down page settings. Anything else of ACode's stays in the window it was asked from; anything outside
 * ACode opens in the browser.
 */
function sessionWindowOr(own: (u: string) => boolean) {
  return ({ url: u }: { url: string }) => {
    if (own(u) && new URL(u).searchParams.get("window") === "solo") {
      return {
        action: "allow" as const,
        overrideBrowserWindowOptions: {
          width: 1040,
          height: 820,
          minWidth: 640,
          minHeight: 520,
          title: "ACode",
          backgroundColor: WINDOW_BG[lastTheme()],
          show: false,
          autoHideMenuBar: true,
          ...(process.platform === "darwin"
            ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 14 } }
            : { titleBarStyle: "hidden" as const, titleBarOverlay: OVERLAY[lastTheme()] }),
          webPreferences: { contextIsolation: true, sandbox: true, webviewTag: true, preload: path.join(here, "preload.cjs") },
        },
      };
    }
    if (!own(u) && /^https?:/.test(u)) void shell.openExternal(u);
    return { action: "deny" as const };
  };
}

/** A session's own window: the main window's rules for what its page may load and open, its chrome, and shown once drawn. */
function dressSessionWindow(child: BrowserWindow, own: (u: string) => boolean): void {
  const wc = child.webContents;
  if (APP_ICON && process.platform !== "darwin") child.setIcon(APP_ICON);
  sessionWins.add(child);
  alwaysOn?.windowOpened();
  child.on("closed", () => {
    sessionWins.delete(child);
    alwaysOn?.windowClosed();
  });
  wc.on("will-attach-webview", (_e, prefs) => {
    prefs.partition = "persist:preview";
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.sandbox = true;
    prefs.contextIsolation = true;
    delete prefs.preload;
  });
  wc.setWindowOpenHandler(sessionWindowOr(own));
  wc.on("did-create-window", (next) => dressSessionWindow(next, own));
  wc.on("will-navigate", (e, u) => {
    if (own(u)) return;
    e.preventDefault();
    if (/^https?:/.test(u)) void shell.openExternal(u);
  });
  wc.on("will-frame-navigate", (e) => {
    if (refusesFrameNavigation({ isMainFrame: e.isMainFrame, url: e.url, frameUrl: e.frame?.url, frameOrigin: e.frame?.origin, own })) e.preventDefault();
  });
  wc.on("did-finish-load", () => {
    if (onErrorPage(wc)) return;
    void wc.insertCSS(process.platform === "darwin" ? MAC_CSS : WIN_CSS);
    void wc.executeJavaScript(THEME_WATCH).catch(() => {});
  });
  child.once("ready-to-show", () => child.show());
}

function open(url: string) {
  // The Dock icon back with a window (it goes when the last one closes, ACode staying in the menu bar: spec 24).
  alwaysOn?.windowOpened();
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    // From the Dock, a second launch or the menu bar, ACode isn't the active app: focus() alone left its window behind the one
    // in front on macOS. It is brought forward too.
    if (process.platform === "darwin") app.focus({ steal: true });
    return win.focus();
  }
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    title: "ACode",
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    backgroundColor: lastGlass() && GLASS_NATIVE ? "#00000000" : WINDOW_BG[lastTheme()],
    ...(lastGlass() && process.platform === "darwin" ? { vibrancy: "under-window" as const, visualEffectState: "followWindow" as const } : {}),
    ...(lastGlass() && process.platform === "win32" ? { backgroundMaterial: "acrylic" as const } : {}),
    show: false,
    autoHideMenuBar: true,
    // No title bar: the page draws its own header there, as in the product app. On macOS the traffic lights sit in it, 14px down
    // (centre 20px down, Arun 2026-11-16: "move everything up slightly"), and the header's row lines up with them (style.css); elsewhere the window's buttons are drawn over its right end.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 14 } }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: OVERLAY[lastTheme()] }),
    // webviewTag: the Preview panel draws the app being built in a <webview>, locked down below.
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      webviewTag: true,
      preload: path.join(here, "preload.cjs"),
    },
  });
  // A preview's <webview> is somebody's dev server's page: its own cookie jar, nothing of Node's, and no permissions (location,
  // camera, external apps), whatever the page that made it asked for (lockPreview, set when the app starts). As in the product
  // app (desktop/main.ts).
  win.webContents.on("will-attach-webview", (_e, prefs) => {
    prefs.partition = "persist:preview";
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.sandbox = true;
    prefs.contextIsolation = true;
    delete prefs.preload;
  });
  // ACode's own keys while focus is inside Code's VS Code (a frame of another origin that keeps its keys from the page): ⌘E is the
  // Agents/Code switch and ⌘⌥B the agent column. before-input-event hears subframes too, so they are caught here and sent to the page
  // as the keys Code's handlers already know. Only while a subframe has focus: on the page itself its own handlers run.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat || input.shift) return;
    const mac = process.platform === "darwin";
    const mod = mac ? input.meta && !input.control : input.control && !input.meta;
    if (!mod) return;
    const key = input.key.toLowerCase();
    const wantMode = key === "e" && !input.alt;
    const wantAgent = input.alt && (input.code === "KeyB" || key === "b");
    if (!wantMode && !wantAgent) return;
    const wc = win?.webContents;
    const focused = wc?.focusedFrame;
    if (!wc || !focused || focused === wc.mainFrame) return;
    e.preventDefault();
    const code = wantMode ? "KeyE" : "KeyB";
    void wc
      .executeJavaScript(
        `window.dispatchEvent(new KeyboardEvent("keydown",{code:${JSON.stringify(code)},key:${JSON.stringify(code === "KeyE" ? "e" : "b")},metaKey:${mac},ctrlKey:${!mac},altKey:${wantAgent},bubbles:true,cancelable:true}))`,
      )
      .catch(() => {});
  });
  win.once("ready-to-show", () => win?.show());
  // Whether the window is in full screen, where macOS hides its buttons (preload.ts onFullScreen): the page guessed it from its
  // size, and a window that filled the screen or had just left full screen kept the guess, its back and forward buttons under
  // the traffic lights (Arun, 2026-10-29).
  const sayFull = () => win?.webContents.send("acode:full-screen", win.isFullScreen());
  win.on("enter-full-screen", sayFull);
  win.on("leave-full-screen", sayFull);
  // The product app's window chrome (desktop-chrome.ts): the header band that drags, with the window's buttons in it, and the
  // page laid out below it; and the page's light or dark choice reported back for the window's buttons.
  win.webContents.on("did-finish-load", () => {
    // Not on the error page: it has no header, and the theme watch would read it as light and turn the whole app light.
    if (!win || onErrorPage(win.webContents)) return;
    void win?.webContents.insertCSS(process.platform === "darwin" ? MAC_CSS : WIN_CSS);
    void win?.webContents.executeJavaScript(THEME_WATCH).catch(() => {});
  });
  // The window is ACode's, whatever a page calls itself.
  win.on("page-title-updated", (e) => e.preventDefault());
  // ACode's own pages stay in the window; anything else (GitHub, a docs link, ACode Team) opens in the browser.
  // Whichever ACode the window is on now: the one it opened on may have been replaced (begin, below).
  const own = (u: string) => !!acode && isOwnUrl(u, acode.url);
  win.webContents.setWindowOpenHandler(sessionWindowOr(own));
  // A session in a window of its own (client/session-window.ts): dressed as this one is.
  win.webContents.on("did-create-window", (child) => dressSessionWindow(child, own));
  win.webContents.on("will-navigate", (e, u) => {
    if (own(u)) return;
    e.preventDefault();
    if (/^https?:/.test(u)) void shell.openExternal(u);
  });
  // A page drawn from text in a frame with no origin of its own (a Work session's page an agent made, a live visual in the chat)
  // never leaves for another address: will-navigate above hears the window's own page only, and a frame's script could carry
  // what it read to anywhere in its address (Arun, 2026-10-28: "iron everything and ensure we are good… any logic errors").
  // What ACode itself puts in such a frame still loads (frame-guard.ts): a frame sandboxed from the start has no origin either,
  // so the first load of its frame page (page-csp.ts), or of a backdrop's walled-off file (backdrop.tsx), was refused and it
  // stayed blank. Only those paths; anywhere else is still refused.
  win.webContents.on("will-frame-navigate", (e) => {
    if (refusesFrameNavigation({ isMainFrame: e.isMainFrame, url: e.url, frameUrl: e.frame?.url, frameOrigin: e.frame?.origin, own })) e.preventDefault();
  });
  win.webContents.on("render-process-gone", (_e, d) => recoverPage(d.reason, d.exitCode));
  // A page stuck (a long synchronous render): said in the log, so a hang someone reports can be seen there.
  win.on("unresponsive", () => logLine("warn", "The window stopped responding"));
  win.on("responsive", () => logLine("info", "The window is responding again"));
  // Windows and Linux: with a crew, closing the window leaves ACode in the tray, the crew working (spec 24; Arun, 2026-12-08: "it
  // never stops"). Said once, from the tray, where it went.
  win.on("close", (e) => {
    if (quitting || !alwaysOn?.closeToTray()) return;
    e.preventDefault();
    win?.hide();
    if (!alwaysOn.toldTray()) trayRef?.tell("ACode is still running", "Your crew keeps working. Open ACode from here.");
  });
  win.on("closed", () => {
    win = null;
    alwaysOn?.windowClosed();
  });
  void win.loadURL(url);
}

/**
 * The Preview's cookie jar (persist:preview) granted nothing: no permission, device, or screen or window to capture. Set when the
 * app starts, before any page uses it: set only as the first webview was drawn, a page of that jar loaded before then (in a
 * window of its own) had Electron's default, which grants everything (Arun, 2026-10-28: "iron everything and
 * ensure we are good… any logic errors").
 */
function lockPreview(): void {
  const preview = session.fromPartition("persist:preview");
  preview.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  preview.setPermissionCheckHandler(() => false);
  preview.setDevicePermissionHandler(() => false);
  // No streams is a refusal.
  preview.setDisplayMediaRequestHandler((_r, cb) => {
    try {
      cb({});
    } catch {
      // The frame that asked has gone: nothing to refuse.
    }
  });
}

/**
 * The microphone, for voice input (client/voice.ts): ACode's own page may have it, sound only, never a camera; macOS asks the person
 * the first time (NSMicrophoneUsageDescription, scripts/oss-export.mts). A preview never may: it has its own jar, locked above
 * (lockPreview). Every other permission goes to ACode's own page alone.
 */
function allowMicrophone(): void {
  const s = session.defaultSession;
  const ours = (u: string) => !!acode && isOwnUrl(u, acode.url);
  s.setPermissionRequestHandler((_w, permission, cb, details) => {
    // Anything else, for ACode's own page only: a page the window was sent to elsewhere gets nothing it asks for.
    if (permission !== "media") return cb(ours(details.requestingUrl));
    const kinds = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    if (!ours(details.requestingUrl) || !kinds.length || kinds.some((k) => k !== "audio")) return cb(false);
    if (process.platform !== "darwin") return cb(true);
    const now = systemPreferences.getMediaAccessStatus("microphone");
    if (now === "granted") return cb(true);
    if (now !== "not-determined") return cb(false);
    void systemPreferences.askForMediaAccess("microphone").then(cb, () => cb(false));
  });
  s.setPermissionCheckHandler((_w, permission, origin, details) => permission !== "media" || (ours(origin) && (details as { mediaType?: string }).mediaType !== "video"));
}

/** A request from ACode's own page in one of its windows, never a previewed site or a page it was sent to. */
const fromApp = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean =>
  !!acode && !!BrowserWindow.fromWebContents(e.sender) && isOwnUrl(e.senderFrame?.url ?? e.sender.getURL(), acode.url);

/** Waits for a process to be gone, `ms` at most. */
async function exited(pid: number | undefined, ms: number): Promise<void> {
  const alive = () => {
    try {
      return !!pid && process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  for (const end = Date.now() + ms; alive() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 200));
}

/**
 * ACode started for this app, or the one already running on this folder (the terminal edition's) borrowed. A borrowed one is
 * watched: when it stops, this app starts its own and the window goes to it, instead of staying on an address nothing answers.
 */
/**
 * ACode's own window let in: this install's key (local-key.ts) as a cookie in the app's own jar, set here by the app and never
 * put in an address, kept from the page's scripts and from any request another site starts. The Preview's jar never has it.
 */
async function letIn(f: Started): Promise<void> {
  if (!f.key) return;
  await session.defaultSession.cookies
    .set({ url: f.url, name: keyCookie(new URL(f.url).port), value: f.key, httpOnly: true, sameSite: "strict", expirationDate: Math.round(Date.now() / 1000) + 365 * 86_400 })
    .catch((e: Error) => console.error("[acode] couldn't let its own window in:", e.message));
}

async function begin(): Promise<boolean> {
  // ACode not starting (its folder can't be written, a disk full) left an app with no window and nothing to say why.
  try {
    // Using this computer (any input in the last two minutes): what an agent needs shows here, and the phone isn't buzzed too.
    // The preview check's pictures and proof clips, taken by this app's own offscreen windows: ACode's runner runs in this process, so
    // it is handed them rather than asking over a channel (runner/screenshot.ts; Arun, 2026-11-21: "not working....").
    useInProcessCapture({ capture: (shot) => capturePreview(shot), clip: (ask) => recordClip(ask), walk: (ask) => recordWalk(ask) });
    acode = await startLocal({ atComputer: () => powerMonitor.getSystemIdleTime() < 120 });
    await letIn(acode);
  } catch (e) {
    console.error("[acode] couldn't start:", e instanceof Error ? (e.stack ?? e.message) : e);
    await processLog()?.flush();
    // The window showing ACode starting goes, so what is said is said over nothing that looks stuck.
    if (win && !win.isDestroyed()) win.hide();
    // Another ACode already holds this data folder (start.ts acode.lock): said as that, not as a failure, since both writing one
    // folder is what lost work before (spec 13).
    if ((e as { code?: string } | null)?.code === "ACODE_ALREADY_OPEN") {
      const other = e as { home: string; pid: number };
      await dialog.showMessageBox({
        type: "info",
        message: "ACode is already open",
        detail: `Another ACode is using the same data (${other.home}, process ${other.pid}). Close it, then open this one again.`,
        buttons: ["OK"],
      });
    } else dialog.showErrorBox("ACode couldn't start", e instanceof Error ? e.message : String(e));
    app.exit(1);
    return false;
  }
  if (!acode.already) return true;
  // A development build borrowing a running instance would show that instance's (older) page and hide every new
  // feature in this build — the "I see nothing new" trap. Say so and let the person choose, instead of silently
  // opening the other app. (A packaged app borrowing the terminal edition's server keeps the old behaviour.)
  if (!app.isPackaged) {
    const choice = await dialog.showMessageBox({
      type: "warning",
      message: "Another ACode is already running",
      detail: `This development build would open the ACode already running on this data (${acode.url}), so none of its new code would show. Quit the running ACode from the tray, then launch this build again — or open the running one as it is.`,
      buttons: ["Quit this launch", "Open the running ACode"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response === 0) {
      app.exit(0);
      return false;
    }
    logLine("info", "Dev build opened the already-running ACode at the person's choice");
  }
  const pid = acode.pid;
  // Started once its process is gone (ten seconds at most): it stops answering before it has written what it keeps, and
  // starting on the folder before then would read it without the last of it.
  watchBorrowed(acode.url, () =>
    void exited(pid, 10_000)
      .then(begin)
      .then((ok) => {
        if (!ok || !acode) return;
        if (win && !win.isDestroyed()) void win.loadURL(acode.url);
        else open(acode.url);
      }),
  );
  return true;
}

/**
 * The browser's caches, the app's own and the Preview's, kept small (Arun, 2026-11-19: "proper storage management so it doesnt pile
 * up"): Chromium let them grow to 1.8 GB, the Preview's mostly, from the dev servers it shows. Held to CACHE_MB each from here,
 * trimmed at the start when one is already over, and cleared from Settings › Storage (runner/storage.ts).
 */
const CACHE_MB = 256;
app.commandLine.appendSwitch("disk-cache-size", String(CACHE_MB * 1024 * 1024));
function keepCachesSmall(): void {
  const data = app.getPath("userData");
  const dirs = ["", path.join("Partitions", "preview")].flatMap((p) => [path.join(data, p, "Cache"), path.join(data, p, "Code Cache")]);
  const jars = () => [session.defaultSession, session.fromPartition("persist:preview")];
  const clear = async () => {
    for (const s of jars()) {
      await s.clearCache();
      await s.clearCodeCaches({});
    }
  };
  setBrowserCaches({ dirs, clear });
  // Over twice the cap (what grew before it, or the compiled scripts' cache, which it doesn't hold): cleared, a minute on.
  setTimeout(() => {
    void sizeOf(dirs)
      .then((b) => (b.reduce((a, x) => a + x, 0) > 2 * CACHE_MB * 1024 * 1024 ? clear() : undefined))
      .catch(() => undefined);
  }, 60_000).unref?.();
}

// ACode's own name and icon, not Electron's: the name the taskbar/Dock groups windows under and the mark they wear
// (app-icon.ts for the image; the packaged exe's icon is stamped by electron-builder from build/icon.ico).
// A development run (`electron .`) gets its own name and userData, apart from any installed ACode: sharing one
// profile made the two fight over the Chromium cache ("Unable to move the cache: Accès refusé") and made the
// single-instance lock simply focus the older installed app, so a fresh dev build never showed.
if (app.isPackaged) {
  app.setName("ACode");
  if (process.platform === "win32") app.setAppUserModelId("com.adeleddarai.acode.local");
} else {
  app.setName("ACode Dev");
  app.setPath("userData", path.join(app.getPath("appData"), "ACode Dev"));
  if (process.platform === "win32") app.setAppUserModelId("com.adeleddarai.acode.dev");
}
const APP_ICON = appIconImage();

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Whether the window is in full screen, asked once by the page as it starts (preload.ts onFullScreen); open() says when it changes.
  ipcMain.handle("acode:is-full-screen", (e) => e.sender === win?.webContents && !!win?.isFullScreen());
  // A session's own window's "Main window" (client/session-window.ts): the main window brought forward.
  ipcMain.on("acode:focus-main", () => void (acode && open(acode.url)));
  // The error page's buttons (crash-recovery.ts), for that page in ACode's window only. Copy diagnostics asks ACode's server, which
  // runs in this process and is still up when only the page died; if it doesn't answer, the same report is made here without it.
  ipcMain.handle("acode:recover", async (e, what: unknown): Promise<{ ok: boolean; error?: string }> => {
    const w = win;
    if (!w || w.isDestroyed() || e.sender !== w.webContents || !onErrorPage(w.webContents)) return { ok: false, error: "Not from ACode's window." };
    if (what === "reload") {
      if (!acode) return { ok: false, error: "ACode isn't running. Quit and open it again." };
      crashes.reset();
      logLine("info", "Reloading the window from the error page");
      void w.loadURL(acode.url).catch(() => {});
      return { ok: true };
    }
    if (what === "copy") {
      const asked = acode
        ? await fetch(`${acode.url}/api/local/diagnostics`, { signal: AbortSignal.timeout(10_000), headers: { [KEY_HEADER]: acode.key } })
            .then((r) => r.json() as Promise<{ text?: string }>)
            .catch(() => null)
        : null;
      const text = asked?.text ?? (await diagnostics({ home: defaultHome(), version: app.getVersion() }).then((d) => d.text, () => ""));
      if (!text) return { ok: false, error: "The diagnostics couldn't be gathered." };
      clipboard.writeText(text);
      return { ok: true };
    }
    if (what === "log") {
      await processLog()?.flush();
      shell.showItemInFolder(logPath(defaultHome()));
      return { ok: true };
    }
    return { ok: false, error: "Not something this page does." };
  });
  // Another of the app's processes going (the GPU's, a utility's): logged, so a window that went blank or slow has a reason on record.
  app.on("child-process-gone", (_e, d) => logLine(d.reason === "clean-exit" ? "info" : "warn", `The app's ${d.name || d.type} process ${goneWords(d.reason)} (${d.reason}, exit code ${d.exitCode})`));
  // ACode for Chrome's folder dragged out of the window onto a browser's extensions page, which loads a folder dropped on it in
  // Developer mode (Arun, 2026-11-30: "make the extension folder easy to find and get on mac and others as well because it is hard
  // to load unpacked"). Only that folder: one named as ACode puts it, holding the extension's manifest.
  ipcMain.on("acode:drag-folder", (e, folder: unknown) => {
    if (!fromApp(e) || typeof folder !== "string" || !path.isAbsolute(folder)) return;
    if (!["ACode for Chrome", "chrome-extension"].includes(path.basename(folder)) || !existsSync(path.join(folder, "manifest.json"))) return;
    const icon = nativeImage.createFromPath(path.join(folder, "icons", "48.png"));
    e.sender.startDrag({ file: folder, icon: icon.isEmpty() ? nativeImage.createFromPath(path.join(folder, "icons", "128.png")) : icon });
  });
  // Choosing where a coding agent works, in the system's own folder picker: all the page gets back is the path chosen.
  ipcMain.handle("acode:pick-folder", async (e) => {
    if (!win || !fromApp(e)) return null;
    const r = await dialog.showOpenDialog(win, { title: "Choose the folder your coding agent works in", properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  // VS Code's own Open, Open File and Open Folder in Code (vscode-skin.ts nativePickers): the system's picker, as VS Code's desktop
  // app has (Arun, 2026-11-19: "the VScode native open folder needs to open up finder, like we still need to have native controls").
  ipcMain.handle("acode:pick-path", async (e, what: unknown) => {
    if (!win || !fromApp(e)) return null;
    const kind = what === "file" ? "file" : what === "folder" ? "folder" : "any";
    const properties: ("openFile" | "openDirectory" | "createDirectory")[] = kind === "file" ? ["openFile"] : kind === "folder" ? ["openDirectory", "createDirectory"] : ["openFile", "openDirectory"];
    const r = await dialog.showOpenDialog(win, { title: kind === "folder" ? "Open Folder" : "Open", properties });
    const picked = r.canceled ? null : (r.filePaths[0] ?? null);
    if (!picked) return null;
    let dir = kind === "folder";
    try {
      dir = statSync(picked).isDirectory();
    } catch {
      // Gone already: said as what was asked for.
    }
    return { path: picked, dir };
  });
  // Real shells for the terminal panel (desktop-terminal.ts), as in the product app.
  registerTerminal(fromApp);
  // "Open in" your editor, file manager or terminal, and the dock's count of what waits on you (desktop-native.ts).
  registerNative(fromApp);
  registerScreen(); // computer use's screen, bar and permissions, for the runner in this process (desktop-screen.ts)
  registerBrowser(() => win, fromApp, () => acode?.url ?? null); // the agents' browser tool, on the session's Browser panel (desktop-browser.ts)
  // A thread in the main window, asked for from outside it (the quick start, Slack's Open in ACode): the window comes forward on it.
  const openThread = (sid: string, invite?: string, lane?: string) => {
    if (!acode) return false;
    open(acode.url);
    if (!win || win.isDestroyed()) return false;
    const main = win;
    const go = () => void main.webContents.executeJavaScript(`dispatchEvent(new CustomEvent("acode:open-session", { detail: ${JSON.stringify({ sid: sid.slice(0, 80), ...(invite ? { invite: invite.slice(0, 2000) } : {}), ...(lane ? { agent: lane.slice(0, 40) } : {}) })} }))`).catch(() => {});
    if (main.webContents.isLoading()) main.webContents.once("did-finish-load", go);
    else go();
    return true;
  };
  // Beside you's corner window (desktop-beside.ts): a crew mate's answer, a thread finished or waiting, a command that failed.
  // The quick start (desktop-quick.ts): ⌘⇧Space from anywhere, a line, and the work starts. ACode in the menu bar (desktop-tray.ts):
  // its mark and count, pressed for the box.
  let quick: ReturnType<typeof registerQuickStart> | null = null;
  let beside: ReturnType<typeof registerBeside> | null = null;
  const tray = registerTray({
    quitAll: () => {
      alwaysOn?.allowQuit();
      app.quit();
    },
    crew: () => alwaysOn?.crewNow() ?? null,
    pausedUntil: () => beside?.pausedUntil() ?? 0,
    pause: (how) => beside?.pause(how === "resume" ? 0 : pauseUntil(how, new Date())),
    press: () => quick?.toggle(),
    showMain: () => {
      if (!acode) return null;
      open(acode.url);
      return win;
    },
  });
  beside = registerBeside({
    origin: () => acode?.url ?? null,
    preload: path.join(here, "preload.cjs"),
    trusted: fromApp,
    main: () => (win && !win.isDestroyed() ? win : null),
    openSession: openThread,
    openBox: (o) => quick?.openWith(o),
    trayState: (w, n) => tray.setState(w, n),
    toggleBox: () => quick?.toggle(),
  });
  trayRef = tray;
  quick = registerQuickStart({ origin: () => acode?.url ?? null, preload: path.join(here, "preload.cjs"), openSession: openThread, trusted: fromApp, pill: beside });
  // Point at it's pictures (desktop-point.ts).
  registerPointCapture(fromApp);
  // The browser side panel's page look, slow network, cache, site data and network list (desktop-devtools.ts).
  registerPageTools(fromApp);
  // A thread asked for from outside the window (window-opener.ts: Slack's Open in ACode): the window comes forward on it.
  setWindowOpener(openThread);
  // The page's light or dark choice (preload.ts setTheme): the window buttons and background follow it where the OS draws them.
  ipcMain.on("acode:theme", (e, theme: unknown, choice: unknown) => {
    if (!win || e.sender !== win.webContents) return;
    const which = theme === "light" ? "light" : "dark";
    // The app's own sheets (the folder picker, dialogs, menus) in the page's look: they followed the computer, light over a dark
    // page. System stays the computer's, so the page goes on hearing when that changes (Arun, 2026-10-28: "TEST EVERYTHING…
    // EVERY INTERACTION, EVERY VISUAL").
    nativeTheme.themeSource = choice === "system" ? "system" : which;
    try {
      writeFileSync(themeFile(), which);
      if (!lastGlass()) win.setBackgroundColor(WINDOW_BG[which]);
      if (process.platform !== "darwin") win.setTitleBarOverlay(OVERLAY[which]);
    } catch {
      // Not every platform draws an overlay; the window is fine without one.
    }
  });
  ipcMain.on("acode:glass", (e, on: unknown) => {
    if (!win || e.sender !== win.webContents) return;
    try {
      writeFileSync(glassFile(), on === true ? "1" : "0");
    } catch {
      // Not kept: it still shows now.
    }
    setGlass(win, on === true, lastTheme());
  });
  // The Mac menu bar: ACode's own, or VS Code's while Code is showing (preload.ts setCodeMenu; src/vscode-menu.ts). A VS Code item
  // goes to the page (acode:vsc-menu), which has VS Code run it; its shortcut is shown, not taken, so keys work as they did.
  const feedback = { label: "Send Feedback…", click: () => void shell.openExternal(feedbackUrl({ version: app.getVersion(), os: osName(process.platform), app: true })) };
  const send = (item: { command?: string; acode?: string; path?: string }) => win && !win.isDestroyed() && win.webContents.send("acode:vsc-menu", item);
  // Open Recent's folders: the ones ACode knows, sent by the page with the switch to Code.
  let recentFolders: string[] = [];
  const toPage = (i: VsMenuItem): Electron.MenuItemConstructorOptions[] => {
    if ("sep" in i) return [{ type: "separator" }];
    if ("role" in i) return [{ role: i.role }];
    if ("recent" in i)
      return recentFolders.length
        ? recentFolders.slice(0, 10).map((p) => ({ label: p.replace(/^\/(Users|home)\/[^/]+/, "~"), click: () => send({ acode: "open-recent", path: p }) }))
        : [{ label: "No recent folders", enabled: false }];
    if ("submenu" in i) return [{ label: i.label, submenu: i.submenu.flatMap(toPage) }];
    const item = "command" in i ? { command: i.command } : { acode: i.acode };
    return [{ label: i.label, ...(i.key ? { accelerator: i.key, registerAccelerator: false } : {}), click: () => send(item) }];
  };
  let codeMenu: string | null = null;
  const setMenus = (code: boolean, recent: string[] = []) => {
    // Built again when Code's recent folders change too, so Open Recent is current.
    const sig = code ? JSON.stringify(recent) : "";
    if (process.platform !== "darwin" || codeMenu === sig) return;
    codeMenu = sig;
    recentFolders = recent;
    const template: Electron.MenuItemConstructorOptions[] = code
      ? [
          { role: "appMenu" },
          ...VSCODE_MENUS.map((m) => ({ label: m.label, submenu: m.items.flatMap(toPage) })),
          { role: "windowMenu" },
          { role: "help", submenu: [...VSCODE_HELP.flatMap(toPage), { type: "separator" }, feedback] },
        ]
      : [{ role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }, { role: "help", submenu: [feedback] }];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };
  ipcMain.on("acode:code-menu", (e, on: unknown, recent: unknown) => {
    if (!win || e.sender !== win.webContents) return;
    setMenus(on === true, Array.isArray(recent) ? recent.filter((p): p is string => typeof p === "string" && p.length < 2000).slice(0, 10) : []);
  });
  app.on("second-instance", () => {
    if (acode) return open(acode.url);
    // Still starting: the window that shows it comes forward.
    if (win && !win.isDestroyed()) (win.show(), win.focus());
  });
  app.whenReady().then(async () => {
    // Help › Send feedback: a GitHub issue started with this version and system (feedback.ts), in the person's own browser.
    setMenus(false);
    dressDockIcon();
    lockPreview();
    allowMicrophone();
    keepCachesSmall();
    alwaysOn = registerAlwaysOn({
      crew: () => acode?.crew ?? null,
      trusted: fromApp,
      closeWindows: () => {
        for (const w of sessionWins) if (!w.isDestroyed()) w.destroy();
        if (win && !win.isDestroyed()) win.destroy();
      },
      windowsOpen: () => (!!win && !win.isDestroyed() && win.isVisible()) || [...sessionWins].some((w) => !w.isDestroyed() && w.isVisible()),
      showMain: async () => {
        if (!acode) return null;
        open(acode.url);
        const w = win && !win.isDestroyed() ? win : null;
        // A window just opened shows once drawn: the sheet waits for it, five seconds at most.
        if (w && !w.isVisible()) await new Promise<void>((r) => (w.once("ready-to-show", () => r()), setTimeout(r, 5000)));
        return w && !w.isDestroyed() ? w : null;
      },
      onCrew: (n) => tray.setCrew(n),
    });
    // An update installing quits outright, whatever the crew has in hand: it comes straight back on the new version.
    beforeInstall.push(() => alwaysOn?.allowQuit());
    // Started at login (spec 24): in the background, no window and no Dock icon, the crew back after a restart. Opened from the menu bar.
    const hidden = alwaysOn.hidden;
    if (hidden) {
      logLine("info", "Started at login: running in the background");
      alwaysOn.hideDock();
    }
    // The window at once, showing ACode starting in its own look (boot-page.ts), and the app in it the moment the server answers:
    // it opened only once the whole server had started, half a second with a long history (spec 13, Arun 2026-11-24: "Go all out
    // and fix these problems"). The server listens before it brings back what was going (start.ts restored), so that is soon.
    if (!hidden) open(bootPageUrl(bootPage({ theme: lastTheme(), glass: lastGlass() && GLASS_NATIVE })));
    await loginPath;
    if (!(await begin()) || !acode) return;
    if (win && !win.isDestroyed()) void win.loadURL(acode.url).catch(() => {});
    else if (!hidden) open(acode.url);
    void alwaysOn.look();
    // The computer waking or unlocking: sleep doesn't hide the page, so its sockets looked open to nothing until their next ping, up
    // to half a minute of "live" over a dead link. Told at once (preload.ts onResume), each open session checks its link now
    // (client/useSession.ts).
    // How long it slept, in the log beside what a long run did meanwhile (Health, Copy diagnostics).
    let sleptAt = 0;
    powerMonitor.on("suspend", () => {
      sleptAt = Date.now();
      logLine("info", "The computer went to sleep");
    });
    const resumed = (why: string) => {
      const mins = sleptAt ? Math.round((Date.now() - sleptAt) / 60_000) : null;
      sleptAt = 0;
      logLine("info", `The computer ${why}${mins !== null && why.startsWith("woke") ? ` after ${mins} min` : ""}`);
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed()) continue;
        w.webContents.send("acode:resume");
        // And drawn again: a window can come back from a sleep showing the frame it had, or a black one, until something moves
        // (after Orca's wake recovery; Arun, 2026-11-30).
        setTimeout(() => !w.isDestroyed() && w.webContents.invalidate(), 400);
      }
    };
    // Hosts (desktop-hosts.ts): their windows, and the switcher's list and presses; tried again at once when the computer wakes.
    const hostsDesk = registerHosts({ appUrl: () => acode?.url ?? null, key: () => acode?.key ?? "", showMain: () => (acode ? (open(acode.url), win) : null), dir: here });
    powerMonitor.on("resume", () => hostsDesk.kick());
    powerMonitor.on("resume", () => resumed("woke from sleep"));
    powerMonitor.on("unlock-screen", () => resumed("was unlocked"));
    tray.start();
    // Beside you's window from the start, hidden: its page reads Settings › Beside you and how threads stand, and ACode at the
    // notch shows at once (it was only made when its first card came, so a place picked in Settings had no window to tell).
    beside?.start();
    app.on("activate", () => acode && open(acode.url));
    // Updates as the product app has them (desktop-update.ts): checked in the background, downloaded, and offered once ready.
    registerUpdates(fromApp);
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  // Quitting closes the window first (so it doesn't reload against a server that's going), then ACode, which writes what
  // it keeps, five seconds at most, then exits outright: a second app.quit() from here can be ignored as a quit already
  // under way, and that left the app running with nothing in it.
  app.on("before-quit", (e) => {
    if (quitting || !acode) return;
    // With the crew in hand, ⌘Q asks once whether to keep it running in the background (desktop-always-on.ts, spec 24).
    if (alwaysOn?.holdQuit(e)) return;
    quitting = true;
    e.preventDefault();
    stopTerminals();
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
    // A coding tool still running when the five seconds are up is killed: it would outlive the app (spawn-cli.ts).
    void Promise.race([acode.close(), new Promise((r) => setTimeout(r, 5000))]).finally(async () => {
      killTools();
      // The log's last lines on disk, half a second at most.
      await Promise.race([processLog()?.flush(), new Promise((r) => setTimeout(r, 500))]);
      app.exit(0);
    });
  });
}

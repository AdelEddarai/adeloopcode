import { app, BrowserWindow, globalShortcut, ipcMain, Menu, Notification, screen } from "electron";
import { openScreenSettings, shotOf } from "./beside-shot.js";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SeenRaw } from "../beside.js";
import { frontApp, readFront, type FrontApp } from "./beside-read.js";
import type { PillItem } from "./desktop-beside.js";

/**
 * Where you dragged the box to (Arun, 2026-12-08: "also be able to drag this too please"), kept per window as the
 * offset from its display's work area, so the next ⌘⇧Space opens it there; on another display, or never dragged, the default.
 */
type Spot = { display: number; dx: number; dy: number };
const spotsFile = () => path.join(app.getPath("userData"), "beside-spots.json");
let spots: Record<string, Spot> = {};
try {
  spots = JSON.parse(readFileSync(spotsFile(), "utf8")) as Record<string, Spot>;
} catch {}
const saveSpot = (key: string, w: BrowserWindow) => {
  const b = w.getBounds();
  const d = screen.getDisplayMatching(b);
  spots[key] = { display: d.id, dx: b.x - d.workArea.x, dy: b.y - d.workArea.y };
  try {
    writeFileSync(spotsFile(), JSON.stringify(spots));
  } catch {}
};
/** The saved spot on this display, kept inside it. */
const spotOn = (key: string, d: Electron.Display, w: number, h: number): { x: number; y: number } | null => {
  const s = spots[key];
  if (!s || s.display !== d.id) return null;
  const { x, y, width, height } = d.workArea;
  return { x: Math.round(Math.min(Math.max(x, x + s.dx), x + width - w)), y: Math.round(Math.min(Math.max(y, y + s.dy), y + height - Math.min(h, 120))) };
};

/**
 * The quick start (Arun, 2026-12-08, of the mock: "I like 5"): one key from anywhere on the computer, ⌘⇧Space (Ctrl+Shift+Space on
 * Windows and Linux), opens a small box over whatever is on screen. A line typed, and Enter starts it as a new thread in the
 * project, on a branch and with the coding tool Friday guessed, each a chip to change; ⌘↵ also opens it. Friday stays where it is
 * on Enter: a notification says it started, and pressing it opens the thread. The box is the app's own page in a bare view
 * (?view=quickstart, QuickStart.tsx), kept hidden once made so the next press is instant.
 */

export const QUICK_KEY = process.platform === "darwin" ? "Command+Shift+Space" : "Control+Shift+Space";
const WIDTH = 680;
const MAX_HEIGHT = 560;

export function registerQuickStart(deps: {
  /** Friday's address, once it is running. */
  origin: () => string | null;
  preload: string;
  /** Opens this thread in the main window, bringing it forward; on one agent of it when a lane is named. */
  openSession: (sid: string, invite?: string, lane?: string) => boolean;
  trusted: (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => boolean;
  /** Beside you's corner window (desktop-beside.ts): a crew mate's task and a started thread go there. */
  pill: { add: (item: PillItem) => void; active: () => boolean; unplaced: () => void };
}): { toggle: () => void; openWith: (o: { raw: SeenRaw; text: string; go: boolean; mode?: "plan"; quiet?: boolean }) => void } {
  let box: BrowserWindow | null = null;
  let height = 196;
  // A chip's menu is open over the box: it takes the focus for a moment, and the box stays.
  let menuOpen = false;

  const place = () => {
    if (!box) return;
    // On the display the cursor is on, a fifth of the way down: where a spotlight box is expected.
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height: h } = d.workArea;
    const at = spotOn("box", d, WIDTH, height) ?? { x: Math.round(x + (width - WIDTH) / 2), y: Math.round(y + h * 0.2) };
    box.setBounds({ ...at, width: WIDTH, height: Math.min(height, MAX_HEIGHT) });
  };

  const make = () => {
    const origin = deps.origin();
    if (!origin) return null;
    const w = new BrowserWindow({
      width: WIDTH,
      height,
      show: false,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      title: "Friday",
      backgroundColor: "#00000000",
      transparent: true,
      ...(process.platform === "darwin" ? { vibrancy: "popover" as const, visualEffectState: "active" as const, roundedCorners: true } : {}),
      webPreferences: { contextIsolation: true, sandbox: true, preload: deps.preload, backgroundThrottling: false },
    });
    w.setAlwaysOnTop(true, "floating");
    // skipTransformProcessType: without it Electron makes the app menu-bar-only to do this, and Friday loses its Dock dot (desktop-tray.ts).
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    // Gone when it loses the eye: a box left open over another app is in the way.
    w.on("blur", () => {
      if (w.isVisible() && !menuOpen) w.hide();
    });
    w.on("closed", () => {
      if (box === w) box = null;
    });
    // Dragged by its empty parts (quick-start.css): it opens there next time.
    w.on("moved", () => saveSpot("box", w));
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    void w.loadURL(`${origin}/?view=quickstart`);
    return w;
  };

  // The app you were in, taken before the box takes the focus (beside-read.ts): only its name here, its details when the box asks.
  let front: FrontApp | null = null;
  // Opened from the corner window on something it noticed: what it read then, instead of the app in front now.
  let preset: SeenRaw | null = null;
  const toggle = () => {
    if (box?.isVisible()) return box.hide();
    preset = null;
    const f = frontApp();
    // Friday's own windows (the corner window included) are not "what you were on".
    front = f && f.pid !== process.pid && !/^(friday|electron)( \d+)?$/i.test(f.app) ? f : null;
    box ??= make();
    if (!box) return;
    place();
    box.show();
    box.focus();
    box.webContents.send("friday:quickstart-shown", front ? { app: front.app } : null);
  };

  // Quiet: a kind you told Friday to just do (beside.ts habits). The box starts it out of sight; while you're typing in it, or when the
  // folder isn't one of your projects, it is offered in the corner window instead.
  const openWith = (o: { raw: SeenRaw; text: string; go: boolean; mode?: "plan"; quiet?: boolean }) => {
    if (o.quiet && box?.isVisible()) return deps.pill.unplaced();
    preset = o.raw;
    front = { app: o.raw.app };
    box ??= make();
    if (!box) return;
    const b = box;
    if (!o.quiet) {
      place();
      b.show();
      b.focus();
    }
    const say = () => b.webContents.send("friday:quickstart-shown", { app: o.raw.app, text: o.text.slice(0, 400), go: o.go, ...(o.mode ? { mode: o.mode } : {}), ...(o.quiet ? { quiet: true } : {}) });
    if (b.webContents.isLoading()) b.webContents.once("did-finish-load", () => setTimeout(say, 300));
    else say();
  };
  ipcMain.on("friday:quickstart-unplaced", (e) => {
    if (fromBox(e)) deps.pill.unplaced();
  });

  app.whenReady().then(() => {
    if (!globalShortcut.register(QUICK_KEY, toggle)) console.warn(`[quick start] ${QUICK_KEY} is taken by another app; the quick start has no key.`);
  });
  app.on("will-quit", () => globalShortcut.unregister(QUICK_KEY));

  const fromBox = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => !!box && e.sender === box.webContents && deps.trusted(e);

  // What the app you were in shows, read only when the box asks (Beside you on) and never from an app on the never list.
  ipcMain.handle("friday:quickstart-read", async (e, never: unknown) => {
    if (!fromBox(e) || !front) return null;
    if (preset) return preset;
    const list = Array.isArray(never) ? never.filter((x): x is string => typeof x === "string").slice(0, 100).map((x) => x.slice(0, 80)) : [];
    return readFront(front, list);
  });
  // "Add a picture": the front app's window, only when you press it (beside-shot.ts).
  ipcMain.handle("friday:quickstart-shot", async (e) => (fromBox(e) ? shotOf(front) : { ok: false, error: "Not allowed." }));
  ipcMain.on("friday:quickstart-screen-settings", (e) => {
    if (fromBox(e)) openScreenSettings();
  });
  // A crew mate took it: the box goes, and its row in the corner window follows the mate's thread.
  ipcMain.on("friday:quickstart-card", (e, what: unknown) => {
    if (!fromBox(e)) return;
    box?.hide();
    const w = (what ?? {}) as Record<string, unknown>;
    const s = (k: string, n: number) => (typeof w[k] === "string" ? (w[k] as string).slice(0, n) : "");
    if (!s("sid", 80) || !s("lane", 40)) return;
    // Nothing sits on the screen to follow it (desktop-beside.ts): the computer's own notification says who took it, and opens it.
    if (!Notification.isSupported()) return;
    const sid = s("sid", 80);
    const invite = s("invite", 2000) || undefined;
    const n = new Notification({ title: `${s("mate", 80) || "A crew mate"} is on it`, body: s("task", 160), silent: true });
    n.on("click", () => deps.openSession(sid, invite));
    n.show();
  });

  // As tall as what it shows, up to MAX_HEIGHT.
  ipcMain.on("friday:quickstart-size", (e, h: unknown) => {
    if (!fromBox(e)) return;
    const next = Math.max(120, Math.min(MAX_HEIGHT, Math.round(Number(h) || 0)));
    if (next === height) return;
    height = next;
    if (box?.isVisible()) {
      const b = box.getBounds();
      box.setBounds({ ...b, height: next });
    }
  });
  ipcMain.on("friday:quickstart-hide", (e) => {
    if (fromBox(e)) box?.hide();
  });
  // A thread in the main window: the box goes, the window comes forward on it.
  ipcMain.on("friday:quickstart-open", (e, sid: unknown, invite: unknown) => {
    if (!fromBox(e) || typeof sid !== "string") return;
    box?.hide();
    deps.openSession(sid.slice(0, 80), typeof invite === "string" ? invite.slice(0, 2000) : undefined);
  });
  // Started and left to run: the box goes, and the computer's own notification says so; pressing it opens the thread.
  ipcMain.on("friday:quickstart-started", (e, what: unknown) => {
    if (!fromBox(e)) return;
    box?.hide();
    const w = (what ?? {}) as { sid?: unknown; invite?: unknown; title?: unknown; where?: unknown };
    if (typeof w.sid !== "string") return;
    const sid = w.sid.slice(0, 80);
    const invite = typeof w.invite === "string" ? w.invite.slice(0, 2000) : undefined;
    // With Beside you on, the corner window shows it working, then done or needing you (BesidePill.tsx), in place of a notification.
    if (deps.pill.active()) return deps.pill.add({ id: `thread:${sid}`, kind: "thread", sid, invite: invite ?? "", title: String(w.title ?? "").slice(0, 120), line: String(w.where ?? "").slice(0, 160), state: "working", at: Date.now() });
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: `Started: ${String(w.title ?? "").slice(0, 80)}`, body: String(w.where ?? "").slice(0, 160), silent: true });
    n.on("click", () => deps.openSession(sid, invite));
    n.show();
  });
  // A chip's choices as the system's own menu under it: drawn by the OS, so never cut to the box's height (desktop-tray.ts).
  ipcMain.handle("friday:quickstart-menu", (e, items: unknown, at: unknown) => {
    if (!fromBox(e) || !box || !Array.isArray(items)) return null;
    const list = items.slice(0, 40).flatMap((it) => {
      const i = (it ?? {}) as { id?: unknown; label?: unknown; sub?: unknown; checked?: unknown };
      return typeof i.id === "string" && typeof i.label === "string" ? [{ id: i.id.slice(0, 400), label: i.label.slice(0, 80), ...(typeof i.sub === "string" ? { sub: i.sub.slice(0, 120) } : {}), checked: i.checked === true }] : [];
    });
    const p = (at ?? {}) as { x?: unknown; y?: unknown };
    return new Promise<string | null>((resolve) => {
      let done = false;
      const end = (v: string | null) => {
        if (done) return;
        done = true;
        menuOpen = false;
        resolve(v);
      };
      menuOpen = true;
      Menu.buildFromTemplate(list.map((i) => ({ label: i.label, ...(i.sub ? { sublabel: i.sub } : {}), type: "checkbox" as const, checked: i.checked, click: () => end(i.id) }))).popup({
        window: box!,
        x: Math.round(Number(p.x) || 0),
        y: Math.round(Number(p.y) || 0),
        callback: () => setTimeout(() => end(null), 50),
      });
    });
  });
  return { toggle, openWith };
}

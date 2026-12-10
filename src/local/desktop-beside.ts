import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { existsSync } from "node:fs";
import { app, BrowserWindow, ipcMain, screen, shell } from "electron";

import { addToEditor, editorsHere } from "./editor-extension.js";
import { FAIL_KINDS, defaultPlace, failKind, hasNotch, hushed, neverRead, placeBounds, type FailKind, type Habit, type Place, type SeenRaw } from "../beside.js";
import { frontApp } from "./beside-read.js";
import { failLine, noticedTitle, startNoticing } from "./beside-notice.js";

/**
 * Friday beside you's corner window (spec 23, phase 2; Arun, 2026-12-08: "build phase 2", and of the menu bar's panel, "we should
 * get rid of this then"). One small window at the screen's corner holds what is worth seeing while you work elsewhere, newest on
 * top: a crew mate's work and answer (a task from the ⌘⇧Space box), a thread that started, finished or needs you, and a command
 * that failed in Terminal or iTerm, with Fix it and Why?. Hidden while it holds nothing. Its page (?view=beside, BesidePill.tsx)
 * is loaded once and kept: it reads how threads stand, adds them here, and keeps the menu bar's mark right.
 */

export type PillItem =
  | { id: string; kind: "mate"; sid: string; invite: string; lane: string; mate: string; task: string; after: number; at: number }
  | { id: string; kind: "thread"; sid: string; invite: string; title: string; line: string; state: "working" | "done" | "needs"; lane?: string; at: number }
  | { id: string; kind: "noticed"; app: string; title: string; line: string; raw: SeenRaw; fail: FailKind; at: number }
  /** Asked once after five Fix its of one kind in a row (beside.ts answered): just do that kind from now on? */
  | { id: string; kind: "habit"; fail: FailKind; title: string; at: number };

const WIDTH = 380;
const MAX_ITEMS = 5;

/** Where you dragged it, per display (as the box's spot, desktop-quick.ts). */
type Spot = { display: number; dx: number; dy: number };
const spotFile = () => path.join(app.getPath("userData"), "beside-pill-spot.json");
/** Where Friday sits (phase 5), kept here too so the window starts in the right shape before its page has said. */
const placeFile = () => path.join(app.getPath("userData"), "beside-place.json");
const PLACES: Place[] = ["notch", "dock", "corner"];
/** The island's height at rest above the Dock or taskbar; at the notch it's the menu bar's. */
const REST_H = 40;
/** Hover a moment before it opens (passing the mouse to the menu bar shouldn't), and a moment after leaving before it closes. */
const OPEN_AFTER = 140;
const CLOSE_AFTER = 380;
/** Something new opens it this long on its own, then it rests again unless you're on it. */
const NEWS_OPEN = 6000;
/** The stage: the open island's greatest height, and room around it for its shadow. */
const STAGE_H = 520;
const PAD = 28;

export function registerBeside(deps: {
  origin: () => string | null;
  preload: string;
  trusted: (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => boolean;
  /** The main window, to know when it is in front (it says things there itself). */
  main: () => BrowserWindow | null;
  openSession: (sid: string, invite?: string, lane?: string) => boolean;
  /** The ⌘⇧Space box, opened on what was noticed, with words to start. */
  openBox: (o: { raw: SeenRaw; text: string; go: boolean; mode?: "plan"; quiet?: boolean }) => void;
  /** The menu bar's mark: how many work, how many need you. */
  trayState: (working: number, needs: number) => void;
  /** Friday's face pressed at the notch or above the Dock: the ⌘⇧Space box. */
  toggleBox: () => void;
}): {
  start: () => void;
  add: (item: PillItem) => void;
  active: () => boolean;
  /** A fix started by itself couldn't be placed in one of your projects: offered instead. */
  unplaced: () => void;
  /** Paused until when (0: not), and pausing from the menu bar: the page keeps it with the other settings. */
  pausedUntil: () => number;
  pause: (until: number) => void;
} {
  let win: BrowserWindow | null = null;
  let items: PillItem[] = [];
  let height = 120;
  let config = { on: true, notice: false, clip: false, never: [] as string[], habits: {} as Partial<Record<FailKind, Habit>>, quiet: undefined as { from: string; to: string } | undefined, pausedUntil: 0 };
  let lastQuiet: PillItem | null = null;
  const hush = () => hushed({ pausedUntil: config.pausedUntil, quiet: config.quiet }, new Date());
  // Quiet hours or a pause ending: what waited is shown then. Looked at each minute (cheap: no window is touched unless it changes).
  let wasHushed = false;
  setInterval(() => {
    const h = hush();
    if (h !== wasHushed) sync();
  }, 60_000).unref?.();
  let spot: Spot | null = null;
  try {
    spot = JSON.parse(readFileSync(spotFile(), "utf8")) as Spot;
  } catch {}
  // Where it sits: chosen in Settings › Beside you, else the notch on a Mac that has one and the corner elsewhere.
  let chosen: Place | null = null;
  try {
    const v = (JSON.parse(readFileSync(placeFile(), "utf8")) as { place?: unknown }).place;
    if (PLACES.includes(v as Place)) chosen = v as Place;
  } catch {}
  const notched = () => screen.getAllDisplays().find((d) => hasNotch(d));
  const where = (): Place => {
    const p = chosen ?? defaultPlace(!!notched());
    // A notch place with no notch (a Mac without one, Windows, Linux) sits at the top centre, which placeBounds does.
    return p;
  };
  const island = () => where() !== "corner";
  // At the notch: the built-in screen when it has one, else the main one. Above the Dock or taskbar: the main one.
  const displayFor = (p: Place) => (p === "notch" ? (notched() ?? screen.getPrimaryDisplay()) : screen.getPrimaryDisplay());
  // Open (the list) or at rest (the island), and why: the mouse on it, or news.
  let open = false;
  let hover = false;
  let newsUntil = 0;
  let working = 0;
  let needs = 0;
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let newsTimer: ReturnType<typeof setTimeout> | null = null;
  let shrinkTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * On a Mac and Windows the island's window keeps one size, its open size and room for a shadow, and lets the mouse through
   * everywhere but the island itself; the page grows and shrinks the island inside it, so opening and closing is one smooth
   * motion with nothing resized under it (Arun, 2026-12-08: "the notch openning and closing is still staggering and needs to be
   * smoother"). Linux can't let the mouse through a window, so there the window is the island's size, as before.
   */
  const stage = () => island() && process.platform !== "linux";
  const islandBounds = (asOpen: boolean) => {
    const p = where();
    const d = displayFor(p);
    const disp = { bounds: d.bounds, workArea: d.workArea, internal: d.internal };
    if (stage()) {
      const h = Math.min(STAGE_H, d.workArea.height - 40);
      const r = placeBounds(p, disp, true, h);
      // Room for the open island's shadow at its sides, and below it at the top (above it over the Dock).
      return p === "dock" ? { x: r.x - PAD, y: r.y - PAD, width: r.width + 2 * PAD, height: h + PAD } : { x: r.x - PAD, y: r.y, width: r.width + 2 * PAD, height: h + PAD };
    }
    const h = asOpen ? Math.min(height, d.workArea.height - 24) : REST_H;
    return placeBounds(p, disp, asOpen, h);
  };
  /** The mouse goes through the stage's empty parts; over the island the page takes it (capture). */
  const passThrough = (through: boolean) => {
    if (win && !win.isDestroyed() && stage()) win.setIgnoreMouseEvents(through, { forward: true });
  };
  const modeNow = () => {
    const p = where();
    const d = displayFor(p);
    // In the menu bar on a Mac (its height), with a gap for the notch when there is one.
    const band = p === "notch" && process.platform === "darwin" ? d.workArea.y - d.bounds.y || 24 : 0;
    // Above the taskbar on Windows the island keeps to the taskbar's end (the right, or the left when the taskbar is on the left).
    const align = p === "dock" && process.platform === "win32" ? (d.workArea.x > d.bounds.x ? "left" : "right") : "center";
    return { place: p, open, band, gap: p === "notch" && hasNotch(d), platform: process.platform, stage: stage(), align, pad: PAD };
  };
  const tellMode = () => {
    if (win && !win.isDestroyed()) win.webContents.send("friday:beside-mode", modeNow());
  };
  const place = () => {
    if (!win) return;
    if (island()) {
      if (shrinkTimer) clearTimeout(shrinkTimer);
      shrinkTimer = null;
      win.setBounds(islandBounds(open));
      passThrough(true);
      return;
    }
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height: h } = d.workArea;
    const at =
      spot && spot.display === d.id
        ? { x: Math.round(Math.min(Math.max(x, x + spot.dx), x + width - WIDTH)), y: Math.round(Math.min(Math.max(y, y + spot.dy), y + h - 120)) }
        : { x: Math.round(x + width - WIDTH - 12), y: Math.round(y + 12) };
    win.setBounds({ ...at, width: WIDTH, height: Math.min(height, h - 24) });
  };

  const make = () => {
    const origin = deps.origin();
    if (!origin) return null;
    const p = where();
    const isle = p !== "corner";
    const w = new BrowserWindow({
      width: WIDTH,
      height: isle ? REST_H : height,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: !isle,
      focusable: true,
      // Only the corner moves: the notch and the Dock's island have their place.
      movable: !isle,
      // Over the menu bar at the notch: macOS keeps a window under the menu bar unless it may go past the screen's work area.
      enableLargerThanScreen: isle,
      title: "Friday",
      backgroundColor: "#00000000",
      transparent: true,
      // The corner is frosted glass; the island is its own black (or themed) shape, drawn by the page.
      ...(process.platform === "darwin" && !isle ? { vibrancy: "popover" as const, visualEffectState: "active" as const, roundedCorners: true } : {}),
      ...(process.platform === "darwin" && isle ? { roundedCorners: false } : {}),
      webPreferences: { contextIsolation: true, sandbox: true, preload: deps.preload, backgroundThrottling: false },
    });
    // At the notch it sits over the menu bar; the others float over windows. Over a full-screen app only the corner shows (the
    // notch and the Dock's island would cover what you're watching).
    w.setAlwaysOnTop(true, p === "notch" ? "pop-up-menu" : "floating");
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: !isle, skipTransformProcessType: true });
    w.webContents.on("did-finish-load", tellMode);
    // Clicking somewhere else closes the island, as a menu does.
    w.on("blur", () => {
      if (island() && open) setHover(false, 0);
    });
    w.on("closed", () => {
      if (win === w) win = null;
    });
    w.on("moved", () => {
      if (isle) return;
      const b = w.getBounds();
      const d = screen.getDisplayMatching(b);
      spot = { display: d.id, dx: b.x - d.workArea.x, dy: b.y - d.workArea.y };
      try {
        writeFileSync(spotFile(), JSON.stringify(spot));
      } catch {}
    });
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    void w.loadURL(`${origin}/?view=beside`);
    return w;
  };

  /** Shown with what it holds, hidden when it holds nothing; never takes the focus from where you are. */
  const sync = () => {
    if (!win || win.isDestroyed()) return;
    // Paused or in quiet hours: only what you asked for (a crew mate's task) shows; the rest waits.
    wasHushed = hush();
    const shown = wasHushed ? items.filter((x) => x.kind === "mate") : items;
    win.webContents.send("friday:beside-items", shown);
    // The corner shows only with something in it. At the notch Friday is always there while on; above the Dock or taskbar, while
    // something works or waits.
    const p = where();
    // Nothing sits on the screen any more, at the notch, above the Dock or in the corner: Friday is the ⌘⇧Space box alone (Arun,
    // 2026-12-08: "get rid of this stuff... just keep the command shift space bar thing"). The page still runs hidden, for the menu
    // bar's mark.
    const want = false;
    if (want) {
      if (!win.isVisible()) {
        place();
        win.showInactive();
      }
    } else if (win.isVisible()) {
      open = false;
      hover = false;
      win.hide();
    }
    // Above the Dock, Friday's own Dock icon says how many need you too.
    if (process.platform === "darwin" && p === "dock") app.dock?.setBadge(needs ? String(needs) : "");
  };

  /** Open or rest the island now. Opening grows the window first, then the page; resting shrinks the page first, then the window. */
  const setOpen = (o: boolean) => {
    if (!win || win.isDestroyed() || !island() || o === open) return;
    open = o;
    if (shrinkTimer) clearTimeout(shrinkTimer);
    shrinkTimer = null;
    // The stage stays as it is: the page moves the island.
    if (stage()) return tellMode();
    if (o) {
      win.setBounds(islandBounds(true));
      tellMode();
    } else {
      tellMode();
      shrinkTimer = setTimeout(() => {
        shrinkTimer = null;
        if (win && !win.isDestroyed() && !open) win.setBounds(islandBounds(false));
      }, 200);
    }
  };
  const wantOpen = () => hover || Date.now() < newsUntil;
  const setHover = (h: boolean, delay = h ? OPEN_AFTER : CLOSE_AFTER) => {
    hover = h;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      setOpen(wantOpen());
    }, delay);
  };
  /** News opens it for a few seconds on its own (not while hushed: then it waits like the rest). */
  const news = () => {
    if (!island() || hush() || !config.on) return;
    newsUntil = Date.now() + NEWS_OPEN;
    setOpen(true);
    if (newsTimer) clearTimeout(newsTimer);
    newsTimer = setTimeout(() => {
      newsTimer = null;
      setOpen(wantOpen());
    }, NEWS_OPEN + 20);
  };

  const mainInFront = () => {
    const m = deps.main();
    return !!m && !m.isDestroyed() && m.isVisible() && m.isFocused();
  };

  const add = (item: PillItem) => {
    // A thread the window has already said something about takes the new news in its place, at the top.
    const sid = "sid" in item ? item.sid : "";
    const prev = items.find((x) => x.id === item.id || (sid && "sid" in x && x.sid === sid));
    // A crew mate's row follows its own thread: a finish or a question there is shown in that row, not as a second one.
    if (prev?.kind === "mate" && item.kind === "thread") return;
    items = [item, ...items.filter((x) => x !== prev)].slice(0, MAX_ITEMS);
    sync();
    // A crew mate's step changing isn't news; something new or a state that changed is.
    if (!prev || ("state" in prev && "state" in item && prev.state !== item.state)) news();
  };

  const fromPill = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => !!win && !win.isDestroyed() && e.sender === win.webContents && deps.trusted(e);

  ipcMain.handle("friday:beside-list", (e) => (fromPill(e) ? items : []));
  ipcMain.handle("friday:beside-mode-now", (e) => (fromPill(e) ? modeNow() : null));
  // Settings › Beside you: where it sits now (the default when none is chosen), and whether this Mac has a notch to sit at.
  ipcMain.handle("friday:beside-where", (e) => (deps.trusted(e) ? { place: where(), notch: !!notched() } : null));
  // Settings › Beside you: the editors here that can tell Friday what you've selected, and adding Friday's extension to one.
  ipcMain.handle("friday:beside-editors", (e) => (deps.trusted(e) ? editorsHere() : []));
  ipcMain.handle("friday:beside-add-editor", (e, name: unknown) =>
    deps.trusted(e) && (name === "VS Code" || name === "Cursor" || name === "Windsurf") ? addToEditor(name) : { ok: false, error: "Not allowed." },
  );
  ipcMain.on("friday:beside-size", (e, h: unknown) => {
    if (!fromPill(e) || !win) return;
    height = Math.max(island() ? REST_H : 60, Math.min(720, Math.round(Number(h) || 0)));
    // The island keeps its edge (the top at the notch, the bottom above the Dock) and grows from it; at rest its size is its own.
    if (island()) {
      if (open && !shrinkTimer && !stage()) win.setBounds(islandBounds(true));
      return;
    }
    const b = win.getBounds();
    if (b.height !== height) win.setBounds({ ...b, height });
  });
  // The reply line in a crew mate's row: the window takes the keyboard while you type there.
  ipcMain.on("friday:beside-focus", (e) => {
    if (fromPill(e) && win && !win.isFocused()) win.focus();
  });
  ipcMain.on("friday:beside-dismiss", (e, id: unknown) => {
    if (!fromPill(e)) return;
    items = items.filter((x) => x.id !== id);
    sync();
  });
  ipcMain.on("friday:beside-open", (e, sid: unknown, invite: unknown, lane: unknown) => {
    if (!fromPill(e) || typeof sid !== "string") return;
    items = items.filter((x) => !("sid" in x) || x.sid !== sid);
    sync();
    deps.openSession(sid.slice(0, 80), typeof invite === "string" ? invite.slice(0, 2000) : undefined, typeof lane === "string" ? lane.slice(0, 40) : undefined);
  });
  // Fix it or Why? on a failed command: the box opens on it, with the words, and starts (Why? looks only, in Plan).
  ipcMain.on("friday:beside-act", (e, id: unknown, how: unknown) => {
    if (!fromPill(e)) return;
    const it = items.find((x) => x.id === id);
    if (it?.kind !== "noticed") return;
    items = items.filter((x) => x !== it);
    sync();
    const why = how === "why";
    const trace = it.fail === "trace";
    const text = why ? (trace ? FAIL_KINDS.find((k) => k.kind === "trace")!.fix : "Why did this fail? Explain it, and don't change anything yet.") : trace ? "Fix what this stack trace shows" : (FAIL_KINDS.find((k) => k.kind === it.fail)?.fix ?? "Fix what failed");
    deps.openBox({ raw: it.raw, text, go: true, ...(why ? { mode: "plan" as const } : {}) });
  });
  // The page's question after five Fix its in a row (it keeps the counts): a row of its own with Yes and Not now.
  ipcMain.on("friday:beside-ask", (e, fail: unknown) => {
    if (!fromPill(e)) return;
    const k = FAIL_KINDS.find((x) => x.kind === fail);
    if (k) add({ id: `habit:${k.kind}`, kind: "habit", fail: k.kind, title: k.ask, at: Date.now() });
  });
  // The page's own news about threads (it watches them): the main window says it itself while it is in front.
  ipcMain.on("friday:beside-thread", (e, t: unknown) => {
    if (!fromPill(e) || !config.on) return;
    const v = (t ?? {}) as Record<string, unknown>;
    const s = (k: string, n: number) => (typeof v[k] === "string" ? (v[k] as string).slice(0, n) : "");
    const state = v.state === "needs" ? "needs" : v.state === "working" ? "working" : "done";
    const sid = s("sid", 80);
    if (!sid) return;
    // An update to a row already shown always lands; a new one only while you are away from Friday's window.
    const shown = items.some((x) => "sid" in x && x.sid === sid);
    if (!shown && mainInFront()) return;
    if (!shown && state === "working") return;
    if (!shown && hush()) return;
    add({ id: `thread:${sid}`, kind: "thread", sid, invite: s("invite", 2000), title: s("title", 120) || "A thread", line: s("line", 200), state, ...(s("lane", 40) ? { lane: s("lane", 40) } : {}), at: Date.now() });
  });
  ipcMain.on("friday:beside-state", (e, working: unknown, needs: unknown) => {
    if (!fromPill(e)) return;
    const w = Math.max(0, Math.min(99, Number(working) || 0));
    const n = Math.max(0, Math.min(99, Number(needs) || 0));
    deps.trayState(w, n);
    const changed = w !== working || n !== needs;
    working = w;
    needs = n;
    if (changed) sync();
  });
  // The mouse on the island or off it (and Esc): it opens after a moment and rests a moment after you leave.
  ipcMain.on("friday:beside-hover", (e, h: unknown, now: unknown) => {
    if (!fromPill(e) || !island()) return;
    if (h === false) newsUntil = 0;
    setHover(h === true, now === true ? 0 : undefined);
  });
  // The mouse over the island (it takes clicks) or off it (they go through to what's under the stage).
  ipcMain.on("friday:beside-capture", (e, on: unknown) => {
    if (fromPill(e)) passThrough(on !== true);
  });
  // Friday's face at rest pressed: the ⌘⇧Space box.
  ipcMain.on("friday:beside-box", (e) => {
    if (fromPill(e)) deps.toggleBox();
  });
  // Settings › Beside you, as the page reads them (they live in its storage).
  ipcMain.on("friday:beside-config", (e, c: unknown) => {
    if (!fromPill(e)) return;
    const v = (c ?? {}) as { on?: unknown; notice?: unknown; clip?: unknown; never?: unknown; habits?: unknown; quiet?: unknown; pausedUntil?: unknown; place?: unknown };
    const habits: Partial<Record<FailKind, Habit>> = {};
    if (v.habits && typeof v.habits === "object")
      for (const [k, h] of Object.entries(v.habits as Record<string, unknown>)) if (FAIL_KINDS.some((x) => x.kind === k) && (h === "offer" || h === "do" || h === "never")) habits[k as FailKind] = h;
    const q = v.quiet as { from?: unknown; to?: unknown } | undefined;
    const time = (t: unknown) => (typeof t === "string" && /^\d{2}:\d{2}$/.test(t) ? t : null);
    config = {
      on: v.on !== false,
      notice: v.notice === true,
      clip: v.clip === true,
      never: Array.isArray(v.never) ? v.never.filter((x): x is string => typeof x === "string").slice(0, 100) : [],
      habits,
      quiet: q && time(q.from) && time(q.to) ? { from: time(q.from)!, to: time(q.to)! } : undefined,
      pausedUntil: Math.max(0, Number(v.pausedUntil) || 0),
    };
    // Where it sits changed: kept for the next start, and the window made again in its new shape (its page reloads its rows).
    const next = PLACES.includes(v.place as Place) ? (v.place as Place) : null;
    if (next !== chosen) {
      const was = where();
      chosen = next;
      try {
        writeFileSync(placeFile(), JSON.stringify({ place: chosen }));
      } catch {}
      if (where() !== was && win && !win.isDestroyed()) {
        if (process.platform === "darwin" && was === "dock") app.dock?.setBadge("");
        const old = win;
        open = false;
        hover = false;
        win = make();
        old.destroy();
      }
    }
    sync();
  });
  // A screen added, taken away or its menu bar changed: the island finds its place again.
  const replace = () => {
    if (win && !win.isDestroyed() && win.isVisible()) place();
  };
  // The screen module exists only once the app is ready (this is registered before that).
  void app.whenReady().then(() => {
    screen.on("display-added", replace);
    screen.on("display-removed", replace);
    screen.on("display-metrics-changed", replace);
  });

  // A command that failed in Terminal or iTerm, while noticing is on (beside-notice.ts).
  startNoticing({
    on: () => false,
    never: () => config.never,
    noticed: (n) => {
      if (hush()) return;
      const fail = failKind(n.run.command);
      const habit = config.habits[fail] ?? "offer";
      if (habit === "never") return;
      const where = n.raw.folder ? path.basename(n.raw.folder) : n.app;
      const item: PillItem = { id: `noticed:${n.id}`, kind: "noticed", app: n.app, title: noticedTitle(n.run, where), line: failLine(n.run) || n.run.command.slice(0, 120), raw: n.raw, fail, at: Date.now() };
      // Just do it: the box starts the fix out of sight, on a branch of its own; the thread shows here as it works.
      if (habit === "do") {
        lastQuiet = item;
        const k = FAIL_KINDS.find((x) => x.kind === fail)!;
        return deps.openBox({ raw: n.raw, text: k.fix, go: true, quiet: true, ...(k.look ? { mode: "plan" as const } : {}) });
      }
      add(item);
    },
  });

  // A copied stack trace is no longer watched for: nothing sits on the screen to offer it in (want, above).

  return {
    /** Once Friday is running: the page loads, hidden, and starts reading. */
    start: () => {
      win ??= make();
    },
    add: (item) => {
      win ??= make();
      add(item);
    },
    active: () => false,
    unplaced: () => {
      if (lastQuiet) add(lastQuiet);
      lastQuiet = null;
    },
    pausedUntil: () => (config.pausedUntil > Date.now() ? config.pausedUntil : 0),
    pause: (until) => {
      win ??= make();
      win?.webContents.send("friday:beside-pause", until);
    },
  };
}

/** The git folder the first of these paths is in, walking up from it: the project a copied stack trace came from. */
function gitRootOf(paths: string[]): string | undefined {
  for (const p of paths) {
    let d = path.dirname(p);
    for (let i = 0; i < 12 && d && d !== path.dirname(d); i++, d = path.dirname(d)) if (existsSync(path.join(d, ".git"))) return d;
  }
  return undefined;
}

import { acodeHome } from "../home-dir.js";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, powerSaveBlocker } from "electron";
import { crewInHand, loginItemPlan, quitDecision, quitDetail, startedHidden, wantsPluggedAwake, machineWord, HIDDEN_ARG, type CrewNow, type QuitPref } from "../crew-always-on.js";
import { logLine } from "../diagnostics.js";

/**
 * The crew, always on, in the desktop app (spec 24, wave 1; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7
 * READY AGENTS"): ACode keeps running with its window closed, shown in the menu bar (the tray on Windows and Linux); ⌘Q asks once
 * whether to keep the crew running in the background; ACode starts at login, hidden, once the person says yes; the computer kept
 * awake while plugged in with crew work running or due within the hour; and the computer's sleep said plainly (the phone told as
 * it goes, a quiet line in the Crew room as it wakes).
 *
 * What the person chose is kept beside the app's other window settings (`always-on.json` in the app's own folder).
 */

interface Prefs {
  /** What ⌘Q does with the crew in hand: asked (unset), or chosen for good with "Don't ask again". */
  quit?: QuitPref;
  /** Keep the crew running while plugged in (on unless turned off). */
  plugged?: boolean;
  /** Launch at login was asked about (the in-app card, or the setting changed). */
  loginAsked?: boolean;
  /** The tray's "still running" balloon was shown once (Windows). */
  trayTold?: boolean;
}

export interface AlwaysOnState {
  login: { on: boolean; asked: boolean };
  quit: QuitPref;
  plugged: boolean;
  onBattery: boolean;
  /** The computer is being kept awake for the crew now. */
  awake: boolean;
  crew: CrewNow | null;
  platform: NodeJS.Platform;
}

export function registerAlwaysOn(deps: {
  crew: () => { now(): Promise<CrewNow>; slept(at: number): Promise<void>; woke(at: number, ms: number): Promise<void> } | null;
  /** Requests from ACode's own page only (desktop.ts fromApp). */
  trusted: (e: Electron.IpcMainInvokeEvent) => boolean;
  /** Closes the main window and the sessions' own windows (not the corner window or the box), leaving ACode running. */
  closeWindows: () => void;
  /** Whether any of those windows is open. */
  windowsOpen: () => boolean;
  /** The main window, brought forward (opened if it was closed): the quit question is asked as a sheet on it. */
  showMain: () => Promise<BrowserWindow | null>;
  /** The menu bar or tray told what the crew has in hand. */
  onCrew?: (n: CrewNow | null) => void;
}) {
  const file = () => path.join(app.getPath("userData"), "always-on.json");
  const read = (): Prefs => {
    try {
      const p = JSON.parse(readFileSync(file(), "utf8")) as Prefs;
      return p && typeof p === "object" ? p : {};
    } catch {
      return {};
    }
  };
  const write = (patch: Partial<Prefs>) => {
    const next = { ...read(), ...patch };
    try {
      writeFileSync(file(), JSON.stringify(next, null, 2));
    } catch (e) {
      logLine("warn", `Couldn't keep the always-on settings: ${(e as Error).message}`);
    }
    return next;
  };

  // ── what the crew has in hand, asked every half minute ────────────────────────────────────────────────────────────────
  let crew: CrewNow | null = null;
  const look = async (): Promise<CrewNow | null> => {
    const c = deps.crew();
    crew = c ? await c.now().catch(() => crew) : null;
    deps.onCrew?.(crew);
    return crew;
  };

  // ── launch at login ───────────────────────────────────────────────────────────────────────────────────────────────────
  const planFor = (on: boolean) => loginItemPlan({ platform: process.platform, on, exe: process.execPath, appImage: process.env.APPIMAGE, home: homedir(), configHome: process.env.XDG_CONFIG_HOME });
  const loginOn = (): boolean => {
    const plan = planFor(true);
    if (plan.kind === "autostart") return existsSync(plan.file);
    try {
      return app.getLoginItemSettings(process.platform === "win32" ? { path: process.execPath, args: [HIDDEN_ARG] } : undefined).openAtLogin;
    } catch {
      return false;
    }
  };
  const setLogin = (on: boolean) => {
    const plan = planFor(on);
    try {
      if (plan.kind === "login-item") app.setLoginItemSettings(plan.settings);
      else if (plan.text) {
        mkdirSync(path.dirname(plan.file), { recursive: true });
        writeFileSync(plan.file, plan.text);
      } else rmSync(plan.file, { force: true });
      logLine("info", `Open at login turned ${on ? "on" : "off"}`);
    } catch (e) {
      logLine("warn", `Couldn't turn open at login ${on ? "on" : "off"}: ${(e as Error).message}`);
      throw e;
    }
  };

  /** This start is a login's: ACode starts in the background, with no window. */
  const hidden = (() => {
    let atLogin = false;
    try {
      atLogin = process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin === true;
    } catch {
      // Not said: a start like any other.
    }
    return startedHidden(process.argv, atLogin);
  })();

  // ── awake while plugged in, with crew work running or due within the hour ────────────────────────────────────────────
  let blocker: number | null = null;
  /** caffeinate -s on a Mac: the system kept from sleeping while on power, as `pmset` has it, alongside Electron's blocker. */
  let caffeinate: ChildProcess | null = null;
  const pluggedWanted = () => wantsPluggedAwake({ setting: read().plugged !== false, onBattery: powerMonitor.isOnBatteryPower(), crew });
  const syncPlugged = () => {
    const want = pluggedWanted();
    if (want && blocker === null) {
      blocker = powerSaveBlocker.start("prevent-app-suspension");
      if (process.platform === "darwin" && !caffeinate) {
        caffeinate = spawn("/usr/bin/caffeinate", ["-s", "-w", String(process.pid)], { stdio: "ignore" });
        caffeinate.on("error", () => (caffeinate = null));
        caffeinate.on("exit", () => (caffeinate = null));
      }
      logLine("info", "Keeping this computer awake for the crew while it's plugged in");
    } else if (!want && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
      caffeinate?.kill();
      caffeinate = null;
    }
  };
  const tick = async () => {
    await look();
    syncPlugged();
  };
  setInterval(() => void tick(), 30_000).unref();
  powerMonitor.on("on-ac", syncPlugged);
  powerMonitor.on("on-battery", syncPlugged);

  // ── the computer's sleep, said plainly ────────────────────────────────────────────────────────────────────────────────
  let sleptAt = 0;
  powerMonitor.on("suspend", () => {
    // Only with crew work in hand: a sleep with nothing going is nobody's business.
    if (!crewInHand(crew)) return;
    sleptAt = Date.now();
    logLine("info", "The computer is going to sleep with crew work in hand");
    void deps.crew()?.slept(sleptAt).catch(() => {});
  });
  powerMonitor.on("resume", () => {
    if (!sleptAt) return;
    const at = sleptAt;
    sleptAt = 0;
    void deps.crew()?.woke(at, Date.now() - at).catch(() => {});
    void tick();
  });

  // ── quitting: the crew kept running in the background, or everything quit ──────────────────────────────────────────────
  let allowed = false;
  let asking = false;
  /** Quit outright from here on: "Quit everything", an update installing, the system shutting down. */
  const allowQuit = () => {
    allowed = true;
  };
  powerMonitor.on("shutdown", allowQuit);
  // Told to stop by the system or a script (SIGTERM, or the installer's marker before it quits the app to replace it): no question.
  process.on("SIGTERM", () => {
    allowQuit();
    app.quit();
  });
  const marker = () => path.join(process.env.ACODE_HOME || path.join(acodeHome()), "quit-now");

  /**
   * Whether the Dock icon should show: with a window of ACode's open. Showing it is asynchronous, so a hide asked for meanwhile
   * (the quit question's window closing as the crew goes to the background) is done again once the show lands.
   */
  let docked = true;
  const hideDock = () => {
    docked = false;
    if (process.platform === "darwin") app.dock?.hide();
  };
  const showDock = () => {
    docked = true;
    if (process.platform !== "darwin" || app.dock?.isVisible()) return;
    void app.dock?.show().then(() => {
      if (!docked) app.dock?.hide();
    });
  };
  const background = () => {
    deps.closeWindows();
    hideDock();
    logLine("info", "ACode keeps running in the background for the crew");
  };

  /**
   * ⌘Q: true when this handled it (the quit held, then either let through or turned into running in the background). Asked once
   * with the crew in hand, unless the person chose for good.
   */
  const holdQuit = (e: Electron.Event): boolean => {
    if (!allowed && existsSync(marker())) {
      rmSync(marker(), { force: true });
      allowQuit();
    }
    if (allowed) return false;
    e.preventDefault();
    if (asking) return true;
    asking = true;
    void (async () => {
      try {
        const n = await look();
        const prefs = read();
        const what = quitDecision(n, prefs.quit);
        if (what === "quit") {
          allowQuit();
          app.quit();
          return;
        }
        if (what === "keep") return background();
        // Always as a sheet on ACode's own window, brought forward: a question with no window is app-modal on a Mac, and that
        // holds the whole process, the server and the crew with it, until it is answered (found in Arun's build, 2026-12-08: a
        // quit from outside left it waiting behind other apps with everything stopped). No window to ask on: the crew keeps going.
        const parent = await deps.showMain();
        if (!parent || parent.isDestroyed()) return background();
        if (process.platform === "darwin") app.focus({ steal: true });
        const opts: Electron.MessageBoxOptions = {
          type: "question",
          message: "Keep the crew running in the background?",
          detail: quitDetail(n!, machineWord(process.platform)),
          buttons: ["Keep the crew running", "Quit everything"],
          defaultId: 0,
          cancelId: 0,
          checkboxLabel: "Don't ask again",
          checkboxChecked: false,
        };
        const got = await dialog.showMessageBox(parent, opts);
        if (got.checkboxChecked) write({ quit: got.response === 1 ? "quit" : "keep" });
        if (got.response === 1) {
          allowQuit();
          app.quit();
        } else background();
      } finally {
        asking = false;
      }
    })();
    return true;
  };

  /** Windows and Linux: closing the window leaves ACode in the tray while the person has a crew; else it quits as before. */
  const closeToTray = (): boolean => process.platform !== "darwin" && !allowed && !!crew && crew.mates > 0 && !crew.elsewhere;
  const toldTray = (): boolean => {
    if (read().trayTold) return true;
    write({ trayTold: true });
    return false;
  };

  /** A window of ACode's closed: with none left, the Dock icon goes (macOS), ACode staying in the menu bar. */
  const windowClosed = () => {
    if (!deps.windowsOpen()) hideDock();
  };
  const windowOpened = () => showDock();

  const state = (): AlwaysOnState => {
    const p = read();
    return { login: { on: loginOn(), asked: !!p.loginAsked }, quit: p.quit ?? "ask", plugged: p.plugged !== false, onBattery: powerMonitor.isOnBatteryPower(), awake: blocker !== null, crew, platform: process.platform };
  };
  ipcMain.handle("acode:always-on", async (e) => {
    if (!deps.trusted(e)) return null;
    await look();
    return state();
  });
  ipcMain.handle("acode:always-on-set", async (e, patch: unknown) => {
    if (!deps.trusted(e) || !patch || typeof patch !== "object") return null;
    const p = patch as { login?: unknown; quit?: unknown; plugged?: unknown; loginAsked?: unknown };
    if (typeof p.login === "boolean") {
      try {
        setLogin(p.login);
      } catch {
        // Said in the log; the state read back says how it is.
      }
      write({ loginAsked: true });
    }
    if (p.loginAsked === true) write({ loginAsked: true });
    if (p.quit === "ask" || p.quit === "keep" || p.quit === "quit") write({ quit: p.quit });
    if (typeof p.plugged === "boolean") {
      write({ plugged: p.plugged });
      syncPlugged();
    }
    return state();
  });

  void tick();
  return { hidden, hideDock, holdQuit, allowQuit, closeToTray, toldTray, windowClosed, windowOpened, background, crewNow: () => crew, look };
}

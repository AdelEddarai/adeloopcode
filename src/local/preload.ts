/**
 * The open-source desktop app's bridge to its page (desktop.ts loads it): just what the page needs to lay itself out as the
 * app rather than a browser tab. The page puts its own header where a title bar would be once it knows it's in the app
 * (App.tsx adds the "desktop" classes), and leaves room for the macOS window buttons at the height the window puts them.
 *
 * Nothing here reaches the computer: the page is Friday's own server on 127.0.0.1, and everything else it does goes through
 * that server, as it does in a browser.
 */
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("fridayDesktop", {
  platform: process.platform,
  /** Where the macOS window buttons sit (desktop.ts trafficLightPosition), so the page's header lines up with them. */
  trafficLightY: 14,
  /** Told when the window enters or leaves full screen, where macOS hides those buttons (desktop.ts). */
  onFullScreen: (fn: (full: boolean) => void): (() => void) => {
    const h = (_e: unknown, full: boolean) => fn(full);
    ipcRenderer.on("friday:full-screen", h);
    void ipcRenderer.invoke("friday:is-full-screen").then((full: boolean) => fn(full), () => {});
    return () => void ipcRenderer.off("friday:full-screen", h);
  },
  /** Which theme the page shows, so Windows and Linux draw the window buttons in its colours. */
  /** `choice` is what was picked, System included, so the app's own sheets follow it (desktop.ts nativeTheme). */
  setTheme: (theme: "dark" | "light", choice?: "system" | "dark" | "light"): void => ipcRenderer.send("friday:theme", theme, choice),
  /** VS Code's menus in the Mac menu bar while Code shows (desktop.ts setMenus), and what is picked from them. */
  setCodeMenu: (on: boolean, recent?: string[]): void => ipcRenderer.send("friday:code-menu", on, recent ?? []),
  onVscMenu: (fn: (item: { command?: string; friday?: string; path?: string }) => void): (() => void) => {
    const h = (_e: unknown, item: { command?: string; friday?: string; path?: string }) => fn(item);
    ipcRenderer.on("friday:vsc-menu", h);
    return () => void ipcRenderer.off("friday:vsc-menu", h);
  },
  /**
   * Told when the computer wakes from sleep or is unlocked (desktop.ts powerMonitor): sleep doesn't hide the page, so a session's
   * socket can look open to nothing, and the page checks its links at once rather than at the next ping (client/useSession.ts).
   */
  /** From a session's own window (client/session-window.ts): bring the main window forward. */
  focusMain: (): void => ipcRenderer.send("friday:focus-main"),
  onResume: (fn: () => void): (() => void) => {
    const h = () => fn();
    ipcRenderer.on("friday:resume", h);
    return () => void ipcRenderer.off("friday:resume", h);
  },
  /** The error page's buttons, when the window's page died and couldn't be brought back (desktop.ts friday:recover). */
  recover: (what: "reload" | "copy" | "log"): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("friday:recover", what),
  /** Frosted glass: the window's own system blur behind the page (desktop.ts setGlass), where the system has one. */
  setGlass: (on: boolean): void => ipcRenderer.send("friday:glass", on),
  glassNative: process.platform === "darwin" || process.platform === "win32",
  /** Open a folder, or a file at a line, in this computer's own editor, file manager or terminal (desktop-native.ts). */
  openTargets: (): Promise<{ id: string; label: string; editor: boolean }[]> => ipcRenderer.invoke("friday:open-targets"),
  openIn: (target: string, path: string, line?: number): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("friday:open-in", { target, path, line }),
  openFile: (file: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("friday:open-file", file),
  /** The agents' browser (desktop-browser.ts): which webview is which session's tab, and a tab opened when an agent needs one. */
  browser: {
    tab: (sid: string, tab: string, wcId: number): void => ipcRenderer.send("friday:browser-tab", sid, tab, wcId),
    active: (sid: string, tab: string): void => ipcRenderer.send("friday:browser-active", sid, tab),
    gone: (sid: string): void => ipcRenderer.send("friday:browser-gone", sid),
    onOpen: (fn: (ask: { sid: string; url: string }) => void): (() => void) => {
      const h = (_e: unknown, ask: { sid: string; url: string }) => fn(ask);
      ipcRenderer.on("friday:browser-open", h);
      return () => void ipcRenderer.off("friday:browser-open", h);
    },
    /** A crew mate's screen (client/MateScreen.tsx): drawn (its webview's id) or closed (0), asked for, and each step it takes. */
    screen: (sid: string, lane: string, wcId: number): void => ipcRenderer.send("friday:browser-screen", sid, lane, wcId),
    onScreen: (fn: (ask: { sid: string; lane: string; url: string }) => void): (() => void) => {
      const h = (_e: unknown, ask: { sid: string; lane: string; url: string }) => fn(ask);
      ipcRenderer.on("friday:screen-open", h);
      return () => void ipcRenderer.off("friday:screen-open", h);
    },
    onScreenAct: (fn: (act: Record<string, unknown>) => void): (() => void) => {
      const h = (_e: unknown, act: Record<string, unknown>) => fn(act);
      ipcRenderer.on("friday:screen-act", h);
      return () => void ipcRenderer.off("friday:screen-act", h);
    },
  },
  /** Beside you's corner window (desktop-beside.ts, BesidePill.tsx): its rows, its height, a row put away or opened, Fix it and
   *  Why?, what threads did (from its page), the menu bar's count, and Settings › Beside you. */
  beside: {
    list: (): Promise<unknown[]> => ipcRenderer.invoke("friday:beside-list"),
    onItems: (fn: (items: unknown[]) => void): (() => void) => {
      const h = (_e: unknown, items: unknown[]) => fn(Array.isArray(items) ? items : []);
      ipcRenderer.on("friday:beside-items", h);
      return () => void ipcRenderer.off("friday:beside-items", h);
    },
    size: (height: number): void => ipcRenderer.send("friday:beside-size", height),
    dismiss: (id: string): void => ipcRenderer.send("friday:beside-dismiss", id),
    open: (sid: string, invite?: string, lane?: string): void => ipcRenderer.send("friday:beside-open", sid, invite, lane),
    act: (id: string, how: "fix" | "why"): void => ipcRenderer.send("friday:beside-act", id, how),
    thread: (t: { sid: string; invite?: string; title: string; line: string; state: "done" | "needs"; lane?: string }): void => ipcRenderer.send("friday:beside-thread", t),
    state: (working: number, needs: number): void => ipcRenderer.send("friday:beside-state", working, needs),
    config: (c: { on: boolean; notice: boolean; clip?: boolean; never: string[]; habits: Record<string, string>; quiet?: { from: string; to: string }; pausedUntil?: number; place?: string }): void => ipcRenderer.send("friday:beside-config", c),
    ask: (fail: string): void => ipcRenderer.send("friday:beside-ask", fail),
    onPause: (fn: (until: number) => void): (() => void) => {
      const h = (_e: unknown, until: number) => fn(Number(until) || 0);
      ipcRenderer.on("friday:beside-pause", h);
      return () => void ipcRenderer.off("friday:beside-pause", h);
    },
    focus: (): void => ipcRenderer.send("friday:beside-focus"),
    /** Where it sits and whether it's open (phase 5): at the notch, above the Dock or taskbar, or in the corner. */
    mode: (): Promise<unknown> => ipcRenderer.invoke("friday:beside-mode-now"),
    onMode: (fn: (m: unknown) => void): (() => void) => {
      const h = (_: unknown, m: unknown) => fn(m);
      ipcRenderer.on("friday:beside-mode", h);
      return () => void ipcRenderer.off("friday:beside-mode", h);
    },
    /** The mouse on the island or off it; now: no wait (Esc, a click on the face). */
    hover: (on: boolean, now?: boolean): void => ipcRenderer.send("friday:beside-hover", on, now === true),
    /** Friday's face pressed: the ⌘⇧Space box. */
    box: (): void => ipcRenderer.send("friday:beside-box"),
    /** The mouse over the island (it takes clicks) or not (they go through the window to what's under it). */
    capture: (on: boolean): void => ipcRenderer.send("friday:beside-capture", on),
    where: (): Promise<{ place: string; notch: boolean } | null> => ipcRenderer.invoke("friday:beside-where"),
    /** Settings: VS Code, Cursor and Windsurf found here, and whether Friday's selection extension is in each. */
    editors: (): Promise<{ name: string; added: boolean }[]> => ipcRenderer.invoke("friday:beside-editors"),
    addEditor: (name: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("friday:beside-add-editor", name),
  },
  /** The quick start (desktop-quick.ts, QuickStart.tsx): its height, putting it away, a thread opened or started, a chip's menu. */
  quickStart: {
    size: (height: number): void => ipcRenderer.send("friday:quickstart-size", height),
    hide: (): void => ipcRenderer.send("friday:quickstart-hide"),
    open: (sid: string, invite?: string): void => ipcRenderer.send("friday:quickstart-open", sid, invite),
    started: (what: { sid: string; invite?: string; title: string; where: string }): void => ipcRenderer.send("friday:quickstart-started", what),
    menu: (items: { id: string; label: string; sub?: string; checked?: boolean }[], at: { x: number; y: number }): Promise<string | null> => ipcRenderer.invoke("friday:quickstart-menu", items, at),
    onShown: (fn: (front: { app: string; text?: string; go?: boolean; mode?: "plan"; quiet?: boolean } | null) => void): (() => void) => {
      const h = (_e: unknown, front: { app: string; text?: string; go?: boolean; mode?: "plan"; quiet?: boolean } | null) => fn(front ?? null);
      ipcRenderer.on("friday:quickstart-shown", h);
      return () => void ipcRenderer.off("friday:quickstart-shown", h);
    },
    /** Beside you (beside-read.ts): what the app you were in shows, unless it's on the never list. */
    read: (never: string[]): Promise<unknown> => ipcRenderer.invoke("friday:quickstart-read", never),
    /** A fix started out of sight found no project of yours for the folder: offered in the corner window instead. */
    unplaced: (): void => ipcRenderer.send("friday:quickstart-unplaced"),
    /** "Add a picture": the app you were in, its front window as a PNG data URL, taken only when you press it. */
    shot: (): Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string; settings?: boolean }> => ipcRenderer.invoke("friday:quickstart-shot"),
    screenSettings: (): void => ipcRenderer.send("friday:quickstart-screen-settings"),
    /** A crew mate took the task: its row in the corner window (desktop-beside.ts). */
    card: (what: { sid: string; invite: string; lane: string; mate: string; task: string; kind?: string; after?: string }): void => ipcRenderer.send("friday:quickstart-card", what),
  },
  /** Point at it (point-it.tsx): the part of the window a rectangle covers, as a PNG data URL; a Preview tab's page by its webview's id. */
  pointCapture: (rect: { x: number; y: number; width: number; height: number }, wcId?: number): Promise<string | null> => ipcRenderer.invoke("friday:point-capture", rect, wcId ?? 0),
  /** The browser side panel's page tools (desktop-devtools.ts): look, slow network, cache, clear site data, the network list. */
  pageTool: (wcId: number, tool: unknown): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("friday:page-tool", wcId, tool),
  onPageNet: (fn: (wcId: number, row: unknown) => void): (() => void) => {
    const h = (_e: unknown, wcId: number, row: unknown) => fn(wcId, row);
    ipcRenderer.on("friday:page-net", h);
    return () => void ipcRenderer.off("friday:page-net", h);
  },
  /**
   * The crew, always on (desktop-always-on.ts, spec 24): open at login, what ⌘Q does with the crew in hand, keeping the computer
   * awake while plugged in, and what the crew has in hand now.
   */
  alwaysOn: {
    get: (): Promise<unknown> => ipcRenderer.invoke("friday:always-on"),
    set: (patch: { login?: boolean; loginAsked?: boolean; quit?: "ask" | "keep" | "quit"; plugged?: boolean }): Promise<unknown> => ipcRenderer.invoke("friday:always-on-set", patch),
  },
  /** Hosts (desktop-hosts.ts, spec 15): the switcher's list, a host's window opened, and Settings › Hosts. */
  hosts: {
    list: (): Promise<unknown> => ipcRenderer.invoke("friday:hosts-list"),
    open: (id: string): void => ipcRenderer.send("friday:host-open", id),
    settings: (): void => ipcRenderer.send("friday:hosts-settings"),
    onChange: (fn: () => void): (() => void) => {
      const h = () => fn();
      ipcRenderer.on("friday:hosts-changed", h);
      return () => void ipcRenderer.off("friday:hosts-changed", h);
    },
  },
  /** How many things wait on you, on the dock icon; 0 clears it. */
  setBadge: (n: number): void => ipcRenderer.send("friday:badge", n),
  /**
   * Friday for Chrome's folder dragged out of the window as the file itself, to drop on a browser's extensions page (Settings ›
   * Chrome): called from the tile's dragstart.
   */
  dragFolder: (folder: string): void => ipcRenderer.send("friday:drag-folder", folder),
  /** The system's folder picker, for where a coding agent works. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("friday:pick-folder"),
  /** The system's open panel for a file, a folder, or either (VS Code's Open, Open File, Open Folder in Code). */
  pickPath: (what: "file" | "folder" | "any"): Promise<{ path: string; dir: boolean } | null> => ipcRenderer.invoke("friday:pick-path", what),
  /** Where a file or folder dropped on the page is on this computer. */
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  /** Real shells on this computer for the terminal panel (desktop-terminal.ts), keyed by an id the page chooses. */
  terminal: {
    start: (opts: { id: string; cols: number; rows: number; cwd?: string }): Promise<{ ok: boolean; shell?: string; cwd?: string; resumed?: boolean; replay?: string; error?: string }> =>
      ipcRenderer.invoke("friday:pty-start", opts),
    write: (id: string, data: string): void => ipcRenderer.send("friday:pty-write", id, data),
    resize: (id: string, cols: number, rows: number): void => ipcRenderer.send("friday:pty-resize", id, { cols, rows }),
    kill: (id: string): void => ipcRenderer.send("friday:pty-kill", id),
    onData: (fn: (id: string, data: string) => void): (() => void) => {
      const h = (_e: unknown, id: string, d: string) => fn(id, d);
      ipcRenderer.on("friday:pty-data", h);
      return () => void ipcRenderer.off("friday:pty-data", h);
    },
    onExit: (fn: (id: string, code: number) => void): (() => void) => {
      const h = (_e: unknown, id: string, c: number) => fn(id, c);
      ipcRenderer.on("friday:pty-exit", h);
      return () => void ipcRenderer.off("friday:pty-exit", h);
    },
  },
  /** Its updates (desktop-update.ts): the version it is, whether a newer one is downloading or ready, and the restart into it. */
  update: {
    state: (): Promise<unknown> => ipcRenderer.invoke("friday:update-state"),
    check: (): Promise<unknown> => ipcRenderer.invoke("friday:update-check"),
    install: (): Promise<boolean> => ipcRenderer.invoke("friday:update-install"),
    onState: (fn: (s: unknown) => void): (() => void) => {
      const h = (_e: unknown, s: unknown) => fn(s);
      ipcRenderer.on("friday:update-state", h);
      return () => void ipcRenderer.off("friday:update-state", h);
    },
  },
});

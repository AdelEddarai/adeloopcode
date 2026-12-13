/**
 * The open-source desktop app's bridge to its page (desktop.ts loads it): just what the page needs to lay itself out as the
 * app rather than a browser tab. The page puts its own header where a title bar would be once it knows it's in the app
 * (App.tsx adds the "desktop" classes), and leaves room for the macOS window buttons at the height the window puts them.
 *
 * Nothing here reaches the computer: the page is ACode's own server on 127.0.0.1, and everything else it does goes through
 * that server, as it does in a browser.
 */
import { contextBridge, ipcRenderer, webUtils } from "electron";

const bridge = {
  platform: process.platform,
  /** Where the macOS window buttons sit (desktop.ts trafficLightPosition), so the page's header lines up with them. */
  trafficLightY: 14,
  /** Told when the window enters or leaves full screen, where macOS hides those buttons (desktop.ts). */
  onFullScreen: (fn: (full: boolean) => void): (() => void) => {
    const h = (_e: unknown, full: boolean) => fn(full);
    ipcRenderer.on("acode:full-screen", h);
    void ipcRenderer.invoke("acode:is-full-screen").then((full: boolean) => fn(full), () => {});
    return () => void ipcRenderer.off("acode:full-screen", h);
  },
  /** Which theme the page shows, so Windows and Linux draw the window buttons in its colours. */
  /** `choice` is what was picked, System included, so the app's own sheets follow it (desktop.ts nativeTheme). */
  setTheme: (theme: "dark" | "light", choice?: "system" | "dark" | "light"): void => ipcRenderer.send("acode:theme", theme, choice),
  /** VS Code's menus in the Mac menu bar while Code shows (desktop.ts setMenus), and what is picked from them. */
  setCodeMenu: (on: boolean, recent?: string[]): void => ipcRenderer.send("acode:code-menu", on, recent ?? []),
  onVscMenu: (fn: (item: { command?: string; friday?: string; path?: string }) => void): (() => void) => {
    const h = (_e: unknown, item: { command?: string; friday?: string; path?: string }) => fn(item);
    ipcRenderer.on("acode:vsc-menu", h);
    return () => void ipcRenderer.off("acode:vsc-menu", h);
  },
  /**
   * Told when the computer wakes from sleep or is unlocked (desktop.ts powerMonitor): sleep doesn't hide the page, so a session's
   * socket can look open to nothing, and the page checks its links at once rather than at the next ping (client/useSession.ts).
   */
  /** From a session's own window (client/session-window.ts): bring the main window forward. */
  focusMain: (): void => ipcRenderer.send("acode:focus-main"),
  onResume: (fn: () => void): (() => void) => {
    const h = () => fn();
    ipcRenderer.on("acode:resume", h);
    return () => void ipcRenderer.off("acode:resume", h);
  },
  /** The error page's buttons, when the window's page died and couldn't be brought back (desktop.ts friday:recover). */
  recover: (what: "reload" | "copy" | "log"): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("acode:recover", what),
  /** Frosted glass: the window's own system blur behind the page (desktop.ts setGlass), where the system has one. */
  setGlass: (on: boolean): void => ipcRenderer.send("acode:glass", on),
  glassNative: process.platform === "darwin" || process.platform === "win32",
  /** Open a folder, or a file at a line, in this computer's own editor, file manager or terminal (desktop-native.ts). */
  openTargets: (): Promise<{ id: string; label: string; editor: boolean }[]> => ipcRenderer.invoke("acode:open-targets"),
  openIn: (target: string, path: string, line?: number): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("acode:open-in", { target, path, line }),
  openFile: (file: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("acode:open-file", file),
  /** The agents' browser (desktop-browser.ts): which webview is which session's tab, and a tab opened when an agent needs one. */
  browser: {
    tab: (sid: string, tab: string, wcId: number): void => ipcRenderer.send("acode:browser-tab", sid, tab, wcId),
    active: (sid: string, tab: string): void => ipcRenderer.send("acode:browser-active", sid, tab),
    gone: (sid: string): void => ipcRenderer.send("acode:browser-gone", sid),
    onOpen: (fn: (ask: { sid: string; url: string }) => void): (() => void) => {
      const h = (_e: unknown, ask: { sid: string; url: string }) => fn(ask);
      ipcRenderer.on("acode:browser-open", h);
      return () => void ipcRenderer.off("acode:browser-open", h);
    },
    /** A crew mate's screen (client/MateScreen.tsx): drawn (its webview's id) or closed (0), asked for, and each step it takes. */
    screen: (sid: string, lane: string, wcId: number): void => ipcRenderer.send("acode:browser-screen", sid, lane, wcId),
    onScreen: (fn: (ask: { sid: string; lane: string; url: string }) => void): (() => void) => {
      const h = (_e: unknown, ask: { sid: string; lane: string; url: string }) => fn(ask);
      ipcRenderer.on("acode:screen-open", h);
      return () => void ipcRenderer.off("acode:screen-open", h);
    },
    onScreenAct: (fn: (act: Record<string, unknown>) => void): (() => void) => {
      const h = (_e: unknown, act: Record<string, unknown>) => fn(act);
      ipcRenderer.on("acode:screen-act", h);
      return () => void ipcRenderer.off("acode:screen-act", h);
    },
  },
  /** Beside you's corner window (desktop-beside.ts, BesidePill.tsx): its rows, its height, a row put away or opened, Fix it and
   *  Why?, what threads did (from its page), the menu bar's count, and Settings › Beside you. */
  beside: {
    list: (): Promise<unknown[]> => ipcRenderer.invoke("acode:beside-list"),
    onItems: (fn: (items: unknown[]) => void): (() => void) => {
      const h = (_e: unknown, items: unknown[]) => fn(Array.isArray(items) ? items : []);
      ipcRenderer.on("acode:beside-items", h);
      return () => void ipcRenderer.off("acode:beside-items", h);
    },
    size: (height: number): void => ipcRenderer.send("acode:beside-size", height),
    dismiss: (id: string): void => ipcRenderer.send("acode:beside-dismiss", id),
    open: (sid: string, invite?: string, lane?: string): void => ipcRenderer.send("acode:beside-open", sid, invite, lane),
    act: (id: string, how: "fix" | "why"): void => ipcRenderer.send("acode:beside-act", id, how),
    thread: (t: { sid: string; invite?: string; title: string; line: string; state: "done" | "needs"; lane?: string }): void => ipcRenderer.send("acode:beside-thread", t),
    state: (working: number, needs: number): void => ipcRenderer.send("acode:beside-state", working, needs),
    config: (c: { on: boolean; notice: boolean; clip?: boolean; never: string[]; habits: Record<string, string>; quiet?: { from: string; to: string }; pausedUntil?: number; place?: string }): void => ipcRenderer.send("acode:beside-config", c),
    ask: (fail: string): void => ipcRenderer.send("acode:beside-ask", fail),
    onPause: (fn: (until: number) => void): (() => void) => {
      const h = (_e: unknown, until: number) => fn(Number(until) || 0);
      ipcRenderer.on("acode:beside-pause", h);
      return () => void ipcRenderer.off("acode:beside-pause", h);
    },
    focus: (): void => ipcRenderer.send("acode:beside-focus"),
    /** Where it sits and whether it's open (phase 5): at the notch, above the Dock or taskbar, or in the corner. */
    mode: (): Promise<unknown> => ipcRenderer.invoke("acode:beside-mode-now"),
    onMode: (fn: (m: unknown) => void): (() => void) => {
      const h = (_: unknown, m: unknown) => fn(m);
      ipcRenderer.on("acode:beside-mode", h);
      return () => void ipcRenderer.off("acode:beside-mode", h);
    },
    /** The mouse on the island or off it; now: no wait (Esc, a click on the face). */
    hover: (on: boolean, now?: boolean): void => ipcRenderer.send("acode:beside-hover", on, now === true),
    /** ACode's face pressed: the ⌘⇧Space box. */
    box: (): void => ipcRenderer.send("acode:beside-box"),
    /** The mouse over the island (it takes clicks) or not (they go through the window to what's under it). */
    capture: (on: boolean): void => ipcRenderer.send("acode:beside-capture", on),
    where: (): Promise<{ place: string; notch: boolean } | null> => ipcRenderer.invoke("acode:beside-where"),
    /** Settings: VS Code, Cursor and Windsurf found here, and whether ACode's selection extension is in each. */
    editors: (): Promise<{ name: string; added: boolean }[]> => ipcRenderer.invoke("acode:beside-editors"),
    addEditor: (name: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("acode:beside-add-editor", name),
  },
  /** The quick start (desktop-quick.ts, QuickStart.tsx): its height, putting it away, a thread opened or started, a chip's menu. */
  quickStart: {
    size: (height: number): void => ipcRenderer.send("acode:quickstart-size", height),
    hide: (): void => ipcRenderer.send("acode:quickstart-hide"),
    open: (sid: string, invite?: string): void => ipcRenderer.send("acode:quickstart-open", sid, invite),
    started: (what: { sid: string; invite?: string; title: string; where: string }): void => ipcRenderer.send("acode:quickstart-started", what),
    menu: (items: { id: string; label: string; sub?: string; checked?: boolean }[], at: { x: number; y: number }): Promise<string | null> => ipcRenderer.invoke("acode:quickstart-menu", items, at),
    onShown: (fn: (front: { app: string; text?: string; go?: boolean; mode?: "plan"; quiet?: boolean } | null) => void): (() => void) => {
      const h = (_e: unknown, front: { app: string; text?: string; go?: boolean; mode?: "plan"; quiet?: boolean } | null) => fn(front ?? null);
      ipcRenderer.on("acode:quickstart-shown", h);
      return () => void ipcRenderer.off("acode:quickstart-shown", h);
    },
    /** Beside you (beside-read.ts): what the app you were in shows, unless it's on the never list. */
    read: (never: string[]): Promise<unknown> => ipcRenderer.invoke("acode:quickstart-read", never),
    /** A fix started out of sight found no project of yours for the folder: offered in the corner window instead. */
    unplaced: (): void => ipcRenderer.send("acode:quickstart-unplaced"),
    /** "Add a picture": the app you were in, its front window as a PNG data URL, taken only when you press it. */
    shot: (): Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string; settings?: boolean }> => ipcRenderer.invoke("acode:quickstart-shot"),
    screenSettings: (): void => ipcRenderer.send("acode:quickstart-screen-settings"),
    /** A crew mate took the task: its row in the corner window (desktop-beside.ts). */
    card: (what: { sid: string; invite: string; lane: string; mate: string; task: string; kind?: string; after?: string }): void => ipcRenderer.send("acode:quickstart-card", what),
  },
  /** Point at it (point-it.tsx): the part of the window a rectangle covers, as a PNG data URL; a Preview tab's page by its webview's id. */
  pointCapture: (rect: { x: number; y: number; width: number; height: number }, wcId?: number): Promise<string | null> => ipcRenderer.invoke("acode:point-capture", rect, wcId ?? 0),
  /** The browser side panel's page tools (desktop-devtools.ts): look, slow network, cache, clear site data, the network list. */
  pageTool: (wcId: number, tool: unknown): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("acode:page-tool", wcId, tool),
  onPageNet: (fn: (wcId: number, row: unknown) => void): (() => void) => {
    const h = (_e: unknown, wcId: number, row: unknown) => fn(wcId, row);
    ipcRenderer.on("acode:page-net", h);
    return () => void ipcRenderer.off("acode:page-net", h);
  },
  /**
   * The crew, always on (desktop-always-on.ts, spec 24): open at login, what ⌘Q does with the crew in hand, keeping the computer
   * awake while plugged in, and what the crew has in hand now.
   */
  alwaysOn: {
    get: (): Promise<unknown> => ipcRenderer.invoke("acode:always-on"),
    set: (patch: { login?: boolean; loginAsked?: boolean; quit?: "ask" | "keep" | "quit"; plugged?: boolean }): Promise<unknown> => ipcRenderer.invoke("acode:always-on-set", patch),
  },
  /** Hosts (desktop-hosts.ts, spec 15): the switcher's list, a host's window opened, and Settings › Hosts. */
  hosts: {
    list: (): Promise<unknown> => ipcRenderer.invoke("acode:hosts-list"),
    open: (id: string): void => ipcRenderer.send("acode:host-open", id),
    settings: (): void => ipcRenderer.send("acode:hosts-settings"),
    onChange: (fn: () => void): (() => void) => {
      const h = () => fn();
      ipcRenderer.on("acode:hosts-changed", h);
      return () => void ipcRenderer.off("acode:hosts-changed", h);
    },
  },
  /** How many things wait on you, on the dock icon; 0 clears it. */
  setBadge: (n: number): void => ipcRenderer.send("acode:badge", n),
  /**
   * ACode for Chrome's folder dragged out of the window as the file itself, to drop on a browser's extensions page (Settings ›
   * Chrome): called from the tile's dragstart.
   */
  dragFolder: (folder: string): void => ipcRenderer.send("acode:drag-folder", folder),
  /** The system's folder picker, for where a coding agent works. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("acode:pick-folder"),
  /** The system's open panel for a file, a folder, or either (VS Code's Open, Open File, Open Folder in Code). */
  pickPath: (what: "file" | "folder" | "any"): Promise<{ path: string; dir: boolean } | null> => ipcRenderer.invoke("acode:pick-path", what),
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
      ipcRenderer.invoke("acode:pty-start", opts),
    write: (id: string, data: string): void => ipcRenderer.send("acode:pty-write", id, data),
    resize: (id: string, cols: number, rows: number): void => ipcRenderer.send("acode:pty-resize", id, { cols, rows }),
    kill: (id: string): void => ipcRenderer.send("acode:pty-kill", id),
    onData: (fn: (id: string, data: string) => void): (() => void) => {
      const h = (_e: unknown, id: string, d: string) => fn(id, d);
      ipcRenderer.on("acode:pty-data", h);
      return () => void ipcRenderer.off("acode:pty-data", h);
    },
    onExit: (fn: (id: string, code: number) => void): (() => void) => {
      const h = (_e: unknown, id: string, c: number) => fn(id, c);
      ipcRenderer.on("acode:pty-exit", h);
      return () => void ipcRenderer.off("acode:pty-exit", h);
    },
  },
  /** Its updates (desktop-update.ts): the version it is, whether a newer one is downloading or ready, and the restart into it. */
  update: {
    state: (): Promise<unknown> => ipcRenderer.invoke("acode:update-state"),
    check: (): Promise<unknown> => ipcRenderer.invoke("acode:update-check"),
    install: (): Promise<boolean> => ipcRenderer.invoke("acode:update-install"),
    onState: (fn: (s: unknown) => void): (() => void) => {
      const h = (_e: unknown, s: unknown) => fn(s);
      ipcRenderer.on("acode:update-state", h);
      return () => void ipcRenderer.off("acode:update-state", h);
    },
  },
};

contextBridge.exposeInMainWorld("acodeDesktop", bridge);
// The bridge's old name, for a page built before the rename running in this window.
contextBridge.exposeInMainWorld("fridayDesktop", bridge);

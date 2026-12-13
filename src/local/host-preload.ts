/**
 * A host's window's bridge (desktop-hosts.ts, spec 15): its page is another machine's ACode, so it gets only what lays it out as
 * the app (the macOS window buttons, full screen, its theme for the window's buttons, waking) and the host switcher's list and
 * presses. Nothing that reaches this computer: no shell, files, folder picker, editor, browser tabs or updates (preload.ts has
 * those for this computer's own page). Its terminal, files and previews are the host's, through its page as in a browser.
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("acodeDesktop", {
  platform: process.platform,
  trafficLightY: 14,
  /** A host's window: the page knows not to offer this computer's own things (a local shell, Open in editor). */
  remoteHost: true,
  onFullScreen: (fn: (full: boolean) => void): (() => void) => {
    const h = (_e: unknown, full: boolean) => fn(full);
    ipcRenderer.on("acode:full-screen", h);
    return () => void ipcRenderer.off("acode:full-screen", h);
  },
  setTheme: (theme: "dark" | "light"): void => ipcRenderer.send("acode:host-theme", theme),
  onResume: (fn: () => void): (() => void) => {
    const h = () => fn();
    ipcRenderer.on("acode:resume", h);
    return () => void ipcRenderer.off("acode:resume", h);
  },
  hosts: {
    list: (): Promise<unknown> => ipcRenderer.invoke("acode:hosts-list"),
    open: (id: string): void => ipcRenderer.send("acode:host-open", id),
    settings: (): void => ipcRenderer.send("acode:hosts-settings"),
    retry: (): void => ipcRenderer.send("acode:host-retry"),
    onChange: (fn: () => void): (() => void) => {
      const h = () => fn();
      ipcRenderer.on("acode:hosts-changed", h);
      return () => void ipcRenderer.off("acode:hosts-changed", h);
    },
  },
});

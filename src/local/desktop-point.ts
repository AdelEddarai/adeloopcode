import { ipcMain, webContents } from "electron";

/**
 * Point at it's pictures, in the desktop app (point-it.tsx; Arun, 2026-12-02): the part of the window an element covers, captured
 * as a picture for the card and the message (webContents.capturePage), from Friday's own page, or from a Preview tab's page in that
 * window (its webview's contents).
 */
export function registerPointCapture(trusted: (e: Electron.IpcMainInvokeEvent) => boolean): void {
  // Point at it: the rectangle an element covers, from the page that asked or from a Preview tab's page inside that window.
  ipcMain.handle("friday:point-capture", async (e, rect: unknown, wcId: unknown): Promise<string | null> => {
    if (!trusted(e)) return null;
    const r = (rect ?? {}) as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
    const n = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));
    const area = { x: n(r.x), y: n(r.y), width: Math.max(1, n(r.width)), height: Math.max(1, n(r.height)) };
    let wc: Electron.WebContents | undefined = e.sender;
    if (typeof wcId === "number" && wcId > 0) {
      const inner = webContents.fromId(wcId);
      // Only a webview drawn in the window that asked: never another window's page.
      if (!inner || inner.hostWebContents !== e.sender) return null;
      wc = inner;
    }
    try {
      let img = await wc.capturePage(area);
      if (img.isEmpty()) return null;
      const size = img.getSize();
      // A picture an agent reads, not a print: at most 1600 wide.
      if (size.width > 1600) img = img.resize({ width: 1600 });
      return img.toDataURL();
    } catch {
      return null;
    }
  });
}

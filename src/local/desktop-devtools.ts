import { ipcMain, webContents, type WebContents } from "electron";

/**
 * The browser side panel's page tools that only Chromium's own protocol has (the rework, 2026-12-06; designs/browser-panel frame 10):
 * the page's light or dark look, a slow network, the cache turned off, the site's data cleared, and its network requests for the
 * Console drawer's Network list. Each only on a <webview> drawn in the window that asks (hostWebContents is that window), so a page
 * can never be reached from another window or by anything but Friday's own page.
 *
 * The debugger is attached when a tool needs it and left attached for that page; a page whose DevTools are open already has it,
 * and says so.
 */

export type PageTool =
  | { op: "look"; value: "auto" | "light" | "dark" }
  | { op: "slow"; on: boolean }
  | { op: "cache"; off: boolean }
  | { op: "clear" }
  | { op: "network"; on: boolean };

export interface NetRow {
  id: string;
  url: string;
  method: string;
  type?: string;
  status?: number;
  failed?: string;
  ms?: number;
  size?: number;
}

const attached = new WeakSet<WebContents>();
const netOn = new WeakSet<WebContents>();

async function debuggerOf(wc: WebContents): Promise<Electron.Debugger> {
  if (!attached.has(wc)) {
    try {
      wc.debugger.attach("1.3");
    } catch (e) {
      if (!wc.debugger.isAttached()) throw new Error("This page's DevTools are open: close them to use this.");
      void e;
    }
    attached.add(wc);
    wc.once("destroyed", () => attached.delete(wc));
  }
  return wc.debugger;
}

export function registerPageTools(trusted: (e: Electron.IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle("friday:page-tool", async (e, wcId: unknown, raw: unknown): Promise<{ ok: boolean; error?: string }> => {
    if (!trusted(e) || typeof wcId !== "number") return { ok: false, error: "Not allowed." };
    const wc = webContents.fromId(wcId);
    if (!wc || wc.isDestroyed() || wc.hostWebContents !== e.sender || wc.getType() !== "webview") return { ok: false, error: "That page isn't in this window." };
    const t = (raw ?? {}) as PageTool;
    try {
      if (t.op === "clear") {
        const origin = new URL(wc.getURL()).origin;
        if (!/^https?:/.test(origin)) return { ok: false, error: "Nothing to clear on this page." };
        await wc.session.clearStorageData({ origin });
        await wc.session.clearCache();
        return { ok: true };
      }
      const d = await debuggerOf(wc);
      if (t.op === "look") {
        await d.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: t.value === "auto" ? "" : t.value }] });
        return { ok: true };
      }
      if (t.op === "slow" || t.op === "cache" || t.op === "network") await d.sendCommand("Network.enable");
      if (t.op === "slow") {
        // About a slow 3G phone: 400 ms each way, 400 kb/s down, 100 up.
        await d.sendCommand("Network.emulateNetworkConditions", t.on ? { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 12_500 } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        return { ok: true };
      }
      if (t.op === "cache") {
        await d.sendCommand("Network.setCacheDisabled", { cacheDisabled: !!t.off });
        return { ok: true };
      }
      if (t.op === "network") {
        if (t.on && !netOn.has(wc)) {
          netOn.add(wc);
          const host = e.sender;
          const started = new Map<string, { at: number; row: NetRow }>();
          let sent = 0;
          const tell = (row: NetRow) => {
            // At most 500 rows a page load, so a page polling in a loop can't flood the window.
            if (sent++ > 500 || host.isDestroyed()) return;
            host.send("friday:page-net", wcId, row);
          };
          d.on("message", (_ev, method, params: Record<string, unknown>) => {
            const id = String(params.requestId ?? "");
            if (method === "Network.requestWillBeSent") {
              const req = params.request as { url: string; method: string };
              if (/^data:/.test(req.url)) return;
              const row: NetRow = { id, url: req.url.slice(0, 2000), method: req.method, ...(params.type ? { type: String(params.type) } : {}) };
              started.set(id, { at: Number(params.timestamp) || 0, row });
              tell(row);
            } else if (method === "Network.responseReceived") {
              const s = started.get(id);
              const r = params.response as { status: number };
              if (s) tell((s.row = { ...s.row, status: r.status }));
            } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
              const s = started.get(id);
              if (!s) return;
              started.delete(id);
              const ms = Math.round(((Number(params.timestamp) || s.at) - s.at) * 1000);
              tell({ ...s.row, ms, ...(params.encodedDataLength ? { size: Number(params.encodedDataLength) } : {}), ...(method === "Network.loadingFailed" ? { failed: String(params.errorText ?? "failed") } : {}) });
            }
          });
          wc.on("did-start-navigation", (_ev, _url, inPage, main) => void (main && !inPage && (sent = 0)));
        }
        return { ok: true };
      }
      return { ok: false, error: "Unknown tool." };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
}

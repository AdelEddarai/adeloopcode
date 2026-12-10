import { execFile } from "node:child_process";
import { desktopCapturer, shell, systemPreferences } from "electron";

import type { FrontApp } from "./beside-read.js";

/**
 * A picture of the app you were in, taken only when you press "Add a picture" in the ⌘⇧Space box (spec 23, phase 4, use cases 5 and
 * 24: "a design on screen, build this", and an app Friday can't read gets a picture only if you ask). Only that app's front window,
 * never the whole screen, and only where Screen Recording is allowed for Friday. Kept in the box until the task starts, then sent
 * with it as an attachment; never saved anywhere else.
 */

export type Shot = { ok: true; url: string; width: number; height: number } | { ok: false; error: string; settings?: boolean };

const run = (cmd: string, args: string[], ms = 2000): Promise<string> =>
  new Promise((done) => execFile(cmd, args, { timeout: ms, windowsHide: true }, (err, out) => done(err ? "" : String(out))));

/** macOS: the window number of the app's frontmost normal window (CGWindowList is front to back), which desktopCapturer's ids carry. */
async function macWindowId(pid: number): Promise<number | null> {
  const js = `ObjC.import('CoreGraphics');
const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0));
const n = list.count; let found = 0;
for (let i = 0; i < n; i++) { const w = list.objectAtIndex(i);
  const pid = w.objectForKey('kCGWindowOwnerPID').js, layer = w.objectForKey('kCGWindowLayer').js;
  const b = w.objectForKey('kCGWindowBounds'); const h = b ? b.objectForKey('Height').js : 0;
  if (pid === ${Math.trunc(pid)} && layer === 0 && h > 80) { found = w.objectForKey('kCGWindowNumber').js; break; } }
found;`;
  const out = (await run("osascript", ["-l", "JavaScript", "-e", js])).trim();
  return Number(out) || null;
}

export async function shotOf(front: FrontApp | null): Promise<Shot> {
  if (!front) return { ok: false, error: "There's no app behind the box to take a picture of." };
  if (process.platform === "darwin") {
    const status = systemPreferences.getMediaAccessStatus("screen");
    if (status === "denied" || status === "restricted")
      return { ok: false, error: "Friday needs Screen Recording to take a picture of another app.", settings: true };
  }
  const want = process.platform === "darwin" && front.pid ? await macWindowId(front.pid) : null;
  let sources: Electron.DesktopCapturerSource[];
  try {
    sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 1600, height: 1600 }, fetchWindowIcons: false });
  } catch {
    return { ok: false, error: "Friday needs Screen Recording to take a picture of another app.", settings: process.platform === "darwin" };
  }
  const name = (s: string) => s.toLowerCase();
  const pick =
    (want && sources.find((s) => s.id.startsWith(`window:${want}:`))) ||
    (front.title && sources.find((s) => name(s.name) === name(front.title!))) ||
    sources.find((s) => name(s.name).includes(name(front.app))) ||
    null;
  if (!pick || pick.thumbnail.isEmpty()) {
    // macOS hands back no windows at all until Screen Recording is allowed.
    const none = process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") !== "granted";
    return none
      ? { ok: false, error: "Friday needs Screen Recording to take a picture of another app.", settings: true }
      : { ok: false, error: `Couldn't find ${front.app}'s window.` };
  }
  const size = pick.thumbnail.getSize();
  return { ok: true, url: pick.thumbnail.toDataURL(), width: size.width, height: size.height };
}

/** System Settings › Privacy & Security › Screen Recording. */
export const openScreenSettings = () => {
  if (process.platform === "darwin") void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
};

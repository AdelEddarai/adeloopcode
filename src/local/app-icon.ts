/**
 * ACode's own icon for its windows (desktop.ts and friends): build/icon.png, the
 * 1024px Adeloop mark. Without it a window opened from `electron .` in development
 * wears Electron's own icon in the taskbar/Dock, and only the packaged exe (whose
 * icon electron-builder stamps from build/icon.ico) would ever look like ACode.
 * Packaged, the file ships with the app (package.json `files`); in development it is
 * the repo's own build/icon.png. Missing everywhere: no icon option, Electron's own.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { app, nativeImage, type NativeImage } from "electron";

let cached: NativeImage | undefined;
let looked = false;

/** The app icon image, or undefined when no icon file can be found. */
export function appIconImage(): NativeImage | undefined {
  if (looked) return cached;
  looked = true;
  const candidates = [
    path.join(app.getAppPath(), "build", "icon.png"),
    path.join(process.resourcesPath, "icon.png"),
    path.join(app.getAppPath(), "public", "icon-512.png"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) {
      cached = img;
      return img;
    }
  }
  return undefined;
}

/** The Dock icon on macOS (development runs are not the packaged .app, so its icon is Electron's). */
export function dressDockIcon(): void {
  if (process.platform !== "darwin") return;
  const img = appIconImage();
  if (img && app.dock && !app.dock.isHidden?.()) app.dock.setIcon(img);
}

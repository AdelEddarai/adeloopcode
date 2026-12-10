import { Menu, nativeImage, nativeTheme, Tray } from "electron";
import { crewLine, type CrewNow } from "../crew-always-on.js";
import { TRAY_ICONS } from "./tray-icons.js";

/**
 * Friday in the menu bar (Arun, 2026-11-16: the menu bar mock): the Friday mark, how many agents are working beside it, an amber
 * dot on it when one needs you. Pressed, it opens the ⌘⇧Space box (desktop-quick.ts); its panel is gone (Arun, 2026-12-08: "we
 * should get rid of this then"), since the box starts work and Beside you's corner window (desktop-beside.ts) shows what finished
 * or waits. That window's page says how things stand (setState), so the mark is right with Friday's window closed.
 *
 * And where Friday is with no window at all (spec 24; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY
 * AGENTS"): its menu says what the crew has in hand and has Open Friday and Quit everything. On Windows and Linux it is the tray,
 * where closing the window leaves Friday while the person has a crew: pressed, it opens the window.
 */

const image = (one: string, two: string, template: boolean) => {
  const img = nativeImage.createEmpty();
  img.addRepresentation({ scaleFactor: 1, buffer: Buffer.from(one, "base64") });
  img.addRepresentation({ scaleFactor: 2, buffer: Buffer.from(two, "base64") });
  if (template) img.setTemplateImage(true);
  return img;
};

/** The mark in one ink (white on a dark tray, near-black on a light one), from the template's shape: Windows and Linux colour nothing. */
const inked = (dark: boolean) => {
  const out = nativeImage.createEmpty();
  for (const [b64, scaleFactor] of [[TRAY_ICONS.template, 1], [TRAY_ICONS.template2x, 2]] as const) {
    const src = nativeImage.createFromBuffer(Buffer.from(b64, "base64"));
    const { width, height } = src.getSize();
    const px = Buffer.from(src.toBitmap());
    for (let i = 0; i < px.length; i += 4) {
      const v = dark ? 0xf2 : 0x1c;
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v;
    }
    out.addRepresentation({ scaleFactor, width, height, buffer: nativeImage.createFromBitmap(px, { width, height }).toPNG() });
  }
  return out;
};

export function registerTray(deps: {
  /** Pressed: the ⌘⇧Space box. */
  press: () => void;
  /** Brings the main window forward, opening it if it was closed. */
  showMain: () => unknown;
  /** Beside you paused until when (0: not), and pausing it (0 resumes). */
  pausedUntil: () => number;
  pause: (how: "hour" | "tomorrow" | "resume") => void;
  /** Quit everything, the crew included, without asking. */
  quitAll: () => void;
  /** What the crew has in hand, for the menu's line. */
  crew: () => CrewNow | null;
}): { start: () => void; setState: (working: number, needs: number) => void; setCrew: (n: CrewNow | null) => void; tell: (title: string, text: string) => void } {
  const mac = process.platform === "darwin";
  const icons = mac
    ? { plain: image(TRAY_ICONS.template, TRAY_ICONS.template2x, true), needsDark: image(TRAY_ICONS.needsDark, TRAY_ICONS.needsDark2x, false), needsLight: image(TRAY_ICONS.needsLight, TRAY_ICONS.needsLight2x, false) }
    : null;
  let state = { working: 0, needs: 0 };
  let crew: CrewNow | null = null;
  let tray: Tray | null = null;

  const plainIcon = () => (icons ? icons.plain : inked(nativeTheme.shouldUseDarkColors));
  const tip = () => {
    const line = crewLine(crew);
    const base = state.needs ? `Friday · ${state.needs} need${state.needs === 1 ? "s" : ""} you` : state.working ? `Friday · ${state.working} working` : "Friday";
    return line && !state.needs && !state.working ? `Friday · ${line}` : base;
  };
  const paint = () => {
    if (!tray) return;
    if (icons) tray.setImage(state.needs ? (nativeTheme.shouldUseDarkColors ? icons.needsDark : icons.needsLight) : icons.plain);
    else tray.setImage(plainIcon());
    // The count beside the mark, in the menu bar's own type: nothing at all when nothing runs.
    if (mac) tray.setTitle(state.working ? String(state.working) : "", { fontType: "monospacedDigit" });
    tray.setToolTip(tip());
  };
  nativeTheme.on("updated", paint);

  const menu = () => {
    const line = crewLine(crew ?? deps.crew());
    return Menu.buildFromTemplate([
      ...(line ? [{ label: line, enabled: false }, { type: "separator" as const }] : []),
      { label: "Start a task…", click: () => deps.press() },
      { label: "Open Friday", click: () => void deps.showMain() },
      { type: "separator" },
      ...(deps.pausedUntil()
        ? [{ label: `Beside you paused until ${new Date(deps.pausedUntil()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`, enabled: false }, { label: "Resume", click: () => deps.pause("resume") }]
        : [{ label: "Pause Beside you", submenu: [{ label: "For an hour", click: () => deps.pause("hour") }, { label: "Until tomorrow", click: () => deps.pause("tomorrow") }] }]),
      { type: "separator" },
      { label: "Quit everything", click: () => deps.quitAll() },
    ]);
  };

  const start = () => {
    if (tray) return;
    tray = new Tray(plainIcon());
    if (mac) tray.setIgnoreDoubleClickEvents(true);
    paint();
    // On a Mac the mark opens the box; on Windows and Linux the tray icon is how Friday's window comes back.
    tray.on("click", () => (mac ? deps.press() : void deps.showMain()));
    tray.on("right-click", () => tray?.popUpContextMenu(menu()));
    if (!mac) tray.setContextMenu(menu());
  };
  const setState = (working: number, needs: number) => {
    state = { working, needs };
    paint();
  };
  const setCrew = (n: CrewNow | null) => {
    const changed = JSON.stringify(n) !== JSON.stringify(crew);
    crew = n;
    if (!changed || !tray) return;
    tray.setToolTip(tip());
    // Linux reads the menu set on it, not one popped up: kept current.
    if (!mac) tray.setContextMenu(menu());
  };
  const tell = (title: string, text: string) => {
    if (process.platform === "win32") tray?.displayBalloon({ title, content: text, iconType: "info" });
  };
  return { start, setState, setCrew, tell };
}

/**
 * The crew, always on (spec 24, wave 1; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"):
 * the decisions the desktop app and the server make about keeping the crew running, kept apart from Electron so they can be
 * tested on their own. What the crew has in hand now (CrewNow), whether ⌘Q asks, how Friday starts at login on each system,
 * what is said after the computer slept, and how the Crew page says where the crew lives.
 */

/** What the crew has in hand right now, as the server reads it (app.ts crewNow). */
export interface CrewNow {
  /** Crew mates on this computer's crew. */
  mates: number;
  /** Turns running now. */
  working: number;
  /** Mates waiting on the person (a go-ahead, a question). */
  needs: number;
  /** The soonest thing due: a routine, a wake at a time, a resume; null when nothing is set for a time. */
  nextAt: number | null;
  /** Something keeps it going without a time: routines or goals set, a wake watching, a room running on its own, work queued. */
  active: boolean;
  /** The person paused the whole crew. */
  paused: boolean;
  /** The crew was moved to another computer and runs there (crew-home.ts): nothing of it runs here. */
  elsewhere?: string;
}

export const HOUR = 3_600_000;

/** Whether the crew has work in hand here: something running, due within the hour, or set to keep going. */
export function crewInHand(n: CrewNow | null, now = Date.now()): boolean {
  if (!n || n.elsewhere || n.paused || !n.mates) return false;
  return n.working > 0 || n.active || (n.nextAt !== null && n.nextAt <= now + HOUR);
}

/** Whether something of the crew's runs now or is due within the hour (what keeps the computer awake while plugged in). */
export function crewBusySoon(n: CrewNow | null, now = Date.now()): boolean {
  if (!n || n.elsewhere || n.paused || !n.mates) return false;
  return n.working > 0 || (n.nextAt !== null && n.nextAt <= now + HOUR);
}

/** What ⌘Q does when nothing was chosen for good ("ask"), or what was ("keep", "quit"). */
export type QuitPref = "ask" | "keep" | "quit";

/**
 * ⌘Q (Arun, 2026-12-08, spec 24): with the crew working, waking soon, or with routines or goals set, it asks once whether to keep
 * the crew running in the background or quit everything, unless the person said which for good. With nothing in hand it quits.
 */
export function quitDecision(n: CrewNow | null, pref: QuitPref | undefined, now = Date.now()): "ask" | "keep" | "quit" {
  if (!crewInHand(n, now)) return "quit";
  return pref === "keep" || pref === "quit" ? pref : "ask";
}

/** The ⌘Q question's one line of detail: what the crew has going, in plain words. */
export function quitDetail(n: CrewNow, machine: string, now = Date.now()): string {
  const what =
    n.working > 0
      ? `${n.working === 1 ? "A crew mate is" : `${n.working} crew mates are`} working.`
      : n.nextAt !== null && n.nextAt <= now + HOUR
        ? `Something is due in ${durationWords(Math.max(60_000, n.nextAt - now))}.`
        : "Your crew has routines and goals set.";
  return `${what} Keep Friday running in the background and they carry on while this ${machine} is awake.`;
}

/** Launch at login, as each system wants it: macOS and Windows through Electron's login item, Linux through an autostart file. */
export type LoginItemPlan =
  | { kind: "login-item"; settings: { openAtLogin: boolean; openAsHidden?: boolean; args?: string[]; path?: string } }
  | { kind: "autostart"; file: string; text: string | null };

/** The flag Friday is started with at login, so it starts in the background with no window. */
export const HIDDEN_ARG = "--hidden";

/**
 * How to turn launch at login on or off here. macOS: a login item started hidden (openAsHidden, for systems before Ventura that
 * still honour it; wasOpenedAtLogin tells Friday on newer ones). Windows: the same item with `--hidden`, which is how it knows.
 * Linux: ~/.config/autostart/friday.desktop running the app (the AppImage itself when that is how it runs) with `--hidden`,
 * removed to turn it off.
 */
export function loginItemPlan(o: { platform: NodeJS.Platform; on: boolean; exe: string; appImage?: string; home: string; configHome?: string }): LoginItemPlan {
  if (o.platform === "darwin") return { kind: "login-item", settings: { openAtLogin: o.on, openAsHidden: o.on } };
  if (o.platform === "win32") return { kind: "login-item", settings: { openAtLogin: o.on, path: o.exe, args: o.on ? [HIDDEN_ARG] : [] } };
  const dir = `${(o.configHome || `${o.home}/.config`).replace(/\/+$/, "")}/autostart`;
  const exe = o.appImage || o.exe;
  const quoted = /[\s"'\\$`]/.test(exe) ? `"${exe.replace(/(["\\$`])/g, "\\$1")}"` : exe;
  return {
    kind: "autostart",
    file: `${dir}/friday.desktop`,
    text: o.on ? ["[Desktop Entry]", "Type=Application", "Name=Friday", "Comment=Keeps your crew running", `Exec=${quoted} ${HIDDEN_ARG}`, "X-GNOME-Autostart-enabled=true", "NoDisplay=false", "Terminal=false", ""].join("\n") : null,
  };
}

/** Whether this start is a login's, so Friday starts in the background with no window. */
export function startedHidden(argv: readonly string[], openedAtLogin: boolean): boolean {
  return argv.includes(HIDDEN_ARG) || openedAtLogin;
}

/** A length of time, as people say it: "under a minute", "12m", "1h 20m", "2 days 3h". */
export function durationWords(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return "under a minute";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return `${d} day${d === 1 ? "" : "s"}${hh ? ` ${hh}h` : ""}`;
}

/** What this computer is called in a sentence: "Mac", "PC" or "computer". */
export const machineWord = (platform: NodeJS.Platform | string): string => (platform === "darwin" ? "Mac" : platform === "win32" ? "PC" : "computer");

/** The crew room's one quiet line after the computer slept with work in hand: "Paused while your Mac slept, 1h 20m". */
export function sleepNote(ms: number, platform: NodeJS.Platform | string): string {
  return `Paused while your ${machineWord(platform)} slept, ${durationWords(ms)}`;
}

/** Sleeps shorter than this aren't worth a line: a lid shut and opened again. */
export const SLEEP_NOTE_MIN_MS = 2 * 60_000;

/** The phone's word as the computer goes to sleep with crew work in hand, once per sleep. */
export const sleepPush = (platform: NodeJS.Platform | string) => ({ title: "Crew paused", body: `Your ${machineWord(platform)} went to sleep, so the crew stopped until it wakes.` });

/**
 * Keeping the computer awake for the crew (spec 24): while plugged in, with the setting on, while a turn runs or something is due
 * within the hour. On battery it is left to sleep as it would (Away still asks for it, desktop.ts syncAwake).
 */
export function wantsPluggedAwake(o: { setting: boolean; onBattery: boolean; crew: CrewNow | null; now?: number }): boolean {
  return o.setting && !o.onBattery && crewBusySoon(o.crew, o.now);
}

/** A clock time as the person reads it: "3:10" today, "Tue 3:10" this week, else the date. */
export function clockWords(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, (m) => m.trim().toLowerCase());
  const day = new Date(now);
  if (d.toDateString() === day.toDateString()) return time;
  if (now - at < 6 * 86_400_000) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** Where the crew lives, as the Crew page's header says it. */
export function homeWords(h: { where: "here" | "moving" | "host" | "back" | "gone"; label?: string; link?: "up" | "connecting" | "down"; offlineSince?: number | null; platform?: string; to?: string }, now = Date.now()): string {
  if (h.where === "here") return `On this ${machineWord(h.platform ?? "")}`;
  if (h.where === "gone") return h.to ? `Moved back to ${h.to}` : "Moved to another computer";
  const at = h.label || "your other computer";
  if (h.where === "moving") return `Moving to ${at}…`;
  if (h.where === "back") return `Coming back from ${at}…`;
  if (h.link === "up") return `On ${at} · online`;
  if (h.offlineSince) return `On ${at} · offline since ${clockWords(h.offlineSince, now)}`;
  return `On ${at} · connecting`;
}

/** How long a host may be out of reach, with crew work due there, before the phone is told. */
export const HOST_DOWN_PUSH_MS = 10 * 60_000;

/**
 * Whether to tell the phone the crew's computer can't be reached: out of reach for more than ten minutes while the crew there had
 * work due (as it said last), and not said already for this outage.
 */
export function hostDownPush(o: { link: "up" | "connecting" | "down"; downSince: number | null; crew: CrewNow | null; said: number | null; now?: number }): boolean {
  const now = o.now ?? Date.now();
  if (o.link === "up" || !o.downSince || now - o.downSince < HOST_DOWN_PUSH_MS) return false;
  if (o.said === o.downSince) return false;
  // What it last said of its crew; not said at all is taken as work due (an older Friday there, or never asked yet).
  return !o.crew || crewInHand({ ...o.crew, elsewhere: undefined }, now);
}

/** The crew's line in the menu: what it has in hand, or nothing when it has no mates here. */
export function crewLine(n: CrewNow | null, now = Date.now()): string | null {
  if (!n || !n.mates) return null;
  if (n.elsewhere) return `Crew runs on ${n.elsewhere}`;
  if (n.paused) return "Crew paused";
  if (n.needs) return `Crew: ${n.needs} need${n.needs === 1 ? "s" : ""} you`;
  if (n.working) return `Crew: ${n.working} working`;
  if (n.nextAt !== null && n.nextAt > now) return `Crew: next in ${durationWords(n.nextAt - now)}`;
  return "Crew: ready";
}

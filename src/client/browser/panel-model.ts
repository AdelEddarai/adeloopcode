/**
 * The browser side panel's words and numbers, kept out of the drawing (Preview.tsx, BrowserChrome.tsx) so they are tested on
 * their own: which dev server the address chip names, what starting one would run, the server's state in a word, the devices and
 * how a page fits them, a version's name, and who a Point at it note goes to.
 *
 * The rework (Arun, 2026-12-06: "rework the browser side panel too to be more useful with simplistic controls and features too";
 * designs/browser-panel, frames 1–11).
 */

/** A server on this machine, as the server menu lists it (Preview.tsx localServers). */
export interface ServerRow {
  url: string;
  command: string;
  ready: boolean;
  preview: boolean;
  elsewhere?: boolean;
}

/** The server the page is on, for the address chip: the one on the page's port, else the project's own, else the first here. */
export function chipServer(servers: readonly ServerRow[], page: string): ServerRow | null {
  const port = portOf(page);
  return (port ? servers.find((s) => portOf(s.url) === port) : undefined) ?? servers.find((s) => s.preview) ?? servers.find((s) => !s.elsewhere) ?? null;
}

export function portOf(url: string): string {
  try {
    const u = new URL(url);
    return u.port || (u.protocol === "https:" ? "443" : "80");
  } catch {
    return "";
  }
}

/** A page's address as the bar shows it after the chip: the path on a local server, the whole address elsewhere. */
export function pathShown(url: string, local: boolean): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    return local ? `${u.pathname}${u.search}${u.hash}` || "/" : url;
  } catch {
    return url;
  }
}

/** What the project's own scripts and packages say starting it would be, for the empty page's one primary (frame 8). */
export interface StartGuess {
  script: string;
  command: string;
  /** "Vite", "Next.js": what it is, when its packages say. */
  framework?: string;
  /** The port it usually comes up on. */
  port?: number;
}

const USUAL_PORT: Record<string, number> = { Vite: 5173, "Next.js": 3000, Astro: 4321, Remix: 3000, SvelteKit: 5173, Nuxt: 3000, "Create React App": 3000, Angular: 4200, Gatsby: 8000, Parcel: 1234, Expo: 8081 };

export function startGuess(o: { scripts: string[]; static: boolean; framework?: string } | null): StartGuess | null {
  const script = o?.scripts[0];
  if (!script) return null;
  const fw = o?.framework;
  return { script, command: `npm run ${script}`, ...(fw ? { framework: fw } : {}), ...(fw && USUAL_PORT[fw] ? { port: USUAL_PORT[fw] } : {}) };
}

/** The dev server's state, as the chip's dot and the foot say it. */
export type ServerState = "run" | "start" | "crash" | "none";

export function serverState(o: { info: { ready: boolean } | null; ended?: { exitCode?: number | null } | null; down?: boolean; page?: boolean }): ServerState {
  if (o.info) return o.info.ready ? (o.down ? "crash" : "run") : "start";
  if (o.ended && o.ended.exitCode !== 0) return "crash";
  // A page on some server Friday didn't start, answering: running as far as anyone here can tell.
  if (o.page && !o.down) return "run";
  return "none";
}

export function stateWords(s: ServerState, exitCode?: number | null): string {
  if (s === "run") return "Running";
  if (s === "start") return "Starting";
  if (s === "crash") return exitCode !== undefined && exitCode !== null ? `Stopped · exit ${exitCode}` : "Stopped";
  return "Not running";
}

/** The script a command runs ("npm run dev" → "dev"), to start it again the same way. */
export const scriptOf = (command: string): string | undefined => /\bnpm run (\S+)/.exec(command)?.[1];

// ── Devices ──

export type DeviceKind = "desktop" | "tablet" | "phone";
export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  w: number;
  h: number;
}

export const DEVICES: readonly Device[] = [
  { id: "iphone-se", name: "iPhone SE", kind: "phone", w: 375, h: 667 },
  { id: "iphone-15", name: "iPhone 15", kind: "phone", w: 393, h: 852 },
  { id: "pixel-8", name: "Pixel 8", kind: "phone", w: 412, h: 915 },
  { id: "ipad-mini", name: "iPad mini", kind: "tablet", w: 768, h: 1024 },
  { id: "ipad-air", name: "iPad Air", kind: "tablet", w: 820, h: 1180 },
];
export const DEFAULT_DEVICE: Record<Exclude<DeviceKind, "desktop">, string> = { phone: "iphone-15", tablet: "ipad-air" };

export const deviceById = (id: string): Device | undefined => DEVICES.find((d) => d.id === id);

/** The size the page sees: the device's, turned on its side when rotated. */
export function deviceSize(d: Device, rotated: boolean): { w: number; h: number } {
  return rotated ? { w: d.h, h: d.w } : { w: d.w, h: d.h };
}

/**
 * How big a device's page is drawn in the space there is: whole, never larger than life, with `pad` around it. `zoom` 0 is Fit;
 * any other is that scale, as asked.
 */
export function fitScale(size: { w: number; h: number }, room: { w: number; h: number }, zoom = 0, pad = 24): number {
  if (zoom > 0) return zoom;
  const s = Math.min((room.w - pad * 2) / size.w, (room.h - pad * 2) / size.h, 1);
  return Math.max(0.1, Math.round(s * 100) / 100);
}

/** The three widths of the responsive check (frame 6). */
export const RESPONSIVE_WIDTHS = [375, 768, 1280] as const;

/** A version's name from the file a save changed: "src/SeatStepper.tsx" → "Seat stepper". */
export function versionName(file?: string, fallback = "Reloaded"): string {
  const base = file?.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  if (!base || /^(index|main|app|page|layout)$/i.test(base)) return base ? base[0]!.toUpperCase() + base.slice(1) : fallback;
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : fallback;
}

// ── Point at it: who gets the note ──

export interface AgentRef {
  lane: string;
  name: string;
  /** Working on a turn now. */
  running?: boolean;
  /** When it last did anything (a turn's start or end), for which one is driving when none runs. */
  lastAt?: number;
}

/**
 * Who a note goes to by default: the agent driving the session, which is the one working now (the main lane first when several
 * are), else the one heard from last, else the main lane.
 */
export function defaultRecipient(agents: readonly AgentRef[], main = "main"): string {
  const running = agents.filter((a) => a.running);
  if (running.length) return (running.find((a) => a.lane === main) ?? running[0]!).lane;
  const last = [...agents].sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))[0];
  return last && (last.lastAt ?? 0) > 0 ? last.lane : main;
}

/** The note an agent gets: the person's words, then what was pointed at, where it lives when that is known. */
export function noteMessage(note: string, pick: { selector: string; text?: string; url: string; component?: string; source?: string }, place?: string | null): string {
  let where = pick.url;
  try {
    const u = new URL(pick.url);
    where = u.pathname + u.search;
  } catch {
    // As it came.
  }
  const lines = [note.trim(), "", `Pointed at on ${where} (the picture is attached):`, `- selector: \`${pick.selector}\``];
  if (pick.text) lines.push(`- text: “${pick.text.slice(0, 120)}”`);
  const src = place ?? pick.source;
  if (pick.component || src) lines.push(`- ${pick.component ? `the ${pick.component} component` : "defined"}${src ? ` at ${src}` : ""}`);
  return lines.join("\n");
}

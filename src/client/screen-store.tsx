/**
 * Crew mates' screens, as this window knows them (Arun, 2026-11-30, the crew powers: "4 · A screen you can watch"): which mate has a
 * page open, what it is doing on it this moment, and who holds it. The desktop app asks for a screen when a mate opens its first page
 * and tells each step (local/desktop-browser.ts, friday:screen-open and friday:screen-act); the page itself is drawn by ScreenHost
 * (MateScreen.tsx), loaded only once there is one. Small and always loaded: the "On screen" dot on a mate's row and the tab beside
 * its chat read it from anywhere.
 *
 * Desktop only: in a browser, or an app from before screens, nothing here ever fills and nothing shows.
 */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import type { ScreenView } from "../browser-screen.js";
import "./screen-dot.css";

export interface ScreenPoint {
  x: number;
  y: number;
  w: number;
  h: number;
  top?: number;
  left?: number;
}

export interface ScreenRec {
  key: string;
  sid: string;
  lane: string;
  /** The address it was first drawn with: the webview's src, never changed after (a change would load it again). */
  first: string;
  url: string;
  title: string;
  /** An action under way, what it is, and where on the page. */
  busy: boolean;
  action?: string;
  label?: string;
  text?: string;
  point?: ScreenPoint;
  failed?: boolean;
  /** When its last step began or ended. */
  at: number;
  /** Who holds the page, as the server last said (the screen's buttons). */
  hold?: ScreenView["hold"];
}

export const screenKey = (sid: string, lane: string) => `${sid}|${lane}`;

const recs = new Map<string, ScreenRec>();
let list: ScreenRec[] = [];
const subs = new Set<() => void>();
const changed = () => {
  list = [...recs.values()];
  for (const f of subs) f();
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Whether this window can draw mates' screens: the desktop app, new enough. */
export const screensOn = (): boolean => typeof window !== "undefined" && typeof window.fridayDesktop?.browser?.screen === "function";

/**
 * Screens the person put away with the × on their tab (Arun, 2026-12-01: "be able to close these or something"): out of the panel, the
 * page kept out of sight so the mate's work on it goes on. Back when asked for (the "On screen" dot, a sign-in card) or when a closed
 * one opens again.
 */
const hidden = new Set<string>();
export const screenHidden = (key: string): boolean => hidden.has(key);
export function hideScreen(key: string): void {
  if (hidden.has(key)) return;
  hidden.add(key);
  changed();
}

/** A screen asked for, drawn by ScreenHost with this address. */
function opened(sid: string, lane: string, url: string): void {
  const key = screenKey(sid, lane);
  const had = recs.get(key);
  if (!had) hidden.delete(key);
  recs.set(key, had ? { ...had, at: Date.now() } : { key, sid, lane, first: url, url, title: "", busy: true, action: "open", at: Date.now() });
  changed();
  if (!had) for (const f of openers) f(sid, lane);
}

/** A step the desktop app told of. */
function acted(a: Record<string, unknown>): void {
  const sid = String(a.sid ?? "");
  const lane = String(a.lane ?? "");
  const r = recs.get(screenKey(sid, lane));
  if (!r) return;
  const busy = a.busy === true;
  const next: ScreenRec = { ...r, busy, at: Number(a.at) || Date.now(), ...(typeof a.url === "string" && a.url ? { url: a.url } : {}), ...(typeof a.title === "string" ? { title: a.title } : {}) };
  if (busy) {
    next.action = String(a.action ?? "");
    if (typeof a.label === "string") next.label = a.label;
    else if (a.action !== r.action) delete next.label;
    if (typeof a.text === "string") next.text = a.text;
    else delete next.text;
    const p = a.point as ScreenPoint | undefined;
    if (p && typeof p.x === "number") next.point = p;
    else if (a.action !== "type" && a.action !== "click") delete next.point;
    delete next.failed;
  } else if (a.failed) next.failed = true;
  recs.set(r.key, next);
  changed();
}

/** Where the page went on its own (a link, a redirect, the person driving): the bar follows. */
export function screenMoved(key: string, p: { url?: string; title?: string }): void {
  const r = recs.get(key);
  if (!r || ((p.url === undefined || p.url === r.url) && (p.title === undefined || p.title === r.title))) return;
  recs.set(key, { ...r, ...(p.url ? { url: p.url } : {}), ...(p.title !== undefined ? { title: p.title } : {}) });
  changed();
}

/** Who holds it, as the server says: the host keeps its shield up while the mate drives. */
export function screenHeld(key: string, hold: ScreenView["hold"]): void {
  const r = recs.get(key);
  if (!r || r.hold === hold) return;
  const next = { ...r };
  if (hold) next.hold = hold;
  else delete next.hold;
  recs.set(key, next);
  changed();
}

/** A screen closed: its page goes, and the mate's next open draws a new one. */
export function closeScreen(key: string): void {
  hidden.delete(key);
  if (recs.delete(key)) changed();
}

let wired = false;
/** Listening to the desktop app for screens and their steps, once, from the start (App.tsx ScreenHostGate). */
function wire(): void {
  if (wired || !screensOn()) return;
  wired = true;
  const b = window.fridayDesktop!.browser!;
  b.onScreen?.((ask) => opened(ask.sid, ask.lane, ask.url));
  b.onScreenAct?.(acted);
}

export function useScreens(): ScreenRec[] {
  return useSyncExternalStore(subscribe, () => list);
}

export function useScreenRec(sid: string, lane: string): ScreenRec | null {
  return useSyncExternalStore(subscribe, () => recs.get(screenKey(sid, lane)) ?? null);
}

/** Whether a mate is on its screen now: a step under way, or one in the last little while. */
export const onScreenNow = (r: ScreenRec | null | undefined, now = Date.now()): boolean => !!r && (r.busy || now - r.at < 20_000);

/** A mate's screen on any session (`mine` says which lanes are its), for its dot: the freshest one, while it browses. */
export function useMateOnScreen(mine: (lane: string) => boolean): ScreenRec | null {
  const all = useScreens();
  const r = all.filter((x) => mine(x.lane)).sort((a, b) => b.at - a.at)[0] ?? null;
  // A step's end is a moment: the dot stays on a little after it, then goes by itself.
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!r || r.busy) return;
    const left = 20_000 - (Date.now() - r.at);
    if (left <= 0) return;
    const t = setTimeout(() => redraw((n) => n + 1), left + 50);
    return () => clearTimeout(t);
  }, [r?.at, r?.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  return onScreenNow(r) ? r : null;
}

// ── Where the page is drawn ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The place in the side panel each screen is drawn over (MateScreenPane), by key: none, and it is kept out of sight. */
const slots = new Map<string, HTMLElement>();
const slotSubs = new Set<() => void>();
export function setScreenSlot(key: string, el: HTMLElement | null): void {
  if (el) slots.set(key, el);
  else slots.delete(key);
  for (const f of slotSubs) f();
}
export function useScreenSlot(key: string): HTMLElement | null {
  return useSyncExternalStore(
    (f) => (slotSubs.add(f), () => void slotSubs.delete(f)),
    () => slots.get(key) ?? null,
  );
}

/** Each screen's webview, for the person's own Back, Forward and address while they have the page. */
export const screenViews = new Map<string, HTMLElement & { loadURL?(u: string): Promise<void>; goBack?(): void; goForward?(): void; canGoBack?(): boolean; canGoForward?(): boolean }>();

// ── Opening one ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const openers = new Set<(sid: string, lane: string) => void>();
/** A mate drawing its first screen: the session showing its chat opens the tab (SessionView), no pop-up anywhere else. */
export const onScreenOpened = (f: (sid: string, lane: string) => void) => (openers.add(f), () => void openers.delete(f));

const showers = new Set<(sid: string, lane: string) => void>();
/** The screen asked to be shown (the sign-in card's Open the sign-in, the "On screen" dot): the session it is in shows it. */
export const showScreen = (sid: string, lane: string): void => {
  if (hidden.delete(screenKey(sid, lane))) changed();
  showers.forEach((f) => f(sid, lane));
};
export const onShowScreen = (f: (sid: string, lane: string) => void) => (showers.add(f), () => void showers.delete(f));

// ── Drawn from the app's root ──────────────────────────────────────────────────────────────────────────────────────────────────

const ScreenHost = lazy(() => import("./MateScreen.js").then((m) => ({ default: m.ScreenHost })));

/** In the desktop app: listens for screens from the start, and draws them once there is one. */
export function ScreenHostGate() {
  useEffect(wire, []);
  const any = useScreens().length > 0;
  return any ? (
    <Suspense fallback={null}>
      <ScreenHost />
    </Suspense>
  ) : null;
}

/** "On screen": a quiet dot by a mate browsing now, wherever its row or face is (no pop-up); `show` makes it open the screen. */
export function ScreenDot({ mine, label = false, show = false }: { mine: (lane: string) => boolean; label?: boolean; show?: boolean }) {
  const r = useMateOnScreen(mine);
  if (!r) return null;
  const inner = (
    <>
      <i aria-hidden="true" />
      {label && <span>On screen</span>}
    </>
  );
  return show ? (
    <button type="button" className={`scr-dot${label ? " has-label" : ""}`} title="Browsing now: show its screen" aria-label="On screen: show its screen" onClick={() => showScreen(r.sid, r.lane)}>
      {inner}
    </button>
  ) : (
    <span className={`scr-dot${label ? " has-label" : ""}`} title="Browsing now" role="status" aria-label="On screen">
      {inner}
    </span>
  );
}

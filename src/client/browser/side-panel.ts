/**
 * The in-chat live-app card and the browser side panel showing one page between them (designs/browser-panel notes, "How it connects
 * to the inline card"; the card is ade-phase1's). The card's **Open side by side** calls `openSideBySide`: the panel opens on the same
 * address and version, and while a panel shows that address the card reads `inSidePanel` true and says "In the side panel", so there
 * is one live page, not two.
 *
 * Small and eager: the card imports it without the panel's code.
 */
import { useEffect, useState } from "react";
import { openInPreview } from "../previewBus.js";

/** A version asked for by the card, per session and address, taken once by the panel showing it. */
const wanted = new Map<string, number>();
/** What each session's browser panels show now: address → how many panels show it. */
const shown = new Map<string, Map<string, number>>();
const subs = new Set<() => void>();

/** An address as the two sides compare it: no hash, no trailing slash, and localhost by one name. */
export function samePageKey(url: string): string {
  try {
    const u = new URL(url);
    const host = ["127.0.0.1", "[::1]", "0.0.0.0"].includes(u.hostname) ? "localhost" : u.hostname;
    return `${u.protocol}//${host}${u.port ? `:${u.port}` : ""}${u.pathname.replace(/\/$/, "")}${u.search}`;
  } catch {
    return url.replace(/#.*$/, "").replace(/\/$/, "");
  }
}

/** The card's Open side by side: the panel on `url`, on version `version` (its n) when given. */
export function openSideBySide(sid: string, url: string, version?: number): void {
  if (version) wanted.set(`${sid}|${samePageKey(url)}`, version);
  openInPreview(url, sid, "auto");
}

/**
 * The same, asked by event, for a card that would rather not import this: `friday:open-side-by-side` with { sid, url, version? }.
 */
export const OPEN_SIDE_BY_SIDE = "friday:open-side-by-side";
if (typeof addEventListener === "function")
  addEventListener(OPEN_SIDE_BY_SIDE, (e) => {
    const d = (e as CustomEvent<{ sid?: unknown; url?: unknown; version?: unknown }>).detail ?? {};
    if (typeof d.sid === "string" && typeof d.url === "string" && /^https?:\/\//i.test(d.url)) openSideBySide(d.sid, d.url, typeof d.version === "number" ? d.version : undefined);
  });

/** The version the card asked for at this address, once. */
export function takeWantedVersion(sid: string, url: string): number | undefined {
  const k = `${sid}|${samePageKey(url)}`;
  const v = wanted.get(k);
  wanted.delete(k);
  return v;
}

/** A panel showing `url` in `sid` (its return: no longer). */
export function showingInPanel(sid: string, url: string): () => void {
  const key = samePageKey(url);
  const m = shown.get(sid) ?? new Map<string, number>();
  shown.set(sid, m);
  m.set(key, (m.get(key) ?? 0) + 1);
  for (const f of subs) f();
  return () => {
    const n = (m.get(key) ?? 1) - 1;
    if (n > 0) m.set(key, n);
    else m.delete(key);
    for (const f of subs) f();
  };
}

export function inSidePanel(sid: string, url: string): boolean {
  return (shown.get(sid)?.get(samePageKey(url)) ?? 0) > 0;
}

/** For the card: whether a side panel shows this page now, kept current. */
export function useInSidePanel(sid: string | null | undefined, url: string | null | undefined): boolean {
  const [on, setOn] = useState(() => !!sid && !!url && inSidePanel(sid, url));
  useEffect(() => {
    if (!sid || !url) return setOn(false);
    const f = () => setOn(inSidePanel(sid, url));
    f();
    subs.add(f);
    return () => void subs.delete(f);
  }, [sid, url]);
  return on;
}

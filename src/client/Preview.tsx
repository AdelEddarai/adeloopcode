import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import "./browser.css";
import { createPortal } from "react-dom";
import { BrowserStart } from "./WorkRail.js";
import type { PreviewInfo } from "../runner/preview.js";
import { Icon } from "./icons.js";
import { api, uploadFile } from "./api.js";
import type { Send } from "./useSession.js";
import { hostApi, linkToken, useMachine } from "./local.js";
import { addToComposer, describePick, POINT_CANCEL, POINT_SCRIPT, type Pick } from "./point.js";
import { isLocal } from "./edition.js";
import { openOutside } from "./openOutside.js";
import { isLocalUrl, takeIosAsk, takePendingPreview, throughFriday, type PreviewTarget } from "./previewBus.js";
import type { Identity } from "./storage.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { IosPreview } from "./IosPreview.js";
import { tabListKeys } from "./roving.js";
import { PanelGuard } from "./guard.js";
import { MAIN_LANE } from "../types.js";
import { ConsoleBuffer, levelOf, reloadOf, type ConsoleEntry } from "../page-console.js";
import { CrashCard, DeviceBar, EmptyStart, Foot, PointHint, PointNote, Toolbar } from "./browser/BrowserChrome.js";
import { chipServer, DEFAULT_DEVICE, defaultRecipient, deviceById, deviceSize, fitScale, noteMessage, pathShown, portOf, RESPONSIVE_WIDTHS, scriptOf, serverState, startGuess, versionName, type AgentRef, type DeviceKind } from "./browser/panel-model.js";
import { SourceMapper, projectFile, type Place } from "./browser/source-map.js";
import { keepVersion, onVersions, versionLabel, versionsOf, SHOT_MAX_W, type PageVersion } from "./browser/versions.js";
import { showingInPanel, takeWantedVersion } from "./browser/side-panel.js";
import { OVERFLOW_SCRIPT } from "./point.js";
import { openTab as openSideTab } from "./tab-open.js";
import type { DrawerTab, NetRow, Overflow, RecordState } from "./browser/browser-modes.js";

export { localServers, useLocalServers, usePreviewInfo, useBackgroundTasks, same, type LocalServer, type FoundServer, type BackgroundTask } from "./preview-hooks.js";
import { localServers, useLocalServers, useBackgroundTasks, same, type LocalServer, type FoundServer } from "./preview-hooks.js";

/**
 * The project, running.
 *
 * A diff says what changed; this says what it does. The dev server runs on the
 * machine doing the work — so when that machine is this one the frame points
 * straight at it, and when it's someone's linked laptop the bytes come back
 * over the link instead.
 */

type Options = { scripts: string[]; static: boolean; framework?: string };

interface Tab {
  id: string;
  url: string;
  /** Where the page has gone since it was opened: what the address bar shows. */
  seen?: string;
  /** The page didn't come: nothing answered at that address. */
  down?: boolean;
  /** The page's own title, once it has said it: a Browser tab in a tab group is named by it (TabGroups.tsx). */
  title?: string;
  /**
   * Where this tab has been and where Back left, for Back and Forward where the page's own history can't be read: the web
   * build's iframe. They were always disabled there (QA, 2026-10-28; Arun: "TEST EVERYTHING… EVERY INTERACTION").
   */
  past?: string[];
  ahead?: string[];
}

/** A tab sent to an address: where it was goes on its Back list, and Forward starts again. */
function moved(tab: Tab, url: string, follows: string): Tab {
  const from = tab.url || follows;
  const past = from && from !== url ? [...(tab.past ?? []), from].slice(-50) : tab.past;
  return { id: tab.id, url, ...(past?.length ? { past } : {}) };
}

/** The title of the page Friday sends back when a previewed server doesn't answer (see /api/preview in app.ts). */
const NOTHING_ANSWERED = "Nothing answered";

type Heard = { source: unknown; origin: string; data: unknown };

/** The origin of a preview served through Friday (a ticket's address), or "" for anything else. */
function previewOriginOf(src: string, here: string): string {
  try {
    const u = new URL(src, here);
    return u.pathname.startsWith("/api/preview/") ? u.origin : "";
  } catch {
    return "";
  }
}

/**
 * What a preview served on its own site (see /api/preview in app.ts), which the panel can't read, says by message: only
 * from the frame showing that tab, and only from the address that tab's preview is on. Anything else: null.
 */
export function fromPreview(e: Heard, frame: Window | null | undefined, src: string, here: string): Record<string, unknown> | null {
  const from = previewOriginOf(src, here);
  const ok = !!frame && !!from && e.source === frame && e.origin === from && !!e.data && typeof e.data === "object";
  return ok ? (e.data as Record<string, unknown>) : null;
}

/** Friday's "Nothing answered" page saying so from a preview on its own site. */
export function nothingAnswered(e: Heard, frame: Window | null | undefined, src: string, here: string): boolean {
  const d = fromPreview(e, frame, src, here);
  return d?.type === "friday-preview" && d.state === "nothing-answered";
}

/** A ticket's link (relative, or absolute on a preview site of its own), as the key it is remembered by: its path. */
export function ticketPath(url: string, here: string): string {
  return new URL(url, here).pathname.replace(/\/$/, "");
}

/** The address a page is really at: a ticket's link, on whichever host, read back as the machine's own address. */
export function addressThrough(url: string, through: Map<string, string>): string {
  const m = url.match(/^(?:https?:\/\/[^/]+)?(\/api\/preview\/[\w-]+)(\/.*)?$/);
  const base = m ? through.get(m[1]!) : undefined;
  return base ? `${base}${m![2] && m![2] !== "/" ? m![2] : ""}` : url;
}

/** What a webview's events carry that a plain Event doesn't declare. */
type ViewEvent = Event & { url?: string; isMainFrame?: boolean; errorCode?: number; validatedURL?: string; title?: string };

/** What Electron's <webview> offers that an iframe cannot: real history. */
interface WebviewEl extends HTMLElement {
  capturePage?: () => Promise<{ toDataURL: () => string }>;
  reload?: () => void;
  goBack?: () => void;
  goForward?: () => void;
  executeJavaScript?: (code: string) => Promise<unknown>;
}

/** "localhost:3000" from an address, or the address as it is. */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/**
 * Friday's own address, which this panel never opens (the desktop app refuses it: a page there would be Friday's own origin,
 * trusted with its whole API). Typed in the bar it is said so, where it used to be dropped without a word.
 */
export function ownAddress(url: string, here: string): boolean {
  try {
    const u = new URL(url);
    const h = new URL(here);
    const port = (x: URL) => x.port || (x.protocol === "https:" ? "443" : "80");
    return isLocalUrl(u.href) && isLocalUrl(h.href) && port(u) === port(h);
  } catch {
    return false;
  }
}

let seq = 0;
const nextId = () => `p${(seq += 1)}`;

/**
 * A session's Preview tabs, which one was showing, and the last address asked for from the conversation that it took: per
 * session and in this browser only, as the Terminal keeps its tabs. Coming back to the session (or reloading) opens the same
 * pages again; a tab still following the project is kept as "" and goes on following it.
 */
const PREVIEW = (sid: string) => `friday.preview.${sid}`;
export function savedPreview(sid: string): { tabs: string[]; at: number; took: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(PREVIEW(sid)) ?? "null") as { tabs?: unknown; at?: unknown; took?: unknown } | null;
    const tabs = Array.isArray(v?.tabs) ? v.tabs.filter((u): u is string => typeof u === "string" && (u === "" || /^https?:\/\//i.test(u) || u.startsWith("/api/preview/"))).slice(0, 12) : [];
    return tabs.length ? { tabs, at: Math.min(Math.max(0, Number(v?.at) || 0), tabs.length - 1), took: Number(v?.took) || 0 } : null;
  } catch {
    return null;
  }
}

/** A tab is named by its host, or its last path segment — never the whole URL. */
function label(url: string): string {
  if (!url) return "New tab";
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop();
    return u.port ? `${u.hostname}:${u.port}` : (last ?? u.hostname);
  } catch {
    return url.slice(0, 24);
  }
}

/** A Work tab by its site, the way a browser names a tab before its title is known: news.ycombinator.com, never "item" (w2 #18). */
function siteLabel(url: string): string {
  if (!url) return "New tab";
  try {
    const u = new URL(url);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname.replace(/^www\./, "");
  } catch {
    return url.slice(0, 24);
  }
}

/**
 * Whether the preview can open the dev server itself rather than through Friday.
 *
 * A browser on the same machine as the server can, over plain http. The desktop
 * app can whenever the machine it linked is the one it runs on — its window is
 * not a page on Friday's origin, so there is nothing to block and nothing to
 * proxy. Anything else has to go through Friday.
 */
export function loadsDirectly(o: { mode: string; protocol: string; desktop: boolean; ownMachine: boolean; /** A host, looked at from another computer (local/hosts.ts): its localhost isn't the viewer's, so always through Friday. */ remote?: boolean }): boolean {
  if (o.remote) return false;
  if (o.mode === "local" && o.protocol === "http:") return true;
  return o.mode === "linked" && o.desktop && o.ownMachine;
}

const NO_VERSIONS: readonly PageVersion[] = [];

/** A picture of a page where the desktop app's capture isn't there: a test's stand-in (`fridayPreviewCapture`), as fridayPointCapture is. */
const standInCapture = (): ((id: string) => Promise<string | null>) | undefined => (window as { fridayPreviewCapture?: (id: string) => Promise<string | null> }).fridayPreviewCapture;

/** A version's picture, kept small: at most SHOT_MAX_W wide, as a JPEG. */
async function shrink(png: string): Promise<{ url: string; w: number; h: number }> {
  const img = new Image();
  img.src = png;
  await img.decode();
  const k = Math.min(1, SHOT_MAX_W / Math.max(1, img.naturalWidth));
  const w = Math.max(1, Math.round(img.naturalWidth * k));
  const h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")?.drawImage(img, 0, 0, w, h);
  return { url: c.toDataURL("image/jpeg", 0.72), w, h };
}

/** A question for the preview bridge in a page on a site of its own (point.ts pointBridge), answered by message or not at all. */
function askBridge<T>(fr: HTMLIFrameElement, msg: Record<string, unknown>, pick: (d: Record<string, unknown>) => T, ms: number): Promise<T | null> {
  const win = fr.contentWindow;
  const to = previewOriginOf(fr.src, location.href);
  if (!win || !to) return Promise.resolve(null);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const done = (v: T | null) => {
      removeEventListener("message", heard);
      clearTimeout(t);
      resolve(v);
    };
    const heard = (e: MessageEvent) => {
      const d = fromPreview(e, win, fr.src, location.href);
      if (d && d.type === msg.type && d.id === id) done(pick(d));
    };
    const t = setTimeout(() => done(null), ms);
    addEventListener("message", heard);
    win.postMessage({ ...msg, id }, to);
  });
}

function PreviewPanelDrawn({
  identity,
  cwd,
  sid,
  invite,
  send,
  onClose,
  bare = false,
  onOutput,
  asNote = false,
  shown: onScreen = true,
  headSlot,
  iosElsewhere,
  work = false,
  suggest = [],
  onPage,
  page,
  agents = [],
  proof,
}: {
  /**
   * The session's agents, for who a Point at it note, a screenshot or an Ask to fix goes to (the browser panel rework, 2026-12-06):
   * the one driving by default, a small "To ▾" when there are several.
   */
  agents?: AgentRef[];
  /** The latest check of the driving agent's change (proof.verdict's run), and how many clips came, for Record a test. */
  proof?: { lane: string; run?: number; clips: number };
  /**
   * One page, the browser tab's own (TabGroups.tsx; Arun, 2026-12-05: each page its own tab in the main tab bar): no row of pages
   * here, no pages kept here (the tab keeps its address), and no address taken from the conversation (the groups pick the tab for
   * it). `id`: the tab's page, for the agents' browser; `url`: where it opens; `ask`: changed, the page goes to `url`.
   */
  page?: { id: string; url?: string; ask?: number };
  /**
   * The page in front, its address and title, as they change: a Browser tab in a tab group is named by it (TabGroups.tsx, 2026-12-05).
   * Given, the browser is that tab: Web and iOS sit in its address bar (no row of page tabs for one page), and in a narrow group the
   * bar's less used buttons fold into its ···, so the address keeps its room.
   */
  onPage?: (page: { url: string; title: string; raw?: string }) => void;
  /** A Work session's: a browser for the web, not a preview of a project (WorkRail BrowserStart). */
  work?: boolean;
  /** The pages the agents read, for an empty tab's start page. */
  suggest?: { url: string; title: string }[];
  /** Other folders the agents are working in, where the iOS side looks when `cwd` has no Xcode project (ios-folders.ts). */
  iosElsewhere?: string[];
  /** A place in the workbench's header beside the panel's name: the Web / iOS switch goes there rather than above the page. */
  headSlot?: HTMLElement | null;
  /** Showing. Put away in the workbench it is kept, page and all, but asks nothing of the machine until it is shown again. */
  shown?: boolean;
  /** Somebody who isn't telling the agent what to do: pointing at the page leaves a note for the driver instead. */
  asNote?: boolean;
  /** Where the dev server's output is read: the Tasks list, not here. */
  onOutput?: () => void;
  identity: Identity;
  cwd: string | null;
  /**
   * The session, when its code is a folder somebody uploaded.
   *
   * Then the dev server runs on Friday rather than on anybody's machine —
   * which is the only way a session with nothing linked gets a preview at
   * all, and that is exactly the session where a folder was uploaded.
   */
  sid?: string | null;
  /** With these, a screenshot of the page can be handed to the agent. */
  invite?: string;
  send?: Send;
  onClose: () => void;
  bare?: boolean;
}) {
  const { state: machine } = useMachine(identity);
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  /** The project's dev server that stopped by itself (runner previewEnded): its exit and log, for the crash card. */
  const [ended, setEnded] = useState<PreviewInfo | null>(null);
  // The end of the browser's row of pages, where Web / iOS sits (Arun, 2026-10-24: "move the web and iOS buttons to the right
  // side ... in line with the new tab / tabs section row"). The iOS side has no such row: there it has a line of its own.
  const [kindSlot, setKindSlot] = useState<HTMLElement | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [src, setSrc] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  /** Friday's own address, typed in the bar and not opened (ownAddress): said under the bar until the next address. */
  const [refused, setRefused] = useState("");
  const frame = useRef<HTMLIFrameElement | null>(null);
  /** Every tab's iframe, so a page saying nothing answered is matched to its own tab. */
  const frames = useRef(new Map<string, HTMLIFrameElement>());

  // On this machine the browser can reach the dev server itself, which is the
  // honest version: modules, websockets, hot reload, everything.
  //
  // The desktop app is that case too, even when it is showing Friday on the web:
  // the machine it linked is the one it is running on, so its window can open
  // the dev server itself. Going through Friday instead breaks a site that asks
  // for "/src/main.jsx" from the root of its own address — it arrives as a blank
  // page, which is exactly what a Vite project did.
  const [ownMachine, setOwnMachine] = useState(false);
  useEffect(() => {
    const ask = window.fridayDesktop?.linkedToken;
    if (!ask) return;
    let live = true;
    // The app links its own runner with this page's token, so a link is this computer's unless the app names a different
    // one. Asking for an exact match made a wiped link file read as somebody else's machine, and every localhost page then
    // went through Friday, where a Next or Vite site breaks.
    void ask(location.origin).then(
      (t) => live && setOwnMachine(!t || t === linkToken()),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [machine.mode]);
  const direct =
    loadsDirectly({ mode: machine.mode, protocol: location.protocol, desktop: !!window.fridayDesktop, ownMachine, remote: !!machine.remote || !!(window.fridayDesktop as { remoteHost?: boolean } | undefined)?.remoteHost }) &&
    // A test's way to see the page as a hosted Friday or a linked machine does, through Friday with its bridge (e2e local-browser-panel).
    !(window as { fridayPreviewThrough?: boolean }).fridayPreviewThrough;
  // An iOS app too, on a Mac in the desktop app whose own machine has this folder: built with Xcode and run in a simulator
  // (IosPreview). Which side was showing is kept per session.
  const mac = (window.fridayDesktop?.platform ?? "") === "darwin" || (!!window.fridayDesktop && /mac/i.test(navigator.userAgent));
  const iosHere = mac && !!cwd && (machine.mode === "local" || (machine.mode === "linked" && ownMachine));
  const kindKey = `friday.preview.kind.${sid ?? cwd ?? ""}`;
  const [kind, setKind] = useState<"web" | "ios">(() => {
    try {
      return localStorage.getItem(kindKey) === "ios" ? "ios" : "web";
    } catch {
      return "web";
    }
  });
  const showKind = (k: "web" | "ios") => {
    setKind(k);
    try {
      localStorage.setItem(kindKey, k);
    } catch {
      /* kept for this visit only */
    }
  };
  // An agent said "Preview: ios" (or Friday Code asked for it): the iOS side, built and run now.
  const [iosAsk, setIosAsk] = useState(0);
  useEffect(() => {
    const take = () => {
      const a = sid ? takeIosAsk(sid) : null;
      if (!a) return;
      showKind("ios");
      // Friday Code builds through its own tool (the runner already has it going); a coding tool's line asks the panel to.
      if (a.run) setIosAsk(a.at);
    };
    // Asked before this panel was there (it opened for the ask), then as it is asked.
    take();
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ sid?: string }>).detail ?? {};
      if (d.sid && d.sid !== sid) return;
      take();
    };
    addEventListener("friday:preview-ios", h);
    return () => removeEventListener("friday:preview-ios", h);
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // Here, not on a machine: no cwd to name, because the server knows which
  // folder this session's is.
  const here = !cwd && !!sid;
  const ask = <T,>(what: string, init?: RequestInit) =>
    here ? api<T>(identity, `/api/sessions/${sid}/preview.${what}`, init) : hostApi<T>(identity, `/api/runner/preview.${what}${init ? "" : `?cwd=${encodeURIComponent(cwd ?? "")}`}`, init);

  const look = useCallback(async () => {
    if (!cwd && !here) return;
    // A Work session's is a browser for the web, with no project to run: nothing to ask about, and each open asked twice and was
    // refused twice (Arun, 2026-10-28: "iron everything and ensure we are good").
    if (work) return;
    try {
      const [s, o] = await Promise.all([ask<{ preview: PreviewInfo | null; ended?: PreviewInfo | null }>("status"), ask<Options>("options")]);
      setInfo(same(s.preview));
      setEnded(same(s.ended ?? null));
      setOptions(same<Options | null>(o));
      // Read: whatever stood in the browser's place is gone, so Try again brings the browser back (it stayed on the error before).
      setErr("");
    } catch (e) {
      // A session with no folder at all (nothing uploaded, no agent's folder yet) has no project to run, which isn't a fault:
      // the browser stays, for any other page (Arun, 2026-10-26: such a session showed this error in place of its browser).
      if (here && /no uploaded folder/i.test((e as Error).message)) return void setInfo(null);
      setErr((e as Error).message);
    }
  }, [identity, cwd, here, sid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void look();
  }, [look]);

  // The agent started it: look now, not at the next poll.
  useEffect(() => {
    const again = () => void look();
    addEventListener("friday:preview-started", again);
    return () => removeEventListener("friday:preview-started", again);
  }, [look]);

  // While it's coming up, keep asking: dev servers take a few seconds.
  useEffect(() => {
    if (!onScreen || !info || info.ready) return;
    // Not while the window is hidden: nobody is watching it come up, and the next look once it is shown catches up.
    const t = setInterval(() => !document.hidden && void look(), 1500);
    return () => clearInterval(t);
  }, [onScreen, info, look]);

  /**
   * A ticket for a port on the machine doing the work, so its pages come back through Friday (see /api/preview in app.ts).
   * Each ticket's prefix is remembered with the address it stands for, so the bar says "localhost:3000", not the ticket.
   */
  const through = useRef(new Map<string, string>());
  const ticketFor = async (port: number) => {
    const r = await (here
      ? api<{ url: string }>(identity, "/api/preview/ticket", { method: "POST", headers: { "x-friday-here": "1" }, body: JSON.stringify({ port, sid }) })
      : hostApi<{ url: string }>(identity, "/api/preview/ticket", { method: "POST", body: JSON.stringify({ port }) }));
    through.current.set(ticketPath(r.url, location.href), `http://localhost:${port}`);
    return r;
  };
  const addressOf = (url: string): string => addressThrough(url, through.current);
  // Point the frame at it: straight there, or through Friday for a linked machine.
  useEffect(() => {
    let live = true;
    void (async () => {
      if (!info?.ready) return setSrc("");
      if (direct) return setSrc(info.url);
      try {
        const r = await ticketFor(info.port);
        if (live) setSrc(r.url);
      } catch (e) {
        if (live) setErr((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [info?.ready, info?.port, direct, identity, here, sid]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (script?: string): Promise<boolean> => {
    setBusy(script ?? "start");
    setErr("");
    try {
      const r = await ask<{ preview: PreviewInfo }>("start", { method: "POST", body: JSON.stringify({ cwd, script }) });
      setInfo(r.preview);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };

  const stop = async () => {
    setBusy("stop");
    try {
      await ask("stop", { method: "POST", body: JSON.stringify({ cwd }) });
      setInfo(null);
      setSrc("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  /**
   * Tabs, because one page is not how anybody looks at a running app: the
   * thing you are building in one, the docs for the thing it is failing on in
   * another. Each keeps its own address; the project's own is where the first
   * one starts, and follows the dev server when that comes up.
   */
  const [saved] = useState(() => (sid && !page ? savedPreview(sid) : null));
  // A tab sent somewhere starts empty and goes there (below), through Friday where it has to.
  const [tabs, setTabs] = useState<Tab[]>(() => (page ? [{ id: page.id, url: page.ask ? "" : (page.url ?? "") }] : saved ? saved.tabs.map((url) => ({ id: nextId(), url })) : [{ id: nextId(), url: "" }]));
  const [at, setAt] = useState(saved?.at ?? 0);
  // The `at` of the last address from the conversation this panel opened (previewBus), kept with the tabs.
  const took = useRef(saved?.took ?? 0);
  const [typed, setTyped] = useState("");
  const views = useRef(new Map<string, WebviewEl>());
  const active = tabs[Math.min(at, tabs.length - 1)];
  // The tab showing, which an agent's browser works in when it hasn't one of its own yet; and none once the panel goes.
  // A browser tab of its own says so while it is in sight: there are several, and the one in front is the one the agent sees.
  useEffect(() => void (sid && active && (!page || onScreen) && window.fridayDesktop?.browser?.active(sid, active.id)), [sid, active?.id, onScreen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closed, a browser tab takes its own page out, never the other tabs' (gone is every page of the session).
  useEffect(() => () => void (sid && (page ? window.fridayDesktop?.browser?.tab(sid, page.id, 0) : window.fridayDesktop?.browser?.gone(sid))), [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  const desktopView = typeof window !== "undefined" && !!window.fridayDesktop;

  // The first tab follows the project until somebody sends it somewhere else.
  useEffect(() => {
    if (!src) return;
    setTabs((t) => (t[0] && !t[0].url ? [{ ...t[0], url: src }, ...t.slice(1)] : t));
  }, [src]);

  useEffect(() => setTyped(""), [at, active?.url]);
  useEffect(() => setRefused(""), [at]);

  useEffect(() => {
    if (!sid || page) return;
    try {
      // Where each page has got to, so a route survives; "" for a tab following the project.
      localStorage.setItem(PREVIEW(sid), JSON.stringify({ tabs: tabs.map((t) => (t.url ? (t.seen ?? t.url) : "")), at, took: took.current }));
    } catch {
      // Private mode: the tabs are still here until the session is left.
    }
  }, [sid, tabs, at]);

  const shown = active?.url ?? "";
  const view = () => (active ? views.current.get(active.id) : undefined);
  // Said to a tab group's tab, as it changes.
  const pageUrl = addressOf(active?.seen ?? (active?.url || src));
  const pageTitle = active?.down ? "" : (active?.title ?? "");
  // And where it is as kept: none while it follows the project.
  const pageRaw = active?.url ? (active.seen ?? active.url) : "";
  useEffect(() => void onPage?.({ url: pageUrl, title: pageTitle, ...(pageRaw ? { raw: pageRaw } : {}) }), [pageUrl, pageTitle, pageRaw]); // eslint-disable-line react-hooks/exhaustive-deps

  const setUrl = (url: string) =>
    setTabs((t) => t.map((tab, i) => (i === Math.min(at, t.length - 1) ? moved(tab, url, src) : tab)));
  const patch = (id: string, p: Partial<Tab>) => setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t)));

  /**
   * Following a page in the desktop's webview: where it navigated to, for the bar, and whether it came at all. A refused
   * connection fails the load; a server that didn't answer through Friday comes back as Friday's "Nothing answered" page.
   */
  const wired = useRef(new WeakSet<Element>());
  const wire = (id: string, el: WebviewEl) => {
    if (wired.current.has(el)) return;
    wired.current.add(el);
    el.addEventListener("did-navigate", (e: ViewEvent) => patch(id, { seen: e.url, down: false }));
    el.addEventListener("did-navigate-in-page", (e: ViewEvent) => e.isMainFrame && patch(id, { seen: e.url }));
    el.addEventListener("page-title-updated", (e: ViewEvent) => (e.title === NOTHING_ANSWERED ? patch(id, { down: true }) : patch(id, { title: e.title ?? "" })));
    // -3 is a load given up for another one, which is not the page failing.
    el.addEventListener("did-fail-load", (e: ViewEvent) => e.isMainFrame && e.errorCode !== -3 && patch(id, { seen: e.validatedURL, down: true }));
    el.addEventListener("dom-ready", () => sid && window.fridayDesktop?.browser?.tab(sid, id, (el as WebviewEl & { getWebContentsId(): number }).getWebContentsId())); // which webview is this session's tab, for the agents' browser tool (local/desktop-browser.ts)
    // The page's console, for the Console drawer and its count (the rework, 2026-12-06); started again with each new document.
    el.addEventListener("console-message", (e: ViewEvent & { level?: number; message?: string; line?: number; sourceId?: string }) =>
      hooks.current.consoleIn(id, { level: levelOf(e.level), text: e.message ?? "", ...(e.sourceId ? { source: e.sourceId } : {}), ...(e.line ? { line: e.line } : {}) }),
    );
    el.addEventListener("did-navigate", () => hooks.current.consoleReset(id));
    el.addEventListener("did-finish-load", () => hooks.current.loaded(id));
  };
  /** What a page's events call, current each render: the listeners above are added once per webview. */
  const hooks = useRef({ consoleIn: (_id: string, _e: Omit<ConsoleEntry, "id" | "at" | "count">) => {}, consoleReset: (_id: string) => {}, loaded: (_id: string) => {} });

  // A preview on its own site can't be read from here, so its "Nothing answered" page says so (nothingAnswered above).
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      for (const [id, el] of frames.current) {
        if (nothingAnswered(e, el.contentWindow, el.src, location.href)) patch(id, { down: true });
        // The preview bridge telling its page's console (point.ts consoleShim): only from this tab's own frame and address.
        const d = fromPreview(e, el.contentWindow, el.src, location.href);
        if (d?.type !== "friday-console") continue;
        if (d.reset) hooks.current.consoleReset(id);
        else hooks.current.consoleIn(id, { level: levelOf(String(d.level)), text: String(d.text ?? ""), ...(typeof d.stack === "string" ? { stack: d.stack } : {}), ...(typeof d.source === "string" && d.source ? { source: d.source } : {}), ...(Number(d.line) ? { line: Number(d.line) } : {}), ...(Number(d.col) ? { col: Number(d.col) } : {}) });
      }
    };
    addEventListener("message", heard);
    return () => removeEventListener("message", heard);
  }, []);

  /**
   * Where an address lands among the tabs. Typed in the bar: this tab. Sent by an agent ("auto"): the tab already on that server
   * (its own port), else an empty tab, else a new one, so an agent opening its page never replaces the one somebody is
   * reading (Arun, 2026-10-19: "coding tools can use the other tabs on the preview panel too"). "new": a tab of its own.
   */
  const place = (url: string, target: PreviewTarget) => {
    if (target === "here") return setUrl(url);
    if (target === "new") return openTab(url);
    const port = (u: string) => {
      try {
        const x = new URL(u);
        return `${x.hostname}:${x.port}`;
      } catch {
        return "";
      }
    };
    const want = port(url);
    const same = tabs.findIndex((t) => !!t.url && (port(t.seen ?? t.url) === want || port(t.url) === want));
    if (same >= 0) {
      setAt(same);
      return setTabs((ts) => ts.map((t, i) => (i === same ? moved(t, url, src) : t)));
    }
    if (!active?.url) return setUrl(url);
    openTab(url);
  };

  const go = (raw: string, target: PreviewTarget = "here") => {
    const t = raw.trim();
    if (!t) return;
    // A bare host, a path on the project, or a whole address: all three are
    // things people type into a bar like this.
    // In Work, words that aren't an address are a search (Arun, 2026-10-27: "redesign the browser page").
    if (work && !/^[a-z][\w+.-]*:\/\//i.test(t) && (/\s/.test(t) || !/\.[a-z]{2,}|^localhost|:\d/i.test(t))) return go(`https://duckduckgo.com/?q=${encodeURIComponent(t)}`, target);
    // In Work, a site is https unless it is this computer, an address or a port (w2 #5: example.com loaded as http).
    if (work && !/^[a-z][\w+.-]*:\/\//i.test(t) && !t.startsWith("/") && !/^(localhost|127\.|\d{1,3}(\.\d{1,3}){3}|\[)|:\d+(\/|$)|\.(local|localhost|test)(\/|:|$)/i.test(t)) return go(`https://${t}`, target);
    const guess = /^[a-z][\w+.-]*:\/\//i.test(t) ? t : t.startsWith("/") && src ? new URL(t, src).toString() : `http://${t}`;
    try {
      const url = new URL(guess).toString();
      setTyped("");
      // Friday's own address is never opened here: said so, rather than the bar showing it over the page it stayed on (2026-10-28
      // QA in the desktop app; Arun: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
      if (ownAddress(url, location.href)) return setRefused(hostOf(url));
      setRefused("");
      // An address on the machine doing the work that this page can't reach itself (a hosted Friday showing a linked machine, a
      // folder running here) goes through Friday: a coding tool's "it's up at localhost:3000" has to open all the same.
      if (isLocalUrl(url) && !direct) {
        const port = Number(new URL(url).port) || 80;
        void ticketFor(port).then(
          (r) => place(throughFriday(url, r.url), target),
          (e) => setErr((e as Error).message),
        );
        return;
      }
      place(url, target);
    } catch {
      // Not an address: leave the view where it is rather than blanking it.
    }
  };

  const reload = () => {
    if (active?.down) patch(active.id, { down: false });
    const v = view();
    if (v?.reload) return v.reload();
    if (frame.current) frame.current.src = frame.current.src;
  };
  // An address somebody pressed in the conversation opens here, in this
  // browser. It may have been pressed before this panel existed, so it waits
  // in previewBus; and again for a panel that was already open.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    // A browser tab of its own is sent its address by its tab (below).
    if (page) return;
    const show = () => {
      const p = sid ? takePendingPreview(sid, took.current) : null;
      if (!p) return;
      took.current = p.at;
      goRef.current(p.url, p.tab ?? "auto");
    };
    show();
    addEventListener("friday:preview-open", show);
    return () => removeEventListener("friday:preview-open", show);
  }, []);

  // A browser tab sent to an address (tab-layout.ts openPage): there, as an address typed in its bar is. Before it is drawn, so a tab
  // made for a page never shows its start page first.
  const tookAsk = useRef(0);
  useLayoutEffect(() => {
    if (!page?.ask || page.ask === tookAsk.current) return;
    tookAsk.current = page.ask;
    if (page.url) goRef.current(page.url, "here");
  }, [page?.ask]); // eslint-disable-line react-hooks/exhaustive-deps

  // Point at something in the page and it lands in the message box, described.
  const [pointing, setPointing] = useState(false);
  const [pointNote, setPointNote] = useState("");
  /** A stop or a screenshot that went wrong: said under the page for a while, the browser left as it was. */
  const [flash, setFlash] = useState("");
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(""), 8_000);
    return () => clearTimeout(t);
  }, [flash]);
  // A note being written on something picked in the page (asNote), and its draft.
  const [picked, setPicked] = useState<Pick | null>(null);
  const [note, setNote] = useState("");
  const [noting, setNoting] = useState(false);
  const sendNote = async () => {
    if (!picked || !note.trim() || !send) return;
    setNoting(true);
    const r = await send({ type: "suggest", text: `${note.trim()}\n\n${describePick(picked)}` });
    setNoting(false);
    if (!r.ok) return setPointNote(/can't make suggestions/.test(r.error ?? "") ? "This session's owner hasn't let viewers leave notes. Ask them to turn on suggestions for viewers." : (r.error ?? "That note didn't send. Try again."));
    setPicked(null);
    setNote("");
    setPointNote("Sent to whoever is driving. They can turn it into a task for the agent.");
  };
  const run = (code: string): Promise<unknown> => {
    const v = view();
    if (v?.executeJavaScript) return v.executeJavaScript(code);
    // An iframe can be reached into only when the page is on this origin.
    const el = frame.current;
    const win = el?.contentWindow as (Window & { eval?: (c: string) => unknown }) | null | undefined;
    try {
      if (!win?.eval) throw new Error("no frame");
      return Promise.resolve(win.eval(code));
    } catch {
      // A preview on a site of its own carries Friday's point bridge (pointBridge in point.ts): ask it by message instead.
      const to = el ? previewOriginOf(el.src, location.href) : "";
      if (!win || !to || (code !== POINT_SCRIPT && code !== POINT_CANCEL)) return Promise.reject(new Error("cross-origin"));
      const cancel = code === POINT_CANCEL;
      const id = Math.random().toString(36).slice(2);
      win.postMessage({ type: "friday-point", id, cancel }, to);
      if (cancel) return Promise.resolve(null);
      return new Promise((resolve, reject) => {
        let ready = false;
        const heard = (e: MessageEvent) => {
          const d = fromPreview(e, win, el!.src, location.href);
          if (d?.type !== "friday-point" || d.id !== id) return;
          if (d.ready) return void (ready = true);
          removeEventListener("message", heard);
          resolve(d.pick ?? null);
        };
        addEventListener("message", heard);
        // No bridge answering (a page that isn't HTML, still loading): say so rather than wait for a click that does nothing.
        setTimeout(() => !ready && (removeEventListener("message", heard), reject(new Error("cross-origin"))), 2000);
      });
    }
  };
  const point = async () => {
    if (pointing) {
      setPointing(false);
      void run(POINT_CANCEL).catch(() => {});
      return;
    }
    setPointNote("");
    setPointing(true);
    try {
      const got = (await run(POINT_SCRIPT)) as Pick | null;
      // Somebody who isn't the one telling the agent what to do (a designer, a PM, a teammate watching) leaves a note on it
      // instead, which goes to whoever is driving as a suggestion pinned to that element.
      if (got && asNote && send) setPicked(got);
      // The rework's note, on the part itself (frame 2): its picture, where it lives, the words, who gets it.
      else if (got && !work && send && sid && invite) await pinNote(got as Pick & { x?: number; y?: number });
      else if (got && isLocal()) {
        // Point at it's card (point-it.tsx; Arun, 2026-12-02): a picture of it from the tab's own page, a note, and who gets it.
        const v = view() as { getWebContentsId?: () => number } | undefined;
        const cap = (window as { fridayDesktop?: { pointCapture?: (r: { x: number; y: number; width: number; height: number }, wc?: number) => Promise<string | null> } }).fridayDesktop?.pointCapture;
        const pad = 8;
        const shot = cap && v?.getWebContentsId && got.x !== undefined && got.y !== undefined ? await cap({ x: Math.max(0, got.x - pad), y: Math.max(0, got.y - pad), width: got.width + pad * 2, height: got.height + pad * 2 }, v.getWebContentsId()).catch(() => null) : null;
        (await import("./point-it.js")).showPointCard(got, shot);
      } else if (got) {
        addToComposer(describePick(got));
        setPointNote("Added to your message.");
      }
    } catch {
      setPointNote("Friday couldn't reach into this page to point at it. Wait for it to finish loading and try again, or use the desktop app.");
    } finally {
      setPointing(false);
    }
  };
  // The desktop's webview has the page's own history; an iframe's can't be read, so the tab's own list of addresses stands in.
  const step = (dir: "past" | "ahead") => {
    if (!active) return;
    const list = active[dir] ?? [];
    const to = list.at(-1);
    if (to === undefined) return;
    const other = dir === "past" ? "ahead" : "past";
    const here = active.url || src;
    const back = list.slice(0, -1);
    const fore = here ? [...(active[other] ?? []), here] : (active[other] ?? []);
    setTabs((ts) => ts.map((t) => (t.id === active.id ? { id: t.id, url: to, [dir]: back, [other]: fore } : t)));
  };
  const back = () => (desktopView ? view()?.goBack?.() : step("past"));
  const forward = () => (desktopView ? view()?.goForward?.() : step("ahead"));

  const openTab = (url = "") => {
    setTabs((t) => [...t, { id: nextId(), url }]);
    setAt(tabs.length);
    // A new empty tab in Work puts the keyboard in its address bar, as a browser's does (w2 #18).
    if (work && !url) requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".bench-panel .browser-url")?.focus());
  };
  const closeTab = (id: string) => {
    // The last tab closes the browser, as a browser window does (Arun, 2026-11-22: "be able to close this browser without having to
    // open another tab").
    if (tabs.length === 1 && tabs[0]?.id === id) return onClose();
    views.current.delete(id);
    setTabs((t) => {
      const left = t.filter((x) => x.id !== id);
      const next = left.length ? left : [{ id: nextId(), url: src }];
      setAt((i) => Math.min(i, next.length - 1));
      return next;
    });
  };

  // The actions belong to the preview, not to the panel: in the tabbed shell
  // the header is the tab strip, so they move into a bar above the frame.
  /**
   * What the page looks like, to the agent. Only the desktop's webview can be captured: an iframe of somebody else's
   * origin is a black box to the page around it, so the button is there only where it works.
   */
  const [shooting, setShooting] = useState(false);
  const shoot = async () => {
    const id = tabs[at]?.id ?? "";
    if (!sid || !invite || !send) return;
    setShooting(true);
    setFlash("");
    try {
      const png = await capturePng(id);
      if (!png) throw new Error("This page couldn't be pictured here: the desktop app can.");
      const att = await uploadFile(sid, invite, identity.id, { url: png, mediaType: "image/png", filename: "preview.png" });
      const r = await send({ type: "instruct", text: "Here is what the preview shows right now.", attachments: [att], ...laneArg(to) });
      if (!r.ok) setFlash(r.error ?? "Couldn't send the screenshot. Try again.");
    } catch (e) {
      setFlash((e as Error).message);
    } finally {
      setShooting(false);
    }
  };
  const canShoot = (desktopView || !!standInCapture()) && !!sid && !!invite && !!send;

  // What runs on this machine, for the Local servers menu: the preview's server and what the agent left running.
  const { tasks, stop: stopTask } = useBackgroundTasks(identity, here || !onScreen ? null : cwd, 5000);
  const found = useLocalServers(identity, here || !onScreen ? null : cwd, 5000);
  const servers = localServers(info, tasks, found);
  const ours = servers.filter((x) => !x.elsewhere);
  const others = servers.filter((x) => x.elsewhere);
  // Stopping one from its row: the preview's own stop, Friday's background task, or (runner/ports.ts) what listens on the port. What
  // went wrong is a note under the page, not the browser's whole place: a stop that failed left only red words and a Try again
  // that couldn't bring the browser back (Arun, 2026-11-24: "fix this bug", "Nothing Friday knows of is serving localhost:5173 any
  // more."). A server gone before Stop reached it is stopped, which is what Stop was for: nothing to say.
  const stopServer = async (s: LocalServer) => {
    setFlash("");
    try {
      if (s.preview) return void (await stop());
      if (s.stop && "task" in s.stop) return void (await stopTask(s.stop.task));
      if (s.stop && "port" in s.stop && cwd) {
        const r = await hostApi<{ stopped: boolean; error?: string }>(identity, "/api/runner/servers.stop", { method: "POST", body: JSON.stringify({ cwd, port: s.stop.port }) });
        if (!r.stopped && !/any more\.?$/.test(r.error ?? "")) setFlash(r.error ?? `Couldn't stop ${s.url.replace(/^https?:\/\//, "")}.`);
      }
    } catch (e) {
      // A runner from before the stop button: it can list servers but not stop them.
      setFlash(/not found|unknown|404/i.test((e as Error).message) ? "Update Friday to stop servers from here." : (e as Error).message);
    }
  };
  const serverItem = (s: LocalServer): MenuItem => {
    const label = s.url.replace(/^https?:\/\//, "");
    return {
      label,
      title: s.command,
      icon: "server",
      ...(s.ready ? { live: true } : { hint: "Starting" }),
      checked: !!shown && (s.preview && !!src ? shown === src : shown.replace(/\/$/, "") === s.url),
      onSelect: () => (s.preview && src ? setUrl(src) : go(s.url)),
      ...(s.preview || s.stop ? { action: { icon: "stop" as const, label: `Stop ${label}`, disabled: s.preview && busy === "stop", onSelect: () => void stopServer(s) } } : {}),
    };
  };
  const serverItems = (): MenuItem[] =>
    servers.length
      ? [
          ...(ours.length ? [{ heading: "Running here" } as MenuItem, ...ours.map(serverItem)] : [{ node: <p className="bw-servers-none">Nothing is running in this project yet.</p>, height: 40 } as MenuItem]),
          ...(others.length ? [{ heading: "Elsewhere on this computer" } as MenuItem, ...others.map(serverItem)] : []),
        ]
      : [{ node: <p className="bw-servers-none">Nothing is running yet.</p>, height: 40 }];
  // Starting and stopping the project's own server, from the same menu that lists what runs.
  const serverMenu = (): MenuItem[] => [
    ...serverItems(),
    ...(info
      ? []
      : options && (options.scripts.length || options.static)
        ? [
            { heading: "Start" } as MenuItem,
            ...options.scripts.map((sc): MenuItem => ({ label: `npm run ${sc}`, icon: "play", disabled: !!busy, onSelect: () => void start(sc) })),
            ...(options.static ? [{ label: "Serve the folder", icon: "file" as const, disabled: !!busy, onSelect: () => void start() }] : []),
          ]
        : []),
  ];
  // The page in the person's own browser: the address on the machine when the page can reach it, else the one through Friday.
  // On this computer the machine's own address ("localhost:5173") is one the person's browser reaches too; through Friday the
  // page is a ticket's path, which only means something whole, with this page's origin in front of it.
  // Where the page is now, not where the tab started: a link followed inside the preview is the page that opens.
  const openShown = () => {
    const page = active?.seen || shown || info?.url || "";
    if (!page) return;
    const own = addressOf(page);
    void openOutside(direct || (/^https?:\/\/localhost[:/]/i.test(own) && (machine.mode === "local" || ownMachine)) ? own : new URL(page, location.href).href).then(
      (ok) => !ok && setPointNote("Couldn't open it in your browser. Copy the address from the bar instead."),
    );
  };

  // ── The browser side panel, reworked (Arun, 2026-12-06: "rework the browser side panel too to be more useful with simplistic
  // controls and features too"; designs/browser-panel frames 1–11). A Work session's browser keeps its own bar. ──
  const rework = !work;
  const root = useRef<HTMLDivElement | null>(null);
  const vp = useRef<HTMLDivElement | null>(null);
  const [room, setRoom] = useState({ w: 680, h: 700 });
  const [panelW, setPanelW] = useState(680);
  useEffect(() => {
    if (!rework) return;
    const ro = new ResizeObserver(() => {
      const r = vp.current?.getBoundingClientRect();
      if (r && r.width) setRoom((o) => (Math.abs(o.w - r.width) < 1 && Math.abs(o.h - r.height) < 1 ? o : { w: r.width, h: r.height }));
      const w = root.current?.getBoundingClientRect().width;
      if (w) setPanelW(w);
    });
    if (vp.current) ro.observe(vp.current);
    if (root.current) ro.observe(root.current);
    return () => ro.disconnect();
  }, [rework, err, kind, !!page]); // eslint-disable-line react-hooks/exhaustive-deps
  const narrow = panelW < 520;

  // Who gets a note, a screenshot or an Ask to fix: the agent driving, unless somebody picks another (frame 2's "To ▾").
  const [toPicked, setTo] = useState<string | null>(null);
  const to = toPicked && agents.some((a) => a.lane === toPicked) ? toPicked : defaultRecipient(agents, MAIN_LANE);
  const toName = agents.find((a) => a.lane === to)?.name ?? "the agent";
  const laneArg = (lane: string) => (lane !== MAIN_LANE ? { lane } : {});
  const tell = async (text: string, attachments?: Awaited<ReturnType<typeof uploadFile>>[]) => {
    if (!send) return false;
    const r = await send({ type: "instruct", text, ...laneArg(to), ...(attachments?.length ? { attachments } : {}) });
    if (!r.ok) setFlash(r.error ?? "That didn't send. Try again.");
    else setPointNote(`Sent to ${toName}.`);
    return r.ok;
  };

  // Devices and zoom (frame 4): the page at a phone's or tablet's size, drawn to fit; a zoom for the desktop page.
  const [device, setDevice] = useState<DeviceKind>("desktop");
  const [deviceIds, setDeviceIds] = useState<Record<"phone" | "tablet", string>>({ ...DEFAULT_DEVICE });
  const [rotated, setRotated] = useState(false);
  const [devZoom, setDevZoom] = useState(0);
  const [pageZoom, setPageZoom] = useState(1);
  const dev = device === "desktop" ? null : deviceById(deviceIds[device]);
  const devSize = dev ? deviceSize(dev, rotated) : null;
  const devScale = devSize ? fitScale(devSize, { w: room.w, h: room.h }, devZoom, 28) : 1;
  /** A frame's size and scale: the device's, or the panel's at the page zoom; none when the page simply fills the panel. */
  const frameStyle: CSSProperties | undefined = devSize
    ? { position: "absolute", left: 0, top: 0, width: devSize.w, height: devSize.h, transform: `scale(${devScale})`, transformOrigin: "0 0", flex: "none" }
    : pageZoom !== 1
      ? { position: "absolute", left: 0, top: 0, width: room.w / pageZoom, height: room.h / pageZoom, transform: `scale(${pageZoom})`, transformOrigin: "0 0", flex: "none" }
      : undefined;

  // The desktop app's page tools (desktop-devtools.ts): look, slow network, cache, site data, the network list.
  type PageToolApi = { pageTool?: (wc: number, t: unknown) => Promise<{ ok: boolean; error?: string }>; onPageNet?: (fn: (wc: number, row: unknown) => void) => () => void };
  const tools = (window.fridayDesktop ?? {}) as PageToolApi;
  const wcOf = (id: string) => (views.current.get(id) as (WebviewEl & { getWebContentsId?: () => number }) | undefined)?.getWebContentsId?.();
  const [pageLook, setPageLook] = useState<"auto" | "light" | "dark">("auto");
  const [slow, setSlow] = useState(false);
  const [noCache, setNoCache] = useState(false);
  const pageTool = async (t: Record<string, unknown>) => {
    const wc = active ? wcOf(active.id) : undefined;
    if (!tools.pageTool || !wc) return void setFlash("That works in the Friday desktop app.");
    const r = await tools.pageTool(wc, t).catch((e: Error) => ({ ok: false, error: e.message }));
    if (!r.ok) setFlash(r.error ?? "That didn't work on this page.");
    return r.ok;
  };

  // The console, per tab: from the desktop's webview, or the preview bridge's messages; bounded and masked (page-console.ts).
  const consoles = useRef(new Map<string, ConsoleBuffer>());
  const bufFor = (id: string) => {
    let b = consoles.current.get(id);
    if (!b) consoles.current.set(id, (b = new ConsoleBuffer()));
    return b;
  };
  const [, setConTick] = useState(0);
  const bumpRaf = useRef(0);
  const bump = () => {
    if (bumpRaf.current) return;
    bumpRaf.current = requestAnimationFrame(() => {
      bumpRaf.current = 0;
      setConTick((n) => n + 1);
    });
  };
  const net = useRef(new Map<string, NetRow[]>());
  useEffect(() => {
    if (!tools.onPageNet) return;
    return tools.onPageNet((wc, row) => {
      const r = row as NetRow;
      for (const [id] of views.current) {
        if (wcOf(id) !== wc) continue;
        const list = net.current.get(id) ?? [];
        const i = list.findIndex((x) => x.id === r.id);
        if (i >= 0) list[i] = r;
        else list.push(r);
        if (list.length > 300) list.splice(0, list.length - 300);
        net.current.set(id, list);
        bump();
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "Reloaded 2s ago" for a moment after a save lands; a version's picture taken once the page settles after it.
  const [reloadedAt, setReloadedAt] = useState(0);
  const [, setClock] = useState(0);
  useEffect(() => {
    if (!reloadedAt) return;
    const t = setInterval(() => setClock((n) => n + 1), 1000);
    const off = setTimeout(() => clearInterval(t), 7000);
    return () => (clearInterval(t), clearTimeout(off));
  }, [reloadedAt]);
  const capturePng = async (id: string): Promise<string | null> => {
    const v = views.current.get(id);
    if (v?.capturePage) {
      const u = (await v.capturePage()).toDataURL();
      return u && u.length > 64 ? u : null;
    }
    const f = standInCapture();
    return f ? f(id) : null;
  };
  const verKey = (id: string) => `${sid ?? cwd ?? ""}|${page?.id ?? id}`;
  const shotTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const shotName = useRef(new Map<string, string>());
  const lastLoad = useRef(new Map<string, string>());
  /** A version's picture once the page settles; a save's own name (its file) isn't replaced by the reload that follows it. */
  const scheduleShot = (id: string, name: string, weak = false) => {
    if (!rework) return;
    if (!(weak && shotTimers.current.has(id))) shotName.current.set(id, name);
    clearTimeout(shotTimers.current.get(id));
    shotTimers.current.set(
      id,
      setTimeout(() => {
        shotTimers.current.delete(id);
        void takeVersion(id);
      }, 1200),
    );
  };
  const takeVersion = async (id: string) => {
    const png = await capturePng(id).catch(() => null);
    if (!png) return;
    const small = await shrink(png).catch(() => null);
    if (!small) return;
    const t = tabs.find((x) => x.id === id);
    keepVersion(verKey(id), { at: Date.now(), name: shotName.current.get(id) ?? "Loaded", shot: small.url, url: addressOf(t?.seen ?? (t?.url || src)), w: small.w, h: small.h });
  };
  const versions = useSyncExternalStore(onVersions, () => (active ? versionsOf(verKey(active.id)) : NO_VERSIONS));
  const [verAt, setVerAt] = useState<number | null>(null);
  useEffect(() => setVerAt(null), [active?.id]);
  const shownVer: PageVersion | undefined = verAt !== null ? versions.find((v) => v.n === verAt) : undefined;

  hooks.current = {
    consoleIn: (id, e) => {
      const b = bufFor(id);
      b.push(e);
      const r = e.level !== "error" ? reloadOf(e.text) : null;
      if (r) {
        b.markSave();
        setReloadedAt(Date.now());
        scheduleShot(id, versionName(r.file));
      }
      bump();
    },
    consoleReset: (id) => {
      bufFor(id).clear();
      net.current.set(id, []);
      bump();
    },
    // A version is the code's, not the address's: the first look at a tab, and each reload of the page it is on (a save's full
    // reload, Reload pressed); following a link to another page is not one.
    loaded: (id) => {
      const t = tabs.find((x) => x.id === id);
      const at = addressOf(t?.seen ?? (t?.url || src)).replace(/#.*$/, "");
      const was = lastLoad.current.get(id);
      lastLoad.current.set(id, at);
      if (was === undefined) scheduleShot(id, "First look");
      else if (was === at) scheduleShot(id, "Reloaded", true);
    },
  };
  const activeBuf = active ? bufFor(active.id) : null;
  const counts = activeBuf?.counts() ?? { errors: 0, warns: 0 };

  // Source maps, read through the page itself (it can fetch its own scripts): a console error's file and line in the project.
  const mappers = useRef(new Map<string, SourceMapper>());
  const mapperFor = (id: string): SourceMapper | null => {
    let m = mappers.current.get(id);
    if (m) return m;
    const v = views.current.get(id);
    const fr = frames.current.get(id);
    const fetchText = v?.executeJavaScript
      ? (url: string) => v.executeJavaScript!(`(async () => { try { const u = new URL(${JSON.stringify(url)}, location.href); if (u.origin !== location.origin) return null; const r = await fetch(u); return r.ok ? (await r.text()).slice(0, 8e6) : null; } catch (e) { return null; } })()`) as Promise<string | null>
      : fr && previewOriginOf(fr.src, location.href)
        ? (url: string) => askBridge<string | null>(fr, { type: "friday-fetch", url }, (d) => (typeof d.text === "string" ? d.text : null), 5000)
        : null;
    if (!fetchText) return null;
    mappers.current.set(id, (m = new SourceMapper(fetchText)));
    return m;
  };
  /** A file and line opened in Friday, as a file named in the chat opens. */
  const openPlace = (p: Place) => {
    if (sid && openSideTab({ sid, spec: { kind: "file", key: p.file, ...(p.line ? { line: p.line } : {}) }, where: "focus" })) return;
    setPointNote(`${p.file}:${p.line}`);
  };

  // The drawer and the modes, loaded the first time one opens.
  const [modes, setModes] = useState<typeof import("./browser/browser-modes.js") | null>(null);
  const loadModes = async () => modes ?? (await import("./browser/browser-modes.js").then((m) => (setModes(m), m)));
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const openDrawer = (t: DrawerTab | null) => {
    if (t) void loadModes();
    setDrawer(t);
  };
  useEffect(() => {
    // The network list starts with the drawer's first look at it (desktop app only).
    if (drawer === "network" && active && tools.pageTool) void pageTool({ op: "network", on: true });
  }, [drawer, active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mode, setMode] = useState<null | "compare" | "responsive">(null);
  const [cmpView, setCmpView] = useState<"slider" | "side">("slider");
  const [cmpOlder, setCmpOlder] = useState<number | null>(null);
  const [nowShot, setNowShot] = useState<PageVersion | null>(null);
  const startCompare = async () => {
    if (versions.length < 2) return setFlash("Compare needs two versions: they're taken each time a save reloads the page.");
    await loadModes();
    setCmpOlder((shownVer && shownVer.n !== versions.at(-1)?.n ? shownVer.n : versions.at(-2)!.n));
    setVerAt(null);
    setNowShot(versions.at(-1) ?? null);
    setMode("compare");
  };
  const [overflow, setOverflow] = useState<Record<number, Overflow | undefined>>({});
  const startResponsive = async () => {
    await loadModes();
    setOverflow({});
    setMode("responsive");
  };
  const respViews = useRef(new Map<number, WebviewEl | HTMLIFrameElement>());
  const checkWidth = async (w: number, el: WebviewEl | HTMLIFrameElement) => {
    let got: Overflow = null;
    try {
      if ("executeJavaScript" in el && (el as WebviewEl).executeJavaScript) got = ((await (el as WebviewEl).executeJavaScript!(OVERFLOW_SCRIPT)) as Overflow) ?? null;
      else {
        const fr = el as HTMLIFrameElement;
        const win = fr.contentWindow as (Window & { eval?: (c: string) => unknown }) | null;
        try {
          got = (win?.eval?.(OVERFLOW_SCRIPT) as Overflow) ?? null;
        } catch {
          got = previewOriginOf(fr.src, location.href) ? await askBridge<Overflow>(fr, { type: "friday-overflow" }, (d) => (d.over as Overflow) ?? null, 4000) : null;
        }
      }
    } catch {
      got = null;
    }
    setOverflow((o) => ({ ...o, [w]: got }));
  };
  const respPictures = async () => {
    if (!sid || !invite) return;
    const shots: Awaited<ReturnType<typeof uploadFile>>[] = [];
    for (const w of RESPONSIVE_WIDTHS) {
      const el = respViews.current.get(w) as WebviewEl | undefined;
      const png = el?.capturePage ? (await el.capturePage().catch(() => null))?.toDataURL() : await standInCapture()?.(`responsive-${w}`);
      if (png) shots.push(await uploadFile(sid, invite, identity.id, { url: png, mediaType: "image/png", filename: `page-${w}.png` }));
    }
    if (shots.length) await tell(`The page at ${RESPONSIVE_WIDTHS.join(", ")} px wide (pictures attached, narrowest first).`, shots);
  };

  // Record a test (frame 11): Friday walks the flow the change's check planned again, on video (check-audit's POST …/proof/record);
  // the clip lands in the chat and on the check, as a check's recording does.
  const [rec, setRec] = useState<RecordState | null>(null);
  const clipsAtStart = useRef(0);
  useEffect(() => {
    if (rec?.phase === "recording" && (proof?.clips ?? 0) > clipsAtStart.current) setRec((r) => (r ? { ...r, phase: "done", note: undefined } : r));
  }, [proof?.clips, rec?.phase]);
  const recordTest = async () => {
    if (!sid || !invite) return;
    if (!proof?.run) return setFlash("Record a test walks the flow the change's check planned: it can be recorded once a change's checks have run.");
    await loadModes();
    clipsAtStart.current = proof.clips;
    setRec({ phase: "asking", startedAt: Date.now(), errors: 0 });
    try {
      const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/proof/record?${new URLSearchParams({ invite })}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lane: proof.lane, run: proof.run }) });
      if (r.status === 404) return setRec((x) => (x ? { ...x, phase: "failed", note: "Record a test isn't in this build of Friday yet." } : x));
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) return setRec((x) => (x ? { ...x, phase: "failed", note: j.error ?? "That couldn't be recorded." } : x));
      setRec((x) => (x ? { ...x, phase: "recording" } : x));
    } catch (e) {
      setRec((x) => (x ? { ...x, phase: "failed", note: (e as Error).message } : x));
    }
  };

  // Point at it's note (frame 2), on the part: where it is in the frame, its picture, where it lives.
  const [pin, setPin] = useState<{ pick: Pick & { x?: number; y?: number }; shot: string | null; pos: { left: number; top: number }; ring: { left: number; top: number; width: number; height: number } | null; place: string | null } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinErr, setPinErr] = useState("");
  const pinNote = async (got: Pick & { x?: number; y?: number }) => {
    const id = active?.id ?? "";
    const pad = 8;
    const rect = { x: Math.max(0, (got.x ?? 0) - pad), y: Math.max(0, (got.y ?? 0) - pad), width: got.width + pad * 2, height: got.height + pad * 2 };
    const wc = wcOf(id);
    const cap = (window as { fridayDesktop?: { pointCapture?: (r: typeof rect, wc?: number) => Promise<string | null> }; fridayPointCapture?: (r: typeof rect) => Promise<string | null> });
    const shot = (wc && cap.fridayDesktop?.pointCapture ? await cap.fridayDesktop.pointCapture(rect, wc).catch(() => null) : await cap.fridayPointCapture?.(rect).catch(() => null)) ?? null;
    // Anchored under the part, in the frame as drawn (a device's scale, a zoom), kept inside the panel.
    const el = (views.current.get(id) ?? frames.current.get(id)) as HTMLElement | undefined;
    const fr = el?.getBoundingClientRect();
    const box = vp.current?.getBoundingClientRect();
    const k = devSize ? devScale : pageZoom;
    let left = 12;
    let top = 12;
    let ring: { left: number; top: number; width: number; height: number } | null = null;
    if (fr && box) {
      ring = { left: fr.left - box.left + (got.x ?? 0) * k - 3, top: fr.top - box.top + (got.y ?? 0) * k - 3, width: got.width * k + 6, height: got.height * k + 6 };
      left = Math.min(Math.max(8, fr.left - box.left + (got.x ?? 0) * k), box.width - 292);
      top = fr.top - box.top + ((got.y ?? 0) + got.height) * k + 10;
      if (top > box.height - 230) top = Math.max(8, fr.top - box.top + (got.y ?? 0) * k - 236);
    }
    // The project's own file for it: React's development data, or a dev plugin's mark (point.ts), as a path in the project.
    const place = got.source ? (projectFile(got.source.replace(/:\d+(:\d+)?$/, "")) ?? got.source.replace(/:\d+(:\d+)?$/, "")) + (/:(\d+)/.exec(got.source)?.[0] ?? "") : null;
    setPinErr("");
    setPin({ pick: got, shot, pos: { left, top }, ring, place });
  };
  const sendPin = async (text: string) => {
    if (!pin || !sid || !invite) return;
    setPinBusy(true);
    setPinErr("");
    try {
      const att = pin.shot ? [await uploadFile(sid, invite, identity.id, { url: pin.shot, mediaType: "image/png", filename: "pointed-at.png" })] : [];
      if (await tell(noteMessage(text, { ...pin.pick, url: addressOf(pin.pick.url) }, pin.place), att)) setPin(null);
    } catch (e) {
      setPinErr((e as Error).message || "That didn't send.");
    } finally {
      setPinBusy(false);
    }
  };

  // The dev server: its state for the chip and the foot, a crash kept with its log (runner previewEnded), Restart.
  useEffect(() => {
    // While it runs, now and then, so a server that stops by itself is seen without anyone reloading.
    if (!rework || !onScreen || !info?.ready) return;
    const t = setInterval(() => !document.hidden && void look(), 5000);
    return () => clearInterval(t);
  }, [rework, onScreen, info?.ready, look]);
  const pageNow = addressOf(active?.seen ?? (active?.url || src));
  const crashed = !info && !!ended && ended.exitCode !== 0 && ended.exitCode !== undefined;
  const sState = serverState({ info, ended: crashed ? ended : null, down: !!active?.down, page: !!pageNow && isLocalUrl(pageNow) });
  const chipSrv = chipServer(servers, pageNow);
  const restart = async () => {
    const script = scriptOf(info?.command ?? ended?.command ?? "") ?? options?.scripts[0];
    if (info) await stop();
    const ok = await start(script);
    if (ok) {
      setEnded(null);
      setUrl("");
    }
  };
  const askFixCrash = () => {
    const was = ended ?? info;
    if (!was) return;
    void tell(`The dev server (\`${was.command}\`) stopped${ended?.exitCode !== undefined && ended?.exitCode !== null ? ` with exit code ${ended.exitCode}` : ""}. Its last lines:\n\n\`\`\`\n${was.log.slice(-20).join("\n")}\n\`\`\`\n\nFind why, fix it, and start it again.`);
  };
  const askFixError = (e: ConsoleEntry, at: Place | null) => {
    const where = pathShown(pageNow, true) || pageNow;
    void tell(`The page at ${where} shows this error in its console${e.count > 1 ? ` (${e.count} times)` : ""}:\n\n\`\`\`\n${e.text}${e.stack && !e.text.includes(e.stack.split("\n")[1] ?? "\u0000") ? `\n${e.stack.split("\n").slice(1, 8).join("\n")}` : ""}\n\`\`\`\n${at ? `\nIt comes from ${at.file}:${at.line}.` : ""}${e.afterSave ? " It started after the last save." : ""}\n\nFind why and fix it.`);
  };
  const askFixOverflow = () => {
    const bad = RESPONSIVE_WIDTHS.flatMap((w) => (overflow[w] ? [`- ${w}px: the ${overflow[w]!.label || overflow[w]!.selector || "page"} runs ${overflow[w]!.px}px past the edge (\`${overflow[w]!.selector}\`)`] : []));
    void tell(`On ${pathShown(pageNow, true) || pageNow} the page runs past its edge at these widths:\n${bad.join("\n")}\n\nFix the layout so it fits at 375, 768 and 1280 px.`);
  };

  // The card's Open side by side (side-panel.ts): this panel says it shows the page, and takes the version the card was on.
  useEffect(() => {
    if (!sid || !rework || !onScreen || !pageNow) return;
    return showingInPanel(sid, pageNow);
  }, [sid, rework, onScreen, pageNow]);
  const wantVersion = useRef(() => {});
  wantVersion.current = () => {
    if (!sid || !pageNow || !onScreen) return;
    const n = takeWantedVersion(sid, pageNow);
    if (n && versions.some((v) => v.n === n) && n !== versions.at(-1)?.n) setVerAt(n);
  };
  useEffect(() => wantVersion.current(), [sid, pageNow, page?.ask, versions.length, onScreen]);
  useEffect(() => {
    // Asked again for a page this tab already shows: the tab comes forward with no new address, so look here too.
    const again = () => setTimeout(() => wantVersion.current(), 0);
    addEventListener("friday:preview-open", again);
    return () => removeEventListener("friday:preview-open", again);
  }, []);

  /** Everything else, under ··· (frame 10). */
  const desktopTools = !!tools.pageTool && desktopView;
  const sep = (): MenuItem => ({ node: <div className="bp-msep" />, height: 9 });
  const moreItems = (): MenuItem[] => [
    {
      node: (
        <div className="bp-mrow">
          <span>Zoom</span>
          <span className="bp-sp" />
          <span className="bp-zm">
            <button type="button" aria-label="Zoom out" onClick={() => setPageZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}>
              −
            </button>
            <b>{Math.round(pageZoom * 100)}%</b>
            <button type="button" aria-label="Zoom in" onClick={() => setPageZoom((z) => Math.min(2, Math.round((z + 0.1) * 100) / 100))}>
              +
            </button>
          </span>
        </div>
      ),
      height: 34,
    },
    {
      node: (
        <div className="bp-mrow" title={desktopTools ? "" : "In the Friday desktop app"}>
          <span>Page look</span>
          <span className="bp-sp" />
          <span className="bp-seg2" role="radiogroup" aria-label="Page look">
            {(["auto", "light", "dark"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={pageLook === v} className={pageLook === v ? "on" : ""} disabled={!desktopTools} onClick={() => void pageTool({ op: "look", value: v }).then((ok) => ok && setPageLook(v))}>
                {v === "auto" ? "Auto" : v === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </span>
        </div>
      ),
      height: 34,
    },
    { label: "Responsive check", icon: "cols3", hint: "375 · 768 · 1280", disabled: !pageNow, onSelect: () => void startResponsive() },
    { label: "Compare versions", icon: "splitView", disabled: versions.length < 2, onSelect: () => void startCompare() },
    sep(),
    canShoot && { label: `Screenshot to ${toName}`, icon: "camera", disabled: !pageNow || shooting, onSelect: () => void shoot() },
    !!sid && !!invite && { label: "Record a test", icon: "record", title: proof?.run ? "Walk the flow the change's check planned again, on video" : "Once a change's checks have run", hint: "On video", onSelect: () => void recordTest() },
    sep(),
    (!!info || !!ended || !!options?.scripts.length) && { label: info ? "Restart the dev server" : "Start the dev server", icon: "refresh", disabled: !!busy, onSelect: () => void restart() },
    (!!info || !!ended) && { label: "Server log", icon: "terminal", onSelect: () => openDrawer("server") },
    { label: "Other dev servers", icon: "server", hint: servers.length ? `${servers.length} running` : "None", disabled: !servers.length, onSelect: () => document.querySelector<HTMLButtonElement>(".bp-addr .bp-srv")?.click() },
    sep(),
    { label: "Open in your browser", icon: "external", disabled: !shown && !info?.url, onSelect: openShown },
    { label: "Copy address", icon: "copy", disabled: !pageNow, onSelect: () => void navigator.clipboard?.writeText(pageNow).then(() => setPointNote("Address copied.")) },
    iosHere && { label: kind === "ios" ? "Show the web page" : "Show the iOS app", icon: kind === "ios" ? "globe" : "phone", onSelect: () => showKind(kind === "ios" ? "web" : "ios") },
    !!src && shown !== src && { label: "Back to the project", icon: "play", onSelect: () => setUrl(src) },
    sep(),
    { label: "Slow network", icon: "clock", checked: slow, multi: true, disabled: !desktopTools, ...(desktopTools ? {} : { hint: "Desktop app" }), onSelect: () => void pageTool({ op: "slow", on: !slow }).then((ok) => ok && setSlow(!slow)) },
    { label: "Turn off cache", icon: "box", checked: noCache, multi: true, disabled: !desktopTools, ...(desktopTools ? {} : { hint: "Desktop app" }), onSelect: () => void pageTool({ op: "cache", off: !noCache }).then((ok) => ok && setNoCache(!noCache)) },
    { label: "Clear site data", icon: "trash", disabled: !desktopTools || !pageNow, ...(desktopTools ? {} : { hint: "Desktop app" }), onSelect: () => void pageTool({ op: "clear" }).then((ok) => ok && (reload(), setPointNote("Cleared this site's cookies, storage and cache."))) },
    narrow && { label: "Forward", icon: "navForward", onSelect: forward },
  ];
  const chipItems = (): MenuItem[] => [
    ...serverMenu(),
    ...(info || ended
      ? [
          sep(),
          { label: "Restart", icon: "refresh" as const, disabled: !!busy, onSelect: () => void restart() },
          { label: "Server log", icon: "terminal" as const, onSelect: () => openDrawer("server") },
        ]
      : []),
  ];
  const consoleNote = !desktopView && active && !frames.current.get(active.id)?.src.includes("/api/preview/") ? "The page's console shows here in the Friday desktop app: this page is on a site of its own, which a browser can't listen to." : null;
  const netNote = desktopTools ? null : "The network list is in the Friday desktop app.";
  const reloadedWords = reloadedAt && Date.now() - reloadedAt < 6500 ? `Reloaded ${Math.max(1, Math.round((Date.now() - reloadedAt) / 1000))}s ago` : null;
  const guess = startGuess(options);
  useEffect(() => {
    if (!rework || !pointNote) return;
    const t = setTimeout(() => setPointNote(""), 6000);
    return () => clearTimeout(t);
  }, [rework, pointNote]);

  /**
   * The ways to run the project. The first script is the one the project means for this (dev before start before preview):
   * it is the one primary, at the end of the row; the others are there as plain buttons.
   */
  const starts = (then?: (ok: boolean) => void) => (
    <>
      {options?.static && (
        <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void start().then(then)}>
          {busy === "start" ? <span className="spinner" /> : <Icon name="file" size={13} />} Serve the folder
        </button>
      )}
      {[...(options?.scripts ?? [])].reverse().map((s, i, all) => (
        <button key={s} type="button" className={`btn small ${i === all.length - 1 ? "primary" : "ghost"}`} disabled={!!busy} onClick={() => void start(s).then(then)}>
          {busy === s ? <span className="spinner" /> : <Icon name="play" size={13} />} npm run {s}
        </button>
      ))}
    </>
  );


  // Pieces both bars draw: the row of pages (no tab group), the viewer's note form, every tab's page, and the note for one that didn't come.
  const tabsRow = !page && <div className="bw-tabs" role="tablist" aria-label="Pages" onKeyDown={tabListKeys}>
              {iosHere && !onPage && <span className="bw-kinds" ref={setKindSlot} />}
              {tabs.map((t, i) => (
                <span key={t.id} className={`bw-tab ${i === at ? "on" : ""}`}>
                  <button type="button" role="tab" aria-selected={i === at} tabIndex={i === at ? 0 : -1} className="bw-tab-name" title={addressOf(t.seen ?? t.url) || "New tab"} onClick={() => setAt(i)}>
                    <Icon name={addressOf(t.seen ?? t.url) && isLocalUrl(addressOf(t.seen ?? t.url)) ? "server" : "globe"} size={12} className="bw-tab-icon" />
                    {
                      work ? siteLabel(addressOf(t.seen ?? t.url)) :
                      label(addressOf(t.seen ?? t.url))
                    }
                  </button>
                  <button type="button" className="bw-tab-x" aria-label={`Close ${label(addressOf(t.seen ?? t.url))}`} onClick={() => closeTab(t.id)}>
                    <Icon name="x" size={10} />
                  </button>
                </span>
              ))}
              <button type="button" className="icon-btn tiny" title="Open a new tab" aria-label="Open a new tab" onClick={() => openTab()}>
                <Icon name="plus" size={13} />
              </button>
            </div>;
  const pinForm = picked && (
              <form
                className="bw-pin"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendNote();
                }}
              >
                <label className="bw-pin-label" htmlFor="bw-pin-note">
                  Note on <code>{picked.selector}</code>
                  {picked.text ? <span className="muted"> “{picked.text.slice(0, 60)}”</span> : null}
                </label>
                <textarea
                  id="bw-pin-note"
                  autoFocus
                  rows={2}
                  maxLength={2000}
                  placeholder="What should change here?"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setPicked(null);
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void sendNote();
                  }}
                />
                <div className="bw-pin-actions">
                  <button type="button" className="btn ghost small" onClick={() => setPicked(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn primary small" disabled={noting || !note.trim()}>
                    {noting ? "Sending…" : "Send to the driver"}
                  </button>
                </div>
              </form>
            );
  const frameEls = tabs.map((t, i) => {
              // A tab with nothing to show yet has no page; its place is held by
              // the note below until there is one.
              if (!(t.url || src)) return null;
              // A page that didn't come keeps its frame (folded away, still loading what it is told to) under the note below.
              const place = `preview-frame ${i === at ? (t.down ? "down" : "") : "away"}`;
              return desktopView ? (
                <webview
                  key={t.id}
                  ref={(el: WebviewEl | null) => {
                    if (!el) return;
                    views.current.set(t.id, el);
                    wire(t.id, el);
                  }}
                  className={place}
                  {...(rework && frameStyle && i === at ? { style: frameStyle } : {})}
                  src={t.url || src}
                  // Its own cookie jar, never Friday's, even when the preview is on Friday's address (desktop/main.ts holds every webview to it).
                  partition="persist:preview"
                />
              ) : (
                <iframe
                  key={t.id}
                  ref={(el) => {
                    if (el) frames.current.set(t.id, el);
                    else frames.current.delete(t.id);
                    if (i === at) frame.current = el;
                  }}
                  className={place}
                  {...(rework && frameStyle && i === at ? { style: frameStyle } : {})}
                  src={t.url || src}
                  title="Preview"
                  sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
                  onLoad={(e) => {
                    // Friday's own "Nothing answered" page on this origin can be read; on a preview site of its own it says so once
                    // loaded (the listener above), after this has cleared it.
                    try {
                      const title = e.currentTarget.contentDocument?.title ?? "";
                      patch(t.id, { down: title === NOTHING_ANSWERED, title: title === NOTHING_ANSWERED ? "" : title });
                    } catch {
                      patch(t.id, { down: false });
                    }
                    hooks.current.loaded(t.id);
                  }}
                />
              );
            });
  const downNote = active?.down && (
              <div className="preview-note preview-down" role="status">
                <p className="preview-down-title">Nothing is running at {hostOf(addressOf(active.seen ?? (active.url || src)))}</p>
                <p className="muted small">
                  A dev server a coding tool starts can stop when the tool's command ends.{" "}
                  {options?.scripts.length || options?.static ? "Start it here and Friday keeps it running." : "Start it again, then reload."}
                </p>
                <div className="preview-starts">
                  <button type="button" className="btn ghost small" onClick={reload}>
                    <Icon name="refresh" size={13} /> Reload
                  </button>
                  {starts((ok) => ok && setUrl(""))}
                </div>
              </div>
            );

  // The rework's body (frames 1–11): toolbar, a bar for a mode, the page with what lies over it, the foot.
  const older = mode === "compare" ? versions.find((v) => v.n === cmpOlder) : undefined;
  const openServer = (url: string) => {
    const x = servers.find((v) => v.url === url);
    return x?.preview && src ? setUrl(src) : go(url);
  };
  const reworkBody = (
    <div className={`preview-body bp2 ${narrow ? "narrow" : ""}`} ref={root} data-sid={sid ?? undefined}>
      {err ? (
        <div className="preview-note">
          <p className="error small">{err}</p>
          <button className="btn ghost small" onClick={() => void look()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {tabsRow}
          <Toolbar
            narrow={narrow}
            canBack={desktopView || !!active?.past?.length}
            canForward={desktopView || !!active?.ahead?.length}
            onBack={back}
            onForward={forward}
            onReload={reload}
            chip={chipSrv || info || crashed ? { port: portOf(chipSrv?.url ?? info?.url ?? ended?.url ?? "") || "—", state: chipSrv && !chipSrv.preview ? (chipSrv.ready ? "run" : "start") : sState, items: chipItems } : null}
            address={chipSrv || info || crashed ? pathShown(pageNow, isLocalUrl(pageNow)) : pageNow}
            placeholder="localhost:3000, or a URL"
            typed={typed}
            onType={setTyped}
            onGo={() => {
              const t = typed.trim();
              // A path typed after the chip is a path on the page's own server.
              if (t.startsWith("/") && pageNow && /^https?:/i.test(pageNow)) return go(new URL(t, pageNow).toString());
              go(t);
            }}
            onOpenOutside={shown || info?.url ? openShown : null}
            pointing={pointing}
            canPoint={!!(active?.url || src)}
            pointLabel={asNote ? "Leave a note on something in the page" : "Point at it"}
            onPoint={() => void point()}
            device={device}
            onDevice={(d) => {
              setDevice(d);
              setRotated(false);
              setDevZoom(0);
            }}
            canShoot={canShoot && !!pageNow && !shooting}
            shootLabel={`Screenshot to ${toName}`}
            onShoot={() => void shoot()}
            more={moreItems}
          />
          {pointing && <PointHint onStop={() => void point()} />}
          {!pointing && dev && devSize && (
            <DeviceBar kind={device} device={dev} rotated={rotated} zoom={devZoom} scale={devScale} onDevice={(id) => setDeviceIds((x) => ({ ...x, [device]: id }))} onRotate={() => setRotated((r) => !r)} onZoom={setDevZoom} />
          )}
          {mode === "compare" && modes && older && <modes.CompareBar versions={versions} older={older} onOlder={setCmpOlder} view={cmpView} onView={setCmpView} onDone={() => setMode(null)} />}
          {pinForm}
          <div className={`bp-vp ${devSize ? "stage" : ""} ${crashed ? "crashed" : ""}`} ref={vp}>
            {devSize ? (
              <div className={`bp-stage ${device}`}>
                <div className="bp-stage-in" style={{ width: devSize.w * devScale, height: devSize.h * devScale }}>
                  {frameEls}
                </div>
              </div>
            ) : (
              frameEls
            )}
            {!crashed && downNote}
            {!(active?.url || src) &&
              (info ? (
                <div className="preview-note">
                  <p className="muted small">
                    <span className="spinner tiny" /> Starting {info.command}…
                  </p>
                  <button type="button" className="link-btn" onClick={() => openDrawer("server")}>
                    See what it's printing
                  </button>
                </div>
              ) : crashed ? null : (
                <EmptyStart guess={guess} others={(options?.scripts ?? []).filter((x) => x !== guess?.script)} running={ours} elsewhere={others} onStart={(sc) => void start(sc).then((ok) => ok && setUrl(""))} onOpen={openServer} busy={busy} staticOk={!!options?.static} onStatic={() => void start().then((ok) => ok && setUrl(""))} />
              ))}
            {crashed && ended && (
              <div className="bp-crashwrap">
                <CrashCard
                  command={ended.command}
                  exitCode={ended.exitCode}
                  log={ended.log}
                  onRestart={() => void restart()}
                  onAsk={send && !asNote ? askFixCrash : null}
                  askName={toName}
                  onFullLog={() => openDrawer("server")}
                  busy={!!busy}
                  linkify={(line) => {
                    const m = /((?:src|app|pages|components|lib|server)\/[\w./-]+\.\w+):(\d+)/.exec(line);
                    if (!m) return line;
                    const at = line.indexOf(m[0]);
                    return (
                      <>
                        {line.slice(0, at)}
                        <button type="button" className="bp-src err" onClick={() => openPlace({ file: m[1]!, line: Number(m[2]) })}>
                          {m[0]}
                        </button>
                        {line.slice(at + m[0].length)}
                      </>
                    );
                  }}
                />
              </div>
            )}
            {shownVer && shownVer.n !== versions.at(-1)?.n && mode !== "compare" && (
              <div className="bp-picture" aria-label={`Version ${shownVer.n}, a picture`}>
                <img src={shownVer.shot} alt={`v${shownVer.n} · ${shownVer.name}`} />
                <span className="bp-picture-tag">
                  v{shownVer.n} · {shownVer.name} · a picture
                  <button type="button" onClick={() => setVerAt(null)}>
                    Back to live
                  </button>
                </span>
              </div>
            )}
            {mode === "compare" && modes && older && <modes.CompareView older={older} now={nowShot} view={cmpView} width={room.w} />}
            {mode === "responsive" && modes && (
              <modes.ResponsiveView
                widths={RESPONSIVE_WIDTHS}
                room={room}
                results={overflow}
                askName={toName}
                onAsk={askFixOverflow}
                canPictures={!!sid && !!invite}
                onPictures={desktopView || standInCapture() ? () => void respPictures() : null}
                onDone={() => setMode(null)}
                render={(w, scale, h) => {
                  const url = active?.seen ?? (active?.url || src);
                  const style: CSSProperties = { width: w, height: h, transform: `scale(${scale})` };
                  return desktopView ? (
                    <webview
                      key={`${w}:${url}`}
                      src={url}
                      partition="persist:preview"
                      style={style}
                      ref={(el: WebviewEl | null) => {
                        if (!el) return;
                        respViews.current.set(w, el);
                        if (wired.current.has(el)) return;
                        wired.current.add(el);
                        el.addEventListener("did-finish-load", () => void checkWidth(w, el));
                      }}
                    />
                  ) : (
                    <iframe
                      key={`${w}:${url}`}
                      src={url}
                      title={`The page at ${w} px`}
                      style={style}
                      sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
                      ref={(el) => void (el && respViews.current.set(w, el))}
                      onLoad={(e) => {
                        const el = e.currentTarget;
                        // The bridge in a page through Friday answers once its own scripts ran.
                        setTimeout(() => void checkWidth(w, el), 400);
                      }}
                    />
                  );
                }}
              />
            )}
            {pin?.ring && <div className="bp-ring" style={pin.ring} aria-hidden="true" />}
            {pin && (
              <PointNote
                pos={pin.pos}
                selector={pin.pick.selector}
                place={pin.place}
                shot={pin.shot}
                agents={agents.length ? agents : [{ lane: MAIN_LANE, name: toName }]}
                to={to}
                onTo={setTo}
                onSend={(text) => void sendPin(text)}
                onCancel={() => setPin(null)}
                sending={pinBusy}
                error={pinErr}
                onOpenPlace={pin.place ? () => openPlace({ file: pin.place!.replace(/:\d+$/, ""), line: Number(/:(\d+)$/.exec(pin.place!)?.[1] ?? 1) }) : null}
              />
            )}
            {rec && modes && <modes.RecordBar rec={rec} onStop={() => setRec(null)} onConsole={() => openDrawer("console")} />}
            {drawer && modes && active && (
              <modes.ConsoleDrawer
                tab={drawer}
                onTab={openDrawer}
                entries={activeBuf?.entries() ?? []}
                errors={counts.errors}
                warns={counts.warns}
                mapper={mapperFor(active.id)}
                onOpen={openPlace}
                onAsk={send && !asNote ? askFixError : null}
                askName={toName}
                net={net.current.get(active.id) ?? []}
                netNote={netNote}
                consoleNote={consoleNote}
                serverLog={info?.log ?? ended?.log ?? null}
                onClear={() => (activeBuf?.clear(), bump())}
                onClose={() => setDrawer(null)}
              />
            )}
            {(pointNote || flash || refused) && !drawer && !mode && (
              <p className={`bp-note ${flash ? "err" : ""}`} role="status">
                {flash || (refused ? `${refused} is Friday itself, so it doesn't open in this browser: Friday's own pages are in its sidebar.` : pointNote)}
              </p>
            )}
          </div>
          <Foot
            narrow={narrow}
            compact={panelW < 640}
            state={sState}
            exitCode={ended?.exitCode ?? null}
            command={(info ?? (crashed ? ended : null) ?? chipSrv)?.command ?? ""}
            reloaded={reloadedWords}
            version={
              versions.length
                ? {
                    label: versionLabel(shownVer ?? versions.at(-1)!, versions),
                    name: (shownVer ?? versions.at(-1)!).name,
                    older: versions.indexOf(shownVer ?? versions.at(-1)!) > 0,
                    newer: !!shownVer && shownVer.n !== versions.at(-1)!.n,
                  }
                : null
            }
            onOlder={() => {
              const i = versions.indexOf(shownVer ?? versions.at(-1)!);
              if (i > 0) setVerAt(versions[i - 1]!.n);
            }}
            onNewer={() => {
              const i = versions.indexOf(shownVer ?? versions.at(-1)!);
              const next = versions[i + 1];
              setVerAt(next && next.n !== versions.at(-1)!.n ? next.n : null);
            }}
            comparing={mode === "compare"}
            onCompare={() => (mode === "compare" ? setMode(null) : void startCompare())}
            errors={counts.errors}
            warns={counts.warns}
            drawer={!!drawer}
            onConsole={() => openDrawer(drawer ? null : "console")}
          />
        </>
      )}
    </div>
  );

  const webBody = rework ? reworkBody : (
    <>
      <div className="preview-body">
        {err ? (
          <div className="preview-note">
            <p className="error small">{err}</p>
            <button className="btn ghost small" onClick={() => void look()}>
              Try again
            </button>
          </div>
        ) : (
          <>
            {/* The browser is always here — tabs, the plus, the address bar —
                whether or not the project's server is up: somebody who wants
                another page, or a different address, shouldn't have to wait
                for it. The server's own state is shown inside the empty tab. */}
            {tabsRow}

            <form
              className="browser-bar"
              onSubmit={(e) => {
                e.preventDefault();
                go(typed);
              }}
            >
              <span className="bw-nav">
              <button type="button" className="icon-btn tiny" title="Back" aria-label="Back" onClick={back} disabled={!desktopView && !active?.past?.length}>
                <Icon name="navBack" size={15} />
              </button>
              <button type="button" className="icon-btn tiny" title="Forward" aria-label="Forward" onClick={forward} disabled={!desktopView && !active?.ahead?.length}>
                <Icon name="navForward" size={15} />
              </button>
              <button type="button" className="icon-btn tiny" title="Reload" aria-label="Reload" onClick={reload}>
                <Icon name="navReload" size={15} />
              </button>
              </span>
              <button type="button" className={`icon-btn tiny bw-fold ${pointing ? "on" : ""}`} title={pointing ? "Stop pointing (Esc)" : asNote ? "Leave a note on something in the page" : "Point at something in the page"} aria-label={asNote ? "Leave a note on something in the page" : "Point at something in the page"} aria-pressed={pointing} onClick={() => void point()}>
                <Icon name="navPoint" size={15} />
              </button>
              {/* What the address is, at its start: this computer's own server, or the web. */}
              <Icon name={addressOf(active?.seen ?? shown) && isLocalUrl(addressOf(active?.seen ?? shown)) ? "server" : "globe"} size={13} className="bw-url-icon" />
              <input
                className="browser-url"
                value={typed || addressOf(active?.seen ?? shown)}
                spellCheck={false}
                aria-label="Address"
                placeholder="localhost:3000, or a URL"
                {...(work ? { placeholder: "Search or type a URL" } : {})}
                onChange={(e) => setTyped(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
              />
              {src && shown !== src && (
                <button type="button" className="icon-btn tiny bw-fold" title="Back to the project" aria-label="Back to the project" onClick={() => setUrl(src)}>
                  <Icon name="play" size={13} />
                </button>
              )}
              {/* The page's own tools, together at the end of the address bar: what the agent sees, the servers (switch, start,
                  stop), stopping this one, and opening the page in your own browser. */}
              {canShoot && info && (
                <button type="button" className="icon-btn tiny bw-fold" title="Send a screenshot of this page to the agent" aria-label="Send a screenshot to the agent" onClick={() => void shoot()} disabled={!src || shooting}>
                  <Icon name="eye" size={15} />
                </button>
              )}
              <span className="bw-servers bw-fold">
                <MenuButton label="Local servers" items={serverMenu} icon="server" className="icon-btn tiny" end width={300} />
                {ours.length > 0 && <i className="bw-servers-n" aria-hidden>{ours.length}</i>}
              </span>
              {info && (
                <button type="button" className="icon-btn tiny bw-fold" title={`Stop ${info.command}`} aria-label="Stop the preview's server" onClick={() => void stop()} disabled={busy === "stop"}>
                  <Icon name="stop" size={14} />
                </button>
              )}
              <button type="button" className="icon-btn tiny bw-fold" title="Open in your browser" aria-label="Open in your browser" onClick={openShown} disabled={!shown && !info?.url}>
                <Icon name="external" size={15} />
              </button>
              {/* In a tab of its own: Web and iOS at the bar's end, and its ··· holding what a narrow group folds away. */}
              {iosHere && onPage && <span className="bw-kinds bw-fold" ref={setKindSlot} />}
              {onPage && (
                <MenuButton
                  label="More browser actions"
                  className="icon-btn tiny bw-more"
                  end
                  width={260}
                  items={(): MenuItem[] => [
                    { label: asNote ? "Leave a note on something" : "Point at something", icon: "navPoint", checked: pointing, onSelect: () => void point() },
                    iosHere && { label: kind === "ios" ? "Show the web page" : "Show the iOS app", icon: kind === "ios" ? "globe" : "phone", onSelect: () => showKind(kind === "ios" ? "web" : "ios") },
                    canShoot && info && { label: "Send a screenshot to the agent", icon: "eye", disabled: !src || shooting, onSelect: () => void shoot() },
                    !!src && shown !== src && { label: "Back to the project", icon: "play", onSelect: () => setUrl(src) },
                    { label: "Open in your browser", icon: "external", disabled: !shown && !info?.url, onSelect: openShown },
                    info && { label: "Stop the server", icon: "stop", disabled: busy === "stop", onSelect: () => void stop() },
                    { heading: "Local servers" },
                    ...serverMenu(),
                  ]}
                />
              )}
            </form>

            {pinForm}
            {pointNote && <p className="bw-note muted small">{pointNote}</p>}
            {flash && (
              <p className="bw-note error small" role="status">
                {flash}
              </p>
            )}
            {refused && (
              <p className="bw-note muted small" role="status">
                {refused} is Friday itself, so it doesn't open in this browser: Friday's own pages are in its sidebar.
              </p>
            )}
            {/* A site of somebody else's, in the web build's frame: many refuse to be shown inside another page, and the browser then
                shows only a broken-page icon with no word on why (QA, 2026-10-28). Whether it refused can't be read from here, so it
                is said once, with the way out. */}
            {!desktopView && active && (() => {
              const page = addressOf(active.seen ?? (active.url || src));
              if (!/^https?:\/\//i.test(page) || isLocalUrl(page) || page.startsWith(location.origin)) return null;
              return (
                <p className="bw-note muted small">
                  If {hostOf(page)} stays blank, it doesn't allow being shown inside another page.{" "}
                  <button type="button" className="link-btn" onClick={openShown}>
                    Open it in your browser
                  </button>
                </p>
              );
            })()}

            {/* Every tab stays mounted: a page reloaded each time you glance at
                another one is not a tab, it is a bookmark. */}
            {frameEls}

            {downNote}

            {!(active?.url || src) &&
              (
              work ? <BrowserStart onGo={(to) => go(to)} suggest={suggest} {...(sid ? { sid } : {})} {...(invite ? { invite } : {})} /> :
              info ? (
                <div className="preview-note">
                  <p className="muted small">
                    <span className="spinner tiny" /> Starting {info.command}…
                  </p>
                  {/* What the server prints lives in the Tasks list, with the other
                      things that are running; here it was a wall of text over a page
                      that was about to appear. */}
                  {onOutput && (
                    <button type="button" className="link-btn" onClick={onOutput}>
                      See what it's printing in Tasks
                    </button>
                  )}
                </div>
              ) : (
                // A new tab: what runs here to open, the ways to start the app, what else runs on this computer.
                <div className="bw-start">
                  <div className="bw-start-head">
                    <span className="bw-start-mark" aria-hidden="true">
                      <Icon name="webBrowser" size={18} />
                    </span>
                    <b>New tab</b>
                    <span>Open your app or any page above. The agents browse here too, and the pages they open show as tabs.</span>
                  </div>
                  {ours.length > 0 && (
                    <section className="bw-start-sec" aria-label="Running here">
                      <h4>Running here</h4>
                      {ours.map((x) => (
                        <button key={x.url} type="button" className="bw-start-row" onClick={() => (x.preview && src ? setUrl(src) : go(x.url))}>
                          <span className={`bw-start-dot${x.ready ? " on" : ""}`} aria-hidden="true" />
                          <span className="bw-start-url">{x.url.replace(/^https?:\/\//, "")}</span>
                          {x.command && <span className="bw-start-cmd">{x.command}</span>}
                          <Icon name="arrowRight" size={13} className="bw-start-go" />
                        </button>
                      ))}
                    </section>
                  )}
                  {!info && options && (options.scripts.length > 0 || options.static) && (
                    <section className="bw-start-sec" aria-label="Start the app">
                      <h4>Start the app</h4>
                      <div className="preview-starts bw-start-starts">{starts()}</div>
                    </section>
                  )}
                  {others.length > 0 && (
                    <section className="bw-start-sec" aria-label="Elsewhere on this computer">
                      <h4>Elsewhere on this computer</h4>
                      {others.slice(0, 5).map((x) => (
                        <button key={x.url} type="button" className="bw-start-row" onClick={() => go(x.url)}>
                          <span className={`bw-start-dot${x.ready ? " on" : ""}`} aria-hidden="true" />
                          <span className="bw-start-url">{x.url.replace(/^https?:\/\//, "")}</span>
                          {x.command && <span className="bw-start-cmd">{x.command}</span>}
                          <Icon name="arrowRight" size={13} className="bw-start-go" />
                        </button>
                      ))}
                    </section>
                  )}
                  {!ours.length && !others.length && !(options && (options.scripts.length > 0 || options.static)) && (
                    <p className="bw-start-quiet">Nothing is running yet. Type an address above, such as localhost:3000, or ask an agent to start the app.</p>
                  )}
                </div>
              ))}
          </>
        )}
      </div>

      {!direct && src && <p className="preview-foot muted small">Served through Friday from {machine.machine?.name ?? "that machine"}. A dev server with live reload works best opened there directly.</p>}
    </>
  );

  // Web / iOS, icons only, first in the panel's top row on both sides: before the page tabs here, before the simulator and
  // Run on the iOS side (Arun, 2026-11-24, picking B of four placements: it sat after the tabs on the web side and in a row of
  // its own on the iOS side, so it moved every time it was pressed).
  const kinds = iosHere && (
    <div className="preview-kind" role="tablist" aria-label="What to preview">
      <button type="button" role="tab" aria-selected={kind === "web"} aria-label="Web" className={kind === "web" ? "on" : ""} title="Web: the page" onClick={() => showKind("web")}>
        <Icon name="globe" size={13} />
      </button>
      <button type="button" role="tab" aria-selected={kind === "ios"} aria-label="iOS" className={kind === "ios" ? "on" : ""} title="iOS: the app, in a simulator" onClick={() => showKind("ios")}>
        <Icon name="phone" size={13} />
      </button>
    </div>
  );
  const body = iosHere ? (
    <>
      {/* The rework keeps Web / iOS under ··· on the web side ("Show the iOS app", frame 10); the iOS side leads with it still. */}
      {kind === "web" && !rework && (kindSlot ? createPortal(kinds, kindSlot) : <div className="preview-kind-row">{kinds}</div>)}
      {kind === "ios" ? <IosPreview lead={kinds} identity={identity} cwd={cwd!} {...(iosElsewhere ? { elsewhere: iosElsewhere } : {})} runAsk={iosAsk} shown={onScreen} sid={sid} {...(invite ? { invite } : {})} {...(send ? { send } : {})} /> : webBody}
    </>
  ) : (
    webBody
  );

  if (bare)
    return (
      <>
        {/* No bar above the frame: its buttons are in the address bar, and which command runs it is in the server menu. */}
        {body}
      </>
    );

  return (
    <aside className="doc-panel preview-panel" aria-label="Preview">
      <div className="doc-head">
        <Icon name="play" size={15} />
        <span className="doc-title">Preview</span>
        <span className="doc-actions">
          {info && (
            <>
              <button className="icon-btn tiny" title="Reload" aria-label="Reload preview" onClick={reload} disabled={!src}>
                <Icon name="refresh" size={15} />
              </button>
              <a className="icon-btn tiny" href={info.url} target="_blank" rel="noopener" title={`Open ${info.url} on that machine`} aria-label="Open on that machine">
                <Icon name="external" size={15} />
              </a>
              <button className="icon-btn tiny" title="Stop" aria-label="Stop preview" onClick={() => void stop()} disabled={busy === "stop"}>
                <Icon name="stop" size={14} />
              </button>
            </>
          )}
          <button className="icon-btn tiny" title="Close" aria-label="Close preview" onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </span>
      </div>

      {body}
    </aside>
  );
}

/** The preview that can't be drawn says so in its own place; the session goes on (guard.tsx). */
export function PreviewPanel(props: Parameters<typeof PreviewPanelDrawn>[0]) {
  return (
    <PanelGuard where="preview" title="The preview couldn't be shown" reset={`${props.sid ?? ""}:${props.cwd ?? ""}:${props.work ? 1 : 0}`}>
      <PreviewPanelDrawn {...props} />
    </PanelGuard>
  );
}

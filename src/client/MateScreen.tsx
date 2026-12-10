/**
 * A crew mate's screen (Arun, 2026-11-30, the crew powers: "4 · A screen you can watch"): the page it works on in Friday's browser,
 * live beside its chat, with its pointer where it acts, the steps it has taken, and Pause, Take over and Hand back. A sign-in it
 * reaches comes to the person as a card in the chat (SignInCard).
 *
 * The page is a webview of its own for each mate (ScreenHost), drawn once at the window's root and kept for as long as the window is
 * open: placed over the screen's tab when that shows (MateScreenPane's slot), kept out of sight otherwise, so the mate goes on working
 * on the same page whichever page the person is on, and the tab shows it as it is, never loaded again. Moving a webview in the page
 * would load it again; placing it doesn't.
 *
 * Desktop only (screen-store.ts screensOn): the web has no such page, and nothing here is drawn there.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { ScreenView } from "../browser-screen.js";
import { browserSteps, liveWords, type ScreenStep } from "../browser-steps.js";
import type { SessionEvent } from "../types.js";
import { Icon } from "./icons.js";
import { screenHeld, screenKey, screenMoved, screenViews, setScreenSlot, showScreen, useScreenRec, useScreens, useScreenSlot, type ScreenRec } from "./screen-store.js";
import { mateOn } from "./Teammates.js";
import { colourOf } from "./work-kit.js";
import "./work-artifacts.css";
import "./work-embeds.css";
import "./mate-screen.css";

type WebviewEl = HTMLElement & { getWebContentsId?(): number; loadURL?(u: string): Promise<void>; goBack?(): void; goForward?(): void; canGoBack?(): boolean; canGoForward?(): boolean };
type ViewEvent = Event & { url?: string; isMainFrame?: boolean; title?: string };

// ── The server's side: who holds each page ─────────────────────────────────────────────────────────────────────────────────────

const path = (sid: string, invite: string) => `/api/sessions/${encodeURIComponent(sid)}/screen?invite=${encodeURIComponent(invite)}`;

/** Each mate's screen as the server holds it, asked every `every` ms while wanted (0: once). */
function useScreenServer(sid: string, invite: string, every = 0): { lanes: Record<string, ScreenView>; reload: () => void } {
  const [lanes, setLanes] = useState<Record<string, ScreenView>>({});
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const round = async () => {
      const r = await fetch(path(sid, invite)).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as { lanes?: Record<string, ScreenView> } | null) : null;
      if (live && j?.lanes) setLanes((was) => (JSON.stringify(was) === JSON.stringify(j.lanes) ? was : j.lanes!));
      if (live && every) t = setTimeout(() => void round(), document.hidden ? every * 4 : every);
    };
    void round();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [sid, invite, every, n]);
  return { lanes, reload: () => setN((x) => x + 1) };
}

/** One of the person's buttons on a mate's screen, or a sign-in card's. */
async function screenAct(sid: string, invite: string, lane: string, act: "pause" | "resume" | "take" | "give" | "signin" | "skip"): Promise<{ ok: true; lanes: Record<string, ScreenView> } | { ok: false; error: string }> {
  const r = await fetch(path(sid, invite), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lane, act }) }).catch(() => null);
  if (!r) return { ok: false, error: "Couldn't reach Friday." };
  const j = (await r.json().catch(() => ({}))) as { lanes?: Record<string, ScreenView>; error?: string };
  return r.ok ? { ok: true, lanes: j.lanes ?? {} } : { ok: false, error: j.error ?? "That didn't work." };
}

/** A screen's size while it is out of sight: a laptop's page, so what the mate reads lays out as it would on screen. */
const AWAY = { width: 1100, height: 760 };

/** Every mate's screen, at the window's root (screen-store.tsx ScreenHostGate). */
export function ScreenHost() {
  const all = useScreens();
  return createPortal(
    <div className="msh-layer">
      {all.map((r) => (
        <Hosted key={r.key} r={r} />
      ))}
    </div>,
    document.body,
  );
}

function Hosted({ r }: { r: ScreenRec }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<WebviewEl | null>(null);
  const slot = useScreenSlot(r.key);
  const [size, setSize] = useState(AWAY);
  // Over its slot while that shows, followed a frame at a time (the panel is dragged, split, scrolled); out of sight otherwise, at
  // the size it last had, still drawing.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const away = () => {
      el.style.transform = "translate(-30000px, 0)";
      el.dataset.on = "";
    };
    if (!slot) return away();
    let raf = 0;
    let last = "";
    const place = () => {
      const b = slot.getBoundingClientRect();
      if (!slot.isConnected || b.width < 2 || b.height < 2) away();
      else {
        const now = `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${Math.round(b.height)}`;
        if (now !== last) {
          last = now;
          el.style.transform = `translate(${Math.round(b.left)}px, ${Math.round(b.top)}px)`;
          el.style.width = `${Math.round(b.width)}px`;
          el.style.height = `${Math.round(b.height)}px`;
          el.style.borderRadius = getComputedStyle(slot).borderRadius;
          el.dataset.on = "1";
          setSize({ width: Math.round(b.width), height: Math.round(b.height) });
        }
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => (cancelAnimationFrame(raf), away());
  }, [slot]);
  // Told to the desktop app as its page once it is drawn, and closed with it.
  useEffect(() => {
    const b = window.fridayDesktop?.browser;
    return () => {
      b?.screen?.(r.sid, r.lane, 0);
      screenViews.delete(r.key);
    };
  }, [r.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const wire = (el: WebviewEl | null) => {
    if (!el || view.current === el) return;
    view.current = el;
    screenViews.set(r.key, el);
    el.addEventListener("dom-ready", () => {
      const id = el.getWebContentsId?.();
      if (id) window.fridayDesktop?.browser?.screen?.(r.sid, r.lane, id);
    });
    el.addEventListener("did-navigate", (e: ViewEvent) => screenMoved(r.key, { url: e.url ?? "" }));
    el.addEventListener("did-navigate-in-page", (e: ViewEvent) => e.isMainFrame && screenMoved(r.key, { url: e.url ?? "" }));
    el.addEventListener("page-title-updated", (e: ViewEvent) => screenMoved(r.key, { title: e.title ?? "" }));
  };
  const yours = r.hold === "person";
  // Its pointer stays where it last acted a moment after, then goes: a mate reading has no one place on the page.
  const [, redraw] = useState(0);
  useEffect(() => {
    if (r.busy) return;
    const t = setTimeout(() => redraw((n) => n + 1), 2600);
    return () => clearTimeout(t);
  }, [r.busy, r.at]);
  const p = r.point && (r.busy || Date.now() - r.at < 2500) && !yours ? r.point : null;
  const words = liveWords(r.action ?? "", { label: r.label ?? "", url: r.url });
  const flip = p ? p.x > size.width - 260 : false;
  return (
    <div className={`msh-box${yours ? " is-yours" : ""}`} ref={box} style={{ width: AWAY.width, height: AWAY.height, ["--who" as string]: colourOf(r.lane) } as CSSProperties} data-screen={r.key}>
      <webview ref={wire as (el: HTMLElement | null) => void} className="msh-view" src={r.first} partition="persist:preview" />
      {/* While the mate drives, the page is its: the person watches and takes over to use it. */}
      {!yours && <div className="msh-shield" aria-hidden="true" />}
      {p && p.w > 0 && p.h > 0 && p.left !== undefined && p.top !== undefined && <span className="msh-mark" style={{ left: p.left - 3, top: p.top - 3, width: p.w + 6, height: p.h + 6 }} aria-hidden="true" />}
      {p && (
        <div className={`art-cur msh-cur${r.busy ? " live" : ""}`} aria-hidden="true">
          <span className={`art-ptr${flip ? " msh-flip" : ""}`} style={{ left: p.x, top: p.y }}>
            <svg viewBox="0 0 14 16" width="14" height="16">
              <path d="M1 1l11 6.5-5 1.2L4.6 14z" fill="#111" stroke="#fff" strokeWidth="1.2" />
            </svg>
            <span className="art-flag">
              <b>{mateOn(r.lane)?.name ?? "Mate"}</b>
              <small>{words}</small>
              {r.action === "type" && r.text && (
                <em>
                  {r.text.slice(-70)}
                  {r.busy && <i className="art-caret" />}
                </em>
              )}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

// ── The tab beside its chat ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The screen's tab: its page (drawn by ScreenHost over the slot here), its address, its steps, and the person's buttons. */
export function MateScreenPane({ sid, invite, lane, events, headSlot, shown }: { sid: string; invite: string; lane: string; events: readonly SessionEvent[]; headSlot: HTMLElement | null; shown: boolean }) {
  const key = screenKey(sid, lane);
  const rec = useScreenRec(sid, lane);
  const { lanes, reload } = useScreenServer(sid, invite, shown ? 1500 : 0);
  const view: ScreenView = lanes[lane] ?? {};
  const [hold, setHold] = useState<ScreenView["hold"]>(undefined);
  const [busy, setBusy] = useState(false);
  const pressing = useRef(false);
  const [said, setSaid] = useState("");
  // What the server says when it changes, unless a press of the person's is on its way. Not on the press's own end: the poll
  // from before it still held the old word, so Resume turned back into Pause for a moment and a click then paused again.
  useEffect(() => void (!pressing.current && setHold(view.hold)), [view.hold]);
  useEffect(() => screenHeld(key, hold), [key, hold]);
  const m = mateOn(lane);
  const name = m?.name ?? "It";
  const steps = useMemo(() => browserSteps(events, lane), [events, events.length, lane]); // eslint-disable-line react-hooks/exhaustive-deps
  const yours = hold === "person";
  const press = async (act: "pause" | "resume" | "take" | "give") => {
    setBusy(true);
    pressing.current = true;
    setSaid("");
    setHold(act === "take" ? "person" : act === "pause" ? "paused" : undefined);
    const r = await screenAct(sid, invite, lane, act).finally(() => void (pressing.current = false));
    setBusy(false);
    if (!r.ok) return (setSaid(r.error), reload());
    setHold(r.lanes[lane]?.hold);
  };
  // The slot ScreenHost draws the page over.
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!shown || !rec) return;
    setScreenSlot(key, slot.current);
    return () => setScreenSlot(key, null);
  }, [key, shown, !!rec]); // eslint-disable-line react-hooks/exhaustive-deps
  const actions = (
    <div className="ms-acts">
      {yours ? (
        <button type="button" className="btn small primary" disabled={busy} onClick={() => void press("give")} title={`${name} carries on from where the page is now`}>
          Hand back
        </button>
      ) : (
        <>
          <button type="button" className="btn small ghost" disabled={busy || !rec} onClick={() => void press(hold === "paused" ? "resume" : "pause")}>
            {hold === "paused" ? "Resume" : "Pause"}
          </button>
          <button type="button" className="btn small primary" disabled={busy || !rec} onClick={() => void press("take")} title={`The page and the mouse are yours; ${name} waits`}>
            Take over
          </button>
        </>
      )}
    </div>
  );
  const url = rec?.url ?? "";
  return (
    <section className="ms" aria-label={`${name}'s screen`} style={{ ["--who" as string]: colourOf(lane) } as CSSProperties}>
      {headSlot && createPortal(actions, headSlot)}
      {!headSlot && <div className="ms-top">{actions}</div>}
      <div className="ms-card">
        <div className="ms-scr">
          <Bar k={key} url={url} yours={yours} />
          <div className={`ms-page${rec ? "" : " is-empty"}`} ref={slot}>
            {!rec && (
              <div className="ms-empty">
                <Icon name="webBrowser" size={18} />
                <p>When {name} browses, the page shows here.</p>
              </div>
            )}
          </div>
          {(yours || hold === "paused" || said) && (
            <p className={`ms-note${said ? " is-err" : ""}`} role="status">
              {said || (yours ? `The page is yours. ${name} waits until you hand it back.` : `Paused. ${name} waits until you resume.`)}
            </p>
          )}
        </div>
        <Steps steps={steps} name={name} paused={hold === "paused"} yours={yours} waiting={!!view.waiting} />
      </div>
    </section>
  );
}

/** The address, read-only while the mate drives; yours to change, with Back and Forward, once you have the page. */
function Bar({ k, url, yours }: { k: string; url: string; yours: boolean }) {
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => setTyped(null), [url, yours]);
  const v = screenViews.get(k);
  const go = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const u = /^[a-z][\w+.-]*:\/\//i.test(t) ? t : `https://${t}`;
    if (!/^https?:\/\//i.test(u)) return;
    void v?.loadURL?.(u).catch(() => {});
    setTyped(null);
  };
  const shownUrl = url.replace(/^https?:\/\//, "");
  return (
    <div className="ms-bar">
      <button type="button" className="icon-btn tiny" aria-label="Back" title="Back" disabled={!yours} onClick={() => v?.goBack?.()}>
        <Icon name="navBack" size={14} />
      </button>
      <button type="button" className="icon-btn tiny" aria-label="Forward" title="Forward" disabled={!yours} onClick={() => v?.goForward?.()}>
        <Icon name="navForward" size={14} />
      </button>
      <label className={`ms-url${yours ? " is-yours" : ""}`}>
        <Icon name={url.startsWith("https:") ? "shield" : "globe"} size={12} />
        <input
          aria-label="Address"
          value={typed ?? (yours ? url : shownUrl)}
          readOnly={!yours}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") go((e.target as HTMLInputElement).value);
            if (e.key === "Escape") setTyped(null);
          }}
        />
      </label>
      <span className="ms-meta">Friday's browser</span>
    </div>
  );
}

const MARK: Record<ScreenStep["state"], string> = { done: "✓", now: "", failed: "!", needs: "!" };

/** What it did on the page, in plain words, the step under way last. */
function Steps({ steps, name, paused, yours, waiting }: { steps: ScreenStep[]; name: string; paused: boolean; yours: boolean; waiting: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const l = list.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [steps.length]);
  return (
    <aside className="ms-steps" aria-label="Steps">
      <div className="ms-steps-h">
        <span>Steps</span>
        {steps.length > 0 && <span className="ms-steps-n">{steps.length}</span>}
      </div>
      {steps.length ? (
        <ol ref={list}>
          {steps.map((s) => {
            const held = s.state === "now" && (yours || paused) && waiting;
            return (
              <li key={s.id} className={`ms-step is-${held ? "held" : s.state}`}>
                <span className="ms-k" aria-hidden="true">
                  {MARK[s.state]}
                </span>
                <div>
                  <b>{held ? (yours ? "Waiting while you have the page" : "Waiting while paused") : s.words}</b>
                  {s.detail && !held && <span>{s.detail}</span>}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="ms-steps-none">{name}'s steps show here as it takes them.</p>
      )}
    </aside>
  );
}

// ── A sign-in, in the chat ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * "Ivy needs you to sign in to x.com", under the reply that reached it: Open the sign-in shows its screen with the page yours, and
 * Hand back there tells it you're in; Skip this step tells it to go on without. Never a password typed by the mate.
 */
export function SignInCard({ sid, invite, lane, host, at }: { sid: string; invite: string; lane: string; host: string; /** When it asked: a later ask of the same site is its own card's. */ at: number }) {
  // Asked once, then again only while it waits on you: a card from long ago asks nothing.
  const [poll, setPoll] = useState(false);
  const { lanes, reload } = useScreenServer(sid, invite, poll ? 2500 : 0);
  const s = lanes[lane]?.signin;
  const mine = s && s.host === host && Math.abs(s.at - at) < 15_000 ? s : null;
  const open = !!mine && (mine.state === "asked" || mine.state === "open");
  useEffect(() => setPoll(open), [open]);
  const [said, setSaid] = useState("");
  const name = mateOn(lane)?.name ?? "It";
  const act = async (a: "signin" | "skip") => {
    setSaid("");
    const r = await screenAct(sid, invite, lane, a);
    if (!r.ok) return setSaid(r.error);
    reload();
    if (a === "signin") showScreen(sid, lane);
  };
  const letter = (host.replace(/^www\./, "")[0] ?? "?").toUpperCase();
  return (
    <div className="art-embeds">
      <div className="art-embed ms-signin" role="group" aria-label={`Sign in to ${host}`}>
        <div className="emb-head">
          <span className="ms-site" aria-hidden="true">
            {letter}
          </span>
          <b>Sign in to {host}</b>
          <span className="art-sp" />
          {open ? <span className="art-badge amber">Needs you</span> : mine?.state === "signed" ? <span className="art-badge green">Signed in</span> : mine?.state === "skipped" ? <span className="emb-sub">Skipped</span> : null}
        </div>
        {open && (
          <p className="ms-signin-body">
            {mine!.state === "open" ? `The page is yours on ${name}'s screen. Sign in there, then press Hand back and ${name} carries on.` : `For its next step ${name} needs you signed in. ${name} waits here and carries on once you've signed in. It never types your password.`}
          </p>
        )}
        {open && (
          <div className="emb-foot">
            <span className="art-sp" />
            {mine!.state === "asked" && (
              <button type="button" className="btn small ghost" onClick={() => void act("skip")}>
                Skip this step
              </button>
            )}
            <button type="button" className="btn small primary" onClick={() => (mine!.state === "open" ? showScreen(sid, lane) : void act("signin"))}>
              {mine!.state === "open" ? "Show the screen" : "Open the sign-in"}
            </button>
          </div>
        )}
        {said && <p className="emb-said">{said}</p>}
      </div>
    </div>
  );
}

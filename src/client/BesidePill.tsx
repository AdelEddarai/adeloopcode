import { useCallback, useEffect, useRef, useState } from "react";
import { answered, readCard, type FailKind } from "../beside.js";
import type { SessionEvent } from "../types.js";
import { useAttention } from "./Attention.js";
import { api } from "./api.js";
import { loadBeside, saveBeside, type BesideSettings } from "./beside-settings.js";
import { FridayMark, Icon } from "./icons.js";
import { md } from "./markdown.js";
import { loadRecents, type Identity, type RecentSession } from "./storage.js";
import { Face, useTeam } from "./Teammates.js";
import "./quick-start.css";

/**
 * Friday beside you's corner window (spec 23, phase 2; desktop-beside.ts): what is worth seeing while you work in another app,
 * newest on top, each its own small card. A crew mate's task from the ⌘⇧Space box, working and then its answer, with a reply line
 * (Arun, 2026-12-08: "the responses… can happen in the side card thing… but also with the option to open in friday"); a thread that
 * finished or needs you, with Open; a command that failed in Terminal or iTerm, with Fix it and Why?. Its page stays loaded while
 * Friday runs: it reads how threads stand (useAttention, quiet here), tells the window what finished or waits, and keeps the menu
 * bar's mark and count right (the menu bar's own panel is gone: Arun, 2026-12-08, "we should get rid of this then").
 */

type Item =
  | { id: string; kind: "mate"; sid: string; invite: string; lane: string; mate: string; task: string; after: number; at: number }
  | { id: string; kind: "thread"; sid: string; invite: string; title: string; line: string; state: "working" | "done" | "needs"; lane?: string; at: number }
  | { id: string; kind: "noticed"; app: string; title: string; line: string; fail: FailKind; at: number }
  | { id: string; kind: "habit"; fail: FailKind; title: string; at: number };

type PillApi = {
  list: () => Promise<unknown[]>;
  onItems: (fn: (items: unknown[]) => void) => () => void;
  size: (h: number) => void;
  dismiss: (id: string) => void;
  open: (sid: string, invite?: string, lane?: string) => void;
  act: (id: string, how: "fix" | "why") => void;
  state: (working: number, needs: number) => void;
  config: (c: { on: boolean; notice: boolean; clip: boolean; never: string[]; habits: Record<string, string>; quiet?: { from: string; to: string }; pausedUntil?: number }) => void;
  ask: (fail: FailKind) => void;
  onPause: (fn: (until: number) => void) => () => void;
  focus: () => void;
  mode?: () => Promise<unknown>;
  onMode?: (fn: (m: unknown) => void) => () => void;
  hover?: (on: boolean, now?: boolean) => void;
  box?: () => void;
  capture?: (on: boolean) => void;
};
/** Where the window sits (desktop-beside.ts): the corner, or an island at the notch or above the Dock or taskbar, open or at rest. */
type Mode = { place: "notch" | "dock" | "corner"; open: boolean; band: number; gap: boolean; platform: string; stage: boolean; align: "center" | "left" | "right"; pad: number };
const CORNER: Mode = { place: "corner", open: true, band: 0, gap: false, platform: "", stage: false, align: "center", pad: 0 };
const pillApi = (): PillApi | undefined => (window as unknown as { fridayDesktop?: { beside?: PillApi } }).fridayDesktop?.beside;

/** Settings › Beside you as the window needs them. */
const configOf = (b: BesideSettings) => ({ on: b.on, notice: b.notice, clip: b.clip, never: b.never, habits: b.habits, ...(b.quiet ? { quiet: b.quiet } : {}), ...(b.pausedUntil ? { pausedUntil: b.pausedUntil } : {}), ...(b.place ? { place: b.place } : {}) });

export function BesidePillRoot() {
  const [identity, setIdentity] = useState<Identity>({ id: "", name: "" });
  useEffect(() => {
    document.documentElement.classList.add("quick-view");
    void fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { user?: { id: string; name: string } } | null) => b?.user && setIdentity({ id: b.user.id, name: b.user.name }))
      .catch(() => {});
  }, []);
  return identity.id ? <BesidePill identity={identity} /> : null;
}

function BesidePill({ identity }: { identity: Identity }) {
  const p = pillApi();
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    void p?.list().then((x) => setItems(x as Item[]));
    return p?.onItems((x) => setItems(x as Item[]));
  }, [p]);

  // Where it sits, and open or at rest (the main side decides: the mouse on it, or news).
  const [mode, setMode] = useState<Mode>(CORNER);
  useEffect(() => {
    const take = (m: unknown) => {
      const v = m as Partial<Mode> | null;
      if (v && (v.place === "notch" || v.place === "dock" || v.place === "corner")) setMode({ place: v.place, open: v.open !== false, band: Number(v.band) || 0, gap: v.gap === true, platform: String(v.platform ?? ""), stage: v.stage === true, align: v.align === "left" || v.align === "right" ? v.align : "center", pad: Number(v.pad) || 0 });
    };
    void p?.mode?.().then(take);
    return p?.onMode?.(take);
  }, [p]);
  const [pausedUntil, setPausedUntil] = useState(() => loadBeside().pausedUntil ?? 0);

  // Settings › Beside you live in this origin's storage: the window is told them now and whenever they change.
  useEffect(() => {
    const say = () => {
      const b = loadBeside();
      setPausedUntil(b.pausedUntil ?? 0);
      p?.config(configOf(b));
    };
    say();
    const on = (e: StorageEvent) => e.key === "friday.beside" && say();
    addEventListener("storage", on);
    // Paused or resumed from the menu bar: kept with the other settings, so Settings › Beside you says it too.
    const off = p?.onPause((until) => {
      saveBeside({ pausedUntil: until > Date.now() ? until : undefined });
      say();
    });
    return () => {
      removeEventListener("storage", on);
      off?.();
    };
  }, [p]);

  // How you answer what it offers teaches it (beside.ts answered): five Fix its of one kind in a row and it asks to just do that
  // kind; three dismissals in a row and it stops offering it. Why? teaches nothing.
  const learn = (fail: FailKind, how: "accept" | "dismiss") => {
    const b = loadBeside();
    const r = answered(b.counts[fail], how);
    saveBeside({ counts: { ...b.counts, [fail]: r.count }, ...(r.never ? { habits: { ...b.habits, [fail]: "never" } } : {}) });
    if (r.ask) p?.ask(fail);
    p?.config(configOf(loadBeside()));
  };
  const justDo = (fail: FailKind) => {
    const b = loadBeside();
    saveBeside({ habits: { ...b.habits, [fail]: "do" } });
    p?.config(configOf(loadBeside()));
  };

  // How threads stand (Attention.tsx tells the window what finished or waits from here), and the menu bar's mark from the same.
  const [recents, setRecents] = useState<RecentSession[]>(loadRecents);
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === "mpa.sessions" && setRecents(loadRecents());
    addEventListener("storage", on);
    return () => removeEventListener("storage", on);
  }, []);
  const a = useAttention(identity, recents);
  const working = [...a.working.keys()].filter((sid) => !a.needSids.has(sid)).length;
  const needs = a.needs.length;
  useEffect(() => void p?.state(working, needs), [p, working, needs]);

  // As tall as its cards: the window follows.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || !p) return;
    const ro = new ResizeObserver(() => p.size(Math.ceil(el.getBoundingClientRect().height) + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, [p]);

  const dismiss = (id: string) => (p ? p.dismiss(id) : setItems((all) => all.filter((x) => x.id !== id)));
  const isle = mode.place !== "corner";
  // The mouse on the island opens it; leaving rests it, unless you're typing in it (a reply line). Esc rests it now.
  const enter = () => {
    p?.capture?.(true);
    p?.hover?.(true);
  };
  const leave = (e: React.MouseEvent) => {
    if ((e.currentTarget as HTMLElement).contains(document.activeElement) && document.activeElement?.tagName === "INPUT") return;
    p?.capture?.(false);
    p?.hover?.(false);
  };
  // The open island's height: its contents' own, measured even at rest so it opens straight to it.
  const openLayer = useRef<HTMLDivElement>(null);
  const [openH, setOpenH] = useState(0);
  useEffect(() => {
    const el = openLayer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setOpenH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode.stage, mode.place]);
  useEffect(() => {
    if (!isle) return;
    const on = (e: KeyboardEvent) => e.key === "Escape" && p?.hover?.(false, true);
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [isle, p]);
  const paused = pausedUntil > Date.now();
  const rows = items.map((it) =>
        it.kind === "mate" ? (
          <MateRow key={it.id} identity={identity} item={it} api={p} onDismiss={() => dismiss(it.id)} />
        ) : it.kind === "habit" ? (
          <section key={it.id} className="bc bp-row bp-ask" aria-label={it.title}>
            <span className="bp-mark" aria-hidden="true">
              <FridayMark size={14} />
            </span>
            <div className="bp-text">
              <b>{it.title}</b>
              <span className="bp-line">On its own branch. You still merge it.</span>
            </div>
            <button type="button" className="bc-open" onClick={() => (justDo(it.fail), dismiss(it.id))}>
              Yes
            </button>
            <button type="button" className="bc-open quiet" onClick={() => dismiss(it.id)}>
              Not now
            </button>
          </section>
        ) : it.kind === "thread" ? (
          <section key={it.id} className="bc bp-row" aria-label={it.title}>
            <span className={`bp-mark ${it.state}`} aria-hidden="true">
              <FridayMark size={14} />
            </span>
            <div className="bp-text">
              <b>{it.title}</b>
              <span className={`bp-line ${it.state}`}>{it.line}</span>
            </div>
            <button type="button" className="bc-open" onClick={() => p?.open(it.sid, it.invite, it.lane)}>
              {it.state === "needs" ? "Answer" : "Open"}
            </button>
            <button type="button" className="bc-x" aria-label="Put it away" onClick={() => dismiss(it.id)}>
              <Icon name="x" size={13} />
            </button>
          </section>
        ) : (
          <section key={it.id} className="bc bp-row bp-noticed" aria-label={it.title}>
            <span className="bp-mark failed" aria-hidden="true">
              <Icon name="terminal" size={14} />
            </span>
            <div className="bp-text">
              <b>{it.title}</b>
              <span className="bp-line mono" title={it.line}>
                {it.line}
              </span>
            </div>
            {it.fail === "trace" ? (
              <>
                <button type="button" className="bc-open" onClick={() => (learn(it.fail, "accept"), p?.act(it.id, "why"))}>
                  Explain
                </button>
                <button type="button" className="bc-open quiet" onClick={() => (learn(it.fail, "accept"), p?.act(it.id, "fix"))}>
                  Fix it
                </button>
              </>
            ) : (
              <>
                <button type="button" className="bc-open" onClick={() => (learn(it.fail, "accept"), p?.act(it.id, "fix"))}>
                  Fix it
                </button>
                <button type="button" className="bc-open quiet" onClick={() => p?.act(it.id, "why")}>
                  Why?
                </button>
              </>
            )}
            <button type="button" className="bc-x" aria-label="Put it away" onClick={() => (learn(it.fail, "dismiss"), dismiss(it.id))}>
              <Icon name="x" size={13} />
            </button>
          </section>
        ),
      );
  if (!isle)
    return (
      <div ref={root} className="bp" aria-label="Friday beside you">
        {rows}
      </div>
    );
  // The island: at rest, Friday's face and how things stand; open, the same at its top and the rows under it.
  // In the menu bar (a Mac): the head is the menu bar's height; with a real notch the face and counts sit either side of it.
  const notch = mode.place === "notch" && mode.band > 0;
  const gap = notch && mode.gap;
  const face = (
    <button type="button" className="isle-face" aria-label="Ask Friday (⌘⇧Space)" title="Ask Friday" onClick={() => p?.box?.()}>
      <FridayMark size={notch ? 14 : 17} />
    </button>
  );
  // At rest, a dot in the colour of the newest thing waiting in it (failed, needs you, done), so it says there's something to see.
  const top = items[0];
  const tone = !top ? "" : top.kind === "noticed" ? "failed" : top.kind === "thread" ? top.state : top.kind === "habit" ? "needs" : "working";
  const counts = <IsleCounts working={working} needs={needs} paused={paused} news={mode.open ? "" : tone} waiting={items.length} />;
  const body = (
    <div className="isle-body">
      {rows.length ? (
        rows
      ) : (
        <div className="isle-empty">
          <span>{paused ? "Paused. What comes in waits for you." : needs ? `${needs === 1 ? "A thread needs" : `${needs} threads need`} you in Friday.` : working ? `${working === 1 ? "One thread is" : `${working} threads are`} working.` : "Nothing needs you."}</span>
          <button type="button" className="bc-open" onClick={() => p?.box?.()}>
            Ask Friday <kbd>{mode.platform === "darwin" ? "⌘⇧Space" : "Ctrl+Shift+Space"}</kbd>
          </button>
        </div>
      )}
    </div>
  );
  const cls = `isle isle-${mode.place}${notch ? " notched" : ""}${gap ? " gap" : ""}${mode.open ? " open" : " rest"}${mode.platform === "win32" ? " win" : ""}`;
  if (mode.stage) {
    // One window that keeps its size; the island in it is one shape that grows from its rest size to its open size and back, its
    // rest face and its open list crossfading inside it.
    const restW = mode.place === "dock" ? 210 : gap ? 340 : mode.platform === "darwin" ? 260 : 340;
    const restH = mode.place === "dock" ? 40 : mode.band || 32;
    const maxH = (typeof innerHeight === "number" ? innerHeight : 600) - mode.pad - 4;
    const w = mode.open ? 440 : restW;
    const h = mode.open ? Math.max(restH, Math.min(openH || restH, maxH)) : restH;
    return (
      <div ref={root} className={`isle-stage at-${mode.place} align-${mode.align}`} style={{ "--pad": `${mode.pad}px`, "--band": `${mode.band}px`, "--rest-w": `${restW}px`, "--rest-h": `${restH}px`, "--open-head": `${notch ? Math.max(mode.band, 32) : 40}px`, "--max-h": `${maxH}px` } as React.CSSProperties}>
        <div className={`bp ${cls}`} style={{ width: w, height: h }} aria-label="Friday beside you" onMouseEnter={enter} onMouseLeave={leave}>
          <div className="isle-layer isle-rest-l" aria-hidden={mode.open} inert={mode.open || undefined}>
            <div className="isle-head">
              {face}
              {gap && <span className="isle-gap" aria-hidden="true" />}
              {!gap && <IsleLine items={items} working={working} needs={needs} paused={paused} />}
              <IsleCounts working={working} needs={needs} paused={paused} news={tone} waiting={items.length} />
            </div>
          </div>
          <div ref={openLayer} className="isle-layer isle-open-l" aria-hidden={!mode.open} inert={!mode.open || undefined}>
            <div className="isle-head">
              <button type="button" className="isle-face" aria-label="Ask Friday (⌘⇧Space)" title="Ask Friday" tabIndex={mode.open ? 0 : -1} onClick={() => p?.box?.()}>
                <FridayMark size={notch ? 14 : 17} />
              </button>
              {gap ? <span className="isle-gap" aria-hidden="true" /> : <b className="isle-name">Friday</b>}
              <IsleCounts working={working} needs={needs} paused={paused} news="" waiting={items.length} />
            </div>
            {body}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div
      ref={root}
      className={`bp ${cls}`}
      style={notch ? ({ "--band": `${mode.band}px` } as React.CSSProperties) : undefined}
      aria-label="Friday beside you"
      onMouseEnter={() => p?.hover?.(true)}
      onMouseLeave={leave}
    >
      <div className="isle-head">
        {face}
        {mode.open && !gap && <b className="isle-name">Friday</b>}
        {/* The notch itself: nothing can show under it. */}
        {gap && <span className="isle-gap" aria-hidden="true" />}
        {!gap && !mode.open && <IsleLine items={items} working={working} needs={needs} paused={paused} />}
        {counts}
      </div>
      {mode.open && body}
    </div>
  );
}

/** How things stand, small: threads working, threads waiting on you, and a moon while paused. */
function IsleCounts({ working, needs, paused, news, waiting }: { working: number; needs: number; paused: boolean; news: string; waiting: number }) {
  return (
    <span className="isle-counts">
      {news && <span className={`isle-news ${news}`} title={`${waiting} to see`} aria-label={`${waiting} to see`} />}
      {paused && (
        <span className="isle-paused" title="Paused">
          <Icon name="moon" size={12} />
        </span>
      )}
      {working > 0 && (
        <span className="isle-n working" title={`${working} working`}>
          <i aria-hidden="true" />
          {working}
          <span className="sr">working</span>
        </span>
      )}
      {needs > 0 && (
        <span className="isle-n needs" title={`${needs} need${needs === 1 ? "s" : ""} you`}>
          <i aria-hidden="true" />
          {needs}
          <span className="sr">need you</span>
        </span>
      )}
    </span>
  );
}

/** Above the Dock or taskbar at rest: one line, the newest thing, so the island says something without opening. */
function IsleLine({ items, working, needs, paused }: { items: Item[]; working: number; needs: number; paused: boolean }) {
  const top = items[0];
  const text = top ? (top.kind === "mate" ? `${top.mate}: ${top.task}` : top.title) : paused ? "Paused" : needs ? "Needs you" : working ? "Working" : "Friday";
  return <span className="isle-line">{text}</span>;
}

/** A crew mate's task: its step while it works, then its answer, with a reply line and Open in Friday. */
function MateRow({ identity, item, api: p, onDismiss }: { identity: Identity; item: Extract<Item, { kind: "mate" }>; api?: PillApi; onDismiss: () => void }) {
  const { sid, invite, lane } = item;
  const [after, setAfter] = useState(item.after);
  const team = useTeam(identity);
  const mate = team?.teammates.find((m) => m.id === item.mate);
  const name = mate?.name ?? "Your crew mate";

  const [view, setView] = useState<ReturnType<typeof readCard>>({ state: "working", step: "", answer: "" });
  const [asked, setAsked] = useState(item.task);
  const load = useCallback(async () => {
    const got = await api<{ events: SessionEvent[] }>(identity, `/api/sessions/${encodeURIComponent(sid)}/history?invite=${encodeURIComponent(invite)}&lane=${encodeURIComponent(lane)}&limit=60`).catch(() => null);
    if (got) setView(readCard(got.events, after));
  }, [identity, sid, invite, lane, after]);
  // Read often while it works, then now and then (a reply starts it again).
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), view.state === "working" ? 1500 : 6000);
    return () => clearInterval(t);
  }, [load, view.state]);

  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");
  const send = async () => {
    const text = reply.trim();
    if (!text || sending) return;
    setSending(true);
    setErr("");
    try {
      const r = await api<{ seq: number }>(identity, `/api/sessions/${encodeURIComponent(sid)}/instruct?invite=${encodeURIComponent(invite)}`, { method: "POST", body: JSON.stringify({ text, lane }), headers: { "Content-Type": "application/json" } });
      setReply("");
      setAsked(text);
      setAfter(r.seq);
      setView({ state: "working", step: "", answer: "" });
    } catch (e) {
      setErr((e as Error).message || "That didn't send.");
    } finally {
      setSending(false);
    }
  };
  const open = () => (p ? p.open(sid, invite, lane) : location.assign(`/?session=${encodeURIComponent(sid)}&invite=${encodeURIComponent(invite)}&agent=${encodeURIComponent(lane)}`));

  const said = view.state === "working" ? view.step || "Working on it" : view.state === "stopped" ? "Stopped" : "Done";
  return (
    <section className="bc" aria-label={`${name}'s task`}>
      <div className="bc-head">
        {mate ? <Face seed={mate.look ?? mate.name} size={22} status={view.state === "working" ? "working" : "idle"} /> : <span className="bc-face" />}
        <div className="bc-who">
          <b>{name}</b>
          <span className={`bc-state ${view.state}`} aria-live="polite">
            {view.state === "working" && <i className="bc-dot" aria-hidden="true" />}
            {said}
          </span>
        </div>
        <button type="button" className="bc-x" aria-label="Put it away" onClick={onDismiss}>
          <Icon name="x" size={13} />
        </button>
      </div>
      <div className="bc-ask" title={asked}>
        {asked}
      </div>
      {view.answer && <div className="bc-answer md" dangerouslySetInnerHTML={{ __html: md(view.answer.length > 3000 ? `${view.answer.slice(0, 3000)}…` : view.answer) }} />}
      {view.state === "stopped" && view.error && <div className="bc-err">{view.error.slice(0, 200)}</div>}
      <div className="bc-foot">
        <input
          className="bc-reply"
          value={reply}
          placeholder={view.state === "working" ? `Tell ${name} more` : `Reply to ${name}`}
          aria-label={`Reply to ${name}`}
          maxLength={8000}
          onFocus={() => p?.focus()}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") (e.preventDefault(), void send());
          }}
        />
        <button type="button" className="bc-open" onClick={open}>
          Open in Friday
        </button>
      </div>
      {err && (
        <div className="bc-err" role="alert">
          {err}
        </div>
      )}
    </section>
  );
}

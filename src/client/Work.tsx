import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Artifact, ArtifactSummary } from "../artifacts.js";
import { canvasOf, slidesOf, tableOf } from "../artifact-model.js";
import { artifactPresence, refIs, type ArtifactPresence } from "../artifact-presence.js";
import { draws } from "../live-draft.js";
import { runOf, type SessionState } from "../session/projection.js";
import type { ArtifactDraft } from "../step-words.js";
import type { SessionEvent } from "../types.js";
import { actOnArtifact, artifactTick, kindLabel, KIND_WORD, openArtifact, refreshArtifacts, useArtifact, useArtifactList, useOpenArtifact, type ArtifactAct } from "./artifacts-client.js";
import { Icon, type IconName } from "./icons.js";
import { Face } from "./Teammates.js";
import { MenuButton, useConfirm, type MenuItem } from "./ui.js";
import { useLaneStream } from "./useSession.js";
import { boundsOf, linkCurve, sizeOf } from "./canvas-draw.js";
import { CommentsPanel, HistoryPanel } from "./work-side.js";
import { colourOf, copyText, Faces, flagWords, KindSlots, nameOf, seedOf, useEditing, type KindProps } from "./work-kit.js";
import { PageFrame } from "./WorkPanels.js";
import "./work-artifacts.css";
import "./work-v3.css";
import "./crew-plan.css";

/** Shortcuts as this computer writes them. */
export const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Work: what the crew made, beside its chat (Arun, 2026-11-30: "rework the files side panel thing for crews... it should be called
 * work instead"; "instead of just boring and repeating MD files what if they are able to create artifacts instead"). Four kinds,
 * each edited where it is, with no Edit button (Arun, 2026-11-30: "get rid of the edit button the should be able to edit off that
 * bat"): a Doc (a Page, an Email or post, or Slides), a Table (a Grid, Board, Calendar or Chart), a Canvas and an App. Each
 * working mate's pointer sits where it is, saying what it does and typing as it writes; its changes stay in its colour until the
 * person keeps them; notes, questions and edits asked for are in the Comments beside it; every version is in History.
 */

const DocKind = lazy(() => import("./work-doc.js").then((m) => ({ default: m.DocKind })));
const TableKind = lazy(() => import("./work-table.js").then((m) => ({ default: m.TableKind })));
const CanvasKind = lazy(() => import("./work-canvas.js").then((m) => ({ default: m.CanvasKind })));
const AppKind = lazy(() => import("./work-app.js").then((m) => ({ default: m.AppKind })));
const NewInWork = lazy(() => import("./work-new.js").then((m) => ({ default: m.NewInWork })));
const LiveMaking = lazy(() => import("./work-live.js").then((m) => ({ default: m.LiveMaking })));
const LiveChange = lazy(() => import("./work-live.js").then((m) => ({ default: m.LiveChange })));

const KIND_ICON: Record<Artifact["kind"], IconName> = { doc: "file", table: "grid", canvas: "diagram", app: "webBrowser" };

/** The lanes working now. */
function useWorking(state: SessionState): string[] {
  // The page's state is changed in place as events come: worked out each time, kept while the same.
  const key = state.lanes
    .map((l) => l.id)
    .filter((l) => runOf(state, l).status === "running")
    .join(",");
  return useMemo(() => (key ? key.split(",") : []), [key]);
}

/** A lane's stream's artifact draft, heard on its own so the rest of the panel doesn't redraw per letter. */
function DraftOf({ sid, lane, onDraft }: { sid: string; lane: string; onDraft: (lane: string, d: ArtifactDraft | undefined) => void }) {
  const s = useLaneStream(sid, lane, 120);
  const art = s?.art;
  useEffect(() => onDraft(lane, art), [lane, art, onDraft]);
  return null;
}

/** Every working mate's pointer in the room's artifacts, live. */
export function usePresence(sid: string, state: SessionState, events: readonly SessionEvent[]): { presence: ArtifactPresence[]; listeners: ReactNode } {
  const working = useWorking(state);
  const [drafts, setDrafts] = useState<Record<string, ArtifactDraft | undefined>>({});
  const onDraft = useCallback((lane: string, d: ArtifactDraft | undefined) => setDrafts((was) => (was[lane] === d ? was : { ...was, [lane]: d })), []);
  const presence = useMemo(() => artifactPresence(events, working, drafts), [events, events.length, working, drafts]); // eslint-disable-line react-hooks/exhaustive-deps
  const listeners = working.map((l) => <DraftOf key={l} sid={sid} lane={l} onDraft={onDraft} />);
  return { presence, listeners };
}

// ── Previews ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A small, real preview of an artifact: its words, its first rows or its board, its slide, its canvas, its page working. */
export function ArtThumb({ a, sid, invite, size = "tile" }: { a: Pick<ArtifactSummary, "kind" | "title" | "head" | "id" | "meta">; sid: string; invite: string; size?: "tile" | "chip" | "big" }) {
  const meta = a.meta ?? {};
  if (size === "chip")
    return (
      <span className={`art-thumb is-chip art-thumb-${a.kind}`} aria-hidden="true">
        <Icon name={a.kind === "doc" && meta.format === "email" ? "mail" : a.kind === "doc" && meta.format === "slides" ? "play" : a.kind === "table" && meta.view === "board" ? "kanban" : a.kind === "table" && meta.view === "chart" ? "chart" : KIND_ICON[a.kind]} size={15} />
      </span>
    );
  if (a.kind === "app")
    return (
      <span className={`art-thumb art-thumb-app is-${size}`} aria-hidden="true">
        <PageFrame html={a.head} sid={sid} invite={invite} file={{ root: 0, path: `${a.id}.html` }} noFolder className="art-thumb-frame" />
      </span>
    );
  if (a.kind === "canvas") {
    // Its cards and the curves between them, as the canvas draws them (canvas-draw.tsx), small.
    const c = canvasOf(a.head);
    const items = c?.items.slice(0, 40) ?? [];
    const b = boundsOf(items) ?? { minX: 0, minY: 0, maxX: 300, maxY: 200 };
    const byId = new Map(items.map((i) => [i.id, i]));
    return (
      <span className={`art-thumb art-thumb-canvas is-${size}`} aria-hidden="true">
        <svg viewBox={`${b.minX - 30} ${b.minY - 30} ${b.maxX - b.minX + 60} ${b.maxY - b.minY + 60}`} preserveAspectRatio="xMidYMid meet">
          {(c?.links ?? []).map((l, k) => {
            const x = byId.get(l.from);
            const y = byId.get(l.to);
            return x && y ? <path key={k} d={linkCurve(x, y).path} className="th-link" vectorEffect="non-scaling-stroke" /> : null;
          })}
          {items.map((i) => {
            const [w, h] = sizeOf(i);
            return <rect key={i.id} x={i.x} y={i.y} width={w} height={h} rx={i.type === "shape" && i.shape === "ellipse" ? Math.min(w, h) / 2 : i.type === "frame" ? 14 : 10} className={`t-${i.type} c-${i.color ?? "none"}`} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
      </span>
    );
  }
  if (a.kind === "table") {
    const t = tableOf(a.head);
    if (meta.view === "board") {
      const g = Math.max(0, t.cols.findIndex((c) => c === meta.groupBy) >= 0 ? t.cols.findIndex((c) => c === meta.groupBy) : t.cols.findIndex((c) => /status|stage|state/i.test(c)));
      const groups = [...new Set(t.rows.map((r) => r[g] ?? ""))].slice(0, 4);
      return (
        <span className={`art-thumb art-thumb-board is-${size}`} aria-hidden="true">
          {groups.map((x) => (
            <span key={x} className="tb-col">
              <b>{x || "—"}</b>
              {t.rows
                .filter((r) => (r[g] ?? "") === x)
                .slice(0, 3)
                .map((r, i) => (
                  <i key={i}>{r[0]}</i>
                ))}
            </span>
          ))}
        </span>
      );
    }
    const rows = [t.cols, ...t.rows].slice(0, 7).map((r) => r.slice(0, 4));
    return (
      <span className={`art-thumb art-thumb-table is-${size}`} aria-hidden="true">
        <table>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (i ? <td key={j}>{c}</td> : <th key={j}>{c}</th>))}
              </tr>
            ))}
          </tbody>
        </table>
      </span>
    );
  }
  if (meta.format === "slides") {
    const first = slidesOf(a.head)[0]?.body ?? a.title;
    const head = /^#{1,3}\s*(.+)$/m.exec(first)?.[1] ?? a.title;
    const rest = first.replace(/^#{1,3}.*$/m, "").replace(/[#*_>`-]/g, "").trim().split("\n")[0] ?? "";
    return (
      <span className={`art-thumb art-thumb-slides is-${size}`} aria-hidden="true">
        <b>{head}</b>
        {rest && <i>{rest}</i>}
      </span>
    );
  }
  if (meta.format === "email")
    return (
      <span className={`art-thumb art-thumb-email is-${size}`} aria-hidden="true">
        <b>{meta.email?.subject || a.title}</b>
        <small>To {meta.email?.to || "…"}</small>
        <i>{a.head.replace(/[#*_>`]/g, "").replace(/\s+/g, " ").slice(0, 160)}</i>
      </span>
    );
  const lines = a.head
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/[*_`>]/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*[-+]\s+/, "• ").trim())
    .filter(Boolean)
    .slice(0, size === "big" ? 9 : 6);
  return (
    <span className={`art-thumb art-thumb-doc is-${size}`} aria-hidden="true">
      {lines.map((l, i) => (i ? <i key={i}>{l}</i> : <b key={i}>{l}</b>))}
    </span>
  );
}

/** A mate's change to a page or a canvas under way, to draw landed (work-live.tsx LiveChange). */
const changing = (a: Pick<ArtifactSummary, "kind">, here: readonly ArtifactPresence[]) => (a.kind === "app" || a.kind === "canvas" ? here.find((p) => p.live && p.act === "edit" && draws(p.draft)) : undefined);

// ── The panel ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Filter = "all" | Artifact["kind"];

export function WorkShelf({ sid, invite, state, events, lane, files, filesFirst }: { sid: string; invite: string; state: SessionState; events: SessionEvent[]; /** A crew mate's own chat: only what it had a hand in. */ lane?: string | null; /** Its folder's files, one press away. */ files: ReactNode; /** A file was asked for by name: show the files. */ filesFirst?: number }) {
  const all = useArtifactList(sid, invite, events);
  const open = useOpenArtifact(sid);
  const [view, setView] = useState<"list" | "files" | "new">("list");
  const [picked, setFilter] = useState<Filter>("all");
  const { presence, listeners } = usePresence(sid, state, events);
  useEffect(() => {
    if (filesFirst) (setView("files"), openArtifact(sid, null));
  }, [filesFirst, sid]);
  // Back from an open one lands where you were in the list.
  const shelfTop = useRef(0);
  const shelfRef = useCallback((el: HTMLDivElement | null) => void (el && (el.scrollTop = shelfTop.current)), []);
  // ⌘N in the panel: New in Work.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "n" && document.querySelector(".work-shelf")) (e.preventDefault(), openArtifact(sid, null), setView("new"));
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [sid]);
  const mine = useMemo(() => (all ?? []).filter((a) => !lane || a.hands.some((h) => h.lane === lane)), [all, lane]);
  const kinds = useMemo(() => [...new Set(mine.map((a) => a.kind))], [mine]);
  // A kind no longer here (its last one deleted, or another chat's shelf) shows everything, never an empty shelf.
  const filter: Filter = picked !== "all" && !kinds.includes(picked) ? "all" : picked;
  const shown = mine.filter((a) => filter === "all" || a.kind === filter);
  const inUse = (a: ArtifactSummary) => presence.filter((p) => refIs(p.ref, a));
  const live = shown.filter((a) => inUse(a).length);
  const making = presence.filter((p) => p.act === "make" && p.live && !(all ?? []).some((a) => refIs(p.ref, a)) && (!lane || p.lane === lane));
  const rest = shown.filter((a) => !inUse(a).length);

  if (open)
    return (
      <>
        {listeners}
        <ArtifactView key={open} sid={sid} invite={invite} id={open} state={state} events={events} presence={presence} onBack={() => openArtifact(sid, null)} />
      </>
    );
  if (view === "new")
    return (
      <Suspense fallback={<div className="art-view art-wait" aria-busy="true" />}>
        <NewInWork sid={sid} invite={invite} state={state} onBack={() => setView("list")} onMade={(id) => (setView("list"), openArtifact(sid, id))} />
      </Suspense>
    );
  if (view === "files")
    return (
      <div className="work-files">
        <button type="button" className="work-back" onClick={() => setView("list")}>
          <Icon name="navBack" size={14} />
          Work
        </button>
        <div className="work-files-body">{files}</div>
      </div>
    );
  return (
    <div className="work-shelf" data-slot="work" ref={shelfRef} onScroll={(e) => (shelfTop.current = e.currentTarget.scrollTop)}>
      {listeners}
      <div className="work-top">
        {kinds.length > 1 ? (
          <div className="work-seg art-seg" role="tablist" aria-label="Show">
            {(["all", ...(["doc", "table", "canvas", "app"] as const).filter((k) => kinds.includes(k))] as Filter[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
                {k === "all" ? "All" : k === "canvas" ? "Canvases" : `${KIND_WORD[k]}s`}
              </button>
            ))}
          </div>
        ) : (
          <span className="work-top-sp" />
        )}
        <button type="button" className="btn small work-new-btn" onClick={() => setView("new")} title={`New in Work (${MAC ? "⇧⌘N" : "Ctrl+Shift+N"})`}>
          <Icon name="plus" size={13} />
          New
        </button>
      </div>
      {(live.length > 0 || making.length > 0) && (
        <section className="work-sec" aria-label="Being worked on">
          <h4 className="work-h">Being worked on</h4>
          {making.map((p) => (
            <div key={`m-${p.lane}`} className="work-live is-making">
              <MakingPreview p={p} />
              <div className="work-live-meta">
                <Faces lanes={[p.lane]} size={20} />
                <span className="work-live-text">
                  <b>{p.ref}</b>
                  <span className="work-live-line shimmer-text">{nameOf(p.lane)} is making it</span>
                </span>
              </div>
            </div>
          ))}
          {live.map((a) => {
            const here = inUse(a);
            const first = here[0]!;
            return (
              <button key={a.id} type="button" className="work-live" onClick={() => openArtifact(sid, a.id)} aria-label={`Open ${a.title}`}>
                {changing(a, here) ? (
                  <span className="work-live-big is-live">
                    <Suspense fallback={<ArtThumb a={a} sid={sid} invite={invite} size="big" />}>
                      <LiveChange lane={changing(a, here)!.lane} draft={changing(a, here)!.draft!} kind={a.kind} body={a.head} size="big" toggle={false} />
                    </Suspense>
                  </span>
                ) : (
                  <span className="work-live-big">
                    <ArtThumb a={a} sid={sid} invite={invite} size="big" />
                  </span>
                )}
                <span className="work-live-meta">
                  <Faces lanes={here.map((p) => p.lane)} size={20} />
                  <span className="work-live-text">
                    <b>
                      {a.title} <span className="work-kind">· {kindLabel(a)}</span>
                    </b>
                    <span className="work-live-line shimmer-text">
                      {nameOf(first.lane)} {flagWords(first, events).replace(/^./, (c) => c.toLowerCase())}
                      {here.length > 1 ? ` · ${here.length - 1} more` : ""}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </section>
      )}
      {rest.length > 0 && (
        <section className="work-sec" aria-label={live.length ? "Made here" : "Work"}>
          {live.length > 0 && <h4 className="work-h">{lane ? "Made with you" : "Made in this room"}</h4>}
          <div className="work-grid">
            {rest.map((a) => (
              <button key={a.id} type="button" className="work-tile" onClick={() => openArtifact(sid, a.id)} title={a.excerpt}>
                <ArtThumb a={a} sid={sid} invite={invite} />
                <span className="work-tile-foot">
                  {a.last.lane === "you" ? <span className="art-you" style={{ width: 14, height: 14 }} /> : <Face seed={seedOf(a.last.lane)} size={14} label={a.last.name} />}
                  <b>{a.title}</b>
                  {a.changes > 0 ? <span className="work-dot" title="Just changed" /> : <span className="work-kind" title={kindLabel(a)}>{kindLabel(a).split(" · ").pop()}</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {all !== null && !mine.length && !making.length && (
        <div className="work-empty">
          <Icon name="star" size={18} />
          <p>Nothing made yet</p>
          <button type="button" className="btn small" onClick={() => setView("new")}>
            <Icon name="plus" size={13} />
            New in Work
          </button>
        </div>
      )}
      <button type="button" className="work-files-row" onClick={() => setView("files")}>
        <Icon name="folderOpen" size={14} />
        <span>Files</span>
        <span className="work-files-sub">{lane ? "Its folder" : "The folders"}</span>
        <Icon name="chevronRight" size={14} />
      </button>
    </div>
  );
}


// ── One artifact, open ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function ArtifactView({ sid, invite, id, state, events, presence, onBack }: { sid: string; invite: string; id: string; state: SessionState; events: SessionEvent[]; presence: ArtifactPresence[]; onBack: () => void }) {
  const tick = useMemo(() => artifactTick(events), [events, events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const { artifact: a, gone, reload } = useArtifact(sid, invite, id, tick);
  const here = useMemo(() => (a ? presence.filter((p) => refIs(p.ref, a)) : []), [a, presence]);
  const reloadRef = useRef<() => void>(() => {});
  reloadRef.current = reload;
  const onSaved = useCallback(() => (void refreshArtifacts(sid, invite), reloadRef.current()), [sid, invite]);
  const edit = useEditing(sid, invite, a, onSaved);
  const [follow, setFollow] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [side, setSide] = useState<"comments" | "history" | null>(null);
  const [quote, setQuote] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  const [confirm, confirmUI] = useConfirm();
  const more = useRef<(() => MenuItem[]) | null>(null);
  const [slots, setSlots] = useState<{ head: HTMLElement | null; foot: HTMLElement | null; footEnd: HTMLElement | null; more: typeof more }>({ head: null, foot: null, footEnd: null, more });
  const headRef = useCallback((el: HTMLElement | null) => setSlots((s) => (s.head === el ? s : { ...s, head: el })), []);
  const footRef = useCallback((el: HTMLElement | null) => setSlots((s) => (s.foot === el ? s : { ...s, foot: el })), []);
  const footEndRef = useCallback((el: HTMLElement | null) => setSlots((s) => (s.footEnd === el ? s : { ...s, footEnd: el })), []);
  const mates = useMemo(() => state.lanes.map((l) => l.id).filter((l) => l !== "main" && !!nameOf(l, "")), [state.lanes]);
  // A doc with notes on it opens with its Comments beside it.
  const firstOpen = useRef(true);
  useEffect(() => {
    if (!a || !firstOpen.current) return;
    firstOpen.current = false;
    if (a.notes.length && a.kind === "doc" && (a.meta?.format ?? "page") === "page") setSide("comments");
  }, [a]);

  // ⌥⇧⌘H (Ctrl+Alt+Shift+H) opens or closes its History, as More lists it: Google Docs' own for version history. ⌥⌘H was taken
  // on a Mac, where the app menu's Hide Others answers it before the page sees it.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.code !== "KeyH" || !e.altKey || !e.shiftKey || !(MAC ? e.metaKey : e.ctrlKey) || e.getModifierState?.("AltGraph")) return;
      e.preventDefault();
      setSide((s) => (s === "history" ? null : "history"));
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
  const act = useCallback(
    async (what: ArtifactAct, body: Parameters<typeof actOnArtifact>[4] = {}) => {
      if (!a) return false;
      const r = await actOnArtifact(sid, invite, a.id, what, body);
      if (!r.ok) return (setSaid(r.error), false);
      setSaid("");
      if (what === "delete") return (onBack(), true);
      reload();
      return true;
    },
    [a, sid, invite, onBack, reload],
  );
  const ask = useCallback(
    async (lane: string, q: string, words: string, keep = false) => {
      if (!a) return false;
      const r = await actOnArtifact(sid, invite, a.id, "ask", { lane, quote: q, text: words, ...(keep ? { keep: true } : {}) });
      if (!r.ok) return (setSaid(r.error), false);
      setSaid("");
      if (keep) reload();
      dispatchEvent(new CustomEvent("friday:notice", { detail: `Asked ${nameOf(lane)}` }));
      return true;
    },
    [a, sid, invite, reload],
  );
  const setMeta = useCallback(
    async (meta: Record<string, unknown>) => {
      await act("meta", { meta });
    },
    [act],
  );
  const comment = useCallback((q: string) => (setQuote(q), setSide("comments")), []);
  // A panel closed from inside it (its ✕, Escape) gives the keyboard back to what opened it: Comments, or More for History.
  const closeSide = () => {
    const was = side;
    const from = document.activeElement;
    const inPanel = !!from?.closest(".art-side") || from === document.body;
    setSide(null);
    if (inPanel) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.art-view .art-head ${was === "comments" ? ".art-tab" : ".art-more"}`)?.focus());
  };
  const titleBack = () => requestAnimationFrame(() => document.querySelector<HTMLElement>(".art-view .art-head .art-title")?.focus());
  const rename = async (title: string) => {
    setNaming(null);
    if (!a || !title.trim() || title.trim() === a.title) return;
    await edit.retitle(title.trim());
  };

  if (gone)
    return (
      <div className="art-view">
        <div className="art-head">
          <button type="button" className="work-back" onClick={onBack}>
            <Icon name="navBack" size={14} />
            Work
          </button>
        </div>
        <p className="work-gone">This was deleted.</p>
      </div>
    );
  if (!a) return <div className="art-view art-wait" aria-busy="true" />;

  const lanesHere = [...new Set(here.map((p) => p.lane))];
  const typing = here.find((p) => p.live && p.act !== "read");
  const props: KindProps = { a, sid, invite, state, events, here, mates, edit, follow, act, ask, setMeta, comment };
  const open = a.notes.length;
  return (
    <div className="art-view" data-kind={a.kind} data-format={a.meta?.format ?? a.meta?.view ?? ""}>
      <div className="art-head">
        <button type="button" className="work-back" onClick={() => (edit.flush(), onBack())} aria-label="Back to Work" title="Back to Work">
          <Icon name="navBack" size={14} />
        </button>
        {naming !== null ? (
          <input
            className="art-title-in"
            value={naming}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setNaming(e.target.value)}
            onBlur={() => void rename(naming)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.currentTarget.blur(), titleBack());
              else if (e.key === "Escape") (e.preventDefault(), setNaming(null), titleBack());
            }}
            aria-label="Its title"
          />
        ) : (
          <button type="button" className="art-title" title={`${a.title} · click to rename`} onClick={() => setNaming(a.title)}>
            {a.title}
          </button>
        )}
        {typing ? (
          <span className="art-live is-mate" style={{ ["--who" as string]: colourOf(typing.lane) }} aria-live="polite">
            <Face seed={seedOf(typing.lane)} size={14} label={nameOf(typing.lane)} />
            <span className="art-live-t">
              {nameOf(typing.lane)} is {typing.act === "note" ? "writing a note" : "typing"}
            </span>
            <i aria-hidden="true" />
          </span>
        ) : edit.state === "error" || edit.state === "conflict" ? (
          <span className="art-live is-bad" role="status">
            {edit.state === "error" ? "Couldn't save" : "Changed by a mate"}
          </span>
        ) : null}
        <span className="art-sp" />
        <span className="art-head-kind" ref={headRef} />
        {lanesHere.length > 0 && (
          <span className="art-who">
            {lanesHere.map((l) => (
              <button key={l} type="button" className={`art-face${follow === l ? " on" : ""}`} aria-pressed={follow === l} title={follow === l ? `Stop following ${nameOf(l)}` : `Follow ${nameOf(l)}`} onClick={() => setFollow((f) => (f === l ? null : l))} style={{ ["--who" as string]: colourOf(l) }}>
                <Face seed={seedOf(l)} size={20} label={nameOf(l)} />
              </button>
            ))}
          </span>
        )}
        <button type="button" className={`art-tab${side === "comments" ? " on" : ""}`} onClick={() => setSide((s) => (s === "comments" ? null : "comments"))} aria-pressed={side === "comments"} aria-label={open + a.changes.length ? `Comments, ${open + a.changes.length} open` : "Comments"} title="Comments">
          <Icon name="message" size={14} />
          {open + a.changes.length > 0 && <span className="art-count">{open + a.changes.length}</span>}
        </button>
        <MenuButton
          className={`icon-btn tiny art-more${side === "history" ? " on" : ""}`}
          label="More"
          end
          width={224}
          items={() => {
            const fmt = a.meta?.format ?? "page";
            const out = more.current?.() ?? [];
            return [
              { label: side === "history" ? "Hide history" : "History", icon: "clock" as IconName, hint: MAC ? "⌥⇧⌘H" : "Ctrl+Alt+Shift+H", onSelect: () => setSide((s) => (s === "history" ? null : "history")) },
              { label: "Rename", icon: "pencil" as IconName, onSelect: () => setNaming(a.title) },
              ...(a.kind === "doc"
                ? [
                    { heading: "Turn into" },
                    ...(["page", "email", "slides"] as const).map((f) => ({ label: f === "page" ? "Page" : f === "email" ? "Email or post" : "Slides", icon: (f === "page" ? "file" : f === "email" ? "mail" : "play") as IconName, checked: fmt === f, onSelect: () => fmt !== f && (edit.flush(), void setMeta({ format: f })) })),
                  ]
                : []),
              ...(out.length ? [{ heading: a.kind === "app" ? "Open and export" : "Export" }, ...out] : [{ label: "Copy its text", icon: "copy" as IconName, onSelect: () => copyText(a.body) }]),
              { heading: "" },
              // Deleting removes it and every version of it for good, so it asks first.
              { label: "Delete", icon: "trash" as IconName, danger: true, onSelect: () => confirm({ title: `Delete “${a.title}”?`, body: "It goes for good, with every version and comment on it.", action: "Delete", onConfirm: () => void act("delete") }) },
            ];
          }}
        />
      </div>
      {(said || edit.said) && <p className="art-said">{said || edit.said}</p>}
      {edit.state === "conflict" && (
        <div className="art-conflict" role="alert">
          <span>
            <b>{a.last.name}</b> changed the same passage while you were typing.
          </span>
          <button type="button" className="btn small ghost" onClick={edit.takeTheirs}>
            Take theirs
          </button>
          <button type="button" className="btn small" onClick={edit.keepMine}>
            Keep mine
          </button>
        </div>
      )}
      <div className="art-main">
        <div className="art-body">
          <Suspense fallback={<div className="art-scroll art-wait" aria-busy="true" />}>
            <KindSlots slots={slots}>
              {a.kind === "doc" ? <DocKind {...props} /> : a.kind === "table" ? <TableKind {...props} /> : a.kind === "canvas" ? <CanvasKind {...props} /> : <AppKind {...props} />}
            </KindSlots>
          </Suspense>
        </div>
        {side === "comments" && <CommentsPanel {...props} quote={quote} clearQuote={() => setQuote("")} onClose={closeSide} />}
        {side === "history" && <HistoryPanel {...props} onClose={closeSide} />}
      </div>
      {confirmUI}
      <div className="art-foot">
        <span className="art-foot-start" ref={footRef} />
        <span className="art-sp" />
        <span className="art-foot-end" ref={footEndRef} />
        <span className={`art-saved is-${edit.state}`} aria-live="polite">
          {edit.state === "saving" ? "Saving…" : edit.state === "unsaved" ? "Editing" : edit.state === "conflict" ? "Changed by a mate" : edit.state === "error" ? "Not saved" : "Saved"}
        </span>
      </div>
    </div>
  );
}

/**
 * An artifact a mate is making, drawn as it will read while the words come (Arun, 2026-11-30: "make it look like the agents are
 * actually typing and working/creating together"), and as the thing itself, not its code (Arun, 2026-11-30: "show the agents
 * actually working and components appearing real time instead of just code being written"): a doc as its page, a table as its
 * view, a canvas's items rising in, a page drawn as it streams; the mate's pointer on what it just added (work-live.tsx).
 */
export function MakingPreview({ p }: { p: ArtifactPresence }) {
  const draft: ArtifactDraft = p.draft ?? { act: "make", ref: p.ref, ...(p.kind ? { kind: p.kind } : {}), ...(p.typing !== undefined ? { typing: p.typing } : {}) };
  const doc = !/table|sheet|csv|board|tracker|calendar|chart|form|survey|poll|crm|app|page|html|site|canvas|whiteboard|diagram|flow/.test(p.kind ?? "") && !/^\s*[<{]/.test(p.typing ?? "");
  return (
    <div className={`work-live-big is-live${doc ? " work-making" : ""}`} style={{ ["--who" as string]: colourOf(p.lane) }}>
      <Suspense fallback={<div className="wl is-big" aria-busy="true" />}>
        <LiveMaking lane={p.lane} draft={draft} size="big" />
      </Suspense>
    </div>
  );
}

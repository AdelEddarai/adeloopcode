import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Artifact, ArtifactNote } from "../artifacts.js";
import { mergeEdit } from "../artifact-model.js";
import type { ArtifactPresence } from "../artifact-presence.js";
import type { SessionState } from "../session/projection.js";
import { callDoing, doingWords, liveWords } from "../step-words.js";
import { MAIN_LANE, type SessionEvent } from "../types.js";
import { actOnArtifact, type ArtifactAct } from "./artifacts-client.js";
import { teamColour } from "./teammate-block.js";
import type { MenuItem } from "./ui.js";
import { Face, mateOn } from "./Teammates.js";

/**
 * What every kind of artifact in Work shares (Arun, 2026-11-30: "make this really polished and nice and professional", after
 * affectUI's Agent Cursors and Comments Panel): who a lane is and its colour, each working mate's pointer and flag on the passage
 * it is in, its changes marked in its colour, and the person's own edits saved as they type, put in with whatever a mate changed
 * meanwhile.
 */

export const colourOf = (lane: string) => {
  if (lane === "you") return "var(--ink-2)";
  const m = mateOn(lane);
  return m ? teamColour(m.look ?? m.name) : "var(--ink-3)";
};
export const nameOf = (lane: string, fallback = "Someone") => (lane === "you" ? "You" : (mateOn(lane)?.name ?? fallback));
export const seedOf = (lane: string) => {
  const m = mateOn(lane);
  return m ? (m.look ?? m.name) : lane;
};

export function Faces({ lanes, size = 18 }: { lanes: readonly string[]; size?: number }) {
  return (
    <span className="art-faces">
      {lanes.slice(0, 4).map((l) =>
        l === "you" ? (
          <span key={l} className="art-you" style={{ width: size, height: size }} aria-label="You" />
        ) : (
          <Face key={l} seed={seedOf(l)} size={size} label={nameOf(l)} />
        ),
      )}
    </span>
  );
}

/** A face, or the person's own plain disc. */
export function Who({ lane, size = 18 }: { lane: string; size?: number }) {
  return lane === "you" ? <span className="art-you" style={{ width: size, height: size }} aria-label="You" /> : <Face seed={seedOf(lane)} size={size} label={nameOf(lane)} />;
}

/** "2m", "now", "3h", "Nov 3". */
export function ago(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** What a mate is doing in an artifact, in words for its flag. */
export function flagWords(p: ArtifactPresence, events: readonly SessionEvent[]): string {
  if (p.live) {
    if (p.cell) return p.typing ? `Setting ${p.cell.column}` : "Changing the table";
    return p.act === "make" ? "Writing it" : p.act === "note" ? "Writing a note" : p.typing ? "Typing" : "Changing it";
  }
  const last = [...events].reverse().find((e) => (e.lane ?? MAIN_LANE) === p.lane && e.body.type === "agent.message");
  const call = last?.body.type === "agent.message" ? last.body.toolCalls.at(-1) : undefined;
  if (p.act === "read") return "Reading";
  if (p.act === "note") return "Left a note";
  return call ? doingWords(callDoing(call)).replace(/^Changing .*/, "Just changed this") : liveWords({});
}

// ── Finding passages on the page as drawn ────────────────────────────────────────────────────────────────────────────────────

export type TextIdx = { text: string; nodes: { n: Text; at: number }[] };

/** The text nodes under `root` (not the pointers' layer) and where each starts in their joined text. */
export function textIndex(root: HTMLElement): TextIdx {
  const nodes: { n: Text; at: number }[] = [];
  let text = "";
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest(".art-layer,[data-no-find]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    nodes.push({ n, at: text.length });
    text += n.data;
  }
  return { text, nodes };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a passage of an artifact's text is on its page, as drawn: the Markdown or CSV it was written in is gone from the drawing,
 * so it is found by its words, the last few of them (where a pointer sits), then fewer.
 */
export function findPassage(idx: TextIdx, passage: string): Range | null {
  const words = passage
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .split(/[\s,|*_`#>"{}:]+/)
    .map((w) => w.replace(/^[-+]$/, ""))
    .filter(Boolean);
  if (!words.length) return null;
  for (const take of [Math.min(8, words.length), 3, 1]) {
    const part = words.slice(-take);
    if (take === 1 && part[0]!.length < 3) break;
    const m = new RegExp(part.map(esc).join("[\\s,|*_`#>\"{}:\\-]*"), "i").exec(idx.text);
    if (!m) continue;
    const s = posIn(idx, m.index);
    const e = posIn(idx, m.index + m[0].length);
    if (!s || !e) return null;
    const r = document.createRange();
    r.setStart(s[0], s[1]);
    r.setEnd(e[0], e[1]);
    return r;
  }
  return null;
}

export function posIn(idx: TextIdx, i: number): [Text, number] | null {
  for (let k = idx.nodes.length - 1; k >= 0; k--) if (idx.nodes[k]!.at <= i) return [idx.nodes[k]!.n, Math.min(i - idx.nodes[k]!.at, idx.nodes[k]!.n.data.length)];
  return null;
}

export type Spot = { x: number; y: number; h: number; w?: number };
export const spotOf = (r: Range | Element, layer: HTMLElement, end = true): Spot | null => {
  const rects = r instanceof Element ? [r.getBoundingClientRect()] : [...r.getClientRects()].filter((x) => x.width || x.height);
  const box = end ? rects.at(-1) : rects[0];
  if (!box) return null;
  const l = layer.getBoundingClientRect();
  return { x: (end ? box.right : box.left) - l.left, y: box.top - l.top, h: box.height, w: box.width };
};

export const HL = typeof CSS !== "undefined" && "highlights" in CSS;

// ── Mates typing into the text itself ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Mates writing into it, drawn in its own text (Arun, 2026-11-30: "make it look like the agents are actually typing and working/
 * creating together in the artifact"): each passage a mate is replacing stays, marked to go, and what it has typed so far follows
 * it, between invisible marks the page draws as nothing, so they can be found again on the page (draftRanges) and coloured.
 */
export const OLD_A = "⁡";
export const OLD_B = "⁢";
export const NEW_A = "⁣";
export const NEW_B = "⁤";
export const MARKS = /[⁡-⁤]/g;
export function withDrafts(body: string, drafts: readonly { lane: string; find?: string; typing?: string }[]): { text: string; order: string[] } {
  let text = body;
  const placed: { lane: string; at: number }[] = [];
  for (const d of drafts) {
    const typed = (d.typing ?? "").replace(MARKS, "");
    if (d.find) {
      const at = text.indexOf(d.find);
      if (at < 0 || text.indexOf(d.find, at + 1) >= 0) continue;
      text = `${text.slice(0, at)}${OLD_A}${d.find}${OLD_B}${NEW_A}${typed}${NEW_B}${text.slice(at + d.find.length)}`;
      placed.push({ lane: d.lane, at });
    } else if (d.typing !== undefined) {
      text = `${NEW_A}${typed}${NEW_B}`;
      placed.splice(0, placed.length, { lane: d.lane, at: 0 });
    }
  }
  return { text, order: placed.sort((x, y) => x.at - y.at).map((x) => x.lane) };
}

/** The drafts' marks on the page as drawn: each one's passage going and its words coming, in order. */
export function draftRanges(idx: TextIdx) {
  const range = (a: number, b: number) => {
    const s = posIn(idx, a);
    const e = posIn(idx, b);
    if (!s || !e) return null;
    const r = document.createRange();
    r.setStart(s[0], s[1]);
    r.setEnd(e[0], e[1]);
    return r;
  };
  const out: { old: Range | null; typed: Range | null }[] = [];
  let from = 0;
  for (;;) {
    const na = idx.text.indexOf(NEW_A, from);
    if (na < 0) break;
    const nb = idx.text.indexOf(NEW_B, na);
    const ob = idx.text.lastIndexOf(OLD_B, na);
    const oa = ob >= 0 && ob === na - 1 ? idx.text.lastIndexOf(OLD_A, ob) : -1;
    out.push({ old: oa >= 0 ? range(oa + 1, ob) : null, typed: range(na + 1, nb < 0 ? idx.text.length : nb) });
    from = nb < 0 ? idx.text.length : nb + 1;
  }
  return out;
}

// ── Pointers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A mate's pointer and its dark flag (affectUI Agent Cursors): its name, then what it is doing, and its words as it types them. */
export function MateCursor({ lane, at, live, dim, words, typing, caret }: { lane: string; at: Spot; live: boolean; dim?: boolean; words: string; typing?: string; caret?: boolean }) {
  const c = colourOf(lane);
  return (
    <div className={`art-cur${dim ? " dim" : ""}${live ? " live" : ""}`} style={{ ["--who" as string]: c }} aria-hidden="true">
      {caret && live && <span className="art-caret-at" style={{ left: at.x, top: at.y, height: at.h }} />}
      <span className="art-ptr" style={{ left: at.x, top: at.y + at.h - 4 }}>
        <svg viewBox="0 0 14 16" width="14" height="16">
          <path d="M1 1l11 6.5-5 1.2L4.6 14z" fill="#111" stroke="#fff" strokeWidth="1.2" />
        </svg>
        <span className="art-flag">
          <span className="art-flag-top">
            <i className="art-flag-dot" />
            <b>{nameOf(lane)}</b>
          </span>
          <small>{words}</small>
          {typing && (
            <em>
              {typing.replace(/\s+/g, " ").slice(-70)}
              <i className="art-caret" />
            </em>
          )}
        </span>
      </span>
    </div>
  );
}

/**
 * Every working mate's pointer on a page of text as drawn (`page`, inside `layer`), its changes marked in its colour, and what it
 * is typing coloured where it lands: worked out again as the text, the pointers or the size change.
 */
export function usePresenceSpots({ a, here, page, layer, drafting, tick, getAnchor, marks = true }: { /** Its changes and notes marked in the text (a table marks its rows itself). */ marks?: boolean; a: Artifact | null; here: readonly ArtifactPresence[]; page: RefObject<HTMLElement | null>; layer: RefObject<HTMLElement | null>; drafting?: { order: string[] } | null; tick?: unknown; /** Where a pointer sits when it isn't a passage of text (a table's cell, a canvas's item). */ getAnchor?: (p: ArtifactPresence) => Element | null }) {
  const [spots, setSpots] = useState<{ lane: string; spot: Spot | null }[]>([]);
  const [pins, setPins] = useState<{ note: ArtifactNote; y: number }[]>([]);
  const [redraw, setRedraw] = useState(0);
  // A mate reading goes down the page a part at a time; a change that just landed glows a moment.
  const reading = here.some((p) => p.act === "read" && !p.live);
  useEffect(() => {
    const fresh = a?.changes.some((c) => Date.now() - c.at < 3000);
    if (!reading && !fresh) return;
    const t = setTimeout(() => setRedraw((n) => n + 1), fresh && !reading ? 3000 : 1500);
    return () => clearTimeout(t);
  });
  useEffect(() => {
    const el = layer.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setRedraw((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [layer]);
  useLayoutEffect(() => {
    const root = page.current;
    const lay = layer.current;
    if (!a || !root || !lay) return setSpots(here.map((p) => ({ lane: p.lane, spot: null })));
    const idx = textIndex(root);
    const drafts = drafting?.order.length ? draftRanges(idx) : [];
    const typedBy = new Map<string, { old: Range | null; typed: Range | null }>();
    drafting?.order.forEach((lane, i) => drafts[i] && typedBy.set(lane, drafts[i]!));
    const parts = a.body
      .split(/\n\s*\n|\n/)
      .map((x) => x.replace(/[#*_>`|-]/g, " ").replace(/<[^>]+>/g, " ").trim())
      .filter((x) => x.length > 8);
    setSpots(
      here.map((p, k) => {
        const own = getAnchor?.(p);
        if (own) return { lane: p.lane, spot: spotOf(own, lay) };
        const d = typedBy.get(p.lane);
        if (d?.typed) return { lane: p.lane, spot: spotOf(d.typed, lay) ?? (d.old ? spotOf(d.old, lay) : null) };
        const anchor = p.act === "read" && !p.live && parts.length ? parts[(Math.floor(Date.now() / 1500) + k * 2) % parts.length]!.slice(0, 60) : p.anchor;
        const r = anchor ? findPassage(idx, anchor) : null;
        return { lane: p.lane, spot: r ? spotOf(r, lay, p.act !== "read") : null };
      }),
    );
    setPins(
      a.notes
        .filter((n) => n.quote)
        .map((n) => {
          const r = findPassage(idx, n.quote!);
          const s = r ? spotOf(r, lay, false) : null;
          return { note: n, y: s?.y ?? -1 };
        })
        .filter((x) => x.y >= 0),
    );
    if (!HL || !marks) return;
    const by = new Map<string, Range[]>();
    const fresh = new Map<string, Range[]>();
    for (const c of a.changes) {
      if (c.whole || !c.after.trim()) continue;
      const r = findPassage(idx, c.after);
      const into = Date.now() - c.at < 2600 ? fresh : by;
      if (r) into.set(c.lane, [...(into.get(c.lane) ?? []), r]);
    }
    const quoted: Range[] = [];
    for (const n of a.notes) if (n.quote) (findPassage(idx, n.quote) as Range | null) && quoted.push(findPassage(idx, n.quote)!);
    const reg = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
    for (const k of [...reg.keys()]) if (k.startsWith("art-")) reg.delete(k);
    const H = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
    let css = "";
    if (quoted.length) (reg.set("art-q", new H(...quoted)), (css += "::highlight(art-q){background-color:color-mix(in srgb, #e8b400 22%, transparent);}"));
    [...by.entries()].forEach(([lane, rs], i) => {
      reg.set(`art-${i}`, new H(...rs));
      const c = colourOf(lane);
      css += `::highlight(art-${i}){background-color:color-mix(in srgb, ${c} 14%, transparent);text-decoration:underline;text-decoration-color:${c};text-decoration-thickness:1.5px;text-underline-offset:3px;}`;
    });
    [...fresh.entries()].forEach(([lane, rs], i) => {
      reg.set(`art-f${i}`, new H(...rs));
      css += `::highlight(art-f${i}){background-color:color-mix(in srgb, ${colourOf(lane)} 32%, transparent);}`;
    });
    [...typedBy.entries()].forEach(([lane, d], i) => {
      const c = colourOf(lane);
      if (d.typed) (reg.set(`art-t${i}`, new H(d.typed)), (css += `::highlight(art-t${i}){background-color:color-mix(in srgb, ${c} 18%, transparent);color:inherit;text-decoration:underline;text-decoration-color:${c};}`));
      if (d.old) (reg.set(`art-o${i}`, new H(d.old)), (css += `::highlight(art-o${i}){text-decoration:line-through;text-decoration-color:${c};color:var(--text-muted);}`));
    });
    let st = document.getElementById("art-hl-style");
    if (!st) ((st = document.createElement("style")), (st.id = "art-hl-style"), document.head.appendChild(st));
    st.textContent = css;
  }, [a, here, drafting, tick, redraw]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (!HL) return;
      const reg = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
      for (const k of [...reg.keys()]) if (k.startsWith("art-")) reg.delete(k);
    },
    [],
  );
  return { spots, pins, redraw: () => setRedraw((n) => n + 1) };
}

/** The pointers over a page, from usePresenceSpots. */
export function Cursors({ spots, here, events, follow, caret = true }: { spots: { lane: string; spot: Spot | null }[]; here: readonly ArtifactPresence[]; events: readonly SessionEvent[]; follow: string | null; caret?: boolean }) {
  return (
    <>
      {spots.map(({ lane, spot }) => {
        const p = here.find((x) => x.lane === lane);
        if (!p || (!spot && !p.live)) return null;
        const at = spot ?? { x: 24, y: 8, h: 18 };
        return <MateCursor key={lane} lane={lane} at={at} live={p.live} dim={!!follow && follow !== lane} words={flagWords(p, events)} {...(p.typing && (p.act === "note" || !spot) ? { typing: p.typing } : {})} caret={caret && !!spot} />;
      })}
    </>
  );
}

// ── The person's own edits, saved as they go ─────────────────────────────────────────────────────────────────────────────────

export type SaveState = "saved" | "saving" | "unsaved" | "conflict" | "error";

/**
 * An artifact's text as the person is editing it: changed at once on the page, saved a moment after they stop (or at once, `now`),
 * written over the version they had and put in with whatever a mate changed meanwhile (mergeEdit, on the server). A new version
 * from a mate comes in whole while they have nothing unsaved. `normal` is the editor's own writing of the text before they typed,
 * when it writes it differently (a doc's Markdown): their change is found against that, and put into the text as it was.
 */
export function useEditing(sid: string, invite: string, a: Artifact | null, onSaved: (a: Artifact) => void) {
  const [body, setBody] = useState(a?.body ?? "");
  const [state, setState] = useState<SaveState>("saved");
  const [said, setSaid] = useState("");
  const base = useRef<{ version: number; body: string }>({ version: a?.version ?? 0, body: a?.body ?? "" });
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flying = useRef<Promise<void> | null>(null);
  const id = a?.id;
  const lastId = useRef(id);
  // A new version heard (a mate's, or the panel opened on another): taken whole unless the person has something unsaved.
  useEffect(() => {
    if (!a) return;
    if (base.current.version === a.version && base.current.body === a.body && id === lastId.current) return;
    const other = id !== lastId.current;
    lastId.current = id;
    if (dirty.current && !other) return;
    base.current = { version: a.version, body: a.body };
    setBody(a.body);
    if (other) (setState("saved"), setSaid(""));
  }, [a, id]);
  const send = useCallback(
    async (force = false, title?: string) => {
      if (!a || (!dirty.current && title === undefined)) return;
      const mine = bodyRef.current;
      setState("saving");
      const r = await actOnArtifact(sid, invite, a.id, "write", { body: mine, base: base.current.version, ...(force ? { force: true } : {}), ...(title !== undefined ? { title } : {}) });
      if (!r.ok) {
        setState(r.conflict ? "conflict" : "error");
        setSaid(r.error);
        return;
      }
      setSaid("");
      if (r.artifact) {
        base.current = { version: r.artifact.version, body: r.artifact.body };
        // Typed on since: theirs stays, saved next.
        if (bodyRef.current === mine) {
          dirty.current = false;
          setState("saved");
          if (r.artifact.body !== mine) setBody(r.artifact.body);
        } else schedule();
        onSaved(r.artifact);
      }
    },
    [a, sid, invite, onSaved], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const bodyRef = useRef(body);
  bodyRef.current = body;
  // The latest send, for the queue and for closing: the first render's knows no artifact yet, and would save nothing.
  const sendRef = useRef(send);
  sendRef.current = send;
  const queue = (force = false, title?: string) => (flying.current = (flying.current ?? Promise.resolve()).then(() => sendRef.current(force, title)));
  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void queue();
    }, 650);
  };
  const change = useCallback(
    (next: string, opts: { now?: boolean; normal?: string } = {}) => {
      // Found against the editor's own writing, then put into the text as it was (the rest stays exactly as written).
      const into = opts.normal !== undefined && opts.normal !== bodyRef.current ? (mergeEdit(opts.normal, next, bodyRef.current) ?? next) : next;
      if (into === bodyRef.current) return into;
      dirty.current = true;
      bodyRef.current = into;
      setBody(into);
      setState("unsaved");
      if (opts.now) {
        if (timer.current) (clearTimeout(timer.current), (timer.current = null));
        void queue();
      } else schedule();
      return into;
    },
    [send], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Closed (Back, another tab or session, the panel shut): what is unsaved is saved, not dropped.
  useEffect(
    () => () => {
      if (timer.current) (clearTimeout(timer.current), (timer.current = null));
      if (dirty.current) void queue();
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return {
    // The artifact just opened (or another one): its own text until the hook has taken it in.
    body: a && lastId.current !== a.id ? a.body : body,
    state,
    said,
    dirty: () => dirty.current,
    change,
    /** Theirs over the mate's, whole. */
    keepMine: () => ((dirty.current = true), void queue(true)),
    /** A new title, saved in the same line as the text: after anything still on its way, never over it. */
    retitle: (title: string) => {
      if (timer.current) (clearTimeout(timer.current), (timer.current = null));
      return queue(false, title);
    },
    /** The mate's, dropping what they had unsaved. */
    takeTheirs: () => {
      dirty.current = false;
      if (a) (base.current = { version: a.version, body: a.body }), setBody(a.body);
      setState("saved");
      setSaid("");
    },
    /** Saved now: what is waiting, or what failed to save before (a "Couldn't save" is tried again). */
    flush: () => {
      if (timer.current) (clearTimeout(timer.current), (timer.current = null));
      if (dirty.current) void queue();
    },
  };
}

export type Editing = ReturnType<typeof useEditing>;

/** Everything a kind's page needs from the open artifact around it. */
export interface KindProps {
  a: Artifact;
  sid: string;
  invite: string;
  state: SessionState;
  events: SessionEvent[];
  here: ArtifactPresence[];
  /** The room's mates, by lane. */
  mates: string[];
  edit: Editing;
  follow: string | null;
  act: (what: ArtifactAct, body?: Parameters<typeof actOnArtifact>[4]) => Promise<boolean>;
  ask: (lane: string, quote: string, words: string, keep?: boolean) => Promise<boolean>;
  setMeta: (meta: Record<string, unknown>) => Promise<void>;
  /** Open the Comments beside it, on a passage. */
  comment: (quote: string) => void;
}

/** The mate most at home in an artifact: the one that changed it last, else made it, else the room's first. */
export function homeMate(a: Artifact, mates: readonly string[]): string | null {
  if (a.last.lane !== "you" && mates.includes(a.last.lane)) return a.last.lane;
  if (mates.includes(a.by.lane)) return a.by.lane;
  return mates[0] ?? null;
}

/** Whether something keyboard-ish has focus in a field (so a shortcut leaves it alone). */
export const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** A file the person saves: its text, as a download. */
export function download(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const el = document.createElement("a");
  el.href = url;
  el.download = name;
  document.body.appendChild(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A slug for a file name. */
// Letters of any language kept ("Café" stays café, "企画書" stays itself); only what a file name can't hold goes.
/** Copied, and said so; or why not (a browser can refuse the clipboard). */
export function copyText(text: string, what = "Copied") {
  const say = (detail: string) => dispatchEvent(new CustomEvent("friday:notice", { detail }));
  if (!navigator.clipboard) return say("Couldn't copy: this window has no clipboard");
  navigator.clipboard.writeText(text).then(
    () => say(what),
    () => say("Couldn't copy: the clipboard was refused"),
  );
}

export const fileName = (title: string) => title.normalize("NFC").replace(/[^\p{L}\p{N}\- ]+/gu, "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 80) || "artifact";

/** A segmented control in affectUI's clean style: one choice of several, one Tab stop, moved through with the arrows. */
export function Seg<T extends string>({ value, options, onChange, label, className = "" }: { value: T; options: readonly { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string; className?: string }) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.id === value);
    const next = options[(i + step + options.length) % options.length]!;
    onChange(next.id);
    (e.currentTarget.querySelector(`[data-id="${CSS.escape(next.id)}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className={`art-seg ${className}`} role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" data-id={o.id} aria-checked={value === o.id} {...(o.title ? { "aria-label": o.title } : {})} tabIndex={value === o.id ? 0 : -1} className={value === o.id ? "on" : ""} title={o.title} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A tinted chip for a status's value, its colour from its words (Done green, Doing blue, Waiting amber…). */
export function tintOf(v: string): string {
  const s = v.toLowerCase();
  if (/^(done|shipped|complete|completed|yes|paid|won|live|approved|✓)$/.test(s) || /done/.test(s)) return "green";
  if (/doing|progress|active|working|updating|open|popular/.test(s)) return "blue";
  if (/wait|blocked|review|pending|hold|asks?/.test(s)) return "amber";
  if (/lost|no|failed|late|cancel|custom|urgent|high/.test(s)) return "red";
  if (/sales|plan|idea|later|backlog|low/.test(s)) return "purple";
  if (/to ?do|new|free|draft|not started/.test(s)) return "gray";
  const tints = ["blue", "purple", "green", "amber", "pink", "teal"];
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return tints[h % tints.length]!;
}

export function useOnce<T>(make: () => T): T {
  return useMemo(make, []); // eslint-disable-line react-hooks/exhaustive-deps
}

// ── A kind's own places in the panel's head and foot ─────────────────────────────────────────────────────────────────────────

type Slots = { head: HTMLElement | null; foot: HTMLElement | null; footEnd: HTMLElement | null; more?: { current: (() => MenuItem[]) | null } };
const SlotCtx = createContext<Slots>({ head: null, foot: null, footEnd: null });
export function KindSlots({ slots, children }: { slots: Slots; children: ReactNode }) {
  return <SlotCtx.Provider value={slots}>{children}</SlotCtx.Provider>;
}
/** A kind's own buttons in the panel's head (a doc's format, a slide deck's Present). */
export function InHead({ children }: { children: ReactNode }) {
  const s = useContext(SlotCtx);
  return s.head ? createPortal(children, s.head) : null;
}
/**
 * A kind's ways out (Export, Download, Copy), listed in the head's More menu rather than as buttons of their own (Arun, 2026-11-30:
 * "keep the header for it simple and clean dont over crowd it").
 */
export function useInMore(items: () => MenuItem[]) {
  const s = useContext(SlotCtx);
  const fn = useRef(items);
  fn.current = items;
  useEffect(() => {
    const slot = s.more;
    if (!slot) return;
    const f = () => fn.current();
    slot.current = f;
    return () => {
      if (slot.current === f) slot.current = null;
    };
  }, [s.more]);
}
/** A kind's lines at the panel's foot: its counts at the start, its hints at the end. */
export function InFoot({ children, end }: { children: ReactNode; end?: boolean }) {
  const s = useContext(SlotCtx);
  const el = end ? s.footEnd : s.foot;
  return el ? createPortal(children, el) : null;
}

/**
 * A mate's change drawn landed (work-live.tsx), held a moment after its draft ends until the saved text has it: the call is done
 * before its change is saved and read back, and the page shouldn't flick back to how it was in between.
 */
export function useHeld<T>(value: T | null, body: string, ms = 6000): T | null {
  const held = useRef<{ v: T; body: string; at: number } | null>(null);
  const [, tick] = useState(0);
  if (value !== null) held.current = { v: value, body, at: Date.now() };
  else if (held.current && (held.current.body !== body || Date.now() - held.current.at > ms)) held.current = null;
  const h = held.current;
  useEffect(() => {
    if (value !== null || !h) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(50, ms - (Date.now() - h.at)));
    return () => clearTimeout(t);
  }, [value, h, ms]);
  return value ?? h?.v ?? null;
}

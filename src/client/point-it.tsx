import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Button, Kbd, TextArea } from "@/components/affect";
import { ENGINE_NAMES, type Attachment, type EngineTool } from "../types.js";
import { api, uploadFile } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { openSession, readyTool, recentProjects, whoAmI } from "./projects-api.js";
import { useMachine } from "./local.js";
import { sourceOf, type ElementSource } from "./point-source.js";
import type { Pick as PagePick } from "./point.js";
import { startSession } from "./start-session.js";
import { loadRecents, type Identity } from "./storage.js";
import { MenuButton } from "./ui.js";
import "./point-it.css";

/**
 * Point at it (Arun, 2026-12-02, the workflow-boost mock, frame 1: "Hold ⌥⇧ and click anything in Friday 2, or in an app you're
 * building. The agent gets a picture, the component and the line it lives on, its styles, and your note").
 *
 * Pointing: a blue pill says so; whatever the pointer is over is outlined, with a tag naming the React component that drew it and
 * the file and line it is defined at (point-source.ts says how, in the built app). A click picks it; Esc stops. The card: a picture
 * of it (desktop-point.ts friday:point-capture), its component, file:line and a few styles, a note, who gets it (the session open
 * now, another, or a new chat in the project that holds the file), Point at more, and Send: the note and every fact in a message
 * with the pictures attached, as pasted screenshots are.
 *
 * A Preview tab's page (Preview.tsx) hands its own pick here (showPointCard): the same card, with what that page could tell.
 */

interface Picked {
  key: number;
  /** Where: Friday's own window, or a previewed page's address. */
  where: "friday" | string;
  rect: { x: number; y: number; width: number; height: number };
  tag: string;
  selector: string;
  text: string;
  html?: string;
  styles: Record<string, string>;
  component?: string;
  source?: string;
  chain: { name: string; source?: string }[];
  /** A PNG data URL, when the window could be captured. */
  shot?: string;
}

type Target = { kind: "session"; sid: string; invite: string; title: string } | { kind: "new"; tool: EngineTool; project: { name: string; path: string } };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const close = () => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
};
const mount = (initial?: Picked) => {
  if (root) return;
  host = document.createElement("div");
  host.id = "friday-point";
  document.body.append(host);
  root = createRoot(host);
  root.render(<Point initial={initial} onDone={close} />);
};

/** Starts pointing in Friday's own window (point-key.ts). */
export function startPointing(): void {
  mount();
}

/** A previewed page's pick (Preview.tsx), straight to the card, with its picture when the desktop app took one. */
export function showPointCard(p: PagePick & { x?: number; y?: number }, shot?: string | null): void {
  close();
  mount({ key: Date.now(), where: p.url, rect: { x: p.x ?? 0, y: p.y ?? 0, width: p.width, height: p.height }, tag: p.tag, selector: p.selector, text: p.text, html: p.html, styles: p.styles ?? {}, ...(p.component ? { component: p.component } : {}), ...(p.source ? { source: p.source } : {}), chain: [...(p.component ? [{ name: p.component, ...(p.source ? { source: p.source } : {}) }] : []), ...(p.parents ?? []).map((name) => ({ name }))], ...(shot ? { shot } : {}) });
}

type Capture = (rect: { x: number; y: number; width: number; height: number }, wcId?: number) => Promise<string | null>;
/** The desktop app's capture; `fridayPointCapture` stands in for it where a test drives the page in a browser. */
const captureApi = (): Capture | undefined => {
  const w = window as unknown as { fridayDesktop?: { pointCapture?: Capture }; fridayPointCapture?: Capture };
  return w.fridayDesktop?.pointCapture ?? w.fridayPointCapture;
};

const own = (el: EventTarget | null) => el instanceof Element && !!el.closest("#friday-point");
const css = (s: string) => (typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&"));
/** A short selector a person and an agent can both search for: an id, else up to four steps of tag and its own classes. */
export function selectorOf(el: Element): string {
  const parts: string[] = [];
  for (let n: Element | null = el; n && parts.length < 4; n = n.parentElement) {
    if (n.id && !/^:r|^_r_|^«r|^radix-|\d{4,}/.test(n.id)) {
      parts.unshift(`#${css(n.id)}`);
      break;
    }
    let p = n.tagName.toLowerCase();
    const cls = [...n.classList].filter((c) => c.length < 28 && !/\d{3,}|^css-|^_|^ui-.*__/.test(c)).slice(0, 2);
    if (cls.length) p += `.${cls.map(css).join(".")}`;
    parts.unshift(p);
    if (n === document.body) break;
  }
  return parts.join(" > ");
}

const STYLE_KEYS = ["display", "position", "padding", "margin", "gap", "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "border", "border-radius", "box-shadow", "opacity"];
const PLAIN = /^(none|normal|auto|0px|0px 0px|0px 0px 0px 0px|rgba\(0, 0, 0, 0\)|transparent|static|visible|1|0|0px none.*)$/;
function stylesOf(el: Element): Record<string, string> {
  const cs = getComputedStyle(el);
  const out: Record<string, string> = {};
  for (const k of STYLE_KEYS) {
    const v = cs.getPropertyValue(k).trim();
    if (v && !PLAIN.test(v)) out[k] = v.length > 80 ? `${v.slice(0, 77)}…` : v;
  }
  return out;
}
const textOf = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 120);

const shortFile = (src?: string) => (src ? src.replace(/^.*\//, "") : "");
/** The tag over an element: its component and file:line, or its tag and size until those are known. */
const tagOf = (s: ElementSource | undefined, el: Element, r: DOMRect) => (s?.component ? `${s.component}${s.source ? ` · ${shortFile(s.source)}` : ""}` : `${el.tagName.toLowerCase()} ${Math.round(r.width)}×${Math.round(r.height)}`);
const known = new WeakMap<Element, Promise<ElementSource>>();
const sourceFor = (el: Element) => {
  let p = known.get(el);
  if (!p) known.set(el, (p = sourceOf(el).catch(() => ({ chain: [] }))));
  return p;
};
const frames = (n: number) => new Promise<void>((r) => (function f(i: number) { i ? requestAnimationFrame(() => f(i - 1)) : r(); })(n));

/** One line of a pick's look for the card: its type and colour, and what it sits in. */
function lookLine(p: Picked): string {
  const s = p.styles;
  const bits = [s["font-size"] && `font ${s["font-size"]}`, s.color && `color ${s.color}`, s["background-color"] && `fill ${s["background-color"]}`, s["border-radius"] && `radius ${s["border-radius"]}`].filter(Boolean);
  return bits.slice(0, 3).join(" · ");
}

/** The message an agent gets: the note, then each thing pointed at with everything known about it. */
export function pointMessage(note: string, picks: readonly Picked[]): string {
  const lines: string[] = [note.trim() || "Look at this.", ""];
  const where = picks[0]?.where === "friday" ? "in Friday's own app" : `in the page at ${picks[0]?.where}`;
  lines.push(picks.length === 1 ? `Pointed at ${where}:` : `Pointed at ${picks.length} things ${where}:`);
  picks.forEach((p, i) => {
    const head = picks.length > 1 ? `${i + 1}. ` : "- ";
    const pad = picks.length > 1 ? "   " : "  ";
    lines.push(`${head}${p.component ? `the ${p.component} component` : `a <${p.tag}>`}${p.source ? ` (${p.source})` : ""}`);
    lines.push(`${pad}- element: \`<${p.tag}>\`${p.text ? ` “${p.text}”` : ""}, ${Math.round(p.rect.width)}×${Math.round(p.rect.height)}`);
    lines.push(`${pad}- selector: \`${p.selector}\``);
    const around = p.chain.slice(0, 6).map((c) => `${c.name}${c.source ? ` (${c.source})` : ""}`);
    if (around.length > 1) lines.push(`${pad}- components around it, nearest first: ${around.join(" > ")}`);
    const st = Object.entries(p.styles);
    if (st.length) lines.push(`${pad}- styles: ${st.map(([k, v]) => `${k}: ${v}`).join("; ")}`);
    if (p.shot) lines.push(`${pad}- picture: attached${picks.length > 1 ? ` (${picks.filter((x) => x.shot).indexOf(p) + 1})` : ""}`);
  });
  return lines.join("\n");
}

function Point({ initial, onDone }: { initial?: Picked; onDone: () => void }) {
  const [mode, setMode] = useState<"pointing" | "card" | "sent">(initial ? "card" : "pointing");
  const [picks, setPicks] = useState<Picked[]>(initial ? [initial] : []);
  const [hover, setHover] = useState<{ rect: DOMRect; label: string } | null>(null);
  const [hidden, setHidden] = useState(false);
  const [sent, setSent] = useState<{ title: string; sid: string; invite: string } | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const cur = useRef<Element | null>(null);

  // Pointing: the window's own events, first, so the page under it never gets the click.
  useEffect(() => {
    if (mode !== "pointing") return;
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = "crosshair";
    const move = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || own(el) || el === document.documentElement || el === document.body) return;
      if (el === cur.current) return;
      cur.current = el;
      const r = el.getBoundingClientRect();
      setHover({ rect: r, label: tagOf(undefined, el, r) });
      void sourceFor(el).then((s) => cur.current === el && setHover({ rect: el.getBoundingClientRect(), label: tagOf(s, el, el.getBoundingClientRect()) }));
    };
    const swallow = (e: Event) => {
      if (own(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.type === "click" && cur.current) void pick(cur.current);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (picksRef.current.length) setMode("card");
      else onDone();
    };
    const evs = ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu"];
    addEventListener("mousemove", move, true);
    for (const t of evs) addEventListener(t, swallow, true);
    addEventListener("keydown", key, true);
    return () => {
      document.documentElement.style.cursor = prevCursor;
      removeEventListener("mousemove", move, true);
      for (const t of evs) removeEventListener(t, swallow, true);
      removeEventListener("keydown", key, true);
    };
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = await sourceFor(el);
    const capture = captureApi();
    let shot: string | undefined;
    if (capture) {
      // The picture without the outline, the pill or the card in it.
      setHidden(true);
      await frames(2);
      const pad = 8;
      const x = Math.max(0, r.left - pad);
      const y = Math.max(0, r.top - pad);
      const rect = { x, y, width: Math.min(innerWidth - x, r.width + pad * 2), height: Math.min(innerHeight - y, r.height + pad * 2) };
      shot = (await capture(rect).catch(() => null)) ?? undefined;
      setHidden(false);
    }
    const p: Picked = { key: Date.now(), where: "friday", rect: { x: r.left, y: r.top, width: r.width, height: r.height }, tag: el.tagName.toLowerCase(), selector: selectorOf(el), text: textOf(el), styles: stylesOf(el), ...(s.component ? { component: s.component } : {}), ...(s.source ? { source: s.source } : {}), chain: s.chain, ...(shot ? { shot } : {}) };
    setPicks((all) => [...all, p]);
    cur.current = null;
    setHover(null);
    setMode("card");
  };

  const last = picks.at(-1);
  return (
    <div className={`pt-layer${hidden ? " pt-hidden" : ""}`}>
      {mode === "pointing" && (
        <div className="pt-pill" role="status">
          Pointing · click an element <Kbd keys="esc" className="pt-kbd" />
        </div>
      )}
      {mode === "pointing" &&
        picks.map((p, i) => (
          <div key={p.key} className="pt-box pt-picked" style={{ left: p.rect.x - 2, top: p.rect.y - 2, width: p.rect.width + 4, height: p.rect.height + 4 }}>
            <span className="pt-num">{i + 1}</span>
          </div>
        ))}
      {mode === "pointing" && hover && (
        <div className="pt-box" style={{ left: hover.rect.left - 2, top: hover.rect.top - 2, width: hover.rect.width + 4, height: hover.rect.height + 4 }}>
          <span className={`pt-tag${hover.rect.top < 30 ? " below" : ""}`}>{hover.label}</span>
        </div>
      )}
      {mode === "card" && last && (
        <PointCard
          picks={picks}
          anchor={last.where === "friday" ? last.rect : null}
          onRemove={(key) => setPicks((all) => all.filter((p) => p.key !== key))}
          onMore={() => setMode("pointing")}
          onClose={onDone}
          onSent={(t) => {
            setSent(t);
            setMode("sent");
            setPicks([]);
          }}
        />
      )}
      {sent && <SentToast sent={sent} onDone={onDone} />}
    </div>
  );
}

function SentToast({ sent, onDone }: { sent: { title: string; sid: string; invite: string }; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 4000);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="pt-sent" role="status">
      <Icon name="check" size={14} />
      <span>Sent to {sent.title}</span>
      <button type="button" className="pt-sent-open" onClick={() => (openSession(sent.sid, sent.invite), onDone())}>
        Open
      </button>
    </div>
  );
}

function PointCard({ picks, anchor, onRemove, onMore, onClose, onSent }: { picks: Picked[]; anchor: Picked["rect"] | null; onRemove: (key: number) => void; onMore: () => void; onClose: () => void; onSent: (t: { title: string; sid: string; invite: string }) => void }) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  useEffect(() => void whoAmI().then(setIdentity), []);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const { state: machine } = useMachine(identity ?? { id: "", name: "" });
  const tool = readyTool(machine.tools);

  // Who can get it: the session open now first, then the others lately open, then a new chat in the project that holds the file.
  const recents = useMemo(() => loadRecents().sort((a, b) => b.openedAt - a.openedAt), []);
  const openNow = useMemo(() => {
    const q = new URLSearchParams(location.search);
    const sid = q.get("session");
    const invite = q.get("invite");
    if (!sid || !invite) return null;
    const r = recents.find((x) => x.sid === sid);
    return { kind: "session" as const, sid, invite, title: r?.alias || r?.title || "This session" };
  }, [recents]);
  const projects = useMemo(() => recentProjects(), []);
  const [home, setHome] = useState<{ name: string; path: string } | null>(projects[0] ?? null);
  const file = picks.find((p) => p.source)?.source;
  // Each component's line as it is in that project's own copy of the file, which can differ from the build's (lineIn in point-lines.ts).
  const [placed, setPlaced] = useState<ReadonlyMap<string, string>>(new Map());
  const asks = useMemo(() => {
    const out = new Map<string, { file: string; name: string; line: number }>();
    for (const p of picks)
      for (const c of [{ name: p.component, source: p.source }, ...p.chain])
        if (c.name && c.source && !/node_modules\//.test(c.source)) {
          const m = /^(.*):(\d+)$/.exec(c.source);
          if (m) out.set(`${c.name}@${c.source}`, { file: m[1]!, name: c.name, line: Number(m[2]) });
        }
    return out;
  }, [picks]);
  useEffect(() => {
    if (!file || !identity || !projects.length) return;
    const keys = [...asks.keys()].slice(0, 20);
    void api<{ folder: string | null; lines?: (number | null)[] }>(identity, "/api/local/point/has", { method: "POST", body: JSON.stringify({ file: file.replace(/:\d+$/, ""), folders: projects.map((p) => p.path), find: keys.map((k) => asks.get(k)) }) })
      .then((r) => {
        if (!r.folder) return;
        setHome(projects.find((p) => p.path === r.folder) ?? null);
        setPlaced(new Map(keys.flatMap((k, i) => (r.lines?.[i] ? [[k, `${asks.get(k)!.file}:${r.lines[i]}`] as [string, string]] : []))));
      })
      .catch(() => {});
  }, [file, identity, projects, asks]);
  /** A pick with its places as the project's copy has them. */
  const where = (name: string | undefined, source: string | undefined) => (name && source ? (placed.get(`${name}@${source}`) ?? source) : source);
  const shown = picks.map((p) => ({ ...p, ...(p.source ? { source: where(p.component, p.source) } : {}), chain: p.chain.filter((c) => !/node_modules\//.test(c.source ?? "")).map((c) => ({ ...c, ...(c.source ? { source: where(c.name, c.source) } : {}) })) }));
  const newChat: Target | null = tool && home ? { kind: "new", tool, project: home } : null;
  const [chosen, setChosen] = useState<Target | null>(null);
  const target: Target | null = chosen ?? openNow ?? newChat;
  const label = (t: Target) => (t.kind === "session" ? t.title : `New chat · ${ENGINE_NAMES[t.tool]} in ${t.project.name}`);

  useEffect(() => {
    const f = requestAnimationFrame(() => box.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [picks.length]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && (e.preventDefault(), onClose());
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [onClose]);

  // Beside what was picked: under it if it fits, else over it, else in the middle; the whole width less a gutter when narrow.
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    const h = card.current?.offsetHeight ?? 320;
    const width = Math.min(400, innerWidth - 24);
    const left = anchor ? Math.min(Math.max(12, anchor.x), innerWidth - width - 12) : (innerWidth - width) / 2;
    let top = (innerHeight - h) / 2;
    if (anchor && anchor.y + anchor.height + 12 + h < innerHeight - 12) top = anchor.y + anchor.height + 12;
    else if (anchor && anchor.y - 12 - h > 12) top = anchor.y - 12 - h;
    setPos({ left, top: Math.max(12, top), width });
  }, [anchor, picks.length]);

  const send = async () => {
    if (!identity || !target || busy) return;
    setBusy(true);
    setError("");
    try {
      let sid: string;
      let invite: string;
      let title: string;
      if (target.kind === "session") ({ sid, invite, title } = target);
      else {
        const s = await startSession(identity, { path: target.project.path, tool: target.tool, text: "", title: note.trim() || `About ${picks[0]?.component ?? "this"}` });
        ({ sid, invite } = s);
        title = s.title;
      }
      const attachments: Attachment[] = [];
      for (const [i, p] of picks.filter((x) => x.shot).entries()) attachments.push(await uploadFile(sid, invite, identity.id, { url: p.shot!, mediaType: "image/png", filename: `pointed-${i + 1}.png` }));
      await api(identity, `/api/sessions/${encodeURIComponent(sid)}/instruct?invite=${encodeURIComponent(invite)}`, { method: "POST", body: JSON.stringify({ text: pointMessage(note, shown), ...(attachments.length ? { attachments } : {}) }) });
      if (target.kind === "new") openSession(sid, invite);
      onSent({ title, sid, invite });
    } catch (e) {
      setError((e as Error).message || "That didn't send.");
    } finally {
      setBusy(false);
    }
  };

  const first = picks[0]!;
  return (
    <div ref={card} className="pt-card" role="dialog" aria-label="Point at it" style={pos ? { left: pos.left, top: pos.top, width: pos.width } : { visibility: "hidden" }}>
      {shown.map((p, i) => (
        <div key={p.key} className={`pt-pick${i ? " more" : ""}`}>
          <div className="pt-thumb">{p.shot ? <img src={p.shot} alt={`Picture of the ${p.component ?? p.tag}`} /> : <span className="pt-thumb-none" aria-hidden="true" />}</div>
          <div className="pt-facts">
            <div className="pt-f">
              {p.selector.split(" > ").at(-1)}
              {p.component ? ` in ${p.component}` : ""}
            </div>
            {p.source ? <div className="pt-src">{p.source}</div> : <div className="pt-src muted">{p.where === "friday" ? "No source map in this build" : "No source in this page"}</div>}
            {i === 0 && lookLine(p) && <div className="pt-look">{lookLine(p)}</div>}
          </div>
          {picks.length > 1 && (
            <button type="button" className="pt-x" aria-label={`Leave out ${p.component ?? p.tag}`} onClick={() => onRemove(p.key)}>
              <Icon name="x" size={12} />
            </button>
          )}
        </div>
      ))}
      <TextArea
        ref={box}
        className="pt-note"
        aria-label="Your note"
        placeholder={`What should change${first.component ? ` in ${first.component}` : ""}?`}
        value={note}
        minRows={2}
        maxRows={6}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
      />
      {error && (
        <p className="pt-error" role="alert">
          {error}
        </p>
      )}
      <div className="pt-foot">
        <MenuButton
          className="pt-to"
          label="Who gets it"
          compact
          above
          items={() => [
            ...(openNow ? [{ label: openNow.title, sub: "Open now", checked: target?.kind === "session" && target.sid === openNow.sid, onSelect: () => setChosen(openNow) }] : []),
            ...recents
              .filter((r) => r.sid !== openNow?.sid && r.role !== "viewer")
              .slice(0, 6)
              .map((r) => ({ label: r.alias || r.title, checked: target?.kind === "session" && target.sid === r.sid, onSelect: () => setChosen({ kind: "session", sid: r.sid, invite: r.invite, title: r.alias || r.title }) })),
            ...(tool ? projects.slice(0, 6).map((p) => ({ label: `New chat in ${p.name}`, sub: ENGINE_NAMES[tool], icon: "plus" as const, checked: target?.kind === "new" && target.project.path === p.path, onSelect: () => setChosen({ kind: "new", tool, project: p }) })) : []),
          ]}
        >
          {target?.kind === "new" ? <EngineMark tool={target.tool} size={13} /> : <Icon name="chat" size={13} />}
          <span>{target ? label(target) : "Nobody to send to"}</span>
        </MenuButton>
        <span className="pt-grow" />
        <Button variant="ghost" size="sm" onClick={onMore}>
          Point at more
        </Button>
        <Button variant="primary" size="sm" disabled={!target || !identity || busy} loading={busy} onClick={() => void send()}>
          Send
        </Button>
        <Kbd keys="enter" className="pt-kbd-send" />
      </div>
    </div>
  );
}

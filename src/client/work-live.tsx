import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { canvasFrom, canvasOf, columnType, csvRows, tableOf, type CanvasDoc, type ColumnType } from "../artifact-model.js";
import { landed, landedCanvas, visibleWords } from "../live-draft.js";
import { partialJson } from "../partial-json.js";
import type { ArtifactDraft } from "../step-words.js";
import { ANSWER } from "./AnswerParts.js";
import { fitView, ItemInner, itemClass, LinkPills, Links, sizeOf, tagsOf } from "./canvas-draw.js";
import { MessageResponse } from "./components/ai-elements/message.js";
import { Icon } from "./icons.js";
import { colourOf, MateCursor, nameOf, tintOf, type Spot } from "./work-kit.js";
import "./work-live.css";

/**
 * What a mate makes, appearing as the thing itself while it writes it, not as its code (Arun, 2026-11-30: "i want to show the
 * agents actually working and components appearing real time instead of just code being written"): a page drawn as it streams,
 * a canvas's items rising in one after another and its lines drawing themselves, a table as its board, calendar, chart or form, a
 * doc as its page; the mate's pointer moving to what it just added. A change to a page or a canvas lands in place, marked in the
 * mate's colour. Loaded only while a mate is making or changing one (Work.tsx, work-embeds.tsx, work-app.tsx).
 */

export type LiveSize = "big" | "card" | "full";

/** The kind a draft is making: as said, else as its content starts (a page's `<`, a canvas's `{`). */
export function liveKind(d: Pick<ArtifactDraft, "kind" | "typing">): "doc" | "table" | "canvas" | "app" {
  const k = (d.kind ?? "").toLowerCase();
  if (/table|sheet|csv|board|tracker|calendar|chart|form|survey|poll|crm/.test(k)) return "table";
  if (/canvas|whiteboard|diagram|flow/.test(k)) return "canvas";
  if (/app|page|html|site/.test(k)) return "app";
  if (k) return "doc";
  const t = (d.typing ?? "").trimStart();
  return /^</.test(t) ? "app" : /^\{/.test(t) ? "canvas" : "doc";
}

/** A mate making one: drawn as its kind. */
export function LiveMaking({ lane, draft, size }: { lane: string; draft: ArtifactDraft; size: LiveSize }) {
  const kind = liveKind(draft);
  const typed = draft.typing ?? "";
  if (kind === "app") return <LiveApp html={typed} lane={lane} size={size} words="Building the page" />;
  if (kind === "canvas") return <LiveCanvasText json={typed} lane={lane} size={size} />;
  if (kind === "table") return <LiveTable csv={typed} view={draft.view} lane={lane} size={size} />;
  return <LiveDoc md={typed} lane={lane} size={size} />;
}

/** A mate changing a page or a canvas: its change landed on a copy of it, marked. Null for what this doesn't draw. */
export function LiveChange({ lane, draft, kind, body, size, toggle = true }: { lane: string; draft: ArtifactDraft; kind: string; body: string; size: LiveSize; toggle?: boolean }) {
  const html = useMemo(() => (kind === "app" ? landed(body, draft, { html: true }) : null), [kind, body, draft]);
  const canvas = useMemo(() => (kind === "canvas" ? landedCanvas(body, draft) : null), [kind, body, draft]);
  if (kind === "app") return <LiveApp html={html ?? body} lane={lane} size={size} toggle={toggle} mark={draft.content === undefined && draft.replace ? visibleWords(draft.replace).slice(-48) : ""} words={draft.content !== undefined ? "Rewriting the page" : "Changing it"} />;
  if (kind === "canvas") {
    const doc = canvas?.doc ?? canvasOf(body) ?? { items: [], links: [] };
    const was = canvasOf(body);
    return <LiveCanvas doc={doc} lane={lane} size={size} changed={canvas?.changed} ghosts={canvas?.ghosts} newest={canvas?.newest ?? null} known={new Set(was?.items.map((i) => i.id) ?? [])} />;
  }
  return null;
}

// ── A page ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The libraries a page may load (the same public CDNs as its frame's rules, page-csp.ts). */
const CDNS = ["https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://unpkg.com", "https://cdn.tailwindcss.com", "https://esm.sh"];

/**
 * The page a live frame writes (in Friday's frame page, page-csp.ts): a shell that is handed the page as it streams and draws it,
 * a quarter second apart. Safe while half-written: no script of the page's own runs, inline or as a handler (its rules allow only
 * the shell's own, by its nonce), and the page's `<script>`s are taken out; only its libraries from the public CDNs (Tailwind, a
 * font, a chart library) are loaded, once each, so it looks as it will. Its meta, base, frames and objects are dropped (a refresh
 * or a base could take the frame elsewhere). Then it says where the newest part is (or the passage just changed, marked), kept in
 * view, for the mate's pointer. The page as finished, its scripts running, is the App's own frame (work-app.tsx PageFrame).
 */
function shellOf(nonce: string, colour: string): string {
  const own = location.origin;
  const rules = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' ${CDNS.join(" ")} https://fonts.googleapis.com; font-src https://fonts.gstatic.com ${CDNS.join(" ")} data:; img-src ${own} data: blob:; media-src ${own} data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const js = `(function(){var C=${JSON.stringify(colour)},CDN=${JSON.stringify(CDNS)},N=${JSON.stringify(nonce)},head0=null,got={};
var mk=document.createElement('style');mk.textContent='[data-friday-mark]{outline:2px solid '+C+'!important;outline-offset:3px;border-radius:3px;background-color:color-mix(in srgb,'+C+' 13%,transparent)!important}html,body{scrollbar-width:none}::-webkit-scrollbar{display:none}';document.head.appendChild(mk);
function lib(s){try{var u=new URL(s,'https://x.invalid');return CDN.indexOf(u.origin)>=0?u.href:null}catch(e){return null}}
function norm(s){return s.replace(/\\s+/g,' ')}
function find(w){w=norm(w).trim();if(!w)return null;for(var take=[w.length,Math.min(w.length,16)],k=0;k<2;k++){var n=w.slice(-take[k]);var t=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),hit=null;for(var x=t.nextNode();x;x=t.nextNode())if(norm(x.data).indexOf(n)>=0)hit=x;if(hit)return hit.parentElement}return null}
function newest(){var all=document.body.getElementsByTagName('*');for(var i=all.length-1;i>=0;i--){var e=all[i];if(/^(STYLE|BR|HR|SVG|PATH)$/i.test(e.tagName))continue;var r=e.getBoundingClientRect();if(r.width>2&&r.height>2)return e}return null}
var room=60;function put(html,mark){var d=new DOMParser().parseFromString(html,'text/html');
[].forEach.call(d.querySelectorAll('script[src]'),function(s){var u=lib(s.getAttribute('src'));if(u&&!got[u]){got[u]=1;var e=document.createElement('script');e.src=u;e.nonce=N;document.head.appendChild(e)}});
[].forEach.call(d.querySelectorAll('script,meta,base,iframe,frame,object,embed,noscript,link:not([rel~=stylesheet])'),function(n){n.remove()});
var h=d.head.innerHTML;if(h!==head0){head0=h;[].forEach.call(document.head.querySelectorAll('[data-live]'),function(n){n.remove()});[].slice.call(d.head.children).forEach(function(n){var m=document.adoptNode(n);m.setAttribute('data-live','');document.head.insertBefore(m,mk)})}
var de=d.documentElement;['class','lang','dir','data-theme','style'].forEach(function(a){var v=de.getAttribute(a);if(v===null)document.documentElement.removeAttribute(a);else document.documentElement.setAttribute(a,v)});
document.documentElement.replaceChild(document.adoptNode(d.body),document.body);
var t=mark?find(mark):null;if(t)t.setAttribute('data-friday-mark','');var at=t||newest();
if(!at){parent.postMessage({friday:'live-at',none:1},'*');return}
var r=at.getBoundingClientRect(),y=null;
if(t){if(r.top<0||r.bottom>innerHeight)y=scrollY+r.top+r.height/2-innerHeight/2}else if(r.bottom>innerHeight-room||r.top<0)y=scrollY+r.bottom-innerHeight+room+12;
if(y!==null){scrollTo(0,Math.max(0,y));r=at.getBoundingClientRect()}
parent.postMessage({friday:'live-at',x:r.left,y:r.top,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight},'*')}
addEventListener('message',function(e){if(e.source!==parent||!e.data||e.data.friday!=='live')return;room=Math.max(24,Math.min(400,Number(e.data.room)||60));try{put(String(e.data.html||''),String(e.data.mark||''))}catch(x){}});
parent.postMessage({friday:'live-ready'},'*')})();`;
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rules}"><script nonce="${nonce}">${js}</script>`;
}

const nonceOf = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
const hex = (c: string) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : "#3b6fd8");

/** The box's own size, as it changes. */
function useBox() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize({ w: el.clientWidth, h: el.clientHeight });
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/** Whether the person asked for less motion. */
const still = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A page drawn as it streams, the mate's pointer by its newest part (or the passage it is changing). Small, it is the page at a
 * desktop's width shrunk to fit; full (the App's own stage), at its own width. `Code` shows the source instead.
 */
export function LiveApp({ html, lane, size, mark = "", words, toggle = true }: { html: string; lane: string; size: LiveSize; mark?: string; words: string; /** Its Code switch: not inside a tile that is itself a button. */ toggle?: boolean }) {
  const box = useBox();
  const frame = useRef<HTMLIFrameElement>(null);
  const [code, setCode] = useState(false);
  const [ready, setReady] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const colour = colourOf(lane);
  const shell = useMemo(() => shellOf(nonceOf(), hex(colour)), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Drawn at a desktop's width, shrunk to the box (small); at its own width when it has the room.
  const vw = size === "full" ? Math.max(1, box.w) : Math.max(box.w, 1120);
  const scale = box.w ? box.w / vw : 1;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { friday?: string; none?: number; x?: number; y?: number; w?: number; h?: number };
      if (d?.friday === "live-ready") setReady(true);
      else if (d?.friday === "live-at") setAt(d.none ? null : { x: Number(d.x) || 0, y: Number(d.y) || 0, w: Number(d.w) || 0, h: Number(d.h) || 0 });
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  // About four times a second, the newest of it.
  const last = useRef(0);
  const want = useRef({ html, mark });
  want.current = { html, mark };
  useEffect(() => {
    if (!ready || code) return;
    const send = () => {
      last.current = performance.now();
      frame.current?.contentWindow?.postMessage({ friday: "live", ...want.current, room: Math.round(64 / (scaleRef.current || 1)) }, "*");
    };
    const wait = 250 - (performance.now() - last.current);
    if (wait <= 0) return void send();
    const t = setTimeout(send, wait);
    return () => clearTimeout(t);
  }, [html, mark, ready, code]);
  const pre = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (code && pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [code, html]);
  // The pointer by what it just wrote, kept inside the box.
  // Before the page has a body (its styles come first): at its top, setting it up.
  const head = !at && !!html.trim() && !/<body[\s>]/i.test(html);
  const spot: Spot | null = head && box.w ? { x: 18, y: 14, h: 16 } : at && box.w ? { x: Math.min(box.w - 150, Math.max(6, (at.x + Math.min(at.w, 48)) * scale)), y: Math.max(0, Math.min(box.h - 62, at.y * scale)), h: Math.max(12, Math.min(34, at.h * scale)) } : null;
  return (
    <div className={`wl wl-app is-${size}${code ? " is-code" : ""}`} ref={box.ref} style={{ ["--who" as string]: colour }}>
      {!code && (
        <iframe
          ref={frame}
          className="wl-frame"
          name={shell}
          src="/api/frame"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          title={`${nameOf(lane)}'s page, as it is written`}
          tabIndex={-1}
          style={{ width: vw, height: box.h / (scale || 1), transform: scale !== 1 ? `scale(${scale})` : undefined }}
        />
      )}
      {code && (
        <pre className="wl-code" ref={pre}>
          {html.slice(-4000)}
          <i className="art-caret" style={{ color: colour }} />
        </pre>
      )}
      {!code && spot && <MateCursor lane={lane} at={spot} live words={head ? "Setting up its styles" : words} />}
      {toggle && size !== "full" && (
      <button type="button" className={`wl-code-btn${code ? " on" : ""}`} aria-pressed={code} onClick={(e) => (e.stopPropagation(), setReady(false), setCode((c) => !c))} title={code ? "Show the page" : "Show the code"}>
        <Icon name="code" size={12} />
        Code
      </button>
      )}
    </div>
  );
}

// ── A canvas ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A canvas from its JSON as far as it has come (partial-json.ts). */
function LiveCanvasText({ json, lane, size }: { json: string; lane: string; size: LiveSize }) {
  const doc = useMemo(() => canvasFrom(partialJson(json).value, { live: true }) ?? { items: [], links: [] }, [json]);
  const newest = doc.items.at(-1)?.id ?? null;
  return <LiveCanvas doc={doc} lane={lane} size={size} newest={newest} />;
}

/**
 * A canvas drawn live: fitted to what has come so far (the view easing as it grows), each item rising in as it comes and each line
 * drawing itself, the mate's pointer moving to the newest. `known` are there already (a change): they don't rise in again.
 */
export function LiveCanvas({ doc, lane, size, newest, changed, ghosts, known }: { doc: CanvasDoc; lane: string; size: LiveSize; newest: string | null; changed?: ReadonlySet<string>; ghosts?: ReadonlySet<string>; known?: ReadonlySet<string> }) {
  const box = useBox();
  const tags = useMemo(() => tagsOf(doc), [doc]);
  // Room at the foot for the pointer's flag under the newest item.
  const view = useMemo(() => fitView(doc.items, Math.max(1, box.w), Math.max(1, box.h - (size === "full" ? 0 : 34)), size === "full" ? 56 : 18, size === "full" ? 1.1 : 0.9, 0.12), [doc.items, box.w, box.h, size]);
  const fresh = useMemo(() => new Set(doc.links.filter((l) => !known || !known.has(l.from) || !known.has(l.to)).map((l) => `${l.from}>${l.to}`)), [doc.links, known]);
  const it = newest ? doc.items.find((x) => x.id === newest) : undefined;
  const spot: Spot | null = it && box.w ? (() => {
    const [w, h] = sizeOf(it);
    const hh = Math.max(10, Math.min(30, h * view.z * 0.7));
    return { x: Math.min(box.w - 150, view.x + (it.x + Math.min(w * 0.72, w - 12)) * view.z), y: Math.min(box.h - 58 - hh, view.y + it.y * view.z), h: hh };
  })() : null;
  const words = !it ? "Sketching it" : changed?.has(it.id) && known?.has(it.id) ? "Changing this" : it.type === "step" ? "Adding a step" : it.type === "note" ? "Writing a note" : it.type === "frame" ? "Framing it" : it.type === "image" ? "Placing a picture" : "Adding it";
  let fresh_ = 0;
  return (
    <div className={`wl wl-canvas cv-board is-${size}`} ref={box.ref} style={{ ["--who" as string]: colourOf(lane), backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${20 * view.z}px ${20 * view.z}px` }}>
      <div className={`art-world wl-world${still() ? "" : " eased"}`} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <Links doc={doc} fresh={fresh} />
        {doc.items.map((i) => {
          const [w, h] = sizeOf(i);
          // A new one by its place among the new (its id may still be coming), so it rises in once.
          const key = known?.has(i.id) ? i.id : `n${fresh_++}`;
          return (
            <div key={key} data-item={i.id} className={itemClass(i, `${known?.has(i.id) ? "" : " is-new"}${ghosts?.has(i.id) ? " is-ghost" : changed?.has(i.id) && known?.has(i.id) ? " is-changed" : ""}`)} style={{ left: i.x, top: i.y, width: w, height: h }}>
              <ItemInner it={i} tag={tags.get(i.id)} />
            </div>
          );
        })}
        <LinkPills doc={doc} fresh={fresh} />
      </div>
      {spot && <MateCursor lane={lane} at={spot} live words={words} />}
    </div>
  );
}

// ── A table, as its view ─────────────────────────────────────────────────────────────────────────────────────────────────────

const LiveChart = lazy(() =>
  import("./work-table.js").then((m) => ({
    default: ({ t, types, set, height }: { t: { cols: string[]; rows: string[][] }; types: ColumnType[]; set?: { x?: string; y?: string[]; type?: string }; height: number }) => {
      const c = m.chartOf(t, types, set ? { ...(set.x ? { x: set.x } : {}), ...(set.y ? { y: set.y } : {}), ...(set.type === "line" || set.type === "bar" ? { type: set.type } : {}) } : undefined);
      return <m.ChartSvg t={t} types={types} x={c.x} ys={c.ys} type={c.type} height={height} />;
    },
  })),
);

/** A table drawn as the view it will open in while its rows come: a board's cards, a calendar's days, a chart, a form's questions. */
function LiveTable({ csv, view, lane, size }: { csv: string; view?: ArtifactDraft["view"]; lane: string; size: LiveSize }) {
  // The last line is still being typed: a row comes once it has its first cell.
  const t = useMemo(() => {
    const all = tableOf(csv);
    return { cols: all.cols, rows: all.rows.filter((r) => (r[0] ?? "").trim()) };
  }, [csv]);
  const types = useMemo(() => t.cols.map((c, j) => columnType(c, t.rows.map((r) => r[j] ?? ""))), [t]);
  const box = useRef<HTMLDivElement>(null);
  const v = view?.view ?? "grid";
  useLayoutEffect(() => {
    const el = box.current;
    if (el && v !== "chart") el.scrollTop = el.scrollHeight;
  }, [t, v]);
  const colour = colourOf(lane);
  if (v === "chart" && t.rows.length)
    return (
      <div className={`wl wl-table wl-chart is-${size}`} style={{ ["--who" as string]: colour }}>
        <Suspense fallback={null}>
          <LiveChart t={t} types={types} set={view?.chart} height={size === "full" ? 300 : 150} />
        </Suspense>
      </div>
    );
  if (v === "board") {
    const named = view?.groupBy ? t.cols.findIndex((c) => c.toLowerCase() === view.groupBy!.toLowerCase()) : -1;
    const g = named >= 0 ? named : Math.max(1, types.findIndex((x, k) => x === "status" && k > 0));
    // The row still being typed shows once its column is there (not as a "—" column of its own).
    const rows = t.rows.filter((r, i) => i < t.rows.length - 1 || (r[g] ?? "").trim());
    const groups = [...new Set(rows.map((r) => r[g] ?? ""))];
    const lastRow = rows.length - 1;
    return (
      <div className={`wl wl-table wl-board is-${size}`} ref={box} style={{ ["--who" as string]: colour }}>
        {groups.map((grp) => (
          <div key={grp} className="wl-col">
            <span className="wl-col-h">
              <i className={`art-tint ${tintOf(grp || "—")}`}>{grp || "—"}</i>
              <em>{rows.filter((r) => (r[g] ?? "") === grp).length}</em>
            </span>
            {rows.map((r, i) =>
              (r[g] ?? "") === grp ? (
                <div key={i} className={`wl-card${i === lastRow ? " is-newest" : ""}`}>
                  <b>{r[0]}</b>
                  {r.slice(1).filter((c, j) => j + 1 !== g && c.trim()).slice(0, 2).map((c, j) => <small key={j}>{c}</small>)}
                </div>
              ) : null,
            )}
          </div>
        ))}
        {!groups.length && <Waiting lane={lane} />}
      </div>
    );
  }
  if (v === "calendar") {
    const named = view?.dateCol ? t.cols.findIndex((c) => c.toLowerCase() === view.dateCol!.toLowerCase()) : -1;
    const dc = named >= 0 ? named : types.findIndex((x) => x === "date");
    const dates = t.rows.map((r) => /^(\d{4})-(\d{2})-(\d{2})/.exec((r[dc] ?? "").trim()));
    const first = dates.find(Boolean);
    const y = first ? Number(first[1]) : new Date().getFullYear();
    const m = first ? Number(first[2]) - 1 : new Date().getMonth();
    const start = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const cells = Array.from({ length: Math.ceil((start + days) / 7) * 7 }, (_, i) => i - start + 1);
    return (
      <div className={`wl wl-table wl-cal is-${size}`} style={{ ["--who" as string]: colour }}>
        <span className="wl-cal-h">{new Date(y, m, 1).toLocaleDateString([], { month: "long", year: "numeric" })}</span>
        <div className="wl-cal-grid">
          {cells.map((d, i) => (
            <div key={i} className={`wl-day${d < 1 || d > days ? " out" : ""}`}>
              {d >= 1 && d <= days && <span>{d}</span>}
              {t.rows.map((r, k) => (dates[k] && Number(dates[k]![1]) === y && Number(dates[k]![2]) - 1 === m && Number(dates[k]![3]) === d ? <i key={k} className={k === t.rows.length - 1 ? "is-newest" : ""}>{r[0]}</i> : null))}
            </div>
          ))}
        </div>
      </div>
    );
  }
  const rows = csvRows(csv, 60);
  return (
    <div className={`wl wl-table wl-grid is-${size}`} ref={box} style={{ ["--who" as string]: colour }}>
      <table className="work-making-sheet">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i === rows.length - 1 && i ? "is-newest" : ""}>
              {r.map((c, j) => (i ? <td key={j}>{c}</td> : <th key={j}>{c}</th>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Waiting({ lane }: { lane: string }) {
  return <span className="wl-wait">{nameOf(lane)} is starting…</span>;
}

// ── A doc ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A doc drawn as its page as it is written, kept at its newest line, the mate's pointer at the end of the newest block. */
function LiveDoc({ md, lane, size }: { md: string; lane: string; size: LiveSize }) {
  const box = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    el.querySelectorAll("[data-caret]").forEach((x) => x.removeAttribute("data-caret"));
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => ((n.parentElement?.closest(".art-cur") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)) });
    let lastText: Text | null = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent?.trim()) lastText = n as Text;
    lastText?.parentElement?.setAttribute("data-caret", "");
    if (!lastText) return setSpot(null);
    const r = document.createRange();
    r.setStart(lastText, Math.max(0, lastText.data.trimEnd().length - 1));
    r.setEnd(lastText, lastText.data.trimEnd().length);
    const rect = [...r.getClientRects()].at(-1);
    const b = el.getBoundingClientRect();
    setSpot(rect ? { x: Math.min(b.width - 150, rect.right - b.left + 6), y: rect.top - b.top + el.scrollTop, h: rect.height } : null);
  }, [md]);
  return (
    <div ref={box} className={`wl wl-doc is-${size} work-making-doc`} style={{ ["--who" as string]: colourOf(lane) }}>
      <MessageResponse {...ANSWER}>{md || " "}</MessageResponse>
      {spot && <MateCursor lane={lane} at={spot} live words="Writing it" />}
    </div>
  );
}

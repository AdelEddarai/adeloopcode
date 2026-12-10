import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Streamdown } from "streamdown";
import type { UiCard, VisualAs, VisualItem } from "../gen-ui-model.js";
import { showCanvas } from "./canvas-open.js";
import { Icon, type IconName } from "./icons.js";
import { PICK_JS } from "./page-pick.js";
import { openInPreview } from "./previewBus.js";
import { csvRows, DocCtx, DOC_PARTS, PageFrame, Sheet, type DocLinks } from "./WorkPanels.js";
import "./gen-ui-visual.css";

/**
 * What an agent showed with the friday server's show tool (gen-ui.ts; spec 18, Arun, 2026-11-30: "letting the coding tools them self
 * display whatever they do on the chat"), drawn as it is: a picture, a video, a PDF, a Markdown doc as a document, a CSV as a
 * table, an HTML page working, a page it serves. One item large in the chat; several as a row of cards (the result cards Arun
 * likes: a preview, a title, one line of facts, small actions); either opens full size in the side panel's Canvas (canvas-pane.tsx).
 */

/** A shown file's address through the session (work-files.ts shownFile). */
export const fileSrc = (sid: string, invite: string, abs: string) => `/api/sessions/${encodeURIComponent(sid)}/work/file?invite=${encodeURIComponent(invite)}&abs=${encodeURIComponent(abs)}`;

const KIND_WORD: Record<VisualAs, string> = { image: "Picture", video: "Video", audio: "Sound", pdf: "PDF", doc: "Doc", sheet: "Table", page: "Page", text: "Text", url: "Live page" };
export const KIND_ICON: Record<VisualAs, IconName> = { image: "image", video: "play", audio: "mic", pdf: "file", doc: "file", sheet: "grid", page: "webBrowser", text: "file", url: "globe" };
const sizeWord = (n?: number) => (n === undefined ? "" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
/** Its one line of facts: what it is and how big, or where it is served. */
export const factsOf = (i: VisualItem) => (i.url ? host(i.url) : [KIND_WORD[i.as ?? "text"], sizeWord(i.size)].filter(Boolean).join(" · "));
export const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Where a shown file sits among the session's folders (for a page's pictures beside it), or null outside them. */
export function fileOf(abs: string, roots: string[]): { root: number; path: string } | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const a = norm(abs);
  for (let i = 0; i < roots.length; i++) {
    const r = norm(roots[i]!);
    if (r && a.startsWith(`${r}/`)) return { root: i, path: a.slice(r.length + 1) };
  }
  return null;
}

/** A shown file's text (a doc, a sheet, a page), read again when its card changes. */
function useText(url: string, on: boolean): { text: string | null; failed: string } {
  const [got, setGot] = useState<{ url: string; text: string | null; failed: string }>({ url: "", text: null, failed: "" });
  useEffect(() => {
    if (!on) return;
    let gone = false;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status === 404 ? "It isn't there any more." : `It couldn't be read (${r.status}).`))))
      .then((text) => !gone && setGot({ url, text, failed: "" }))
      .catch((e: Error) => !gone && setGot({ url, text: null, failed: e.message || "It couldn't be read." }));
    return () => {
      gone = true;
    };
  }, [url, on]);
  return got.url === url ? got : { text: null, failed: "" };
}

/** Opens a shown item full size: a live page in the Browser, anything else in the Canvas. */
export function openItem(sid: string, card: UiCard, id: string, lane: string, at: number): void {
  const item = card.shown?.[at];
  if (item?.url) {
    openInPreview(item.url, sid, "new");
    dispatchEvent(new CustomEvent("friday:open-preview", { detail: { sid } }));
    return;
  }
  showCanvas(sid, { kind: "visual", card, id, lane, at });
}

export type ItemSize = "inline" | "tile" | "big";
type ItemProps = { item: VisualItem; sid: string; invite: string; roots: string[]; size: ItemSize; /** A page that can say what is under a marked part (canvas-pane.tsx). */ pickable?: boolean };

/** One shown item, drawn as what it is, at the size asked: in the chat, on a card, or full size. */
export function ItemView({ item, sid, invite, roots, size, pickable }: ItemProps) {
  const src = item.path ? fileSrc(sid, invite, item.path) : "";
  const reads = item.as === "doc" || item.as === "sheet" || item.as === "page" || item.as === "text";
  const { text, failed } = useText(src, reads && !!src);
  if (item.url)
    return (
      <div className={`vz-url vz-${size}`}>
        <Icon name="globe" size={size === "tile" ? 22 : 16} />
        <span>{host(item.url)}</span>
      </div>
    );
  if (!src) return null;
  if (failed && text === null)
    return (
      <div className={`vz-gone vz-${size}`} role="alert">
        <Icon name="file" size={16} />
        <span>{failed}</span>
      </div>
    );
  switch (item.as) {
    case "image":
      return <img className={`vz-img vz-${size}`} src={src} alt={item.label} loading="lazy" draggable={false} />;
    case "video":
      return size === "tile" ? (
        <span className="vz-video-tile">
          <video src={`${src}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
          <span className="vz-play" aria-hidden="true">
            <Icon name="play" size={14} />
          </span>
        </span>
      ) : (
        <video className={`vz-video vz-${size}`} src={src} controls preload="metadata" playsInline />
      );
    case "audio":
      return size === "tile" ? <Icon name="mic" size={24} /> : <audio className="vz-audio" src={src} controls preload="metadata" />;
    case "pdf":
      return size === "tile" ? <PaperTile /> : <iframe className={`vz-pdf vz-${size}`} src={src} title={item.label} />;
    case "doc":
      return text === null ? <Wait size={size} /> : <DocBody text={text} abs={item.path!} sid={sid} invite={invite} size={size} />;
    case "sheet":
      return text === null ? <Wait size={size} /> : <SheetBody text={text} label={item.label} size={size} />;
    case "page": {
      if (text === null) return <Wait size={size} />;
      const at = fileOf(item.path!, roots);
      const frame = <PageFrame html={text} sid={sid} invite={invite} file={at ?? { root: 0, path: nameOf(item.path!) }} noFolder={!at} className={size === "tile" ? "art-thumb-frame vz-page" : `vz-page vz-${size}`} {...(pickable ? { script: PICK_JS } : {})} />;
      return size === "tile" ? <span className="vz-page-tile">{frame}</span> : frame;
    }
    default:
      return text === null ? <Wait size={size} /> : <pre className={`vz-text vz-${size}`}>{size === "big" ? text : text.split("\n").slice(0, size === "tile" ? 8 : 40).join("\n")}</pre>;
  }
}

const Wait = ({ size }: { size: ItemSize }) => <div className={`vz-wait vz-${size}`} aria-busy="true" />;

/** A PDF on a card: a page. */
const PaperTile = () => (
  <span className="vz-paper" aria-hidden="true">
    <b />
    <i />
    <i className="s" />
    <i />
    <i />
    <i className="s" />
  </span>
);

/** A Markdown file as a document, its pictures beside it from the folder. */
function DocBody({ text, abs, sid, invite, size }: { text: string; abs: string; sid: string; invite: string; size: ItemSize }) {
  const links = useMemo<DocLinks>(() => {
    const dir = abs.replace(/[\\/][^\\/]*$/, "");
    return { files: [], root: 0, open: () => {}, picture: (p) => (/^(https?:|data:|blob:)/i.test(p) ? p : fileSrc(sid, invite, p.startsWith("/") || /^[a-z]:[\\/]/i.test(p) ? p : `${dir}/${p.replace(/^\.\//, "")}`)) };
  }, [abs, sid, invite]);
  return (
    <div className={`vz-doc vz-${size}`}>
      <article className="work-prose">
        <DocCtx.Provider value={links}>
          <Streamdown mode="static" parseIncompleteMarkdown={false} controls={false} components={DOC_PARTS}>
            {size === "tile" ? text.slice(0, 1200) : text}
          </Streamdown>
        </DocCtx.Provider>
      </article>
    </div>
  );
}

/** A CSV as a table: whole in the Canvas, its first rows in the chat. */
function SheetBody({ text, label, size }: { text: string; label: string; size: ItemSize }) {
  const rows = useMemo(() => csvRows(text), [text]);
  if (size === "big") return <Sheet title={label} rows={rows} onPath={() => {}} has={() => false} />;
  const head = rows[0] ?? [];
  const body = rows.slice(1, size === "tile" ? 4 : 9);
  const cols = Math.min(size === "tile" ? 3 : 6, head.length);
  return (
    <div className={`vz-sheet vz-${size}`}>
      <table>
        <thead>
          <tr>{head.slice(0, cols).map((h, i) => <th key={i}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {body.map((r, i) => (
            <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j}>{r[j] ?? ""}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {size === "inline" && rows.length > 9 && <p className="vz-more">{(rows.length - 9).toLocaleString()} more rows</p>}
    </div>
  );
}

type VisualProps = { card: UiCard; id: string; lane: string; sid: string; invite: string; roots: string[]; shell: (aside: ReactNode, body: ReactNode) => ReactNode };

/** A show card that isn't to pick from: one item large, or a row of cards. */
export function VisualCard({ card, id, lane, sid, invite, roots, shell }: VisualProps) {
  const items = card.shown ?? [];
  const open = (at: number) => openItem(sid, card, id, lane, at);
  if (items.length === 1) {
    const item = items[0]!;
    const big = item.as === "page" || item.as === "pdf" || item.as === "image" || item.as === "doc" || item.as === "sheet" || item.as === "video";
    return shell(
      <>
        <span className="vz-facts">{factsOf(item)}</span>
        {item.path && (
          <a className="gb ghost vz-icon" href={fileSrc(sid, invite, item.path)} download={nameOf(item.path)} title={`Download ${nameOf(item.path)}`} aria-label={`Download ${nameOf(item.path)}`}>
            <Icon name="download" size={14} />
          </a>
        )}
        <button type="button" className="gb ghost vz-icon" onClick={() => open(0)} title={item.url ? "Open in the Browser" : "Open it big"} aria-label={item.url ? "Open in the Browser" : "Open it big"}>
          <Icon name={item.url ? "external" : "expand"} size={14} />
        </button>
      </>,
      <div className={`vz-stage vz-as-${item.as}`} {...(big ? { onDoubleClick: () => open(0) } : {})}>
        {item.url ? (
          <button type="button" className="vz-url-open" onClick={() => open(0)}>
            <Icon name="globe" size={16} />
            <span>{host(item.url)}</span>
            <span className="vz-url-go">Open in the Browser</span>
          </button>
        ) : (
          <ItemView item={item} sid={sid} invite={invite} roots={roots} size="inline" />
        )}
      </div>,
    );
  }
  return shell(
    null,
    <div className="vz-row" data-n={Math.min(items.length, 3)} role="list">
      {items.map((item, i) => (
        <div key={item.label} className="vz-card" role="listitem">
          <button type="button" className={`vz-tile vz-as-${item.as}`} onClick={() => open(i)} aria-label={`Open ${item.label}`} title={item.url ? `Open ${host(item.url)} in the Browser` : `Open ${item.label} big`}>
            <ItemView item={item} sid={sid} invite={invite} roots={roots} size="tile" />
          </button>
          <div className="vz-card-text">
            <b title={item.path ?? item.url}>{item.label}</b>
            <span>{item.note || factsOf(item)}</span>
          </div>
          <div className="vz-card-acts">
            <button type="button" className="gb" onClick={() => open(i)}>
              {item.url ? "Open" : item.as === "video" || item.as === "audio" ? "Play" : "Open"}
            </button>
            {item.path && (
              <a className="gb ghost vz-icon" href={fileSrc(sid, invite, item.path)} download={nameOf(item.path)} title={`Download ${nameOf(item.path)}`} aria-label={`Download ${nameOf(item.path)}`}>
                <Icon name="download" size={13} />
              </a>
            )}
          </div>
        </div>
      ))}
    </div>,
  );
}

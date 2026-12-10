/**
 * Going to a name's definition from Friday's own file and diff views (Arun, 2026-11-30, mock 4 in Friday Work HQ/product/designs/
 * 2026-11-30-sessions-plus): ⌘-click a name (Ctrl-click off a Mac), or F12 with the cursor on it, and a small card lists where it is
 * defined and where it is used, found by searching the folder (symbols.ts). A row opens the file at that line. Any language, nothing
 * to install; the IDE keeps its own full language features.
 */
import { lazy, Suspense, useState, type ReactNode } from "react";
import { SYMBOL } from "../symbols.js";

/** The card itself (SymbolCard.tsx), loaded the first time a name is looked up: the session screen doesn't wait on it. */
const SymbolCard = lazy(() => import("./SymbolCard.js"));

const WORD = /[\w$]/;

/** The identifier around a point in some text, or "". */
export function wordAt(text: string, at: number): string {
  let a = Math.min(at, text.length);
  let b = a;
  while (a > 0 && WORD.test(text[a - 1]!)) a--;
  while (b < text.length && WORD.test(text[b]!)) b++;
  const w = text.slice(a, b);
  return SYMBOL.test(w) ? w : "";
}

/** The word under the pointer, read from the text the browser puts there. */
function wordFromPoint(x: number, y: number): string {
  const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const pos = d.caretPositionFromPoint?.(x, y);
  const node = pos?.offsetNode ?? d.caretRangeFromPoint?.(x, y)?.startContainer;
  const offset = pos?.offset ?? d.caretRangeFromPoint?.(x, y)?.startOffset ?? 0;
  return node?.nodeType === Node.TEXT_NODE ? wordAt(node.textContent ?? "", offset) : "";
}

/** The word at the text cursor or selection, for F12. */
function wordAtCursor(): string {
  const s = window.getSelection();
  if (!s?.anchorNode) return "";
  const picked = s.toString().trim();
  if (picked && SYMBOL.test(picked)) return picked;
  let node: Node | null = s.anchorNode;
  let at = s.anchorOffset;
  // A cursor between two pieces of a line (an editor draws each token in its own element): the text just after it, or the end
  // of the text just before.
  if (node.nodeType !== Node.TEXT_NODE) {
    const after = node.childNodes[at] ?? null;
    const before = at > 0 ? (node.childNodes[at - 1] ?? null) : null;
    const textIn = (n: Node | null, last: boolean): Node | null => {
      if (!n) return null;
      if (n.nodeType === Node.TEXT_NODE) return n;
      const kids = [...n.childNodes];
      for (const k of last ? kids.reverse() : kids) {
        const t = textIn(k, last);
        if (t) return t;
      }
      return null;
    };
    const a = textIn(after, false);
    const b = textIn(before, true);
    node = a ?? b;
    at = a ? 0 : (b?.textContent?.length ?? 0);
    // Both sides, so a cursor right after a name still finds it.
    const left = b ? wordAt(b.textContent ?? "", b.textContent?.length ?? 0) : "";
    const right = a ? wordAt(a.textContent ?? "", 0) : "";
    if (right || left) return right || left;
  }
  return node ? wordAt(node.textContent ?? "", at) : "";
}

export interface Asked {
  name: string;
  from: string;
  x: number;
  y: number;
}

/**
 * Wraps a view of code: ⌘-click and F12 in it look the name up in the session's folder. `path`: the file shown, or, for a diff of
 * several files, read from the nearest `data-path` around what was clicked.
 */
export function SymbolArea({ sid, invite, lane, path = "", children }: { sid: string; invite: string; lane?: string | undefined; path?: string; children: ReactNode }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const fileOf = (el: Element | null) => (el?.closest("[data-path]") as HTMLElement | null)?.dataset.path ?? path;
  return (
    <div
      className="sym-area"
      onClickCapture={(e) => {
        const mac = /Mac/.test(navigator.platform);
        if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
        const name = wordFromPoint(e.clientX, e.clientY);
        if (!name) return;
        e.preventDefault();
        e.stopPropagation();
        setAsked({ name, from: fileOf(e.target as Element), x: e.clientX, y: e.clientY });
      }}
      onKeyDownCapture={(e) => {
        if (e.key !== "F12") return;
        const name = wordAtCursor();
        if (!name) return;
        e.preventDefault();
        const r = window.getSelection()?.getRangeAt(0)?.getBoundingClientRect();
        setAsked({ name, from: fileOf(e.target as Element), x: r?.left ?? 200, y: r?.bottom ?? 200 });
      }}
    >
      {children}
      {asked && (
        <Suspense fallback={null}>
          <SymbolCard key={`${asked.name}|${asked.x}|${asked.y}`} sid={sid} invite={invite} lane={lane} asked={asked} onClose={() => setAsked(null)} />
        </Suspense>
      )}
    </div>
  );
}

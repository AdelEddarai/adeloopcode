import { canvasFrom, canvasOf, type CanvasDoc } from "./artifact-model.js";
import { isCut, partialJson } from "./partial-json.js";
import { DRAFT_MAX, type ArtifactDraft } from "./step-words.js";

/**
 * A mate's change drawn landed while it is still writing it (Arun, 2026-11-30: "show the agents actually working and components
 * appearing real time instead of just code being written"): its draft (step-words.ts ArtifactDraft) applied to a copy of what is
 * there, so a page or a canvas shows the change in place, as the thing itself, before it is saved. Never saved from here: the real
 * change comes as the call finishes.
 */

/**
 * The text with the draft's edits in: those written out whole, then the one under way as far as it has come (`whole` only once it
 * is whole: a canvas's JSON cut in the middle of a replacement wouldn't read). Written anew: its content so far. Null when the
 * draft changes nothing that can be drawn (a passage it quotes isn't there).
 */
export function landed(body: string, d: ArtifactDraft, opts: { whole?: boolean; html?: boolean } = {}): string | null {
  if (d.content !== undefined) return d.content;
  let text = body;
  for (const e of d.edits ?? []) {
    const at = text.indexOf(e.find);
    if (at >= 0) text = text.slice(0, at) + e.replace + text.slice(at + e.find.length);
  }
  // Between edits (the next one's passage not quoted whole yet): those written so far.
  if (!d.find) return text === body ? null : text;
  const at = text.indexOf(d.find);
  if (at < 0) return d.edits?.length ? text : null;
  if (opts.whole && d.open !== false) return text === body ? null : text;
  const rep = d.replace ?? d.typing ?? "";
  // A page's replacement half-typed: its open tags closed where it has come to, so the rest of the page isn't swallowed by them.
  return text.slice(0, at) + (opts.html && d.open !== false ? balanceHtml(rep) : rep) + text.slice(at + d.find.length);
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** HTML cut off: a tag cut in half dropped, and the tags it left open closed, innermost first. */
export function balanceHtml(html: string): string {
  const cut = html.replace(/<[^>]*$/, "");
  const open: string[] = [];
  for (const m of cut.matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
    const tag = m[2]!.toLowerCase();
    if (VOID.has(tag) || m[3]) continue;
    if (!m[1]) open.push(tag);
    else {
      const k = open.lastIndexOf(tag);
      if (k >= 0) open.splice(k);
    }
  }
  return cut + open.reverse().map((t) => `</${t}>`).join("");
}

/** Whether a draft has something to draw landed: a passage it is changing, edits written whole, or the whole of it anew. */
export const draws = (d: ArtifactDraft | undefined): d is ArtifactDraft => !!d && (d.content !== undefined || !!d.find || !!d.edits?.length);

/** The words of a passage once drawn: an HTML replacement's text, for finding it on the page and marking it. */
export const visibleWords = (html: string) =>
  html
    .replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/gi, " ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&[a-z#0-9]+;?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface LandedCanvas {
  doc: CanvasDoc;
  /** Items new or changed from the saved canvas: marked in the mate's colour. */
  changed: Set<string>;
  /** Items of the saved canvas a redraw hasn't come to yet: shown faint until it does (or doesn't). */
  ghosts: Set<string>;
  /** The item it is on: the last it changed or added. */
  newest: string | null;
}

/** A canvas with a mate's change landed: its edits (each whole) or its redraw so far, read tolerantly (partial-json.ts). */
export function landedCanvas(body: string, d: ArtifactDraft): LandedCanvas | null {
  const was = canvasOf(body) ?? { items: [], links: [] };
  const text = landed(body, d, { whole: true });
  if (text === null) return null;
  const doc = d.content !== undefined ? canvasFrom(partialJson(text).value, { live: true }) : (canvasOf(text) ?? canvasFrom(partialJson(text).value, { live: true }));
  if (!doc) return null;
  const before = new Map(was.items.map((i) => [i.id, JSON.stringify(i)]));
  const changed = new Set(doc.items.filter((i) => before.get(i.id) !== JSON.stringify(i)).map((i) => i.id));
  const ids = new Set(doc.items.map((i) => i.id));
  const ghosts = new Set<string>();
  if (d.content !== undefined) {
    for (const i of was.items) if (!ids.has(i.id)) ghosts.add(i.id);
    // Faint, beside what it is redrawing.
    doc.items = [...was.items.filter((i) => ghosts.has(i.id)), ...doc.items];
    const linked = new Set(doc.links.map((l) => `${l.from}>${l.to}`));
    doc.links = [...doc.links, ...was.links.filter((l) => (ghosts.has(l.from) || ghosts.has(l.to)) && !linked.has(`${l.from}>${l.to}`))];
  }
  const order = doc.items.filter((i) => changed.has(i.id));
  return { doc, changed, ghosts, newest: order.at(-1)?.id ?? null };
}

/**
 * The parts of a draft read as JSON (partial-json.ts), which the runner adds to step-words.ts artifactDraft's (kept out of that
 * module, which every page loads): a table's chart as it will open, and the edits already written out whole before the one under
 * way, so they are drawn landed too.
 */
export function withDraftParts(d: ArtifactDraft | null, partial: string): ArtifactDraft | null {
  if (!d) return d;
  if (d.act === "make") {
    const at = /"chart"\s*:\s*/.exec(partial);
    const c = at ? (partialJson(partial, at.index + at[0].length).value as { x?: unknown; y?: unknown; type?: unknown } | undefined) : undefined;
    if (!c || typeof c !== "object") return d;
    const chart = { ...(typeof c.x === "string" ? { x: c.x } : {}), ...(Array.isArray(c.y) ? { y: c.y.filter((y): y is string => typeof y === "string") } : {}), ...(typeof c.type === "string" ? { type: c.type } : {}) };
    return Object.keys(chart).length ? { ...d, view: { ...d.view, chart } } : d;
  }
  if (d.act !== "edit") return d;
  const at = /"edits"\s*:\s*/.exec(partial);
  const all = at ? partialJson(partial, at.index + at[0].length).value : undefined;
  // With a passage under way (`find`), it is the last: the ones before it. Else every one written out whole.
  const whole = (e: unknown): e is { find: string; replace: string } => !!e && !isCut(e) && typeof (e as { find?: unknown }).find === "string" && typeof (e as { replace?: unknown }).replace === "string";
  const done = (Array.isArray(all) ? (d.find ? all.slice(0, -1) : all) : []).filter(whole);
  const cap = (x: string) => (x.length > DRAFT_MAX ? x.slice(0, DRAFT_MAX) : x);
  return done.length ? { ...d, edits: done.map((e) => ({ find: cap(e.find), replace: cap(e.replace) })) } : d;
}

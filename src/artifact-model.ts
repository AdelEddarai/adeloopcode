/**
 * What an artifact is, apart from where it is kept (artifacts.ts) or how it is drawn (client/Work.tsx), for both: its four kinds
 * and what each holds (Arun, 2026-11-30: "instead of having so many different artifact types maybe we can combine some of them make
 * it easier to be grouped and accessible"). No Node, no React.
 *
 *   doc     write it: Markdown; shown as a Page, an Email or post (meta.email), or Slides (a slide a heading, or `---` between)
 *   table   organise it: CSV, its first row the columns; seen as a Grid, Board, Calendar, Chart or Form
 *   canvas  sketch it: JSON, { items, links }: notes, text, shapes, steps, pictures and frames, and the lines between them
 *   app     build it: one HTML page, working, beside its code
 */

export type ArtifactKind = "doc" | "table" | "canvas" | "app";
export const ARTIFACT_KINDS: readonly ArtifactKind[] = ["doc", "table", "canvas", "app"];
export const KIND_WORD: Record<ArtifactKind, string> = { doc: "Doc", table: "Table", canvas: "Canvas", app: "App" };
export const KIND_VERB: Record<ArtifactKind, string> = { doc: "Write it", table: "Organise it", canvas: "Sketch it", app: "Build it" };

export type DocFormat = "page" | "email" | "slides";
export type Channel = "mail" | "linkedin" | "x" | "slack";
/** A table is one of these, as it was made; there is no Form (Arun, 2026-11-30: "get rid of form it is usless"). */
export type TableView = "grid" | "board" | "calendar" | "chart";
export type ColumnType = "text" | "number" | "money" | "percent" | "date" | "status" | "person" | "check" | "link";

export interface ArtifactMeta {
  /** A doc: how it is shown. */
  format?: DocFormat;
  /** A doc as an email or a post: whom to, its subject, where it goes, and when it is to go (asked of the mate, with your OK). */
  email?: { to?: string; subject?: string; channel?: Channel; sendAt?: string };
  /** A table: the view it opens in. */
  view?: TableView;
  /** A table: each column's type, by its name (the rest are text). */
  types?: Record<string, ColumnType>;
  /** A table's Board: the column it groups by (a status column, else the first with few values). */
  groupBy?: string;
  /** A table's Calendar: its date column. */
  dateCol?: string;
  /** A table's Chart: what runs along it and what is measured. */
  chart?: { x?: string; y?: string[]; type?: "bar" | "line" };
  /** A table's Form: a line over its questions. */
  intro?: string;
  /** A table's Form: each question's kind and choices, by its column (the rest as their answers suggest: questionsOf). */
  questions?: Record<string, { type?: QuestionType; options?: string[]; required?: boolean }>;
}

/** The kind a word names, and the format or view it implies: "email" is a doc as an email, "board" a table as a Board. */
export function kindOf(word: unknown): { kind: ArtifactKind; meta?: ArtifactMeta } | null {
  const raw = String(word ?? "").toLowerCase().trim();
  return kindOfWord(raw) ?? kindOfWord(raw.replace(/s$/, ""));
}
function kindOfWord(w: string): { kind: ArtifactKind; meta?: ArtifactMeta } | null {
  if (/^(doc|document|text|brief|report|note|markdown|md|page ?doc|writeup|write-up|spec|prd|memo)$/.test(w)) return { kind: "doc" };
  if (/^(email|e-mail|mail|post|linkedin|tweet|x post|slack|message|draft)$/.test(w)) return { kind: "doc", meta: { format: "email", email: { channel: /linkedin/.test(w) ? "linkedin" : /tweet|x post/.test(w) ? "x" : /slack/.test(w) ? "slack" : "mail" } } };
  if (/^(deck|slide|presentation|pitch)$/.test(w)) return { kind: "doc", meta: { format: "slides" } };
  if (/^(table|sheet|spreadsheet|csv|data|tracker|crm|list|database|budget)$/.test(w)) return { kind: "table" };
  if (/^(board|kanban)$/.test(w)) return { kind: "table", meta: { view: "board" } };
  if (/^(calendar|schedule|roadmap|timeline)$/.test(w)) return { kind: "table", meta: { view: "calendar" } };
  if (/^(chart|graph)$/.test(w)) return { kind: "table", meta: { view: "chart" } };
  if (/^(form|survey|poll|questionnaire)$/.test(w)) return { kind: "table" };
  if (/^(canvas|whiteboard|diagram|flowchart|flow|mind ?map|mood ?board|org ?chart|sketch)$/.test(w)) return { kind: "canvas" };
  if (/^(app|page|html|web ?page|site|website|landing ?page|dashboard|tool)$/.test(w)) return { kind: "app" };
  return null;
}

/** An artifact kept before the four kinds, as one of them. */
export function fromOldKind(kind: string): { kind: ArtifactKind; meta?: ArtifactMeta } {
  if (kind === "page") return { kind: "app" };
  if (kind === "sheet") return { kind: "table" };
  if (kind === "deck") return { kind: "doc", meta: { format: "slides" } };
  return ARTIFACT_KINDS.includes(kind as ArtifactKind) ? { kind: kind as ArtifactKind } : { kind: "doc" };
}

// ── Tables ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** CSV as rows of cells: quoted cells, commas and line breaks inside quotes, CRLF. */
export function csvRows(text: string, max = 5000): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
      continue;
    }
    if (c === '"') q = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      if (rows.length >= max) return rows;
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Rows as CSV again: a cell with a comma, a quote or a line break in quotes. */
export const csvText = (rows: readonly (readonly string[])[]) => rows.map((r) => r.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");

/** A table as its columns and rows, every row as wide as the columns. */
export function tableOf(body: string): { cols: string[]; rows: string[][] } {
  const all = csvRows(body);
  const cols = (all[0] ?? []).map((c, i) => c.trim() || `Column ${i + 1}`);
  const rows = all.slice(1).map((r) => cols.map((_, i) => r[i] ?? ""));
  return { cols, rows };
}

/** A column's type: as set, else read off its values (a date, a number, money, a status with few values). */
export function columnType(name: string, values: readonly string[], set?: Record<string, ColumnType>): ColumnType {
  if (set?.[name]) return set[name]!;
  const v = values.map((x) => x.trim()).filter(Boolean);
  if (!v.length) return /date|due|when|day/i.test(name) ? "date" : "text";
  if (v.every((x) => /^(true|false|yes|no|✓|✗|x|)$/i.test(x)) && /done|ok|check|\?/i.test(name)) return "check";
  if (v.every((x) => /^[-+]?[$€£¥]\s?[\d,.]+[kKmM]?$/.test(x))) return "money";
  if (v.every((x) => /^[-+]?[\d,.]+\s?%$/.test(x))) return "percent";
  if (v.every((x) => /^[-+]?[\d,]*\.?\d+$/.test(x))) return "number";
  if (v.every((x) => /^\d{4}-\d{2}-\d{2}/.test(x) || !Number.isNaN(Date.parse(x)) && /\d/.test(x) && /[a-z]{3}|\/|-/i.test(x))) return "date";
  if (v.every((x) => /^https?:\/\//.test(x))) return "link";
  if (/owner|who|assignee|person|by$/i.test(name)) return "person";
  if (/status|stage|state|tier|priority|type|category|tag/i.test(name) && new Set(v).size <= Math.max(6, v.length / 2)) return "status";
  return "text";
}

/** A number in a cell, money and percent and thousands aside; NaN when it isn't one. */
export const cellNumber = (s: string) => {
  const m = /^[-+]?[$€£¥]?\s?([\d,]*\.?\d+)\s?([kKmM%])?$/.exec(s.trim());
  if (!m) return Number.NaN;
  const n = Number(m[1]!.replace(/,/g, "")) * (/k/i.test(m[2] ?? "") ? 1e3 : /m/i.test(m[2] ?? "") ? 1e6 : 1);
  return s.trim().startsWith("-") ? -n : n;
};

/** The row a mate means: its number from 1, or the value of its first cell. -1 for none. */
export function rowIndex(t: { rows: string[][] }, ref: unknown): number {
  const r = String(ref ?? "").trim();
  const n = Number(r);
  if (Number.isInteger(n) && n >= 1 && n <= t.rows.length) return n - 1;
  const low = r.toLowerCase();
  return t.rows.findIndex((row) => (row[0] ?? "").trim().toLowerCase() === low);
}

export type TableOps = { set?: { row: unknown; column: unknown; value: unknown }[]; add?: Record<string, unknown>[]; remove?: unknown[]; columns?: { add?: string[]; rename?: { from: string; to: string }[]; remove?: string[] } };

/** Changes to a table by row and column, as a mate or the person makes them: each cell set, rows added or taken out, columns. */
export function applyTableOps(body: string, ops: TableOps): { body: string; touched: string[] } | { error: string } {
  const t = tableOf(body);
  const touched: string[] = [];
  const col = (c: unknown) => {
    const s = String(c ?? "").trim().toLowerCase();
    return t.cols.findIndex((x) => x.toLowerCase() === s);
  };
  for (const a of ops.columns?.add ?? []) if (a.trim() && col(a) < 0) (t.cols.push(a.trim()), t.rows.forEach((r) => r.push("")));
  for (const r of ops.columns?.rename ?? []) {
    const i = col(r.from);
    if (i < 0) return { error: `There's no column "${r.from}". Columns: ${t.cols.join(", ")}.` };
    t.cols[i] = r.to.trim() || t.cols[i]!;
  }
  for (const s of ops.set ?? []) {
    const i = rowIndex(t, s.row);
    const j = col(s.column);
    if (i < 0) return { error: `There's no row "${String(s.row)}": give its number from 1 or its first cell. Rows: ${t.rows.map((r) => r[0]).slice(0, 20).join(", ")}.` };
    if (j < 0) return { error: `There's no column "${String(s.column)}". Columns: ${t.cols.join(", ")}.` };
    t.rows[i]![j] = String(s.value ?? "");
    touched.push(String(s.value ?? ""));
  }
  for (const a of ops.add ?? []) {
    const row = t.cols.map((c) => {
      const k = Object.keys(a).find((x) => x.trim().toLowerCase() === c.toLowerCase());
      return k ? String(a[k] ?? "") : "";
    });
    t.rows.push(row);
    touched.push(row.find((x) => x.trim()) ?? "");
  }
  const gone = new Set((ops.remove ?? []).map((r) => rowIndex(t, r)).filter((i) => i >= 0));
  t.rows = t.rows.filter((_, i) => !gone.has(i));
  for (const c of ops.columns?.remove ?? []) {
    const j = col(c);
    if (j >= 0) (t.cols.splice(j, 1), t.rows.forEach((r) => r.splice(j, 1)));
  }
  return { body: csvText([t.cols, ...t.rows]), touched };
}

// ── Canvases ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type CanvasItemType = "note" | "text" | "shape" | "step" | "image" | "frame";
export interface CanvasItem {
  id: string;
  type: CanvasItemType;
  x: number;
  y: number;
  w?: number;
  h?: number;
  text?: string;
  /** A note's or shape's colour: yellow, pink, blue, green, purple, gray. */
  color?: string;
  /** A step: the small line under its title. */
  sub?: string;
  /** A picture: its address (https or data:). */
  src?: string;
  /** A shape: rectangle, ellipse, diamond. */
  shape?: "rect" | "ellipse" | "diamond";
  /** A step's small caps tag over its card ("Trigger", "Agent", "Action"); a step without one is tagged by where it is in the flow. */
  tag?: string;
}
export interface CanvasLink {
  from: string;
  to: string;
  label?: string;
}
export interface CanvasDoc {
  items: CanvasItem[];
  links: CanvasLink[];
}

/** A canvas's JSON as items and links, with what a mate may leave out filled in. Null when it isn't a canvas at all. */
export function canvasOf(body: string): CanvasDoc | null {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return null;
  }
  return canvasFrom(v);
}

/**
 * A canvas from its JSON already read. `live`: read from JSON still being written (partial-json.ts), so an item comes only once
 * it has its kind and its place (it would otherwise be put somewhere and jump), and a line only once both its ends are there.
 */
export function canvasFrom(v: unknown, opts: { live?: boolean } = {}): CanvasDoc | null {
  const o = (v && typeof v === "object" ? v : {}) as { items?: unknown; links?: unknown };
  if (!Array.isArray(o.items)) return null;
  const items: CanvasItem[] = [];
  const types = new Set(["note", "text", "shape", "step", "image", "frame"]);
  for (const [i, raw] of (o.items as Record<string, unknown>[]).entries()) {
    if (!raw || typeof raw !== "object") continue;
    if (opts.live && (!types.has(String(raw.type)) || typeof raw.x !== "number" || typeof raw.y !== "number")) continue;
    const type = (types.has(String(raw.type)) ? raw.type : "note") as CanvasItemType;
    const num = (k: string, d: number) => (typeof raw[k] === "number" && Number.isFinite(raw[k] as number) ? (raw[k] as number) : d);
    items.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : `i${i + 1}`,
      type,
      x: num("x", 40 + (i % 4) * 190),
      y: num("y", 40 + Math.floor(i / 4) * 150),
      ...(typeof raw.w === "number" ? { w: raw.w } : {}),
      ...(typeof raw.h === "number" ? { h: raw.h } : {}),
      ...(typeof raw.text === "string" ? { text: raw.text } : {}),
      ...(typeof raw.color === "string" ? { color: raw.color } : {}),
      ...(typeof raw.sub === "string" ? { sub: raw.sub } : {}),
      ...(typeof raw.src === "string" ? { src: raw.src } : {}),
      ...(raw.shape === "rect" || raw.shape === "ellipse" || raw.shape === "diamond" ? { shape: raw.shape } : {}),
      ...(typeof raw.tag === "string" && raw.tag.trim() ? { tag: raw.tag.trim().slice(0, 24) } : {}),
    });
  }
  const ids = new Set(items.map((x) => x.id));
  const links = (Array.isArray(o.links) ? (o.links as Record<string, unknown>[]) : [])
    .filter((l) => l && ids.has(String(l.from)) && ids.has(String(l.to)))
    .map((l) => ({ from: String(l.from), to: String(l.to), ...(typeof l.label === "string" ? { label: l.label } : {}) }));
  return { items, links };
}

/** A canvas as plain words, for the agents reading it and for its excerpt. */
export const canvasWords = (c: CanvasDoc) => c.items.map((x) => x.text).filter(Boolean).join(" · ");

// ── Docs as slides ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A doc's slides: cut at each `---` line when it has them, else at each top heading. Each with its notes (a "Notes:" paragraph). */
export function slidesOf(md: string): { body: string; notes: string; start: number; end: number }[] {
  const parts: { text: string; start: number }[] = [];
  if (/\n\s*---+\s*\n/.test(`\n${md}\n`)) {
    let at = 0;
    for (const p of md.split(/\n\s*---+\s*\n/)) (parts.push({ text: p, start: md.indexOf(p, at) }), (at = md.indexOf(p, at) + p.length));
  } else {
    const heads = [...md.matchAll(/^#{1,2}\s.+$/gm)].map((m) => m.index!);
    if (!heads.length || heads[0] !== 0) heads.unshift(0);
    heads.forEach((h, i) => parts.push({ text: md.slice(h, heads[i + 1] ?? md.length), start: h }));
  }
  return parts
    .filter((p) => p.text.trim())
    .map((p) => {
      const n = /\n(?:notes?|speaker notes):\s*([\s\S]*)$/i.exec(p.text);
      return { body: (n ? p.text.slice(0, n.index) : p.text).trim(), notes: n ? n[1]!.trim() : "", start: p.start, end: p.start + p.text.length };
    });
}

/** A doc with its slide `i` written anew (its body and notes), or a slide added after the last when `i` is past them. */
export function replaceSlide(md: string, i: number, body: string, notes: string): string {
  // A deck cut at its headings is written with `---` between its slides first: a heading typed away (or a slide added with its
  // own `---`) would otherwise cut it anew, run slides together and put the next keystroke on the wrong one.
  if (!/\n\s*---+\s*\n/.test(`\n${md}\n`) && slidesOf(md).length > 1) md = reorderSlides(md, slidesOf(md).map((_, j) => j));
  const all = slidesOf(md);
  const text = `${body.trim()}${notes.trim() ? `\n\nNotes: ${notes.trim()}` : ""}`;
  const s = all[i];
  if (!s) return `${md.replace(/\s+$/, "")}\n\n---\n\n${text}\n`;
  const lead = /^\s*/.exec(md.slice(s.start, s.end))![0];
  const tail = /\s*$/.exec(md.slice(s.start, s.end))![0];
  return md.slice(0, s.start) + lead + text + tail + md.slice(s.end);
}

/** A doc's slides put in a new order (`order` their old places): written with `---` between them. */
export function reorderSlides(md: string, order: readonly number[]): string {
  const all = slidesOf(md);
  return order.map((i) => all[i]).filter((s): s is NonNullable<typeof s> => !!s).map((s) => `${s.body}${s.notes ? `\n\nNotes: ${s.notes}` : ""}`).join("\n\n---\n\n") + "\n";
}

/** Where `find` is in `body`: the one place, or why not ("missing", "many"). */
export function placeOf(body: string, find: string): number | "missing" | "many" {
  const at = body.indexOf(find);
  if (at < 0) return "missing";
  return body.indexOf(find, at + 1) >= 0 ? "many" : at;
}

/**
 * The person's edit (`mine`, written over `base`) put into the artifact as it is now (`now`), which a mate may have changed meanwhile
 * (Arun, 2026-11-30: "be able edit them as well"): the passage they changed, found in `now` by itself or with a little of what
 * was around it, and replaced there, so a mate's work elsewhere stays. Null when their passage changed under them too.
 */
export function mergeEdit(base: string, mine: string, now: string): string | null {
  if (now === base || mine === now) return mine;
  let p = 0;
  while (p < base.length && p < mine.length && base[p] === mine[p]) p++;
  let s = 0;
  while (s < base.length - p && s < mine.length - p && base[base.length - 1 - s] === mine[mine.length - 1 - s]) s++;
  const end = base.length - s;
  const after = mine.slice(p, mine.length - s);
  // Found by itself first, then with a little of one side or the other (a mate's change may sit right against it), then more.
  for (const [kl, kr] of [[0, 0], [12, 0], [0, 12], [12, 12], [40, 0], [0, 40], [40, 40], [120, 0], [0, 120], [200, 200]] as const) {
    const l = Math.max(0, p - kl);
    const r = Math.min(base.length, end + kr);
    const find = base.slice(l, r);
    if (find.trim().length < 3) continue;
    const at = placeOf(now, find);
    if (typeof at !== "number") continue;
    return now.slice(0, at) + base.slice(l, p) + after + base.slice(end, r) + now.slice(at + find.length);
  }
  return null;
}

// ── Forms ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type QuestionType = "text" | "long" | "choice" | "many" | "rating" | "number" | "date";
export interface Question {
  col: string;
  type: QuestionType;
  options: string[];
  required?: boolean;
}

/** A form's questions: each column, typed as set (meta.questions) or as its answers suggest (stars 1-5, a few choices, words). */
export function questionsOf(t: { cols: string[]; rows: string[][] }, meta?: ArtifactMeta): Question[] {
  return t.cols.map((col, j) => {
    const set = meta?.questions?.[col];
    const vals = t.rows.map((r) => (r[j] ?? "").trim()).filter(Boolean);
    const distinct = [...new Set(vals)];
    let type: QuestionType = set?.type ?? "text";
    if (!set?.type) {
      if (vals.length && vals.every((v) => /^[1-5]$/.test(v))) type = "rating";
      else if (vals.length >= 2 && distinct.length <= 6 && distinct.length < vals.length) type = "choice";
      else if (vals.length && vals.every((v) => /^-?\d+(\.\d+)?$/.test(v))) type = "number";
      else if (vals.some((v) => v.length > 80)) type = "long";
    }
    const options = set?.options?.length ? set.options : type === "choice" || type === "many" ? distinct.flatMap((v) => (type === "many" ? v.split(/;\s*/) : [v])).filter((v, i, a) => a.indexOf(v) === i).slice(0, 12) : [];
    return { col, type, options, ...(set?.required ? { required: true } : {}) };
  });
}

/** Words in a doc, and minutes to read it. */
export function wordCount(md: string): { words: number; minutes: number } {
  const words = md.replace(/[#*_>`|[\]()-]/g, " ").split(/\s+/).filter(Boolean).length;
  return { words, minutes: Math.max(1, Math.round(words / 230)) };
}

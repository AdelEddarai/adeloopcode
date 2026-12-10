import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MeshResult, MeshToolDef } from "./agent-mesh.js";
import type { AgentTool } from "./agent/tools.js";
import { applyTableOps, ARTIFACT_KINDS, mergeEdit, placeOf, canvasOf, canvasWords, fromOldKind, kindOf as kindWord, tableOf, type ArtifactKind, type ArtifactMeta, type TableOps } from "./artifact-model.js";

/**
 * Artifacts: what crew mates make for the person, kept by Friday rather than as Markdown files in a folder (Arun, 2026-11-30:
 * "instead of just boring and repeating MD files what if they are able to create artifacts instead", "crews can work together on
 * this"). Four kinds (artifact-model.ts): a Doc (write it: Markdown, shown as a Page, an Email or post, or Slides), a Table
 * (organise it: CSV, seen as a Grid, Board, Calendar, Chart or Form), a Canvas (sketch it: notes, shapes, steps and the lines
 * between them, as JSON) and an App (build it: one HTML page, working).
 *
 * An artifact belongs to the session it was made in: the Crew room (each mate a lane) or one of its rooms, so everyone in that
 * room can read it and change it. Each change a mate makes is applied at once, so the next mate builds on it, and stays marked in
 * that mate's colour for a moment (CHANGE_MARK_MS); nothing waits on the person to keep it. A mate can pin a note to a passage; so can the person, or ask a mate
 * to change one (an "edit" note). Nothing here is a file in anybody's folder; it lives in `<FRIDAY_HOME>/artifacts/<session>/<id>.json`.
 */

export type { ArtifactKind, ArtifactMeta } from "./artifact-model.js";
export { ARTIFACT_KINDS, mergeEdit } from "./artifact-model.js";

export interface ArtifactAuthor {
  lane: string;
  name: string;
}

/** One change a mate made, applied at once and marked for a moment. */
export interface ArtifactChange extends ArtifactAuthor {
  id: string;
  at: number;
  /** The text it replaced ("" when it only added). */
  before: string;
  /** The text it wrote ("" when it only took out). */
  after: string;
  /** The whole artifact written anew, not one passage: undoing puts `before` back whole. */
  whole?: true;
}

export interface ArtifactNote extends ArtifactAuthor {
  id: string;
  at: number;
  /** A note, a question, or a change the person asked a mate for (its `to`). */
  kind?: "note" | "question" | "edit";
  /** An edit asked for: the mate asked to make it. */
  to?: ArtifactAuthor;
  /** Answers under it, oldest first. */
  replies?: { by: ArtifactAuthor; at: number; text: string }[];
  /** The passage it is about, as written in the artifact; none for the artifact as a whole. */
  quote?: string;
  text: string;
}

export interface Artifact {
  id: string;
  kind: ArtifactKind;
  title: string;
  body: string;
  /** How it is shown: a doc's format, a table's view and columns (artifact-model.ts ArtifactMeta). */
  meta?: ArtifactMeta;
  by: ArtifactAuthor;
  created: number;
  updated: number;
  /** Who changed it last. */
  last: ArtifactAuthor;
  /** Every mate that made or changed it, in the order they first did. */
  hands: ArtifactAuthor[];
  version: number;
  changes: ArtifactChange[];
  notes: ArtifactNote[];
  /** Earlier versions, newest last: the last 20. */
  history: { version: number; body: string; by: ArtifactAuthor; at: number }[];
}

/** What the Work panel lists: an artifact without its body or history. */
export type ArtifactSummary = Omit<Artifact, "body" | "history" | "changes" | "notes"> & { changes: number; notes: number; excerpt: string; /** Its start, for its preview: a page whole (to 120k), the rest its first 2,500 characters. */ head: string };

/**
 * A room's plan (Arun, 2026-11-30: "we need to make crew rooms feel more interconnected and coordinated as well"): one goal, its
 * steps, each a mate's. Kept by the mates (room_plan) when the person's ask has several parts; where each step stands is read live
 * off its mate (working, waiting on the person), so only "done" is ever marked.
 */
export interface RoomStep {
  id: string;
  title: string;
  /** Whose it is: a lane, and its name. */
  lane: string;
  name: string;
  done?: { at: number; by: string };
}
export interface RoomPlan {
  goal: string;
  steps: RoomStep[];
  by: ArtifactAuthor;
  at: number;
}

const MAX_BODY = 400_000;
const KEEP_HISTORY = 20;
const id = () => randomBytes(4).toString("hex");

/** The kind a word names ("document", "email", "board", "whiteboard", "html"…), with the format or view it implies. */
export const kindOf = kindWord;

export type Edit = { find: string; replace: string };

/**
 * `edits` applied to `body` in order, each to the one place its `find` names: the body after, and each change. An edit whose text
 * isn't there, or is there more than once, stops the lot with why, so a mate never changes the wrong passage.
 */
export function applyEdits(body: string, edits: readonly Edit[]): { body: string; changes: { before: string; after: string }[] } | { error: string } {
  let out = body;
  const changes: { before: string; after: string }[] = [];
  for (const [i, e] of edits.entries()) {
    const find = String(e.find ?? "");
    const replace = String(e.replace ?? "");
    if (!find) return { error: `Edit ${i + 1} has no find text: quote the passage to change, exactly as it is written.` };
    const at = placeOf(out, find);
    if (at === "missing") return { error: `Edit ${i + 1}: "${clip(find, 80)}" isn't in it (read_artifact shows it as it is now; someone may have changed it). Nothing was changed.` };
    if (at === "many") return { error: `Edit ${i + 1}: "${clip(find, 80)}" is in it more than once. Quote more of the passage so it names one place. Nothing was changed.` };
    out = out.slice(0, at) + replace + out.slice(at + find.length);
    changes.push({ before: find, after: replace });
  }
  return { body: out, changes };
}

/** `change` taken back out of `body`, or why it can't be (its text changed since). */
export function undoIn(body: string, change: Pick<ArtifactChange, "before" | "after" | "whole">): string | { error: string } {
  if (change.whole) return change.before;
  if (!change.after) return { error: "It only took text out, so there is nothing to find it by. Use History to go back a version." };
  const at = placeOf(body, change.after);
  if (typeof at !== "number") return { error: "Its text has changed since, so it can't be undone by itself. Use History to go back a version." };
  return body.slice(0, at) + change.before + body.slice(at + change.after.length);
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A short plain excerpt of a body, for a card. */
export function excerptOf(a: Pick<Artifact, "kind" | "body"> & { title?: string }): string {
  let t = a.body;
  // A page's words, not its <head>: its <title> and then its heading said the card's title twice over (2026-12-07).
  if (a.kind === "app") t = t.replace(/<head[\s\S]*?<\/head>|<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  if (a.kind === "table") t = t.split("\n").slice(0, 3).join(" · ");
  if (a.kind === "canvas") t = ((c) => (c ? canvasWords(c) : ""))(canvasOf(a.body));
  // Markdown's marks, but not a page's hyphens (its dates read "2026 12 08").
  t = (a.kind === "app" ? t : t.replace(/[#*_>`|-]{1,}/g, " ")).replace(/\s+/g, " ").trim();
  const title = a.title?.trim();
  if (title && t.toLowerCase().startsWith(title.toLowerCase())) t = t.slice(title.length).replace(/^[\s:·—-]+/, "");
  // Cut at a word, never mid-word ("Accounts and final submi…" on the chat card, 2026-12-08).
  if (t.length <= 220) return t;
  const cut = t.slice(0, 219);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 160)).replace(/[\s,;:·—-]+$/, "")}…`;
}

/** A body checked for its kind: an app must be HTML, a table needs its columns, a canvas its items. Null when fine. */
export function badBody(kind: ArtifactKind, body: string): string | null {
  if (!body.trim()) return "It's empty: write its whole content.";
  if (body.length > MAX_BODY) return `It's too long (${body.length.toLocaleString()} characters; ${MAX_BODY.toLocaleString()} at most). Split it into more than one.`;
  if (kind === "app" && !/<\w/.test(body)) return "An app is HTML: one whole page, with its styles and scripts inside it.";
  if (kind === "table" && !tableOf(body).cols.length) return "A table is CSV: its columns in the first row, then a row each.";
  if (kind === "canvas" && !canvasOf(body)) return 'A canvas is JSON: {"items":[{"id":"a","type":"note","x":40,"y":40,"text":"…"}],"links":[{"from":"a","to":"b"}]}.';
  return null;
}

/** `meta` with `over` put in: an email's fields and a table's types merged, the rest replaced; an empty string clears a field. */
export function mergeMeta(meta: ArtifactMeta | undefined, over: ArtifactMeta): ArtifactMeta {
  const out: Record<string, unknown> = { ...meta };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    if (v === "" || v === null) delete out[k];
    else if ((k === "email" || k === "types" || k === "chart" || k === "questions") && typeof v === "object" && !Array.isArray(v)) {
      // Inside too, an empty string clears: a Subject or To emptied stays empty.
      const into: Record<string, unknown> = { ...(out[k] as object), ...v };
      for (const [f, x] of Object.entries(v)) if (x === "") delete into[f];
      out[k] = into;
    }
    else out[k] = v;
  }
  return out as ArtifactMeta;
}

/** A table's rows that changed between two bodies, as changes a row at a time: a row rewritten, added or taken out. */
export function rowChanges(before: string, after: string): { before: string; after: string }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const inA = new Set(a);
  const inB = new Set(b);
  const gone = a.filter((l) => !inB.has(l));
  const fresh = b.filter((l) => !inA.has(l));
  const out: { before: string; after: string }[] = [];
  const n = Math.max(gone.length, fresh.length);
  for (let i = 0; i < n; i++) out.push({ before: gone[i] ?? "", after: fresh[i] ?? "" });
  return out;
}

/** The format, email and view a mate gave, as meta. */
export function metaArgs(args: Record<string, unknown>): ArtifactMeta {
  const m: ArtifactMeta = {};
  const s = (k: string) => (typeof args[k] === "string" && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
  const f = s("format");
  if (f === "page" || f === "email" || f === "slides") m.format = f;
  const v = s("view");
  if (v === "grid" || v === "board" || v === "calendar" || v === "chart") m.view = v;
  if (s("groupBy")) m.groupBy = s("groupBy");
  if (s("dateCol")) m.dateCol = s("dateCol");
  if (s("intro")) m.intro = clip(s("intro")!, 300);
  const e = args.email as Record<string, unknown> | undefined;
  if (e && typeof e === "object") {
    const ch = String(e.channel ?? "");
    m.email = { ...(typeof e.to === "string" && e.to ? { to: clip(e.to, 200) } : {}), ...(typeof e.subject === "string" && e.subject ? { subject: clip(e.subject, 200) } : {}), ...(/^(mail|linkedin|x|slack)$/.test(ch) ? { channel: ch as "mail" } : {}) };
    if (!m.format) m.format = "email";
  }
  const q = args.questions as Record<string, unknown> | undefined;
  if (q && typeof q === "object" && !Array.isArray(q)) {
    const qs: NonNullable<ArtifactMeta["questions"]> = {};
    for (const [col, v] of Object.entries(q).slice(0, 60)) {
      if (!v || typeof v !== "object") continue;
      const x = v as { type?: unknown; options?: unknown; required?: unknown };
      const type = typeof x.type === "string" && /^(text|long|choice|many|rating|number|date)$/.test(x.type) ? (x.type as "text") : undefined;
      qs[col.slice(0, 200)] = { ...(type ? { type } : {}), ...(Array.isArray(x.options) ? { options: x.options.map((o) => clip(String(o), 120)).slice(0, 20) } : {}), ...(x.required === true ? { required: true } : {}) };
    }
    m.questions = qs;
  }
  const c = args.chart as Record<string, unknown> | undefined;
  if (c && typeof c === "object") m.chart = { ...(typeof c.x === "string" ? { x: c.x } : {}), ...(Array.isArray(c.y) ? { y: c.y.map(String).slice(0, 6) } : {}), ...(c.type === "line" || c.type === "bar" ? { type: c.type } : {}) };
  return m;
}

/** An artifact as kept, with a kind from before the four (page, sheet, deck) as one of them. */
/**
 * How long a mate's change stays marked in its colour. Changes apply at once and are never waiting on the person: no Keep or Undo
 * (Arun, 2026-12-08: "i dont want that keep or undo stuff for the artifacts"). History brings any version back.
 */
export const CHANGE_MARK_MS = 90_000;
const fresh = (cs: ArtifactChange[], now = Date.now()) => cs.filter((c) => now - c.at < CHANGE_MARK_MS);

function current(raw: Artifact): Artifact {
  const a = raw.changes?.length ? { ...raw, changes: fresh(raw.changes) } : raw;
  if (ARTIFACT_KINDS.includes(a.kind)) return a;
  const k = fromOldKind(a.kind as string);
  return { ...a, kind: k.kind, ...(k.meta ? { meta: { ...k.meta, ...a.meta } } : {}) };
}

/**
 * The artifacts of every session, as files: one folder per session, one JSON file per artifact. Writes to one artifact go one after
 * another, so two mates' edits at once never lose either.
 */
export class ArtifactStore {
  private chains = new Map<string, Promise<unknown>>();
  constructor(private root: string) {}

  private dir(sid: string) {
    return path.join(this.root, sid.replace(/[^A-Za-z0-9_-]/g, "_"));
  }
  private file(sid: string, aid: string) {
    return path.join(this.dir(sid), `${aid.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
  }

  async get(sid: string, aid: string): Promise<Artifact | null> {
    try {
      return current(JSON.parse(await readFile(this.file(sid, aid), "utf8")) as Artifact);
    } catch {
      return null;
    }
  }

  async list(sid: string): Promise<Artifact[]> {
    let names: string[] = [];
    try {
      names = (await readdir(this.dir(sid))).filter((n) => n.endsWith(".json") && !n.startsWith("_"));
    } catch {
      return [];
    }
    const all = await Promise.all(names.map((n) => this.get(sid, n.slice(0, -5))));
    return all.filter((a): a is Artifact => !!a).sort((a, b) => b.updated - a.updated);
  }

  async summaries(sid: string): Promise<ArtifactSummary[]> {
    return (await this.list(sid)).map(summaryOf);
  }

  /** An artifact by its id, or by its title as a mate would name it (case aside). */
  async find(sid: string, ref: string): Promise<Artifact | null> {
    const r = ref.trim();
    if (!r) return null;
    const byId = await this.get(sid, r);
    if (byId) return byId;
    const all = await this.list(sid);
    const low = r.toLowerCase();
    // Named as an id without its ending ("peerpush-launch-post" for peerpush-launch-post-3f1a2b), or its title written as one.
    const words = low.replace(/[-_]+/g, " ").trim();
    return (
      all.find((a) => a.title.toLowerCase() === low) ??
      all.find((a) => a.id.toLowerCase().startsWith(`${low}-`)) ??
      all.find((a) => a.title.toLowerCase() === words) ??
      all.find((a) => a.title.toLowerCase().includes(low)) ??
      all.find((a) => a.title.toLowerCase().replace(/[^a-z0-9 ]+/g, "").includes(words)) ??
      null
    );
  }

  private async save(sid: string, a: Artifact) {
    await mkdir(this.dir(sid), { recursive: true });
    const f = this.file(sid, a.id);
    const tmp = `${f}.${id()}.tmp`;
    await writeFile(tmp, JSON.stringify(a));
    await rename(tmp, f);
  }

  /** `fn` on the artifact as it is now, one at a time per artifact; what it returns is written (null writes nothing). */
  async change<T>(sid: string, aid: string, fn: (a: Artifact) => { next: Artifact | null; out: T }): Promise<T | null> {
    const key = `${sid}/${aid}`;
    const run = (this.chains.get(key) ?? Promise.resolve()).then(async () => {
      const a = await this.get(sid, aid);
      if (!a) return null;
      const r = fn(a);
      if (r.next) await this.save(sid, r.next);
      return r.out;
    });
    this.chains.set(key, run.catch(() => undefined));
    return run;
  }

  async make(sid: string, by: ArtifactAuthor, kind: ArtifactKind, title: string, body: string, meta?: ArtifactMeta): Promise<Artifact> {
    const now = Date.now();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || kind;
    const a: Artifact = { id: `${slug}-${id()}`, kind, title: clip(title.trim(), 120), body, ...(meta && Object.keys(meta).length ? { meta } : {}), by, created: now, updated: now, last: by, hands: [by], version: 1, changes: [], notes: [], history: [] };
    await this.save(sid, a);
    return a;
  }

  /** A mate's edits (or its whole new body), applied and marked as its changes. */
  async edit(sid: string, aid: string, by: ArtifactAuthor, edit: { edits?: Edit[]; body?: string; title?: string; meta?: ArtifactMeta; table?: TableOps }): Promise<Artifact | { error: string } | null> {
    return this.change<Artifact | { error: string }>(sid, aid, (a) => {
      let body = a.body;
      const made: ArtifactChange[] = [];
      const now = Date.now();
      if (edit.table) {
        if (a.kind !== "table") return { next: null, out: { error: "update_table is for a table; this is a " + a.kind + "." } };
        const r = applyTableOps(a.body, edit.table);
        if ("error" in r) return { next: null, out: r };
        body = r.body;
        for (const c of rowChanges(a.body, body)) made.push({ id: id(), at: now, ...by, ...c });
      } else if (typeof edit.body === "string") {
        const bad = badBody(a.kind, edit.body);
        if (bad) return { next: null, out: { error: bad } };
        made.push({ id: id(), at: now, ...by, before: a.body, after: edit.body, whole: true });
        body = edit.body;
      } else if (edit.edits?.length) {
        const r = applyEdits(a.body, edit.edits);
        if ("error" in r) return { next: null, out: r };
        if (r.body.length > MAX_BODY) return { next: null, out: { error: "That would make it too long. Split it into more than one." } };
        body = r.body;
        for (const c of r.changes) made.push({ id: id(), at: now, ...by, ...c });
      } else if (!edit.title && !edit.meta) return { next: null, out: { error: "Say what to change: edits (find and replace), or content to write it anew." } };
      const meta = edit.meta ? mergeMeta(a.meta, edit.meta) : a.meta;
      if (body === a.body && !edit.title && JSON.stringify(meta ?? {}) === JSON.stringify(a.meta ?? {})) return { next: null, out: a };
      const next: Artifact = {
        ...a,
        body,
        ...(meta && Object.keys(meta).length ? { meta } : {}),
        title: edit.title ? clip(edit.title.trim(), 120) : a.title,
        updated: now,
        last: by,
        hands: a.hands.some((h) => h.lane === by.lane) ? a.hands : [...a.hands, by],
        version: a.version + 1,
        // A whole rewrite stands for every change before it.
        changes: made.some((c) => c.whole) ? made : [...fresh(a.changes, now), ...made].slice(-60),
        history: body === a.body ? a.history : [...a.history, { version: a.version, body: a.body, by: a.last, at: a.updated }].slice(-KEEP_HISTORY),
      };
      return { next, out: next };
    });
  }

  /** How it is shown changed by the person (a doc's format or email, a table's view, a column's type): not a change to keep. */
  async setMeta(sid: string, aid: string, meta: ArtifactMeta): Promise<Artifact | null> {
    return this.change<Artifact>(sid, aid, (a) => {
      const next = { ...a, meta: mergeMeta(a.meta, meta), updated: Date.now() };
      return { next, out: next };
    });
  }

  /**
   * The person's own edit: written over version `base`, merged into what a mate changed since (mergeEdit); `force` puts theirs in
   * whole. Not marked as a change: it is theirs. A mate's marks whose text it took out go with it.
   */
  async write(sid: string, aid: string, by: ArtifactAuthor, edit: { body: string; base: number; force?: boolean; title?: string }): Promise<Artifact | { error: string; conflict?: true } | null> {
    return this.change<Artifact | { error: string; conflict?: true }>(sid, aid, (a) => {
      const bad = badBody(a.kind, edit.body);
      if (bad) return { next: null, out: { error: bad } };
      const baseBody = edit.base === a.version ? a.body : a.history.find((h) => h.version === edit.base)?.body;
      const body = edit.force || baseBody === undefined ? (edit.force ? edit.body : null) : mergeEdit(baseBody, edit.body, a.body);
      if (body === null) return { next: null, out: { error: `${a.last.name} changed the same part while you were editing.`, conflict: true } };
      if (body === a.body && !edit.title) return { next: null, out: a };
      const now = Date.now();
      const next: Artifact = {
        ...a,
        body,
        title: edit.title?.trim() ? clip(edit.title.trim(), 120) : a.title,
        updated: now,
        last: by,
        version: a.version + 1,
        changes: a.changes.filter((c) => !c.whole && (!c.after || body.includes(c.after))),
        history: [...a.history, { version: a.version, body: a.body, by: a.last, at: a.updated }].slice(-KEEP_HISTORY),
      };
      return { next, out: next };
    });
  }

  async note(sid: string, aid: string, by: ArtifactAuthor, text: string, quote?: string, how?: { kind?: ArtifactNote["kind"]; to?: ArtifactAuthor }): Promise<ArtifactNote | { error: string } | null> {
    return this.change<ArtifactNote | { error: string }>(sid, aid, (a) => {
      if (quote && !a.body.includes(quote)) return { next: null, out: { error: `"${clip(quote, 80)}" isn't in it. Quote the passage exactly as it is written, or leave quote out for a note on the whole thing.` } };
      const kind = how?.kind ?? (/\?\s*$/.test(text.trim()) ? "question" : "note");
      const n: ArtifactNote = { id: id(), at: Date.now(), ...by, text: clip(text.trim(), 2000), ...(quote ? { quote } : {}), ...(kind !== "note" ? { kind } : {}), ...(how?.to ? { to: how.to } : {}) };
      return { next: { ...a, notes: [...a.notes, n].slice(-40), hands: a.hands.some((h) => h.lane === by.lane) ? a.hands : [...a.hands, by] }, out: n };
    });
  }

  /** An answer under a note, by a mate or the person. */
  async reply(sid: string, aid: string, note: string, by: ArtifactAuthor, text: string): Promise<ArtifactNote | { error: string } | null> {
    return this.change<ArtifactNote | { error: string }>(sid, aid, (a) => {
      const n = a.notes.find((x) => x.id === note);
      if (!n) return { next: null, out: { error: "That note isn't there any more (it may be resolved)." } };
      const next = { ...n, replies: [...(n.replies ?? []), { by, at: Date.now(), text: clip(text.trim(), 2000) }].slice(-20) };
      return { next: { ...a, notes: a.notes.map((x) => (x.id === note ? next : x)) }, out: next };
    });
  }

  /** A row the person adds from a form or a poll: theirs, so not marked as a change. */
  async answer(sid: string, aid: string, by: ArtifactAuthor, row: Record<string, unknown>): Promise<Artifact | { error: string } | null> {
    return this.change<Artifact | { error: string }>(sid, aid, (a) => {
      if (a.kind !== "table") return { next: null, out: { error: "Only a table takes answers." } };
      const r = applyTableOps(a.body, { add: [row] });
      if ("error" in r) return { next: null, out: r };
      const now = Date.now();
      const next: Artifact = { ...a, body: r.body, updated: now, last: by, version: a.version + 1, history: [...a.history, { version: a.version, body: a.body, by: a.last, at: a.updated }].slice(-KEEP_HISTORY) };
      return { next, out: next };
    });
  }

  /** The person keeps changes (all of them, or one): they stop being marked. */
  async keep(sid: string, aid: string, change?: string) {
    return this.change(sid, aid, (a) => ({ next: { ...a, changes: change ? a.changes.filter((c) => c.id !== change) : [] }, out: true }));
  }

  /** The person undoes one change: its text goes back, if it can be found. */
  async undo(sid: string, aid: string, change: string, by: ArtifactAuthor): Promise<Artifact | { error: string } | null> {
    return this.change<Artifact | { error: string }>(sid, aid, (a) => {
      const c = a.changes.find((x) => x.id === change);
      if (!c) return { next: null, out: { error: "That change is already kept or undone." } };
      const body = undoIn(a.body, c);
      if (typeof body !== "string") return { next: null, out: body };
      const now = Date.now();
      const next: Artifact = { ...a, body, updated: now, last: by, version: a.version + 1, changes: a.changes.filter((x) => x.id !== change), history: [...a.history, { version: a.version, body: a.body, by: a.last, at: a.updated }].slice(-KEEP_HISTORY) };
      return { next, out: next };
    });
  }

  async resolveNote(sid: string, aid: string, note: string) {
    return this.change(sid, aid, (a) => ({ next: { ...a, notes: a.notes.filter((n) => n.id !== note) }, out: true }));
  }

  /** An earlier version brought back as the newest, by the person. */
  async restore(sid: string, aid: string, version: number, by: ArtifactAuthor): Promise<Artifact | { error: string } | null> {
    return this.change<Artifact | { error: string }>(sid, aid, (a) => {
      const h = a.history.find((x) => x.version === version);
      if (!h) return { next: null, out: { error: "That version isn't kept any more." } };
      const now = Date.now();
      const next: Artifact = { ...a, body: h.body, updated: now, last: by, version: a.version + 1, changes: [], history: [...a.history, { version: a.version, body: a.body, by: a.last, at: a.updated }].slice(-KEEP_HISTORY) };
      return { next, out: next };
    });
  }

  /** The room's plan (RoomPlan), or null for none. */
  async plan(sid: string): Promise<RoomPlan | null> {
    try {
      return JSON.parse(await readFile(path.join(this.dir(sid), "_plan.json"), "utf8")) as RoomPlan;
    } catch {
      return null;
    }
  }

  /** `fn` on the room's plan as it is now (null for none), one change at a time; what it returns is kept (null clears it). */
  async changePlan<T>(sid: string, fn: (p: RoomPlan | null) => { next: RoomPlan | null | undefined; out: T }): Promise<T> {
    const key = `${sid}/_plan`;
    const run = (this.chains.get(key) ?? Promise.resolve()).then(async () => {
      const r = fn(await this.plan(sid));
      if (r.next === null) await rm(path.join(this.dir(sid), "_plan.json"), { force: true });
      else if (r.next) {
        await mkdir(this.dir(sid), { recursive: true });
        const f = path.join(this.dir(sid), "_plan.json");
        const tmp = `${f}.${id()}.tmp`;
        await writeFile(tmp, JSON.stringify(r.next));
        await rename(tmp, f);
      }
      return r.out;
    });
    this.chains.set(key, run.catch(() => undefined));
    return run;
  }

  async remove(sid: string, aid: string) {
    await rm(this.file(sid, aid), { force: true });
  }
}

export const summaryOf = (a: Artifact): ArtifactSummary => {
  const { body: _b, history: _h, changes, notes, ...rest } = a;
  return { ...rest, changes: changes.length, notes: notes.length, excerpt: excerptOf(a), head: a.kind === "app" || a.kind === "canvas" ? a.body.slice(0, 120_000) : a.body.slice(0, 2500) };
};

// ── The agents' tools ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const REF = { type: "string", description: "Which artifact: its id from list_artifacts, or its title." };

export const ARTIFACT_TOOLS: MeshToolDef[] = [
  {
    name: "make_artifact",
    description:
      "Make an artifact for the person, in this room's Work panel (in a coding session: in the chat, opening in its side panel), where they and the crew see it and work on it with you: what you would otherwise write into a Markdown or report file. Four kinds. doc (write it): Markdown, headings and lists; format page (the default), email (an email or a post: give email.to, email.subject and email.channel mail, linkedin, x or slack; its content is the message alone) or slides (a slide per `#`/`##` heading, or `---` lines between slides; a 'Notes:' paragraph at a slide's end is its speaker notes). table (organise it): CSV, the columns in the first row; view grid (the default), board (cards grouped by a status column: groupBy), calendar (a date column: dateCol, dates as YYYY-MM-DD), chart (chart.x, chart.y, chart.type bar or line). canvas (sketch it): JSON {\"items\":[{\"id\",\"type\": note, text, shape, step, image or frame, \"x\",\"y\",\"w\",\"h\",\"text\",\"sub\",\"color\": yellow, pink, blue, green, purple or gray,\"tag\": a step's small caps label such as Trigger, Agent or Action}],\"links\":[{\"from\",\"to\",\"label\"}]}: steps and links make a flowchart or mind map, notes a whiteboard, frames group them. app (build it): one whole HTML page with its styles and scripts inline (fonts and libraries only from cdn.jsdelivr.net, cdnjs.cloudflare.com, unpkg.com, cdn.tailwindcss.com or Google Fonts; it can't fetch anything else). Give it a short title. Say in a sentence what you made; don't paste it.",
    inputSchema: obj(
      {
        kind: { type: "string", enum: ["doc", "table", "canvas", "app"] },
        title: { type: "string", description: "A short name, as the person would call it (\"Launch brief\", \"Pricing\")." },
        content: { type: "string", description: "Its whole content, in its kind's format." },
        format: { type: "string", enum: ["page", "email", "slides"], description: "A doc: how it is shown." },
        email: obj({ to: { type: "string" }, subject: { type: "string" }, channel: { type: "string", enum: ["mail", "linkedin", "x", "slack"] } }, []),
        view: { type: "string", enum: ["grid", "board", "calendar", "chart"], description: "A table: the view it opens in." },
        groupBy: { type: "string", description: "A table's board: the column to group by." },
        dateCol: { type: "string", description: "A table's calendar: its date column." },
        chart: obj({ x: { type: "string" }, y: { type: "array", items: { type: "string" } }, type: { type: "string", enum: ["bar", "line"] } }, []),
      },
      ["kind", "title", "content"],
    ),
    annotations: { destructiveHint: false, openWorldHint: false },
  },
  {
    name: "edit_artifact",
    description:
      "Change an artifact in this room, yours or a crewmate's: edits, each a passage quoted exactly as it is written (find) and what replaces it, so only that passage changes and anyone else's work stays; or content to write it anew (only when most of it changes, and always for a canvas you redraw). Also its title, a doc's format or email, a table's view. For a table's cells and rows, update_table is easier. Your changes apply at once, marked in your colour for a moment; every version stays in its History. Read it first if someone may have changed it since you last did.",
    inputSchema: obj(
      {
        artifact: REF,
        edits: { type: "array", items: obj({ find: { type: "string", description: "The passage to change, exactly as it is written now, long enough to be in one place only." }, replace: { type: "string", description: "What it becomes (\"\" takes it out)." } }, ["find", "replace"]), description: "The changes, applied in order." },
        content: { type: "string", description: "Its whole content anew, instead of edits." },
        title: { type: "string", description: "A new title, if it should be renamed." },
        format: { type: "string", enum: ["page", "email", "slides"] },
        email: obj({ to: { type: "string" }, subject: { type: "string" }, channel: { type: "string", enum: ["mail", "linkedin", "x", "slack"] } }, []),
        view: { type: "string", enum: ["grid", "board", "calendar", "chart"] },
      },
      ["artifact"],
    ),
    annotations: { destructiveHint: false, openWorldHint: false },
  },
  {
    name: "update_table",
    description:
      "Change a table's cells and rows by name rather than by its CSV: set (each a row, by its number from 1 or its first cell, a column by name, and the value), add (rows as {column: value}), remove (rows), and columns (add, rename, remove). Your changes apply at once; every version stays in its History.",
    inputSchema: obj(
      {
        artifact: REF,
        set: { type: "array", items: obj({ row: { type: "string" }, column: { type: "string" }, value: { type: "string" } }, ["row", "column", "value"]) },
        add: { type: "array", items: { type: "object" } },
        remove: { type: "array", items: { type: "string" } },
        columns: obj({ add: { type: "array", items: { type: "string" } }, rename: { type: "array", items: obj({ from: { type: "string" }, to: { type: "string" } }, ["from", "to"]) }, remove: { type: "array", items: { type: "string" } } }, []),
      },
      ["artifact"],
    ),
    annotations: { destructiveHint: false, openWorldHint: false },
  },
  {
    name: "read_artifact",
    description: "Read an artifact in this room as it is now: its content, who just changed what, and the notes on it.",
    inputSchema: obj({ artifact: REF }, ["artifact"]),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "list_artifacts",
    description: "The artifacts in this room: each one's id, kind, title, who made it and who changed it last. Look here before making something that may exist already.",
    inputSchema: obj({}, []),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "note_artifact",
    description: "Pin a short note to a passage of an artifact (quote it exactly), or to the whole of it: a question, a check you made, a source. To answer a note or a question already on it (the person's too), give its id as reply. For a crewmate's work you'd change only a little, edit it instead.",
    inputSchema: obj({ artifact: REF, text: { type: "string", description: "The note, in a line or two." }, quote: { type: "string", description: "The passage it is about, exactly as written." }, reply: { type: "string", description: "The id of the note you are answering (read_artifact lists them)." } }, ["artifact", "text"]),
    annotations: { destructiveHint: false, openWorldHint: false },
  },
];

/** The room's plan (RoomPlan): the goal and whose each step is, over the room's chat. */
export const ROOM_PLAN_TOOL: MeshToolDef = {
  name: "room_plan",
  description:
    "The room's plan, shown to the person over the room's chat: the goal and its steps, each a crewmate's (yours too). set: when the person asks for work with several parts, before handing them out (a short goal as they would say it, and three to six steps, each a few words and whose it is, by name); it replaces any plan before. done: mark a step done when its part is finished (yours, or one you checked). add: one more step. clear: when the goal is reached or dropped. Where each step stands (working, waiting on the person) shows by itself. One plan at a time; never for a one-part ask.",
  inputSchema: obj(
    {
      action: { type: "string", enum: ["set", "done", "add", "clear"] },
      goal: { type: "string", description: "The goal, in a few words (set)." },
      steps: { type: "array", items: obj({ title: { type: "string" }, who: { type: "string", description: "The crewmate it's for, by name." } }, ["title", "who"]), description: "The steps, in order (set)." },
      step: { type: "string", description: "Which step (done): its title, or its number from 1." },
      title: { type: "string", description: "The step (add)." },
      who: { type: "string", description: "Whose it is (add), by name." },
    },
    ["action"],
  ),
  annotations: { destructiveHint: false, openWorldHint: false },
};
ARTIFACT_TOOLS.push(ROOM_PLAN_TOOL);

export const ARTIFACT_TOOL_NAMES = new Set(ARTIFACT_TOOLS.map((t) => t.name));

/** The same tools as Friday Code's own, for a crew mate on one of the person's own models (agent/runtime.ts laneOwn). */
export const ARTIFACT_AGENT_TOOLS: AgentTool[] = ARTIFACT_TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  parameters: t.inputSchema,
  cancellable: false,
  async run(args, ctx) {
    if (!ctx.mesh) return { output: "There's no crew here, so no artifacts.", isError: true };
    const r = await ctx.mesh.call(t.name, args, ctx.signal);
    return { output: r.output, ...(r.isError ? { isError: true } : {}) };
  },
}));

/** The line each crew mate's note gets: when to make an artifact rather than write a file. */
export const ARTIFACT_NOTE =
  "Everything you make for the person is an artifact, made with make_artifact, unless it is code (Arun, 2026-11-30: \"they should all default to artifacts except for when coding\"): a doc, brief, plan, spec, report, research, notes, a post, an email, a script, a table, a page or slides. It shows in the room's Work panel, where the person and the crew see it and work on it together. Never write it as a .md, .txt, .html, .csv or .docx file in a folder, even when they say \"doc\" or \"file\" and even if your memory or an old habit says to save it somewhere; only when they name a path, or the file belongs to a project (its README, CHANGELOG, docs folder, config). Code stays in files, and so do pictures, video and sound. Sources go in the artifact, in a Sources list at its foot, never in a sources.md. One thing, one artifact: list_artifacts first; the first of you makes it and says so, the rest add to it with edit_artifact (a passage at a time) or note_artifact, never a second copy. Say what you made in a sentence, by its title; don't paste it. When the person's ask has several parts, the room keeps one plan (room_plan): set it before handing the parts out, and mark your step done when it is.";

/** Where an agent is, as the artifacts see it: the session its artifacts belong to, and who it is. Null: not a crew place. */
export type ArtifactPlace = { sid: string; who: ArtifactAuthor; /** The crew here by name, for a plan's steps: lane by name. */ crew?: ArtifactAuthor[] } | null;

/** Its kind as the person sees it: "doc as email", "table as board". */
export const shownAs = (a: Pick<Artifact, "kind" | "meta">) => {
  const f = a.kind === "doc" && a.meta?.format && a.meta.format !== "page" ? a.meta.format : a.kind === "table" && a.meta?.view && a.meta.view !== "grid" ? a.meta.view : "";
  return f ? `${a.kind}, ${f}` : a.kind;
};

const listed = (all: Artifact[]) =>
  all.length ? all.map((a) => `- ${a.id} · ${shownAs(a)} · "${a.title}" · made by ${a.by.name}${a.last.lane !== a.by.lane ? `, changed by ${a.last.name}` : ""} · v${a.version}${a.notes.length ? ` · ${a.notes.length} note${a.notes.length === 1 ? "" : "s"}` : ""}`).join("\n") : "There are no artifacts in this room yet.";

/** The tools' answers, for the mesh. `place` says whose they are; `changed` hears every change, for the panel. */
export function artifactTools(store: ArtifactStore, place: (sid: string, lane: string) => Promise<ArtifactPlace>) {
  const offered = async (sid: string, lane = "main") => !!(await place(sid, lane).catch(() => null));
  const call = async (sid: string, lane: string, name: string, args: Record<string, unknown>): Promise<MeshResult> => {
    const p = await place(sid, lane);
    if (!p) return { output: "There's no crew here, so no artifacts.", isError: true };
    const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
    // Which artifact: by "artifact", or what an agent calling the tool before it had read its schema put instead (id, slug, name;
    // title too, except on edit_artifact, where title is the new one). Named by none of them in a room with one: that one. Seven
    // of a week's read_artifact calls came with "artifact" empty (2026-12-07 check).
    const ref = () => s("artifact") || s("id") || s("slug") || s("name") || (name === "edit_artifact" ? "" : s("title"));
    const target = async () => {
      const r = ref();
      if (r) return store.find(p.sid, r);
      const all = await store.list(p.sid);
      return all.length === 1 ? all[0]! : null;
    };
    switch (name) {
      case "list_artifacts":
        return { output: listed(await store.list(p.sid)) };
      case "make_artifact": {
        const k = kindOf(args.kind);
        if (!k) return { output: "Say its kind: doc, table, canvas or app.", isError: true };
        const title = s("title").trim();
        if (!title) return { output: "Give it a short title.", isError: true };
        const bad = badBody(k.kind, s("content"));
        if (bad) return { output: bad, isError: true };
        const meta = mergeMeta(k.meta, metaArgs(args));
        const a = await store.make(p.sid, p.who, k.kind, title, s("content"), meta);
        return { output: `Made "${a.title}" (${shownAs(a)}, id ${a.id}). It shows as a card in the chat and in the Work panel; refer to it by its id from now on. Say in a sentence what it is; don't paste it.` };
      }
      case "read_artifact": {
        const a = await target();
        if (!a) return { output: `${ref() ? `There's no artifact "${ref()}" here.` : "Say which artifact, by its id, as artifact."}\n${listed(await store.list(p.sid))}`, isError: true };
        const changes = a.changes.length ? `\n\nJust changed: ${a.changes.map((c) => `${c.name} ${c.whole ? "wrote it anew" : c.after ? `wrote "${clip(c.after, 60)}"` : `took out "${clip(c.before, 60)}"`}`).join("; ")}.` : "";
        const notes = a.notes.length ? `\n\nNotes:\n${a.notes.map((n) => `- [${n.id}] ${n.name}${n.kind === "question" ? " asks" : n.kind === "edit" ? ` asks ${n.to?.name ?? "for an edit"}` : ""}${n.quote ? ` on "${clip(n.quote, 60)}"` : ""}: ${n.text}${(n.replies ?? []).map((r) => `\n  - ${r.by.name}: ${r.text}`).join("")}`).join("\n")}` : "";
        const shown = a.meta?.email ? `\nTo: ${a.meta.email.to ?? "(nobody yet)"} · Subject: ${a.meta.email.subject ?? ""} · Channel: ${a.meta.email.channel ?? "mail"}` : "";
        return { output: `"${a.title}" (${shownAs(a)}, id ${a.id}, v${a.version}, made by ${a.by.name}${a.last.lane !== a.by.lane ? `, last changed by ${a.last.name}` : ""}):${shown}\n\n${a.body}${changes}${notes}` };
      }
      case "edit_artifact": {
        const a = await target();
        if (!a) return { output: `${ref() ? `There's no artifact "${ref()}" here.` : "Say which artifact, by its id, as artifact."}\n${listed(await store.list(p.sid))}`, isError: true };
        const edits = Array.isArray(args.edits) ? (args.edits as { find?: unknown; replace?: unknown }[]).map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "") })) : undefined;
        const meta = metaArgs(args);
        const r = await store.edit(p.sid, a.id, p.who, { ...(edits?.length ? { edits } : {}), ...(typeof args.content === "string" && !edits?.length ? { body: args.content } : {}), ...(s("title").trim() ? { title: s("title") } : {}), ...(Object.keys(meta).length ? { meta } : {}) });
        if (!r) return { output: "It's gone.", isError: true };
        if ("error" in r) return { output: r.error, isError: true };
        return { output: `Changed "${r.title}" (v${r.version}).` };
      }
      case "update_table": {
        const a = await target();
        if (!a) return { output: `${ref() ? `There's no artifact "${ref()}" here.` : "Say which artifact, by its id, as artifact."}\n${listed(await store.list(p.sid))}`, isError: true };
        const ops: TableOps = {
          ...(Array.isArray(args.set) ? { set: args.set as TableOps["set"] } : {}),
          ...(Array.isArray(args.add) ? { add: (args.add as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") } : {}),
          ...(Array.isArray(args.remove) ? { remove: args.remove as unknown[] } : {}),
          ...(args.columns && typeof args.columns === "object" ? { columns: args.columns as TableOps["columns"] } : {}),
        };
        if (!ops.set?.length && !ops.add?.length && !ops.remove?.length && !ops.columns) return { output: "Say what to change: set, add, remove or columns.", isError: true };
        const r = await store.edit(p.sid, a.id, p.who, { table: ops });
        if (!r) return { output: "It's gone.", isError: true };
        if ("error" in r) return { output: r.error, isError: true };
        const t = tableOf(r.body);
        return { output: `Changed "${r.title}" (v${r.version}): ${t.rows.length} row${t.rows.length === 1 ? "" : "s"}, columns ${t.cols.join(", ")}.` };
      }
      case "note_artifact": {
        const a = await target();
        if (!a) return { output: `${ref() ? `There's no artifact "${ref()}" here.` : "Say which artifact, by its id, as artifact."}\n${listed(await store.list(p.sid))}`, isError: true };
        if (!s("text").trim()) return { output: "Write the note.", isError: true };
        if (s("reply").trim()) {
          const r = await store.reply(p.sid, a.id, s("reply").trim(), p.who, s("text"));
          if (!r) return { output: "It's gone.", isError: true };
          if ("error" in r) return { output: r.error, isError: true };
          return { output: `Answered ${r.name}'s note on "${a.title}".` };
        }
        const r = await store.note(p.sid, a.id, p.who, s("text"), s("quote") || undefined);
        if (!r) return { output: "It's gone.", isError: true };
        if ("error" in r) return { output: r.error, isError: true };
        return { output: `Pinned your note to "${a.title}".` };
      }
      case "room_plan":
        return planCall(store, p, args);
      default:
        return { output: "That isn't an artifacts tool.", isError: true };
    }
  };
  return { offered, call };
}

export type ArtifactTools = ReturnType<typeof artifactTools>;

/** The plan as words, for the agents. */
export const planText = (p: RoomPlan | null) => (p ? `The room's plan: ${p.goal}\n${p.steps.map((x, i) => `${i + 1}. ${x.title} (${x.name})${x.done ? " - done" : ""}`).join("\n")}` : "The room has no plan.");

/** A step by its title or its number from 1. */
export const stepIn = (p: RoomPlan, ref: string) => {
  const n = Number(ref);
  if (Number.isInteger(n) && n >= 1 && n <= p.steps.length) return p.steps[n - 1]!;
  const r = ref.trim().toLowerCase();
  return p.steps.find((x) => x.title.toLowerCase() === r) ?? p.steps.find((x) => x.title.toLowerCase().includes(r)) ?? null;
};

async function planCall(store: ArtifactStore, p: NonNullable<ArtifactPlace>, args: Record<string, unknown>): Promise<MeshResult> {
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
  const crew = p.crew ?? [p.who];
  const whose = (name: string) => crew.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? (/^(me|myself|you)$/i.test(name) ? p.who : null);
  switch (s("action")) {
    case "set": {
      const goal = clip(s("goal"), 100);
      const raw = Array.isArray(args.steps) ? (args.steps as { title?: unknown; who?: unknown }[]) : [];
      if (!goal || !raw.length) return { output: "Give the goal and its steps, each with whose it is.", isError: true };
      const steps: RoomStep[] = [];
      for (const r of raw.slice(0, 8)) {
        const who = whose(String(r?.who ?? ""));
        if (!who) return { output: `"${String(r?.who ?? "")}" isn't in this room. Here: ${crew.map((c) => c.name).join(", ")}.`, isError: true };
        const title = clip(String(r?.title ?? "").trim(), 60);
        if (title) steps.push({ id: id(), title, ...who });
      }
      const plan: RoomPlan = { goal, steps, by: p.who, at: Date.now() };
      await store.changePlan(p.sid, () => ({ next: plan, out: null }));
      return { output: `The plan is up for the room. ${planText(plan)}` };
    }
    case "add": {
      const who = whose(s("who")) ?? p.who;
      const title = clip(s("title"), 60);
      if (!title) return { output: "Say the step.", isError: true };
      const r = await store.changePlan(p.sid, (plan) => (plan ? { next: { ...plan, steps: [...plan.steps, { id: id(), title, ...who }].slice(0, 10) }, out: true } : { next: undefined, out: false }));
      return r ? { output: `Added "${title}" for ${who.name}.` } : { output: "There's no plan to add to: set one.", isError: true };
    }
    case "done": {
      const r = await store.changePlan(p.sid, (plan) => {
        const st = plan ? stepIn(plan, s("step")) : null;
        if (!plan || !st) return { next: undefined, out: plan ? `There's no step "${s("step")}". ${planText(plan)}` : "The room has no plan." };
        const next = { ...plan, steps: plan.steps.map((x) => (x.id === st.id ? { ...x, done: { at: Date.now(), by: p.who.name } } : x)) };
        return { next, out: `Marked "${st.title}" done. ${next.steps.filter((x) => x.done).length} of ${next.steps.length} done.` };
      });
      return /^Marked/.test(r) ? { output: r } : { output: r, isError: true };
    }
    case "clear":
      await store.changePlan(p.sid, () => ({ next: null, out: null }));
      return { output: "Cleared the room's plan." };
    default:
      return { output: "Say which: set, done, add or clear.", isError: true };
  }
}

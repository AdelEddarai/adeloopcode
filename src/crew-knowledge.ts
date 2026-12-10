import { readFile } from "node:fs/promises";
import path from "node:path";
import { addFile, addFolder, addNote, cleanSources, dueForRefresh, knowledgeNote, MAX_SOURCES, readLink, removeSource, type KnowledgeSource, type Refresh } from "./mate-knowledge.js";
import { changeDiff, changesOf, ensureBaseline, parseSections, peopleIn, recordChange, restoreTo, SECTIONS_RULE, undoChange, type ChangeBy, type MemoryChange } from "./mate-memory.js";
import type { MateNote } from "./engine/hub.js";
import type { EventBody } from "./types.js";
import type { Teammate } from "./teammates.js";

/**
 * Knowledge a crew mate reads, and memory you can trust, wired into the crew (Arun, 2026-11-30: "next is other stuff to truly
 * enhance capabilities of these crew mates as well like we did with artifacts"): its note lists what it reads and how to file what
 * it learns; after each of its turns a change to its memory is kept and said under its reply ("Ivy learned: …", with Undo); pages
 * are read again on their schedule; and the routes the Knowledge page and the browser extension use. app.ts gives it the crew.
 */
export interface KnowledgeDeps {
  get: (id: string) => Promise<Teammate | null>;
  list: () => Promise<Teammate[]>;
  /** A mate changed under its lock (TeammateStore.update). */
  update: (id: string, fn: (t: Teammate) => Teammate | null) => Promise<Teammate | null>;
  /** One change to a mate's memory at a time (app.ts memoryLock). */
  lock: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  /** The mate on a lane of the crew's sessions (the Crew room, a room, a coding session it was brought into). */
  mateOn: (sid: string, lane: string) => Promise<Teammate | null>;
  /** Said in a session, as Friday, on a lane. */
  say: (sid: string, lane: string, body: EventBody) => Promise<{ seq: number } | void>;
  /** The lane an event was said on, for an undo from its line. */
  laneOf: (sid: string, seq: number) => Promise<string | null>;
  /** A folder it reads in place added or taken away: its coding tool started again where it can read it. */
  refolded: (was: Teammate, now: Teammate) => Promise<void>;
  /** How a page is fetched (mate-knowledge.ts readLink). */
  fetcher: typeof fetch;
  memoryFile: string;
}

const LEARNED_SHOWN = 3;

export function crewKnowledge(d: KnowledgeDeps) {
  const sources = (t: Teammate) => cleanSources(t.knowledge);
  const record = (t: Teammate, by: ChangeBy) => d.lock(t.id, () => recordChange(t.folder, by, d.memoryFile));

  /** Its note, with what it reads and how its memory is kept; history begun before its first turn so the first change shows. */
  const withNote =
    (base: (sid: string, lane: string) => Promise<MateNote | null>) =>
    async (sid: string, lane: string): Promise<MateNote | null> => {
      const n = await base(sid, lane);
      if (!n) return n;
      const t = await d.mateOn(sid, lane).catch(() => null);
      if (!t) return n;
      await d.lock(t.id, () => ensureBaseline(t.folder, d.memoryFile)).catch(() => undefined);
      const k = knowledgeNote(sources(t));
      return { ...n, note: [n.note, SECTIONS_RULE, ...(k ? [k] : [])].join("\n") };
    };
  /** The same for one on its own model (agent/runtime.ts laneOwn). */
  const withOwn =
    <R extends { note: string }>(base: (sid: string, lane: string) => Promise<R | null>) =>
    async (sid: string, lane: string): Promise<R | null> => {
      const r = await base(sid, lane);
      if (!r) return r;
      const t = await d.mateOn(sid, lane).catch(() => null);
      if (!t) return r;
      const k = knowledgeNote(sources(t));
      return { ...r, note: [r.note, SECTIONS_RULE, ...(k ? [k] : [])].join("\n\n") };
    };

  /**
   * A mate's turn over: a change to its memory since the last kept is kept as its own, and when it added lines, said in a quiet line
   * under its reply. A change that only tidied (took lines away) is kept without a word.
   */
  const afterRun = async (sid: string, lane: string): Promise<MemoryChange | null> => {
    const t = await d.mateOn(sid, lane);
    if (!t) return null;
    const c = await record(t, "mate");
    if (!c || !c.addedCount) return c;
    await d.say(sid, lane, { type: "mate.learned", mate: t.id, name: t.name, change: c.id, lines: c.added.slice(0, LEARNED_SHOWN), ...(c.addedCount > LEARNED_SHOWN ? { more: c.addedCount - LEARNED_SHOWN } : {}), sections: c.sections });
    return c;
  };

  /** Pages read again on their schedule, one mate at a time: from the server's clock, every few minutes. */
  let ticking = false;
  const tick = async (now = Date.now()) => {
    if (ticking) return;
    ticking = true;
    try {
      for (const t of await d.list()) {
        for (const s of sources(t).filter((x) => dueForRefresh(x, now))) await refresh(t, s.id, now).catch(() => undefined);
      }
    } finally {
      ticking = false;
    }
  };

  const put = (id: string, fn: (list: KnowledgeSource[]) => KnowledgeSource[]) => d.update(id, (t) => ({ ...t, knowledge: fn(sources(t)) }));

  const refresh = async (t: Teammate, sourceId: string, now = Date.now()): Promise<KnowledgeSource> => {
    const s = sources(t).find((x) => x.id === sourceId);
    if (!s) throw new Error("That source isn't there any more.");
    if (s.kind === "folder") {
      const again = await addFolder(s.path, now);
      const next = { ...s, files: again.files, readAt: now };
      await put(t.id, (l) => l.map((x) => (x.id === s.id ? next : x)));
      return next;
    }
    if (s.kind !== "link" || !s.url) throw new Error("Only a page or a folder is read again.");
    try {
      const next = await readLink(t.folder, s.url, d.fetcher, s, now);
      await put(t.id, (l) => l.map((x) => (x.id === s.id ? next : x)));
      return next;
    } catch (e) {
      const failed = { ...s, error: (e as Error).message, triedAt: now };
      await put(t.id, (l) => l.map((x) => (x.id === s.id ? failed : x)));
      throw e;
    }
  };

  /** What the Knowledge page shows: the sources, the memory by section, how many changes, and what it learned this week. */
  const view = async (t: Teammate, now = Date.now()) => {
    const text = await readFile(path.join(t.folder, d.memoryFile), "utf8").catch(() => "");
    const sections = parseSections(text, true).map((s) => ({ name: s.name, count: s.notes.length, ...(s.name === "People" ? { people: peopleIn(s.notes) } : {}) }));
    const changes = await changesOf(t.folder);
    const week = changes.filter((c) => c.by === "mate" && c.addedCount > 0 && now - c.at < 7 * 86_400_000).slice(0, 12);
    return { sources: sources(t), max: MAX_SOURCES, sections, changes: changes.length, learned: week };
  };

  const add = async (t: Teammate, b: Record<string, unknown>): Promise<KnowledgeSource> => {
    if (sources(t).length >= MAX_SOURCES) throw new Error(`${t.name} reads ${MAX_SOURCES} sources at most. Take one away first.`);
    let s: KnowledgeSource;
    if (typeof b.link === "string") {
      if (sources(t).some((x) => x.url === b.link)) throw new Error(`${t.name} already reads that page.`);
      s = await readLink(t.folder, b.link, d.fetcher);
      if (b.refresh === "daily" || b.refresh === "never") s.refresh = b.refresh as Refresh;
    } else if (typeof b.folder === "string") {
      s = await addFolder(b.folder);
      if (sources(t).some((x) => x.kind === "folder" && x.path === s.path)) throw new Error(`${t.name} already reads that folder.`);
    } else if (b.file && typeof b.file === "object" && typeof (b.file as { name?: unknown }).name === "string" && typeof (b.file as { data?: unknown }).data === "string") {
      const f = b.file as { name: string; data: string };
      s = await addFile(t.folder, f.name, Buffer.from(f.data, "base64"));
    } else if (typeof b.text === "string") {
      // A passage kept from the browser (the Chrome extension, wave 5): {title, text, url}.
      s = await addNote(t.folder, { text: b.text, ...(typeof b.title === "string" ? { title: b.title } : {}), ...(typeof b.url === "string" ? { url: b.url } : {}) });
    } else throw new Error("Send a link, a folder, a file or some text.");
    const next = await put(t.id, (l) => [...l, s].slice(0, MAX_SOURCES));
    if (s.kind === "folder" && next) await d.refolded(t, next).catch(() => undefined);
    return s;
  };

  const remove = async (t: Teammate, sourceId: string) => {
    const s = sources(t).find((x) => x.id === sourceId);
    if (!s) throw new Error("That source isn't there any more.");
    const next = await put(t.id, (l) => l.filter((x) => x.id !== s.id));
    await removeSource(t.folder, s);
    if (s.kind === "folder" && next) await d.refolded(t, next).catch(() => undefined);
  };

  /** A change undone, from its line in the chat (with where that line is) or the Knowledge page; the line says Undone after. */
  const undo = async (t: Teammate, change: string, at?: { sid: string; seq: number }) => {
    const r = await d.lock(t.id, () => undoChange(t.folder, change, d.memoryFile));
    if (typeof r === "string") throw new Error(r);
    const lane = at ? await d.laneOf(at.sid, at.seq).catch(() => null) : null;
    if (at && lane) await d.say(at.sid, lane, { type: "mate.learned", mate: t.id, name: t.name, change, lines: [], undone: true, of: at.seq }).catch(() => undefined);
    return r;
  };

  /**
   * The routes under /api/teammates/:id: knowledge (GET the page, POST a source), knowledge/:source (DELETE), knowledge/:source/refresh
   * (POST), memory/history (GET), memory/history/:change (GET its diff), memory/restore and memory/undo (POST {change}).
   */
  const http = async (t: Teammate, method: string, sub: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> => {
    const ok = (b: unknown) => ({ status: 200, body: b });
    try {
      if (sub === "knowledge") {
        if (method === "GET") return ok(await view(t));
        if (method === "POST") {
          const s = await add(t, body);
          return ok({ added: s, ...(await view((await d.get(t.id)) ?? t)) });
        }
      }
      const one = /^knowledge\/([\w-]{1,40})(\/refresh)?$/.exec(sub);
      if (one && method === "DELETE" && !one[2]) return (await remove(t, one[1]!), ok(await view((await d.get(t.id)) ?? t)));
      if (one && method === "POST" && one[2]) return (await refresh(t, one[1]!), ok(await view((await d.get(t.id)) ?? t)));
      if (sub === "memory/history" && method === "GET") return ok({ changes: await changesOf(t.folder) });
      const h = /^memory\/history\/([\w-]{1,40})$/.exec(sub);
      if (h && method === "GET") {
        const c = await changeDiff(t.folder, h[1]!);
        return c ? ok(c) : { status: 404, body: { error: "That change isn't kept any more." } };
      }
      if ((sub === "memory/restore" || sub === "memory/undo") && method === "POST") {
        const change = typeof body.change === "string" ? body.change : "";
        if (sub === "memory/restore") {
          const r = await d.lock(t.id, () => restoreTo(t.folder, change, d.memoryFile));
          if (typeof r === "string") return { status: 400, body: { error: r } };
          return ok({ change: r, changes: await changesOf(t.folder) });
        }
        const at = typeof body.sid === "string" && typeof body.seq === "number" ? { sid: body.sid, seq: body.seq } : undefined;
        const r = await undo(t, change, at);
        return ok({ change: r, ...(await view(t)) });
      }
      return { status: 405, body: { error: "Not allowed" } };
    } catch (e) {
      return { status: 400, body: { error: (e as Error).message } };
    }
  };

  return { withNote, withOwn, afterRun, tick, http, record, refresh, view };
}

export type CrewKnowledge = ReturnType<typeof crewKnowledge>;

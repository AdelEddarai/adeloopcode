import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Artifact, ArtifactSummary } from "../artifacts.js";
import { artifactAct } from "../step-words.js";
import type { SessionEvent } from "../types.js";

/**
 * The crew's artifacts as the page has them (artifacts.ts): each session's list, fetched again whenever a step on an artifact
 * finishes there, shared by every place that shows them (the Work panel, the cards in the chat), and the one open in the panel.
 */

const base = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/artifacts`;

/** How many steps on artifacts have finished in a session's log: a new one means its artifacts may have changed. */
export function artifactTick(events: readonly SessionEvent[]): number {
  let n = 0;
  for (const e of events) if (e.body.type === "tool.result" && artifactAct(e.body.name) && artifactAct(e.body.name) !== "read" && artifactAct(e.body.name) !== "list") n++;
  return n;
}

type Listed = { tick: number; list: ArtifactSummary[] | null; asked?: number; subs: Set<() => void> };
const lists = new Map<string, Listed>();
const listOf = (sid: string): Listed => {
  let l = lists.get(sid);
  if (!l) lists.set(sid, (l = { tick: -1, list: null, subs: new Set() }));
  return l;
};
const told = (sid: string) => listOf(sid).subs.forEach((f) => f());

/** Fetch a session's list again (after the person kept, undid or deleted something). */
export async function refreshArtifacts(sid: string, invite: string): Promise<void> {
  const l = listOf(sid);
  const asked = (l.asked = Date.now());
  const r = await fetch(`${base(sid)}?invite=${encodeURIComponent(invite)}`).catch(() => null);
  if (!r?.ok || l.asked !== asked) return;
  l.list = ((await r.json().catch(() => ({}))) as { artifacts?: ArtifactSummary[] }).artifacts ?? [];
  told(sid);
}

/** A session's artifacts, newest change first: null until first heard; fetched again as steps on them finish. */
export function useArtifactList(sid: string, invite: string, events: readonly SessionEvent[], on = true): ArtifactSummary[] | null {
  const tick = useMemo(() => artifactTick(events), [events, events.length]);
  const l = listOf(sid);
  useEffect(() => {
    if (!on || !invite) return;
    if (l.tick === tick && l.list) return;
    l.tick = tick;
    void refreshArtifacts(sid, invite);
  }, [sid, invite, tick, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(
    (cb) => (l.subs.add(cb), () => void l.subs.delete(cb)),
    () => l.list,
  );
}

/** One artifact whole, fetched again when it changes (its version in the list moves, or `tick` does). */
export function useArtifact(sid: string, invite: string, id: string | null, tick: number): { artifact: Artifact | null; gone: boolean; reload: () => void } {
  const [got, setGot] = useState<{ id: string; a: Artifact | null; gone: boolean } | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!id) return;
    let off = false;
    void fetch(`${base(sid)}/${encodeURIComponent(id)}?invite=${encodeURIComponent(invite)}`)
      .then(async (r) => (r.status === 404 ? { gone: true } : r.ok ? ((await r.json()) as { artifact?: Artifact }) : {}))
      .then((x) => !off && setGot((was) => ("gone" in x ? { id, a: null, gone: true } : x.artifact ? { id, a: x.artifact, gone: false } : (was ?? { id, a: null, gone: false }))))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [sid, invite, id, tick, again]);
  return { artifact: got?.id === id ? got.a : null, gone: got?.id === id && got.gone, reload: () => setAgain((n) => n + 1) };
}

export type ArtifactAct = "keep" | "undo" | "resolve" | "restore" | "delete" | "write" | "ask" | "meta" | "note" | "reply" | "answer";

/** The person's own hand on an artifact: keep changes, undo one, a note done, an earlier version back, or delete it. */
export async function actOnArtifact(sid: string, invite: string, id: string, act: ArtifactAct, body: { change?: string; note?: string; version?: number; body?: string; base?: number; force?: boolean; lane?: string; quote?: string; text?: string; meta?: Record<string, unknown>; kind?: string; row?: Record<string, string>; keep?: boolean; title?: string } = {}): Promise<{ ok: true; artifact: Artifact | null } | { ok: false; error: string; conflict?: boolean }> {
  const r = await fetch(`${base(sid)}/${encodeURIComponent(id)}/${act}?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) return { ok: false, error: "Couldn't reach Friday." };
  const j = (await r.json().catch(() => ({}))) as { artifact?: Artifact | null; error?: string; conflict?: boolean };
  if (!r.ok) return { ok: false, error: j.error ?? "That didn't work.", ...(j.conflict ? { conflict: true } : {}) };
  void refreshArtifacts(sid, invite);
  return { ok: true, artifact: j.artifact ?? null };
}

export { openArtifact, showArtifact, useOpenArtifact } from "./artifact-open.js";

export { KIND_WORD, KIND_VERB, csvRows, csvText, tableOf, columnType, cellNumber, rowIndex, canvasOf, slidesOf, wordCount, type ArtifactKind, type ArtifactMeta, type ColumnType, type TableView, type DocFormat, type Channel, type CanvasDoc, type CanvasItem, type CanvasLink } from "../artifact-model.js";

/** Its kind as the person reads it: "Doc", "Doc · Email", "Table · Board". */
export function kindLabel(a: Pick<Artifact, "kind" | "meta">): string {
  const k = { doc: "Doc", table: "Table", canvas: "Canvas", app: "App" }[a.kind];
  const f = a.kind === "doc" && a.meta?.format && a.meta.format !== "page" ? a.meta.format : a.kind === "table" && a.meta?.view && a.meta.view !== "grid" ? a.meta.view : "";
  return f ? `${k} · ${f[0]!.toUpperCase()}${f.slice(1)}` : k;
}

/** A new artifact of the person's own (New in Work: a kind, a template, a file brought in). */
export async function makeArtifact(sid: string, invite: string, a: { kind: string; title: string; body: string; meta?: Record<string, unknown> }): Promise<{ ok: true; artifact: Artifact } | { ok: false; error: string }> {
  const r = await fetch(`${base(sid)}?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) }).catch(() => null);
  if (!r) return { ok: false, error: "Couldn't reach Friday." };
  const j = (await r.json().catch(() => ({}))) as { artifact?: Artifact; error?: string };
  if (!r.ok || !j.artifact) return { ok: false, error: j.error ?? "That didn't work." };
  void refreshArtifacts(sid, invite);
  return { ok: true, artifact: j.artifact };
}

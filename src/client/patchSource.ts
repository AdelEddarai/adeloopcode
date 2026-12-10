import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DiffFile } from "../types.js";

/**
 * The session a change set's patches are fetched from (session/patches.ts): a page opening a session is sent the older change
 * sets by name and counts only, and a file's text comes when its card is opened.
 */
export const PatchSource = createContext<{ sid: string; invite: string } | null>(null);

/**
 * PatchSource for what is drawn outside the feed (the Changes panel, the file tree): since spec 13 the desktop app is sent every
 * change set by name and counts, the latest too, so these fetch a file's text as they show it, as the feed's cards do.
 */
export function WithPatches({ sid, invite, children }: { sid: string; invite: string; children: ReactNode }) {
  const value = useMemo(() => ({ sid, invite }), [sid, invite]);
  return createElement(PatchSource.Provider, { value }, children);
}

/** Change sets already fetched, by session and seq: each is the same for good, so it is asked for once. */
const fetched = new Map<string, Promise<DiffFile[]>>();

function changeSet(sid: string, invite: string, seq: number): Promise<DiffFile[]> {
  const key = `${sid}:${seq}`;
  let p = fetched.get(key);
  if (!p) {
    p = fetch(`/api/sessions/${encodeURIComponent(sid)}/diff?seq=${seq}&invite=${encodeURIComponent(invite)}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<{ files: DiffFile[] }>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => j.files);
    // A failed fetch is tried again the next time the card is opened.
    p.catch(() => fetched.delete(key));
    fetched.set(key, p);
  }
  return p;
}

/**
 * `files` with the text of those left on the server filled in, once `open` (a folded card asks for nothing: a long session has
 * a hundred of them). Until it has come, those files are as they were, with no patch to draw.
 */
export function useFullFiles(files: DiffFile[], open = true): { files: DiffFile[]; loading: boolean } {
  const src = useContext(PatchSource);
  const seqs = useMemo(() => [...new Set(files.flatMap((f) => (f.later ? [f.later] : [])))], [files]);
  const [got, setGot] = useState<Map<number, DiffFile[]>>(() => new Map());
  const want = open && !!src && seqs.some((q) => !got.has(q));
  useEffect(() => {
    if (!want || !src) return;
    let on = true;
    void Promise.all(seqs.map((q) => changeSet(src.sid, src.invite, q).then((fs) => [q, fs] as const)))
      .then((all) => on && setGot((m) => new Map([...m, ...all])))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [want, src?.sid, src?.invite, seqs.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const full = useMemo(
    () =>
      !seqs.length
        ? files
        : files.map((f) => {
            const whole = f.later ? got.get(f.later)?.find((x) => x.path === f.path && !!x.patch) : undefined;
            if (!whole) return f;
            const { later: _, ...rest } = f;
            return { ...rest, patch: whole.patch };
          }),
    [files, got, seqs],
  );
  // A file the log could only keep part of: its whole diff read from the project as it is now, used when it is still the same
  // change (same counts). Then it is shown whole, with no "cut short" (Arun, 2026-12-04: "why do we even have cut short").
  const cut = useMemo(() => full.filter((f) => f.truncated && (f.additions || f.deletions)), [full]);
  const [live, setLive] = useState<Map<string, DiffFile>>(() => new Map());
  const wantLive = open && !!src && cut.some((f) => !live.has(liveKey(f)));
  useEffect(() => {
    if (!wantLive || !src) return;
    let on = true;
    void Promise.all(cut.filter((f) => !live.has(liveKey(f))).map((f) => wholeNow(src.sid, src.invite, f).then((w) => [liveKey(f), w] as const)))
      .then((all) => on && setLive((m) => new Map([...m, ...all.filter((x): x is readonly [string, DiffFile] => !!x[1])])))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [wantLive, src?.sid, src?.invite, cut.map(liveKey).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const whole = useMemo(() => (!live.size ? full : full.map((f) => (f.truncated && live.has(liveKey(f)) ? live.get(liveKey(f))! : f))), [full, live]);
  return { files: whole, loading: want };
}

const liveKey = (f: DiffFile) => `${f.repo ?? ""}:${f.path}:${f.additions}:${f.deletions}`;
/** Read once per session and file and counts: a failed or different read is asked again only on the next open. */
const liveRead = new Map<string, Promise<DiffFile | null>>();
function wholeNow(sid: string, invite: string, f: DiffFile): Promise<DiffFile | null> {
  const key = `${sid}:${liveKey(f)}`;
  let p = liveRead.get(key);
  if (!p) {
    const one = (staged: boolean) =>
      fetch(`/api/sessions/${encodeURIComponent(sid)}/repo?op=gitdiff&staged=${staged ? 1 : 0}&path=${encodeURIComponent(f.path)}${f.repo ? `&dir=${encodeURIComponent(f.repo)}` : ""}&invite=${encodeURIComponent(invite)}`, { credentials: "same-origin" })
        .then((r) => (r.ok ? (r.json() as Promise<{ output?: string }>) : null))
        .then((j) => {
          const out = j?.output ? (JSON.parse(j.output) as { files?: DiffFile[] }) : null;
          const w = out?.files?.find((x) => x.path === f.path);
          return w && w.patch && !w.truncated && w.additions === f.additions && w.deletions === f.deletions ? { ...f, patch: w.patch, truncated: false } : null;
        })
        .catch(() => null);
    p = one(false).then((w) => w ?? one(true));
    p.then((w) => void (w || liveRead.delete(key)));
    liveRead.set(key, p);
  }
  return p;
}

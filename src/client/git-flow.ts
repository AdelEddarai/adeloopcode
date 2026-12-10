import { useEffect, useSyncExternalStore } from "react";
import type { LogEntry } from "../runner/git.js";
import type { FlowStatus, Midway } from "../runner/git-flow.js";
import type { IconName } from "./icons.js";
import type { Send } from "./useSession.js";

/**
 * The Changes tab's git flow (Arun, 2026-12-05: "1-5", then "ok looks good", on the approved git-c mocks): the folder's git as one
 * store the Git view, the commit box and the thread card all read, so the button that knows the next step says the same thing
 * everywhere, and the moves that change it (commit, push, pull, sync, fetch, a merge's Abort and Continue) are made once.
 */

export interface Compare {
  base: string;
  ahead: number;
  behind: number;
  files: number;
  additions: number;
  deletions: number;
}

/** What the one main button does next (Arun, 2026-12-05, item 2: "Commit N / Publish branch / Push N / Pull N / Sync / Create pull request"). */
export type StepKind = "commit-staged" | "commit-files" | "commit-all" | "publish" | "push" | "pull" | "sync" | "pr" | "none";
export interface Step {
  kind: StepKind;
  label: string;
  icon: IconName | "cloud" | "sync" | null;
}

export interface StepInput {
  /** Files staged: committed as they are, before anything else. */
  staged: number;
  /** The agent's change set in this folder: committed when nothing is staged, as the commit always has. */
  agentFiles: number;
  /** Everything changed here, staged or not, new or not. */
  changed: number;
  upstream: boolean;
  ahead: number;
  behind: number;
  origin: boolean;
  github: boolean;
  /** On main, master, trunk or develop: what a pull request merges into, so none is offered from it. */
  onDefault: boolean;
  /** A pull request is open for this branch already. */
  prOpen: boolean;
  /** Clashing files: nothing moves until they are settled. */
  conflicted: number;
}

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/**
 * The next step, in the order work goes up: what is staged; else the agent's files (as the commit always did); else whatever is
 * changed here; then a branch never pushed is published, one ahead and behind is synced, one ahead pushed, one behind pulled; and
 * a pushed branch with no pull request gets one.
 */
export function nextStep(s: StepInput): Step {
  if (s.staged > 0) return { kind: "commit-staged", label: `Commit ${s.staged} staged`, icon: null };
  if (s.agentFiles > 0 && !s.conflicted) return { kind: "commit-files", label: `Commit ${files(s.agentFiles)}`, icon: null };
  if (s.changed - s.conflicted > 0 && !s.conflicted) return { kind: "commit-all", label: `Commit ${files(s.changed)}`, icon: null };
  if (s.conflicted) return { kind: "none", label: "Commit", icon: null };
  if (s.origin && !s.upstream) return { kind: "publish", label: "Publish branch", icon: "cloud" };
  if (s.upstream && s.ahead > 0 && s.behind > 0) return { kind: "sync", label: `Sync ↓${s.behind} ↑${s.ahead}`, icon: "sync" };
  if (s.upstream && s.ahead > 0) return { kind: "push", label: `Push ${s.ahead}`, icon: "arrowUp" };
  if (s.upstream && s.behind > 0) return { kind: "pull", label: `Pull ${s.behind}`, icon: "arrowDown" };
  if (s.upstream && s.github && !s.onDefault && !s.prOpen) return { kind: "pr", label: "Create pull request", icon: "gitPullRequest" };
  return { kind: "none", label: "Commit", icon: null };
}

export const DEFAULT_BRANCH = /^(main|master|trunk|develop)$/;

/** What git stopped halfway, said as the conflicts bar's badge: "Merging main". */
export function midwayLabel(m: Midway): string {
  const what = m.what ? ` ${m.what}` : "";
  return m.kind === "merge" ? `Merging${what}` : m.kind === "rebase" ? `Rebasing${m.what ? ` onto ${m.what}` : ""}` : m.kind === "cherry-pick" ? `Cherry-picking${what}` : `Reverting${what}`;
}

/** A move that failed, kept until it is handed to the agent, tried again or put away: what stopped it, and git's own words. */
export interface Failure {
  /** "Commit stopped", "Push stopped". */
  title: string;
  /** What stopped it: "pre-commit hook", "push". */
  stage: string;
  error: string;
  /** All git said, when it said more than the reason. */
  output: string;
}

export interface Snap {
  status: FlowStatus | null;
  log: LogEntry[] | null;
  compare: Compare | null;
  /** The last look got no answer, and why. */
  error: string;
  unread: boolean;
  /** A move under way, by name: "commit", "push"… */
  busy: string | null;
  failure: Failure | null;
  /** When the folder was last read. */
  at: number;
}

const EMPTY: Snap = { status: null, log: null, compare: null, error: "", unread: false, busy: null, failure: null, at: 0 };
const snaps = new Map<string, Snap>();
const subs = new Map<string, Set<() => void>>();
const inflight = new Map<string, Promise<void>>();

export interface Where {
  sid: string;
  invite: string;
  lane: string;
  /** One of the folders the agent also works in, or "" for its own. */
  dir: string;
}

export const keyOf = (w: Where) => `${w.sid}|${w.lane}|${w.dir}`;
export const snapOf = (key: string): Snap => snaps.get(key) ?? EMPTY;

function put(key: string, patch: Partial<Snap>): void {
  snaps.set(key, { ...snapOf(key), ...patch });
  for (const f of subs.get(key) ?? []) f();
}

const url = (w: Where, op: string, extra = "") => `/api/sessions/${encodeURIComponent(w.sid)}/repo?op=${op}&lane=${encodeURIComponent(w.lane)}&invite=${encodeURIComponent(w.invite)}${w.dir ? `&dir=${encodeURIComponent(w.dir)}` : ""}${extra}`;

/** One of the repo route's reads, its JSON answer, or null with the folder's reason kept in `said`. */
export async function readRepo<T>(w: Where, op: string, extra = "", said?: (e: string) => void): Promise<T | null> {
  const r = await fetch(url(w, op, extra), { credentials: "same-origin" }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json().catch(() => null)) as { output?: string } | null;
  if (!j?.output) return null;
  try {
    const out = JSON.parse(j.output) as T & { error?: string };
    if (out && typeof out === "object" && "error" in out && out.error) {
      said?.(String(out.error));
      return null;
    }
    return out;
  } catch {
    // A folder that answers in words (not connected, not a repository) said so.
    said?.(j.output.slice(0, 300));
    return null;
  }
}

/**
 * The folder read again: its status always; with `full`, its history and how it stands to main too (the Git view). Two asks for
 * the same folder at once are one.
 */
export function refreshRepo(w: Where, full = false): Promise<void> {
  const key = `${keyOf(w)}|${full ? 1 : 0}`;
  const had = inflight.get(key);
  if (had) return had;
  const k = keyOf(w);
  const p = (async () => {
    let error = "";
    const [status, log] = await Promise.all([readRepo<FlowStatus>(w, "status", "", (e) => (error = e)), full ? readRepo<{ commits: LogEntry[] }>(w, "log", "&limit=40") : Promise.resolve(undefined)]);
    // How the branch stands to main, when it isn't that branch; a nicety, so trouble reading it is never shown.
    const compare = full && status && !DEFAULT_BRANCH.test(status.branch) ? await readRepo<Compare & { missing?: true }>(w, "compare", "&ref=main") : undefined;
    put(k, {
      ...(status ? { status } : {}),
      ...(log ? { log: log.commits } : {}),
      ...(compare !== undefined ? { compare: compare && !compare.missing ? compare : null } : full && status ? { compare: null } : {}),
      unread: !status,
      error: status ? "" : error,
      at: Date.now(),
    });
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/**
 * The folder's git for this view, read when it mounts, after each run ends (`runsEnded`), and every 15 seconds while the window
 * shows (only when `poll`): a terminal or an agent may have moved things.
 */
export function useRepo(w: Where | null, o: { full?: boolean; poll?: boolean; runsEnded?: number } = {}): Snap {
  const key = w ? keyOf(w) : "";
  const snap = useSyncExternalStore(
    (f) => {
      if (!key) return () => {};
      const set = subs.get(key) ?? new Set();
      set.add(f);
      subs.set(key, set);
      return () => void set.delete(f);
    },
    () => (key ? snapOf(key) : EMPTY),
  );
  useEffect(() => {
    if (!w) return;
    void refreshRepo(w, o.full);
    if (!o.poll) return;
    const t = setInterval(() => document.visibilityState === "visible" && void refreshRepo(w, o.full), 15_000);
    return () => clearInterval(t);
  }, [key, o.full, o.poll, o.runsEnded]); // eslint-disable-line react-hooks/exhaustive-deps
  return snap;
}

/** The folder the Git view picked, among the agent's own and the ones it also works in, shared with the commit box. */
const dirs = new Map<string, string>();
const dirSubs = new Set<() => void>();
export function useFlowDir(sid: string, lane: string): [string, (d: string) => void] {
  const k = `${sid}|${lane}`;
  const dir = useSyncExternalStore(
    (f) => (dirSubs.add(f), () => void dirSubs.delete(f)),
    () => dirs.get(k) ?? "",
  );
  return [dir, (d: string) => (dirs.set(k, d), dirSubs.forEach((f) => f()))];
}

export interface Act {
  where: Where;
  send: Send;
}

/** One move through the session (folder.git and its kin), then the folder read again; a failure kept for the box to show. */
export async function act(a: Act, busy: string, cmd: Record<string, unknown>, fail?: { title: string; stage: string }): Promise<boolean> {
  const key = keyOf(a.where);
  put(key, { busy, failure: null });
  const r = await a.send({ ...cmd, lane: a.where.lane, ...(a.where.dir ? { dir: a.where.dir } : {}), quiet: true });
  if (!r.ok) put(key, { failure: { title: fail?.title ?? "That didn't work", stage: r.detail?.stage || fail?.stage || "", error: r.error ?? "That didn't work.", output: r.detail?.output ?? "" } });
  await refreshRepo(a.where, true);
  put(key, { busy: null });
  return r.ok;
}

export const putAway = (w: Where) => put(keyOf(w), { failure: null });
export const setFailure = (w: Where, f: Failure | null) => put(keyOf(w), { failure: f });

/** The steps that aren't a commit, as the session's folder.git moves. */
export const STEP_CMD: Record<"publish" | "push" | "pull" | "sync" | "fetch" | "force", { action: string; title: string; stage: string }> = {
  publish: { action: "push", title: "Publish stopped", stage: "push" },
  push: { action: "push", title: "Push stopped", stage: "push" },
  force: { action: "force", title: "Force push stopped", stage: "push" },
  pull: { action: "pull", title: "Pull stopped", stage: "pull" },
  sync: { action: "sync", title: "Sync stopped", stage: "merge" },
  fetch: { action: "fetch", title: "Fetch stopped", stage: "fetch" },
};

/** The commit box and the PR form opened from elsewhere (the thread card's row): which session, and which. */
export const FLOW_OPEN = "friday:git-flow";
export type FlowOpen = { sid: string; what: "commit" | "pr" };
export function openFlow(sid: string, what: FlowOpen["what"]): void {
  // A moment later: the Changes tab is opened first, and its box has to be drawn to take the focus.
  setTimeout(() => dispatchEvent(new CustomEvent<FlowOpen>(FLOW_OPEN, { detail: { sid, what } })), 60);
  pendingOpen.set(sid, { what, at: Date.now() });
}
/** Asked for just before the Changes tab was drawn: taken by the box once, within a few seconds. */
const pendingOpen = new Map<string, { what: FlowOpen["what"]; at: number }>();
export function takeOpen(sid: string, what: FlowOpen["what"]): boolean {
  const p = pendingOpen.get(sid);
  if (!p || p.what !== what) return false;
  pendingOpen.delete(sid);
  return Date.now() - p.at < 5_000;
}

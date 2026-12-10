import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import "./git-panel.css";
import type { RepoStatus, StatusEntry } from "../runner/git.js";
import type { SessionState } from "../session/projection.js";
import { MAIN_LANE, type DiffFile, type Member } from "../types.js";
import { BranchButton } from "./Branches.js";
import { DiffView } from "./DiffView.js";
import { hunksOf } from "./git-hunks.js";
import { act, DEFAULT_BRANCH, readRepo, refreshRepo, useFlowDir, useRepo, type Where } from "./git-flow.js";
import { Icon } from "./icons.js";
import { patchLines } from "./patchLines.js";
import { Picker, Skeleton, SkeletonCode, relTime, useConfirm } from "./ui.js";
import { CircleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/dass/EmptyState";
import type { Send } from "./useSession.js";

/**
 * The folder's git, worked by hand (Arun, 2026-10-25, after the other tools' git panels): what is staged, what isn't and what
 * is new, each file openable to its hunks, any file or hunk staged, unstaged or thrown away; the branch, how it stands to its
 * upstream and to main; and the branch's history, each commit openable to its changes. Reads come straight from the folder (the
 * repo route, through git-flow.ts's store, which the commit box and the thread card read too); moves go through the session
 * (folder.git), so a change by hand is seen like an agent's.
 *
 * Laid out as the approved mock git-c1 has it (Arun, 2026-12-05: "1-5", "ok looks good"): the branch and what it goes into on one
 * line with the lines changed, then Staged and Changes as one-line rows with no hint under them, a row's stage and throw-away
 * buttons over its counts while it is pointed at. The commit is the tab's foot (GitFlow.tsx CommitBox), no longer a dialog.
 */

type Key = `staged:${string}` | `unstaged:${string}` | `untracked:${string}` | `commit:${string}`;

const LETTER: Record<StatusEntry["status"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };

/** The last repository a Commit asked the Git view for (Activity.tsx DiffCard), for a panel drawn just after it was asked. */
let commitIn: { dir: string; at: number } | null = null;
if (typeof addEventListener === "function") addEventListener("friday:commit-in", (e) => void (commitIn = { dir: (e as CustomEvent<{ dir?: string }>).detail?.dir ?? "", at: Date.now() }));

export function GitPanel({ state, sid, invite, send, me, lane }: { state: SessionState; sid: string; invite: string; send: Send; me: Member; lane?: string }) {
  const laneId = lane ?? MAIN_LANE;
  const engine = state.engines[laneId] ?? state.engines[MAIN_LANE];
  const live = !!engine?.online;
  const mayWork = live && engine.mode !== "plan";
  const [open, setOpen] = useState<Key | null>(null);
  const [patches, setPatches] = useState<Record<string, DiffFile[] | "loading" | "none" | "failed">>({});
  const openRef = useRef(open);
  openRef.current = open;
  const patchesRef = useRef(patches);
  patchesRef.current = patches;
  // The folders the agent also works in (multi-repo): the latest change set names them; the panel reads and acts in the one picked.
  const others = [...new Set((state.diffs[laneId]?.files ?? []).map((f) => f.repo).filter((r): r is string => !!r))];
  // The folder picked is shared with the commit box (git-flow.ts), so a commit goes where the panel is looking.
  const [dir, setDir] = useFlowDir(sid, laneId);
  // Asked for by a repository's Commit just before this panel was first drawn (the Git view is drawn when first shown).
  useEffect(() => {
    if (commitIn && Date.now() - commitIn.at < 5_000 && others.includes(commitIn.dir)) setDir(commitIn.dir);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (dir && !others.includes(dir)) setDir("");
  }, [others.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  // A repository's Commit in the agents' changes (Activity.tsx DiffCard): this panel, on that repository ("" is its own folder).
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ dir?: string }>).detail?.dir ?? "";
      setDir(d && others.includes(d) ? d : "");
    };
    addEventListener("friday:commit-in", on);
    return () => removeEventListener("friday:commit-in", on);
  }, [others.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ask, confirmUI] = useConfirm();
  const alive = useRef(true);
  // Set again on mounting: React's development double mount ran the clean-up once and left every read dropped.
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const where: Where | null = live ? { sid, invite, lane: laneId, dir } : null;
  // On opening, after every run ends, and now and then while the panel is up: a terminal or an agent may have moved things.
  const runsEnded = Object.values(state.laneRuns).filter((r) => r.status !== "running").length + (state.run.status !== "running" ? 1 : 0);
  const snap = useRepo(where, { full: true, poll: true, runsEnded });
  const { status, log, compare, unread, busy } = snap;
  const error = snap.error;
  const read = useCallback(<T,>(op: string, extra = ""): Promise<T | null> => (where ? readRepo<T>(where, op, extra) : Promise.resolve(null)), [sid, invite, laneId, dir, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback(() => (where ? refreshRepo(where, true) : Promise.resolve()), [sid, invite, laneId, dir, live]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Bumped by each fresh look and each Try again, so the row that is open reads its changes again (below). */
  const [again, setAgain] = useState(0);
  const looked = `${snap.at}:${again}`;
  // What is open may have changed under it: the rest are forgotten, and the open one keeps what it showed until it has been read
  // again. Clearing it too left an open row on "Reading…" for good (2026-10-28 QA; Arun: "TEST EVERYTHING… EVERY INTERACTION").
  useEffect(() => {
    setPatches((p) => Object.fromEntries(Object.entries(p).filter(([k, v]) => k === openRef.current && v !== "loading")));
  }, [snap.at]);

  /** One move through the session, then a fresh look (git-flow.ts act): its failure, if any, is the foot's note. */
  const move = (label: string, cmd: Record<string, unknown>) => (where ? act({ where, send }, label, { type: "folder.git", ...cmd }, { title: "That didn't work", stage: "" }) : Promise.resolve(false));
  const discard = (paths: string[], untracked: boolean) =>
    ask({
      title: untracked ? `Delete ${paths.length === 1 ? paths[0] : `${paths.length} untracked files`}?` : `Throw away the changes to ${paths.length === 1 ? paths[0] : `${paths.length} files`}?`,
      body: untracked ? "They aren't in git, so nothing keeps a copy." : "Staged or not, the files go back to the last commit. There is no undo for this.",
      action: untracked ? "Delete" : "Throw away",
      onConfirm: () => void move("discard", { action: "discard", paths, untracked }),
    });

  /** The file's hunks, or a commit's changes, fetched when its row opens, and again after each fresh look while it is open. */
  const toggle = (key: Key) => setOpen(open === key ? null : key);
  /** A change that couldn't be read, read again: forgotten, and looked at afresh. */
  const readAgain = (key: Key) => {
    setPatches((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)));
    setAgain((n) => n + 1);
  };
  const failedRead = (key: Key, what: string) => (
    <p className="gx-failed" role="alert">
      Couldn't read {what}.{" "}
      <button type="button" className="link-btn" onClick={() => readAgain(key)}>
        Try again
      </button>
    </p>
  );
  const readFor = useRef({ open, looked });
  useEffect(() => {
    if (!open) return;
    // Opened again with nothing newer to show: what it read is still right.
    const was = readFor.current;
    readFor.current = { open, looked };
    const have = patchesRef.current[open];
    if (have && have !== "loading" && was.looked === looked && was.open !== open) return;
    if (!have) setPatches((p) => ({ ...p, [open]: "loading" }));
    let stale = false;
    const [kind, ...rest] = open.split(":");
    const ref = rest.join(":");
    void (kind === "commit"
      ? read<{ files: DiffFile[] }>("show", `&ref=${encodeURIComponent(ref)}`)
      : read<{ files: DiffFile[] }>("gitdiff", `&staged=${kind === "staged" ? 1 : 0}&path=${encodeURIComponent(ref)}`)
    ).then((got) => {
      // Nothing came back is not "nothing changed": said as a read that failed, with Try again (below).
      if (!stale && alive.current) setPatches((p) => ({ ...p, [open]: got === null ? (Array.isArray(p[open]) ? p[open] : "failed") : got.files?.length ? got.files : "none" }));
    });
    return () => void (stale = true);
  }, [open, looked, read]);

  const changed = status ? status.staged.length + status.unstaged.length + status.untracked.length + status.conflicted.length : 0;
  const branch = status?.branch ?? engine?.branch ?? "";

  if (!live) {
    return (
      <div className="gitp gitp-empty">
        <p className="muted">No computer is working in this session right now, so its git can't be read.</p>
      </div>
    );
  }

  /** A file's size as the mock has it: +adds −dels, quiet when nothing is known (a new file not read yet). */
  const sizeOf = (kind: "staged" | "unstaged" | "untracked", path: string) => status?.counts?.[`${kind === "untracked" ? "unstaged" : kind}:${path}`];

  const fileRow = (kind: "staged" | "unstaged" | "untracked", path: string, entry?: StatusEntry) => {
    const key: Key = `${kind}:${path}`;
    const on = open === key;
    const got = patches[key];
    const name = path.split("/").pop() ?? path;
    const folder = path.slice(0, path.length - name.length).replace(/\/$/, "");
    const letter = entry ? LETTER[entry.status] : "A";
    const tone = entry?.status ?? "added";
    const size = sizeOf(kind, path);
    return (
      <li key={key} className={`gitp-file gx-file${on ? " on" : ""}`}>
        <div className="gx-row">
          <button type="button" className="gx-main" aria-expanded={on} onClick={() => toggle(key)} title={entry?.from ? `${entry.from} → ${path}` : path}>
            <span className="gx-name">{name}</span>
            {folder && <span className="gx-dir">{folder}</span>}
            {entry?.from && <span className="gx-dir">from {entry.from.split("/").pop()}</span>}
          </button>
          {/* A binary file has no lines to count: git says 0 and 0, which reads as "nothing changed". */}
          {size && (size[0] > 0 || size[1] > 0) && (
            <span className="gx-nums" aria-hidden={mayWork ? "true" : undefined}>
              <span className="diff-add">+{size[0]}</span>
              <span className="diff-del">−{size[1]}</span>
            </span>
          )}
          {mayWork && (
            <span className="gx-acts">
              {kind !== "staged" && (
                <button type="button" className="gx-icon" title={kind === "untracked" ? "Delete this file" : "Throw the changes away"} aria-label={kind === "untracked" ? `Delete ${path}` : `Throw away the changes to ${path}`} disabled={!!busy} onClick={() => discard([path], kind === "untracked")}>
                  <Icon name={kind === "untracked" ? "trash" : "rewind"} size={14} />
                </button>
              )}
              {kind === "staged" ? (
                <button type="button" className="gx-icon" title="Unstage: leave it out of the commit" aria-label={`Unstage ${path}`} disabled={!!busy} onClick={() => void move("unstage", { action: "unstage", paths: [path] })}>
                  <Icon name="minus" size={14} />
                </button>
              ) : (
                <button type="button" className="gx-icon" title="Stage: put it in the commit" aria-label={`Stage ${path}`} disabled={!!busy} onClick={() => void move("stage", { action: "stage", paths: [path] })}>
                  <Icon name="plus" size={14} />
                </button>
              )}
            </span>
          )}
          <span className={`gx-letter is-${tone}`} title={entry ? entry.status : "new, not in git yet"}>
            {letter}
          </span>
        </div>
        {on && (
          <div className="gitp-hunks">
            {got === "loading" || !got ? (
              <SkeletonCode lines={6} label="Reading the change" />
            ) : got === "failed" ? (
              failedRead(key, "this change")
            ) : got === "none" ? (
              <p className="muted small">{kind === "untracked" ? "An empty file." : entry?.status === "deleted" ? "The whole file was deleted." : "Nothing to show."}</p>
            ) : (
              got.flatMap((f) =>
                hunksOf(f).map((h, i) => (
                  <div key={`${f.path}:${i}`} className="gitp-hunk">
                    <DiffView path={f.path} lines={patchLines(h.patch)} defaultOpen maxHeight={300} />
                    {mayWork && (
                      <div className="gitp-hunk-acts">
                        <span className="muted small">
                          Hunk {i + 1} of {hunksOf(f).length} · <b className="diff-add">+{h.additions}</b> <b className="diff-del">−{h.deletions}</b>
                        </span>
                        {kind === "staged" ? (
                          <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void move("hunk", { action: "hunk", patch: h.patch, cached: true, reverse: true })}>
                            Unstage hunk
                          </button>
                        ) : kind === "unstaged" ? (
                          <>
                            <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void move("hunk", { action: "hunk", patch: h.patch, cached: true })}>
                              Stage hunk
                            </button>
                            <button
                              type="button"
                              className="btn ghost small gitp-danger"
                              disabled={!!busy}
                              onClick={() => ask({ title: `Throw away hunk ${i + 1} of ${f.path}?`, body: "Those lines go back to how the last commit has them.", action: "Throw away", onConfirm: () => void move("hunk", { action: "hunk", patch: h.patch, reverse: true }) })}
                            >
                              Throw away
                            </button>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                )),
              )
            )}
          </div>
        )}
      </li>
    );
  };

  /** A group of files: its name and count, its actions at the end, its rows. No line of hint under it (Arun, 2026-11-28: "hardly any grey"). */
  const section = (title: string, count: number, actions: ReactNode, children: ReactNode, tone = "") =>
    count > 0 ? (
      <section className={`gx-sec${tone ? ` ${tone}` : ""}`} aria-label={title}>
        <header className="gx-sec-head">
          <h3>
            {title} <span className="gx-count">{count}</span>
          </h3>
          {mayWork && <span className="gx-sec-acts">{actions}</span>}
        </header>
        <ul className="gx-list">{children}</ul>
      </section>
    ) : null;

  const unpushed = log?.filter((c) => c.pushed === false).length ?? 0;
  const lines = status ? Object.values(status.counts ?? {}).reduce((t, [a, d]) => [t[0] + a, t[1] + d], [0, 0]) : [0, 0];
  const into = compare?.base ?? (status && !DEFAULT_BRANCH.test(status.branch) ? "main" : "");

  return (
    <div className="gitp gx">
      {confirmUI}
      {/* The branch, what it goes into, and the lines changed here, on one line (mock git-c1). */}
      <header className="gx-head">
        <div className="gx-branch">
          {others.length > 0 && (
            <label className="gitp-dir" title="Which folder: the agent's own, or one it also works in">
              <Picker value={dir} label="Which folder" onChange={setDir} options={[{ value: "", label: (engine?.cwd ?? "This folder").split(/[\\/]/).filter(Boolean).pop() ?? "This folder" }, ...others.map((d) => ({ value: d, label: d.split(/[\\/]/).filter(Boolean).pop() ?? d, sub: d }))]} />
            </label>
          )}
          <BranchButton sid={sid} invite={invite} send={send} lane={laneId} branch={branch} idle={state.run.status !== "running"} />
          {into && <span className="gx-into">→ {into}</span>}
          <span className="gx-grow" />
          {changed > 0 && (
            <span className="gx-nums gx-total">
              <span className="diff-add">+{lines[0]}</span>
              <span className="diff-del">−{lines[1]}</span>
            </span>
          )}
        </div>
      </header>
      {error && !(unread && !status) && <p className="form-error gitp-error">{error}</p>}
      <div className="gx-body">
        {!status ? (
          unread ? (
            <EmptyState small className="gx-unread" tone="bad" icon={<CircleAlertIcon />} title="Couldn't read the folder's git" action={<Button variant="outline" size="sm" onClick={() => void refresh()}>Try again</Button>}>
              <span role="alert">{snap.error || "Friday didn't answer. The computer may be busy or offline."}</span>
            </EmptyState>
          ) : (
            // The changes in their shape while git is read: a heading and a few file rows.
            <div className="gx-skel" role="status" aria-label="Reading the folder's git">
              <Skeleton w={92} h={12} />
              {[52, 38, 60].map((w, i) => (
                <div key={i} className="gx-skel-file">
                  <Skeleton w={14} h={14} r={4} />
                  <Skeleton w={`${w}%`} h={11} />
                </div>
              ))}
            </div>
          )
        ) : changed === 0 ? (
          <div className="gx-clean">
            <span className="gx-clean-mark" aria-hidden="true">
              <Icon name="check" size={14} />
            </span>
            <b>Nothing to commit</b>
          </div>
        ) : (
          <>
            {/* Each clashing file says how, and Mark resolved stages it as it now stands (Arun, 2026-12-05, item 5). */}
            {status.conflicted.length > 0 &&
              section(
                "Conflicts",
                status.conflicted.length,
                null,
                status.conflicted.map((p) => (
                  <li key={p} className="gitp-file gx-file gx-clash">
                    <div className="gx-row">
                      <span className="gx-main">
                        <span className="gx-name">{p.split("/").pop()}</span>
                        <span className="gx-dir">{p.slice(0, Math.max(0, p.lastIndexOf("/")))}</span>
                      </span>
                      <Badge className="gf-red">{status.clash?.[p] ?? "both changed"}</Badge>
                      {mayWork && (
                        <Button type="button" variant="outline" size="xs" className="gx-resolve" disabled={!!busy} onClick={() => void move("stage", { action: "stage", paths: [p] })}>
                          Mark resolved
                        </Button>
                      )}
                      <span className="gx-letter is-conflict">U</span>
                    </div>
                  </li>
                )),
                "bad",
              )}
            {section(
              "Staged",
              status.staged.length,
              <button type="button" className="gx-icon" title="Unstage all" aria-label="Unstage all" disabled={!!busy} onClick={() => void move("unstage", { action: "unstage", paths: status.staged.map((e) => e.path) })}>
                <Icon name="minus" size={14} />
              </button>,
              status.staged.map((e) => fileRow("staged", e.path, e)),
            )}
            {/* What isn't staged, changed or new, in one group (mock git-c1). */}
            {section(
              "Changes",
              status.unstaged.length + status.untracked.length,
              <>
                {status.unstaged.length > 0 && (
                  <button type="button" className="gx-icon" title="Throw all away" aria-label="Throw all the changes away" disabled={!!busy} onClick={() => discard(status.unstaged.map((e) => e.path), false)}>
                    <Icon name="rewind" size={14} />
                  </button>
                )}
                <button type="button" className="gx-icon" title="Stage all" aria-label="Stage all" disabled={!!busy} onClick={() => void move("stage", { action: "stage", paths: [...status.unstaged.map((e) => e.path), ...status.untracked] })}>
                  <Icon name="plus" size={14} />
                </button>
              </>,
              [...status.unstaged.map((e) => fileRow("unstaged", e.path, e)), ...status.untracked.map((p) => fileRow("untracked", p))],
            )}
          </>
        )}
        {/* The branch's commits, newest first, a line each: hollow ones are only on this computer. */}
        <section className="gx-sec gx-history" aria-label="History">
          <header className="gx-sec-head">
            <h3>
              History {log && log.length > 0 && <span className="gx-count">{log.length}</span>}
            </h3>
            {unpushed > 0 && <span className="gx-unpushed">{unpushed} not pushed</span>}
          </header>
          {!log ? (
            // The commits' rows in grey: a dot and a subject.
            <div className="gx-skel-log" role="status" aria-label="Reading the history">
              {[64, 48, 72, 40, 56].map((w, i) => (
                <div key={i} className="gx-skel-commit">
                  <Skeleton w={9} h={9} r={5} />
                  <div className="gx-skel-text">
                    <Skeleton w={`${w}%`} h={11} />
                  </div>
                </div>
              ))}
            </div>
          ) : log.length === 0 ? (
            <p className="gx-quiet">No commits yet.</p>
          ) : (
            <ol className="gx-log">
              {log.map((c) => {
                const key: Key = `commit:${c.sha}`;
                const on = open === key;
                const got = patches[key];
                return (
                  <li key={c.sha} className={`gx-commit${c.pushed === false ? " local" : ""}${on ? " on" : ""}`}>
                    <button type="button" className="gx-commit-main" aria-expanded={on} onClick={() => toggle(key)} title={`${c.author} · ${new Date(c.at).toLocaleString()} · ${c.sha.slice(0, 7)}${c.pushed === false ? " · not pushed" : ""}`}>
                      <span className="gx-dot" aria-hidden="true" />
                      <span className="gx-subject">{c.subject}</span>
                      <span className="gx-when">{relTime(c.at)}</span>
                    </button>
                    {on && (
                      <div className="gitp-hunks gx-hunks">
                        {got === "loading" || !got ? (
                          <SkeletonCode lines={6} label="Reading the commit" />
                        ) : got === "failed" ? (
                          failedRead(key, "this commit")
                        ) : got === "none" ? (
                          <p className="muted small">No file changes in this commit.</p>
                        ) : (
                          got.map((f) => <DiffView key={f.path} path={f.path} status={f.status} lines={patchLines(f.patch)} defaultOpen={got.length <= 3} maxHeight={320} />)
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        {me.role === "viewer" && <p className="gx-quiet">You're watching: only the driver or an owner can stage, commit or pull.</p>}
      </div>
    </div>
  );
}

/** Whether the Git panel has anything new for its tab's dot: staged or unstaged changes. Exported for the Workbench's tab row. */
export function gitDirty(status: Pick<RepoStatus, "staged" | "unstaged" | "untracked"> | null): boolean {
  return !!status && status.staged.length + status.unstaged.length + status.untracked.length > 0;
}


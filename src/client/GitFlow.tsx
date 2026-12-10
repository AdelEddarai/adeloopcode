import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDownIcon, CloudUploadIcon, RefreshCwIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Textarea } from "@/components/ui/textarea";
import { driverOf, type SessionState } from "../session/projection.js";
import { ENGINE_NAMES, MAIN_LANE, type Member, type SessionEvent } from "../types.js";
import { commitPaths } from "../commit-paths.js";
import { reviewVia } from "./Activity.js";
import { EngineMark } from "./BrandMarks.js";
import { act, DEFAULT_BRANCH, FLOW_OPEN, midwayLabel, nextStep, openFlow, refreshRepo, STEP_CMD, takeOpen, useFlowDir, useRepo, type Act, type FlowOpen, type Snap, type Step, type Where } from "./git-flow.js";
import { Icon } from "./icons.js";
import { MenuButton, useConfirm, type MenuItem } from "./ui.js";
import type { Send } from "./useSession.js";
import "./git-flow.css";
import { PushHints, PushStop, usePushHints } from "./eng/PushHint.js";
import { pushStops, type PushFinding } from "../prepush.js";

/**
 * The Changes tab's git flow, drawn (Arun, 2026-12-05: "1-5", then "ok looks good", on the approved git-c mocks): the commit box at
 * the tab's foot with one button that knows the next step and a ▾ for the rest, the note that says why a commit or push stopped
 * with Fix it, the conflicts bar, and the thread card's row saying the same next step. The PR form is its own chunk (PrForm.tsx).
 */

const PrForm = lazy(() => import("./PrForm.js").then((m) => ({ default: m.PrForm })));

export interface FlowProps {
  state: SessionState;
  sid: string;
  invite: string;
  send: Send;
  me: Member;
  lane?: string;
  events: SessionEvent[];
}

/** Everything the box, the bar and the row share: where the folder is, how it stands, the next step and the moves. */
export function useFlow({ state, sid, invite, send, me, lane, events }: FlowProps, o: { poll?: boolean; full?: boolean } = {}) {
  const laneId = lane ?? MAIN_LANE;
  const engine = state.engines[laneId] ?? state.engines[MAIN_LANE];
  const live = !!engine?.online;
  const [dir] = useFlowDir(sid, laneId);
  const where: Where | null = live && engine?.cwd ? { sid, invite, lane: laneId, dir } : null;
  const runsEnded = Object.values(state.laneRuns).filter((r) => r.status !== "running").length + (state.run.status !== "running" ? 1 : 0);
  const snap = useRepo(where, { poll: !!o.poll, full: !!o.full, runsEnded });
  const s = snap.status;
  const changed = s ? s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length : 0;
  // The agent's files that git still has changed: its diff is read after each turn, so a file committed since is still in it.
  // Paths are the repository's in git's status and the agent's folder's in its diff, the same file when one ends with the other.
  const now = s ? [...s.staged, ...s.unstaged].map((e) => e.path).concat(s.untracked) : [];
  const agent = (state.diffs[laneId]?.files ?? []).filter((f) => (dir ? f.repo === dir : !f.repo) && now.some((p) => p === f.path || p.endsWith(`/${f.path}`)));
  const running = state.run.status === "running" || Object.values(state.laneRuns).some((r) => r.status === "running");
  // The driver or an owner, as the server holds it (core.ts folder.git and folder.commit), on a machine that isn't look-only.
  const may = (me.role === "owner" || driverOf(state, laneId)?.id === me.id) && live && engine?.mode !== "plan";
  const step: Step | null = s
    ? nextStep({ staged: s.staged.length, agentFiles: agent.length, changed, upstream: !!s.upstream, ahead: s.ahead, behind: s.behind, origin: s.origin, github: !!s.github, onDefault: DEFAULT_BRANCH.test(s.branch), prOpen: !!state.pr && !state.pr.merged, conflicted: s.conflicted.length })
    : null;
  const a: Act | null = where ? { where, send } : null;
  // The newest run's checkpoint on this lane, while nothing has undone or committed it since: "Undo this turn's changes".
  const undo = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if ((e.lane ?? MAIN_LANE) !== laneId) continue;
      if (e.body.type === "folder.restored" || e.body.type === "folder.committed") return null;
      if (e.body.type === "run.checkpoint") return e.body.checkpoint;
    }
    return null;
  })();
  const agentName = engine?.tool ? ENGINE_NAMES[engine.tool] : "the agent";
  /** Something handed to this lane's agent, as a person's message (or a suggestion to whoever drives). */
  const tell = async (text: string) => {
    const via = reviewVia(state, me, laneId);
    if (!via) return dispatchEvent(new CustomEvent("friday:notice", { detail: "Only the driver can hand this to the agent." }));
    const r = await send({ type: via, text, ...(laneId !== MAIN_LANE ? { lane: laneId } : {}) });
    dispatchEvent(new CustomEvent("friday:notice", { detail: r.ok ? `With ${agentName}.` : (r.error ?? `Couldn't hand that to ${agentName}.`) }));
    return r.ok;
  };
  return { laneId, engine, where, snap, s, agent, changed, running, may, step, a, undo, agentName, tell, dir };
}

type Flow = ReturnType<typeof useFlow>;

const stepIcon = (step: Step, size = 14) =>
  step.icon === "cloud" ? <CloudUploadIcon className="gf-ic" size={size} /> : step.icon === "sync" ? <RefreshCwIcon className="gf-ic" size={size} /> : step.icon ? <Icon name={step.icon} size={size} /> : null;

/** The ▾'s rows, the same in the box and on the thread card's row (Arun, 2026-12-05, item 2). */
function flowItems(f: Flow, h: { commit: (then?: "push" | "pr") => void; step: (k: keyof typeof STEP_CMD) => void; force: () => void; undo: () => void; canCommit: boolean }): MenuItem[] {
  const s = f.s;
  const off = !f.may || !!f.snap.busy;
  return [
    { label: "Commit", icon: "gitCommit", disabled: off || !h.canCommit || f.running, onSelect: () => h.commit() },
    { label: "Commit and push", icon: "arrowUp", disabled: off || !h.canCommit || f.running || !s?.origin, onSelect: () => h.commit("push") },
    { label: "Commit and create PR", icon: "gitPullRequest", disabled: off || !h.canCommit || f.running || !s?.github, onSelect: () => h.commit("pr") },
    { heading: "" },
    { label: "Push", icon: "arrowUp", disabled: off || !s?.origin || (!!s.upstream && !s.ahead), onSelect: () => h.step(s?.upstream ? "push" : "publish") },
    { label: "Pull", icon: "arrowDown", disabled: off || !s?.upstream || f.running, onSelect: () => h.step("pull") },
    { label: "Fetch", icon: "refresh", disabled: off || !s?.origin, onSelect: () => h.step("fetch") },
    { heading: "" },
    // "with lease" said in the row itself: the menu puts words that aren't a key on a second, grey line (Arun, 2026-11-28: "hardly any grey").
    { label: "Force push with lease", icon: "arrowUp", disabled: off || !s?.upstream || DEFAULT_BRANCH.test(s.branch), onSelect: h.force },
    { label: "Undo this turn's changes", icon: "rewind", disabled: !f.may || !f.undo || f.running, onSelect: h.undo },
  ];
}

/** What a commit takes when pressed: what is staged, else the agent's files, else everything changed here. */
const commitKind = (f: Flow): "staged" | "files" | "all" | null => (!f.s ? null : f.s.staged.length ? "staged" : f.agent.length && !f.s.conflicted.length ? "files" : f.changed && !f.s.conflicted.length ? "all" : null);

/** The moves the box and the row make, with the confirmations they need. */
function useMoves(f: Flow, p: FlowProps, o: { message: string; setMessage: (m: string) => void; focus: () => void; draft: () => void; /** Read what would go up first (spec 26, item 7): false holds it, `go` carries on when the person says so. */ guard?: (go: () => void) => Promise<boolean> }) {
  const [ask, confirmUI] = useConfirm();
  const kind = commitKind(f);
  const commit = async (then?: "push" | "pr", checked = false) => {
    if (!f.a || !kind) return;
    if (then && !checked && o.guard && !(await o.guard(() => void commit(then, true)))) return;
    // A second line straight under the first is the body, as the mock writes it: git wants a blank line between, or both are the subject.
    const message = o.message.trim().replace(/^([^\n]+)\n(?!\n)/, "$1\n\n");
    if (!message) {
      o.focus();
      o.draft();
      return;
    }
    // A pull request needs a branch of its own: from main, the commit goes on a new one named for it, as the commit dialog did.
    if (then === "pr" && f.s && DEFAULT_BRANCH.test(f.s.branch)) {
      const name = `friday/${message.split("\n")[0]!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "changes"}`;
      if (!(await act(f.a, "commit", { type: "folder.switch", branch: name, create: true }, { title: "Commit stopped", stage: "branch" }))) return;
    }
    const ok = await act(
      f.a,
      "commit",
      { type: "folder.commit", message, ...(kind === "staged" ? { staged: true } : kind === "files" ? { only: commitPaths(f.agent, p.state.diffs[f.laneId]?.more) } : {}) },
      { title: "Commit stopped", stage: "commit" },
    );
    if (!ok) return;
    o.setMessage("");
    if (then === "push") await act(f.a, "push", { type: "folder.git", action: "push" }, STEP_CMD.push);
    if (then === "pr") openFlow(p.sid, "pr");
  };
  const step = (k: keyof typeof STEP_CMD, checked = false) => {
    if (!f.a) return;
    if ((k === "push" || k === "publish") && !checked && o.guard) {
      void o.guard(() => step(k, true)).then((go) => go && step(k, true));
      return;
    }
    void act(f.a, k, { type: "folder.git", action: STEP_CMD[k].action }, STEP_CMD[k]);
  };
  const force = () =>
    ask({
      title: `Force push ${f.s?.branch ?? "this branch"}?`,
      body: "It replaces what the remote has with this folder's commits, only if nobody pushed since this folder last fetched.",
      action: "Force push",
      onConfirm: () => step("force"),
    });
  const undo = () =>
    ask({
      title: "Undo this turn's changes?",
      body: "The files it changed go back to how they were before it started. You can redo it from the activity feed.",
      action: "Undo",
      danger: false,
      onConfirm: () => {
        if (f.undo) void p.send({ type: "folder.restore", sha: f.undo, lane: f.laneId }).then(() => (f.where ? refreshRepo(f.where, true) : undefined));
      },
    });
  /** The main button: the next step. */
  const go = () => {
    const st = f.step;
    if (!st || !f.a) return;
    if (st.kind.startsWith("commit")) return void commit();
    if (st.kind === "pr") return openFlow(p.sid, "pr");
    if (st.kind === "publish" || st.kind === "push" || st.kind === "pull" || st.kind === "sync") step(st.kind);
  };
  return { commit, step, force, undo, go, confirmUI, kind };
}

/** The message box and the button under it, the note over it when something stopped, at the Changes tab's foot (mock git-c1). */
export function CommitBox(p: FlowProps) {
  const f = useFlow(p, { poll: true, full: true });
  const [message, setMessage] = useState("");
  const [drafting, setDrafting] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const focus = () => requestAnimationFrame(() => box.current?.focus());
  /** ✦: the message written from what goes in, by the commit-message route (a model where the plan has one). */
  const draft = async () => {
    if (!f.where || drafting) return;
    const kind = commitKind(f);
    setDrafting(true);
    const q = kind === "staged" ? "&staged=1" : kind === "all" ? "&work=1" : "";
    const d = (await fetch(`/api/sessions/${encodeURIComponent(p.sid)}/commit-message?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${q}`)
      .then((r) => r.json())
      .catch(() => null)) as { message?: string } | null;
    setDrafting(false);
    if (d?.message) setMessage(d.message);
  };
  // What would go up, read before it goes (spec 26, item 7): quiet hints over the button, a key or a conflict marker holds the push.
  const hints = usePushHints(f.dir || f.engine?.cwd, `${f.s?.branch}|${f.s?.ahead}|${f.changed}|${f.s?.upstream ?? ""}`, (p.state.diffs[f.laneId]?.files ?? []).map((x) => x.path));
  const [held, setHeld] = useState<{ stops: PushFinding[]; go: () => void } | null>(null);
  const guard = async (go: () => void) => {
    const stops = pushStops(await hints.read());
    if (!stops.length) return true;
    setHeld({ stops, go });
    return false;
  };
  const m = useMoves(f, p, { message, setMessage, focus, draft: () => void draft(), guard });
  // The thread card's row asked for the box (its next step is a commit): the box takes the keyboard.
  useEffect(() => {
    if (takeOpen(p.sid, "commit")) focus();
    const on = (e: Event) => (e as CustomEvent<FlowOpen>).detail.sid === p.sid && (e as CustomEvent<FlowOpen>).detail.what === "commit" && (takeOpen(p.sid, "commit"), focus());
    addEventListener(FLOW_OPEN, on);
    return () => removeEventListener(FLOW_OPEN, on);
  }, [p.sid]);
  if (!f.where || !f.s) return null;
  const st = f.step!;
  const busy = f.snap.busy;
  const committing = st.kind.startsWith("commit");
  const blocked = !f.may ? "Only the driver or an owner can commit or push." : committing && f.running ? "Wait for the run to finish." : "";
  const nothing = st.kind === "none";
  return (
    <footer className="gf-foot" aria-label="Commit">
      {m.confirmUI}
      {f.snap.failure && <FailNote f={f} />}
      {held && <PushStop stops={held.stops} onCancel={() => setHeld(null)} onPush={() => (setHeld(null), held.go())} />}
      {f.may && !held && <PushHints hints={hints.shown} onAway={hints.away} />}
      {f.may && (
        <div className="gf-box">
          <Textarea
            ref={box}
            className="gf-msg"
            rows={2}
            value={message}
            aria-label="Commit message"
            placeholder={drafting ? "Writing it…" : "Commit message"}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              // ⌘↵ commits, from the box (Arun, 2026-12-05, item 3).
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (m.kind && !busy && !f.running) void m.commit();
              }
            }}
          />
          <Button type="button" variant="ghost" size="icon-xs" className="gf-spark" aria-label="Write it" title="Write it" disabled={drafting || !m.kind} onClick={() => void draft()}>
            {drafting ? <span className="spinner tiny" /> : <Icon name="agent" size={14} />}
          </Button>
        </div>
      )}
      <div className="gf-actions">
        <ButtonGroup className="gf-split">
          <Button type="button" className="gf-go" disabled={!f.may || !!busy || nothing || (committing && f.running)} title={blocked || (committing && !message.trim() ? "Write a message first, or press ✦" : undefined)} onClick={m.go}>
            {busy ? <span className="spinner tiny" /> : stepIcon(st)}
            {busy === "commit" ? "Committing…" : busy === "push" || busy === "publish" ? "Pushing…" : busy === "pull" ? "Pulling…" : busy === "sync" ? "Syncing…" : busy === "fetch" ? "Fetching…" : st.label}
            {committing && !busy && <kbd className="gf-kbd">⌘↵</kbd>}
          </Button>
          <MenuButton label="More git actions" className={cn(buttonVariants({ size: "icon" }), "gf-caret")} end above items={() => flowItems(f, { ...m, canCommit: !!m.kind })}>
            <ChevronDownIcon size={14} />
          </MenuButton>
        </ButtonGroup>
      </div>
      <PrSheet {...p} />
    </footer>
  );
}

/** Why a commit or a push stopped, git's words under it, and Fix it, which hands them to the agent (mock git-c5). */
function FailNote({ f }: { f: Flow }) {
  const [all, setAll] = useState(false);
  const fail = f.snap.failure!;
  const gist = (fail.output || fail.error)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !/^(hint:|error: |fatal: )?(Aborting|Please|husky)/i.test(l.trim()))
    .slice(-3)
    .join("\n");
  const fix = () =>
    void f
      .tell(`${fail.title}${fail.stage ? ` at the ${fail.stage}` : ""}. Fix what it reports${/hook/.test(fail.stage) ? " and stage the fix" : ""}; don't commit or push, I'll do that.\n\nWhat git said:\n\`\`\`\n${(fail.output || fail.error).slice(-4000)}\n\`\`\``)
      .then((ok) => (ok && f.where ? refreshRepo(f.where) : undefined));
  return (
    <section className="gf-fail" role="alert" aria-label={fail.title}>
      <div className="gf-line">
        <b>{fail.title}</b>
        {fail.stage && <span>{fail.stage}</span>}
      </div>
      {fail.output ? <pre className={cn("gf-out", all && "all")}>{all ? fail.output : gist}</pre> : <p className="gf-why">{fail.error}</p>}
      {fail.output && (
        <div className="gf-line">
          {f.may && (
            <Button type="button" size="sm" onClick={fix}>
              <AgentMark f={f} />
              Fix it
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Hide output" : "Show output"}
          </Button>
        </div>
      )}
    </section>
  );
}

const AgentMark = ({ f }: { f: Flow }) => (f.engine?.tool ? <EngineMark tool={f.engine.tool} size={14} className="gf-mark" /> : <Icon name="agent" size={14} />);

/**
 * A merge, rebase or cherry-pick that stopped on clashing files (mock git-c5): what is under way, how many clash, and Resolve with
 * the agent, Abort, and Continue once nothing clashes. Over the Changes tab's views.
 */
export function ConflictBar(p: FlowProps) {
  const f = useFlow(p);
  const s = f.s;
  if (!f.a || !s || (!s.midway && !s.conflicted.length)) return null;
  const n = s.conflicted.length;
  const resolve = () =>
    void f.tell(
      `${s.midway ? midwayLabel(s.midway) : "A merge"} left ${n === 1 ? "a file" : `${n} files`} clashing: ${s.conflicted.join(", ")}. Settle each clash keeping what both sides meant, take the markers out, and stage each file (git add). Don't commit or continue the merge; I'll do that.`,
    );
  return (
    <section className="gf-clash" aria-label={s.midway ? midwayLabel(s.midway) : "Clashing files"}>
      <div className="gf-line">
        {s.midway && <Badge className="gf-amber">{midwayLabel(s.midway)}</Badge>}
        <b>{n ? `${n} ${n === 1 ? "file clashes" : "files clash"}` : "Nothing clashes now"}</b>
      </div>
      {f.may && (
        <div className="gf-line">
          {n > 0 && (
            <Button type="button" size="sm" onClick={resolve}>
              <AgentMark f={f} />
              Resolve with {f.agentName}
            </Button>
          )}
          {s.midway && (
            <Button type="button" size="sm" variant="outline" disabled={!!f.snap.busy || f.running} onClick={() => void act(f.a!, "abort", { type: "folder.git", action: "abort" }, { title: "Abort stopped", stage: s.midway!.kind })}>
              Abort
            </Button>
          )}
          {s.midway && (
            <Button type="button" size="sm" variant="outline" disabled={n > 0 || !!f.snap.busy || f.running} title={n ? "Mark each file resolved first" : undefined} onClick={() => void act(f.a!, "continue", { type: "folder.git", action: "continue" }, { title: "Continue stopped", stage: s.midway!.kind })}>
              Continue
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** The PR form over the Changes tab, open while asked for (the button's "Create pull request", the ▾, the thread card's row). */
function PrSheet(p: FlowProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (takeOpen(p.sid, "pr")) setOpen(true);
    const on = (e: Event) => (e as CustomEvent<FlowOpen>).detail.sid === p.sid && (e as CustomEvent<FlowOpen>).detail.what === "pr" && (takeOpen(p.sid, "pr"), setOpen(true));
    addEventListener(FLOW_OPEN, on);
    return () => removeEventListener(FLOW_OPEN, on);
  }, [p.sid]);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <PrForm {...p} onClose={() => setOpen(false)} />
    </Suspense>
  );
}

/**
 * The thread card's "Commit, push & PR" row, saying the same next step as the Changes tab's button (mock git-c2): pressed, it does
 * it (a commit opens the Changes tab's box, a pull request its form); its ▾ holds the rest. A right-click keeps the git menu.
 */
export function FlowRow(p: FlowProps & { onOpen: () => void; menu: (row: ReactNode) => ReactNode }) {
  const f = useFlow(p);
  const m = useMoves(f, p, { message: "", setMessage: () => {}, focus: () => {}, draft: () => {} });
  const st = f.step;
  const busy = f.snap.busy;
  const press = () => {
    if (!st) return p.onOpen();
    if (st.kind.startsWith("commit") || st.kind === "pr") {
      p.onOpen();
      openFlow(p.sid, st.kind === "pr" ? "pr" : "commit");
      return;
    }
    m.go();
  };
  const row = (
    <button type="button" className="tc-row gf-row" onClick={press} disabled={!!st && st.kind === "none" ? false : !!busy} title={st && st.kind !== "none" ? st.label : "Open the changes"}>
      <span className="tc-ic">{busy ? <span className="spinner tiny" /> : st && st.kind !== "none" ? (stepIcon(st, 14) ?? <Icon name="gitCommit" size={14} />) : <Icon name="gitPullRequest" size={14} />}</span>
      <span className="tc-text">{st && st.kind !== "none" ? st.label : "Commit, push & PR"}</span>
    </button>
  );
  return (
    <div className="tc-row-wrap gf-row-wrap">
      {m.confirmUI}
      {p.menu(row)}
      {f.may && f.s && (
        <MenuButton label="More git actions" className="tc-end-btn" end items={() => flowItems(f, { commit: () => (p.onOpen(), openFlow(p.sid, "commit")), step: m.step, force: m.force, undo: m.undo, canCommit: !!m.kind })}>
          <Icon name="chevronDown" size={14} />
        </MenuButton>
      )}
    </div>
  );
}

export type { Snap };

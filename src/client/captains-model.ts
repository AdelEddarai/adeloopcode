/**
 * The Captains page's numbers, read from what Friday already keeps (Arun, 2026-12-04: "I think goal and captains should moved into
 * one page... and someway integrate agent board as well", "maximum visibility"): each Captain's row on All (its goal, what is
 * happening now, proof, what waits on you, about how long is left), a goal's agents as lanes on one time axis, one task's steps
 * as a trail, the asks for the Review sheet, the activity stream, and the insights. Pure: no React, no requests, so the tests
 * read it as the page does (test/captains-model.test.ts). Design: Friday Work HQ/product/designs/captains-goals (v5).
 *
 * What the backend doesn't keep is either worked out here from what it does (estimates: the median time this Captain's finished
 * tasks took, per coding tool) or left out (a task's owned files, agent-to-agent hand-offs at a usage limit, Undo).
 */
import type { CaptainAgent, Goal, ManagerAct, ManagerThread, Plan, PlanTask } from "../managers.js";
import type { Need } from "../needs-rank.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";

/** A Captain as GET /api/managers sends it, the fields this page reads (Managers.tsx LiveView). */
export type CapAgent = CaptainAgent & { state?: string; since?: number; activity?: string; goAhead?: string };
export type CapPlan = Plan & { progress?: { total: number; done: number; checking: number } };
export interface Cap {
  id: string;
  project: { key: string; name: string; folder: string; projectId?: string };
  look: string;
  on: boolean;
  tool: EngineTool;
  model: string;
  autonomy?: "ask" | "merge" | "run";
  level?: string;
  sid?: string;
  lane?: string;
  log: ManagerAct[];
  goals?: Goal[];
  plans?: CapPlan[];
  agents?: CapAgent[];
  threads?: ManagerThread[];
  queue?: { id: string; text: string; at: number; goal?: string }[];
  ready?: { sid: string; lane: string; title: string; facts: string; at: number }[];
  away?: { since: number; until: number; back?: number; seen?: true };
  chat?: { at: number; who: "you" | "captain"; text: string }[];
  stall?: { at: number; why: string };
  captain?: { state: string; since?: number; activity?: string; reason?: string; steps?: { at: number; kind: string; text: string; done: boolean }[]; tokens?: number };
  now?: { text: string; label?: string; model?: string };
  ship?: string;
  spend?: { model?: string };
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** The state dot, one meaning each: working (grey, a soft pulse), needs you (amber), failed (red), idle (hollow), done (a check). */
export type Dot = "live" | "need" | "bad" | "idle" | "done";
/** Proof marks: proven (filled), checking (ring), failed (red), not run (dashed). */
export type ProofKind = "ok" | "ck" | "bad" | "nr";
export type ProofCounts = Record<ProofKind, number>;

export const toolName = (t?: string) => (t ? (ENGINE_NAMES as Record<string, string>)[t] ?? t : "");
/** A model id in words: "claude-sonnet-5-5" → "Sonnet 5.5", "opus" → "Opus". */
export function modelWord(model?: string): string {
  if (!model) return "";
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d))?/.exec(model);
  if (c) return `${c[1]![0]!.toUpperCase()}${c[1]!.slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ""}`;
  if (/^gpt/i.test(model)) return model.replace(/^gpt/i, "GPT");
  return model[0]!.toUpperCase() + model.slice(1);
}
export const AUTONOMY_WORD: Record<string, string> = { ask: "Ask first", merge: "Ask before bringing in", run: "Run to ready" };

/** Plain words: markdown out, one line. */
export const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*_#>]+/g, "").replace(/\s+/g, " ").trim();
export const clipText = (s: string, n: number) => ((t) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t))(plain(s));
/** A task's short name: its title, else the words before its colon, else its first words. */
export const taskTitle = (t: Pick<PlanTask, "title" | "text">) => clipText(t.title || t.text.split(":")[0] || t.text, 60);

/** "14:06" in this computer's clock. */
export const hhmm = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
/** "18 min", "1 h 05", "40 s". */
export function mins(ms: number): string {
  if (ms < MIN) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const m = Math.round(ms / MIN);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}
/** "now", "4m ago", "idle 19h" as the ETA column's second line says when something last happened. */
export function lastWords(at: number | null, now: number): string {
  if (!at) return "";
  const s = Math.max(0, now - at);
  if (s < MIN) return "now";
  if (s < 60 * MIN) return `${Math.floor(s / MIN)}m ago`;
  if (s < DAY) return `idle ${Math.floor(s / (60 * MIN))}h`;
  return `idle ${Math.floor(s / DAY)}d`;
}
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/* ── Agents and tasks ───────────────────────────────────────────────────────────────────────────────────────────────── */

/** Its state from its lane's real run over its stored status, as the Captain's chat reads it. */
export function agentStatus(a: Pick<CapAgent, "status" | "state">): CaptainAgent["status"] {
  if (a.state === "running") return "working";
  if (a.state === "waiting") return "needs";
  if (a.state === "errored") return "failed";
  return a.status;
}
export const agentOf = (m: Cap, id?: string) => (id ? m.agents?.find((a) => a.id === id) : undefined);
/** A task's tool: its agent's, else the one the Captain chose for it. */
export const taskTool = (m: Cap, t: PlanTask) => agentOf(m, t.agent)?.tool ?? t.tool;

/** The open questions the person hasn't answered (Managers.tsx forYouOf). */
export const asksOfCap = (m: Pick<Cap, "log">, now: number) => m.log.filter((a) => a.kind === "for-you" && !a.answered && !a.dismissed && (a.keep || now - a.at < DAY));

const FAIL = /\b(fail(ed|s|ing)?|error|broke|red)\b/i;
const NOFAIL = /\b0 fail/i;
/** What proves a task: proven (its agent's Checked: line, passing), checking, failed, or not run. */
export function proofOfTask(t: Pick<PlanTask, "status" | "checked" | "skipped" | "lost">): ProofKind {
  if (t.status === "failed") return "bad";
  if (t.status === "checking") return "ck";
  if (t.status === "done" && t.checked && !t.skipped) return FAIL.test(t.checked) && !NOFAIL.test(t.checked) ? "bad" : "ok";
  return "nr";
}
export function proofCounts(tasks: readonly PlanTask[]): ProofCounts {
  const c: ProofCounts = { ok: 0, ck: 0, bad: 0, nr: 0 };
  for (const t of tasks) if (!t.lost && !t.judge) c[proofOfTask(t)]++;
  return c;
}
/** The tasks a plan really has: no judges, no losing twin. */
export const realTasks = (p: Pick<Plan, "tasks">) => p.tasks.filter((t) => !t.judge && !t.lost);

/* ── Estimates ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : 0;
};
/**
 * About how long a task takes, from how long this person's finished tasks took: the median for its coding tool when there are two
 * or more, else the median of all when there are three or more, else nothing (no guess). Skipped and failed tasks don't count.
 */
export function estimator(caps: readonly Cap[]): (tool: string | undefined, skip?: string) => number | null {
  const runs: { tool: string; ms: number; id: string }[] = [];
  for (const m of caps)
    for (const p of m.plans ?? [])
      for (const t of p.tasks)
        if (t.status === "done" && !t.skipped && t.started && t.ended && t.ended > t.started) runs.push({ tool: taskTool(m, t) ?? "", ms: t.ended - t.started, id: `${m.id}:${p.id}:${t.id}` });
  return (tool, skip) => {
    const all = runs.filter((r) => r.id !== skip);
    const own = all.filter((r) => r.tool && r.tool === tool);
    if (own.length >= 2) return median(own.map((r) => r.ms));
    if (all.length >= 3) return median(all.map((r) => r.ms));
    return null;
  };
}
export type Est = ReturnType<typeof estimator>;
/** Wall clock left on a plan: what its unfinished tasks have left, shared among those running at once. Null with no estimate. */
export function planLeft(m: Cap, p: Plan, est: Est, now: number): number | null {
  const left = realTasks(p).filter((t) => t.status !== "done" && t.status !== "failed" && t.status !== "blocked");
  if (!left.length) return p.final?.status === "checking" ? null : 0;
  let total = 0;
  for (const t of left) {
    const e = est(taskTool(m, t));
    if (e === null) return null;
    total += t.status === "running" || t.status === "checking" ? Math.max(MIN, e - (now - (t.started ?? now))) : e;
  }
  const at = Math.max(1, Math.min(left.length, left.filter((t) => t.status === "running" || t.status === "checking").length || 1));
  return total / at;
}

/* ── Goals ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type GoalState = "plan" | "running" | "done" | "stopped" | "working";
/** One goal of a Captain: its record, its plans (newest first), and where it stands. Goals with no record are their plan. */
export interface GoalRef {
  /** For the address: the goal's id, or `p:<plan id>` for a plan with no goal record. */
  key: string;
  title: string;
  goal?: Goal;
  plan?: CapPlan;
  plans: CapPlan[];
  state: GoalState;
  done: number;
  total: number;
  at: number;
}
const planState = (p: Plan): GoalState => (p.status === "draft" ? "plan" : p.status === "running" ? "running" : p.status === "done" ? "done" : "stopped");
/** Every goal of a Captain, live ones first, then newest. */
export function goalsOf(m: Cap): GoalRef[] {
  const plans = [...(m.plans ?? [])].sort((a, b) => b.at - a.at);
  const out: GoalRef[] = [];
  const seen = new Set<string>();
  for (const g of m.goals ?? []) {
    const ps = plans.filter((p) => p.goal === g.id);
    const p = ps.find((x) => x.status === "running") ?? ps.find((x) => x.status === "draft") ?? ps[0];
    seen.add(g.id);
    if (p) {
      const ts = realTasks(p);
      out.push({ key: g.id, title: g.title, goal: g, plan: p, plans: ps, state: planState(p), done: ts.filter((t) => t.status === "done").length, total: ts.length, at: Math.max(g.at, p.at) });
    } else {
      // An older Captain's goal: its threads, tracked to ready and shipped.
      const live = g.status === "working" || g.status === "checking" || g.status === "ready";
      const of = g.threads.length + (m.queue ?? []).filter((q) => q.goal === g.id).length;
      out.push({ key: g.id, title: g.title, goal: g, plans: [], state: g.status === "done" ? "done" : g.status === "cancelled" || g.status === "stuck" ? "stopped" : live ? "working" : "done", done: g.threads.filter((t) => t.state === "ready" || t.state === "shipped").length, total: of, at: g.at });
    }
  }
  for (const p of plans) {
    if (seen.has(p.goal)) continue;
    seen.add(p.goal);
    const ts = realTasks(p);
    out.push({ key: `p:${p.id}`, title: clipText(p.goal && !/^g[_\w]{0,12}$/.test(p.goal) ? p.goal : ts[0] ? taskTitle(ts[0]) : "A plan", 80), plan: p, plans: [p], state: planState(p), done: ts.filter((t) => t.status === "done").length, total: ts.length, at: p.at });
  }
  const rank: Record<GoalState, number> = { running: 0, working: 0, plan: 1, done: 2, stopped: 3 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || b.at - a.at);
}
/**
 * A task's state, in the five words every screen uses (Arun, 2026-12-07, the simpler Captain): Working, Needs you, Ready, Done,
 * Didn't finish. Needs you: a plan waiting for Start, or a question of its open. Ready: finished work waiting for the person, held
 * to be put in the folder or not looked at yet. A task stopped, or finished with its end check failed, didn't finish.
 */
export type TaskState = "working" | "needs" | "ready" | "done" | "failed";
export const TASK_WORD: Record<TaskState, string> = { working: "Working", needs: "Needs you", ready: "Ready", done: "Done", failed: "Didn't finish" };
export const TASK_TONE: Record<TaskState, "info" | "warning" | "success" | "danger" | "neutral"> = { working: "neutral", needs: "warning", ready: "info", done: "success", failed: "danger" };
export function taskStateOf(g: Pick<GoalRef, "state" | "plan">, asks = 0): TaskState {
  if (g.state === "plan" || (asks > 0 && g.state !== "done" && g.state !== "stopped")) return "needs";
  if (g.plan?.hold) return "ready";
  if (g.state === "stopped") return "failed";
  if (g.state === "done") {
    if (g.plan?.final?.status === "failed") return "failed";
    return g.plan && !g.plan.seen && !g.plan.shipped?.prUrl ? "ready" : "done";
  }
  return "working";
}
/** Open tasks first by what they ask of the person (Needs you, Ready, Working), then finished ones newest first. */
export const TASK_RANK: Record<TaskState, number> = { needs: 0, ready: 1, working: 2, failed: 3, done: 4 };

/** The goal a Captain's row shows: one at work, else a plan waiting for Start, else the newest. */
export const mainGoal = (m: Cap) => goalsOf(m)[0];

/* ── What waits on you ──────────────────────────────────────────────────────────────────────────────────────────────── */

export type AskKind = "question" | "approval" | "plan" | "hold" | "goahead";
/** One thing waiting on the person, as the Review sheet shows it: from a Captain, its agents, or any session's ask. */
export interface Ask {
  id: string;
  kind: AskKind;
  /** The Captain it belongs to, when one minds that work. */
  cap?: string;
  project: string;
  who: string;
  question: string;
  /** Who asked, from what, when: "Cursor · shop-app · Docs page · asked 13:55". */
  meta: string;
  since: number;
  options?: { id: string; title: string; summary?: string; recommended?: boolean }[];
  facts?: { label: string; value: string }[];
  /** What waiting means for the work. */
  effect?: string;
  need?: Need;
  /** The Captain ask's time (answered by POST /api/managers/:id/answer). */
  at?: number;
  plan?: string;
  agent?: string;
  /** A goal it belongs to (its key), to open. */
  goal?: string;
  /** The commands a go-ahead runs, each whole. */
  command?: string[];
  /** What a yes with "Always allow" ticked adds to the session's allow list. */
  always?: string[];
  /** A plan's steps for Start, each with the tool doing it. */
  steps?: { title: string; tool?: string }[];
}

/** Every session id a Captain minds: its own, its threads', its goals', its agents' and its plans'. */
export function sidsOf(m: Cap): Set<string> {
  const s = new Set<string>();
  if (m.sid) s.add(m.sid);
  for (const t of m.threads ?? []) s.add(t.sid);
  for (const g of m.goals ?? []) for (const t of g.threads) s.add(t.sid);
  for (const a of m.agents ?? []) if (a.sid) s.add(a.sid);
  for (const p of m.plans ?? []) for (const t of p.tasks) if (t.sid) s.add(t.sid);
  return s;
}
/** Which Captain a session ask belongs to: a Captain's own question by its id, else the Captain minding its session. */
export function capOfNeed(n: Pick<Need, "id" | "where">, caps: readonly Cap[]): Cap | undefined {
  const own = /^cap~([\w-]+)~/.exec(n.id)?.[1];
  if (own) return caps.find((m) => m.id === own);
  const sid = n.where.sid;
  return sid ? caps.find((m) => sidsOf(m).has(sid)) : undefined;
}

/** A question's options from its words: a Captain's ask can carry them (`options`); "A or B?" splits into two. */
function optionsOf(a: ManagerAct & { options?: string[] }): Ask["options"] {
  if (a.options?.length) return a.options.slice(0, 4).map((o, i) => ({ id: `o${i}`, title: clipText(o, 80), ...(i === 0 ? { recommended: true } : {}) }));
  return [];
}

/** Everything waiting on the person: each Captain's questions, holds, plans for Start and agents' go-aheads, then sessions' asks. */
export function asksOf(caps: readonly Cap[], needs: readonly Need[], now: number): Ask[] {
  const out: Ask[] = [];
  for (const m of caps) {
    const goals = goalsOf(m);
    const goalOfPlan = (pid?: string) => goals.find((g) => g.plans.some((p) => p.id === pid))?.key;
    for (const a of asksOfCap(m, now) as (ManagerAct & { options?: string[] })[]) {
      const ag = a.lane ? m.agents?.find((x) => x.lane === a.lane) : undefined;
      const task = ag?.task ? m.plans?.flatMap((p) => p.tasks).find((t) => t.id === ag.task) : undefined;
      const who = ag ? toolName(ag.tool) : "Captain";
      if (a.hold) {
        out.push({ id: `hold:${m.id}:${a.at}`, kind: "hold", cap: m.id, project: m.project.name, who, question: `Bring ${a.hold.lanes.length || "the"} finished ${a.hold.lanes.length === 1 ? "task" : "tasks"} into ${m.project.name}?`, meta: `Captain · ${m.project.name} · asked ${hhmm(a.at)}`, since: a.at, at: a.at, plan: a.hold.pid, facts: [{ label: "What", value: a.text }, { label: "Lands", value: "in the project folder, never on main" }], ...(goalOfPlan(a.hold.pid) ? { goal: goalOfPlan(a.hold.pid)! } : {}) });
        continue;
      }
      out.push({
        id: `ask:${m.id}:${a.at}`,
        kind: "question",
        cap: m.id,
        project: m.project.name,
        who,
        question: a.text,
        meta: [who, m.project.name, task ? taskTitle(task) : "", `asked ${hhmm(a.at)}`].filter(Boolean).join(" · "),
        since: a.at,
        at: a.at,
        options: optionsOf(a),
        effect: ag ? `${who} keeps going on what it has until you answer.` : "The Captain waits for your answer on this one.",
        ...(a.plan && goalOfPlan(a.plan) ? { goal: goalOfPlan(a.plan)! } : {}),
      });
    }
    for (const p of m.plans ?? [])
      if (p.status === "draft") {
        const g = goals.find((x) => x.plans.includes(p));
        const ts = realTasks(p);
        out.push({ id: `plan:${m.id}:${p.id}`, kind: "plan", cap: m.id, project: m.project.name, who: "Captain", question: `Start the ${g?.title ?? "new"} plan?`, meta: `Captain · ${m.project.name} · plan made ${hhmm(p.at)}`, since: p.at, plan: p.id, steps: ts.map((t) => ({ title: t.title || t.text.split("\n")[0]!, ...(taskTool(m, t) ? { tool: taskTool(m, t)! } : {}) })), facts: [{ label: "Lands", value: "in the project folder, never on main" }], ...(g ? { goal: g.key } : {}) });
      }
    for (const a of m.agents ?? [])
      if (a.goAhead && agentStatus(a) === "needs")
        out.push({ id: `go:${m.id}:${a.id}`, kind: "goahead", cap: m.id, project: m.project.name, who: toolName(a.tool), question: `Let ${toolName(a.tool)} run this?`, meta: `${toolName(a.tool)} · ${m.project.name} · waiting since ${hhmm(a.since ?? now)}`, since: a.since ?? now, agent: a.id, command: [a.goAhead] });
  }
  for (const n of needs) {
    // A Captain's own question is above, from its record (answered there, and it updates at once).
    if (n.id.startsWith("cap~") || n.putOff) continue;
    const m = capOfNeed(n, caps);
    const approval = n.kind === "approval" || n.kind === "plan";
    const pick = n.suggestion && n.choices.some((c) => c.value === n.suggestion!.answer) ? n.suggestion.answer : approval ? "yes" : null;
    out.push({
      id: `need:${n.id}`,
      kind: approval ? "approval" : "question",
      ...(m ? { cap: m.id } : {}),
      project: m?.project.name ?? n.where.title,
      who: n.who,
      // A command shown whole below needn't sit in the question too, in backticks.
      question: approval && n.command ? n.text.replace(/`([^`]+)`/g, "$1") : n.text,
      meta: [n.who, m?.project.name ?? n.where.title, `asked ${hhmm(n.since)}`].filter(Boolean).join(" · "),
      since: n.since,
      need: n,
      ...(approval
        ? n.command
          ? { command: n.detail ? n.detail.split("\n").filter(Boolean) : [...n.text.matchAll(/`([^`]+)`/g)].map((x) => x[1]!).slice(0, 1), ...(n.always?.length ? { always: n.always } : {}), ...(n.why ? { facts: [{ label: "Waiting", value: n.why }] } : {}) }
          : { facts: [...(n.detail ? [{ label: "Details", value: n.detail }] : []), ...(n.why ? [{ label: "Waiting", value: n.why }] : [])] }
        : { options: n.choices.map((c) => ({ id: c.value, title: c.label, ...(c.value === pick ? { recommended: true, ...(n.suggestion?.reason ? { summary: clipText(n.suggestion.reason, 120) } : {}) } : {}) })) }),
      // "Waiting" already says what it stops.
      ...(approval && n.why ? {} : { effect: n.blocks.agents ? `${n.blocks.agents === 1 ? "One agent waits" : `${n.blocks.agents} agents wait`} on this.` : "Nothing else waits on it." }),
    });
  }
  return out.sort((a, b) => a.since - b.since);
}
/** "Nobody is blocked": no agent stands still on an ask (a session's ask with agents stopped on it is the only thing that blocks). */
export const nobodyBlocked = (asks: readonly Ask[]) => !asks.some((a) => (a.need?.blocks.agents ?? 0) > 0 && a.need?.kind !== "mention");

/* ── A Captain's row on All ─────────────────────────────────────────────────────────────────────────────────────────── */

export interface NowLine {
  dot: Dot;
  text: string;
  sub: string;
  /** The working agents' faces (looks). */
  faces: string[];
}
/** Its single most important thing now: can't start, a failed task, a question, a plan for Start, the longest-running live step. */
/** "1 task", "3 tasks". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function nowOf(m: Cap, now: number): NowLine {
  const g = mainGoal(m);
  const p = g?.plan;
  const tasks = p ? realTasks(p) : [];
  const busy = (m.agents ?? []).filter((a) => agentStatus(a) === "working");
  const faces = busy.map((a) => a.look);
  // The Goal column already says how far along it is ("4 of 6"): the Now line never says it again (the audit, 2026-12-04).
  const count = busy.length ? plural(busy.length, "agent") : "";
  if (!m.on) return { dot: "idle", text: "Off", sub: "Turn it on in its settings", faces: [] };
  if (m.stall || m.captain?.state === "errored") return { dot: "bad", text: m.captain?.reason || m.stall?.why || "Its last turn ended on an error", sub: `${toolName(m.tool)} couldn't start`, faces: [] };
  const failed = p?.status === "running" ? tasks.find((t) => t.status === "failed") : undefined;
  if (failed) return { dot: "bad", text: `${taskTitle(failed)} failed${failed.tries > 1 ? ` on try ${failed.tries}` : ""}`, sub: [count, clipText(failed.result ?? "", 80)].filter(Boolean).join(" · "), faces };
  // Paused: its agents finish the step they're on and nothing new starts.
  if (p?.status === "running" && p.paused) return { dot: "idle", text: busy.length ? "Paused, finishing the step it's on" : "Paused", sub: count, faces };
  const asks = asksOfCap(m, now);
  const ask = asks.find((a) => !a.hold);
  const waiting = (m.agents ?? []).find((a) => agentStatus(a) === "needs");
  if (ask || waiting) {
    const who = waiting ? toolName(waiting.tool) : "Captain";
    return { dot: "need", text: ask ? `${who} asks: ${clipText(ask.text, 90)}` : waiting?.goAhead ? `${who} waits on your go-ahead` : `${who} waits on you`, sub: count, faces };
  }
  if (asks.some((a) => a.hold)) return { dot: "need", text: "Waits for your go to bring work in", sub: count, faces };
  if (busy.length) {
    const lead = [...busy].sort((a, b) => (a.since ?? now) - (b.since ?? now))[0]!;
    const t = tasks.find((x) => x.id === lead.task);
    const step = lead.activity ? clipText(lead.activity, 90) : t ? `on ${taskTitle(t)}` : "working";
    return { dot: "live", text: `${toolName(lead.tool)} ${step.replace(/^./, (c) => c.toLowerCase())}`, sub: [count, t && t.tries > 1 ? `try ${t.tries}` : ""].filter(Boolean).join(" · "), faces };
  }
  if (m.captain?.state === "running") return { dot: "live", text: m.captain.activity ? clipText(m.captain.activity, 90) : "Planning", sub: "the Captain", faces: [m.look] };
  if (p?.final?.status === "checking") return { dot: "live", text: "Checking the whole task", sub: "the Captain's end check", faces: [m.look] };
  if (p?.status === "draft") return { dot: "need", text: "Waits for your Start", sub: plural(tasks.length, "task"), faces: [] };
  const working = (m.threads ?? []).filter((t) => t.state === "working");
  if (working.length) return { dot: "live", text: clipText(working[0]!.title || "A thread", 90), sub: `${plural(working.length, "thread")} running`, faces: [] };
  const last = lastEvent(m);
  // The last thing that happened, said whole: its lead and its words ("edai300 CVE is ready", never 'last: : "…"').
  return { dot: "idle", text: "Nothing running", sub: last ? clipText(`${last.lead}${last.text}`.replace(/^:\s*/, ""), 70) : "", faces: [] };
}

/** When anything last happened under a Captain. */
export function lastAt(m: Cap, now = Date.now()): number | null {
  let at = 0;
  for (const a of m.log) at = Math.max(at, a.at);
  for (const c of m.chat ?? []) at = Math.max(at, c.at);
  for (const p of m.plans ?? []) for (const t of p.tasks) at = Math.max(at, t.ended ?? 0, t.started ?? 0);
  for (const a of m.agents ?? []) if (agentStatus(a) === "working") at = Math.max(at, now);
  return at || null;
}
function lastEvent(m: Cap): { at: number; lead: string; text: string } | undefined {
  const evs = eventsOf(m, Date.now());
  return evs[0];
}

export interface CapRow {
  id: string;
  name: string;
  look: string;
  away: boolean;
  /** "Opus · Run to ready", "Away until 18:00", "No goal · 3 sessions". */
  sub: string;
  goal?: GoalRef;
  /** "3 of 5", "done yesterday", "covers 3 threads". */
  goalSub: string;
  /** 0–100, for the thin bar; null with none. */
  prog: number | null;
  goalDone: boolean;
  now: NowLine;
  proof: ProofCounts;
  proofSub: string;
  you: number;
  eta: string;
  last: string;
}
export function rowOf(m: Cap, asks: readonly Ask[], est: Est, now: number): CapRow {
  const g = mainGoal(m);
  const away = !!m.away && !m.away.back && m.away.until > now;
  const threads = m.threads ?? [];
  const tasks = g?.plan ? realTasks(g.plan) : [];
  const proof = g?.plan ? proofCounts(tasks) : threadProof(m);
  // No ETA while nothing moves: paused, a step failed, or someone waits on you (the audit, 2026-12-04).
  const stuck = !!g?.plan && (!!g.plan.paused || tasks.some((t) => t.status === "failed") || (m.agents ?? []).some((a) => agentStatus(a) === "needs" && tasks.some((t) => t.agent === a.id && (t.status === "running" || t.status === "checking"))));
  const left = g?.plan && g.state === "running" && !stuck ? planLeft(m, g.plan, est, now) : null;
  const gDone = !!g && (g.state === "done" || g.state === "stopped");
  const n = proof.ok + proof.ck + proof.bad + proof.nr;
  return {
    id: m.id,
    name: m.project.name,
    look: m.look,
    away,
    sub: away ? `Away until ${hhmm(m.away!.until)}` : !m.on ? "Off" : modelWord(m.spend?.model ?? m.model),
    ...(g ? { goal: g } : {}),
    goalSub: !g ? (threads.length ? `covers ${plural(threads.length, "thread")}` : "nothing asked yet") : g.state === "plan" ? `plan ready · ${plural(g.total, "task")}` : g.plan?.paused ? `paused · ${g.done} of ${g.total}` : gDone ? `${g.state === "stopped" ? "stopped" : "done"} ${dayWord(g.plan?.final?.at ?? g.plan?.tasks.reduce((x, t) => Math.max(x, t.ended ?? 0), 0) ?? g.at, now)}` : `${g.done} of ${g.total}`,
    prog: g && !gDone && g.state !== "plan" && g.total ? Math.round((g.done / g.total) * 100) : null,
    goalDone: gDone,
    now: nowOf(m, now),
    proof,
    proofSub: !n ? "no check set" : proof.ok === n ? "all proven" : g?.plan ? `of ${n} task${n === 1 ? "" : "s"}` : `of ${n} thread${n === 1 ? "" : "s"}`,
    you: asks.filter((a) => a.cap === m.id).length,
    eta: left === null ? "" : left === 0 ? "" : `~${mins(left)}`,
    last: lastWords(lastAt(m, now), now),
  };
}
const dayWord = (at: number, now: number) => (!at ? "" : sameDay(at, now) ? `at ${hhmm(at)}` : sameDay(at, now - DAY) ? "yesterday" : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" }));
function threadProof(m: Cap): ProofCounts {
  const c: ProofCounts = { ok: 0, ck: 0, bad: 0, nr: 0 };
  const ready = new Set((m.ready ?? []).map((r) => r.sid));
  for (const t of m.threads ?? []) c[ready.has(t.sid) ? "ok" : "nr"]++;
  return c;
}

/* ── Numbers lines ──────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Numbers {
  running: number;
  proven: number;
  failed: number;
  waiting: number;
  /** Minutes of agent time on tasks that ran today. */
  worked: number;
}
export function numbersOf(caps: readonly Cap[], asks: readonly Ask[], now: number): Numbers {
  let running = 0;
  let proven = 0;
  let failed = 0;
  let worked = 0;
  for (const m of caps) {
    running += (m.agents ?? []).filter((a) => agentStatus(a) === "working").length;
    if (m.stall || m.captain?.state === "errored") failed++;
    for (const p of m.plans ?? [])
      for (const t of realTasks(p)) {
        if (t.ended && sameDay(t.ended, now) && proofOfTask(t) === "ok") proven++;
        if (t.status === "failed" && p.status === "running") failed++;
        if (t.started && sameDay(t.ended ?? now, now)) worked += ((t.ended ?? (t.status === "running" || t.status === "checking" ? now : t.started)) - Math.max(t.started, new Date(new Date(now).toDateString()).getTime())) / MIN;
      }
  }
  return { running, proven, failed, waiting: asks.filter((a) => !a.cap || caps.some((m) => m.id === a.cap)).length, worked: Math.max(0, Math.round(worked)) };
}

/* ── Activity ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The stream's marks: proven, failed, needs you, working, handed on or sent back, landed, you, a plan. */
export type EvKind = "ok" | "bad" | "need" | "live" | "hand" | "land" | "you" | "plan";
export interface Ev {
  at: number;
  kind: EvKind;
  /** The lead words, drawn heavier ("Codex", "Walk failed on Upgrade"). */
  lead: string;
  text: string;
  sub?: string;
  cap: string;
  project: string;
  /** Its goal's key, when it belongs to one. */
  goal?: string;
  task?: string;
}
/** A Captain's events, newest first: its plans, their tasks, its questions and answers, what it sent back, landed and said. */
export function eventsOf(m: Cap, now: number): Ev[] {
  const out: Ev[] = [];
  const base = { cap: m.id, project: m.project.name };
  const goals = goalsOf(m);
  const keyOf = (p: Plan) => goals.find((g) => g.plans.includes(p as CapPlan))?.key;
  const titleOf = (p: Plan) => goals.find((g) => g.plans.includes(p as CapPlan))?.title ?? "the plan";
  for (const p of m.plans ?? []) {
    const goal = keyOf(p);
    const g = goal ? { goal } : {};
    const ts = realTasks(p);
    out.push(p.status === "draft" ? { ...base, ...g, at: p.at, kind: "plan", lead: "Plan ready", text: ` for ${titleOf(p)} · ${plural(ts.length, "task")}`, sub: "waits for your Start" } : { ...base, ...g, at: p.at, kind: "plan", lead: "Planned", text: ` ${titleOf(p)} · ${plural(ts.length, "task")}` });
    for (const t of ts) {
      const who = toolName(taskTool(m, t)) || t.role;
      const name = taskTitle(t);
      if (t.started) out.push({ ...base, ...g, task: t.id, at: t.started, kind: "live", lead: who, text: ` started ${name}${t.tries > 1 ? `, try ${t.tries}` : ""}` });
      if (t.ended && t.status === "done")
        out.push(t.skipped ? { ...base, ...g, task: t.id, at: t.ended, kind: "hand", lead: name, text: " skipped by you" } : proofOfTask(t) === "ok" ? { ...base, ...g, task: t.id, at: t.ended, kind: "ok", lead: who, text: ` proved ${name}`, sub: clipText(t.checked ?? "", 90) } : { ...base, ...g, task: t.id, at: t.ended, kind: "ok", lead: who, text: ` finished ${name}`, ...(t.result ? { sub: clipText(t.result, 90) } : {}) });
      if (t.ended && t.status === "failed") out.push({ ...base, ...g, task: t.id, at: t.ended, kind: "bad", lead: `${name} failed`, text: t.tries > 1 ? ` on try ${t.tries}` : "", ...(t.result ? { sub: clipText(t.result, 90) } : {}) });
    }
    for (const h of p.history ?? []) out.push({ ...base, ...g, at: h.at, kind: "plan", lead: "Captain", text: " revised the plan", sub: clipText(h.why, 90) });
    if (p.final && p.final.status !== "none") out.push({ ...base, ...g, at: p.final.at, kind: p.final.status === "passed" ? "ok" : p.final.status === "failed" ? "bad" : "live", lead: p.final.status === "failed" ? "End check failed" : "Captain", text: p.final.status === "passed" ? " passed the end check" : p.final.status === "checking" ? " is checking the whole goal" : "", ...(p.final.why ? { sub: clipText(p.final.why, 90) } : {}) });
    if (p.shipped && !p.shipped.error) out.push({ ...base, ...g, at: p.shipped.at, kind: "land", lead: titleOf(p), text: p.shipped.prUrl ? " opened as a pull request" : p.shipped.pushed ? " pushed" : p.shipped.branch ? ` committed to ${p.shipped.branch}` : " landed in the project folder", ...(p.shipped.branch ? { sub: p.shipped.branch } : {}) });
  }
  for (const a of m.log) {
    if (a.kind === "for-you") out.push({ ...base, at: a.at, kind: a.answered || a.dismissed ? "you" : "need", lead: a.answered ? "You answered" : a.dismissed ? "Put away" : askWho(m, a), text: a.answered ? ` “${clipText(a.answered, 80)}”` : a.dismissed ? `: ${clipText(a.text, 80)}` : ` asks: ${clipText(a.text, 100)}`, ...(a.answered ? { sub: clipText(a.text, 80) } : {}) });
    else if (a.kind === "sent-back") out.push({ ...base, at: a.at, kind: "hand", lead: "Sent back", text: `: ${clipText(a.text.replace(/^sent back\b[:\s]*/i, ""), 100)}` });
    else if (a.kind === "assumed") out.push({ ...base, at: a.at, kind: "plan", lead: "Assumed", text: `: ${clipText(a.text, 100)}` });
    else if (a.kind === "stepped-up") out.push({ ...base, at: a.at, kind: "hand", lead: "Stepped up", text: ` ${clipText(a.text.replace(/^stepped (up|down)\b[:\s]*/i, ""), 100)}` });
    else if (a.kind === "checked") out.push({ ...base, at: a.at, kind: "ok", ...checkedWords(a.text) });
    else if (a.kind === "started" && !m.autonomy) out.push({ ...base, at: a.at, kind: "live", lead: "Started", text: `: ${clipText(a.text, 100)}` });
  }
  for (const c of m.chat ?? []) if (c.who === "you") out.push({ ...base, at: c.at, kind: "you", lead: "You", text: ` said “${clipText(c.text, 100)}”` });
  return out.filter((e) => e.at && e.at <= now + MIN).sort((a, b) => b.at - a.at).slice(0, 80);
}
/** A Checked line as a sentence: "edai300 CVE passed its check", not the log's quoted form. */
function checkedWords(text: string): { lead: string; text: string } {
  const m = /^"(.+)" is ready: (.+)$/.exec(text);
  if (!m) return { lead: "Checked", text: ` ${clipText(text, 100)}` };
  const why = m[2]!;
  return { lead: clipText(m[1]!, 60), text: /its check passes/.test(why) ? " passed its check" : /no check/.test(why) ? " is ready, with no check to run" : /parts are together/.test(why) ? " is ready, its parts together" : ` is ready: ${why}` };
}
const askWho = (m: Cap, a: ManagerAct) => (a.lane ? toolName(m.agents?.find((x) => x.lane === a.lane)?.tool) || "An agent" : "Captain");
export function allEvents(caps: readonly Cap[], now: number): Ev[] {
  return caps.flatMap((m) => eventsOf(m, now)).sort((a, b) => b.at - a.at).slice(0, 120);
}

/* ── Lanes ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type LaneStatus = "done" | "running" | "failed" | "handed" | "waiting";
export interface LaneAgentData {
  id: string;
  name: string;
  model: string;
  look: string;
  captain?: boolean;
  tag?: "needs";
}
export interface LaneTaskData {
  id: string;
  agentId: string;
  title: string;
  meta?: string;
  status: LaneStatus;
  start: number;
  end?: number;
  /** When a running task should be done, by the estimate. */
  est?: number;
  ask?: { at: number; q: string };
}
export interface Lanes {
  agents: LaneAgentData[];
  tasks: LaneTaskData[];
  from: number;
  to: number;
  ticks: number[];
  now?: number;
}
const STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 360].map((x) => x * MIN);
export function ticksOf(from: number, to: number, most = 7): number[] {
  const step = STEPS.find((s) => (to - from) / s <= most) ?? STEPS.at(-1)!;
  const first = Math.ceil(from / step) * step;
  const out: number[] = [];
  for (let t = first; t <= to; t += step) out.push(t);
  return out;
}
/** A plan's agents on one time axis: a lane per agent, a block per task (a running one spans its estimate), the end check on the Captain's lane. */
export function lanesOf(m: Cap, p: Plan, est: Est, now: number): Lanes | null {
  const tasks = realTasks(p).filter((t) => t.started);
  if (!tasks.length) return null;
  const live = p.status === "running";
  const asks = asksOfCap(m, now);
  const agents: LaneAgentData[] = [];
  const blocks: LaneTaskData[] = [];
  const laneOf = (t: PlanTask): string => {
    const a = agentOf(m, t.agent);
    const id = a?.id ?? `role:${t.role}`;
    if (!agents.some((x) => x.id === id)) {
      const tool = a?.tool ?? t.tool;
      agents.push({ id, name: toolName(tool) || a?.name || t.role, model: modelWord(a?.model) || a?.role || t.role, look: a?.look ?? `${m.id}:${t.role}` });
    }
    return id;
  };
  for (const t of tasks) {
    const agentId = laneOf(t);
    const a = agentOf(m, t.agent);
    const st = a ? agentStatus(a) : undefined;
    const running = t.status === "running" || t.status === "checking";
    const status: LaneStatus = t.status === "failed" ? "failed" : t.status === "done" ? "done" : running && st === "needs" ? "waiting" : running ? "running" : "handed";
    const e = running ? est(taskTool(m, t)) : null;
    const ask = running && a?.lane ? asks.find((x) => x.lane === a.lane && !x.hold) : undefined;
    // A failed try before this one: drawn as its own red block when its time is known (lastError with a later start).
    blocks.push({
      id: t.id,
      agentId,
      title: `${taskTitle(t)}${t.tries > 1 ? ` · try ${t.tries}` : ""}`,
      ...(metaOf(t) ? { meta: metaOf(t)! } : {}),
      status,
      start: t.started!,
      ...(t.ended && !running ? { end: t.ended } : {}),
      ...(e !== null && running ? { est: t.started! + e } : {}),
      ...(ask ? { ask: { at: Math.max(ask.at, t.started!), q: clipText(ask.text, 140) } } : {}),
    });
    if (st === "needs" && running) agents.find((x) => x.id === agentId)!.tag = "needs";
  }
  if (p.final && p.final.status !== "none") {
    const lastEnd = Math.max(...tasks.map((t) => t.ended ?? t.started ?? 0));
    agents.push({ id: "captain", name: "Captain", model: modelWord(m.spend?.model ?? m.model), look: m.look, captain: true });
    blocks.push({ id: "final", agentId: "captain", title: "End check", status: p.final.status === "passed" ? "done" : p.final.status === "failed" ? "failed" : "running", start: Math.min(lastEnd, p.final.at), ...(p.final.status === "checking" ? {} : { end: Math.max(p.final.at, lastEnd + MIN) }), ...(p.final.why ? { meta: clipText(p.final.why, 40) } : {}) });
  }
  const from = Math.min(...blocks.map((b) => b.start));
  const ends = blocks.map((b) => Math.max(b.end ?? (live ? now : b.start), b.est ?? 0));
  let to = Math.max(...ends, live ? now : 0);
  // Room after the last block, and never under ten minutes across.
  to = Math.max(to + (to - from) * 0.06, from + 10 * MIN);
  const pad = (to - from) * 0.02;
  return { agents, tasks: blocks, from: from - pad, to, ticks: ticksOf(from - pad, to), ...(live ? { now } : {}) };
}
function metaOf(t: PlanTask): string | undefined {
  if (t.status === "failed") return clipText(t.result ?? "failed", 40);
  if (t.status === "checking") return "checking";
  if (t.status === "done" && t.checked) return clipText(t.checked, 40);
  return undefined;
}

/* ── One task's trail ───────────────────────────────────────────────────────────────────────────────────────────────── */

export type TrailState = "done" | "running" | "pending" | "waiting" | "failed";
export interface TrailSub {
  title: string;
  detail?: string;
  state?: "done" | "running" | "pending" | "waiting";
}
export interface TrailStep {
  id: string;
  title: string;
  state: TrailState;
  duration?: string;
  status?: string;
  /** When the running step began (its clock counts up from it). */
  since?: number;
  note?: string;
  substeps?: TrailSub[];
  ms?: number;
}
/** A turn of the agent's lane, as /api/edits gives it (cost-fall.ts FallTurn), the parts the trail reads. */
export interface TurnLike {
  ask: string;
  start: number;
  end: number | null;
  state: "running" | "done" | "failed";
  steps: number;
}
/** An edit of the agent's lane (DiffTimeline.tsx DiffEdit): seconds from its run's start. */
export interface EditLike {
  at: number;
  file: string;
  added: number;
  removed: number;
}
const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};
const base = (f: string) => f.split(/[\\/]/).pop() ?? f;
/**
 * A task's steps: each turn its agent took on it (what it was asked, how long, the files it changed under it), a failed earlier try
 * with its reason, the question it waits on, what proved it, and bringing it into the project folder when it ran in a copy. With
 * no turns read (the lane gone, or not read yet), the task's own record: started, at work on its live step, proved or failed.
 */
export function trailOf(m: Cap, t: PlanTask, o: { turns?: TurnLike[]; edits?: EditLike[]; runStart?: number | null; now: number }): TrailStep[] {
  const a = agentOf(m, t.agent);
  const steps: TrailStep[] = [];
  const end = t.ended ?? o.now;
  if (t.tries > 1 && t.lastError) steps.push({ id: "try1", title: `Try ${t.tries - 1}`, state: "failed", note: clipText(t.lastError, 200) });
  const mine = (o.turns ?? []).filter((x) => t.started && x.start >= t.started - 5000 && x.start <= end + 1000).sort((x, y) => x.start - y.start);
  const edits = (o.edits ?? []).map((e) => ({ ...e, ms: (o.runStart ?? 0) + e.at * 1000 }));
  mine.forEach((x, i) => {
    const stop = x.end ?? o.now;
    const subs = edits.filter((e) => o.runStart && e.ms >= x.start && e.ms <= stop + 1000).slice(-6).map((e): TrailSub => ({ title: base(e.file), detail: `+${e.added} −${e.removed}` }));
    const title = clipText(x.ask, 90) || (i === 0 ? "Read the brief and started" : "Carried on");
    steps.push({ id: `turn${i}`, title, state: x.state === "running" ? "running" : x.state === "failed" ? "failed" : "done", ms: stop - x.start, ...(x.state === "running" ? { status: "Working", since: x.start } : { duration: dur(stop - x.start) }), ...(subs.length ? { substeps: subs } : x.steps ? { note: `${x.steps} tool call${x.steps === 1 ? "" : "s"}` } : {}) });
  });
  const running = t.status === "running" || t.status === "checking";
  if (!mine.length && t.started) {
    steps.push({ id: "start", title: "Started on it", state: "done", duration: hhmm(t.started) });
    if (running) steps.push({ id: "live", title: a?.activity ? clipText(a.activity, 90) : t.status === "checking" ? "Checking its work" : "At work", state: "running", status: t.status === "checking" ? "Checking" : "Working", since: a?.since ?? t.started });
  }
  const ask = running && a?.lane ? asksOfCap(m, o.now).find((x) => x.lane === a.lane && !x.hold) : undefined;
  if (ask) steps.push({ id: "ask", title: clipText(ask.text, 110), state: "waiting", duration: hhmm(ask.at) });
  if (t.status === "done" && t.skipped) steps.push({ id: "skip", title: "Skipped by you", state: "done" });
  else if (t.checked) steps.push({ id: "proof", title: `Proved it: ${clipText(t.checked, 100)}`, state: proofOfTask(t) === "bad" ? "failed" : t.status === "done" ? "done" : "running", ...(t.status === "checking" ? { status: "Checking", since: a?.since ?? t.started ?? o.now } : {}) });
  if (t.status === "failed") steps.push({ id: "fail", title: "Stopped on a failure", state: "failed", note: clipText(t.result ?? "It failed", 200), ...(t.ended ? { duration: hhmm(t.ended) } : {}) });
  if (t.status === "done" && t.result && !t.skipped) steps.push({ id: "result", title: clipText(t.result, 110), state: "done", ...(t.ended ? { duration: hhmm(t.ended) } : {}) });
  if (t.copy && !t.applied && t.status !== "failed") steps.push({ id: "bring", title: t.bringFailed ? "Couldn't be brought into the project folder" : "Bring into the project folder", state: t.bringFailed ? "failed" : "pending" });
  else if (running) steps.push({ id: "end", title: "Hand to the Captain", state: "pending" });
  return steps;
}

/* ── Landing ────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Landing {
  parts: string[];
  /** Work waiting for the person's go to be brought together (POST plans/:pid/merge). */
  hold: boolean;
}
const SHIP_WORDS: Record<string, string> = { folder: "lands in the project folder", branch: "is committed to a friday/ branch", push: "is pushed on a friday/ branch", pr: "opens as a pull request" };
export function landingOf(m: Cap, p: Plan): Landing {
  const ts = realTasks(p);
  const inFolder = ts.filter((t) => t.status === "done" && (t.applied || !t.copy)).length;
  const waiting = ts.filter((t) => t.status === "done" && t.copy && !t.applied && !t.bringFailed).length;
  const failed = ts.filter((t) => t.bringFailed).length;
  const parts: string[] = [];
  if (inFolder) parts.push(`${inFolder} in ${m.project.name}`);
  if (p.hold?.tasks.length) parts.push(`${p.hold.tasks.length} wait for your go`);
  else if (waiting) parts.push(`${waiting} in ${waiting === 1 ? "its copy" : "their copies"}`);
  if (failed) parts.push(`${failed} couldn't be brought over`);
  const rest = ts.filter((t) => t.status !== "done" && t.status !== "failed").length;
  if (rest) parts.push(`${rest} still at work`);
  if (p.final?.status === "checking") parts.push("end check running");
  if (p.final?.status === "passed") parts.push("end check passed");
  if (p.final?.status === "failed") parts.push("end check failed");
  if (p.shipped?.prUrl) parts.push("pull request open");
  else if (p.shipped?.branch) parts.push(`on ${p.shipped.branch}`);
  else if (!p.shipped && p.status !== "draft") parts.push(`then it ${SHIP_WORDS[m.ship ?? "folder"] ?? SHIP_WORDS.folder}`);
  return { parts, hold: !!p.hold?.tasks.length };
}

/* ── Insights ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Insights {
  times: { title: string; est: number | null; took: number; running: boolean }[];
  tools: { tool: string; tasks: number; minutes: number; tries: number }[];
  retries: { n: number; names: string[] };
  sentBack: number;
  asked: number;
}
/** Today's tasks under a Captain: time against the estimate, which tool did what, retries and what was sent back. */
export function insightsOf(m: Cap, est: Est, now: number): Insights {
  const times: Insights["times"] = [];
  const tools = new Map<string, { tasks: number; minutes: number; tries: number }>();
  const retried: string[] = [];
  for (const p of m.plans ?? [])
    for (const t of realTasks(p)) {
      if (!t.started || !sameDay(t.ended ?? now, now)) continue;
      const running = t.status === "running" || t.status === "checking";
      if (!t.ended && !running) continue;
      const took = (t.ended ?? now) - t.started;
      times.push({ title: taskTitle(t), est: est(taskTool(m, t), `${m.id}:${p.id}:${t.id}`), took, running });
      const tool = toolName(taskTool(m, t)) || t.role;
      const x = tools.get(tool) ?? { tasks: 0, minutes: 0, tries: 0 };
      tools.set(tool, { tasks: x.tasks + 1, minutes: x.minutes + took / MIN, tries: x.tries + Math.max(1, t.tries) });
      if (t.tries > 1) retried.push(taskTitle(t));
    }
  const today = m.log.filter((a) => sameDay(a.at, now));
  return {
    times: times.slice(-8),
    tools: [...tools].map(([tool, v]) => ({ tool, ...v, minutes: Math.round(v.minutes) })).sort((a, b) => b.minutes - a.minutes),
    retries: { n: retried.length, names: retried },
    sentBack: today.filter((a) => a.kind === "sent-back").length,
    asked: today.filter((a) => a.kind === "for-you").length,
  };
}

/* ── Away ───────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface AwayItemData {
  id: string;
  title: string;
  kind: "needs-you" | "failed" | "done";
  detail?: string;
  action?: string | false;
}
/** What happened under each Captain the person came back to and hasn't looked at: its asks, failed and finished tasks. */
export function awayOf(caps: readonly Cap[], now: number): { since: number; items: AwayItemData[]; caps: string[] } | null {
  const back = caps.filter((m) => m.away?.back && !m.away.seen);
  if (!back.length) return null;
  const items: AwayItemData[] = [];
  for (const m of back) {
    const since = m.away!.since;
    for (const a of asksOfCap(m, now)) items.push({ id: `ask:${m.id}:${a.at}`, title: clipText(a.text, 80), kind: "needs-you", detail: m.project.name, action: "Decide" });
    for (const t of m.threads ?? []) if (t.state === "needs") items.push({ id: `ok:${m.id}:${t.sid}`, title: clipText(t.title || "A thread", 80), kind: "needs-you", detail: m.project.name, action: "Open" });
    for (const p of m.plans ?? [])
      for (const t of realTasks(p)) {
        const at = t.ended ?? 0;
        if (at < since) continue;
        if (t.status === "failed") items.push({ id: `task:${m.id}:${p.id}:${t.id}`, title: `${taskTitle(t)} failed`, kind: "failed", detail: [m.project.name, clipText(t.result ?? "", 80)].filter(Boolean).join(" · "), action: "Retry" });
        else if (t.status === "done") items.push({ id: `done:${m.id}:${p.id}:${t.id}`, title: `${taskTitle(t)} done`, kind: "done", detail: m.project.name, action: false });
      }
  }
  return { since: Math.min(...back.map((m) => m.away!.since)), items, caps: back.map((m) => m.id) };
}

/* ── Loose sessions ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The sessions running or waiting on you that no Captain minds: the "No Captain" row. */
export function looseSids(caps: readonly Cap[], live: readonly string[]): string[] {
  const minded = new Set(caps.flatMap((m) => [...sidsOf(m)]));
  return [...new Set(live)].filter((sid) => !minded.has(sid));
}

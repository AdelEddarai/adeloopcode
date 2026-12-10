import { asksToGoOn } from "./keep-going.js";
import { receiptOf } from "./receipt.js";
import type { GoalEvidence, Verdict } from "./goal.js";
import type { SessionState } from "./session/projection.js";
import { MAIN_LANE, type DiffFile, type HubTask, type SessionEvent } from "./types.js";

/**
 * Agentic coding sessions (spec 25; Arun, 2026-12-09: "I want the app to be so agentic and advanced in the coding sessions and handle
 * and be so good", and of the same work, "we are not changing anything visually"). The pure parts of the nine items: what the coding
 * tools are told, the hidden done condition and its check, when a heavy task splits, the live repo brief, the away answer, when a task
 * moves to another tool, risky changes, and parts that keep to their own files. app.ts and engine/hub.ts wire them; nothing here
 * touches I/O. None of it applies to a Freehand session (freehand.ts): its callers check that first.
 */

// ── 1. Check before saying done ─────────────────────────────────────────────────────────────────────────────────────────────

/** Said to every coding tool (engine/hub.ts SYSTEM_NOTE): run the project's check before the summary, and look at a page it changed. */
export const CHECK_BEFORE_DONE =
  "Before your summary, run the project's own check (its test command, or what its scripts call the check: the one named for this project at the start, when Friday names one) and say what it printed; fix what it shows is yours. If you changed a page, open it in the Preview and take a screenshot (the friday preview_screenshot tool) to see it as the person will. Friday checks your work after you too, but that is the backstop, not the check.";

/** The project's check, named on a lane's first turn (app.ts briefFor), from the brain or the project's own scripts. */
export const checkLine = (command: string): string => (command.trim() ? `This project's check: \`${command.trim().slice(0, 200)}\`. Run it before your summary and say what it printed.` : "");

// ── 5. Fewer needless questions ─────────────────────────────────────────────────────────────────────────────────────────────

/** Said to every coding tool: decide what is reasonable, say it in a line, carry on; ask only what only a person can know. */
export const ASK_LESS =
  "Don't stop to ask what you can reasonably decide yourself (a name, a file's place, which of two sound approaches, a default): make the reasonable choice, state it in one line, and carry on. Ask only what only a person can know (what they want when it is truly unclear, an account or key, a go-ahead for something that leaves this computer or can't be undone).";

/** What a question is answered with while the person is away. "nobody will answer that" is what settles its card (projection.ts). */
export const AWAY_ANSWER = "[Friday] The person is away, so nobody will answer that now. Use your recommended option: say in one line which you chose and why, then carry on with the task.";

/** A question about something on the fixed go-ahead list (merge, push, deploy, money, keys, delete) is never answered for the person. */
const GO_AHEAD = /\b(merge|push|deploy|ship it|release|publish|pay|payment|purchase|buy|charge|refund|invoice|money|api key|secret|token|password|credential|delete|remove|drop|wipe|destroy|force)\b/i;

/**
 * Whether a question at the end of a turn can be answered with "use your recommended option": it is a question, it offers a choice or
 * a recommendation (or is a plain which-way question), and it is about nothing on the go-ahead list.
 */
export function answerable(text: string, options: readonly string[] = []): boolean {
  const t = text.trim();
  if (!t) return false;
  const tail = t.slice(-600);
  if (GO_AHEAD.test(tail) || options.some((o) => GO_AHEAD.test(o))) return false;
  if (asksToGoOn(t)) return true;
  return /\?\s*$/.test(t) || options.length > 0 || /\?\s*\S{0,200}$/.test(tail.split("\n").slice(-3).join("\n")) || /^\s*(?:[-*]\s*)?\(?[a-d][.)]\s/m.test(tail) || /\b(recommend|i'?d suggest|i suggest|which (one|option|approach|way)|option [a-d1-4])\b/i.test(tail);
}

// ── 2. Done is defined, not guessed ─────────────────────────────────────────────────────────────────────────────────────────

/** Done conditions made, and checks run, across all sessions in a day: each is one model call on the cheapest model. */
export const DONE_DAILY_CAP = Number(process.env.FRIDAY_DONE_DAILY_CAP ?? 120);

/** The system note for making a task's done condition: one cheap call, a few checkable lines. */
export const DONE_SYSTEM = `You turn a person's request to a coding agent into its done condition: one to three short lines, each something that can be seen in the agent's turn (a command that passes, a file or behaviour that exists, a thing the agent shows). Keep to what was asked; add "the project's tests pass" when code changes. If the request is only a question, a look around or a chat, answer NONE.

Answer with the lines only, one per line, each starting "- ", or the single word NONE.`;

/** The request a done condition is made from. */
export const doneRequest = (task: string): string => `The request:\n${task.trim().slice(0, 3000)}`;

/** A done condition written into the task itself ("Done when:" lines, as a ticket's plan card has them): no model call needed. */
export function doneInTask(task: string): string | null {
  const m = /(?:^|\n)\s*(?:#+\s*)?(?:done when|acceptance criteria|definition of done)\s*:?\s*\n?((?:\s*[-*]\s+.+\n?){1,8})/i.exec(task);
  if (!m) return null;
  const lines = m[1]!.split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
  return lines.length ? lines.map((l) => `- ${l.slice(0, 200)}`).join("\n") : null;
}

/** The maker's answer as a done condition; null for NONE or anything not in the shape asked for. */
export function parseDone(text: string): string | null {
  const t = (text ?? "").trim();
  if (!t || /^none\b/i.test(t)) return null;
  const lines = t.split("\n").map((l) => l.trim()).filter((l) => /^[-*]\s+\S/.test(l)).slice(0, 3).map((l) => `- ${l.replace(/^[-*]\s+/, "").slice(0, 200)}`);
  return lines.length ? lines.join("\n") : null;
}

/**
 * Whether a person's message is a task worth a done condition: not a slash command, not a bare question or greeting, not tiny. A
 * question ("why does X fail?") is answered, not finished.
 */
export function wantsDone(text: string): boolean {
  const t = text.trim();
  if (t.length < 20 || t.startsWith("/")) return false;
  if (/\?\s*$/.test(t) && t.length < 200) return false;
  return /\b(add|build|make|fix|change|update|write|implement|refactor|rename|move|remove|delete|create|migrate|support|port|wire|hook|replace|convert|clean|split|test|speed|improve)\b/i.test(t);
}

/** The run on `lane` since `sinceSeq`, as the done condition's judge reads it (goal.ts goalRequest takes this shape). */
export function turnEvidence(events: readonly SessionEvent[], state: SessionState, lane: string, sinceSeq: number): GoalEvidence {
  const run = events.filter((e) => e.seq > sinceSeq && (e.lane ?? MAIN_LANE) === lane);
  const said = run.findLast((e) => e.body.type === "agent.message" && !!e.body.text.trim());
  const diff = run.findLast((e) => e.body.type === "agent.diff");
  const files = diff?.body.type === "agent.diff" ? diff.body.files : [];
  const calls = run.flatMap((e) => (e.body.type === "agent.message" ? e.body.toolCalls : []));
  const results = new Map<string, boolean>();
  for (const e of run) if (e.body.type === "tool.result") results.set(e.body.callId, e.body.isError);
  const receipt = receiptOf({ calls, failed: (id) => (results.has(id) ? results.get(id)! : null), files });
  return {
    answer: said?.body.type === "agent.message" ? said.body.text.trim() : "",
    files,
    tests: receipt.tests,
    commands: receipt.commands.map((c) => ({ command: c.command, ok: c.ok })),
    waiting: !!(state.asks[lane] || state.openQuestions[lane] || state.approvals[lane]),
  };
}

/** What the agent is told when its task's done condition isn't met yet: one keep-going nudge, in the same words as goal mode's. */
export function doneNudge(cond: string, v: Verdict): string {
  return [
    `Keep going: the task isn't done yet. Done means:\n${cond.trim()}`,
    `What's missing: ${v.why}${v.next ? ` Next: ${v.next}` : ""}`,
    "Carry on until it is. If a part really can't be done, say why in one line; when it is done, say how you checked it.",
  ].join("\n\n");
}

// ── 3. Big work is split ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What a person's heavy task gets: split at once under Full access, a one-press offer (the hub's own plan card, Approve or Cancel)
 * otherwise, or nothing. Never in a crew's room, a Work session, a Captain's own session, Freehand, Plan mode, a session with a hub
 * already, or a lane other than the main one (a hub's parts are lanes of the session).
 */
export function splitWay(o: { heavy: boolean; lane: string; mode?: string; freehand: boolean; team?: boolean; work?: boolean; captain?: boolean; hub?: string; folder: boolean; byPerson: boolean }): "auto" | "offer" | null {
  if (!o.heavy || !o.byPerson || o.lane !== MAIN_LANE || o.freehand || o.team || o.work || o.captain || !o.folder) return null;
  if (o.hub === "planned" || o.hub === "running" || o.hub === "merging") return null;
  if (o.mode === "plan") return null;
  return o.mode === "full" ? "auto" : "offer";
}

/**
 * A person's message a hub was planned from (hub.planned `from`): held out of the main lane's queue while the plan waits for its
 * press, taken by the hub once it runs, and back to the main lane as one task if the plan was cancelled or never made.
 */
export function splitHold(state: SessionState, events: readonly SessionEvent[], seq: number): "hold" | "taken" | null {
  const planned = events.findLast((e) => e.body.type === "hub.planned" && e.body.from === seq);
  if (planned?.body.type !== "hub.planned") return null;
  const id = planned.body.id;
  const ended = events.findLast((e) => e.body.type === "hub.ended" && e.body.id === id);
  if (ended?.body.type === "hub.ended") return ended.body.outcome === "cancelled" && !events.some((e) => e.body.type === "hub.approved" && e.body.id === id) ? null : "taken";
  if (events.some((e) => e.body.type === "hub.approved" && e.body.id === id)) return "taken";
  return state.hub?.id === id && state.hub.status === "planned" ? "hold" : null;
}

// ── 4. A live repo brief on the first turn ──────────────────────────────────────────────────────────────────────────────────

export interface RepoFacts {
  /** `git log -5 --format=%h %s (%an, %ar)`'s lines. */
  commits: string[];
  /** Open pull requests, with the files each changes when known. */
  prs: { number: number; title: string; files: string[] }[];
  /** Issues assigned to the person. */
  issues: { number: number; title: string }[];
  /** The newest CI runs on the default branch. */
  ci: { name: string; status: string; conclusion: string }[];
  /** The default branch's name. */
  branch?: string;
  /** Tests already failing at the start, when Friday knows them for this commit (baseline.ts). */
  failing: string[];
  /** The project's check command. */
  check?: string;
}

/** Paths a task names, by their last part too, so "fix cart.ts" meets an open PR's src/cart.ts. */
export function pathsNamed(text: string): string[] {
  return [...new Set([...(text ?? "").matchAll(/[\w./-]+\.[a-z]{1,5}\b/gi)].map((m) => m[0]!.replace(/^\.\//, "")).filter((p) => p.length < 200))].slice(0, 30);
}

const touches = (prFiles: readonly string[], named: readonly string[]) => prFiles.filter((f) => named.some((n) => f === n || f.endsWith(`/${n}`) || n.endsWith(`/${f}`) || f.split("/").pop() === n.split("/").pop()));

/** The brief's lines, plain and short; empty when nothing is known. Open PRs touching the files the task names first. */
export function repoBriefText(f: RepoFacts, task: string): string {
  const named = pathsNamed(task);
  const rows: string[] = [];
  const same = f.prs.map((p) => ({ ...p, hit: touches(p.files, named) })).filter((p) => p.hit.length);
  if (same.length) rows.push(`- Open pull requests touching the same files: ${same.slice(0, 4).map((p) => `#${p.number} ${p.title.slice(0, 80)} (${p.hit.slice(0, 3).join(", ")})`).join("; ")}.`);
  const others = f.prs.filter((p) => !same.some((s) => s.number === p.number));
  if (others.length) rows.push(`- Other open pull requests: ${others.slice(0, 4).map((p) => `#${p.number} ${p.title.slice(0, 80)}`).join("; ")}${others.length > 4 ? ` and ${others.length - 4} more` : ""}.`);
  if (f.issues.length) rows.push(`- Issues assigned to the person: ${f.issues.slice(0, 5).map((i) => `#${i.number} ${i.title.slice(0, 80)}`).join("; ")}.`);
  if (f.ci.length) {
    const last = f.ci[0]!;
    const state = last.status === "completed" ? last.conclusion || "done" : last.status;
    rows.push(`- CI on ${f.branch || "the default branch"}: ${state}${last.name ? ` (${last.name.slice(0, 60)})` : ""}${f.ci.slice(1).some((r) => r.conclusion === "failure") ? "; an earlier run failed too" : ""}.`);
  }
  if (f.commits.length) rows.push(`- The last ${f.commits.length} commits:\n${f.commits.slice(0, 5).map((c) => `  - ${c.slice(0, 140)}`).join("\n")}`);
  if (f.failing.length) rows.push(`- Already failing before you start (not yours to fix unless asked): ${f.failing.slice(0, 8).join("; ")}${f.failing.length > 8 ? ` and ${f.failing.length - 8} more` : ""}.`);
  if (f.check) rows.push(`- ${checkLine(f.check)}`);
  return rows.length ? `[Friday] Where the repository stands as you start:\n${rows.join("\n")}\n\n` : "";
}

/**
 * The script the brief's facts are read with, in one shell call on the lane's machine: each part fenced so one failing leaves the rest,
 * and gh's three network calls side by side, so the first turn waits for the slowest of them rather than all three.
 */
export const REPO_FACTS_SCRIPT = [
  "echo '@@commits'; git log -5 --format='%h %s (%an, %ar)' 2>/dev/null",
  "B=$( (git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main) | sed 's#^origin/##'); echo '@@branch'; echo \"$B\"",
  "echo '@@tree'; git rev-parse 'HEAD^{tree}' 2>/dev/null",
  "if command -v gh >/dev/null 2>&1 && git remote get-url origin >/dev/null 2>&1; then",
  "T=$(mktemp -d 2>/dev/null || echo /tmp/friday-brief-$$); mkdir -p \"$T\"",
  "gh pr list --state open --limit 10 --json number,title,files > \"$T/prs\" 2>/dev/null &",
  "gh issue list --assignee @me --state open --limit 5 --json number,title > \"$T/issues\" 2>/dev/null &",
  "gh run list --branch \"$B\" --limit 3 --json name,status,conclusion > \"$T/ci\" 2>/dev/null &",
  "wait",
  "echo '@@prs'; cat \"$T/prs\" 2>/dev/null; echo; echo '@@issues'; cat \"$T/issues\" 2>/dev/null; echo; echo '@@ci'; cat \"$T/ci\" 2>/dev/null; echo",
  "rm -rf \"$T\"",
  "fi",
].join("\n");

const jsonList = (s: string): Record<string, unknown>[] => {
  const t = s.trim();
  const at = t.indexOf("[");
  if (at < 0) return [];
  try {
    const v = JSON.parse(t.slice(at, t.lastIndexOf("]") + 1));
    return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
};

/** What REPO_FACTS_SCRIPT printed, read; the runner's "$ command" header and "(exit …)" lines are left out. */
export function readRepoFacts(out: string): Omit<RepoFacts, "failing" | "check"> & { tree?: string } {
  const parts = new Map<string, string>();
  let key = "";
  for (const line of (out ?? "").split(/\r?\n/)) {
    const m = /^@@(\w+)$/.exec(line.trim());
    if (m) {
      key = m[1]!;
      parts.set(key, "");
      continue;
    }
    if (key) parts.set(key, `${parts.get(key)}${line}\n`);
  }
  const lines = (k: string) => (parts.get(k) ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !/^\(exit \d+|^\(timed out|^\$ /.test(l));
  const tree = lines("tree")[0];
  return {
    commits: lines("commits").slice(0, 5),
    ...(lines("branch")[0] ? { branch: lines("branch")[0] } : {}),
    ...(tree && /^[0-9a-f]{40}$/.test(tree) ? { tree } : {}),
    prs: jsonList(parts.get("prs") ?? "").map((p) => ({ number: Number(p.number) || 0, title: String(p.title ?? ""), files: Array.isArray(p.files) ? p.files.map((f) => String((f as { path?: unknown })?.path ?? f)).filter(Boolean).slice(0, 60) : [] })).filter((p) => p.number && p.title),
    issues: jsonList(parts.get("issues") ?? "").map((i) => ({ number: Number(i.number) || 0, title: String(i.title ?? "") })).filter((i) => i.number && i.title),
    ci: jsonList(parts.get("ci") ?? "").map((r) => ({ name: String(r.name ?? ""), status: String(r.status ?? ""), conclusion: String(r.conclusion ?? "") })),
  };
}

// ── 6. Another tool after repeated misses ───────────────────────────────────────────────────────────────────────────────────

/** Failed verdicts in a row, since a person last spoke to the lane, before its task moves to the next-ranked tool. */
export const SWITCH_AFTER = 2;

/** Failed verdicts on `lane` since a person last spoke to it (each a check of a run that failed: verdict.ts "failed" or "needs"). */
export function failedVerdicts(events: readonly SessionEvent[], lane: string): number {
  const mine = events.filter((e) => (e.lane ?? MAIN_LANE) === lane);
  const since = mine.findLast((e) => e.body.type === "instruction" && e.actor.kind === "human" && !e.body.approval)?.seq ?? 0;
  const runs = new Set<number>();
  for (const e of mine) if (e.seq > since && e.body.type === "proof.verdict" && (e.body.phase === "failed" || e.body.phase === "needs")) runs.add(e.body.run);
  return runs.size;
}

/** The one line the room reads when the task moves on. */
export const switchNote = (from: string, to: string, why: "verdicts" | "loop"): string =>
  `${from} ${why === "loop" ? "went round in a loop" : "missed the check twice"}, so Friday handed the task to ${to} to carry on.`;

/** What the next tool is told: carry on, not start over, with what went wrong. */
export function switchTask(from: string, task: string, why: "verdicts" | "loop", last: string): string {
  return [
    `Carry on with this task, which ${from} couldn't get through: ${why === "loop" ? "it went round in a loop on the same step" : "Friday's check failed twice on its work"}. Its edits are in this folder: read them (git status and git diff) and build on what is right, fix what isn't, then finish the task and run the project's check.`,
    last ? `What went wrong last:\n${last.slice(0, 2500)}` : "",
    `The task:\n${task.slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ── 8. Stronger review for risky changes ────────────────────────────────────────────────────────────────────────────────────

const RISKY_PATH = /(^|\/)(auth|login|session|security|crypto|permission|acl|payments?|invoices?|checkout|secret|token|password|oauth|migrations?|schema)[\w.-]*(\/|\.|$)|\.sql$|(^|\/)(package\.json|Cargo\.toml|go\.mod|requirements\.txt|Gemfile|pyproject\.toml|Dockerfile)$|(^|\/)\.github\/workflows\//i;

/** A change risky enough for a second, cross-tool review round: what guards access, money, data or what ships, or a big change. */
export function riskyChange(files: readonly Pick<DiffFile, "path" | "additions" | "deletions" | "status">[]): string | null {
  const hit = files.find((f) => RISKY_PATH.test(f.path));
  if (hit) return `it changes ${hit.path}`;
  const lines = files.reduce((n, f) => n + (f.additions || 0) + (f.deletions || 0), 0);
  if (lines >= 600) return `it changes ${lines} lines`;
  if (files.length >= 20) return `it changes ${files.length} files`;
  const gone = files.filter((f) => f.status === "deleted").length;
  if (gone >= 5) return `it deletes ${gone} files`;
  return null;
}

// ── 9. Parallel parts own their files ───────────────────────────────────────────────────────────────────────────────────────

/** Files a part changed that another part owns, with that part's title: what it is steered off. Landed parts' files aren't counted. */
export function strayFiles(task: Pick<HubTask, "id">, tasks: readonly Pick<HubTask, "id" | "title" | "files">[], changed: readonly string[], landed: ReadonlySet<string> = new Set()): { path: string; owner: string }[] {
  const out: { path: string; owner: string }[] = [];
  for (const p of changed) {
    const owner = tasks.find((t) => t.id !== task.id && !landed.has(t.id) && t.files.some((f) => f === p || (f.endsWith("/") && p.startsWith(f))));
    if (owner && !tasks.find((t) => t.id === task.id)?.files.includes(p)) out.push({ path: p, owner: owner.title });
  }
  return out;
}

/** How the steer for another part's files begins: found again by it (hubs.ts). */
export const STRAY_HEAD = "[Friday] You changed ";
/** The steer a part gets for editing another part's files. */
export const strayNote = (stray: readonly { path: string; owner: string }[]): string =>
  `${STRAY_HEAD}${stray.slice(0, 6).map((s) => `${s.path} (owned by “${s.owner}”)`).join(", ")}${stray.length > 6 ? ` and ${stray.length - 6} more` : ""}. Another part owns ${stray.length === 1 ? "that file" : "those files"} and is changing ${stray.length === 1 ? "it" : "them"} in its own copy: put your change to ${stray.length === 1 ? "it" : "them"} back (git checkout -- <file>), keep to the files your part owns, and say in one line what you needed there, so it can be done where it belongs.`;

/** What a running part is told when another part's work has been brought into its copy. */
export const landedNote = (title: string, files: readonly string[]): string =>
  `[Friday] The part “${title}” is done and landed; its change to ${files.slice(0, 6).join(", ")}${files.length > 6 ? ` and ${files.length - 6} more` : ""} is now in your copy too. Build on it where your part uses it, and keep to your own files.`;

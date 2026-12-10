import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { ciBrief, ciFixComment, ciGiveUpComment, ciMoved, ciNext, CiStore, cleanCiSettings, failingCommand, firstError, localRerun, mayTouch, trimCiLog, type CiLook, type CiSettings, type CiWatch } from "./ci-fixer.js";
import { commitPaths } from "./commit-paths.js";
import type { CheckFailure } from "./pr-checks.js";
import { runOf, type SessionState } from "./session/projection.js";
import type { SessionCore } from "./session/core.js";
import type { SessionStore } from "./session/store.js";
import { afterVerdict, checkingStage, cleanTicketSettings, moved, parseTicketRef, readyLine, ticketBranch, ticketBrief, ticketComment, ticketPlan, ticketPrBody, TicketStore, verdictWord, type Ticket, type TicketJob, type TicketRef } from "./tickets.js";
import { ENGINE_NAMES, ENGINE_TOOLS, MAIN_LANE, type EngineTool, type EventBody, type Member, type RepoCall, type SessionEvent } from "./types.js";

/**
 * Ticket → PR and the CI fixer, run (tickets.ts, ci-fixer.ts: the pure parts). One loop on this computer, every half minute while
 * Friday runs: each ticket's session read for where it stands (building, Friday's check and its review, the person), a proven change
 * committed, pushed and opened as a pull request, the ticket told; each watched pull request's CI read, a red run re-run once, then
 * fixed and pushed, or said to need a person. Nothing merges but on the person's press (merge). Built from what the app hands it,
 * so app.ts only wires it.
 */

export interface ShipDeps {
  redis: Redis;
  prefix: string;
  store: SessionStore;
  core: SessionCore;
  workspaceId: string;
  /** The person at this computer. */
  me: () => { id: string; name: string };
  /** A call to this computer's runner, as the person (runner/local-api.ts). */
  host: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  computerHere: () => boolean;
  readyTools: () => Promise<EngineTool[]>;
  startTool: (sid: string, owner: { id: string; name: string }, p: { tool: EngineTool; cwd: string; mode: "full" | "edits" | "plan"; copy: boolean; project: string; aside?: string; branch?: { name: string; base: string } }) => Promise<unknown>;
  openFolder: (sid: string, req: RepoCall, lane?: string) => Promise<{ output: string }>;
  wake: (sid: string, lane: string) => void;
  invite: (sid: string) => string;
  /** The way back to a session from GitHub, in the desktop app. */
  link: (sid: string) => string;
  /** The repositories `/friday` answers in (pr-commands.ts settings), where the person's own pull requests are looked for. */
  repos: () => Promise<string[]>;
  /** Linear connected (channels/linear-agent.ts): an issue by its identifier, and a comment on it. */
  linear?: { ticket(key: string): Promise<{ ticket: Ticket; folder?: string }>; comment(nodeId: string, body: string): Promise<void> } | null;
}

const FRIDAY = { id: "friday", name: "Friday", kind: "system" as const };
const GRACE_MS = () => (Number(process.env.FRIDAY_SHIP_GRACE_MS) > 0 ? Number(process.env.FRIDAY_SHIP_GRACE_MS) : 40_000);
const asJson = (s: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const onMain = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === MAIN_LANE;
const prNumberOf = (url: string) => Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0);
const repoOfPr = (url: string) => /github\.com\/([\w.-]+\/[\w.-]+)\/pull\//.exec(url)?.[1] ?? "";
const PROTECTED = /^(main|master|trunk|develop|development|release|production|prod|staging)$/i;
const isTool = (v: unknown): v is EngineTool => typeof v === "string" && (ENGINE_TOOLS as string[]).includes(v);

export type ShipLoop = ReturnType<typeof shipLoop>;

export function shipLoop(d: ShipDeps) {
  const tickets = new TicketStore(d.redis, d.prefix);
  const ci = new CiStore(d.redis, d.prefix);
  const owner = (): Member => ({ ...d.me(), role: "owner" });
  const say = (sid: string, body: EventBody) => d.store.append(sid, FRIDAY, body, { lane: MAIN_LANE });

  // ── Tickets ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The ticket itself, read with its comments: GitHub through this computer's gh, Linear through Arun's own build's connection. */
  async function fetchTicket(ref: TicketRef): Promise<{ ticket: Ticket; folder?: string }> {
    if (ref.source === "linear") {
      if (!d.linear) throw new Error("Linear isn't connected here.");
      return d.linear.ticket(ref.id ?? ref.key);
    }
    const v = await d.host<{ number: number; title: string; body: string; labels: string[]; comments: { author: string; body: string }[]; state: "open" | "closed"; url: string }>("gh.ship", { do: "issue", repo: ref.repo, number: ref.number });
    return { ticket: { ...ref, url: v.url || ref.url, title: v.title, body: v.body, labels: v.labels, comments: v.comments, state: v.state } };
  }

  async function folderFor(ref: TicketRef, given?: string, found?: string): Promise<string | undefined> {
    if (given) return given;
    if (found) return found;
    if (ref.source !== "github" || !ref.repo) return undefined;
    const f = (await d.host<{ folder: { path: string } | null }>("repo.local", { repo: ref.repo }).catch(() => null))?.folder;
    return f?.path || undefined;
  }

  /** A ticket made from what was pasted or picked: read, planned, kept; started at once when asked to (or the setting says so). */
  async function create(input: { ref: string; folder?: string; tool?: string; start?: boolean; split?: number; origin?: TicketJob["origin"]; extra?: string; comment?: { id: number; repo: string } }): Promise<TicketJob> {
    const ref = parseTicketRef(input.ref, { linear: !!d.linear });
    if (!ref) throw new Error(d.linear ? "Paste a GitHub issue link (or owner/name#12), or a Linear issue (a link or ENG-42)." : "Paste a GitHub issue link, or owner/name#12.");
    const had = await tickets.ofKey(ref.key);
    if (had) {
      const again = { ...had, ...(input.folder && !had.sid ? { folder: input.folder } : {}), ...(isTool(input.tool) && !had.sid ? { tool: input.tool } : {}) };
      if (again !== had) await tickets.put(again);
      return (input.start || (await tickets.settings()).autoStart) && again.stage === "planning" ? start(again.id, { ...(isTool(input.tool) ? { tool: input.tool } : {}), ...(input.split ? { split: input.split } : {}) }) : again;
    }
    const { ticket, folder: found } = await fetchTicket(ref);
    if (ticket.state === "closed") throw new Error(`${ref.key} is closed.`);
    const now = Date.now();
    const folder = await folderFor(ref, input.folder, found);
    const job: TicketJob = {
      id: randomBytes(5).toString("hex"),
      ref: { ...ref, ...(ticket.url ? { url: ticket.url } : {}) },
      title: ticket.title.slice(0, 200),
      plan: ticketPlan(ticket),
      stage: "planning",
      at: now,
      stageAt: now,
      history: [{ stage: "planning", at: now }],
      origin: input.origin ?? "box",
      branch: ticketBranch(ref, ticket.title),
      ...(folder ? { folder } : { note: ref.source === "github" ? `${ref.repo} isn't cloned on this computer. Clone it (gh repo clone ${ref.repo}), or pick its folder.` : "Pick the project folder it's for." }),
      ...(ref.source === "github" ? { repo: ref.repo } : {}),
      ...(isTool(input.tool) ? { tool: input.tool } : {}),
      ...(input.split ? { split: input.split } : {}),
      ...(input.extra ? { extra: input.extra.slice(0, 2000) } : {}),
      ...(input.comment ? { comment: input.comment } : {}),
      ...(ticket.nodeId ? { nodeId: ticket.nodeId } : {}),
    };
    await tickets.put(job);
    briefs.set(job.id, ticket);
    if (input.start || (await tickets.settings()).autoStart) return start(job.id, {});
    return job;
  }
  /** The ticket as read when it was made, for its brief (read again when Friday restarted in between). */
  const briefs = new Map<string, Ticket>();

  /** Start: a session on the ticket's own branch in its own copy, told the ticket and its plan. */
  async function start(id: string, o: { tool?: EngineTool; split?: number; folder?: string }): Promise<TicketJob> {
    let j = await tickets.get(id);
    if (!j) throw new Error("That ticket is gone.");
    if (j.sid) return j;
    const folder = o.folder || j.folder;
    if (!folder) throw new Error(j.note || "Pick the project folder it's for.");
    if (!d.computerHere()) throw new Error("Your computer isn't connected.");
    const ready = await d.readyTools().catch(() => [] as EngineTool[]);
    const tool = [o.tool, j.tool].find((t): t is EngineTool => !!t && ready.includes(t)) ?? ready[0];
    if (!tool) throw new Error("No coding tool is ready on this computer.");
    const ticket = briefs.get(j.id) ?? (await fetchTicket(j.ref)).ticket;
    const me = owner();
    const sid = randomBytes(6).toString("base64url");
    const title = `${j.ref.source === "github" ? `#${j.ref.number}` : j.ref.key} ${j.title}`.slice(0, 120);
    const issue = j.ref.source === "github" && j.ref.url && j.ref.repo && j.ref.number ? { issue: { url: j.ref.url, repo: j.ref.repo, number: j.ref.number, title: j.title } } : {};
    await d.store.create(sid, title, me, { webSearch: false, controlMode: "ask", mcp: true, ...issue }, d.workspaceId);
    await d.store.append(sid, { id: me.id, name: me.name, kind: "human" }, { type: "engine.expected", tool, hostId: me.id, hostName: me.name });
    const split = o.split ?? j.split;
    j = moved({ ...j, sid, invite: d.invite(sid), tool, folder, ...(split ? { split } : {}) }, "building", Date.now());
    const { note: _n, ...clean } = j;
    j = clean as TicketJob;
    await tickets.put(j);
    await d.core.handle(sid, me, { type: "instruct", text: ticketBrief(ticket, j.plan, { ...(split ? { split } : {}), ...(j.extra ? { extra: j.extra } : {}) }) });
    try {
      await d.startTool(sid, me, { tool, cwd: folder, mode: "full", copy: true, project: j.repo ?? j.ref.key, branch: { name: j.branch, base: "HEAD" } });
    } catch (e) {
      j = moved(j, "needs", Date.now(), `${ENGINE_NAMES[tool]} couldn't start: ${(e as Error).message.slice(0, 200)}`);
      await tickets.put(j);
    }
    if (j.comment) await d.host("gh.prAct", { do: "react", repo: j.comment.repo, kind: "issue", comment: j.comment.id, content: "eyes" }).catch(() => null);
    return j;
  }

  /** A ticket's session, read for where it stands; a settled check acted on once. */
  async function tickTicket(j: TicketJob, now: number): Promise<void> {
    if (!j.sid) return;
    if (j.stage === "pr" && j.prUrl && !j.pendingPush) {
      const v = await d.host<{ state: string }>("gh.ship", { do: "pr", repo: j.repo || repoOfPr(j.prUrl), number: j.prNumber }).catch(() => null);
      if (v?.state === "merged") await tickets.put(moved(j, "merged", now));
      else if (v?.state === "closed") await tickets.put(moved(j, "closed", now, "The pull request was closed."));
      return;
    }
    if (!["building", "checking", "reviewing", "needs"].includes(j.stage) && !(j.stage === "pr" && j.pendingPush)) return;
    // The CI fixer works this session's pull request: it pushes its own fix.
    const w = j.prUrl ? await ci.get(`${j.repo || repoOfPr(j.prUrl)}#${j.prNumber}`) : null;
    if (w?.state === "fixing") return;
    const [state, events] = await Promise.all([d.store.state(j.sid), d.store.events(j.sid)]);
    const run = runOf(state, MAIN_LANE).status;
    if (run === "running" || run === "paused" || run === "waiting_for_human" || state.pendingInstructions.length) {
      if (j.stage !== "building" && j.stage !== "pr") await tickets.put(moved(j, "building", now));
      return;
    }
    const end = events.findLast((e) => onMain(e) && e.body.type === "run.ended" && !e.body.cut);
    if (!end || end.body.type !== "run.ended") return;
    if (j.actedOn === end.seq) return;
    if (end.body.outcome === "error") return void (await tickets.put({ ...moved(j, "needs", now, `The agent stopped: ${(end.body.error ?? "an error").slice(0, 200)}`), actedOn: end.seq }));
    const v = events.findLast((e) => onMain(e) && e.body.type === "proof.verdict" && e.body.run === end.seq);
    const changed = !!state.diffs[MAIN_LANE]?.files.length;
    if (!v || v.body.type !== "proof.verdict") {
      // No check for this run yet: it starts a moment after the run ends; none at all (checks off, nothing changed) after a grace.
      if (now - end.ts < GRACE_MS()) return void (j.stage !== "checking" && (await tickets.put(moved(j, "checking", now))));
      if (!changed) return void (await tickets.put({ ...moved(j, "needs", now, "The agent finished without changing anything. Ask it again, or close the ticket."), actedOn: end.seq }));
      return openOrPush(j, state, events, end.seq, { phase: "unproven", checks: [] });
    }
    const body = v.body;
    const next = afterVerdict(body.phase, !!body.sent);
    if (next === "wait") {
      const st = checkingStage(body.stages);
      if (j.stage !== st) await tickets.put(moved(j, st, now));
      return;
    }
    if (next === "fixing") return void (j.stage !== "building" && (await tickets.put(moved(j, "building", now))));
    // A failed check is sent back a moment after it is kept: not read as final until that moment has passed.
    if (next === "needs") {
      if (now - v.ts < 10_000) return;
      return void (await tickets.put({ ...moved(j, "needs", now, body.why || `Friday's check says ${verdictWord(body.phase)}, after the tries it sends back.`), actedOn: end.seq }));
    }
    if (!changed) return void (await tickets.put({ ...moved(j, "needs", now, "The agent finished without changing anything. Ask it again, or close the ticket."), actedOn: end.seq }));
    return openOrPush(j, state, events, end.seq, body);
  }

  type VerdictLike = { phase: string; checks: { kind: string; command: string; ok: boolean; ran: boolean; passed?: number; failed?: number }[]; review?: { name?: string; verdict?: string; summary?: string; issues?: unknown[]; skipped?: string } };

  /** The branch the copy is on, read from it: a commit and push go there only when it is the ticket's own. */
  async function branchOf(sid: string): Promise<string> {
    return String(asJson((await d.openFolder(sid, { op: "remote" }, MAIN_LANE)).output)?.branch ?? "");
  }

  /** Commit what the agent changed and push it: the pull request opened with its body the first time, the branch pushed after. */
  async function openOrPush(j: TicketJob, state: SessionState, events: SessionEvent[], runSeq: number, v: VerdictLike): Promise<void> {
    const now = Date.now();
    const sid = j.sid!;
    const fail = async (why: string) => void (await tickets.put({ ...moved(j, "needs", now, why), actedOn: runSeq }));
    const on = await branchOf(sid);
    if (on !== j.branch || PROTECTED.test(on)) return fail(on ? `The copy is on ${on}, not ${j.branch}, so Friday didn't commit there.` : "Friday couldn't tell which branch the copy is on.");
    const files = state.diffs[MAIN_LANE]?.files ?? [];
    const only = commitPaths(files, state.diffs[MAIN_LANE]?.more);
    const message = j.prUrl ? `Address review: ${j.title}`.slice(0, 120) : `${j.title}${j.ref.source === "github" ? ` (#${j.ref.number})` : ` (${j.ref.key})`}`.slice(0, 120);
    const c = asJson((await d.openFolder(sid, { op: "commit", message, only }, MAIN_LANE)).output);
    const sha = String(c?.sha ?? "");
    if (!sha && !/nothing to commit/i.test(String(c?.error ?? ""))) return fail(`Friday couldn't commit the change: ${String(c?.error ?? "no answer").replace(/\.$/, "")}.`);
    const reviewed = v.review && !v.review.skipped && v.review.verdict ? v.review.name : undefined;
    const said = events.findLast((e) => onMain(e) && e.seq < runSeq && e.body.type === "agent.message" && !!e.body.text.trim());
    const summary = said?.body.type === "agent.message" ? said.body.text : "";
    const me = d.me();
    if (j.prUrl) {
      const p = asJson((await d.openFolder(sid, { op: "publish", message, pr: false, approved: true, auto: true, approvedBy: me.id } as RepoCall, MAIN_LANE)).output);
      if (!p?.pushed) return fail(`Committed, but the push didn't go: ${String(p?.error ?? "no answer")}`);
      if (sha) await say(sid, { type: "folder.committed", sha, branch: j.branch, message, files: files.length, pushed: true });
      const { pendingPush: _p, ...rest } = j;
      await tickets.put({ ...moved(rest as TicketJob, "pr", now), verdict: verdictWord(v.phase), ...(reviewed ? { reviewedBy: reviewed } : {}), actedOn: runSeq });
      return;
    }
    const body = ticketPrBody(
      { ...j, verdict: verdictWord(v.phase) },
      {
        summary,
        files: files.map((f) => ({ path: f.path, add: f.additions, del: f.deletions })),
        checks: v.checks.map((x) => ({ name: x.command || x.kind, ok: x.ran ? x.ok : null, ...(x.passed !== undefined ? { note: `${x.passed} passed${x.failed ? `, ${x.failed} failed` : ""}` } : {}) })),
        ...(reviewed ? { review: { by: reviewed, verdict: v.review!.verdict === "right" ? "looks right" : "had findings", ...(v.review!.summary ? { summary: v.review!.summary } : {}), issues: v.review!.issues?.length ?? 0 } } : {}),
        link: d.link(sid),
      },
    );
    const p = asJson((await d.openFolder(sid, { op: "publish", message: `${j.title}\n\n${body}`, pr: true, approved: true, auto: true, approvedBy: me.id } as RepoCall, MAIN_LANE)).output);
    const prUrl = String(p?.prUrl ?? "");
    if (!p?.pushed || !p.prCreated || !prUrl) return fail(`The pull request didn't open: ${String(p?.prError ?? p?.error ?? "gh gave no link").slice(0, 300)}`);
    await say(sid, { type: "folder.committed", sha: sha || "", branch: j.branch, message, files: files.length, pushed: true, prUrl, prCreated: true });
    let done: TicketJob = { ...moved(j, "pr", now), prUrl, prNumber: prNumberOf(prUrl), repo: j.repo || repoOfPr(prUrl), verdict: verdictWord(v.phase), ...(reviewed ? { reviewedBy: reviewed } : {}), actedOn: runSeq };
    // Told on the ticket, once: GitHub through the person's gh, Linear through its connection.
    const text = ticketComment(done);
    const told = done.ref.source === "github" ? await d.host("gh.ship", { do: "comment", repo: done.ref.repo, number: done.ref.number, body: text }).then(() => true, () => false) : done.nodeId && d.linear ? await d.linear.comment(done.nodeId, text).then(() => true, () => false) : false;
    done = { ...done, commented: told };
    if (done.comment) await d.host("gh.prAct", { do: "react", repo: done.comment.repo, kind: "issue", comment: done.comment.id, content: "rocket" }).catch(() => null);
    await tickets.put(done);
    // Its CI watched from here (the CI fixer, on Friday's own pull requests by default).
    const s = await ci.settings();
    if (s.on) await watch({ repo: done.repo!, pr: done.prNumber!, url: prUrl, branch: j.branch, base: String(p.base ?? ""), title: j.title, origin: "friday", ticket: j.id, sid, ...(j.invite ? { invite: j.invite } : {}), ...(j.tool ? { tool: j.tool } : {}) });
  }

  /** Merge, on the person's press only: a squash through their gh. */
  async function merge(id: string): Promise<TicketJob> {
    const j = await tickets.get(id);
    if (!j || !j.prUrl || !j.prNumber) throw new Error("There's no pull request to merge yet.");
    if (j.stage === "merged") return j;
    await d.host("gh.ship", { do: "merge", repo: j.repo || repoOfPr(j.prUrl), number: j.prNumber });
    const done = moved(j, "merged", Date.now());
    await tickets.put(done);
    return done;
  }

  /** Ask for changes: the person's words to the agent; once its fix is checked, it's pushed to the same pull request. */
  async function askChanges(id: string, text: string): Promise<TicketJob> {
    const j = await tickets.get(id);
    if (!j?.sid) throw new Error("That ticket hasn't started.");
    const words = text.trim().slice(0, 4000);
    if (!words) throw new Error("Say what should change.");
    const r = await d.core.handle(j.sid, owner(), { type: "instruct", text: words });
    if (!r.ok) throw new Error(r.error || "That didn't reach the agent.");
    const next = { ...moved(j, j.prUrl ? "pr" : "building", Date.now()), changes: (j.changes ?? 0) + 1, ...(j.prUrl ? { pendingPush: true } : {}) };
    await tickets.put(next);
    return next;
  }

  async function close(id: string): Promise<TicketJob> {
    const j = await tickets.get(id);
    if (!j) throw new Error("That ticket is gone.");
    const done = moved(j, "closed", Date.now());
    await tickets.put(done);
    return done;
  }

  /** Try again, from Needs you: the agent told to carry on from where it stopped. */
  async function retry(id: string): Promise<TicketJob> {
    const j = await tickets.get(id);
    if (!j?.sid) return start(id, {});
    await d.core.handle(j.sid, owner(), { type: "instruct", text: `[Friday] Carry on with the ticket. Where it stopped: ${j.note ?? "it waited on the person"}.` });
    const next = moved(j, "building", Date.now());
    await tickets.put(next);
    return next;
  }

  /** `/friday …` on an issue: its ticket, started when it is the person's own ask, held as a plan card otherwise. */
  async function fromIssueComment(c: { id: number; repo: string; pr: number; author: string; body: string }, mine: boolean, text: string): Promise<string> {
    const extra = text.replace(/^(fix|work on|do|start|go|this|it|ticket)\b[:\s]*/i, "").trim();
    const j = await create({ ref: `${c.repo}#${c.pr}`, origin: "comment", start: mine, ...(extra && extra.toLowerCase() !== "fix this" ? { extra } : {}), comment: { id: c.id, repo: c.repo } });
    return j.sid ? "started" : "planned";
  }

  // ── The CI fixer ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function watch(p: { repo: string; pr: number; url: string; branch: string; base: string; title?: string; origin: "friday" | "mine"; ticket?: string; sid?: string; invite?: string; tool?: EngineTool }): Promise<CiWatch> {
    const id = `${p.repo}#${p.pr}`;
    const had = await ci.get(id);
    if (had && had.state !== "closed") return had;
    const now = Date.now();
    const w: CiWatch = { id, ...p, state: "watching", at: now, stateAt: now, tries: 0, reran: [], attempts: [], line: "CI watched", history: [{ at: now, text: "CI watched" }] };
    await ci.put(w);
    return w;
  }

  const defaults = new Map<string, string>();
  async function lookAt(w: CiWatch): Promise<{ look: CiLook; pr: { branch: string; base: string; fork: boolean; author: string; head: string; title: string } } | null> {
    const pr = await d.host<{ state: "open" | "merged" | "closed"; branch: string; base: string; head: string; fork: boolean; author: string; title: string }>("gh.ship", { do: "pr", repo: w.repo, number: w.pr }).catch(() => null);
    if (!pr) return null;
    if (pr.state !== "open") return { look: { pr: pr.state, head: pr.head, state: "none", failing: [] }, pr };
    const checks = await d.host<{ state: CiLook["state"]; failing: CheckFailure[] }>("gh.ship", { do: "checks", repo: w.repo, number: w.pr }).catch(() => null);
    if (!checks) return null;
    if (!defaults.has(w.repo)) defaults.set(w.repo, (await d.host<{ branch: string }>("gh.ship", { do: "default", repo: w.repo }).catch(() => ({ branch: "" }))).branch);
    return { look: { pr: "open", head: pr.head, state: checks.state, failing: checks.failing }, pr };
  }

  async function tickWatch(w: CiWatch, s: CiSettings, now: number): Promise<void> {
    if (w.state === "fixing") return fixEnded(w, s, now);
    const got = await lookAt(w);
    if (!got) return;
    const { look, pr } = got;
    const may = mayTouch({ ...pr, defaultBranch: defaults.get(w.repo) ?? "" }, w.origin, s, pr.author);
    const act = ciNext(w, look, s, now);
    if (!may.ok && (act.kind === "rerun" || act.kind === "fix")) return void (await ci.put(ciMoved(w, "gave-up", now, { note: may.why, head: look.head, failing: look.failing.map((f) => f.name) })));
    switch (act.kind) {
      case "wait":
        return;
      case "closed":
        return void (await ci.put(ciMoved(w, "closed", now)));
      case "green":
        if (w.state === "watching" || w.state === "fixed" || w.state === "flaky") return w.tries ? void (await ci.put({ ...w, tries: 0 })) : undefined;
        return void (await ci.put(ciMoved(w, "watching", now, { tries: 0, head: look.head })));
      case "flaky":
        return void (await ci.put(ciMoved(w, "flaky", now, { tries: 0, head: look.head })));
      case "fixed":
        return void (await ci.put(ciMoved(w, "fixed", now, { tries: 0, head: look.head })));
      case "rerun": {
        for (const run of act.runIds.slice(0, 4)) await d.host("gh.ship", { do: "rerun", repo: w.repo, run }).catch(() => null);
        return void (await ci.put(ciMoved(w, "rerunning", now, { reran: [...w.reran, look.head].slice(-20), head: look.head, failing: look.failing.map((f) => f.name) })));
      }
      case "give-up":
        return giveUp(w, look, act.why, now);
      case "fix":
        return startFix(w, look, act.try, s, now);
    }
  }

  /** The failing jobs' logs, trimmed, and the session told to reproduce, fix and run it again. */
  async function startFix(w: CiWatch, look: CiLook, tryN: number, s: CiSettings, now: number): Promise<void> {
    const read = await Promise.all(
      look.failing.slice(0, 2).map(async (f) => {
        const raw = f.runId ? ((await d.host<{ log: string }>("gh.ship", { do: "log", repo: w.repo, run: f.runId, ...(f.jobId ? { job: f.jobId } : {}) }).catch(() => ({ log: "" }))).log ?? "") : "";
        return { name: f.name, ...(f.link ? { link: f.link } : {}), log: trimCiLog(raw), command: failingCommand(raw) };
      }),
    );
    let sid = w.sid;
    let tool = w.tool;
    const me = owner();
    if (sid) {
      const st = await d.store.state(sid).catch(() => null);
      const run = st ? runOf(st, MAIN_LANE).status : "idle";
      if (run === "running" || run === "paused" || run === "waiting_for_human") return;
    } else {
      const ready = await d.readyTools().catch(() => [] as EngineTool[]);
      tool = (s.tool !== "auto" && ready.includes(s.tool) ? s.tool : undefined) ?? ready[0];
      if (!tool) return giveUp(w, look, "No coding tool is ready on this computer to fix it.", now);
      const folder = (await d.host<{ folder: { path: string } | null }>("repo.local", { repo: w.repo }).catch(() => null))?.folder?.path;
      if (!folder) return giveUp(w, look, `${w.repo} isn't cloned on this computer, so Friday couldn't reproduce it.`, now);
      sid = randomBytes(6).toString("base64url");
      await d.store.create(sid, `CI fix: #${w.pr} ${w.title ?? ""}`.trim().slice(0, 120), me, { webSearch: false, controlMode: "ask", mcp: true, pr: { url: w.url, repo: w.repo, number: w.pr, title: (w.title ?? "").slice(0, 200), head: w.branch, ...(w.base ? { base: w.base } : {}) } }, d.workspaceId);
      await d.store.append(sid, { id: me.id, name: me.name, kind: "human" }, { type: "engine.expected", tool, hostId: me.id, hostName: me.name });
      try {
        await d.startTool(sid, me, { tool, cwd: folder, mode: "full", copy: true, project: w.repo, aside: w.branch });
      } catch (e) {
        return giveUp(w, look, `${ENGINE_NAMES[tool]} couldn't start: ${(e as Error).message.slice(0, 200)}`, now);
      }
    }
    const said = await d.core.handle(sid, me, { type: "instruct", text: ciBrief({ ...w, tries: tryN }, read, s.tries) });
    if (!said.ok) return;
    const seq = (await d.store.state(sid)).lastSeq;
    await ci.put(ciMoved(w, "fixing", now, { sid, ...(sid !== w.sid ? { invite: d.invite(sid) } : {}), ...(tool ? { tool } : {}), tries: tryN, attempts: [...w.attempts, now].slice(-20), log: read[0]?.log ?? "", failing: look.failing.map((f) => f.name), head: look.head, fixSeq: seq }));
    d.wake(sid, MAIN_LANE);
  }

  /** The fix's run ended: its change committed and pushed to the pull request's branch, and the comment; or said it couldn't. */
  async function fixEnded(w: CiWatch, s: CiSettings, now: number): Promise<void> {
    if (!w.sid) return;
    const [state, events] = await Promise.all([d.store.state(w.sid), d.store.events(w.sid)]);
    const run = runOf(state, MAIN_LANE).status;
    if (run === "running" || run === "paused" || run === "waiting_for_human" || state.pendingInstructions.length) return;
    const since = w.fixSeq ?? 0;
    const end = events.findLast((e) => onMain(e) && e.seq > since && e.body.type === "run.ended" && !e.body.cut);
    if (!end || end.body.type !== "run.ended") return;
    const look: CiLook = { pr: "open", head: w.head ?? "", state: "failing", failing: (w.failing ?? []).map((name) => ({ name })) };
    const diff = events.findLast((e) => onMain(e) && e.seq > since && e.body.type === "agent.diff" && e.body.files.length > 0);
    const said = events.findLast((e) => onMain(e) && e.seq > since && e.body.type === "agent.message" && !!e.body.text.trim());
    const words = said?.body.type === "agent.message" ? said.body.text : "";
    // Nothing new from the agent on this try: another try while it has them, else said plainly.
    const nothing = async () => {
      if (w.tries < s.tries) return void (await ci.put(ciMoved(w, "watching", now, { note: "The agent changed nothing on that try." })));
      return giveUp(w, look, words.trim() ? `The agent couldn't fix it: ${words.trim().split("\n")[0]!.slice(0, 300)}` : "The agent changed nothing.", now);
    };
    if (!diff || diff.body.type !== "agent.diff") return nothing();
    const on = await branchOf(w.sid);
    const may = mayTouch({ branch: on, base: w.base, defaultBranch: defaults.get(w.repo) ?? "" }, "friday", s, "");
    if (on !== w.branch || !may.ok) return giveUp(w, look, on !== w.branch ? `The copy is on ${on || "no branch"}, not ${w.branch}, so Friday didn't push.` : may.ok ? "" : may.why, now);
    const files = state.diffs[MAIN_LANE]?.files ?? diff.body.files;
    const message = `Fix CI: ${(w.failing?.[0] ?? "failing check").slice(0, 60)}`;
    const c = asJson((await d.openFolder(w.sid, { op: "commit", message, only: commitPaths(files, state.diffs[MAIN_LANE]?.more) }, MAIN_LANE)).output);
    const sha = String(c?.sha ?? "");
    // A copy's change set runs from where it was made: files an earlier fix committed are still in it, with nothing new to commit.
    if (!sha && /nothing to commit|aren't in the folder/i.test(String(c?.error ?? ""))) return nothing();
    if (!sha) return giveUp(w, look, `Friday couldn't commit the fix: ${String(c?.error ?? "no answer")}`, now);
    const p = asJson((await d.openFolder(w.sid, { op: "publish", message, pr: false, approved: true, auto: true, approvedBy: d.me().id } as RepoCall, MAIN_LANE)).output);
    if (!p?.pushed) return giveUp(w, look, `Friday committed the fix but couldn't push it: ${String(p?.error ?? "no answer")}`, now);
    await say(w.sid, { type: "folder.committed", sha, branch: w.branch, message, files: files.length, pushed: true });
    const body = ciFixComment({ failing: w.failing ?? [], error: firstError(w.log ?? ""), why: words.replace(/^[\s>*_-]*local re-?run:.*$/im, "").trim(), files: files.map((f) => ({ path: f.path, add: f.additions, del: f.deletions })), sha, rerun: localRerun(words), ...(w.tool ? { tool: w.tool } : {}), tries: w.tries });
    await d.host("gh.prAct", { do: "reply", repo: w.repo, pr: w.pr, body }).catch(() => null);
    await ci.put(ciMoved(w, "pushed", now, { pushed: sha, head: sha, reran: [...w.reran, sha].slice(-20) }));
  }

  async function giveUp(w: CiWatch, look: CiLook, why: string, now: number): Promise<void> {
    const failing = look.failing.length ? look.failing.map((f) => f.name) : (w.failing ?? []);
    await d.host("gh.prAct", { do: "reply", repo: w.repo, pr: w.pr, body: ciGiveUpComment({ failing, why, log: w.log ?? "", tries: w.tries }) }).catch(() => null);
    await ci.put(ciMoved(w, "gave-up", now, { note: why, head: look.head || w.head, failing }));
  }

  /** The person's own open pull requests in the linked repositories, watched too when they turned that on. */
  let lastMine = 0;
  async function findMine(now: number): Promise<void> {
    if (now - lastMine < 5 * 60_000) return;
    lastMine = now;
    const repos = new Set([...(await d.repos().catch(() => [] as string[])), ...(await tickets.list()).flatMap((t) => (t.repo ? [t.repo] : []))]);
    for (const repo of repos) {
      const got = await d.host<{ prs: { number: number; title: string; url: string; branch: string; base: string; fork: boolean; author: string }[] }>("gh.ship", { do: "mine", repo }).catch(() => null);
      for (const pr of got?.prs ?? []) if (!pr.fork && pr.branch !== pr.base) await watch({ repo, pr: pr.number, url: pr.url, branch: pr.branch, base: pr.base, title: pr.title, origin: "mine" });
    }
  }

  // ── The loop ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  let busy = false;
  async function tick(now = Date.now()): Promise<void> {
    if (busy || !d.computerHere()) return;
    busy = true;
    try {
      for (const j of await tickets.list()) await tickTicket(j, now).catch((e) => console.error("[tickets]", j.id, e));
      const s = await ci.settings();
      if (!s.on) return;
      if (s.scope === "mine") await findMine(now).catch((e) => console.error("[ci fixer] mine", e));
      for (const w of await ci.list()) {
        if (w.state === "closed" || (w.origin === "mine" && s.scope !== "mine")) continue;
        await tickWatch(w, s, now).catch((e) => console.error("[ci fixer]", w.id, e));
      }
    } finally {
      busy = false;
    }
  }
  let soon: ReturnType<typeof setTimeout> | null = null;
  /** A ticket's or a fix's session moved: looked at a moment later rather than at the next tick. */
  function hear(sid: string, ev: SessionEvent): void {
    if (!(ev.body.type === "run.ended" || ev.body.type === "proof.verdict" || ev.body.type === "run.started") || !onMain(ev)) return;
    void (async () => {
      if (!(await tickets.ofSession(sid)) && !(await ci.ofSession(sid))) return;
      if (soon) clearTimeout(soon);
      soon = setTimeout(() => void tick().catch(() => {}), 3000);
      soon.unref?.();
    })().catch(() => {});
  }

  /** What waits on the person: a ticket that stopped, a pull request whose CI Friday couldn't fix. */
  const needs = {
    asks: async () => {
      const out: { id: string; kind: "ticket" | "ci"; title: string; text: string; detail: string; at: number; sid?: string; url?: string }[] = [];
      for (const j of await tickets.list()) if (j.stage === "needs") out.push({ id: `t~${j.id}`, kind: "ticket", title: j.ref.key, text: `${j.ref.key} ${j.title}: ${j.note ?? "it stopped"}`, detail: "Try again tells the agent to carry on; or open the session.", at: j.stageAt, ...(j.sid ? { sid: j.sid } : {}), ...(j.ref.url ? { url: j.ref.url } : {}) });
      for (const w of await ci.list()) if (w.state === "gave-up") out.push({ id: `c~${w.id}`, kind: "ci", title: `${w.repo} #${w.pr}`, text: `CI is red on ${w.repo} #${w.pr} and Friday couldn't fix it.${w.note ? ` ${w.note}` : ""}`, detail: (w.log ?? "").split("\n").slice(-12).join("\n"), at: w.stateAt, ...(w.sid ? { sid: w.sid } : {}), url: w.url });
      return out;
    },
    answer: async (id: string, ok: boolean) => {
      if (id.startsWith("t~")) return ok ? retry(id.slice(2)) : close(id.slice(2));
      const w = await ci.get(id.slice(2));
      if (!w) throw new Error("That pull request isn't watched any more.");
      // Try again: a fresh streak on the same commit; Leave it: watched quietly until the commit changes.
      return ci.put(ok ? ciMoved(w, "watching", Date.now(), { tries: 0, note: "" }) : ciMoved(w, "closed", Date.now()));
    },
  };

  async function view() {
    const [settings, ciSettings, list, watches] = await Promise.all([tickets.settings(), ci.settings(), tickets.list(), ci.list()]);
    return { settings, ci: ciSettings, tickets: list.slice(0, 40), watches: watches.slice(0, 40), linear: !!d.linear };
  }

  return {
    tickets,
    ci,
    create,
    start,
    merge,
    askChanges,
    close,
    retry,
    fromIssueComment,
    watch,
    tick,
    hear,
    needs,
    view,
    saveTicketSettings: async (input: Record<string, unknown>) => tickets.saveSettings(cleanTicketSettings(input, await tickets.settings())),
    saveCiSettings: async (input: Record<string, unknown>) => ci.saveSettings(cleanCiSettings(input, await ci.settings())),
    /** A session's ticket and its pull request's CI, for its strip. */
    ofSession: async (sid: string) => {
      const t = await tickets.ofSession(sid);
      const w = t?.prUrl ? await ci.get(`${t.repo || repoOfPr(t.prUrl)}#${t.prNumber}`) : await ci.ofSession(sid);
      return { ticket: t, watch: w, ...(t?.prUrl ? { line: readyLine(t) } : {}) };
    },
  };
}

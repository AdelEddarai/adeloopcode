import type { Redis } from "ioredis";
import { autoChecks, toWorkflow } from "./auto-flow-model.js";
import type { Automation, AutomationRun, AutomationStore, RunStatus } from "./automations.js";
import type { SessionStore } from "./session/store.js";
import { TeamWorkflows, type Place } from "./team-workflows.js";
import type { Workflow, WorkflowRun } from "./team-workflow-model.js";
import type { TeammateStore } from "./teammates.js";

/**
 * Coding-tool automations with more than one step, run as crew workflows are (team-workflows.ts), in the run's own session
 * (auto-flow-model.ts has the shapes; Arun, 2026-12-07). The automation starts the session and an agent for each tool, way of
 * working, model and folder its steps name (app.ts runAutomation); from there the crew engine runs it unchanged: a board per stage
 * posted as Friday from the session's first agent, checks that pass the work on or send it back, your OK, fix steps and wires.
 *
 * What differs is only where things are: the workflow is the automation (toWorkflow), its run's place is the run's own session and
 * the agents started there, its ready check speaks of coding tools, a step's work isn't reviewed by another agent (its checks are
 * the review), and each change to the run is mirrored onto the automation's own run, which the Automations page lists.
 *
 * One per workspace, its records apart from the crew's (`<prefix>autoflow:<ws>:teammates:…`).
 */

export interface AutoFlowDeps {
  redis: Redis;
  prefix: string;
  ws: string;
  automations: AutomationStore;
  store: Pick<SessionStore, "state" | "events" | "append">;
  /** Hands out what is ready on a session's board (AgentMesh.dispatch). */
  dispatch: (sid: string) => Promise<unknown>;
  /** A run ended (done, failed or stopped), once: its owner told, as a one-step run's are. */
  ended?: (a: Automation, run: AutomationRun) => Promise<void>;
  log?: (what: string, e: unknown) => void;
  changed?: () => void;
}

/** A run's status as the Automations page has it. */
const STATUS: Record<WorkflowRun["status"], RunStatus> = { running: "running", waiting: "running", skipped: "skipped", done: "done", failed: "failed", stopped: "stopped", asking: "asking" };

/** One process's locks, for the engine's one-at-a-time per key (TeammateStore.locked). */
function lockOnly(): Pick<TeammateStore, "locked" | "list" | "rooms" | "room" | "sessions" | "team"> {
  const held = new Map<string, Promise<unknown>>();
  return {
    async locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const before = held.get(key) ?? Promise.resolve();
      const run = before.then(fn, fn);
      const tail = run.catch(() => {});
      held.set(key, tail);
      try {
        return await run;
      } finally {
        if (held.get(key) === tail) held.delete(key);
      }
    },
    list: async () => [],
    rooms: async () => [],
    room: async () => null,
    sessions: async () => [],
    team: async () => null,
  };
}

/**
 * The agents started for a run, found for each step as the workflow now stands: its own (same tool, way of working, model and
 * folder), else the one with the same tool, model and folder in another way of working (a run from the phone, where Full access
 * asks first; or the step's access changed while it ran), else the same tool's.
 */
export function lanesFor(started: Record<string, string>, mates: string[]): Record<string, string> {
  const out = { ...started };
  const keys = Object.keys(started);
  for (const m of mates) {
    if (!m || out[m]) continue;
    const [tool, , model, ...rest] = m.split("|");
    const folder = rest.join("|");
    const near = keys.find((k) => ((t, _mode, mo, ...f) => t === tool && mo === model && f.join("|") === folder)(...(k.split("|") as [string, string, string, ...string[]]))) ?? keys.find((k) => k.split("|")[0] === tool);
    if (near) out[m] = started[near]!;
  }
  return out;
}

export class AutoFlows extends TeamWorkflows {
  constructor(private a: AutoFlowDeps) {
    super({
      redis: a.redis,
      prefix: `${a.prefix}autoflow:${a.ws}:`,
      teammates: lockOnly() as unknown as TeammateStore,
      store: a.store,
      teamSid: async () => {
        throw new Error("A coding-tool automation runs in its own session.");
      },
      dispatch: a.dispatch,
      log: a.log,
      changed: a.changed,
    });
  }

  /** Its agents in a run's session, by the step key each was started for (laneKey). */
  static lanesKey = (prefix: string, sid: string) => `${prefix}autoflow-lanes:${sid}`;
  private lanesKey = (sid: string) => AutoFlows.lanesKey(this.a.prefix, sid);

  override async list(): Promise<Workflow[]> {
    return (await this.a.automations.list(this.a.ws)).filter((x) => (x.steps?.length ?? 0) > 1).map(toWorkflow);
  }

  override async get(id: string): Promise<Workflow | null> {
    const x = await this.a.automations.get(this.a.ws, id);
    return x && (x.steps?.length ?? 0) > 1 ? toWorkflow(x) : null;
  }

  /**
   * A run of `x`, in `sid` where its agents were started (`lanes`, by step key, the session's first agent first): posted as its
   * first stage's board, the automation's own run (`run`) following it. `input`: what started it, already fenced if untrusted.
   */
  async begin(x: Automation, run: AutomationRun, sid: string, lanes: Record<string, string>, input: string): Promise<void> {
    await this.a.redis.set(this.lanesKey(sid), JSON.stringify(lanes), "EX", 14 * 86_400);
    const w = toWorkflow(x);
    const text = input.trim().slice(0, 8000);
    const r: WorkflowRun = { id: run.id, at: run.at, trigger: run.trigger, status: "running", room: w.room, roomName: "the run's session", sid, steps: [], stage: 0, ...(text ? { input: text, carry: text } : {}) };
    await this.addRun(w.id, r);
    await this.post(w, r);
  }

  protected override async place(room: string, w?: Workflow, run?: WorkflowRun): Promise<Place | null> {
    if (!run?.sid) return null;
    const raw = await this.a.redis.get(this.lanesKey(run.sid));
    if (!raw) return null;
    return { room, sid: run.sid, name: "the run's session", lanes: lanesFor(JSON.parse(raw) as Record<string, string>, w?.steps.map((s) => s.mate) ?? []) };
  }

  protected override async unready(w: Workflow): Promise<string | null> {
    const x = await this.a.automations.get(this.a.ws, w.id);
    if (!x?.steps) return "Its steps are gone";
    const when = x.when.kind === "github" ? { kind: x.when.kind, repo: x.when.repo } : x.when.kind === "schedule" ? { kind: x.when.kind, schedule: x.when.schedule } : { kind: x.when.kind };
    return autoChecks({ name: x.name, when, steps: x.steps }).find((c) => c.level === "fix")?.text ?? null;
  }

  /** No other agent reviews a step's work: the workflow's own checks are its review. */
  protected override tasksFor(...args: Parameters<TeamWorkflows["tasksFor"]>): ReturnType<TeamWorkflows["tasksFor"]> {
    return super.tasksFor(...args).map((t) => ({ ...t, noReview: true as const }));
  }

  /** Its agents share one copy of each folder: there are no teammates' branches to merge. */
  protected override prLine(): string {
    return "Land it: put the work on a new branch, run the full tests and fix what fails, commit, push the branch and open one pull request with gh pr create for the person to review. Don't merge it, push to the default branch or deploy.";
  }

  protected override byOf(w: Workflow): { id: string; name: string } | undefined {
    return (w as Workflow & { owner?: { id: string; name: string } }).owner;
  }

  /** Only its own runs' sessions; nothing in them starts another automation's workflow (those have their own triggers). */
  protected override async ours(sid: string): Promise<boolean> {
    return (await this.a.redis.exists(this.lanesKey(sid))) === 1;
  }

  protected override async watches(): Promise<boolean> {
    return false;
  }

  /** The automation's own run kept as the workflow's stands; its end told once. */
  protected override async runChanged(id: string, r: WorkflowRun): Promise<void> {
    const status = STATUS[r.status];
    const flow = { steps: r.steps, stage: r.stage, asking: r.asking, result: r.result, tries: r.tries, carry: r.carry?.slice(0, 4000) };
    const run = await this.a.automations.updateRun(this.a.ws, id, r.id, { status, note: r.note ?? "", ended: r.ended, flow, ...(r.sid ? { sid: r.sid } : {}) });
    if (!run || !r.ended || (status !== "done" && status !== "failed" && status !== "stopped")) return;
    if ((await this.a.redis.set(`${this.a.prefix}autoflow-told:${r.id}:${r.ended}`, "1", "EX", 7 * 86_400, "NX")) !== "OK") return;
    const x = await this.a.automations.get(this.a.ws, id);
    if (x) await this.a.ended?.(x, run).catch((e) => this.a.log?.("[autoflows] told", e));
  }
}

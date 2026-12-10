import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRightIcon, BellRingIcon, LayoutGridIcon, BotIcon, BugIcon, UsersIcon, CalendarIcon, CheckIcon, ChevronDownIcon, CircleAlertIcon, XIcon, ClockIcon, CopyIcon, FolderOpenIcon, GitPullRequestIcon, PlayIcon, PlusIcon, ShieldIcon, Trash2Icon, WebhookIcon, WrenchIcon, ZapIcon, type LucideIcon } from "lucide-react";
import type { AgentSchedule, AgentView } from "../agents.js";
import type { Automation, AutomationRun, GithubEvent } from "../automations.js";
import { ENGINE_NAMES, type EngineMode, type EngineTool } from "../types.js";
import { api } from "./api.js";
import { Builder, Chip as DayChip, CrewWorkflowRow, Field, useCrewWorkflows, useNames, type Draft as FlowDraft, type FlowKit } from "./TeamWorkflows.js";
import { AutoDoors, WhoMark as WeekWhoMark, type WeekItem, type WeekSched, type WeekWho } from "./AutoWeek.js";
import { refreshTeam, useTeamNow } from "./Teammates.js";
import { ifNotOf, LEAD, packSteps, WORKFLOW_TEMPLATES, type WorkflowLayout, type WorkflowRun, type WorkflowStep, type WorkflowView } from "../team-workflow-model.js";
import { AUTO_FLOW_TEMPLATES, autoChecks, autoFromTemplate, ONE_STEP, type AutoStep } from "../auto-flow-model.js";
import type { BoardStatus } from "../session/projection.js";
import type { Doer } from "./workflow-canvas-bits.js";
import { WorkflowAsks, type WorkflowAsk } from "./WorkflowAsks.js";
import { WorkspaceCard } from "./Workspace.js";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { holdLeave } from "./leave-guard.js";
import { isLocal } from "./edition.js";
import { EngineMark, FridayMark, GitHubMark } from "./BrandMarks.js";
import { useMachine } from "./local.js";
import type { Identity, RecentSession } from "./storage.js";
import { TaskMark, type TaskMarkState } from "./TaskMark.js";
import { relTime, useConfirm, type Confirmation } from "./ui.js";
import { PreflightEditor, RunsList, RUN_WORD, runMark, TemplateGallery, templateIcon, onWindows, type DraftPreflight } from "./AutoPreflight.js";
import { CODING_TEMPLATES, templatePreflight, type CodingTemplate } from "../automation-templates.js";
import "./auto-flow.css";
import "./automations.css";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/dass";
import { PageTabs, Tip } from "@/components/dass/page-bits";
import { Button as KitButton, NumberInput, TagInput } from "@/components/affect";

/**
 * Automations (Arun, 2026-10-23: "get rid of the agents tab page and replace it with automations, this will for the coding
 * tools and stuff in sessions we need to make this very advanced but very easy to understand and use").
 *
 * Each one reads as a sentence: when something happens, who does it (a coding tool, a team led by one, or Friday with a
 * saved agent), where, what it is told, and what then. Templates start the common ones in a press; every run is a session of
 * its own, listed under the automation with the way into it. The server keeps and runs them (automations.ts).
 */

type View = Omit<Automation, "when"> & {
  when: Automation["when"] | { kind: "webhook"; url?: string };
  says: { when: string; who: string };
  mine: boolean;
  /** Paused because its owner left the workspace: this person, an admin, may hand it on or delete it. */
  mayHand?: boolean;
  runs: AutomationRun[];
  today: number;
  /** Watching GitHub: when it last looked, and what stopped it ("" when it worked). */
  look?: { at: number; note: string } | null;
};
type Draft = {
  name: string;
  on: boolean;
  when: { kind: "schedule"; schedule: AgentSchedule } | { kind: "webhook"; url?: string } | { kind: "session"; sessionId: string; sessionTitle: string; on: "finished" | "failed" } | { kind: "manual" } | GithubWhen;
  who: { tool: EngineTool | "friday"; team: EngineTool[]; mode: EngineMode; model: string; agentId: string };
  folder: string;
  copy: boolean;
  does: string;
  then: { pr: boolean; notify: boolean };
  limits: { perDay: number; offline: "wait" | "skip" };
  preflight: DraftPreflight;
  /** Its steps, when it has been saved as a workflow (auto-flow-model.ts); one made before reads as one step. */
  steps?: AutoStep[];
  layout?: WorkflowLayout;
  ask?: string;
};

const TZ = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS = [1, 2, 3, 4, 5];

type GithubWhen = { kind: "github"; repo: string; event: GithubEvent; label: string };
const GITHUB_WORD: Record<GithubEvent, string> = { issue: "A new issue", pr: "Someone opens a pull request", ci: "A check fails on the default branch" };
const github = (event: GithubEvent, label = ""): GithubWhen => ({ kind: "github", repo: "", event, label });

const blank = (): Draft => ({
  name: "",
  on: true,
  when: { kind: "manual" },
  who: { tool: "claude", team: [], mode: "full", model: "", agentId: "" },
  folder: "",
  copy: true,
  does: "",
  then: { pr: false, notify: true },
  limits: { perDay: 10, offline: "wait" },
  preflight: null,
});

/** A coding template as a draft to look over (automation-templates.ts): its preflight in this computer's shell, a repository to name. */
const fromTemplate = (t: CodingTemplate): Partial<Draft> => ({
  name: t.name,
  when: t.when.kind === "github" ? github(t.when.event, t.when.label) : { kind: "schedule", schedule: { every: t.when.every, at: t.when.at, days: t.when.days, tz: TZ } },
  who: { tool: t.who.tool, team: [], mode: t.who.mode, model: "", agentId: "" },
  does: t.does,
  then: { ...t.then },
  limits: { ...t.limits },
  preflight: templatePreflight(t.preflight, onWindows()),
});


const MODE_WORD: Record<EngineMode, string> = { full: "Full access", edits: "Edits, asks first for commands", plan: "Plan only, changes nothing" };

function toDraft(a: View): Draft {
  const { name, on, who, folder, copy, does, then, limits } = a;
  const when: Draft["when"] = a.when.kind === "webhook" ? { kind: "webhook", ...("url" in a.when && a.when.url ? { url: a.when.url } : {}) } : (a.when as Draft["when"]);
  return { name, on, when, who: { ...who }, folder, copy, does, then: { ...then }, limits: { ...limits }, preflight: a.preflight ?? null, ...(a.steps?.length ? { steps: a.steps } : {}), ...(a.layout ? { layout: a.layout } : {}), ...(a.ask ? { ask: a.ask } : {}) };
}

export function AutomationsPage({
  identity,
  agents,
  recents,
  onOpen,
  onSavedAgents,
  onWorkflow,
}: {
  identity: Identity;
  agents: AgentView[];
  recents: RecentSession[];
  onOpen: (sid: string, invite: string) => void;
  /** The saved agents' own page: what "Who" can pick from. */
  onSavedAgents: () => void;
  /**
   * The crew's workflows in the same list (TeamWorkflows.tsx), each opened in its builder: its id, or null for a new one (the "Why
   * Crew" plan, 2026-11-13: one list of automations, each saying who runs it, a crew mate or a coding tool).
   */
  onWorkflow?: (id: string | null) => void;
}) {
  const [list, setList] = useState<View[] | null>(null);
  const [failed, setFailed] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  // "New automation → From a template": the six coding templates (automation-templates.ts).
  const [gallery, setGallery] = useState(false);
  const [ask, confirmUI] = useConfirm();
  const [busy, setBusy] = useState("");
  const wf = useCrewWorkflows(identity, !!onWorkflow);
  const teamNow = useTeamNow();
  // The crew is read here too: opened before anything else asked for it, the crew door said "Make a mate first" over a real crew.
  useEffect(() => {
    if (onWorkflow && !teamNow) void refreshTeam(identity);
  }, [identity, onWorkflow, teamNow]);
  const machine = useMachine(identity).state;

  const load = useCallback(async () => {
    try {
      const got = await api<{ automations: View[] }>(identity, "/api/automations");
      setList(got.automations.sort((a, b) => b.created - a.created));
      setFailed("");
    } catch (e) {
      setFailed((e as Error).message);
    }
  }, [identity]);
  useEffect(() => {
    void load();
    // A run's state moves on its own (running, then done): read again now and then while the page is open and in sight.
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const runNow = async (a: View) => {
    setBusy(a.id);
    try {
      const { run } = await api<{ run: AutomationRun }>(identity, `/api/automations/${a.id}/run`, { method: "POST", body: "{}" });
      await load();
      if (run.sid && run.invite) onOpen(run.sid, run.invite);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const setOn = async (a: View, on: boolean) => {
    setList((l) => l?.map((x) => (x.id === a.id ? { ...x, on } : x)) ?? l);
    await api(identity, `/api/automations/${a.id}`, { method: "PATCH", body: JSON.stringify({ on }) }).catch((e) => setFailed((e as Error).message));
    void load();
  };

  // An automation whose owner left the workspace (offboard.ts), paused: an admin hands it to someone here, or deletes it. The
  // hosted service's only: the open-source edition has no workspace to leave, so none is ever paused there.
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const anyToHand = !!list?.some((a) => a.mayHand);
  useEffect(() => {
    if (!anyToHand) return;
    void api<{ members: { accountId: string; name: string }[] }>(identity, "/api/workspace/members").then((r) => setPeople(r.members.map((m) => ({ id: m.accountId, name: m.name }))), () => {});
  }, [anyToHand, identity]);
  const handOn = async (a: View, to: string) => {
    setBusy(a.id);
    try {
      await api(identity, `/api/automations/${a.id}/hand`, { method: "POST", body: JSON.stringify({ to }) });
      await load();
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const removeOthers = (a: View) =>
    ask({
      title: `Delete ${a.name}?`,
      body: `It was ${a.paused?.person.name ?? a.ownerName}'s. The sessions its runs started stay where they are.`,
      action: "Delete automation",
      onConfirm: async () => {
        await api(identity, `/api/automations/${a.id}`, { method: "DELETE" });
        await load();
      },
    });

  // The sidebar's Automations, pressed while an automation is open, is the way back to the list.
  useEffect(() => {
    const again = (e: Event) => (e as CustomEvent).detail === "automations" && (setEditing(null), setGallery(false));
    addEventListener("friday:same-page", again);
    return () => removeEventListener("friday:same-page", again);
  }, []);

  if (editing)
    return (
      <>
      {/* The confirm the editor's Delete asks, shown with the editor: it showed only on the list, so Delete seemed to do nothing
          and its question came up later, back on the list (2026-10-27 audit). */}
      {confirmUI}
      <CodeBuilder
        identity={identity}
        agents={agents}
        recents={recents}
        id={editing.id}
        initial={editing.draft}
        view={list?.find((a) => a.id === editing.id) ?? null}
        onOpen={onOpen}
        onSavedAgents={onSavedAgents}
        ask={ask}
        onClose={() => (setEditing(null), void load())}
        onSaved={(v) => (setList((l) => [v, ...(l ?? []).filter((x) => x.id !== v.id)]), setEditing((e) => (e && e.id === v.id ? e : { id: v.id, draft: toDraft(v) })))}
        onRan={() => void load()}
      />
      </>
    );

  const start = (draft: Partial<Draft>) => (setGallery(false), setEditing({ id: null, draft: { ...blank(), ...Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== undefined)) } }));
  if (gallery) return <TemplateGallery onUse={(t) => start(fromTemplate(t))} onBlank={() => start({})} onBack={() => setGallery(false)} />;

  // The week ahead (AutoWeek.tsx): every automation, crew workflow and crew mate's routine that runs on a schedule, by who runs it.
  const crewSeeds = (teamNow?.teammates ?? []).map((m) => ({ seed: m.look ?? m.name, name: m.name }));
  const lead = teamNow?.teammates.find((m) => m.lane === teamNow?.lead);
  const seedOf = (id: string) => ((m) => (m ? (m.look ?? m.name) : null))(id === LEAD ? lead : teamNow?.teammates.find((m) => m.id === id));
  const asSched = (s: { every: string; at: string; days: number[]; tz?: string; hours?: number }): WeekSched => ({ every: s.every as WeekSched["every"], at: s.at || "09:00", days: s.days ?? [], ...(s.hours ? { hours: s.hours } : {}), ...(s.tz ? { tz: s.tz } : {}) });
  const weekItems: WeekItem[] = [
    ...(list ?? []).flatMap((a): WeekItem[] =>
      a.on && a.when.kind === "schedule" ? [{ key: `a:${a.id}`, name: a.name, kind: "Automation", who: a.who.tool === "friday" ? { kind: "mate", seed: "Friday", name: "Friday" } : { kind: "tool", tool: a.who.tool }, sched: asSched(a.when.schedule), open: () => setEditing({ id: a.id, draft: toDraft(a) }) }] : [],
    ),
    ...(onWorkflow ? (wf.list ?? []) : []).flatMap((w): WeekItem[] => {
      if (!w.on || w.trigger.kind !== "schedule") return [];
      const seeds = [...new Set(w.steps.map((s) => seedOf(s.mate)).filter((x): x is string => !!x))];
      return [{ key: `w:${w.id}`, name: w.name, kind: "Crew workflow", who: { kind: "crew", seeds: seeds.length ? seeds : crewSeeds.slice(0, 2).map((m) => m.seed), name: "The crew" }, sched: asSched(w.trigger.schedule), open: () => onWorkflow!(w.id) }];
    }),
    ...(isLocal() ? (teamNow?.teammates ?? []) : []).flatMap((m) => (m.checkins ?? []).filter((c) => !c.off).map((c): WeekItem => ({ key: `r:${m.id}:${c.id}`, name: c.name || c.text.split("\n")[0]!.slice(0, 60), kind: `${m.name}'s routine`, who: { kind: "mate", seed: m.look ?? m.name, name: m.name }, sched: asSched(c) }))),
  ];
  const codeAsks = (list ?? []).flatMap((a) => asksOf(a, a.runs));
  const toolsHere = (machine.tools ?? []).filter((t) => !!t.path).map((t) => t.tool);
  const exTool: WeekWho = { kind: "tool", tool: toolsHere[0] ?? "claude" };

  return (
    <div className="page conns-page automations-page px-6! max-[640px]:px-4!">
      <div className="page-inner">
        {confirmUI}
        {onWorkflow && wf.dialogs}
        <PageHeader
          title="Automations"
          actions={
            <>
              {/* Saved agents are the product's (Agent Studio): the open-source edition's automations run your coding tools. */}
              {!isLocal() && (
                <Tip label="Instructions you saved once, to pick under Who">
                  <Button variant="outline" size="sm" className="h-8 border-[var(--border)] bg-[var(--bg)] px-3 text-[13px] shadow-none" onClick={onSavedAgents}>
                    Saved agents
                  </Button>
                </Tip>
              )}
              {/* Every way in from the one button: a coding tool from scratch or from a template, or the crew. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" className="h-8 px-3 text-[13px]">
                    <PlusIcon /> New automation
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="auto-new-menu">
                  <DropdownMenuItem onSelect={() => start({})}>
                    <ZapIcon />
                    <span className="auto-new-text">
                      <span>A coding tool</span>
                      <span className="auto-new-sub">On a schedule, GitHub, a webhook or another agent finishing. Each run is a session.</span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setGallery(true)}>
                    <LayoutGridIcon />
                    <span className="auto-new-text">
                      <span>From a template</span>
                      <span className="auto-new-sub">Six common ones, each with a preflight so it only runs when there's work.</span>
                    </span>
                  </DropdownMenuItem>
                  {onWorkflow && (
                    <DropdownMenuItem onSelect={() => onWorkflow(null)}>
                      <UsersIcon />
                      <span className="auto-new-text">
                        <span>Your crew</span>
                        <span className="auto-new-sub">Crew mates in steps that hand on to each other. Each run is a board in a room.</span>
                      </span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
        {(failed || (onWorkflow && wf.failed)) && (
          <p role="alert" className="mb-4 rounded-lg border border-[var(--border)] px-3 py-2 text-[13px] text-[var(--red)]">
            {failed || wf.failed}
          </p>
        )}
        {/* A crew workflow's run waiting for your OK, answered here as on its builder. */}
        {onWorkflow && <WorkflowAsks identity={identity} onAnswered={() => void wf.load()} />}
        {/* Coding-tool automations' runs waiting for your OK, answered here as the crew's are. */}
        {codeAsks.length > 0 && <WorkflowAsks identity={identity} asks={codeAsks} onAnswered={() => void load()} />}

        {list === null ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 rounded-xl" />
            ))}
          </div>
        ) : isLocal() ? (
          <>
            <AutoDoors crew={crewSeeds} tools={toolsHere} crewCount={(wf.list?.length ?? 0) + weekItems.filter((i) => i.key.startsWith("r:")).length} toolCount={list.length} onTool={() => start({})} {...(onWorkflow ? { onCrew: () => onWorkflow(null) } : {})} />
            {(list.length > 0 || !!wf.list?.length) && (
              <section className="mb-8" aria-labelledby="auto-list">
                <h2 id="auto-list" className="auto-label">
                  On autopilot
                </h2>
                {/* Cards, not full-width rows (Arun, 2026-11-16: "design this into a card instead of being a full width row"). */}
                <ul className="auto-cards" aria-label="Your automations">
                  {list.map((a) => (
                    <Row key={a.id} a={a} busy={busy === a.id} onEdit={() => setEditing({ id: a.id, draft: toDraft(a) })} onRun={() => void runNow(a)} onToggle={(on) => void setOn(a, on)} onOpen={onOpen} />
                  ))}
                  {onWorkflow && wf.list?.map((w) => <CrewWorkflowRow key={w.id} w={w} wf={wf} onEdit={() => onWorkflow(w.id)} />)}
                </ul>
              </section>
            )}
          </>
        ) : list.length === 0 && !wf.list?.length ? (
          <Intro onStart={() => start({})} />
        ) : (
          <ul className="grid gap-2" aria-label="Your automations">
            {list.map((a) => (
              <Row
                key={a.id}
                a={a}
                busy={busy === a.id}
                onEdit={() => setEditing({ id: a.id, draft: toDraft(a) })}
                onRun={() => void runNow(a)}
                onToggle={(on) => void setOn(a, on)}
                onOpen={onOpen}
                handTo={a.mayHand ? (to) => void handOn(a, to) : undefined}
                onDelete={a.mayHand ? () => removeOthers(a) : undefined}
                people={people}
              />
            ))}
            {onWorkflow && wf.list?.map((w) => <CrewWorkflowRow key={w.id} w={w} wf={wf} onEdit={() => onWorkflow(w.id)} />)}
          </ul>
        )}

        <section className={isLocal() ? "" : "mt-8"} aria-labelledby="auto-templates">
          <h2 id="auto-templates" className="auto-label">
            {list?.length ? "Add another from a template" : "Start with one of these"}
          </h2>
          {/* In the open-source edition, by who runs them: the crew's workflows beside the coding tools' own. */}
          {isLocal() && onWorkflow ? (
            <div className="aw-starters">
              <div className="aw-starters-col">
                <h3>For your crew</h3>
                <div className="auto-tpls">
                  {WORKFLOW_TEMPLATES.map((t) => (
                    <button key={t.id} type="button" className="auto-tpl group" onClick={() => onWorkflow(`tpl:${t.id}`)}>
                      <span className="auto-tile aw-tpl-faces">
                        <WeekWhoMark who={{ kind: "crew", seeds: (crewSeeds.length ? crewSeeds : [{ seed: "Sage" }, { seed: "Nova" }]).slice(0, 2).map((m) => m.seed), name: "" }} size={15} />
                      </span>
                      <span className="auto-tpl-text">
                        <span className="auto-tpl-title">{t.name}</span>
                        <span className="auto-tpl-blurb">{t.blurb}</span>
                      </span>
                      <WhenChip when={t.trigger.kind === "schedule" ? { kind: "schedule", schedule: t.trigger.schedule } : { kind: "manual" }} />
                      <span className="auto-use">
                        Use <ArrowRightIcon className="size-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="aw-starters-col">
                <h3>For a coding tool</h3>
                <div className="auto-tpls">
                  {CODING_TEMPLATES.map((t) => {
                    const made = fromTemplate(t);
                    return (
                      <button key={t.id} type="button" className="auto-tpl group" onClick={() => start(made)}>
                        <span className="auto-tile">
                          <WeekWhoMark who={{ ...exTool, tool: t.who.tool }} size={16} />
                        </span>
                        <span className="auto-tpl-text">
                          <span className="auto-tpl-title">{t.title}</span>
                          <span className="auto-tpl-blurb">{t.lines.does}</span>
                        </span>
                        <WhenChip when={made.when ?? { kind: "manual" }} />
                        <span className="auto-use">
                          Use <ArrowRightIcon className="size-3.5" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
          <>
          {/* Templates are rows, not a grid of cards (DIRECTION.md §9.9): what it does, when it runs in meta, and "Use" on hover. */}
          <div className="auto-tpls">
            {CODING_TEMPLATES.map((t) => {
              const made = fromTemplate(t);
              const Icon = templateIcon(t);
              return (
                <button key={t.id} type="button" className="auto-tpl group" onClick={() => start(made)}>
                  <span className="auto-tile">
                    <Icon className="size-4" />
                  </span>
                  <span className="auto-tpl-text">
                    <span className="auto-tpl-title">{t.title}</span>
                    <span className="auto-tpl-blurb">{t.lines.does}</span>
                  </span>
                  <WhenChip when={made.when ?? { kind: "manual" }} />
                  <span className="auto-use">
                    Use <ArrowRightIcon className="size-3.5" />
                  </span>
                </button>
              );
            })}
            <button type="button" className="auto-tpl auto-blank" onClick={() => start({})}>
              <span className="auto-tile">
                <PlusIcon className="size-4" />
              </span>
              <span className="auto-tpl-text">
                <span className="auto-tpl-title">Start from scratch</span>
                <span className="auto-tpl-blurb">Your own trigger, tool and instructions.</span>
              </span>
            </button>
          </div>
          </>
          )}
        </section>
      </div>
    </div>
  );
}

/** What starts it, as a small chip in its colour: a schedule amber, a webhook blue, a session violet, Run now grey. */
function WhenChip({ when }: { when: Draft["when"] | View["when"] }) {
  const s = when.kind === "schedule" ? when.schedule : null;
  const [Icon, tone, word] =
    when.kind === "schedule"
      ? [ClockIcon, "--st-queued", s!.every === "hourly" ? "Every hour" : s!.every === "daily" ? `Daily ${s!.at}` : s!.days.join() === WEEKDAYS.join() ? `Weekdays ${s!.at}` : `${s!.days.map((d) => DAYS[d]).join(", ")} ${s!.at}`]
      : when.kind === "webhook"
        ? [WebhookIcon, "--st-working", "Webhook"]
        : when.kind === "session"
          ? [ZapIcon, "--st-review", when.on === "failed" ? "When an agent fails" : "When an agent finishes"]
          : when.kind === "github"
            ? [when.event === "pr" ? GitPullRequestIcon : when.event === "ci" ? WrenchIcon : BugIcon, "--st-working", when.event === "pr" ? "New PR" : when.event === "ci" ? "Check fails" : when.label ? `Issue “${when.label}”` : "New issue"]
            : [PlayIcon, "--text-muted", "Run now"];
  return (
    <span className="auto-when" style={{ "--tone": `var(${tone})` } as React.CSSProperties}>
      <Icon className="size-3" />
      {word}
    </span>
  );
}

/** Before there are any: what an automation is, drawn as the sentence it reads as, and the way to make one. */
function Intro({ onStart }: { onStart: () => void }) {
  const steps: { label: string; text: string; icon: LucideIcon; tone: string }[] = [
    { label: "When", text: "Every weekday at 9:00", icon: ClockIcon, tone: "--st-queued" },
    { label: "Who", text: "Claude Code, with Codex", icon: ZapIcon, tone: "--st-working" },
    { label: "Does", text: "Sweep the open bugs", icon: BugIcon, tone: "--st-review" },
    { label: "Then", text: "Opens a pull request", icon: GitPullRequestIcon, tone: "--st-done" },
  ];
  return (
    <div className="auto-intro">
      <div className="flex min-w-0 flex-col justify-center gap-3">
        <h2 className="text-[20px] leading-tight font-semibold tracking-[-0.01em]">Put your coding tools on autopilot</h2>
        <p className="max-w-[420px] text-[14px] leading-relaxed text-[var(--text-muted)]">
          Say when it runs, which coding tool does it and what it's told. Each run opens a session of its own, so you can see what it did and step in.
        </p>
      </div>
      <ol className="auto-steps" aria-label="An example">
        {steps.map((st) => (
          <li key={st.label} style={{ "--tone": `var(${st.tone})` } as React.CSSProperties}>
            <span className="auto-tile">
              <st.icon className="size-3.5" />
            </span>
            <span className="w-12 shrink-0 text-[12px] font-medium text-[var(--text-muted)]">{st.label}</span>
            <span className="truncate text-[13px]">{st.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function WhoMark({ tool, size = 15 }: { tool: EngineTool | "friday"; size?: number }) {
  return tool === "friday" ? <FridayMark size={size} /> : <EngineMark tool={tool} size={size} />;
}

/** What starts a run, as an icon: the trigger choice's and the When step's node (the polish mock's calendar, mark, hook and bot). */
function whenIcon(kind: Draft["when"]["kind"], size: number) {
  if (kind === "github") return <GitHubMark size={size} />;
  const Icon = kind === "schedule" ? CalendarIcon : kind === "webhook" ? WebhookIcon : kind === "session" ? BotIcon : PlayIcon;
  return <Icon style={{ width: size, height: size }} />;
}

/** Why an automation's owner is no longer in the workspace, after their name. */
const PAUSED_WHY: Record<NonNullable<Automation["paused"]>["why"], string> = { removed: "was removed from the workspace", left: "left the workspace", deleted: "deleted their account" };

function Row({
  a,
  busy,
  onEdit,
  onRun,
  onToggle,
  onOpen,
  handTo,
  onDelete,
  people = [],
}: {
  a: View;
  busy: boolean;
  onEdit: () => void;
  onRun: () => void;
  onToggle: (on: boolean) => void;
  onOpen: (sid: string, invite: string) => void;
  handTo?: (to: string) => void;
  onDelete?: () => void;
  people?: { id: string; name: string }[];
}) {
  const last = a.runs[0];
  const tools = [...new Set((a.steps ?? []).filter((s) => s.kind !== "approve" && s.mate).map((s) => s.mate as EngineTool | "friday"))];
  return (
    // An automation that is off reads dimmed, its controls not: a paused one's Hand to and Delete are what an admin is there for.
    // min-w-0: in the list's grid a long line used to widen the row past a phone's screen and push those controls off it.
    <li className="auto-row min-w-0">
      <span className={cn("auto-row-mark relative grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--hover)]", tools.length > 1 && "aw-tpl-faces", !a.on && "opacity-70")}>
        {/* A workflow's first two tools, overlapped as a template's faces are; one tool, its mark. */}
        {tools.length > 1 ? (
          <span className="aw-stack">
            {tools.slice(0, 2).map((t) => (
              <span key={t}>
                <WhoMark tool={t} size={13} />
              </span>
            ))}
          </span>
        ) : (
          <WhoMark tool={a.who.tool} />
        )}
      </span>
      <button type="button" className={cn("auto-row-text min-w-0 flex-1 text-left focus-visible:outline-none", !a.on && "opacity-70")} onClick={onEdit} aria-label={`Edit ${a.name}`}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[14px] font-medium">{a.name}</span>
          <WhenChip when={a.when} />
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-[var(--text-muted)]">
          {/* What starts it is the chip above; this line is who does it, and where. */}
          {a.says.who}
          {a.who.tool !== "friday" ? ` · ${a.folder ? a.folder.split(/[\\/]/).filter(Boolean).at(-1) : "a folder of its own"}` : ""}
          {a.mine ? "" : ` · ${a.ownerName}'s`}
        </span>
        {/* Why it is off, when its owner is no longer in the workspace (offboard.ts). */}
        {a.paused && (
          <span className="mt-0.5 block truncate text-[12px] text-[var(--text-muted)]" title={`Paused · ${a.paused.person.name} ${PAUSED_WHY[a.paused.why]}`}>
            Paused · {a.paused.person.name} {PAUSED_WHY[a.paused.why]}
          </span>
        )}
      </button>
      {last && (
        <button
          type="button"
          className="auto-row-last hidden shrink-0 items-center gap-1.5 text-[12px] text-[var(--text-muted)] hover:text-[var(--ink)] sm:flex"
          disabled={!last.sid || !last.invite}
          onClick={() => last.sid && last.invite && onOpen(last.sid, last.invite)}
          title={last.note || RUN_WORD[last.status]}
        >
          <TaskMark state={runMark(last.status)} />
          {RUN_WORD[last.status]} · {relTime(last.at)}
        </button>
      )}
      <span className="auto-row-acts">
      {handTo && (
        <Select value="" onValueChange={(to) => to && handTo(to)} disabled={busy}>
          <SelectTrigger size="sm" className="h-8 w-auto shrink-0 gap-1 text-[13px]" aria-label={`Hand ${a.name} to someone`}>
            <SelectValue placeholder="Hand to…" />
          </SelectTrigger>
          <SelectContent align="end">
            {people.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {onDelete && (
        <Tip label="Delete it">
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${a.name}`} disabled={busy} onClick={onDelete}>
            <Trash2Icon />
          </Button>
        </Tip>
      )}
      {a.mine && (
        <>
          <Tip label="Run it now">
            <Button variant="ghost" size="icon-sm" aria-label={`Run ${a.name} now`} disabled={busy} onClick={onRun}>
              <PlayIcon />
            </Button>
          </Tip>
          <Switch checked={a.on} onCheckedChange={onToggle} aria-label={a.on ? `Pause ${a.name}` : `Turn ${a.name} on`} />
        </>
      )}
      </span>
    </li>
  );
}


/** The command GitHub's look names to fix it, from the server's words ("… (gh auth login)."), and what to say beside it. */
function ghFix(note: string): { text: string; command: string | null } {
  const m = /^(.*?)\s*\((gh [^)]+)\)\.?$/.exec(note);
  if (!m) return { text: note, command: null };
  return { text: m[2] === "gh auth login" ? "gh isn't signed in on this computer." : `${m[1]}.`, command: m[2]! };
}
/** What only new ones start, said under the GitHub line. */
const GITHUB_NEW: Record<GithubEvent, string> = { issue: "issues", pr: "pull requests", ci: "failed checks" };

/**
 * The editor's prompt with {{event}} drawn as a token: a highlight layer under a see-through textarea, the same font, size and
 * wrapping, so the text stays one plain string you type in (a textarea can't hold a chip), and the token sits where the words are.
 */
function PromptField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const layer = useRef<HTMLDivElement>(null);
  return (
    <div className="af-prompt">
      <div ref={layer} className="af-prompt-layer" aria-hidden>
        {value.split(/(\{\{event\}\})/).map((part, i) => (part === "{{event}}" ? <span key={i} className="af-tok">{part}</span> : part))}
        {/* A last empty line keeps its height, as the textarea's does. */}
        {"\u200b"}
      </div>
      <textarea
        className="af-prompt-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => layer.current && (layer.current.scrollTop = e.currentTarget.scrollTop)}
        placeholder={placeholder}
        aria-label="What it does"
        rows={4}
        maxLength={8000}
        spellCheck={false}
      />
    </div>
  );
}

/**
 * Where an automation works: the same chooser as the message box's folder button, your repos and folders, search and Browse
 * (Arun, 2026-11-16: "add support for like the folder thing we have like repos, folders, etc"), in place of a path typed in a
 * box. Nothing picked is a project folder of its own, kept between runs (Arun, 2026-12-05: storage).
 */
function WherePick({ identity, tool, folder, onFolder }: { identity: Identity; tool: EngineTool; folder: string; onFolder: (folder: string) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const name = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
  return (
    <span className={cn("auto-where", !folder && "new")}>
      <button ref={btn} type="button" className="auto-where-btn" aria-expanded={open} aria-label={folder ? `Works in ${name}, choose another folder` : "Its own folder, choose a folder"} title={folder || undefined} onClick={() => setOpen((o) => !o)}>
        <FolderOpenIcon className="size-[15px] shrink-0 text-[var(--ink-3)]" />
        <span className="auto-where-name">{folder ? name : "Its own folder"}</span>
        {folder && <span className="auto-where-sub">{folder}</span>}
        <ChevronDownIcon className="size-3.5 shrink-0 text-[var(--ink-3)]" />
      </button>
      {folder && (
        <Tip label="No folder: one of its own">
          <Button variant="ghost" size="icon-sm" aria-label="Remove this folder" onClick={() => onFolder("")}>
            <XIcon />
          </Button>
        </Tip>
      )}
      {open && (
        <WorkspaceCard
          identity={identity}
          tool={tool}
          trigger={btn.current}
          prefer="below"
          only="repos"
          onPick={(p) => {
            if (p?.folder) onFolder(p.folder.path);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

// ── the builder: a coding-tool automation as a workflow ─────────────────

/** Its own settings beside its steps, kept in the builder's draft (TeamWorkflows.tsx Draft `code`). */
type Code = { when: Draft["when"]; preflight: DraftPreflight; copy: boolean; offline: "wait" | "skip"; team: EngineTool[]; agentId: string };
const codeOf = (d: FlowDraft): Code => d.code as Code;
const uid = () => Math.random().toString(36).slice(2, 10);
const MODE_SHORT: Record<EngineMode, string> = { full: "Full access", edits: "Asks first", plan: "Plan only" };
const toolWord = (t: string) => (t === "friday" ? "Friday" : (ENGINE_NAMES[t as EngineTool] ?? t));
const baseName = (f: string) => f.split(/[\\/]/).filter(Boolean).at(-1) ?? f;

/** An automation as the builder draws it: its steps (an old one's who, folder and instructions as its one step), its trigger and the rest kept beside. */
function flowDraftOf(d: Draft): FlowDraft {
  const steps: AutoStep[] = d.steps?.length ? d.steps : [{ id: ONE_STEP, mate: d.who.tool, mode: d.who.mode, ...(d.who.model ? { model: d.who.model } : {}), folder: d.folder, does: d.does, owns: [], col: 0 }];
  return {
    name: d.name,
    on: d.on,
    room: "run",
    trigger: { kind: "manual" },
    steps,
    outcomes: { brief: false, notify: d.then.notify, pr: d.then.pr, then: "" },
    limits: { perDay: d.limits.perDay, skipIfRunning: false },
    ask: d.ask ?? "",
    ...(d.layout ? { layout: d.layout } : {}),
    code: { when: d.when, preflight: d.preflight, copy: d.copy, offline: d.limits.offline, team: d.who.team, agentId: d.who.agentId } satisfies Code,
  };
}

/** What the server is sent: its steps, and its first step as the who, folder and instructions every reader of an automation knows. */
function inputOf(fd: FlowDraft): Record<string, unknown> {
  const c = codeOf(fd);
  const steps = packSteps(fd.steps) as AutoStep[];
  const first = steps.find((s) => s.kind !== "approve");
  const tool = (first?.mate || "claude") as EngineTool | "friday";
  return {
    name: fd.name.trim() || "Untitled automation",
    on: fd.on,
    when: c.when,
    who: { tool, team: steps.length === 1 ? c.team.filter((t) => t !== tool) : [], mode: first?.mode ?? "full", model: first?.model ?? "", agentId: tool === "friday" ? c.agentId : "" },
    folder: first?.folder ?? "",
    copy: c.copy,
    does: first?.does ?? "",
    then: { pr: fd.outcomes.pr, notify: fd.outcomes.notify },
    limits: { perDay: fd.limits.perDay, offline: c.offline },
    preflight: c.preflight,
    steps,
    layout: fd.layout ?? {},
    ask: fd.ask ?? "",
  };
}

const FLOW_STATUS: Record<AutomationRun["status"], WorkflowRun["status"]> = { starting: "running", running: "running", waiting: "waiting", done: "done", quiet: "done", failed: "failed", skipped: "skipped", stopped: "stopped", asking: "asking" };

/** A run as the canvas lights it: a workflow's steps as its board has them; one step's, that step, as its session stands. */
function flowRunOf(r: AutomationRun, steps: readonly WorkflowStep[]): WorkflowRun & { invite?: string } {
  const one = steps.length === 1 ? steps[0] : undefined;
  const status = FLOW_STATUS[r.status];
  const single = one
    ? [{ step: one.id, task: "s1", title: one.does.trim().split("\n")[0]!.slice(0, 90), name: toolWord(one.mate), lane: "", status: (status === "running" ? "claimed" : status === "done" ? "done" : status === "failed" || status === "stopped" ? "blocked" : "open") as BoardStatus }]
    : [];
  return {
    id: r.id,
    at: r.at,
    trigger: r.trigger,
    status,
    room: "run",
    roomName: "the run's session",
    ...(r.sid ? { sid: r.sid } : {}),
    ...(r.invite ? { invite: r.invite } : {}),
    steps: r.flow?.steps ?? single,
    ...(r.note ? { note: r.note } : {}),
    ...(r.ended ? { ended: r.ended } : {}),
    ...(r.flow ? { stage: r.flow.stage ?? 0, ...(r.flow.asking ? { asking: r.flow.asking } : {}), ...(r.flow.result ? { result: r.flow.result } : {}), ...(r.flow.carry ? { carry: r.flow.carry } : {}) } : {}),
  };
}

function flowViewOf(a: View, runs = a.runs): WorkflowView & { code: Code } {
  const fd = flowDraftOf(toDraft(a));
  return { ...fd, code: codeOf(fd), id: a.id, created: a.created, updated: a.updated ?? a.created, says: { trigger: a.says.when }, runs: runs.map((r) => flowRunOf(r, fd.steps)), today: a.today, next: null };
}

/** Its runs waiting for your OK, as the crew's are asked (WorkflowAsks.tsx), answered at its own address. */
function asksOf(a: Pick<View, "id" | "name" | "steps" | "who" | "folder" | "does">, runs: AutomationRun[]): WorkflowAsk[] {
  const steps = packSteps(a.steps ?? []);
  return runs.flatMap((r): WorkflowAsk[] => {
    const at = r.flow?.asking;
    if (r.status !== "asking" || !at) return [];
    const g = steps.find((s) => s.id === at.step);
    const back = g ? ifNotOf(g) : undefined;
    return [{ id: a.id, name: a.name, run: r.id, step: at.step, n: steps.findIndex((s) => s.id === at.step) + 1, ask: at.ask, since: at.since, carry: r.flow?.carry ?? "", ...(r.sid ? { sid: r.sid } : {}), roomName: "", ifNot: back ? "back" : "stop", ...(back ? { backTo: steps.findIndex((s) => s.id === back) + 1 } : {}), url: `/api/automations/${a.id}/runs/${r.id}/answer` }];
  });
}

/** What starts it, said on its card: the title, the line under it, its key detail, and its limits. */
function whenSaid(c: Code, ask: string, perDay: number, hookUrl?: string): { title: string; sub: string; strip: string } {
  const w = c.when;
  if (w.kind === "schedule") {
    const s = w.schedule;
    const days = [...s.days].sort();
    const when = s.every === "hourly" ? "Every hour" : s.every === "daily" || days.length === 7 ? "Every day" : days.join() === WEEKDAYS.join() ? "Every weekday" : days.map((x) => DAYS[x]).join(", ") || "On no days yet";
    return { title: s.every === "hourly" ? when : `${when} at ${s.at}`, sub: "On a schedule", strip: `${when}${s.every === "hourly" ? "" : ` ${s.at}`} · ${s.tz.replace(/_/g, " ")}` };
  }
  if (w.kind === "github") return { title: GITHUB_WORD[w.event], sub: "On GitHub", strip: `${w.repo || "owner/repository"}${w.event === "issue" && w.label ? ` · labelled ${w.label}` : ""}` };
  if (w.kind === "webhook") {
    let path = "POST · its address once saved";
    try {
      if (hookUrl) path = `POST ${new URL(hookUrl).pathname}`;
    } catch {
      // Its address as saved is shown in its settings.
    }
    return { title: "When its webhook is called", sub: "From CI, GitHub or a script", strip: path };
  }
  if (w.kind === "session") return { title: w.on === "failed" ? "When an agent fails" : "When an agent finishes", sub: "In another session", strip: w.sessionTitle || "Pick a session" };
  return { title: "When you run it", sub: `Up to ${perDay} a day`, strip: ask.trim() ? `Asks: ${ask.trim()}` : "Run now" };
}

/** The When choices, in the old sentence's order: each with its icon. */
const WHEN_KINDS: [Draft["when"]["kind"], string][] = [
  ["schedule", "On a schedule"],
  ["github", "Something happens on GitHub"],
  ["webhook", "A webhook is called"],
  ["session", "An agent finishes"],
  ["manual", "Only Run now"],
];

/**
 * A coding-tool automation in the crew's workflow builder (Arun, 2026-12-07: "can we make the coding tool automation into a workflow
 * thing like the crew mate automation workflow thing as well"): the same canvas, cards, checks, OKs and runs (TeamWorkflows.tsx
 * Builder), a coding tool on each step with its folder, way of working and model, and what starts it, its preflight and limits in
 * the trigger's settings. One made before steps opens as its one step, and saved so, runs as it always did.
 */
function CodeBuilder({
  identity,
  agents,
  recents,
  id,
  initial,
  view,
  ask,
  onOpen,
  onSavedAgents,
  onClose,
  onSaved,
  onRan,
}: {
  identity: Identity;
  agents: AgentView[];
  recents: RecentSession[];
  id: string | null;
  initial: Draft;
  view: View | null;
  ask: (c: Confirmation) => void;
  onOpen: (sid: string, invite: string) => void;
  onSavedAgents: () => void;
  onClose: () => void;
  onSaved: (v: View) => void;
  onRan: () => void;
}) {
  const names = useNames(null);
  const machine = useMachine(identity).state;
  // The coding tools on this computer first; the rest can still be picked, for a computer that has them (not here, on your own).
  const installed = useMemo(() => machine.tools.filter((t) => t.path).map((t) => t.tool), [machine.tools]);
  const tools = useMemo(() => {
    const all: EngineTool[] = (Object.keys(ENGINE_NAMES) as EngineTool[]).filter((t) => t !== "acp");
    return [...installed.filter((t) => all.includes(t)), ...all.filter((t) => !installed.includes(t))];
  }, [installed]);
  const offered = isLocal() && installed.length ? tools.filter((t) => installed.includes(t)) : tools;
  // Its runs, read often while one goes, so its cards light as it moves; its GitHub look with them.
  const [runs, setRuns] = useState<AutomationRun[]>(view?.runs ?? []);
  const [look, setLook] = useState<View["look"]>(view?.look ?? null);
  const going = runs.some((r) => ["starting", "running", "waiting", "asking"].includes(r.status));
  const read = useCallback(async () => {
    if (!id) return [];
    const r = await api<{ runs: AutomationRun[]; look?: View["look"] }>(identity, `/api/automations/${id}/runs`);
    setRuns(r.runs);
    if (r.look !== undefined) setLook(r.look);
    return r.runs;
  }, [id, identity]);
  useEffect(() => {
    if (!id) return;
    void read().catch(() => {});
    const t = setInterval(() => document.visibilityState === "visible" && void read().catch(() => {}), going ? 1500 : 10_000);
    return () => clearInterval(t);
  }, [id, read, going]);
  const flowView = useMemo(() => (view ? flowViewOf(view, runs) : null), [view, runs]);
  const hookUrl = view?.when.kind === "webhook" && "url" in view.when ? view.when.url : undefined;

  const kit = useMemo((): FlowKit => {
    const stepsOfView = () => (view ? flowDraftOf(toDraft(view)).steps : []);
    const doers: Doer[] = [
      ...offered.map((t) => ({ id: t, name: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={16} />, ...(installed.length && !installed.includes(t) ? { sub: "Not on this computer" } : {}) })),
      ...(!isLocal() ? [{ id: "friday", name: "Friday", mark: <FridayMark size={16} />, sub: "In the cloud, alone" }] : []),
    ];
    return {
      noun: "automation",
      checker: offered.find((t) => t !== offered[0]) ?? offered[0] ?? "claude",
      canvas: {
        doers,
        doersTitle: "Coding tools",
        stepSub: "A coding tool does part of the work",
        triggers: [
          { k: "manual", icon: PlayIcon, name: "Run now" },
          { k: "schedule", icon: ClockIcon, name: "Schedule" },
          { k: "github", icon: GitPullRequestIcon, name: "GitHub" },
          { k: "webhook", icon: WebhookIcon, name: "Webhook" },
          { k: "session", icon: BotIcon, name: "An agent finishes" },
        ],
        outcomes: [...(!isLocal() ? [{ k: "notify" as const, icon: BellRingIcon, name: "Tell me" }] : []), { k: "pr" as const, icon: GitPullRequestIcon, name: "One pull request" }],
      },
      doer: (s) => {
        if (!s.mate) return null;
        const a = s as AutoStep;
        return { name: toolWord(s.mate), mark: (size) => <WhoMark tool={s.mate as EngineTool | "friday"} size={size} />, line: s.mate === "friday" ? "In the cloud" : `${MODE_SHORT[a.mode ?? "full"]} · ${a.folder ? baseName(a.folder) : "its own folder"}` };
      },
      trigger: (d) => {
        const c = codeOf(d);
        const said = whenSaid(c, d.ask ?? "", d.limits.perDay, hookUrl);
        return {
          kind: c.when.kind,
          icon: whenIcon(c.when.kind, 16),
          ...said,
          chips: [`Up to ${d.limits.perDay} a day`, ...(c.preflight ? ["Preflight first"] : []), c.offline === "skip" ? "Skips if the computer's off" : "Waits for the computer"],
        };
      },
      pickTrigger: (k, d) => ({ code: { ...codeOf(d), when: whenOf(k as Draft["when"]["kind"], recents, runs) } }),
      outcomes: (d) => [...(d.outcomes.notify && !isLocal() ? [[BellRingIcon, "Tells you"] as [LucideIcon, string]] : []), ...(d.outcomes.pr ? [[GitPullRequestIcon, "One pull request"] as [LucideIcon, string]] : [])],
      triggerForm: (d, set) => <CodeTriggerForm identity={identity} id={id} d={d} set={set} recents={recents} runs={runs} look={look} onLook={setLook} hookUrl={hookUrl} />,
      outcomesForm: (d, set) => (
        <>
          <label className="wf-switch-row">
            <span>
              <span className="wf-switch-title">Open one pull request</span>
              <span className="wf-field-hint">{d.steps.length > 1 ? "Once the last step is done, the first tool commits the work on a new branch and opens one pull request for you to review." : "When it's done and the change works, it commits on a new branch and opens a pull request for you to review."}</span>
            </span>
            <Switch checked={d.outcomes.pr} onCheckedChange={(pr) => set({ outcomes: { ...d.outcomes, pr } })} aria-label="Open a pull request" />
          </label>
          {/* Told through the product's own channels: the open-source edition has none, and its runs show on the page. */}
          {!isLocal() && (
            <label className="wf-switch-row">
              <span>
                <span className="wf-switch-title">Tell me when a run ends</span>
                <span className="wf-field-hint">Where your notifications go, done or not.</span>
              </span>
              <Switch checked={d.outcomes.notify} onCheckedChange={(notify) => set({ outcomes: { ...d.outcomes, notify } })} aria-label="Tell me" />
            </label>
          )}
        </>
      ),
      stepWho: (s, setStep, check, d, set) => <ToolFields identity={identity} s={s as AutoStep} check={check} d={d} set={set} setStep={setStep} tools={tools} installed={installed} agents={agents} onSavedAgents={onSavedAgents} />,
      stepDoes: (s, setStep) => <PromptField value={s.does} onChange={(does) => setStep(s.id, { does })} placeholder={s.kind === "check" ? "The tests pass and the change does what was asked." : "Fix whatever made the build fail, and run the tests again."} />,
      checks: (d) => {
        const c = codeOf(d);
        const when = c.when.kind === "github" ? { kind: "github" as const, repo: c.when.repo } : c.when.kind === "schedule" ? { kind: "schedule" as const, schedule: c.when.schedule } : { kind: c.when.kind };
        const out = autoChecks({ name: d.name, when, steps: d.steps as AutoStep[] }, { installed, local: isLocal() });
        if (c.when.kind === "session" && !c.when.sessionId) out.unshift({ level: "fix", text: "Pick the session whose agent starts it", on: "trigger" });
        if (c.preflight && !(c.preflight.kind === "words" ? c.preflight.text : c.preflight.script).trim()) out.unshift({ level: "fix", text: c.preflight.kind === "words" ? "Say when the preflight lets a run start, or turn it off" : "Write the preflight script, or turn it off", on: "trigger" });
        if (d.steps.some((s) => s.mate === "friday" && s.kind !== "approve") && !d.steps.some((s) => (s as AutoStep).does.trim()) && !c.agentId) out.push({ level: "fix", text: "Say what Friday does", on: d.steps[0]!.id });
        return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "fix" ? -1 : 1));
      },
      templates: [
        ...AUTO_FLOW_TEMPLATES.map((t) => ({ id: t.id, name: t.name, blurb: t.blurb, steps: autoFromTemplate(t, installed, uid), draft: (): Partial<FlowDraft> => ({ steps: autoFromTemplate(t, installed, uid), outcomes: { brief: false, notify: true, pr: t.pr, then: "" }, ask: t.ask ?? "", layout: {} }) })),
        ...CODING_TEMPLATES.map((t) => {
          const made = flowDraftOf({ ...blank(), ...fromTemplate(t) });
          return { id: t.id, name: t.title, blurb: t.lines.does, steps: made.steps, draft: (): Partial<FlowDraft> => ({ ...made, name: t.name, layout: {} }) };
        }),
      ],
      save: async (d, at) => {
        // Said here, as the server would say it: a GitHub trigger watches nothing without its repository.
        const w = codeOf(d).when;
        if (w.kind === "github" && !w.repo.trim()) throw new Error("Say which GitHub repository it watches, as owner/name (or paste its link).");
        const body = JSON.stringify(inputOf(d));
        const got = at ? await api<{ automation: View }>(identity, `/api/automations/${at}`, { method: "PATCH", body }) : await api<{ automation: View }>(identity, "/api/automations", { method: "POST", body });
        onSaved(got.automation);
        return flowViewOf(got.automation);
      },
      run: async (at, input) => {
        const { run } = await api<{ run: AutomationRun }>(identity, `/api/automations/${at}/run`, { method: "POST", body: JSON.stringify(input ? { event: input } : {}) });
        setRuns((l) => [run, ...l.filter((x) => x.id !== run.id)]);
        onRan();
        return flowRunOf(run, stepsOfView());
      },
      remove: async (at) => void (await api(identity, `/api/automations/${at}`, { method: "DELETE" })),
      runs: async () => (await read()).map((r) => flowRunOf(r, stepsOfView())),
      // Tried again from the stage it stopped at: the automation's own run, as the engine left it, read back.
      retry: async (at, run) => {
        const { run: w } = await api<{ run: WorkflowRun }>(identity, `/api/automations/${at}/runs/${run}/retry`, { method: "POST", body: "{}" });
        const mine = (await read()).find((r) => r.id === run);
        return mine ? flowRunOf(mine, stepsOfView()) : w;
      },
      openRun: (r) => {
        const invite = (r as { invite?: string }).invite;
        if (r.sid && invite) onOpen(r.sid, invite);
      },
      asks: () => (view ? asksOf(view, runs) : []),
      runsPanel: (close) => (
        <RunsList
          runs={runs}
          mine={view?.mine ?? true}
          onOpen={(sid, invite) => (close(), onOpen(sid, invite))}
          onRetry={async (r) => {
            if (!id) return;
            await api(identity, `/api/automations/${id}/runs/${r.id}/retry`, { method: "POST", body: "{}" });
            await read();
          }}
        />
      ),
    };
  }, [identity, id, view, runs, look, installed, tools, offered, agents, recents, hookUrl, onOpen, onSaved, onRan, onSavedAgents, read]); // eslint-disable-line react-hooks/exhaustive-deps

  return <Builder key={id ?? "new"} kit={kit} identity={identity} team={null} names={names} id={id} initial={flowDraftOf(initial)} view={flowView} fresh={!id} others={[]} ask={ask} onBack={onClose} onSaved={() => {}} onRan={() => void read().then(onRan, onRan)} onDeleted={onClose} />;
}

/** A trigger of a kind, as it starts out: weekday mornings, a new issue, a session of yours that isn't one of its own runs. */
function whenOf(k: Draft["when"]["kind"], recents: RecentSession[], runs: AutomationRun[]): Draft["when"] {
  if (k === "schedule") return { kind: "schedule", schedule: { every: "weekly", at: "09:00", days: WEEKDAYS, tz: TZ } };
  if (k === "webhook") return { kind: "webhook" };
  if (k === "github") return github("issue");
  if (k === "session") {
    // Not one of its own runs' sessions: its end would start the next run, and that one the next, to the day's limit (2026-10-27 audit).
    const r = recents.find((x) => !runs.some((h) => h.sid === x.sid));
    return { kind: "session", sessionId: r?.sid ?? "", sessionTitle: r?.alias || r?.title || "", on: "finished" };
  }
  return { kind: "manual" };
}

/** Who does a step (or checks it), with what access and model, and where: the trigger's settings' neighbours in the step's. */
function ToolFields({ identity, s, check, d, set, setStep, tools, installed, agents, onSavedAgents }: { identity: Identity; s: AutoStep; check: boolean; d: FlowDraft; set: (c: Partial<FlowDraft>) => void; setStep: (id: string, c: Partial<AutoStep>) => void; tools: EngineTool[]; installed: EngineTool[]; agents: AgentView[]; onSavedAgents: () => void }) {
  const c = codeOf(d);
  const friday = s.mate === "friday";
  const alone = d.steps.length === 1;
  return (
    <>
      <Field label={check ? "Who checks" : "Who does it"} hint={check ? "Often another tool, in Plan so it changes nothing. It only says PASS or FAIL." : friday ? "Friday's own agent runs an automation on its own, as its one step." : undefined}>
        <Select value={s.mate || undefined} onValueChange={(v) => setStep(s.id, { mate: v, ...(v === "friday" ? { mode: undefined, model: undefined, folder: undefined } : {}) })}>
          <SelectTrigger size="sm" aria-label="Coding tool" className="h-9 w-full text-[13px]">
            <SelectValue placeholder="Pick a coding tool" />
          </SelectTrigger>
          <SelectContent position="popper" align="start" collisionPadding={8} className="max-w-[calc(100vw-16px)]">
            {tools.map((t) => (
              // The open-source edition runs on this computer only: a tool it doesn't have can't be picked (2026-10-28 QA).
              <SelectItem key={t} value={t} disabled={isLocal() && installed.length > 0 && !installed.includes(t) && t !== s.mate}>
                <EngineMark tool={t} size={14} /> {ENGINE_NAMES[t]}
                {installed.length > 0 && !installed.includes(t) ? <span className="wf-pick-role">· not on this computer</span> : null}
              </SelectItem>
            ))}
            {!isLocal() && !check && (
              <SelectItem value="friday" disabled={!alone && !friday}>
                <FridayMark size={14} /> Friday, in the cloud{!alone ? <span className="wf-pick-role">· only as the one step</span> : null}
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </Field>
      {friday ? (
        <Field label="Saved agent" hint={<button type="button" className="underline-offset-2 hover:underline" onClick={onSavedAgents}>Manage saved agents</button>}>
          <Select value={c.agentId || "none"} onValueChange={(v) => set({ code: { ...c, agentId: v === "none" ? "" : v } })}>
            <SelectTrigger size="sm" aria-label="Saved agent" className="h-9 w-full text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No saved agent</SelectItem>
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <>
          <Field label="What it may do">
            <Select value={s.mode ?? "full"} onValueChange={(v) => setStep(s.id, { mode: v as EngineMode })}>
              <SelectTrigger size="sm" aria-label="What it may do" className="h-9 w-full text-[13px]">
                {/* The icon and the value together at the start: the trigger spreads its children, which put the value in the middle. */}
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <ShieldIcon className="size-3.5 shrink-0 text-[var(--ink-3)]" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                {(["full", "edits", "plan"] as const).map((m) => (
                  <SelectItem key={m} value={m}>
                    {MODE_WORD[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Model" hint="Empty is the tool's own.">
            <Input value={s.model ?? ""} onChange={(e) => setStep(s.id, { model: e.target.value.trim() || undefined })} placeholder="Its own default" aria-label="Model" spellCheck={false} maxLength={80} className="h-9 text-[13px] md:text-[13px]" />
          </Field>
          <Field label="Where" hint={s.folder ? "Every step in this folder works in one copy of it, so each picks up where the one before left it." : "No folder: one of its own, kept between runs."}>
            <WherePick identity={identity} tool={(s.mate || "claude") as EngineTool} folder={s.folder ?? ""} onFolder={(folder) => setStep(s.id, { folder })} />
            {s.folder && (
              <label className="wf-switch-row">
                <span>
                  <span className="wf-switch-title">Work on a copy</span>
                  <span className="wf-field-hint">Your own work in the folder is left alone.</span>
                </span>
                <Switch checked={c.copy} onCheckedChange={(copy) => set({ code: { ...c, copy } })} aria-label="Work on its own copy" />
              </label>
            )}
          </Field>
        </>
      )}
    </>
  );
}

/** What starts it, its preflight and its limits: the trigger card's settings. */
function CodeTriggerForm({ identity, id, d, set, recents, runs, look, onLook, hookUrl }: { identity: Identity; id: string | null; d: FlowDraft; set: (c: Partial<FlowDraft>) => void; recents: RecentSession[]; runs: AutomationRun[]; look: View["look"]; onLook: (l: View["look"]) => void; hookUrl?: string }) {
  const c = codeOf(d);
  const w = c.when;
  const setCode = (x: Partial<Code>) => set({ code: { ...c, ...x } });
  const setWhen = (when: Draft["when"]) => setCode({ when });
  const sched = w.kind === "schedule" ? w.schedule : null;
  const setSched = (x: Partial<AgentSchedule>) => sched && setWhen({ kind: "schedule", schedule: { ...sched, ...x } });
  const [copied, setCopied] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  // Check again: the look GitHub's loop makes every two minutes, now (app.ts POST /look), so a fix shows at once.
  const checkAgain = async () => {
    if (!id) return;
    setChecking(true);
    try {
      onLook((await api<{ look: View["look"] }>(identity, `/api/automations/${id}/look`, { method: "POST", body: "{}" })).look);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const first = (packSteps(d.steps) as AutoStep[]).find((s) => s.kind !== "approve");
  const who = { tool: (first?.mate || "claude") as EngineTool | "friday", team: [] as EngineTool[], mode: first?.mode ?? "full", model: first?.model ?? "", agentId: c.agentId };
  return (
    <>
      <Field label="What starts it">
        <Select value={w.kind} onValueChange={(v) => setWhen(whenOf(v as Draft["when"]["kind"], recents, runs))}>
          <SelectTrigger size="sm" aria-label="What starts it" className="h-9 w-full text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WHEN_KINDS.map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {whenIcon(k, 14)} {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {sched && (
        <>
          <Field label="How often">
            <PageTabs<AgentSchedule["every"]>
              label="How often"
              value={sched.every}
              onChange={(v) => setSched({ every: v, ...(v === "weekly" && !sched.days.length ? { days: WEEKDAYS } : {}) })}
              options={[
                { value: "hourly", label: "Hourly" },
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "On these days" },
              ]}
            />
          </Field>
          {sched.every === "weekly" && (
            <div className="wf-days" role="group" aria-label="Days">
              {DAYS.map((day, i) => (
                <DayChip key={day} on={sched.days.includes(i)} onClick={() => setSched({ days: sched.days.includes(i) ? sched.days.filter((x) => x !== i) : [...sched.days, i].sort() })}>
                  {day}
                </DayChip>
              ))}
            </div>
          )}
          {sched.every !== "hourly" && (
            <Field label="At" hint={`In ${sched.tz}`}>
              <Input type="time" value={sched.at} onChange={(e) => e.target.value && setSched({ at: e.target.value })} aria-label="At" className="h-9 w-[140px] text-[13px] md:text-[13px]" />
            </Field>
          )}
        </>
      )}
      {w.kind === "github" && (
        <>
          <Field label="What happens">
            <Select value={w.event} onValueChange={(v) => setWhen({ ...w, event: v as GithubEvent, label: v === "issue" ? w.label : "" })}>
              <SelectTrigger size="sm" aria-label="What happens" className="h-9 w-full text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(GITHUB_WORD) as GithubEvent[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {GITHUB_WORD[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="In" hint={`${look && !look.note ? `Looked ${relTime(look.at)}. ` : ""}Checks every 2 minutes while Friday runs. Only new ${GITHUB_NEW[w.event]} start a run.`}>
            <span className="af-repo">
              <GitHubMark size={13} />
              <Input value={w.repo} onChange={(e) => setWhen({ ...w, repo: e.target.value.trim() })} placeholder="owner/repository" aria-label="Which GitHub repository" spellCheck={false} className="h-9 w-full pl-7 text-[13px] md:text-[13px]" />
            </span>
          </Field>
          {w.event === "issue" && (
            <Field label="Labelled">
              {/* The label as a tag you take off (the kit's tag input); one label, so a new one takes the old one's place. */}
              <TagInput className="af-label" aria-label="Only issues with this label" placeholder="any label" value={w.label ? [w.label] : []} onChange={(tags) => setWhen({ ...w, label: tags.at(-1) ?? "" })} />
            </Field>
          )}
          {/* What went wrong on the last look is a fix to make, in amber, with the command to copy when GitHub gave one, and Check
              again to look now rather than in two minutes; not a red line. */}
          {look?.note &&
            ((fix) => (
              <div className="af-call" role="status">
                <CircleAlertIcon aria-hidden />
                <span>{fix.text}</span>
                {fix.command && (
                  <code>
                    {fix.command}
                    <button type="button" aria-label="Copy the command" onClick={() => void navigator.clipboard.writeText(fix.command!).then(() => (setCopiedCmd(true), setTimeout(() => setCopiedCmd(false), 1500)))}>
                      {copiedCmd ? <CheckIcon /> : <CopyIcon />}
                    </button>
                  </code>
                )}
                {id && (
                  <KitButton variant="secondary" size="sm" className="af-call-again" loading={checking} onClick={() => void checkAgain()}>
                    Check again
                  </KitButton>
                )}
              </div>
            ))(ghFix(look.note))}
          {error && (
            <p role="alert" className="wf-tool-err">
              {error}
            </p>
          )}
        </>
      )}
      {w.kind === "webhook" && (
        <Field label="Its address" hint="POST anything to it, from CI, GitHub or a script: what is posted is what the first steps are told. Keep it secret: it is the key.">
          {hookUrl ? (
            <span className="flex items-center gap-1.5">
              <code className="min-w-0 flex-1 truncate rounded-md bg-[var(--hover)] px-2 py-1.5 text-[12px]">{hookUrl}</code>
              <Button variant="ghost" size="icon-sm" aria-label="Copy the webhook address" onClick={() => void navigator.clipboard.writeText(hookUrl).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </span>
          ) : (
            <span className="text-[13px] text-[var(--text-muted)]">It shows here once it's created.</span>
          )}
        </Field>
      )}
      {w.kind === "session" && (
        <>
          <Field label="When the agent">
            <Select value={w.on} onValueChange={(v) => setWhen({ ...w, on: v as "finished" | "failed" })}>
              <SelectTrigger size="sm" aria-label="When the agent" className="h-9 w-full text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="finished">Finishes</SelectItem>
                <SelectItem value="failed">Fails</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="In">
            <Select
              value={w.sessionId}
              onValueChange={(sid) => {
                const r = recents.find((x) => x.sid === sid);
                setWhen({ ...w, sessionId: sid, sessionTitle: r?.alias || r?.title || w.sessionTitle });
              }}
            >
              <SelectTrigger size="sm" aria-label="Which session" className="h-9 w-full text-[13px]">
                <SelectValue placeholder="Pick a session" />
              </SelectTrigger>
              <SelectContent position="popper" align="start" collisionPadding={8} className="max-w-[calc(100vw-16px)]">
                {w.sessionId && !recents.some((r) => r.sid === w.sessionId) && <SelectItem value={w.sessionId}>{w.sessionTitle || "That session"}</SelectItem>}
                {recents.slice(0, 30).map((r) => (
                  <SelectItem key={r.sid} value={r.sid}>
                    {r.alias || r.title || "Untitled session"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
      <Field label="Ask when you run it" hint="Optional. Run now asks you this, and the first steps get your answer.">
        <Input value={d.ask ?? ""} onChange={(e) => set({ ask: e.target.value })} placeholder="Which bug should it fix?" aria-label="Ask when you run it" maxLength={200} className="h-9 text-[13px] md:text-[13px]" />
      </Field>
      <div className="wf-insp-rule" />
      {/* A cheap check between what starts it and the session it starts (AutoPreflight.tsx): runs it skips are listed with why. */}
      <Field label="Preflight" hint="Whether a run starts a session at all.">
        <PreflightEditor identity={identity} id={id} value={c.preflight} onChange={(preflight) => setCode({ preflight })} draft={{ when: w, who, folder: first?.folder ?? "" }} />
      </Field>
      <div className="wf-insp-rule" />
      <Field label="Runs a day, at most">
        {/* The kit's number input: a step either side, typing still works, kept between 1 and 200. */}
        <NumberInput className="af-perday" size="sm" min={1} max={200} value={d.limits.perDay} onValueChange={(n) => set({ limits: { ...d.limits, perDay: Math.max(1, Math.min(200, n ?? 1)) } })} aria-label="Runs a day" />
      </Field>
      <Field label="If the computer is off">
        <Select value={c.offline} onValueChange={(v) => setCode({ offline: v as "wait" | "skip" })}>
          <SelectTrigger size="sm" aria-label="If this computer is off" className="h-9 w-full text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="wait">Wait up to 12 hours</SelectItem>
            <SelectItem value="skip">Skip that run</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </>
  );
}

import { createContext, useContext, useEffect, useState, type DragEvent, type ReactNode } from "react";
import { BellRingIcon, CheckIcon, ClockIcon, FileTextIcon, GitPullRequestIcon, HandIcon, LayoutGridIcon, MinusIcon, PlayIcon, PlusIcon, ScanIcon, ShieldCheckIcon, UsersIcon, WebhookIcon, WorkflowIcon, XIcon, ZapIcon, type LucideIcon } from "lucide-react";
import type { BoardStatus } from "../session/projection.js";
import type { StepKind, TriggerKind, WorkflowOutcomes, WorkflowRunStep } from "../team-workflow-model.js";
import type { TeammateView } from "../teammates.js";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/dass/page-bits";
import { Face } from "./Teammates.js";
import { MenuButton, type MenuItem } from "./ui.js";

/**
 * The workflow canvas's own pieces, in affectUI's Workflow Builder style rebuilt in Friday's tokens (Arun, 2026-11-30: "can we use
 * like actual UI components like affectUI for the canvas stuff like for the workflow", then "Rebuild in their style"): a node's
 * caps tag and status pill, a run's bar and time under it, the palette of what can be added (dragged onto the canvas or clicked),
 * the "+" menu on every line, and the floating toolbar. Our own code from their pictures and words, never theirs.
 */

/**
 * Who can do a step, and what can start one or follow it, when the canvas isn't the crew's: a coding-tool automation's (Automations.tsx
 * codeKit), whose steps are done by coding tools. Unset, the crew's own.
 */
export interface Doer {
  id: string;
  name: string;
  mark: ReactNode;
  sub?: string;
}
export interface CanvasKinds {
  doers: Doer[];
  /** The palette's heading over them. */
  doersTitle: string;
  /** "A step"'s line in the "+" menu. */
  stepSub: string;
  triggers: { k: string; icon: LucideIcon; name: string }[];
  outcomes: { k: keyof WorkflowOutcomes; icon: LucideIcon; name: string }[];
}
export const CanvasKindsCtx = createContext<CanvasKinds | null>(null);

/** What a card is, said in its caps tag: a crew mate's step is an AGENT, the outcomes an ACTION's green. */
export type NodeKind = "trigger" | "agent" | "check" | "ok" | "fix" | "outcomes";
const TAG: Record<NodeKind, string> = { trigger: "Trigger", agent: "Agent", check: "Check", ok: "Your OK", fix: "Fix", outcomes: "Outcomes" };

export function NodeTag({ kind, n }: { kind: NodeKind; /** Its step number, said after its kind. */ n?: number }) {
  return (
    <span className="wf-tag" data-k={kind} aria-hidden="true">
      {TAG[kind]}
      {n ? <i>{n}</i> : null}
    </span>
  );
}

export type PillTone = "ready" | "todo" | "bad" | "warn" | "run" | "pass" | "fail" | "skip" | "wait" | "ask";
export interface PillSay {
  tone: PillTone;
  text: string;
  title?: string;
}

/** A card's status: Ready, what is missing, or how it stands in a run. Changed, it swaps in with a small pop (keyed by its words). */
export function Pill({ tone, text, title }: PillSay) {
  return (
    <span className="wf-pill" data-tone={tone} title={title ?? text}>
      {tone === "run" && <span className="wf-pill-spin" aria-hidden="true" />}
      {tone === "pass" && <CheckIcon className="size-3" aria-hidden="true" />}
      {tone === "fail" && <XIcon className="size-3" aria-hidden="true" />}
      <span className="wf-pill-text">{text}</span>
    </span>
  );
}

type RunSay = Pick<WorkflowRunStep, "status" | "kind" | "verdict" | "since" | "took">;

/** How a step stands in the run shown, as its pill says it: Running, Passed, Failed, Skipped, Queued, or waiting on you. */
export function runPill(r: RunSay | null, reached: boolean): PillSay {
  if (!r) return { tone: "wait", text: reached ? "Queued" : "Not run yet" };
  const st: BoardStatus = r.status;
  if (r.kind === "approve") return st === "claimed" ? { tone: "ask", text: "Your OK" } : st === "done" ? { tone: "pass", text: "OK'd" } : st === "cancelled" ? { tone: "fail", text: "Said no" } : { tone: "wait", text: "Queued" };
  if (st === "claimed" || st === "review") return { tone: "run", text: st === "review" ? "Checking" : "Running" };
  if (st === "done") return r.kind === "check" && r.verdict && !r.verdict.pass ? { tone: "fail", text: "Failed", title: r.verdict.why ? `Didn't pass: ${r.verdict.why}` : "Didn't pass" } : { tone: "pass", text: "Passed" };
  if (st === "blocked") return { tone: "fail", text: "Failed", title: "Stuck" };
  if (st === "cancelled") return { tone: "skip", text: "Skipped" };
  return { tone: "wait", text: "Queued" };
}

/** A time a step took, as a run reads it: "0.6s", "42s", "2m 05s", "1h 02m". */
export function took(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Under a card while a run is shown: its bar (full once done, sweeping while it runs) and its time, counting up while it runs. */
export function RunFoot({ r, timed = true }: { r: RunSay | null; /** A step's: its time beside its bar (the trigger and outcomes have none). */ timed?: boolean }) {
  const going = !!r && (r.status === "claimed" || r.status === "review");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [going]);
  const ended = !!r && (r.status === "done" || r.status === "blocked" || r.status === "cancelled");
  const time = going && r.since ? took(now - r.since) : ended && r.took !== undefined ? took(r.took) : "–";
  const state = !r ? "idle" : going ? "run" : r.status === "done" ? (r.kind === "check" && r.verdict && !r.verdict.pass ? "fail" : "done") : r.status === "blocked" ? "fail" : r.status === "cancelled" ? "skip" : "idle";
  return (
    <div className="wf-foot" data-state={state}>
      <span className="wf-bar" aria-hidden="true">
        <i />
      </span>
      {timed && <span className="wf-time">{time}</span>}
    </div>
  );
}

// ── the palette ──────────────────────────────────────────────────────

/** Something the palette adds, dragged onto the canvas (as this MIME type) or clicked. */
export type PalItem = { kind: "trigger"; trigger: TriggerKind } | { kind: "step"; step: StepKind; mate?: string } | { kind: "outcome"; key: keyof WorkflowOutcomes };
export const PAL_MIME = "application/x-friday-workflow";
export const palOf = (e: DragEvent): PalItem | null => {
  try {
    const raw = e.dataTransfer.getData(PAL_MIME);
    return raw ? (JSON.parse(raw) as PalItem) : null;
  } catch {
    return null;
  }
};
export const isPalDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes(PAL_MIME);

const TRIGGERS: { k: TriggerKind; icon: LucideIcon; name: string }[] = [
  { k: "manual", icon: PlayIcon, name: "Run now" },
  { k: "schedule", icon: ClockIcon, name: "Schedule" },
  { k: "webhook", icon: WebhookIcon, name: "Webhook" },
  { k: "teammate", icon: UsersIcon, name: "A mate finishes" },
  { k: "board", icon: WorkflowIcon, name: "A board finishes" },
];
const OUTCOMES: { k: keyof WorkflowOutcomes; icon: LucideIcon; name: string }[] = [
  { k: "brief", icon: FileTextIcon, name: "A brief" },
  { k: "notify", icon: BellRingIcon, name: "Tell me" },
  { k: "pr", icon: GitPullRequestIcon, name: "One pull request" },
  { k: "then", icon: ZapIcon, name: "Start a workflow" },
];

function PalRow({ item, icon, children, sub, on, disabled, onPick }: { item: PalItem; icon: ReactNode; children: ReactNode; sub?: string; on?: boolean; disabled?: boolean; onPick: (i: PalItem) => void }) {
  return (
    <li>
      <button
        type="button"
        className={cn("wf-pal-row", on && "on")}
        disabled={disabled}
        draggable={!disabled}
        onDragStart={(e) => {
          e.dataTransfer.setData(PAL_MIME, JSON.stringify(item));
          e.dataTransfer.setData("text/plain", typeof children === "string" ? children : "");
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => onPick(item)}
      >
        <span className="wf-pal-ic">{icon}</span>
        <span className="wf-pal-name">{children}</span>
        {sub && <span className="wf-pal-sub">{sub}</span>}
        {on && <CheckIcon className="wf-pal-on size-3.5" aria-label="On" />}
      </button>
    </li>
  );
}

/**
 * What can be added, down the canvas's left (affectUI's Nodes palette): what starts it, the crew mates who can do a step, a check or
 * your OK, and what happens after. Dragged onto a "+" it goes there, onto a step's card it runs alongside it, anywhere else at the end;
 * clicked, at the end (a trigger replaces the one there, an outcome turns on).
 */
export function Palette({ mates, trigger, outcomes, full, onPick, onClose }: { mates: TeammateView[]; trigger: string; outcomes: WorkflowOutcomes; /** No more steps fit. */ full: boolean; onPick: (i: PalItem) => void; onClose: () => void }) {
  const kinds = useContext(CanvasKindsCtx);
  const triggers = kinds?.triggers ?? TRIGGERS;
  const ends = kinds?.outcomes ?? OUTCOMES;
  const doers: Doer[] = kinds?.doers ?? mates.map((m) => ({ id: m.id, name: m.name, mark: <Face seed={m.look ?? m.name} size={18} />, sub: m.role.split("\n")[0]?.slice(0, 40) }));
  return (
    <aside className="wf-pal" aria-label="Add to the workflow">
      <div className="wf-pal-head">
        <span>Add</span>
        <button type="button" className="wf-pal-x" aria-label="Hide what can be added" onClick={onClose}>
          <XIcon className="size-3.5" />
        </button>
      </div>
      <p className="wf-pal-hint">Drag onto the canvas, or click.</p>
      <div className="wf-pal-scroll">
        <h3 className="wf-pal-group" data-k="trigger">
          Triggers <span>{triggers.length}</span>
        </h3>
        <ul>
          {triggers.map((t) => (
            <PalRow key={t.k} item={{ kind: "trigger", trigger: t.k as TriggerKind }} icon={<t.icon className="size-3.5" />} on={trigger === t.k} onPick={onPick}>
              {t.name}
            </PalRow>
          ))}
        </ul>
        <h3 className="wf-pal-group" data-k="agent">
          {kinds?.doersTitle ?? "Crew mates"} <span>{doers.length}</span>
        </h3>
        <ul>
          {doers.map((m) => (
            <PalRow key={m.id} item={{ kind: "step", step: "do", mate: m.id }} icon={m.mark} sub={m.sub} disabled={full} onPick={onPick}>
              {m.name}
            </PalRow>
          ))}
          <PalRow item={{ kind: "step", step: "do" }} icon={<PlusIcon className="size-3.5" />} disabled={full} onPick={onPick}>
            A step
          </PalRow>
        </ul>
        <h3 className="wf-pal-group" data-k="check">
          Checks <span>2</span>
        </h3>
        <ul>
          <PalRow item={{ kind: "step", step: "check" }} icon={<ShieldCheckIcon className="size-3.5" />} sub="Pass or send back" disabled={full} onPick={onPick}>
            A check
          </PalRow>
          <PalRow item={{ kind: "step", step: "approve" }} icon={<HandIcon className="size-3.5" />} sub="Waits for you" disabled={full} onPick={onPick}>
            Your OK
          </PalRow>
        </ul>
        <h3 className="wf-pal-group" data-k="outcomes">
          Outcomes <span>{ends.length}</span>
        </h3>
        <ul>
          {ends.map((o) => (
            <PalRow key={o.k} item={{ kind: "outcome", key: o.k }} icon={<o.icon className="size-3.5" />} on={o.k === "then" ? !!outcomes.then : !!outcomes[o.k]} onPick={onPick}>
              {o.name}
            </PalRow>
          ))}
        </ul>
      </div>
    </aside>
  );
}

// ── the "+" on a line ────────────────────────────────────────────────

/** The "+" menu: a step, a check or your OK, or a step done by one crew mate (the app's own menu, MenuButton). */
export function addItems(mates: TeammateView[], onAdd: (kind: StepKind, mate?: string) => void, full: boolean, kinds?: CanvasKinds | null): () => MenuItem[] {
  const doers: Doer[] = kinds?.doers ?? mates.map((m) => ({ id: m.id, name: m.name, mark: <Face seed={m.look ?? m.name} size={16} />, sub: m.role.split("\n")[0]?.slice(0, 48) || undefined }));
  return () => [
    { heading: "Add here" },
    { label: "A step", icon: "users", sub: kinds?.stepSub ?? "A crew mate does part of the work", onSelect: () => onAdd("do"), disabled: full },
    { label: "A check", icon: "shield", sub: "Passes, or sends the work back", onSelect: () => onAdd("check"), disabled: full },
    { label: "Your OK", icon: "hand", sub: "The run waits for you", onSelect: () => onAdd("approve"), disabled: full },
    ...(doers.length ? [{ heading: "Done by" } as MenuItem] : []),
    ...doers.slice(0, 8).map((m): MenuItem => ({ label: m.name, mark: m.mark, sub: m.sub, onSelect: () => onAdd("do", m.id), disabled: full })),
  ];
}

export function PlusMenu({ label, mates, onAdd, full, end }: { label: string; mates: TeammateView[]; onAdd: (kind: StepKind, mate?: string) => void; full: boolean; /** The "+" at the end of the line: filled, as affectUI's is. */ end?: boolean }) {
  const kinds = useContext(CanvasKindsCtx);
  return (
    <MenuButton items={addItems(mates, onAdd, full, kinds)} label={label} className={cn("wf-plus", end && "end")} width={260}>
      <PlusIcon className="size-3.5" aria-hidden="true" />
    </MenuButton>
  );
}

// ── the toolbar ──────────────────────────────────────────────────────

/** Along the canvas's foot (affectUI's): what can be added, fit, zoom out, the zoom, zoom in, tidy up, and Run. */
export function CanvasToolbar({ palette, onPalette, zoom, onZoom, onFit, onTidy, onRun, running, runTitle }: { palette: boolean | null; onPalette: () => void; zoom: number; onZoom: (dir: 1 | -1) => void; onFit: () => void; onTidy?: () => void; onRun?: () => void; running?: boolean; runTitle?: string }) {
  return (
    <div className="wf-toolbar" role="toolbar" aria-label="Canvas">
      {palette !== null && (
        <Tip label={palette ? "Hide what can be added" : "Add to the workflow"} side="top">
          <button type="button" className={cn("wf-tb", "add", palette && "on")} aria-label={palette ? "Hide what can be added" : "Add to the workflow"} aria-pressed={palette} onClick={onPalette}>
            <PlusIcon className="size-4" />
          </button>
        </Tip>
      )}
      {palette !== null && <span className="wf-tb-sep" aria-hidden="true" />}
      <Tip label="Fit it in view" side="top">
        <button type="button" className="wf-tb" aria-label="Fit it in view" onClick={onFit}>
          <ScanIcon className="size-4" />
        </button>
      </Tip>
      <Tip label="Zoom out" keys="⌘ scroll" side="top">
        <button type="button" className="wf-tb" aria-label="Zoom out" onClick={() => onZoom(-1)}>
          <MinusIcon className="size-4" />
        </button>
      </Tip>
      <Tip label="Fit it in view" side="top">
        <button type="button" className="wf-tb wf-tb-zoom" aria-label={`Zoom ${Math.round(zoom * 100)}%: fit it in view`} onClick={onFit}>
          {Math.round(zoom * 100)}%
        </button>
      </Tip>
      <Tip label="Zoom in" keys="⌘ scroll" side="top">
        <button type="button" className="wf-tb" aria-label="Zoom in" onClick={() => onZoom(1)}>
          <PlusIcon className="size-4" />
        </button>
      </Tip>
      {onTidy && (
        <>
          <span className="wf-tb-sep" aria-hidden="true" />
          <Tip label="Put every card back in its column" side="top">
            <button type="button" className="wf-tb wide" onClick={onTidy}>
              <LayoutGridIcon className="size-3.5" /> Tidy up
            </button>
          </Tip>
        </>
      )}
      {onRun && (
        <>
          <span className="wf-tb-sep" aria-hidden="true" />
          <Tip label={runTitle ?? "Run it now"} side="top">
            <button type="button" className="wf-tb run" aria-label="Run it now" disabled={running} onClick={onRun}>
              <PlayIcon className="size-3.5" />
            </button>
          </Tip>
        </>
      )}
    </div>
  );
}

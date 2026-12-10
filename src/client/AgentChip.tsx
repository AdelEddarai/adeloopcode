import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import type { AgentNow } from "../agent-state.js";
import type { SessionEvent } from "../types.js";
import type { AccountChoice, EffortChoice } from "./AgentModelPicker.js";
import { Icon } from "./icons.js";
import "./agent-chip.css";

/**
 * The two chips under the box (Arun, 2026-12-06, the refined design: "looks good but try to cap the height....": designs/agent-menu
 * r1–r8 and c4). Who a message goes to and what that agent runs on were four pills, then one chip with a two-column menu (design
 * A). Now two chips, each with a short menu of its own anchored to it: the agent chip, "[mark] Claude Code ● ⌄", lists the agents
 * here with what each is doing; the model chip, "Mythos 5.2 · High ⌄", lists the chosen agent's models with its effort, access and
 * account. The model chip always writes a model (Default writes what it runs), effort only when it isn't Auto, a shield when access
 * isn't Full, and "next step" for a model picked mid-run. Both menus load when first opened (the session screen's budget,
 * test/client-bundle.test.ts).
 */

export type ChipAgent = {
  id: string;
  name: string;
  mark: ReactNode;
  /** Where it stands, as the ring after its name everywhere else draws it. */
  ring: ReactNode;
  /** Held short of Full access: the shield. */
  held: boolean;
  on: boolean;
  /** Where it stands (agent-state.ts), said in its row as one word or two: Working, Idle, Needs you (the one amber word). */
  now: Pick<AgentNow, "phase" | "word">;
  /** Where it stands in more words, for the row's tooltip. */
  title?: string;
  onSelect: () => void;
};

/** One model on the model menu's list. */
export type MenuModelRow = {
  id: string;
  label: string;
  blurb?: string;
  /** A heading it is listed under (your own models: where each runs). */
  group?: string;
  /** Folded under More models. */
  more?: boolean;
  /** The tool's own name for it, in the mono column. */
  tool?: string;
  /** How much it can hold in mind, when known ("128k"), for a model the table doesn't know. */
  ctx?: string;
};

export type MenuModel = {
  /** Whose models: a coding tool's, or "" for Friday Code's (your own models). */
  tool: string;
  rows: MenuModelRow[];
  /** "" is Default. */
  now: string;
  /** Picked while it works: takes over from its next step (or, for Friday Code, once this run ends). */
  next?: string;
  nextWhen?: "step" | "run";
  /** What Default runs, as a label, when known. */
  defaultIs?: string;
  /** No Default row: an agent added on one of your own models is that model. */
  noDefault?: boolean;
  set: (id: string) => void;
  /** Why it can't be changed here. */
  locked?: string;
  /** The lane's log, for the checked model's tooltip: "In use since 2:14 pm · 41 steps today" (read only when it shows). */
  history?: { events: readonly SessionEvent[]; lane: string; since: number };
  /** Your own models as saved (Friday Code's list): the menu groups them by where each runs. */
  own?: readonly OwnModelLike[];
  /** "Add a key or a local model": Settings › Your models. */
  onAdd?: () => void;
};

export type OwnModelLike = { choice: string; name: string; model: string; local?: boolean; provider?: string; baseUrl?: string; ctx?: { window?: number } };

export type MenuReach = {
  rows: { id: string; label: string; title: string; disabled?: string }[];
  now: string;
  set: (id: string) => void;
  locked?: string;
  /** Picked while it works: applied once this run ends ("after this run"). */
  queued?: string;
  /** It works now: a change restarts it, so it waits for the run to end. */
  running?: boolean;
  /** Freehand for this session (freehand.tsx): a switch of its own under Access, which it doesn't change. */
  freehand?: { on: boolean; set: (on: boolean) => void; locked?: string };
};

export type WhoMenuProps = {
  agents: ChipAgent[];
  /** Send one message to every agent here (the @all the box already understood). */
  everyone?: { on: boolean; onSelect: () => void } | null;
  /** Say something to the people here without steering an agent. */
  people?: { on: boolean; onSelect: () => void } | null;
  /** The rest of the old Send to menu: your crew, tools on this computer, other agents. */
  onAdd?: ((at: DOMRect) => void) | null;
};

export type HowMenuProps = {
  /** The agent the menu is for, its header: "Claude Code · Main". */
  agent: { name: string; mark: ReactNode };
  model: MenuModel;
  effort?: EffortChoice | null;
  reach?: MenuReach | null;
  accounts?: AccountChoice | null;
};

type Opener = { open?: boolean; onOpen?: (open: boolean) => void };

// Both menus load when first opened: the session screen's first download has a budget (test/client-bundle.test.ts).
const WhoMenu = lazy(() => import("./AgentMenu.js").then((m) => ({ default: m.WhoMenu })));
const HowMenu = lazy(() => import("./AgentMenu.js").then((m) => ({ default: m.HowMenu })));

function useOpen(p: Opener): [boolean, (o: boolean) => void] {
  const [own, setOwn] = useState(false);
  return [p.open ?? own, (o) => (p.onOpen ? p.onOpen(o) : setOwn(o))];
}

/** Who it goes to: the chosen agent, everyone, or the people here. Narrow, the name drops and the mark stays. No ring after it
 * (Arun, 2026-12-07: "get rid of the ring thing"); the menu's rows still say who is working. */
export function AgentChip(p: WhoMenuProps & Opener & { face: { mark: ReactNode; name: string }; narrow?: boolean; keys?: boolean }) {
  const [open, setOpen] = useOpen(p);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className={p.narrow ? "achip narrow" : "achip"} data-open={open || undefined} aria-haspopup="menu" aria-expanded={open} aria-label={`${p.face.name}: who it goes to`} onClick={() => setOpen(!open)}>
        <span className="achip-mark">{p.face.mark}</span>
        {!p.narrow && <span className="achip-name">{p.face.name}</span>}
        <Icon name="chevronDown" size={12} className="achip-caret" />
      </button>
      {open && (
        <Suspense fallback={null}>
          <WhoMenu {...p} anchor={btn.current} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

/** A model's label on the chip and in its menu: the list's, else the id as it is. */
export const labelOf = (m: MenuModel, id: string): string => (id ? (m.rows.find((r) => r.id === id)?.label ?? id) : m.defaultIs || "Default");

/** What it runs on: the model, the effort when it isn't Auto, a shield when access isn't Full, "next step" for a model picked mid-run. */
export function ModelChip(p: HowMenuProps & Opener & { keys?: boolean }) {
  const [open, setOpen] = useOpen(p);
  const btn = useRef<HTMLButtonElement>(null);
  const next = p.model.next !== undefined && p.model.next !== p.model.now ? p.model.next : undefined;
  const model = labelOf(p.model, next ?? p.model.now);
  const effort = p.effort?.now ? p.effort.options.find((o) => o.value === p.effort!.now)?.label : undefined;
  const held = !!p.reach && p.reach.now !== "full";
  const when = next === undefined ? "" : p.model.nextWhen === "run" ? "after this run" : "next step";
  const free = !!p.reach?.freehand?.on;
  const label = `${model}${when ? `, ${when === "next step" ? "from its next step" : when}` : ""}${effort ? `, ${effort} effort` : ""}${held ? `, ${p.reach!.rows.find((r) => r.id === p.reach!.now)?.label} access` : ""}${free ? ", Freehand" : ""}: what it runs on`;
  return (
    <>
      <button ref={btn} type="button" className="achip mchip" data-open={open || undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
        <span className="achip-name">{model}</span>
        {when && <span className="mchip-next">{when}</span>}
        {effort && <span className="mchip-effort">· {effort === "Medium" ? "Med" : effort}</span>}
        {held && (
          <span className="achip-held" aria-hidden="true">
            <Icon name="shield" size={13} />
          </span>
        )}
        {/* Freehand on (freehand.tsx): said on the chip, quietly. */}
        {free && (
          <span className="mchip-free">
            <Icon name="flask" size={12} />
            Freehand
          </span>
        )}
        <Icon name="chevronDown" size={12} className="achip-caret" />
      </button>
      {open && (
        <Suspense fallback={null}>
          <HowMenu {...p} anchor={btn.current} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

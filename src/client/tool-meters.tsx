import type { ReactNode } from "react";
import type { AccountUsage, Limits, LimitWindow } from "../runner/limits.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import { groupOf, windowsOf, type Win } from "./limitHistory.js";
import type { LocalTool } from "./local.js";
import "./tool-meters.css";

/**
 * Settings › Coding tools, as people read it (Arun, 2026-12-02: "redesign this better please... more User focused also display the
 * account email as well in the usage limits and accounts stuff too for easier tracking", design A): who each tool is signed in as,
 * and how much of each of its limits is left, as a bar with when it starts over; and three cards over it all, saying how many are
 * ready, which is lowest, and what waits on the person.
 */

/** One limit as a bar shows it: its name, how much is left, and when it starts over (Unix seconds). */
export interface Meter {
  name: string;
  left: number;
  resetsAt: number | null;
}

const CLAUDE_MINUTES: Record<string, number> = { five_hour: 300, seven_day: 10_080 };

/** A limit's name in a word or two: "5 hours", "Week", "Month", or the tool's own name for it. */
export function meterName(minutes: number | null, label: string): string {
  if (minutes === 300) return "5 hours";
  if (minutes && minutes >= 40_000) return "Month";
  if (minutes && minutes >= 10_080) return "Week";
  if (minutes && minutes >= 60) return `${Math.round(minutes / 60)} hours`;
  return label.replace(/^Weekly$/, "Week").replace(/^Monthly$/, "Month").replace(/^5h$/, "5 hours");
}

/** The shortest and the longest of a set of limits: the two a person watches. */
function twoOf(list: (Meter & { minutes: number | null })[]): Meter[] {
  if (!list.length) return [];
  const by = [...list].sort((a, b) => (a.minutes ?? 1e9) - (b.minutes ?? 1e9));
  const first = by[0]!;
  const last = by.length > 1 ? by[by.length - 1]! : null;
  return (last && last !== first ? [first, last] : [first]).map(({ name, left, resetsAt }) => ({ name, left, resetsAt }));
}

/** A tool's own limits (its main ones, not the per-model weeks beside them). */
export function toolMeters(limits: Limits | null | "none", tool: EngineTool, now = Date.now()): Meter[] {
  const all = windowsOf(limits, now).filter((w: Win) => w.tool === tool);
  const main = all.filter((w) => !groupOf(w));
  return twoOf((main.length ? main : all).map((w) => ({ name: meterName(w.minutes, w.label), left: Math.max(0, Math.round(100 - w.used)), resetsAt: w.resetsAt, minutes: w.minutes })));
}

/** One account's limits, from what its own sign-in said. */
export function accountMeters(u: AccountUsage | undefined, now = Date.now()): Meter[] {
  const ws = (u?.windows ?? []).filter((w: LimitWindow) => w.usedPercent !== null && w.kind !== "overage" && !/opus|sonnet/i.test(w.kind));
  return twoOf(
    ws.map((w) => {
      const minutes = w.windowMinutes ?? CLAUDE_MINUTES[w.kind] ?? null;
      const over = w.resetsAt && w.resetsAt * 1000 <= now;
      return { name: meterName(minutes, w.label ?? w.kind), left: over ? 100 : Math.max(0, Math.round(100 - w.usedPercent!)), resetsAt: over ? null : w.resetsAt, minutes };
    }),
  );
}

/** When a limit starts over, as a person says it: "in 2h 10m" today, "Thu 9:00" this week, "Dec 18" after. */
export function resetWords(resetsAt: number | null, now = Date.now()): string {
  if (!resetsAt) return "";
  const ms = resetsAt * 1000 - now;
  if (ms <= 0) return "";
  if (ms < 24 * 3_600_000) {
    const h = Math.floor(ms / 3_600_000);
    const m = Math.round((ms % 3_600_000) / 60_000);
    return h ? `in ${h}h${m ? ` ${m}m` : ""}` : `in ${Math.max(1, m)}m`;
  }
  const d = new Date(resetsAt * 1000);
  if (ms < 7 * 24 * 3_600_000) return d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** One limit's bar: how much is left, its name, and when it starts over; green while there's plenty, amber when it runs low. */
export function MeterBar({ m }: { m: Meter }) {
  const when = m.left < 100 ? resetWords(m.resetsAt) : "";
  return (
    <span className="cdt-meter" title={`${m.left}% of its ${m.name.toLowerCase()} left${when ? `, starts over ${when}` : ""}`}>
      <span className="cdt-meter-top">
        <b>{m.left}%</b>
        <span className="cdt-meter-name">{m.name}</span>
        {when && <i>resets {when}</i>}
      </span>
      <span className={`cdt-bar${m.left <= 25 ? " low" : m.left >= 80 ? " ok" : ""}`} aria-hidden>
        <span style={{ width: `${m.left}%` }} />
      </span>
    </span>
  );
}

/**
 * A row's limits, compact (the Settings redesign, Arun 2026-12-04): the tightest one as a short bar and how much is left, every
 * limit with when it starts over on hover; or that the tool reports none.
 */
export function Meters({ list, none = "No limits reported" }: { list: Meter[]; none?: string }) {
  if (!list.length) return <span className="cdt-meters cdt-meters-none">{none}</span>;
  const low = list.reduce((a, b) => (b.left < a.left ? b : a));
  const said = list.map((m) => {
    const when = m.left < 100 ? resetWords(m.resetsAt) : "";
    return `${m.left}% of its ${m.name.toLowerCase()} left${when ? `, starts over ${when}` : ""}`;
  });
  return (
    <span className="cdt-meters cdt-mini" title={said.join("\n")} aria-label={said.join("; ")} role="img">
      <span className={`cdt-bar${low.left <= 25 ? " low" : low.left >= 80 ? " ok" : ""}`} aria-hidden>
        <span style={{ width: `${low.left}%` }} />
      </span>
      <b>{low.left}%</b>
    </span>
  );
}

/** Who a tool with one sign-in is: its email or login where the tool says, and its plan. */
export function whoOf(t: LocalTool, limits: Limits | null | "none"): string {
  const l = limits && limits !== "none" ? limits : null;
  const who = t.email ?? (t.tool === "cursor" ? l?.cursor?.who : t.tool === "copilot" ? l?.copilot?.who : null) ?? null;
  const plan = t.tool === "claude" ? l?.claudePlan : t.tool === "cursor" ? l?.cursor?.plan : t.tool === "copilot" ? l?.copilot?.plan : l?.tools?.[t.tool]?.plan;
  return [who, plan].filter(Boolean).join(" · ");
}

/**
 * How the coding tools stand, in a word, for Settings › Coding tools' title (the Settings redesign, Arun 2026-12-04): how many are
 * ready, or what needs the person, with the lowest limit and what waits on them in its title. In place of ToolsSummary's three cards.
 */
export function toolsReady(tools: LocalTool[], limits: Limits | null | "none"): { ready: number; needs: string[]; lowest: string } {
  const installed = tools.filter((t) => t.path);
  const l = limits && limits !== "none" ? limits : null;
  const needs: string[] = [];
  let low: { who: string; m: Meter } | null = null;
  const consider = (who: string, ms: Meter[]) => {
    for (const m of ms) if (!low || m.left < low.m.left) low = { who, m };
  };
  for (const t of installed) {
    const name = ENGINE_NAMES[t.tool];
    if (t.accounts && t.accounts.length > 1) {
      for (const a of t.accounts) {
        if (a.loggedIn === false) needs.push(`${name}, ${a.label}${a.email ? ` (${a.email})` : ""} is signed out`);
        else consider(`${name}, ${a.label}`, accountMeters(l?.accounts?.[t.tool as "claude" | "codex"]?.find((u) => u.id === a.id)));
      }
    } else if (t.loggedIn === false) needs.push(`${name} is signed out`);
    else consider(name, toolMeters(limits, t.tool));
  }
  const lowest = low as { who: string; m: Meter } | null;
  return {
    ready: installed.filter((t) => t.loggedIn !== false).length,
    needs,
    lowest: lowest ? `Lowest: ${lowest.who}, ${lowest.m.left}% of its ${lowest.m.name.toLowerCase()} left${resetWords(lowest.m.resetsAt) ? `, resets ${resetWords(lowest.m.resetsAt)}` : ""}` : "",
  };
}

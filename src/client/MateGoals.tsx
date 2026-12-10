import { useState, type CSSProperties } from "react";
import { DatabaseIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { daysLeft, fmtNum, latest, MAX_GOALS, progress, weekChange, type Goal } from "../teammate-goals.js";
import { shortTokens } from "../tool-usage.js";
import { api } from "./api.js";
import { GoalChart, StatusBadge } from "./goal-ui.js";
import { scheduleWords } from "./MateRoutines.js";
import type { Identity } from "./storage.js";
import { teamColour } from "../teammate-look.js";
import { mateOn, refreshTeam } from "./Teammates.js";
import type { TeammateView } from "../teammates.js";
import { TimeField } from "./time-field.js";
import { MenuButton, Switch, useConfirm, type MenuItem } from "./ui.js";

/**
 * A crew mate's goals, a page of its settings panel (Arun, 2026-11-30, the "owns" mock; "don't rework any new page layouts, should
 * just be new side panels"): a card per goal with where it stands (its status, due day, where the number comes from, the number
 * against the target, its bar and its chart), what it does on its own toward it (each a switch; the go-ahead rule shown locked, as
 * it always holds), what happened this week from its steps, and its budget. + Goal makes one, its menu edits, pauses, marks it done
 * or deletes it.
 */
type Kind = "number" | "date";
type Draft = { id?: string; title: string; kind: Kind; direction: "up" | "down"; target: string; unit: string; metric: string; due: string; every: "daily" | "weekdays" | "weekly"; at: string; days: number[] };
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const STARTERS: { label: string; draft: Partial<Draft> }[] = [
  { label: "Reach a number", draft: { kind: "number", direction: "up", title: "Reach 1,500 downloads a week", target: "1500", unit: "downloads a week", metric: "GitHub release downloads, last 7 days" } },
  { label: "Keep a number under", draft: { kind: "number", direction: "down", title: "Keep the docs issue queue under 5", target: "5", unit: "open issues", metric: "Open GitHub issues labelled docs" } },
  { label: "Get something done by a date", draft: { kind: "date", title: "Ship the landing page by Friday" } },
];
const blank = (d: Partial<Draft> = {}): Draft => ({ title: "", kind: "number", direction: "up", target: "", unit: "", metric: "", due: "", every: "daily", at: "09:00", days: [1], ...d });
const ofGoal = (g: Goal): Draft => ({ id: g.id, title: g.title, kind: g.target !== undefined ? "number" : "date", direction: g.direction ?? "up", target: g.target !== undefined ? String(g.target) : "", unit: g.unit ?? "", metric: g.metric ?? "", due: g.due ?? "", every: g.every === "weekdays" || g.every === "weekly" ? g.every : "daily", at: g.at, days: g.days.length ? g.days : [1] });

/** "Due Jan 1 · 32 days", "Due today", "3 days past due", or "" when it has no date. */
function dueWords(g: Goal, now = Date.now()): string {
  if (!g.due) return "";
  const left = daysLeft(g, now)!;
  const day = new Date(`${g.due}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });
  if (g.done) return `Due ${day}`;
  if (left < 0) return `Due ${day} · ${-left} ${left === -1 ? "day" : "days"} past`;
  return `Due ${day} · ${left === 0 ? "today" : `${left} ${left === 1 ? "day" : "days"}`}`;
}

export function MateGoals({ identity, lane }: { identity: Identity; lane: string }) {
  const m = mateOn(lane);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [ask, confirmUI] = useConfirm();
  if (!m) return null;
  const goals = m.goals ?? [];
  const live = goals.filter((g) => !g.done);
  const done = goals.filter((g) => g.done);
  const path = (g?: Goal) => `/api/teammates/${m.id}/goals${g ? `/${g.id}` : ""}`;
  const send = (url: string, method: string, body?: Record<string, unknown>) => api(identity, url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) }).then(() => refreshTeam(identity));
  const patch = (g: Goal, body: Record<string, unknown>) => (setErr(""), void send(path(g), "PATCH", body).catch((e: Error) => setErr(e.message || "That didn't save. Try again.")));
  if (editing)
    return (
      <GoalEditor
        name={m.name}
        start={editing}
        onCancel={() => setEditing(null)}
        onSave={(body) => (editing.id ? send(path(goals.find((g) => g.id === editing.id)), "PATCH", body) : send(path(), "POST", { ...body, tz: zone() })).then(() => setEditing(null))}
      />
    );
  return (
    <div className="gl-page" style={{ "--who": teamColour(m.look ?? m.name) } as CSSProperties}>
      <div className="gl-page-head">
        <p>What {m.name} works toward on its own, within its rules.</p>
        {live.length > 0 && live.length < MAX_GOALS && (
          <Button size="sm" variant="outline" onClick={() => setEditing(blank())}>
            <PlusIcon className="size-3.5" aria-hidden="true" />
            Goal
          </Button>
        )}
      </div>
      {live.length === 0 && (
        <div className="rt-empty">
          <p className="rt-empty-title">No goals yet</p>
          <p>Give {m.name} something to work toward: it checks it, keeps the chart and suggests what to do next.</p>
          <ul className="rt-starters">
            {STARTERS.map((s) => (
              <li key={s.label}>
                <button type="button" className="rt-starter" onClick={() => setEditing(blank(s.draft))}>
                  <b>{s.label}</b>
                  <span>{s.draft.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {live.map((g) => (
        <GoalBlock
          key={g.id}
          m={m}
          g={g}
          onPatch={(b) => patch(g, b)}
          onEdit={() => setEditing(ofGoal(g))}
          onCheck={() => (setErr(""), setNote(""), void send(`${path(g)}/check`, "POST").then(() => setNote(`${m.name} is checking "${g.title}" now, in its chat.`), (e: Error) => setErr(e.message || "It didn't start. Try again.")))}
          onDelete={() =>
            ask({
              title: `Delete "${g.title}"?`,
              body: `${m.name} stops working toward it, and its readings and steps go with it. What it said in its chat stays.`,
              action: "Delete goal",
              onConfirm: () => send(path(g), "DELETE").catch((e: Error) => setErr(e.message || "It wasn't deleted. Try again.")),
            })
          }
        />
      ))}
      {done.length > 0 && (
        <>
          <h3 className="gl-group-name">Done</h3>
          <ul className="gl-done-list">
            {done.map((g) => (
              <li key={g.id}>
                <span>{g.title}</span>
                <span className="gl-due">{new Date(g.done!).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
                <MenuButton
                  label={`More for ${g.title}`}
                  end
                  items={(): MenuItem[] => [
                    live.length < MAX_GOALS && { label: "Open again", icon: "refresh", onSelect: () => void patch(g, { done: null }) },
                    { label: "Delete", icon: "trash", danger: true, onSelect: () => ask({ title: `Delete "${g.title}"?`, body: "Its readings and steps go with it.", action: "Delete goal", onConfirm: () => send(path(g), "DELETE") }) },
                  ]}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {note && (
        <p className="rt-note" role="status">
          {note}
        </p>
      )}
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
      {confirmUI}
    </div>
  );
}

/** One goal: its card, what it does on its own toward it, its week, and its budget. */
function GoalBlock({ m, g, onPatch, onEdit, onDelete, onCheck }: { m: TeammateView; g: Goal; onPatch: (b: Record<string, unknown>) => void; onEdit: () => void; onDelete: () => void; onCheck: () => void }) {
  const now = Date.now();
  const v = latest(g);
  const p = progress(g);
  const change = weekChange(g, now);
  const sched = scheduleWords({ every: g.every, at: g.at, days: g.days, hours: g.hours ?? 4 });
  const due = dueWords(g, now);
  return (
    <section className="gl-block" aria-label={g.title}>
      <div className="gl-card" data-off={g.off ? "" : undefined}>
        <div className="gl-card-top">
          <StatusBadge g={g} now={now} />
          {due && <span className="gl-due">{due}</span>}
          <span className="gl-sp" />
          <MenuButton
            label={`More for ${g.title}`}
            end
            items={(): MenuItem[] => [
              !g.off && { label: "Check now", icon: "refresh", onSelect: onCheck },
              { label: "Edit", icon: "pencil", onSelect: onEdit },
              g.off ? { label: "Resume", icon: "play", onSelect: () => onPatch({ off: false }) } : { label: "Pause", icon: "pause", onSelect: () => onPatch({ off: true }) },
              { label: "Mark done", icon: "check", onSelect: () => onPatch({ done: Date.now() }) },
              { label: "Delete", icon: "trash", danger: true, onSelect: onDelete },
            ]}
          />
        </div>
        <h3 className="gl-title">{g.title}</h3>
        <p className="gl-src">
          <DatabaseIcon aria-hidden="true" />
          <span>
            {g.metric ? `${g.metric} · ` : ""}
            {g.off ? "paused" : `checked ${sched.charAt(0).toLowerCase()}${sched.slice(1)}`}
          </span>
        </p>
        {g.target !== undefined && (
          <>
            <div className="gl-num">
              <b>{v ? fmtNum(v.value) : "–"}</b>
              <span>/ {fmtNum(g.target)}</span>
              {change !== null && <span className="gl-delta">{`${change >= 0 ? "+" : "−"}${Math.round(Math.abs(change) * 100)}% this week`}</span>}
            </div>
            <div className="gl-bar" role="progressbar" aria-label="How far along" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((p ?? 0) * 100)}>
              <i style={{ width: `${Math.round((p ?? 0) * 100)}%` }} />
            </div>
            <GoalChart g={g} />
          </>
        )}
      </div>
      <h3 className="gl-group-name">On its own</h3>
      <div className="gl-switches">
        <div className="gl-switch">
          <span>
            <b>{g.target !== undefined ? "Check the number" : "Check where it stands"}</b>
            <small>{sched}, quiet when nothing changed</small>
          </span>
          <Switch label={g.target !== undefined ? "Check the number" : "Check where it stands"} on={!g.off} onChange={(on) => onPatch({ off: !on })} />
        </div>
        <div className="gl-switch">
          <span>
            <b>Suggest next steps</b>
            <small>When it's behind, or sees a reason to act</small>
          </span>
          <Switch label="Suggest next steps" on={g.suggest !== false} onChange={(on) => onPatch({ suggest: on })} />
        </div>
        <div className="gl-switch">
          <span>
            <b>Do the steps that need no go-ahead</b>
            <small>Drafts, PRs, tables, research</small>
          </span>
          <Switch label="Do the steps that need no go-ahead" on={g.act !== false && g.suggest !== false} disabled={g.suggest === false} onChange={(on) => onPatch({ act: on })} />
        </div>
        {/* Always on: the go-ahead rule holds for everything a mate does on its own (guardrails.ts), and what it is trusted with is
            changed in its Decisions, not here. */}
        <div className="gl-switch" data-locked="">
          <span>
            <b>Ask before posting, shipping or spending</b>
            <small>{m.trust?.length ? `Set in Decisions · ${m.trust.length} trusted` : "Set in Decisions"}</small>
          </span>
          <Switch label="Ask before posting, shipping or spending" on disabled onChange={() => {}} />
        </div>
      </div>
      <Week g={g} now={now} />
      <p className="gl-budget">
        {m.budget?.tokens ? (
          <>
            Within its <b>budget</b> of {shortTokens(m.budget.tokens)} tokens a day.{" "}
          </>
        ) : m.budget?.usd ? (
          <>
            Within its <b>budget</b> of ${m.budget.usd} a day.{" "}
          </>
        ) : (
          <>No daily cap on it: set one in Budget and hours. </>
        )}
        If it's behind and has nothing new to try, it says so once instead of trying again.
      </p>
      <span className="gl-sep" aria-hidden="true" />
    </section>
  );
}

/** What happened toward it this week, newest last: its steps as they stand, and when it said it had nothing new to try. */
function Week({ g, now }: { g: Goal; now: number }) {
  const since = now - 7 * 86_400_000;
  const day = (at: number) => (new Date(at).toDateString() === new Date(now).toDateString() ? "Today" : new Date(at).toLocaleDateString([], { weekday: "short" }));
  const items = [
    ...g.steps.filter((s) => s.at >= since && s.state !== "declined").map((s) => ({ at: s.at, tone: s.state === "done" ? "green" : s.state === "doing" ? "blue" : s.state === "waiting" ? "amber" : "", text: s.text, more: s.state === "waiting" ? "waiting for you" : s.state === "suggested" ? "suggested" : "" })),
    ...(g.stuck && g.stuck.at >= since ? [{ at: g.stuck.at, tone: "amber", text: "Nothing new to try", more: g.stuck.note ?? "" }] : []),
  ].sort((a, b) => a.at - b.at);
  return (
    <>
      <h3 className="gl-group-name">This week</h3>
      {items.length ? (
        <ul className="gl-week">
          {items.map((it, i) => (
            <li key={i}>
              <time dateTime={new Date(it.at).toISOString()}>{day(it.at)}</time>
              <i data-tone={it.tone || undefined} aria-hidden="true" />
              <span>
                {it.text}
                {it.more && <em> · {it.more}</em>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="gl-empty-week">Nothing yet this week.</p>
      )}
    </>
  );
}

/** A goal made or changed: what it is, its number and where that comes from (or none), its date, and when it is checked. */
function GoalEditor({ name, start, onCancel, onSave }: { name: string; start: Draft; onCancel: () => void; onSave: (body: Record<string, unknown>) => Promise<void> }) {
  const [d, setD] = useState<Draft>(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const put = (p: Partial<Draft>) => (setErr(""), setD((x) => ({ ...x, ...p })));
  const go = () => {
    if (!d.title.trim()) return setErr("Say what the goal is.");
    const target = Number(d.target.replace(/[,\s]/g, ""));
    if (d.kind === "number" && (!d.target.trim() || !Number.isFinite(target))) return setErr("Give the number to reach.");
    if (d.kind === "number" && !d.metric.trim()) return setErr(`Say where ${name} reads the number from.`);
    setBusy(true);
    void onSave({
      title: d.title.trim(),
      ...(d.kind === "number" ? { target, direction: d.direction, unit: d.unit.trim(), metric: d.metric.trim() } : { target: null, unit: "", metric: d.metric.trim() }),
      due: d.due || null,
      every: d.every,
      at: d.at,
      days: d.every === "weekly" ? d.days : [],
    })
      .catch((e: Error) => setErr(e.message || "That didn't save. Try again."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="rt rt-edit">
      <label className="rt-field">
        <span>Goal</span>
        <Input value={d.title} maxLength={120} placeholder="Reach 1,500 downloads a week" onChange={(e) => put({ title: e.target.value })} />
      </label>
      <div className="rt-field">
        <span>How it's measured</span>
        <div className="rt-seg rt-seg-two" role="radiogroup" aria-label="How it's measured">
          <button type="button" role="radio" aria-checked={d.kind === "number"} className="rt-seg-opt" onClick={() => put({ kind: "number" })}>
            A number
          </button>
          <button type="button" role="radio" aria-checked={d.kind === "date"} className="rt-seg-opt" onClick={() => put({ kind: "date" })}>
            Done or not
          </button>
        </div>
      </div>
      {d.kind === "number" && (
        <>
          <div className="rt-field">
            <span>Target</span>
            <div className="rt-seg rt-seg-two" role="radiogroup" aria-label="Reach or stay under">
              <button type="button" role="radio" aria-checked={d.direction === "up"} className="rt-seg-opt" onClick={() => put({ direction: "up" })}>
                Reach at least
              </button>
              <button type="button" role="radio" aria-checked={d.direction === "down"} className="rt-seg-opt" onClick={() => put({ direction: "down" })}>
                Stay at or under
              </button>
            </div>
            <div className="gl-form-row">
              <Input className="gl-target" inputMode="decimal" aria-label="The number" value={d.target} placeholder="1,500" onChange={(e) => put({ target: e.target.value })} />
              <Input className="gl-unit" aria-label="What it counts" value={d.unit} maxLength={40} placeholder="downloads a week" onChange={(e) => put({ unit: e.target.value })} />
            </div>
          </div>
          <label className="rt-field">
            <span>Where the number comes from</span>
            <Textarea value={d.metric} maxLength={400} rows={2} placeholder="GitHub release downloads of splashxmoon/friday-code, last 7 days" onChange={(e) => put({ metric: e.target.value })} />
          </label>
        </>
      )}
      <label className="rt-field">
        <span>Due</span>
        <Input type="date" value={d.due} onChange={(e) => put({ due: e.target.value })} />
      </label>
      <div className="rt-field">
        <span>Checked</span>
        <div className="rt-when">
          <div className="rt-seg rt-when-kinds" role="radiogroup" aria-label="How often it's checked">
            {(["daily", "weekdays", "weekly"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={d.every === k} className="rt-seg-opt" onClick={() => put({ every: k })}>
                {k === "daily" ? "Daily" : k === "weekdays" ? "Weekdays" : "Weekly"}
              </button>
            ))}
          </div>
          <div className="rt-when-rows">
            {d.every === "weekly" && (
              <div className="rt-when-row">
                <span className="rt-when-label">On</span>
                <div className="rt-chips rt-days" role="group" aria-label="Days">
                  {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((x, i) => (
                    <button key={i} type="button" aria-pressed={d.days.includes(i)} className="rt-chip rt-day" onClick={() => put({ days: d.days.includes(i) ? d.days.filter((y) => y !== i) : [...d.days, i].sort() })}>
                      {x}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="rt-when-row">
              <span className="rt-when-label">At</span>
              <TimeField value={d.at} onChange={(at) => put({ at })} />
            </div>
          </div>
        </div>
        <p className="gl-hint">Quiet when nothing changed: {name} only says something when the number moves or it has a step for you.</p>
      </div>
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
      <div className="rt-foot">
        <span className="rt-foot-acts">
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy} onClick={go}>
            {busy ? "Saving…" : start.id ? "Save" : "Add goal"}
          </Button>
        </span>
      </div>
    </div>
  );
}


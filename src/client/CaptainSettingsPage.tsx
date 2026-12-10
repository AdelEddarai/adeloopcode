/**
 * A Captain's settings, as a page under the Captain (Arun, 2026-12-04: "more customization for the captains setup ... what models,
 * tools etc go all out", then "go with your picks and build it all"; the mock at claude.ai/artifact/XfxJmMtHkrrrx8CTSBnz5f). The
 * Settings page's rail and cards (settings/kit.tsx), one section at a time. Every change saves as it's made, and every setting here
 * drives what the Captain and its crew do (captain-prefs.ts, read by managers.ts, managers-run.ts and the runner).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { COMMAND_CLASSES, CLASS_LABEL, type CommandClass } from "../command-class.js";
import { ALWAYS_ASKS, BRANCH_PREFIX_DEFAULT, KEEP_OUT_MAX, cleanGlob, permsOf, toolOn, type CaptainPrefs, type NearLimit, type PermLevel } from "../captain-prefs.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import { Breadcrumb, IconButton, Tooltip } from "@/components/affect";
import { EngineMark } from "./BrandMarks.js";
import { useEngineModelInfo } from "./EngineModelPill.js";
import { useMachine } from "./local.js";
import { Icon, type IconName } from "./icons.js";
import { api } from "./api.js";
import { Picker, useConfirm } from "./ui.js";
import { PageTitle, SetRow, SetSection } from "./settings/kit.js";
import { Button, Choice, Input, Switch } from "./settings-kit.js";
import { LookPicker, QUIET, RunsOn, SHIP_PICK } from "./ManagerWindow.js";
import type { ManagerView, ManagersApi } from "./Managers.js";
import "./captain-settings.css";

// Four sections (2026-12-07, the simpler Captain): which tools and models, what it may do, how much, what it knows. Roles, plan
// size, two tries, rounds, tries and agents at once are defaults with no control; the older sections' ids land on their new home.
type Section = "tools" | "perms" | "limits" | "knows";
const MOVED: Record<string, Section> = { general: "tools", captain: "tools", crew: "tools", roles: "tools", checks: "tools", ship: "perms", remove: "knows" };
const SECTIONS: { id: Section; label: string; icon: IconName; group: number }[] = [
  { id: "tools", label: "Tools", icon: "code", group: 0 },
  { id: "perms", label: "Permissions", icon: "shield", group: 0 },
  { id: "limits", label: "Limits", icon: "usage", group: 0 },
  { id: "knows", label: "What it knows", icon: "book", group: 0 },
];
const KEPT = "friday:captain-settings-section";


const DAYS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function CaptainSettingsPage({ m, a, onBack, onGone }: { m: ManagerView; a: ManagersApi; onBack: () => void; onGone: () => void }) {
  const [sec, setSec0] = useState<Section>(() => {
    try {
      const k = localStorage.getItem(KEPT);
      const to = k ? (MOVED[k] ?? k) : "";
      return SECTIONS.some((s) => s.id === to) ? (to as Section) : "tools";
    } catch {
      return "tools";
    }
  });
  const setSec = (s: Section) => {
    setSec0(s);
    try {
      localStorage.setItem(KEPT, s);
    } catch {
      /* a private window: the first section next time */
    }
  };
  const p: CaptainPrefs = m.prefs ?? {};
  const set = (body: Record<string, unknown>) => void a.change(m.id, body);
  const setPrefs = (patch: Record<string, unknown>) => set({ prefs: patch });
  const [confirm, confirming] = useConfirm();
  const current = SECTIONS.find((s) => s.id === sec)!;

  const keepForNew = async () => {
    const r = await api<{ error?: string }>(a.identity, "/api/managers/defaults", { method: "POST", body: JSON.stringify({ from: m.id }) }).catch((e: Error) => ({ error: e.message }));
    dispatchEvent(new CustomEvent("friday:notice", { detail: r.error ? r.error : "New Captains will start with these settings" }));
  };

  return (
    <>
      <header className="cps-hd">
        <Tooltip content="Back" shortcut="⌘[">
          <IconButton className="cps-back" icon={<Icon name="arrowLeft" size={14} />} label="Back" size="sm" onClick={onBack} />
        </Tooltip>
        <Breadcrumb items={[{ label: "Captains", onClick: onBack }, { label: m.project.name, onClick: onBack }, { label: "Settings" }]} />
        <span className="cps-sp" />
        <Button variant="outline" size="sm" onClick={() => void keepForNew()} data-testid="cset-keep">
          Use for new Captains
        </Button>
      </header>
      <div className="page settings-page set-page cset" data-testid="captain-settings-page">
        <div className="set-shell">
          <nav className="set-nav" aria-label="Captain settings sections">
            <div className="set-nav-list">
              {[0].map((g) => (
                <div key={g} className="set-nav-group" role="group" data-first={g === 0 || undefined}>
                  {SECTIONS.filter((s) => s.group === g).map((s) => (
                    <button key={s.id} type="button" className="set-nav-item" data-active={s.id === sec || undefined} aria-current={s.id === sec ? "page" : undefined} onClick={() => setSec(s.id)} data-sec={s.id}>
                      <Icon name={s.icon} size={16} />
                      <span className="set-nav-label">{s.label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </nav>
          <div className="set-main">
            <PageTitle title={current.label} />
            {a.error && <p className="cset-err" role="alert">{a.error}</p>}
            <div className="set-page-body">
              {sec === "tools" && <Tools m={m} a={a} p={p} set={set} setPrefs={setPrefs} />}
              {sec === "perms" && (
                <>
                  <Doing m={m} set={set} />
                  <Perms p={p} setPrefs={setPrefs} />
                  <Shipping m={m} p={p} set={set} setPrefs={setPrefs} />
                </>
              )}
              {sec === "limits" && <Limits m={m} p={p} set={set} setPrefs={setPrefs} />}
              {sec === "knows" && (
                <>
                  <Knows m={m} set={set} confirm={confirm} />
                  <SetSection tone="danger">
                    <SetRow label={`Remove ${m.project.name}'s Captain`}>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => confirm({ title: `Remove ${m.project.name}'s Captain?`, body: "Its tasks and what it learned go with it. Your sessions and files stay.", action: "Remove", onConfirm: () => void a.remove(m.id).then((ok) => ok && onGone()) })}
                      >
                        Remove
                      </Button>
                    </SetRow>
                  </SetSection>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {confirming}
    </>
  );
}

type Setters = { set: (body: Record<string, unknown>) => void; setPrefs: (patch: Record<string, unknown>) => void };

/* ── Permissions: how far it goes on its own, and how finished work goes out ── */
function Doing({ m, set }: { m: ManagerView; set: Setters["set"] }) {
  return (
    <SetSection title="On its own">
      <SetRow label="Show me the plan first" help="Off, it plans and starts, and its finished work waits for you to put it in your folder. On, every task waits for your Start.">
        <Switch checked={(m.autonomy ?? "merge") === "ask"} onCheckedChange={(on) => set({ autonomy: on ? "ask" : "merge" })} aria-label="Show me the plan first" />
      </SetRow>
      <SetRow label="When a task is done">
        <Picker label="When a task is done" value={m.ship ?? "folder"} options={SHIP_PICK.map((x) => ({ value: x.value, label: x.label, hint: x.hint }))} onChange={(ship) => set({ ship })} />
      </SetRow>
    </SetSection>
  );
}

/* ── Tools: which coding tools on which models, who plans and who checks ── */
function Tools({ m, a, p, set, setPrefs }: { m: ManagerView; a: ManagersApi; p: CaptainPrefs } & Setters) {
  const { state } = useMachine(a.identity);
  const installed = state.tools.filter((f) => f.path && !f.unavailable).map((f) => f.tool as EngineTool).filter((t) => (ENGINE_TOOLS as readonly string[]).includes(t));
  const order = useMemo(() => {
    const listed = (p.order ?? []).filter((t) => installed.includes(t) || p.tools?.[t]);
    return [...listed, ...installed.filter((t) => !listed.includes(t))];
  }, [p.order, p.tools, installed.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const onCount = order.filter((t) => toolOn(p, t)).length;
  const review = p.review ?? "";
  return (
    <>
      <SetSection title="Coding tools">
        {!order.length && <SetRow label="No coding tools on this computer yet" />}
        {order.map((t) => (
          <ToolRow
            key={t}
            a={a}
            tool={t}
            on={toolOn(p, t)}
            model={p.tools?.[t]?.model ?? ""}
            last={toolOn(p, t) && onCount <= 1}
            onToggle={(on) => setPrefs({ tools: { [t]: on ? { off: null } : { off: true } } })}
            onModel={(model) => setPrefs({ tools: { [t]: { model: model || null } } })}
          />
        ))}
      </SetSection>
      <SetSection title="Planning and checking">
        <SetRow label="Plans tasks" stack>
          <RunsOn identity={a.identity} tool={m.tool} model={m.model} stepUp={m.stepUp} onChange={(v) => set(v)} />
        </SetRow>
        <SetRow label="Checks each change">
          <Picker
            label="Checks each change"
            value={review}
            options={[{ value: "", label: "As in Settings" }, { value: "off", label: "Off" }, { value: "auto", label: "Another tool" }, ...installed.map((t) => ({ value: t, label: ENGINE_NAMES[t] ?? t, mark: <EngineMark tool={t} size={13} /> }))]}
            onChange={(v) => setPrefs({ review: v || null })}
          />
        </SetRow>
        <SetRow label="Near a usage limit">
          <Choice<NearLimit> label="Near a usage limit" value={p.nearLimit ?? "move"} options={[["move", "Move to another tool"], ["wait", "Wait for it"]]} onChange={(nearLimit) => setPrefs({ nearLimit })} />
        </SetRow>
      </SetSection>
      <SetSection title="Look">
        <SetRow label="Mascot" stack>
          <LookPicker value={m.look} onChange={(look) => set({ look })} size={22} />
        </SetRow>
      </SetSection>
    </>
  );
}

function ToolRow({ a, tool, on, model, last, onToggle, onModel, up, down }: { a: ManagersApi; tool: EngineTool; on: boolean; model: string; last: boolean; onToggle: (on: boolean) => void; onModel: (m: string) => void; up?: (() => void) | undefined; down?: (() => void) | undefined }) {
  const listed = useEngineModelInfo(tool, a.identity).filter((x) => x.id !== "auto");
  const models = model && !listed.some((x) => x.id === model) ? [{ id: model, label: model }, ...listed] : listed;
  return (
    <SetRow label={ENGINE_NAMES[tool] ?? tool} icon={<EngineMark tool={tool} size={18} />} setting={`tool-${tool}`}>
      <div className="cset-tool-ctl">
        {(up !== undefined || down !== undefined) && (
          <span className="cset-order">
            <IconButton size="sm" icon={<Icon name="arrowUp" size={13} />} label={`Move ${ENGINE_NAMES[tool]} up`} disabled={!up} onClick={() => up?.()} />
            <IconButton size="sm" icon={<Icon name="arrowDown" size={13} />} label={`Move ${ENGINE_NAMES[tool]} down`} disabled={!down} onClick={() => down?.()} />
          </span>
        )}
        <Picker label={`${ENGINE_NAMES[tool]}'s model`} disabled={!on} value={model} options={[{ value: "", label: "Its own pick" }, ...models.map((x) => ({ value: x.id, label: x.label }))]} onChange={onModel} />
        <Switch checked={on} disabled={last} className={last ? "cset-tool-kept" : undefined} title={last ? "The crew needs one tool at least" : undefined} onCheckedChange={onToggle} aria-label={`The crew may use ${ENGINE_NAMES[tool]}`} />
      </div>
    </SetRow>
  );
}




/* ── Permissions: what the crew may run, and what it never touches ── */
function Perms({ p, setPrefs }: { p: CaptainPrefs; setPrefs: Setters["setPrefs"] }) {
  const levels = permsOf(p);
  const globs = p.keepOut ?? [];
  const [glob, setGlob] = useState("");
  const add = () => {
    const g = cleanGlob(glob);
    if (!g || globs.includes(g)) return setGlob("");
    setPrefs({ keepOut: [...globs, g] });
    setGlob("");
  };
  return (
    <>
      <SetSection title="The crew may run">
        {COMMAND_CLASSES.map((k: CommandClass) => {
          const always = ALWAYS_ASKS.includes(k);
          const opts: [PermLevel, ReactNode][] = always ? [["ask", "Ask"], ["never", "Never"]] : [["allow", "Allow"], ["ask", "Ask"], ["never", "Never"]];
          return (
            <SetRow key={k} label={CLASS_LABEL[k].label} help={CLASS_LABEL[k].hint} setting={`perm-${k}`}>
              <Choice<PermLevel> label={CLASS_LABEL[k].label} value={levels[k]} options={opts} onChange={(v) => setPrefs({ perms: { [k]: v } })} />
            </SetRow>
          );
        })}
      </SetSection>
      <SetSection title="Never touch">
        {globs.length > 0 && (
          <div className="set-row2 cset-globs" data-set-row="">
            {globs.map((g) => (
              <span key={g} className="cset-glob">
                <code>{g}</code>
                <button type="button" aria-label={`Allow ${g} again`} onClick={() => setPrefs({ keepOut: globs.filter((x) => x !== g).length ? globs.filter((x) => x !== g) : null })}>
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <SetRow label="Add a path" htmlFor="cset-glob" onSubmit={add}>
          <div className="cset-add">
            <Input id="cset-glob" value={glob} placeholder="infra/**" maxLength={200} onChange={(e) => setGlob(e.target.value)} disabled={globs.length >= KEEP_OUT_MAX} />
            <Button type="submit" variant="outline" size="sm" disabled={!cleanGlob(glob)}>
              Add
            </Button>
          </div>
        </SetRow>
      </SetSection>
    </>
  );
}


/* ── Shipping ── */
function Shipping({ m, p, setPrefs }: { m: ManagerView; p: CaptainPrefs } & Setters) {
  const ship = m.ship ?? "folder";
  return (
    <SetSection>
      <SetRow label="Branch names start with" htmlFor="cset-prefix">
        <SavedInput id="cset-prefix" className="cset-short" value={p.branchPrefix ?? BRANCH_PREFIX_DEFAULT} label="Branch names start with" max={40} onSave={(v) => setPrefs({ branchPrefix: v && v !== BRANCH_PREFIX_DEFAULT ? v : null })} />
      </SetRow>
      <SetRow label="Pull requests open as drafts">
        <Switch checked={!!p.draftPr} disabled={ship !== "pr"} title={ship !== "pr" ? "When a task is done opens a pull request" : undefined} onCheckedChange={(draftPr) => setPrefs({ draftPr })} aria-label="Pull requests open as drafts" />
      </SetRow>
      <SetRow label="Pull requests go into" htmlFor="cset-base">
        <SavedInput id="cset-base" className="cset-short" value={p.base ?? ""} placeholder="The repo's default" label="Pull requests go into" max={100} onSave={(v) => setPrefs({ base: v || null })} />
      </SetRow>
    </SetSection>
  );
}

/* ── Limits ── */
function Limits({ m, p, set, setPrefs }: { m: ManagerView; p: CaptainPrefs } & Setters) {
  const quiet = QUIET.find((q) => (q.q && m.quiet ? q.q.from === m.quiet.from && q.q.to === m.quiet.to : !q.q && !m.quiet))?.value ?? "none";
  const day = [...new Set([0, 5, 10, 20, 50, p.usdDay ?? 0])].sort((x, y) => x - y);
  const goal = [...new Set([0, 2, 5, 10, 25, p.usdGoal ?? 0])].sort((x, y) => x - y);
  const days = p.days ?? [0, 1, 2, 3, 4, 5, 6];
  const today = m.spend && m.spend.day === new Date().toLocaleDateString("en-CA") ? m.spend.usd : 0;
  const toggleDay = (d: number) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort();
    if (!next.length) return;
    setPrefs({ days: next.length === 7 ? null : next });
  };
  return (
    <SetSection>
      <SetRow label="Spend a day" {...(today > 0 ? { meta: `Captain today ${usd(today)}` } : {})}>
        <Picker label="Spend a day" value={p.usdDay ?? 0} options={day.map((n) => ({ value: n, label: n ? usd(n) : "No cap" }))} onChange={(n) => setPrefs({ usdDay: n || null })} />
      </SetRow>
      <SetRow label="Spend a task">
        <Picker label="Spend a task" value={p.usdGoal ?? 0} options={goal.map((n) => ({ value: n, label: n ? usd(n) : "No cap" }))} onChange={(n) => setPrefs({ usdGoal: n || null })} />
      </SetRow>
      <SetRow label="Quiet hours">
        <Picker label="Quiet hours" value={quiet} options={QUIET.map((q) => ({ value: q.value, label: q.label }))} onChange={(v) => set({ quiet: QUIET.find((q) => q.value === v)?.q ?? null })} />
      </SetRow>
      <SetRow label="Works on">
        <div className="cset-days" role="group" aria-label="Works on">
          {DAYS.map((d, i) => (
            <button key={i} type="button" aria-pressed={days.includes(i)} aria-label={DAY_NAMES[i]} title={DAY_NAMES[i]} onClick={() => toggleDay(i)}>
              {d}
            </button>
          ))}
        </div>
      </SetRow>
    </SetSection>
  );
}

/* ── What it knows ── */
function Knows({ m, set, confirm }: { m: ManagerView; set: Setters["set"]; confirm: ReturnType<typeof useConfirm>[0] }) {
  const lines = [...(m.notes?.learned ?? []), ...(m.notes?.next ?? []).map((n) => n.text)];
  return (
    <SetSection
      action={
        lines.length ? (
          <Button variant="outline" size="sm" onClick={() => confirm({ title: "Forget everything it learned?", body: "Its notes on this project go. Plans and settings stay.", action: "Forget", onConfirm: () => set({ forget: "all" }) })}>
            Forget everything
          </Button>
        ) : undefined
      }
    >
      {!lines.length && <SetRow label="Nothing yet" />}
      {lines.map((l) => (
        <SetRow key={l} label={l} className="cset-note">
          <Button variant="ghost" size="sm" onClick={() => set({ forget: l })}>
            Forget
          </Button>
        </SetRow>
      ))}
    </SetSection>
  );
}

/* ── Small parts ── */
const usd = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(n % 1 ? 2 : 0)}`);

/** A text field that saves when you leave it or press Enter, and follows the saved value when it changes elsewhere. */
function SavedInput({ value, onSave, label, max, id, className, placeholder, list }: { value: string; onSave: (v: string) => void; label: string; max: number; id?: string; className?: string; placeholder?: string; list?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => {
    const t = v.trim();
    if (t !== value) onSave(t);
  };
  return (
    <Input
      {...(id ? { id } : {})}
      {...(className ? { className } : {})}
      {...(placeholder ? { placeholder } : {})}
      {...(list ? { list } : {})}
      aria-label={label}
      value={v}
      maxLength={max}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.preventDefault(), save(), (e.target as HTMLInputElement).blur());
        if (e.key === "Escape") setV(value);
      }}
    />
  );
}

function SavedText({ value, onSave, label, max, rows, placeholder }: { value: string; onSave: (v: string) => void; label: string; max: number; rows: number; placeholder: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <textarea className="cset-text" aria-label={label} rows={rows} maxLength={max} placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} />;
}

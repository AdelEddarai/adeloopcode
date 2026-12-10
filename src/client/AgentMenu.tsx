import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ENGINE_NAMES, MAIN_LANE, type EngineTool } from "../types.js";
import { LIMIT_WORDS, modelMeta, toolName } from "../model-meta.js";
import type { ChipAgent, HowMenuProps, MenuModel, MenuModelRow, OwnModelLike, WhoMenuProps } from "./AgentChip.js";
import { sourceOf } from "./AgentModelPicker.js";
import { Icon, type IconName } from "./icons.js";
import { fitMenu, keyWords, MAIN_ROWS, matches, MENU, menuKey, placeMenu } from "./model-menu-fit.js";
import { uiZoom, useDismiss } from "./ui.js";
import "./agent-menu.css";
import { ExperimentalTag, FREEHAND_HELP } from "./freehand.js";

/**
 * The two chips' menus (AgentChip.tsx), loaded when first opened. Each is a short column anchored to its own chip: its left edge on
 * the chip's, 8px above the chip, kept 8px inside the window (the refined design, designs/agent-menu r1–r8, c4).
 *
 * The model menu never grows past 420px or the room above the box (Arun, 2026-12-06: "looks good but try to cap the height....").
 * Default and the tool's main models are shown, at most six; the rest fold under More models, which replaces the list in place
 * with a row back, never a longer menu. When the room is short still, only the list scrolls, with a fade; the header, the settings
 * and the footer stay where they are.
 */

type Close = { anchor: HTMLElement | null; onClose: () => void; keys?: boolean };
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const K = keyWords(mac);

/** Where a menu sits over its chip, kept there as the window changes; and the room above the box, for the menu's height. */
function useAnchor(anchor: HTMLElement | null, width: number): { style: CSSProperties; room: number } {
  const measure = () => {
    const z = uiZoom();
    const chip = anchor?.getBoundingClientRect();
    // Right over its own chip, 8px above it, not over the box's top edge (Arun, 2026-12-06: "make sure this stuff appears direcrlt
    // over the button as well").
    // A chip not laid out yet (a window just resized) has no box: the composer's top stands in until the next frame measures it.
    const box = chip?.height ? chip : (anchor?.closest(".composer-box") ?? anchor)?.getBoundingClientRect();
    const view = { width: innerWidth / z, height: innerHeight / z };
    const top = (box?.height ? box.top : innerHeight) / z;
    const at = placeMenu({ left: (chip?.left ?? 8) / z }, { top }, view, width);
    return { style: { left: at.left, bottom: at.bottom, width: at.width, top: "auto" } as CSSProperties, room: top };
  };
  const [at, setAt] = useState(measure);
  useLayoutEffect(() => {
    const again = () => setAt(measure());
    again();
    const f = requestAnimationFrame(again);
    addEventListener("resize", again);
    return () => (cancelAnimationFrame(f), removeEventListener("resize", again));
  }, [anchor]); // eslint-disable-line react-hooks/exhaustive-deps
  return at;
}

const Kbd = ({ children }: { children: ReactNode }) => <kbd className="amm-kbd">{children}</kbd>;

// ── The agent menu (c4) ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The agents here, each with what it is doing; Everyone; the people here; Add an agent. 1–9 jump to one. */
export function WhoMenu(p: WhoMenuProps & Close) {
  const pop = useRef<HTMLDivElement>(null);
  useDismiss(pop, p.onClose, p.anchor, { trap: true });
  const { style } = useAnchor(p.anchor, 264);
  const pick = (f: () => void) => () => (f(), p.onClose());
  // The keyed rows, in order: each agent, then Everyone.
  const keyed: (() => void)[] = [...p.agents.map((a) => a.onSelect), ...(p.everyone ? [p.everyone.onSelect] : [])].slice(0, 9);
  const walk = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const rows = [...(pop.current?.querySelectorAll<HTMLButtonElement>("[data-row]:not(:disabled)") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[at < 0 ? 0 : (at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
    } else if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const f = keyed[Number(e.key) - 1];
      if (f) (e.preventDefault(), f(), p.onClose());
    }
  };
  const row = (a: ChipAgent, i: number) => (
    <button key={a.id} type="button" data-row className="amm-row who" data-on={a.on || undefined} role="menuitemradio" aria-checked={a.on} title={a.title} autoFocus={a.on} onClick={pick(a.onSelect)}>
      <span className="amm-ck">{a.on && <Icon name="check" size={13} />}</span>
      <span className="amm-mark" aria-hidden="true">{a.mark}</span>
      <span className="amm-name">{a.name}</span>
      {a.held && (
        <span className="amm-held" title="Not on Full access">
          <Icon name="shield" size={13} />
        </span>
      )}
      <span className="amm-word" data-needs={a.now.phase === "needs" || undefined}>
        {/^(working|needs|waiting|paused|failed|limited|offline)$/.test(a.now.phase) ? a.now.word : "Idle"}
      </span>
      {i < 9 && <Kbd>{i + 1}</Kbd>}
    </button>
  );
  return createPortal(
    <div ref={pop} className="amm who-menu" style={style} role="menu" aria-label="Who it goes to" onKeyDown={walk}>
      <div className="amm-list">
        {p.agents.map(row)}
        {(p.everyone || p.people || p.onAdd) && <div className="amm-sep" role="separator" />}
        {p.everyone && (
          <button type="button" data-row className="amm-row who" data-on={p.everyone.on || undefined} role="menuitemradio" aria-checked={p.everyone.on} autoFocus={p.everyone.on} onClick={pick(p.everyone.onSelect)}>
            <span className="amm-ck">{p.everyone.on && <Icon name="check" size={13} />}</span>
            <span className="amm-mark" aria-hidden="true">
              <Icon name="users" size={14} />
            </span>
            <span className="amm-name">Everyone</span>
            {p.agents.length < 9 && <Kbd>{p.agents.length + 1}</Kbd>}
          </button>
        )}
        {p.people && (
          <button type="button" data-row className="amm-row who" data-on={p.people.on || undefined} role="menuitemradio" aria-checked={p.people.on} title="No agent reads it" onClick={pick(p.people.onSelect)}>
            <span className="amm-ck">{p.people.on && <Icon name="check" size={13} />}</span>
            <span className="amm-mark" aria-hidden="true">
              <Icon name="message" size={14} />
            </span>
            <span className="amm-name">The people here</span>
          </button>
        )}
        {p.onAdd && (
          <button type="button" data-row className="amm-row who amm-add" role="menuitem" onClick={(e) => (p.onAdd!(e.currentTarget.getBoundingClientRect()), p.onClose())}>
            <span className="amm-ck" />
            <span className="amm-mark" aria-hidden="true">
              <Icon name="plus" size={14} />
            </span>
            <span className="amm-name">Add an agent</span>
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ── The model menu (r1–r8) ───────────────────────────────────────────────────────────────────────────────────────────────────

type Item =
  | { kind: "default" }
  | { kind: "model"; row: MenuModelRow }
  | { kind: "group"; label: string }
  | { kind: "more"; count: number }
  | { kind: "back"; label: string }
  | { kind: "add" }
  | { kind: "account"; id: string };

type Tip = { title: string; lines: string[]; y: number; h: number };

const Strength = ({ n }: { n: number }) => (
  <span className="amm-str" aria-label={LIMIT_WORDS[n] || undefined}>
    {n > 0 && [1, 2, 3].map((i) => <i key={i} data-on={i <= n || undefined} />)}
  </span>
);

/**
 * Your own models, each under where it runs: "Anthropic key", "Ollama on this computer" ("This computer (localhost:8080)" says it
 * already), with the model's own name in the mono column and its window where its owner set one.
 */
function withOwn(m: MenuModel): MenuModel {
  if (!m.own) return m;
  const where = (o: OwnModelLike) => {
    const from = sourceOf(o);
    return o.local ? (/^This computer/.test(from) ? from : `${from} on this computer`) : `${from} key`;
  };
  const by = new Map(m.own.map((o) => [o.choice, o]));
  const rows = m.rows
    .map((r) => {
      const o = by.get(r.id);
      if (!o) return r;
      const w = o.ctx?.window;
      return { ...r, blurb: `${o.model} · ${where(o)}`, group: where(o), tool: o.model.split("/").pop() || o.model, ...(w ? { ctx: w >= 1e6 ? `${Math.round(w / 1e6)}M` : `${Math.round(w / 1e3)}k` } : {}) };
    })
    .sort((x, y) => (x.group ?? "").localeCompare(y.group ?? ""));
  return { ...m, rows };
}

/** The model in use, for its tooltip: since when, and how many steps it took today. */
function factsOf(h: NonNullable<HowMenuProps["model"]["history"]>): string {
  const at = h.events.find((e) => e.seq === h.since)?.ts;
  const day = new Date().setHours(0, 0, 0, 0);
  const steps = h.events.filter((e) => e.ts >= day && (e.lane ?? MAIN_LANE) === h.lane && e.body.type === "instructions.delivered").length;
  return [at ? `In use since ${new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "", steps ? `${steps} step${steps === 1 ? "" : "s"} today` : ""].filter(Boolean).join(" · ");
}

const ACCESS_ICON: Record<string, IconName> = { plan: "eye", edits: "hand", full: "zap" };
const short = (label: string) => (label === "Medium" ? "Med" : label);
const pct = (used?: number) => (used === undefined ? null : Math.max(0, Math.min(100, Math.round((1 - used) * 100))));
const clock = (ms: number) => new Date(ms).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

export function HowMenu(p: HowMenuProps & Close) {
  const pop = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDismiss(pop, p.onClose, p.anchor, { trap: true });
  const { style, room } = useAnchor(p.anchor, MENU.width);
  const [query, setQuery] = useState("");
  const [sub, setSub] = useState<"more" | "accounts" | null>(null);
  const [hl, setHl] = useState(-1);
  const [tip, setTip] = useState<Tip | null>(null);
  const [ends, setEnds] = useState({ top: true, end: true });
  const m = useMemo(() => withOwn(p.model), [p.model]);
  const tool = m.tool as EngineTool | "";
  const next = m.next !== undefined && m.next !== m.now ? m.next : undefined;
  const accounts = p.accounts && p.accounts.rows.length > 1 ? p.accounts : null;

  // Default and the main models, at most six; the one in use (or picked for next) shown among them even when it is an older one.
  const { main, more } = useMemo(() => {
    const keep = m.rows.filter((r) => !r.more).slice(0, MAIN_ROWS);
    const want = [m.now, next].filter((id): id is string => !!id && !keep.some((r) => r.id === id)).map((id) => m.rows.find((r) => r.id === id) ?? { id, label: id, blurb: "A model you typed" });
    const main = want.length ? [...keep.slice(0, MAIN_ROWS - want.length), ...want] : keep;
    return { main, more: m.rows.filter((r) => !main.includes(r)) };
  }, [m.rows, m.now, next]);

  const withGroups = (rows: MenuModelRow[]): Item[] => {
    const out: Item[] = [];
    let g: string | undefined;
    for (const row of rows) {
      if (row.group && row.group !== g) out.push({ kind: "group", label: row.group });
      g = row.group;
      out.push({ kind: "model", row });
    }
    return out;
  };
  const items: Item[] = query
    ? [...("default".includes(query.toLowerCase()) && !m.noDefault ? [{ kind: "default" } as Item] : []), ...m.rows.filter((r) => matches(query, { label: r.label, id: r.id })).map((row): Item => ({ kind: "model", row }))]
    : sub === "more"
      ? [{ kind: "back", label: "More models" }, ...withGroups(more)]
      : sub === "accounts" && accounts
        ? [{ kind: "back", label: "Account" }, ...accounts.rows.map((a): Item => ({ kind: "account", id: a.id }))]
        : [...(m.noDefault ? [] : [{ kind: "default" } as Item]), ...withGroups(main), ...(more.length ? [{ kind: "more", count: more.length } as Item] : []), ...(m.onAdd ? [{ kind: "add" } as Item] : [])];
  const live = items.map((it, i) => (it.kind === "group" ? -1 : i)).filter((i) => i >= 0);
  const found = query ? m.rows.filter((r) => matches(query, { label: r.label, id: r.id })).length : 0;

  // The keyboard's highlight starts on the model in use when opened with ⌘J; with the mouse there is none until it moves.
  useEffect(() => {
    if (!p.keys) return void setHl(-1);
    const at = items.findIndex((it) => (it.kind === "model" && it.row.id === m.now) || (it.kind === "default" && !m.now));
    setHl(at >= 0 ? at : (live[0] ?? -1));
  }, [query, sub]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (hl >= 0) list.current?.querySelector(`[data-i="${hl}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hl]);

  const settings = query || sub ? 0 : (p.effort ? 1 : 0) + (p.reach ? 1 : 0) + (accounts ? 1 : 0);
  const fit = fitMenu({ room, rows: items.filter((it) => it.kind !== "group").length + (m.locked && !query ? 1 : 0), groups: items.filter((it) => it.kind === "group").length, settings, search: !!query });
  const onScroll = () => {
    const el = list.current;
    if (el) setEnds({ top: el.scrollTop < 2, end: el.scrollTop + el.clientHeight >= el.scrollHeight - 2 });
  };
  useLayoutEffect(onScroll, [items.length, fit.list]);

  const efforts = p.effort ? [{ value: null, label: "Auto", title: "The agent decides how long to think for each step.", locked: false }, ...p.effort.options] : [];
  const setEffort = (i: number) => {
    const o = efforts[i];
    if (!o || !p.effort) return;
    if (o.locked) return p.effort.onLocked?.(o.title);
    p.effort.set(o.value as never);
  };
  const setAccess = (i: number) => {
    const r = p.reach?.rows[i];
    if (r && !r.disabled && !p.reach!.locked) p.reach!.set(r.id);
  };
  const choose = (it: Item | undefined) => {
    if (!it) return;
    if (it.kind === "default") return m.locked ? undefined : (m.set(""), p.onClose());
    if (it.kind === "model") return m.locked ? undefined : (m.set(it.row.id), p.onClose());
    // The row pressed goes with the list it was in: the keyboard stays in the menu, in its search field.
    if (it.kind === "more") return (setSub("more"), field.current?.focus());
    if (it.kind === "back") return (setSub(null), field.current?.focus());
    if (it.kind === "add") return (m.onAdd?.(), p.onClose());
    if (it.kind === "account" && accounts) {
      const a = accounts.rows.find((x) => x.id === it.id);
      if (a && !a.off && !accounts.disabled) accounts.set(a.id);
      setSub(null);
      field.current?.focus();
    }
  };

  const key = (e: ReactKeyboardEvent) => {
    const onMore = items[hl]?.kind === "more";
    const k = menuKey(e, { query, sub: !!sub, efforts: efforts.length, access: p.reach?.rows.length ?? 0, onMore });
    if (!k) return;
    // A button with the keyboard's focus presses itself on Enter: the menu doesn't press it again.
    if (k.do === "pick" && document.activeElement instanceof HTMLButtonElement && pop.current?.contains(document.activeElement) && hl < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const step = (by: number) => {
      const at = live.indexOf(hl);
      setHl(live[at < 0 ? (by > 0 ? 0 : live.length - 1) : (at + by + live.length) % live.length] ?? -1);
      field.current?.focus();
    };
    switch (k.do) {
      case "move":
        return step(k.by);
      case "pick":
        return choose(items[hl] ?? (query ? items[live[0] ?? -1] : undefined));
      case "close":
        return p.onClose();
      case "clear":
        return setQuery("");
      case "back":
        return setSub(null);
      case "open-more":
        return setSub("more");
      case "type":
        setSub(null);
        setQuery((q) => q + k.text);
        return field.current?.focus();
      case "erase":
        return setQuery((q) => q.slice(0, -1));
      case "effort":
        return setEffort(k.at);
      case "access":
        return setAccess(k.at);
    }
  };

  // One tooltip at a time, beside the menu where there is room, else just under the row it is about.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hover = (el: HTMLElement, t: Omit<Tip, "y" | "h"> | null) => {
    if (timer.current) clearTimeout(timer.current);
    if (!t) return setTip(null);
    const top = pop.current?.getBoundingClientRect().top ?? 0;
    const r = el.getBoundingClientRect();
    const z = uiZoom();
    timer.current = setTimeout(() => setTip({ ...t, y: (r.top - top) / z, h: r.height / z }), 380);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const tipStyle = (): CSSProperties | null => {
    const r = pop.current?.getBoundingClientRect();
    if (!tip || !r) return null;
    const z = uiZoom();
    const w = 240;
    if (r.left / z >= w + 16) return { right: "calc(100% + 8px)", top: tip.y, width: w };
    if (innerWidth / z - r.right / z >= w + 16) return { left: "calc(100% + 8px)", top: tip.y, width: w };
    return { left: 16, right: 16, top: tip.y + tip.h + 4 };
  };

  const modelTip = (row: MenuModelRow): Omit<Tip, "y" | "h"> => {
    const meta = modelMeta(row.id, row.blurb);
    const ctx = row.ctx || meta.ctx;
    const facts = row.id === m.now && m.history ? factsOf(m.history) : "";
    const blurb = row.blurb && row.blurb !== row.id ? row.blurb : "";
    return { title: row.id === m.now ? `${row.label} · in use` : row.label, lines: [facts || blurb, [ctx && ctx !== "varies" ? `${ctx} context` : ctx === "varies" ? "Context varies with the model picked" : "", LIMIT_WORDS[meta.strength]].filter(Boolean).join(" · ")].filter(Boolean) };
  };

  const rowFor = (it: Item, i: number) => {
    const on = i === hl;
    const common = { "data-i": i, "data-hl": on || undefined, onMouseMove: () => hl !== i && setHl(i) } as const;
    if (it.kind === "group")
      return (
        <div key={`g-${it.label}-${i}`} className="amm-group" role="presentation">
          {it.label}
        </div>
      );
    if (it.kind === "default") {
      return (
        <button key="default" type="button" className="amm-row" {...common} data-on={!m.now || undefined} data-faint={(!m.now && next !== undefined) || undefined} role="menuitemradio" aria-checked={!m.now} disabled={!!m.locked} onMouseEnter={(e) => hover(e.currentTarget, { title: "Default", lines: [`Whatever ${tool ? ENGINE_NAMES[tool] : "Friday Code"} is set to use${m.defaultIs ? `: ${m.defaultIs} now` : ""}.`] })} onMouseLeave={(e) => hover(e.currentTarget, null)} onClick={() => choose(it)}>
          <span className="amm-ck">{!m.now && <Icon name="check" size={13} />}</span>
          <span className="amm-name">
            Default
            {m.defaultIs && (
              <span className="amm-res">
                <Icon name="arrowRight" size={11} />
                {m.defaultIs}
              </span>
            )}
            {next === "" && <span className="amm-tag">{m.nextWhen === "run" ? "after this run" : "next step"}</span>}
          </span>
          <span className="amm-why">your default</span>
        </button>
      );
    }
    if (it.kind === "model") {
      const r = it.row;
      const meta = modelMeta(r.id, r.blurb);
      const isOn = r.id === m.now;
      return (
        <button key={r.id} type="button" className="amm-row amm-model" {...common} data-on={isOn || undefined} data-faint={(isOn && next !== undefined) || undefined} role="menuitemradio" aria-checked={isOn} disabled={!!m.locked} onMouseEnter={(e) => hover(e.currentTarget, modelTip(r))} onMouseLeave={(e) => hover(e.currentTarget, null)} onClick={() => choose(it)}>
          <span className="amm-ck">{isOn && <Icon name="check" size={13} />}</span>
          <span className="amm-name">
            <span className="amm-label">{r.label}</span>
            {next === r.id && <span className="amm-tag">{m.nextWhen === "run" ? "after this run" : "next step"}</span>}
          </span>
          <span className="amm-tool">{r.tool ?? (r.id === "auto" ? "auto" : toolName(r.id))}</span>
          <Strength n={meta.strength} />
          <span className="amm-ctx">{r.ctx || meta.ctx}</span>
        </button>
      );
    }
    if (it.kind === "more")
      return (
        <button key="more" type="button" className="amm-row amm-more" {...common} role="menuitem" aria-haspopup="menu" onClick={() => choose(it)}>
          <span className="amm-ck" />
          <span className="amm-name amm-mu">More models</span>
          <span className="amm-count">
            {it.count}
            <Icon name="chevronRight" size={12} />
          </span>
        </button>
      );
    if (it.kind === "back")
      return (
        <button key="back" type="button" className="amm-row amm-back" {...common} role="menuitem" onClick={() => choose(it)}>
          <span className="amm-ck">
            <Icon name="arrowLeft" size={13} />
          </span>
          <span className="amm-name amm-mu">{it.label}</span>
        </button>
      );
    if (it.kind === "add")
      return (
        <button key="add" type="button" className="amm-row amm-more" {...common} role="menuitem" onClick={() => choose(it)}>
          <span className="amm-ck">
            <Icon name="plus" size={13} />
          </span>
          <span className="amm-name amm-mu">Add a key or a local model</span>
        </button>
      );
    const a = accounts!.rows.find((x) => x.id === it.id)!;
    const left = pct(a.used);
    return (
      <button key={a.id} type="button" className="amm-row amm-acct-row" {...common} data-on={a.id === accounts!.now || undefined} data-off={a.out || a.off || undefined} role="menuitemradio" aria-checked={a.id === accounts!.now} disabled={!!accounts!.disabled || a.off} title={accounts!.disabled ?? a.email} onClick={() => choose(it)}>
        <span className="amm-ck">{a.id === accounts!.now && <Icon name="check" size={13} />}</span>
        <span className="amm-name">
          <span className="amm-label">{a.label}</span>
          {a.plan && <span className="amm-plan">{a.plan}</span>}
        </span>
        {a.out || a.off ? (
          <span className="amm-why">{a.note}</span>
        ) : left !== null ? (
          <>
            <span className="amm-bar">
              <i style={{ width: `${left}%` }} />
            </span>
            <span className="amm-pct">{left}%</span>
          </>
        ) : null}
      </button>
    );
  };

  const nowAcct = accounts?.rows.find((a) => a.id === accounts.now);
  const acctLeft = pct(nowAcct?.used);
  const effortNow = p.effort ? efforts.findIndex((o) => o.value === p.effort!.now) : -1;
  const ts = tipStyle();
  const footer = query ? ["↑↓ move", "↵ pick", "esc clear"] : sub ? ["← back", "↑↓ move", "↵ pick"] : ["Type to search", "↑↓ move", "↵ pick", ...(p.effort ? [`0–${efforts.length - 1} effort`] : []), ...(p.reach ? [`${K.alt}1–${p.reach.rows.length} access`] : [])];

  return createPortal(
    <div ref={pop} className="amm how-menu" style={{ ...style, maxHeight: fit.max }} role="dialog" aria-label={`${p.agent.name}'s model, effort, access and account`} data-keys={p.keys || undefined} onKeyDown={key}>
      <div className="amm-head">
        <span className="amm-mark" aria-hidden="true">{p.agent.mark}</span>
        <span className="amm-head-name">{p.agent.name}</span>
        {nowAcct && (
          <>
            <span className="amm-dot">·</span>
            <span>{nowAcct.label}</span>
          </>
        )}
        <span className="amm-sp" />
        {/* Freehand for this session (freehand.tsx): a small switch in the header, so the menu's rows and height stay as they are. */}
        {p.reach?.freehand && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={p.reach.freehand.on}
            className="amm-free"
            aria-label="Freehand"
            disabled={!!p.reach.freehand.locked}
            onMouseEnter={(e) => hover(e.currentTarget, { title: "Freehand", lines: [p.reach!.freehand!.locked ?? FREEHAND_HELP] })}
            onMouseLeave={(e) => hover(e.currentTarget, null)}
            onClick={() => p.reach!.freehand!.set(!p.reach!.freehand!.on)}
          >
            <Icon name="flask" size={12} />
            <span>Freehand</span>
            <ExperimentalTag />
            <span className="amm-free-sw" data-on={p.reach.freehand.on || undefined} aria-hidden="true">
              <i />
            </span>
          </button>
        )}
        {p.keys && <Kbd>{K.mod}J</Kbd>}
      </div>
      <div className="amm-search" data-shown={!!query || undefined}>
        <Icon name="search" size={12} />
        <input ref={field} autoFocus aria-label="Search models" value={query} onChange={(e) => (setQuery(e.target.value.trimStart()), setSub(null))} spellCheck={false} autoComplete="off" />
        <span className="amm-sp" />
        {query && (
          <span className="amm-count-of">
            {found} of {m.rows.length}
          </span>
        )}
      </div>
      {m.locked && !query && <div className="amm-note">{m.locked}</div>}
      <div ref={list} className="amm-list amm-models" role="menu" aria-label="Models" style={{ maxHeight: fit.list }} data-scrolls={fit.scrolls || undefined} data-top={ends.top || undefined} data-end={ends.end || undefined} onScroll={onScroll} onMouseLeave={() => setHl(-1)}>
        {items.map(rowFor)}
        {query && !found && <div className="amm-empty">No model matches “{query}”</div>}
      </div>
      {settings > 0 && (
        <div className="amm-sets">
          {p.effort && (
            <div className="amm-set">
              <span className="amm-lab">
                Effort
                {p.keys && <Kbd>0–{efforts.length - 1}</Kbd>}
              </span>
              <div className="amm-seg" role="radiogroup" aria-label="Effort" style={{ gridTemplateColumns: `repeat(${efforts.length}, minmax(0, 1fr))` }}>
                {efforts.map((o, i) => (
                  <button key={o.label} type="button" role="radio" aria-checked={i === effortNow} data-on={i === effortNow || undefined} data-locked={o.locked || undefined} aria-label={o.label} onMouseEnter={(e) => hover(e.currentTarget.parentElement!, { title: `${o.label} effort`, lines: [o.title] })} onMouseLeave={(e) => hover(e.currentTarget, null)} onClick={() => setEffort(i)}>
                    {short(o.label)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {p.reach && (
            <div className="amm-set">
              <span className="amm-lab">
                Access
                {p.reach.queued ? <span className="amm-after">after this run</span> : p.keys && <Kbd>{K.alt}1–{p.reach.rows.length}</Kbd>}
              </span>
              <div className="amm-seg" role="radiogroup" aria-label="Access" style={{ gridTemplateColumns: `repeat(${p.reach.rows.length}, minmax(0, 1fr))` }}>
                {p.reach.rows.map((r, i) => (
                  <button key={r.id} type="button" role="radio" aria-checked={p.reach!.now === r.id} data-on={p.reach!.now === r.id || undefined} data-queued={p.reach!.queued === r.id || undefined} disabled={!!r.disabled || !!p.reach!.locked} aria-label={r.label} onMouseEnter={(e) => hover(e.currentTarget.parentElement!, { title: r.label, lines: [r.disabled ?? p.reach!.locked ?? r.title, ...(p.reach!.running ? ["Changing it restarts the agent, so it waits for this run to end."] : [])] })} onMouseLeave={(e) => hover(e.currentTarget, null)} onClick={() => setAccess(i)}>
                    <Icon name={ACCESS_ICON[r.id] ?? "zap"} size={12} />
                    <span>{r.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {accounts && nowAcct && (
            <div className="amm-set">
              <span className="amm-lab">Account</span>
              <button
                type="button"
                className="amm-acct"
                aria-label={`Account: ${nowAcct.label}${acctLeft !== null ? `, ${acctLeft}% left` : ""}`}
                disabled={!!accounts.disabled}
                title={accounts.disabled}
                onMouseEnter={(e) => hover(e.currentTarget, { title: `${nowAcct.label}${nowAcct.plan ? ` · ${nowAcct.plan} plan` : ""}`, lines: [[acctLeft !== null ? `${acctLeft}% of this ${nowAcct.window ?? "week"} left` : nowAcct.note ?? "", nowAcct.resets ? `resets ${clock(nowAcct.resets)}` : ""].filter(Boolean).join(" · ")].filter(Boolean) })}
                onMouseLeave={(e) => hover(e.currentTarget, null)}
                onClick={() => (setSub("accounts"), field.current?.focus())}
              >
                <span className="amm-label">{nowAcct.label}</span>
                {nowAcct.plan && <span className="amm-plan">{nowAcct.plan}</span>}
                <span className="amm-sp" />
                {acctLeft !== null && (
                  <>
                    <span className="amm-bar">
                      <i style={{ width: `${acctLeft}%` }} />
                    </span>
                    <span className="amm-pct">{acctLeft}%</span>
                  </>
                )}
                <Icon name="chevronDown" size={12} className="amm-chev" />
              </button>
            </div>
          )}
        </div>
      )}
      <div className="amm-foot" aria-hidden="true">
        {footer.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
      {tip && ts && (
        <div className="amm-tip" role="tooltip" style={ts}>
          <div className="amm-tip-t">{tip.title}</div>
          {tip.lines.map((l) => (
            <div key={l} className="amm-tip-l">
              {l}
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon, LogOutIcon, SearchIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import "./settings-polish.css";
import { Callout, dangerOutline, Note, PageHeader, SettingsGroup, SettingsRow, surface } from "@/components/dass";
import { Button, Input, Choice, StateBadge } from "./settings-kit.js";
import { useIntent } from "./intent.js";
import { ENGINE_MODELS, ENGINE_NAMES, ENGINE_TOOLS } from "../types.js";
import { FIRST_TOOLS } from "./engines.js";
import { Avatar, FridayMark, Icon } from "./icons.js";
import type { Identity } from "./storage.js";
import { Hint, Skeleton, SkeletonLines, barHeight } from "./ui.js";
import { EngineMark } from "./BrandMarks.js";
import type { WorkspaceUsage } from "./workspace-types.js";
import { isLocal, planLimits, planNow, startTeam } from "./edition.js";
import { ANCHORS, GROUPS, SECTIONS, sectionsMatching, settingsSection } from "./settings-sections.js";
import { Marked, PageTitle, SearchWords, SetRow, Status } from "./settings/kit.js";
import { SETTINGS, settingsMatching, type SettingDef } from "./settings/registry.js";
import { ToolsReadyBadge } from "./SettingsComputer.js";
import { AboutPage, AgentsPage, ChecksPage, ConnectionsPage, DataPage, DevicesPage, GeneralPage, ToolsPage } from "./settings/pages.js";
export { SECTIONS, sectionsMatching, settingsSection };

/** What a section a plan doesn't have would hold, said as a sentence of its own. */
let MISSING: Record<string, string> = {};

export interface Me {
  id: string;
  name: string;
  email?: string;
  provider?: string;
  avatar?: string;
}

/**
 * Settings, as a page of its own, with an address for every page (`?view=settings&section=general`).
 *
 * Eight pages where there were 21 (Arun, 2026-12-04, approving the redesign mock: "your mockups of settings ... is good"): the
 * side list stays put while a page scrolls, and the search finds single settings, each with its own control in the results, the
 * pages without one faded and the rest counted. At a phone's width the search sits on top and the pages are one row of pills.
 *
 * Anything that belongs to one session (which agent, which folder) stays in that session. What is here is about you, the
 * workspace, or this computer, and a control is only here when it does what it says.
 */
export function SettingsPage({
  identity,
  workspace,
  section,
  onSection,
  onRename,
}: {
  identity: Identity;
  workspace: WorkspaceUsage | null;
  section: string;
  /** Go to a page: a navigation, so Back returns to the one before. */
  onSection: (id: string) => void;
  /** May return the save itself, so "Saved" waits for it and a failure is said. */
  onRename: (name: string) => void | Promise<unknown>;
}) {
  const [me, setMe] = useState<Me | null>(null);
  const [q, setQ] = useState("");
  const page = useRef<HTMLDivElement>(null);
  // Where focus lands: Settings opened as a whole puts it in the search; a page asked for by name (a link, the palette, an
  // upgrade prompt) puts it on that page's title; a click in the list leaves it where it is.
  const search = useRef<HTMLInputElement>(null);
  // Narrow, the pages are one row of pills that scrolls sideways: the page showing is kept in view (it was cut at the edge).
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = tabs.current;
    if (!list) return;
    const show = () => {
      const on = list.querySelector<HTMLElement>(".set-nav-item[data-active]");
      if (!on || list.scrollWidth <= list.clientWidth) return;
      const l = on.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft, r = l + on.offsetWidth;
      if (l < list.scrollLeft + 24) list.scrollTo({ left: Math.max(0, l - 24) });
      else if (r > list.scrollLeft + list.clientWidth - 24) list.scrollTo({ left: r - list.clientWidth + 24 });
    };
    show();
    // And when the window narrows into the row of pills.
    const ro = new ResizeObserver(show);
    ro.observe(list);
    return () => ro.disconnect();
  }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const head = useRef<HTMLHeadingElement>(null);
  const took = useRef(false);
  useIntent("settings-search", () => ((took.current = true), requestAnimationFrame(() => search.current?.focus())));
  useIntent("settings-section", () => ((took.current = true), requestAnimationFrame(() => head.current?.focus({ preventScroll: true }))));
  useEffect(() => {
    if (!took.current) requestAnimationFrame(() => head.current?.focus({ preventScroll: true }));
  }, []);
  useEffect(() => {
    fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => b?.user && setMe(b.user))
      .catch(() => {});
  }, []);
  // "/" anywhere on Settings but in a text box puts you in the search.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      search.current?.focus();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  // On Solo, what is about Friday's own agent (its defaults, and the allowance it spends) isn't there, and a personal workspace has
  // nobody to manage. A team whose plan lapsed keeps Members: it still has people in it. Checks & review is this computer's.
  const solo = planLimits(planNow(workspace)).fridayAgent === "none";
  const hidden = new Set([...(solo ? ["defaults", "integrations", "usage", ...(workspace?.personal !== false ? ["members"] : [])] : []), ...(isLocal() ? [] : ["checks"])]);
  const sections = SECTIONS.filter((s) => !hidden.has(s.id));
  const current = sections.find((s) => s.id === section) ?? sections[0]!;
  // A link to a page this plan does not have says so, rather than showing another under a URL that still says usage.
  const missing = hidden.has(section) ? SECTIONS.find((s) => s.id === section) : undefined;

  const query = q.trim().toLowerCase();
  const words = useMemo(() => query.split(/\s+/).filter(Boolean), [query]);
  const found = useMemo(() => settingsMatching(query, sections), [query, sections.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => found.reduce((m, s) => m.set(s.page, (m.get(s.page) ?? 0) + 1), new Map<string, number>()), [found]);

  // A setting to land on once its page is showing: a search result's chevron, or an old section's card (ANCHORS).
  const [target, setTarget] = useState<{ page: string; setting?: string; anchor?: string } | null>(() => {
    const asked = typeof location !== "undefined" ? new URLSearchParams(location.search).get("section") : null;
    return asked && ANCHORS[asked] ? { page: settingsSection(asked), anchor: ANCHORS[asked] } : null;
  });
  useEffect(() => {
    const on = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: string }>).detail?.tab;
      if (tab && ANCHORS[tab]) setTarget({ page: settingsSection(tab), anchor: ANCHORS[tab] });
    };
    addEventListener("friday:settings", on);
    return () => removeEventListener("friday:settings", on);
  }, []);
  // A new page starts at its top, unless it was opened at a setting. In braces: a newer scrollTo returns a promise.
  useEffect(() => {
    if (!target || target.page !== current.id) page.current?.scrollTo({ top: 0 });
  }, [current.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!target || target.page !== current.id || query) return;
    let tries = 0;
    let flash = 0;
    const look = () => {
      const el = page.current;
      // A setting's own row, else the section it is (This computer: id set-this-computer).
      const row = el?.querySelector<HTMLElement>(target.setting ? `.set-main [data-setting="${target.setting}"], .set-main #set-${target.setting}` : `#set-${target.anchor}`);
      if (!row) {
        if (++tries < 30) timer = window.setTimeout(look, 100);
        else setTarget(null);
        return;
      }
      // Folded under More: opened, so the row is there to see.
      for (let d = row.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
      row.scrollIntoView({ block: target.setting ? "center" : "start" });
      if (target.setting) {
        row.classList.add("set-row-hit");
        flash = window.setTimeout(() => row.classList.remove("set-row-hit"), 1800);
      }
      setTarget(null);
    };
    let timer = window.setTimeout(look, 30);
    return () => (clearTimeout(timer), void flash);
  }, [target, current.id, query]);
  const go = (s: SettingDef) => {
    setQ("");
    setTarget({ page: s.page, setting: s.id });
    if (s.page !== current.id) onSection(s.page);
  };
  const pick = (id: string) => {
    setQ("");
    onSection(id);
  };

  const groups = GROUPS.map((g) => sections.filter((s) => s.group === g)).filter((x) => x.length);
  return (
    <div className="page settings-page set-page" ref={page}>
      <div className="set-shell">
        <nav className="set-nav" aria-label="Settings sections">
          <h1 className="set-nav-title page-top">Settings</h1>
          <div className="set-search" data-filled={q ? "" : undefined}>
            <SearchIcon className="set-search-icon" aria-hidden />
            <input
              value={q}
              ref={search}
              placeholder="Search settings"
              aria-label="Search settings"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && found[0]) go(found[0]);
                if (e.key === "Escape") setQ("");
              }}
            />
            {q ? (
              <button type="button" className="set-search-clear" aria-label="Clear search" onClick={() => (setQ(""), search.current?.focus())}>
                <XIcon />
              </button>
            ) : (
              <kbd className="set-search-key" aria-hidden>
                /
              </kbd>
            )}
          </div>
          <div className="set-nav-list" ref={tabs}>
            {groups.map((items, gi) => (
              <div key={items[0]!.group} className="set-nav-group" role="group" aria-label={items[0]!.group} data-first={gi === 0 || undefined}>
                {items.map((s) => {
                  const on = !query && s.id === current.id && !missing;
                  const n = counts.get(s.id) ?? 0;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className="set-nav-item"
                      data-active={on || undefined}
                      data-dim={(query && !n) || undefined}
                      aria-current={on ? "page" : undefined}
                      onClick={() => pick(s.id)}
                    >
                      <Icon name={s.icon} size={16} />
                      <span className="set-nav-label">{s.label}</span>
                      {query && n > 0 && <span className="set-nav-count">{n}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {/* Said to a screen reader as the results change: how many settings the words found. */}
          <p className="sr-only" role="status">
            {query ? (found.length ? `${found.length} setting${found.length === 1 ? "" : "s"} found` : "No setting matches") : ""}
          </p>
        </nav>

        <div className="set-main">
          {query ? (
            <SearchResults words={words} found={found} sections={sections} identity={identity} q={q} onGo={go} />
          ) : missing ? (
            <>
              <PageTitle title={missing.label} titleRef={head} />
              <p className="set-missing">{MISSING[missing.id] ?? `${missing.label} comes with a Team plan.`}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => onSection("general")}>Back to General</Button>
                <Button size="sm" onClick={() => startTeam()}>
                  See plans
                </Button>
              </div>
            </>
          ) : (
            <>
              <PageTitle title={current.label} titleRef={head} {...(current.id === "tools" ? { badge: <ToolsReadyBadge identity={identity} /> } : {})} />
              <div className="set-page-body">
                {current.id === "general" && <GeneralPage identity={identity} />}
                {current.id === "tools" && <ToolsPage identity={identity} workspace={workspace} />}
                {current.id === "agents" && <AgentsPage identity={identity} solo={solo} onUsage={() => onSection("usage-limits")} />}
                {current.id === "checks" && <ChecksPage identity={identity} />}
                {current.id === "connections" && <ConnectionsPage identity={identity} />}
                {current.id === "devices" && <DevicesPage identity={identity} />}
                {current.id === "data" && <DataPage identity={identity} />}
                {current.id === "about" && <AboutPage {...(!isLocal() ? { onReplayTour: () => window.dispatchEvent(new Event("friday:tour")) } : {})} />}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * What a search found, under each page and with its card said under it: a switch or a choice changes right here; the chevron goes
 * to the setting on its page.
 */
function SearchResults({ words, found, sections, identity, q, onGo }: { words: string[]; found: SettingDef[]; sections: { id: string; label: string }[]; identity: Identity; q: string; onGo: (s: SettingDef) => void }) {
  const byPage = sections.map((p) => ({ p, items: found.filter((s) => s.page === p.id) })).filter((x) => x.items.length);
  return (
    <SearchWords.Provider value={words}>
      <PageTitle title="Search" badge={found.length ? <Status>{`${found.length} setting${found.length === 1 ? "" : "s"}`}</Status> : undefined} />
      {!found.length ? (
        <p className="set-missing">No setting matches “{q.trim()}”.</p>
      ) : (
        <div className="set-page-body" role="region" aria-label="Search results">
          {byPage.map(({ p, items }) => (
            <section key={p.id} className="set-sec" aria-label={p.label}>
              <div className="set-sec-head">
                <h3 className="set-sec-title set-sec-quiet">{p.label}</h3>
              </div>
              <div className="set-card2">
                {items.map((s) => (
                  <SetRow key={`${s.id}-${s.card}`} label={s.label} sub={s.card} className="set-result">
                    {s.control?.({ identity })}
                    <button type="button" className="set-go" aria-label={`Go to ${s.label}`} title={`Go to ${s.label}`} onClick={() => onGo(s)}>
                      <Icon name="chevronRight" size={16} />
                    </button>
                  </SetRow>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </SearchWords.Provider>
  );
}

function AccountTab({
  identity,
  me,
  onRename,
  solo,
}: {
  identity: Identity;
  me: Me | null;
  onRename: (n: string) => void | Promise<unknown>;
  solo: boolean;
}) {
  const [name, setName] = useState(identity.name);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const dirty = name.trim() && name.trim() !== identity.name;

  return (
    <section className="flex flex-col gap-5">
      <div className={cn(surface, "flex items-center gap-3.5 px-4 py-4")}>
        <Avatar name={identity.name || "?"} id={identity.id} size={44} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold text-[var(--ink)]">{identity.name || "Unnamed"}</div>
          <div className="truncate text-[13px] text-[var(--text-muted)]">{isLocal() ? "On this computer" : me?.email || "No email on this account"}</div>
        </div>
      </div>

      <SettingsGroup title="Account">
        <SettingsRow
          label="Display name"
          htmlFor="settings-display-name"
          hint={solo ? "How Friday greets you, and the name on your sessions." : "Teammates see this the next time you join a session."}
          onSubmit={async () => {
            if (!dirty || saving) return;
            // "Saved" once the save has said so: it used to be said straight away, and a name the server refused stayed "Saved".
            setSaving(true);
            setErr("");
            try {
              await onRename(name.trim());
              setSaved(true);
              setTimeout(() => setSaved(false), 2000);
            } catch (x) {
              setErr((x as Error).message || "Couldn't save the name. Try again.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <Input id="settings-display-name" className="h-8 w-56 text-[13px]" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" type="submit" disabled={!dirty || saving}>
            {saving ? "Saving…" : saved ? "Saved" : "Save"}
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <Note ok={false}>{err}</Note>

    </section>
  );
}



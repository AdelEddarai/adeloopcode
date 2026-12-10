import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Select } from "@/components/affect";
import type { CiSettings, CiWatch } from "../ci-fixer.js";
import { STAGE_ORDER, STAGE_WORD, parseTicketRef, readyLine, type TicketJob, type TicketSettings, type TicketStage } from "../tickets.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import { api } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { openOutside } from "./openOutside.js";
import { Switch } from "./settings-kit.js";
import { SetRow, SetSection } from "./settings/kit.js";
import { loadRecents, type Identity } from "./storage.js";
import { relTime } from "./ui.js";
import "./pr-commands.css";
import "./tickets.css";

/**
 * Ticket → PR and the CI fixer, on the page (ship-loop.ts; Arun, 2026-12-06: "Ticket to pr and ci fixer"). Four small parts, each where
 * it fits the Captains v5 design and nothing louder:
 *   TicketsSection   the Captains page's Tickets list: each ticket's stage on a six-step track with its time and agent, the plan card
 *                    with Start (and Split across N) while it plans, the pull request's line with Open PR, Merge and Ask for changes.
 *   FromTicketDialog "From a ticket" (⌘K, the Tickets list): a link or an id, read into its plan card, then Start.
 *   TicketStrip      a ticket's session: one line above the chat with where it stands, the same buttons, and its CI line.
 *   ShipSettings     Settings › Connections: Ticket to PR (auto start) and the CI fixer (on, which PRs, tries, the tool, a day's cap).
 * Live: each polls while it's on screen, so the stages move as the work does.
 */

export type ShipView = { settings: TicketSettings; ci: CiSettings; tickets: TicketJob[]; watches: CiWatch[]; linear: boolean };

/** The tickets and watched pull requests, read every few seconds while the page is visible. */
export function useShip(identity: Identity, every = 5000) {
  const [data, setData] = useState<ShipView | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<ShipView>(identity, "/api/tickets").then((d) => (setData(d), setErr("")), (e: Error) => setErr(e.message)), [identity]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), every);
    return () => clearInterval(t);
  }, [load, every]);
  return { data, err, load, setData };
}

const openSession = (sid: string, invite?: string) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid, ...(invite ? { invite } : {}) } }));
const watchOf = (t: TicketJob, watches: readonly CiWatch[]) => (t.prNumber ? watches.find((w) => w.ticket === t.id || w.id === `${t.repo}#${t.prNumber}`) : undefined);
const live = (s: TicketStage) => s === "building" || s === "checking" || s === "reviewing";

/** Six steps, Planning to Merged: the ones behind it filled, its own marked (moving while an agent works), Needs you in amber. */
export function StageTrack({ stage, history }: { stage: TicketStage; history?: TicketJob["history"] }) {
  const reached = new Set(history?.map((h) => h.stage));
  const at = STAGE_ORDER.indexOf(stage === "needs" ? ([...(history ?? [])].reverse().find((h) => STAGE_ORDER.includes(h.stage))?.stage ?? "building") : stage);
  return (
    <span className="tk-track" data-stage={stage} role="img" aria-label={`Stage: ${STAGE_WORD[stage]}`}>
      {STAGE_ORDER.map((s, i) => (
        <i key={s} data-on={i < at || (i === at && stage === "merged") || (reached.has(s) && i < at) ? "done" : i === at ? (stage === "needs" ? "need" : live(stage) ? "live" : "now") : undefined} title={STAGE_WORD[s]} />
      ))}
    </span>
  );
}

function PlanCard({ t, children }: { t: TicketJob; children?: ReactNode }) {
  return (
    <div className="tk-plan">
      <p className="tk-what">{t.plan.what}</p>
      {t.plan.files.length > 0 && (
        <p className="tk-files">
          {t.plan.files.map((f) => (
            <code key={f}>{f}</code>
          ))}
        </p>
      )}
      <div className="tk-done">
        <span className="tk-k">Done when</span>
        <ul>
          {t.plan.doneWhen.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </div>
      {t.note && <p className="tk-note">{t.note}</p>}
      {children}
    </div>
  );
}

/** What can be done with a ticket where it stands: Start (and Split) while it plans; Open PR, Merge, Ask for changes once it's open. */
function TicketActions({ identity, t, onChanged, compact }: { identity: Identity; t: TicketJob; onChanged: (t: TicketJob) => void; compact?: boolean }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState(false);
  const [words, setWords] = useState("");
  const act = async (what: "start" | "merge" | "changes" | "close", body: Record<string, unknown> = {}) => {
    setBusy(what);
    setErr("");
    try {
      const r = await api<{ ticket: TicketJob }>(identity, `/api/tickets/${t.id}/${what}`, { method: "POST", body: JSON.stringify(body) });
      onChanged(r.ticket);
      if (what === "start" && r.ticket.sid) openSession(r.ticket.sid, r.ticket.invite);
      if (what === "changes") (setAsking(false), setWords(""));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const parts = t.plan.parts.length;
  return (
    <div className="tk-acts" data-compact={compact ? "" : undefined}>
      {t.stage === "planning" && (
        <>
          <Button size="sm" onClick={() => void act("start")} disabled={!!busy || !t.folder} loading={busy === "start"}>
            Start
          </Button>
          {parts >= 2 && (
            <Button size="sm" variant="secondary" onClick={() => void act("start", { split: parts })} disabled={!!busy || !t.folder}>
              Split across {parts} agents
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void act("close")} disabled={!!busy}>
            Not now
          </Button>
        </>
      )}
      {(t.stage === "pr" || t.stage === "merged") && t.prUrl && (
        <>
          <Button size="sm" variant="secondary" icon={<Icon name="external" size={13} />} onClick={() => openOutside(t.prUrl!)}>
            Open PR
          </Button>
          {t.stage === "pr" && (
            <>
              <Button size="sm" onClick={() => void act("merge")} disabled={!!busy || !!t.pendingPush} loading={busy === "merge"}>
                Merge
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAsking((v) => !v)} disabled={!!busy} aria-expanded={asking}>
                Ask for changes
              </Button>
            </>
          )}
        </>
      )}
      {t.stage === "needs" && t.sid && (
        <Button size="sm" variant="secondary" onClick={() => openSession(t.sid!, t.invite)}>
          Open session
        </Button>
      )}
      {asking && (
        <form
          className="tk-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (words.trim()) void act("changes", { text: words });
          }}
        >
          <input autoFocus value={words} onChange={(e) => setWords(e.currentTarget.value)} placeholder="What should change?" aria-label="What should change?" />
          <Button size="sm" type="submit" disabled={!words.trim() || !!busy} loading={busy === "changes"}>
            Send
          </Button>
        </form>
      )}
      {err && (
        <span className="tk-err" role="alert">
          {err}
        </span>
      )}
    </div>
  );
}

function Agent({ tool }: { tool?: EngineTool }) {
  if (!tool) return <span className="tk-muted">No agent yet</span>;
  return (
    <span className="tk-agent">
      <EngineMark tool={tool} size={13} />
      {ENGINE_NAMES[tool]}
    </span>
  );
}

/** The Captains page's Tickets list (Captains v5: a section heading over hairline rows, as Goals and Threads are). */
export function TicketsSection({ identity, narrow }: { identity: Identity; narrow?: boolean }) {
  const { data, load, setData } = useShip(identity);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return null;
  const shown = data.tickets.filter((t) => t.stage !== "closed").slice(0, 12);
  const put = (t: TicketJob) => setData({ ...data, tickets: data.tickets.map((x) => (x.id === t.id ? t : x)) });
  return (
    <section className="tk-sec" aria-label="Tickets">
      <div className="sec">
        <b>Tickets</b>
        {shown.length}
        <span className="cps-sp" />
        <Button size="sm" variant="ghost" icon={<Icon name="plus" size={13} />} onClick={() => dispatchEvent(new Event("friday:from-ticket"))}>
          From a ticket
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="tk-empty">No tickets yet</p>
      ) : (
        <div className="tk-list" role="list" aria-label="Tickets">
          {shown.map((t) => {
            const w = watchOf(t, data.watches);
            const isOpen = open === t.id || t.stage === "planning";
            return (
              <div key={t.id} role="listitem" className="tk-row" data-stage={t.stage} data-narrow={narrow ? "" : undefined}>
                <button type="button" className="tk-main" onClick={() => (t.sid && t.stage !== "planning" ? openSession(t.sid, t.invite) : setOpen(open === t.id ? null : t.id))} aria-label={`${t.ref.key} ${t.title}: ${STAGE_WORD[t.stage]}`}>
                  <span className="tk-l1">
                    <span className="tk-key">{t.ref.key}</span>
                    <span className="tk-title">{t.title}</span>
                  </span>
                  <span className="tk-l2">
                    <StageTrack stage={t.stage} history={t.history} />
                    <span className="tk-stage" data-stage={t.stage}>
                      {STAGE_WORD[t.stage]}
                    </span>
                    <span className="tk-dot" aria-hidden>
                      ·
                    </span>
                    <span className="tk-muted">{relTime(t.stageAt)}</span>
                    {!narrow && (
                      <>
                        <span className="tk-dot" aria-hidden>
                          ·
                        </span>
                        <Agent tool={t.tool} />
                      </>
                    )}
                  </span>
                  {(t.prUrl || w) && (
                    <span className="tk-l3">
                      {t.prUrl && <span className="tk-pr">{readyLine(t)}</span>}
                      {w && (
                        <span className="tk-ci" data-ci={w.state}>
                          {w.line}
                        </span>
                      )}
                    </span>
                  )}
                  {t.stage === "needs" && t.note && <span className="tk-l3 tk-note">{t.note}</span>}
                </button>
                {isOpen && t.stage === "planning" ? (
                  <PlanCard t={t}>
                    <TicketActions identity={identity} t={t} onChanged={(x) => (put(x), void load())} />
                  </PlanCard>
                ) : t.stage === "pr" || t.stage === "needs" ? (
                  <TicketActions identity={identity} t={t} onChanged={(x) => (put(x), void load())} compact />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** "From a ticket": a link or an id read into its plan card, then Start (from ⌘K or the Tickets list). */
export function FromTicketDialog({ identity, first }: { identity: Identity; /** Opened with this already (its first ask, made before it loaded). */ first?: string }) {
  const [open, setOpen] = useState(first !== undefined);
  const [ref, setRef] = useState(first ?? "");
  const [folder, setFolder] = useState("auto");
  const [tool, setTool] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [t, setT] = useState<TicketJob | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const given = (e as CustomEvent<{ ref?: string } | null>).detail?.ref;
      setRef(given ?? "");
      setT(null);
      setErr("");
      setOpen(true);
    };
    addEventListener("friday:from-ticket", on);
    return () => removeEventListener("friday:from-ticket", on);
  }, []);
  const parsed = parseTicketRef(ref.trim(), { linear: true });
  const folders = [...new Set(loadRecents().flatMap((r) => (r.repos ?? []).flatMap((x) => (!x.worktree && x.path ? [x.path] : []))))].slice(0, 12);
  const read = async () => {
    if (!ref.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ ticket: TicketJob }>(identity, "/api/tickets", { method: "POST", body: JSON.stringify({ ref: ref.trim(), origin: "palette", ...(folder !== "auto" ? { folder } : {}), ...(tool !== "auto" ? { tool } : {}) }) });
      setT(r.ticket);
      if (r.ticket.sid) (setOpen(false), openSession(r.ticket.sid, r.ticket.invite));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen} title="From a ticket" description="Friday builds it, checks it and opens the pull request. You merge." width={520} initialFocus={field} className="tk-dialog">
      {!t ? (
        <form
          className="tk-form"
          onSubmit={(e) => {
            e.preventDefault();
            void read();
          }}
        >
          {/* One field: a link mark, a short prompt, and once it reads as a ticket, which one in a chip at its end (Arun, 2026-12-07:
              "design this better", the whole example URL in mono as the placeholder). */}
          <label className="tk-field">
            <span>Ticket</span>
            <span className={`tk-in${parsed ? " ok" : ""}`}>
              <Icon name="link" size={14} />
              <input ref={field} value={ref} onChange={(e) => setRef(e.currentTarget.value)} placeholder="Paste an issue link, or owner/name#12" aria-label="Ticket" spellCheck={false} autoComplete="off" />
              {parsed && (
                <span className="tk-in-chip" title={parsed.url ?? parsed.key}>
                  {parsed.repo ? (
                    <>
                      {parsed.repo.split("/").at(-1)}
                      <b>#{parsed.number}</b>
                    </>
                  ) : (
                    <b>{parsed.key}</b>
                  )}
                </span>
              )}
            </span>
          </label>
          <div className="tk-pair">
            <Select size="sm" label="Folder" value={folder} onChange={setFolder} options={[{ value: "auto", label: "Its clone, found by Friday" }, ...folders.map((f) => ({ value: f, label: f.split(/[\\/]/).filter(Boolean).at(-1) ?? f, description: f }))]} />
            <Select size="sm" label="Agent" value={tool} onChange={setTool} options={[{ value: "auto", label: "Auto" }, ...ENGINE_TOOLS.filter((x) => x !== "acp").map((x) => ({ value: x, label: ENGINE_NAMES[x], icon: <EngineMark tool={x} size={14} /> }))]} />
          </div>
          {err && (
            <p className="tk-err" role="alert">
              {err}
            </p>
          )}
          <div className="tk-foot">
            <Button type="submit" size="sm" disabled={!ref.trim() || busy} loading={busy}>
              Read the ticket
            </Button>
          </div>
        </form>
      ) : (
        <div className="tk-read">
          <p className="tk-l1">
            <span className="tk-key">{t.ref.key}</span>
            <span className="tk-title">{t.title}</span>
          </p>
          <p className="tk-muted tk-branch">
            <Icon name="gitBranch" size={12} /> {t.branch}
          </p>
          <PlanCard t={t}>
            <TicketActions identity={identity} t={t} onChanged={(x) => (setT(x), x.sid && setOpen(false))} />
          </PlanCard>
        </div>
      )}
    </Dialog>
  );
}

/** A ticket's session: where it stands in one line above the chat, its pull request's buttons, and the CI line. */
export function TicketStrip({ sid, identity }: { sid: string; identity: Identity }) {
  const [got, setGot] = useState<{ ticket: TicketJob | null; watch: CiWatch | null } | null>(null);
  useEffect(() => {
    let gone = false;
    const load = () => api<{ ticket: TicketJob | null; watch: CiWatch | null }>(identity, `/api/tickets?sid=${encodeURIComponent(sid)}`).then((r) => !gone && setGot(r), () => {});
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 4000);
    return () => ((gone = true), clearInterval(t));
  }, [sid, identity]);
  const t = got?.ticket;
  const w = got?.watch;
  if (!t && !w) return null;
  return (
    <div className="tk-strip" role="status" aria-label={t ? `Ticket ${t.ref.key}: ${STAGE_WORD[t.stage]}` : `CI: ${w!.line}`} data-stage={t?.stage}>
      {t && (
        <>
          <Icon name="flag" size={13} />
          <button type="button" className="tk-key link" onClick={() => t.ref.url && openOutside(t.ref.url)} title={t.title}>
            {t.ref.key}
          </button>
          <StageTrack stage={t.stage} history={t.history} />
          <span className="tk-stage" data-stage={t.stage}>
            {t.prUrl ? readyLine(t) : STAGE_WORD[t.stage]}
          </span>
        </>
      )}
      {w && (
        <span className="tk-ci" data-ci={w.state}>
          {w.line}
        </span>
      )}
      <span className="tk-sp" />
      {t && (t.stage === "pr" || t.stage === "merged") && <TicketActions identity={identity} t={t} onChanged={(x) => setGot((g) => (g ? { ...g, ticket: x } : g))} compact />}
    </div>
  );
}

/** Settings › Connections: Ticket to PR, and the CI fixer. */
export function ShipSettings({ identity }: { identity: Identity }) {
  const { data, err, setData } = useShip(identity, 15_000);
  const [saveErr, setSaveErr] = useState("");
  if (!data) return err ? <SetSection id="tickets" title="Ticket to PR"><SetRow label="Couldn't load" sub={err} /></SetSection> : null;
  const save = async (path: "" | "/ci", change: Record<string, unknown>) => {
    setData(path ? { ...data, ci: { ...data.ci, ...change } } : { ...data, settings: { ...data.settings, ...change } });
    try {
      setData(await api<ShipView>(identity, `/api/tickets${path}`, { method: "PATCH", body: JSON.stringify(change) }));
      setSaveErr("");
    } catch (e) {
      setSaveErr((e as Error).message);
    }
  };
  const c = data.ci;
  const fixing = data.watches.filter((w) => w.state !== "closed").slice(0, 5);
  return (
    <>
      <SetSection id="tickets" title="Ticket to PR">
        <SetRow
          label="Start as soon as it's read"
          setting="tickets-auto"
          help={`A ticket from the box, ⌘K, the Tickets list or /friday on an issue is planned first and waits for your Start. On, it starts at once. From a GitHub issue${data.linear ? " or a Linear issue" : ""}: plan, its own branch, Friday's check, another agent's review, then the pull request. You merge.`}
        >
          <Switch aria-label="Start tickets as soon as they're read" checked={data.settings.autoStart} onCheckedChange={(autoStart) => void save("", { autoStart })} />
        </SetRow>
        <SetRow label="/friday on an issue" help="Answered in the repositories /friday in PR comments answers in, through the same look every 2 minutes: your own ask starts, a collaborator's waits as a plan card." />
        <SetRow label="The friday label" help="Turned on per project from its thread card: each labelled issue becomes a ticket and starts." />
      </SetSection>
      <SetSection id="ci-fixer" title="CI fixer">
        <SetRow
          label="Fix red CI"
          setting="ci-fixer"
          help="A red run is re-run once first: if it passes it was flaky and no code changes. Red again, an agent reproduces it in the pull request's copy, fixes it and pushes to its branch, and Friday comments what failed, why, what changed and the local re-run. Never main or the default branch."
          sub={c.on ? "Looks every 30 s while Friday runs on this computer" : "Off"}
        >
          <Switch aria-label="Fix red CI" checked={c.on} onCheckedChange={(on) => void save("/ci", { on })} />
        </SetRow>
        <SetRow label="Which pull requests" stack>
          <div className="prc-who" role="radiogroup" aria-label="Which pull requests">
            {(
              [
                ["friday", "Friday's own", "The pull requests Friday opened"],
                ["mine", "Friday's and mine", "Your open pull requests in the repositories /friday answers in, too"],
              ] as const
            ).map(([v, label, sub]) => (
              <button key={v} type="button" role="radio" aria-checked={c.scope === v} className="prc-opt" onClick={() => void save("/ci", { scope: v })}>
                <span className="prc-dot" aria-hidden />
                <span className="prc-opt-text">
                  <span>{label}</span>
                  <span>{sub}</span>
                </span>
              </button>
            ))}
          </div>
        </SetRow>
        <SetRow label="Tries" help="Fixes on one red run before it says so on the pull request and in Needs you.">
          <Select size="sm" aria-label="Tries" value={String(c.tries)} onChange={(v) => void save("/ci", { tries: Number(v) })} options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} />
        </SetRow>
        <SetRow label="Fixes by" help="The agent working the pull request when it has one; otherwise this one.">
          <Select size="sm" aria-label="Fixes by" value={c.tool} onChange={(v) => void save("/ci", { tool: v })} options={[{ value: "auto", label: "Auto", description: "The first one ready" }, ...ENGINE_TOOLS.filter((x) => x !== "acp").map((x) => ({ value: x, label: ENGINE_NAMES[x], icon: <EngineMark tool={x} size={14} /> }))]} />
        </SetRow>
        <SetRow label="A day's cap" help="Fixes a pull request a day, at most.">
          <Select size="sm" aria-label="Fixes a day" value={String(c.perDay)} onChange={(v) => void save("/ci", { perDay: Number(v) })} options={[2, 4, 6, 10].map((n) => ({ value: String(n), label: `${n} a day` }))} />
        </SetRow>
        {fixing.length > 0 && (
          <SetRow label="Watched now" stack>
            <ul className="prc-jobs" aria-label="Pull requests the CI fixer watches">
              {fixing.map((w) => (
                <li key={w.id}>
                  <span className="prc-job-what">
                    {w.repo} #{w.pr}
                    {w.title ? ` · ${w.title}` : ""}
                  </span>
                  <span className="prc-job-state tk-ci" data-ci={w.state}>
                    {w.line} · {relTime(w.stateAt)}
                  </span>
                </li>
              ))}
            </ul>
          </SetRow>
        )}
        {saveErr && <SetRow label="Didn't save" sub={saveErr} />}
      </SetSection>
    </>
  );
}

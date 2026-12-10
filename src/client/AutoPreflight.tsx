import { useMemo, useState } from "react";
import { ArrowLeftIcon, BookOpenIcon, CircleCheckIcon, CircleDashedIcon, GitPullRequestIcon, InboxIcon, PlusIcon, RefreshCwIcon, RotateCcwIcon, SearchIcon, WrenchIcon, type LucideIcon } from "lucide-react";
import type { AutomationRun } from "../automations.js";
import { CODING_TEMPLATES, type CodingTemplate } from "../automation-templates.js";
import type { PreflightResult } from "../preflight.js";
import type { EngineTool } from "../types.js";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { TaskMark, type TaskMarkState } from "./TaskMark.js";
import { relTime } from "./ui.js";
import { Button as KitButton, SegmentedControl, Spinner } from "@/components/affect";
import { cn } from "@/lib/utils";

/**
 * Preflight, skipped runs and the templates gallery for the coding tools' automations (Arun, 2026-12-06, of the Devin-inspired
 * mock: "A Preflight step… tested against the last 5 failures. Runs it skipped are listed with the reason. There's also a gallery
 * of six templates. — i think this needs to be done for the coding tools automation!"). Drawn in the editor's own step cards and
 * the page's rows, not the Crew canvas the mock was drawn on. The server runs the checks (preflight.ts, app.ts).
 */

export type DraftPreflight = { kind: "words"; text: string } | { kind: "script"; script: string } | null;

// A quiet run had nothing new to say, and nobody was told (automations.ts).
export const RUN_WORD: Record<AutomationRun["status"], string> = { starting: "Starting", running: "Running", done: "Done", failed: "Failed", waiting: "Waiting for your computer", skipped: "Skipped", quiet: "Nothing new", asking: "Waiting for your OK", stopped: "Stopped" };
export const runMark = (s: AutomationRun["status"]): TaskMarkState => (s === "running" || s === "starting" ? "working" : s === "done" || s === "quiet" ? "done" : s === "failed" || s === "stopped" ? "blocked" : s === "asking" ? "review" : "open");

/** The model a plain-words preflight is checked on, as its tool names it (app.ts cheapModel). */
const CHEAP: Partial<Record<EngineTool, string>> = { claude: "Haiku", codex: "GPT-6 Luna" };
const onWindows = () => typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

type Tried = PreflightResult & { at: number; trigger: string };

/** What it was tried on, in the header's words: the last 5 failures, issues, pull requests, scheduled times or runs. */
function triedOn(source: string, when: { kind: string; event?: string }, n: number): string {
  if (source === "github") return `Tried on the last ${n} ${when.event === "ci" ? (n === 1 ? "failure" : "failures") : when.event === "pr" ? (n === 1 ? "pull request" : "pull requests") : n === 1 ? "issue" : "issues"}`;
  if (source === "schedule") return `Tried on the last ${n} scheduled ${n === 1 ? "time" : "times"}`;
  return `Tried on the last ${n} ${n === 1 ? "trigger" : "triggers"}`;
}

/**
 * The Preflight step's body: none, plain words or a script, and Try it, which runs what is typed (not yet saved) over the
 * automation's last five trigger events and shows go or skip with the reason for each.
 */
export function PreflightEditor({
  identity,
  id,
  value,
  onChange,
  draft,
}: {
  identity: Identity;
  id: string | null;
  value: DraftPreflight;
  onChange: (p: DraftPreflight) => void;
  /** The rest of the draft, so Try it knows what starts it, which tool and which folder. */
  draft: { when: { kind: string; event?: string; repo?: string }; who: { tool: string }; folder: string };
}) {
  const [trying, setTrying] = useState(false);
  const [tried, setTried] = useState<{ source: string; results: Tried[]; note?: string; for: string } | null>(null);
  const [error, setError] = useState("");
  const kind = value?.kind ?? "none";
  const cheap = CHEAP[draft.who.tool as EngineTool] ?? "Haiku";
  // What was tried, so a change to the words or the script shows the results are for what was there before.
  const key = JSON.stringify(value);
  const tryIt = async () => {
    setTrying(true);
    setError("");
    try {
      const r = await api<{ source: string; results: Tried[]; note?: string }>(identity, "/api/automations/preflight/try", { method: "POST", body: JSON.stringify({ ...(id ? { id } : {}), when: draft.when, who: draft.who, folder: draft.folder, preflight: value }) });
      setTried({ ...r, for: key });
    } catch (e) {
      setError((e as Error).message);
      setTried(null);
    } finally {
      setTrying(false);
    }
  };
  const going = tried?.results.filter((r) => r.go).length ?? 0;
  const empty = !value || (value.kind === "words" ? !value.text.trim() : !value.script.trim());
  return (
    <>
      <SegmentedControl<"none" | "words" | "script">
        aria-label="Preflight"
        variant="tray"
        size="sm"
        value={kind}
        onChange={(k) => (setTried(null), onChange(k === "none" ? null : k === "words" ? { kind: "words", text: value?.kind === "words" ? value.text : "" } : { kind: "script", script: value?.kind === "script" ? value.script : "" }))}
        options={[
          { value: "none", label: "None" },
          { value: "words", label: "Plain words" },
          { value: "script", label: "Script" },
        ]}
      />
      {kind === "none" && <span className="pf-hint">Every trigger starts a run.</span>}
      {value?.kind === "words" && (
        <>
          <label className="pf-label" htmlFor="pf-words">
            Start a session only if
          </label>
          <textarea
            id="pf-words"
            className="pf-text"
            rows={3}
            maxLength={2000}
            value={value.text}
            onChange={(e) => onChange({ kind: "words", text: e.target.value })}
            placeholder="The check passed on the commit before, and the failing test isn't one we already know is flaky."
          />
          <span className="pf-hint">
            Checked by your cheapest model, {cheap}, on your own plan: about 300 tokens a check. If it isn't there, the run starts and says so.
          </span>
        </>
      )}
      {value?.kind === "script" && (
        <>
          <div className="pf-label pf-label-row">
            <span>Preflight script · runs on this computer, 30 s at most</span>
            <span>exit 0 starts, anything else skips</span>
          </div>
          <textarea
            className="pf-text pf-code"
            aria-label="Preflight script"
            rows={6}
            maxLength={8000}
            spellCheck={false}
            value={value.script}
            onChange={(e) => onChange({ kind: "script", script: e.target.value })}
            placeholder={onWindows() ? "# PowerShell. The first line you print is the reason.\nif (-not (git status --porcelain)) { 'Nothing changed'; exit 1 }" : '# sh. The first line you print is the reason.\n[ -n "$(git status --porcelain)" ] || { echo "Nothing changed"; exit 1; }'}
          />
          <span className="pf-hint">
            <code>{onWindows() ? "$env:FRIDAY_STATE" : "$FRIDAY_STATE"}</code> is a small file kept between runs, so the script can remember where it got to. What started the run is in <code>{onWindows() ? "$env:FRIDAY_EVENT" : "$FRIDAY_EVENT"}</code>.
          </span>
        </>
      )}
      {value && (
        <div className="pf-try">
          <div className="pf-try-hd">
            <KitButton variant="secondary" size="sm" disabled={empty || trying} icon={trying ? <Spinner size={13} /> : undefined} onClick={() => void tryIt()}>
              {trying ? "Trying" : tried ? "Try again" : "Try it"}
            </KitButton>
            <span>{tried ? (tried.results.length ? triedOn(tried.source, draft.when, tried.results.length) : tried.note) : "On the last 5 times it was triggered, before you save"}</span>
            {tried && tried.results.length > 0 && (
              <span className="pf-count">
                {going} would start{tried.for !== key ? " · changed since" : ""}
              </span>
            )}
          </div>
          {error && (
            <p role="alert" className="pf-error">
              {error}
            </p>
          )}
          {tried && tried.results.length > 0 && (
            <ul className="pf-results" aria-label="Preflight tried">
              {tried.results.map((r, i) => (
                <li key={i} data-go={r.go || undefined}>
                  {r.go ? <CircleCheckIcon className="pf-mark" aria-label="Would start" /> : <CircleDashedIcon className="pf-mark" aria-label="Would skip" />}
                  <span className="pf-what" title={`${r.trigger} · ${r.reason || r.note || ""}`}>
                    {r.at ? `${relTime(r.at)} · ` : ""}
                    {r.trigger}
                    <span className="pf-sep"> · </span>
                    <span className="pf-why">{r.reason || r.note}</span>
                  </span>
                  <span className="pf-verdict">
                    {r.go ? "Start" : "Skip"}
                    {r.kind === "script" ? ` · ${r.ms < 100 ? "<0.1" : (r.ms / 1000).toFixed(1)} s` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

type RunFilter = "all" | "ran" | "skipped" | "failed";
const ran = (r: AutomationRun) => r.status !== "skipped" && r.status !== "failed";
const minutes = (r: AutomationRun) => (r.ended && r.ended > r.at ? Math.max(1, Math.round((r.ended - r.at) / 60_000)) : 0);

/**
 * Every run it kept: started ones with their session and check verdict, and the ones its preflight skipped, with the reason, which
 * tell nobody (quiet automations). Filtered All, Ran, Skipped or Failed.
 */
export function RunsList({ runs, mine, onOpen, onRetry }: { runs: AutomationRun[]; mine: boolean; onOpen: (sid: string, invite: string) => void; /** A workflow's run that failed or was stopped, picked up again from the stage it stopped at. */ onRetry?: (r: AutomationRun) => Promise<void> }) {
  const [retrying, setRetrying] = useState("");
  const [filter, setFilter] = useState<RunFilter>("all");
  const counts = useMemo(() => ({ all: runs.length, ran: runs.filter(ran).length, skipped: runs.filter((r) => r.status === "skipped").length, failed: runs.filter((r) => r.status === "failed").length }), [runs]);
  const shown = runs.filter((r) => (filter === "all" ? true : filter === "ran" ? ran(r) : r.status === filter));
  const saved = runs.filter((r) => r.status === "skipped" && r.preflight && !r.preflight.go).length;
  if (!runs.length) return <p className="text-[13px] text-[var(--text-muted)]">No runs yet. {mine ? "Run now starts one, or what starts it will." : ""}</p>;
  return (
    <>
      <div className="pf-runs-hd">
        <SegmentedControl<RunFilter>
          aria-label="Show runs"
          variant="tray"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All", count: counts.all },
            { value: "ran", label: "Ran", count: counts.ran },
            { value: "skipped", label: "Skipped", count: counts.skipped },
            { value: "failed", label: "Failed", count: counts.failed },
          ]}
        />
        {saved > 0 && (
          <span className="pf-saved">
            Preflight saved {saved} session{saved === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="pf-hint mt-2">None of these.</p>
      ) : (
        <ul className="pf-runs" aria-label="Runs">
          {shown.map((r) => {
            const byPreflight = r.status === "skipped" && !!r.preflight && !r.preflight.go;
            const open = r.sid && r.invite ? () => onOpen(r.sid!, r.invite!) : undefined;
            const sub = byPreflight ? r.preflight!.reason : [r.trigger, r.verdict?.word, r.note || (r.preflight?.note ?? "")].filter(Boolean).join(" · ");
            return (
              <li key={r.id}>
                <button type="button" className="pf-run" disabled={!open} onClick={open} aria-label={open ? `Open the session of the run ${relTime(r.at)}` : undefined}>
                  <span className="pf-run-at">{relTime(r.at)}</span>
                  {byPreflight ? <CircleDashedIcon className="pf-mark" aria-hidden /> : <TaskMark state={runMark(r.status)} />}
                  <span className="pf-run-text">
                    <span className={cn("pf-run-title", byPreflight && "muted")}>{byPreflight ? "Skipped by preflight" : RUN_WORD[r.status]}</span>
                    {sub && <span className="pf-run-sub">{sub}</span>}
                  </span>
                  <span className="pf-run-end">{byPreflight || !r.sid ? (r.status === "skipped" ? "No session" : "") : minutes(r) ? `${minutes(r)} min` : "Open"}</span>
                </button>
                {onRetry && mine && r.flow && (r.status === "failed" || r.status === "stopped") && (
                  <button type="button" className="wf-run-retry" disabled={retrying === r.id} onClick={() => (setRetrying(r.id), void onRetry(r).finally(() => setRetrying("")))}>
                    <RotateCcwIcon className="size-3.5" /> {retrying === r.id ? "Starting…" : "Try again from here"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const TEMPLATE_ICON: Record<CodingTemplate["icon"], LucideIcon> = { ci: WrenchIcon, triage: InboxIcon, deps: RefreshCwIcon, flaky: SearchIcon, review: GitPullRequestIcon, docs: BookOpenIcon };
export const templateIcon = (t: CodingTemplate) => TEMPLATE_ICON[t.icon];
export { onWindows };

/** "New automation → From a template": the six, each a card with when, preflight and what it does, and Use. */
export function TemplateGallery({ onUse, onBlank, onBack }: { onUse: (t: CodingTemplate) => void; onBlank: () => void; onBack: () => void }) {
  return (
    <div className="page conns-page automations-page px-6! max-[640px]:px-4!">
      <div className="page-inner">
        <div className="mx-auto w-full max-w-[980px]">
          <div className="mb-4 flex items-center gap-2">
            <KitButton variant="ghost" size="sm" icon={<ArrowLeftIcon />} onClick={onBack}>
              Automations
            </KitButton>
            <h1 className="text-[15px] font-semibold text-[var(--ink)]">Start from a template</h1>
            <span className="ml-auto">
              <KitButton variant="ghost" size="sm" icon={<PlusIcon />} onClick={onBlank}>
                Blank
              </KitButton>
            </span>
          </div>
          <p className="mb-4 text-[13px] text-[var(--text-muted)]">Each one has a preflight, so it only starts a session, and uses your plan, when there is something to do.</p>
          <ul className="pf-gallery" aria-label="Templates">
            {CODING_TEMPLATES.map((t) => {
              const Icon = TEMPLATE_ICON[t.icon];
              return (
                <li key={t.id} className="pf-tcard">
                  <div className="pf-tcard-hd">
                    <span className="pf-tcard-icon">
                      <Icon />
                    </span>
                    <b>{t.title}</b>
                  </div>
                  <dl className="pf-tcard-lines">
                    <dt>When</dt>
                    <dd>{t.lines.when}</dd>
                    <dt>Preflight</dt>
                    <dd>{t.lines.preflight}</dd>
                    <dt>Does</dt>
                    <dd>{t.lines.does}</dd>
                  </dl>
                  <div className="pf-tcard-foot">
                    <span>{t.cadence}</span>
                    <KitButton variant="secondary" size="sm" aria-label={`Use ${t.title}`} onClick={() => onUse(t)}>
                      Use
                    </KitButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

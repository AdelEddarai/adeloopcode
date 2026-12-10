import { useEffect, useState, type ReactNode } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { ChevronLeftIcon } from "lucide-react";
import { sessionPr, sessionPrs, type SessionState } from "../session/projection.js";
import type { PullRequest } from "../runner/workspace.js";
import { usePrs } from "./prWatch.js";
import { MAIN_LANE, engineName, type Member, type SessionEvent } from "../types.js";
import type { PrStatus } from "../github-status.js";
import type { PrCheckState, PrDetail, PrPerson } from "../pr-detail.js";
import { Avatar, Icon, type IconName } from "./icons.js";
import { ShipDialog } from "./ShipLazy.js";
import { relTime } from "./ui.js";
import type { Send } from "./useSession.js";
import { MAX_CHECK_ROUNDS, MAX_CONFLICT_ROUNDS, shepherdNext } from "../shepherd.js";
import { isLocal } from "./edition.js";
import "./pr-panel.css";
import { IdeLink } from "./ide/IdeLink.js";
import { Badge, type BadgeTone } from "@/components/affect/badge";
import { Button } from "@/components/affect/button";
import { Switch } from "@/components/affect/switch";

/**
 * The session's pull request, a panel of its own beside the chat (Arun, 2026-11-16: "let's add these", after the other tools' side
 * panels, where PR and checks are a tab of their own): where it stands on GitHub in three steps (checks, review, merge), the
 * checks that failed with their links, the ways to hand them or the reviewers' comments to the agent, and Friday seeing it through
 * to merge. With none yet, the way to open one: the commit box, at "Open a pull request".
 *
 * Reworked to Arun's mock (2026-12-05: "completely rework the PR side panel as well to more cleaner and informational", then
 * "PR panel should have descriptions section near the top and it can be collapsed and other small important stuff too"; mock
 * Q3gqzArAzw9fwjF6SjZtQ8): its state and number, title, branch into base and its lines; a facts row (who opened it and when, when it
 * was updated, its commits and files) and its issues, labels and whether it merges cleanly; the description, folded by its heading;
 * Checks · Review · Merge as three bars; Friday seeing it through as one switch row; then Reviewers (an ask for changes as a card
 * with Send to the agent), Checks (failing and running first, the rest a press away), Commits and Files. Read from the person's gh
 * (pr-detail.ts); without it, where it stands alone.
 */

type Checks = { failures: { name: string; workflow?: string; link?: string; outcome?: string }[]; pending: number } | { error: string };
type Got = { url: string; at: number; lane?: string; status: PrStatus | null; checks?: Checks; detail?: PrDetail } | null;

/** How often it asks while open: GitHub's answer is cached for a minute on the server anyway. */
const EVERY_MS = 45_000;
/** While a check is still running: often enough that "Running" turns to its result about when GitHub says so. */
const BUSY_MS = 8_000;

export function PrPanel({ state, events, sid, invite, send, me, shown, onTab }: { state: SessionState; events: readonly SessionEvent[]; sid: string; invite: string; send: Send; me: Member; /** Showing now: it only asks GitHub while it is. */ shown: boolean; onTab: (t: "files") => void }) {
  // The session's newest pull request: from its last commit, or one an agent opened itself with `gh pr create` (Arun,
  // 2026-11-20: "i opened a pull request but it is stuck at the merged thing").
  // Every one the session opened, newest first; the one picked from that list, or else the newest (Arun, 2026-11-20: "a back
  // button or something in the PR side panel so it can show all of the PRs").
  const all = sessionPrs(events);
  const [picked, setPicked] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const current = (picked && sessionPr(events, picked)) || sessionPr(events);
  const prUrl = current?.url ?? "";
  const lane = current?.lane ?? MAIN_LANE;
  const [fetched, setGot] = useState<Got | undefined>(undefined);
  // What was asked about another pull request (the one before a newer was opened) isn't this one's.
  const got = fetched && fetched.url !== prUrl ? undefined : fetched;
  // What opened it: Friday's commit (its message, branch and base), or the agent's tool call.
  const opener = current ? events.find((e) => e.seq === current.seq) : undefined;
  const commit = opener?.body.type === "folder.committed" ? opener : undefined;
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [shipping, setShipping] = useState(false);
  // Asked again every 45s, and every 8s while anything on it is still running (Arun, 2026-11-22: "this needs to be dynamic and accurate
  // for the checks thing"), and at once when the window comes back to the front.
  useEffect(() => {
    if (!shown || !prUrl) return;
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const ask = () => {
      if (t) clearTimeout(t);
      return fetch(`/api/sessions/${encodeURIComponent(sid)}/pr?invite=${encodeURIComponent(invite)}&checks=1&detail=1&url=${encodeURIComponent(prUrl)}`, { credentials: "same-origin" })
        .then((r) => r.json() as Promise<{ pr: Got }>)
        .then((d) => {
          if (!live) return;
          setGot(d.pr);
          const running = d.pr?.status?.checks === "pending" || !!d.pr?.detail?.checks?.some((c) => c.state === "pending");
          t = setTimeout(() => void ask(), running ? BUSY_MS : EVERY_MS);
        })
        .catch(() => {
          if (!live) return;
          setGot((g) => g ?? null);
          t = setTimeout(() => void ask(), EVERY_MS);
        });
    };
    void ask();
    const back = () => document.visibilityState === "visible" && void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      if (t) clearTimeout(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [shown, prUrl, sid, invite]);

  const engine = state.engines[lane] ?? state.engines[MAIN_LANE];
  const may = me.role !== "viewer" && !!engine?.online;
  const act = async (key: string, cmd: Record<string, unknown>, ok: string) => {
    setBusy(key);
    setNote("");
    const r = await send(cmd);
    setBusy("");
    setNote(r.ok ? ok : (r.error ?? "That didn't go through."));
  };

  if (!prUrl) {
    const changed = Object.values(state.diffs).reduce((n, d) => n + (d?.files.length ?? 0), 0);
    return (
      <div className="prp prp-empty">
        <span className="prp-empty-mark" aria-hidden="true">
          <Icon name="gitPullRequest" size={20} />
        </span>
        <h3>No pull request yet</h3>
        <p>{changed ? `The agents have changed ${changed} file${changed === 1 ? "" : "s"}. Commit them and open one, and its checks and reviews show here.` : "When the agents' work is ready, commit it and open one. Its checks and reviews show here, and Friday can see it through to merge."}</p>
        {may && changed > 0 && (
          <button type="button" className="prp-btn primary" onClick={() => setShipping(true)}>
            <Icon name="gitPullRequest" size={13} /> Open a pull request
          </button>
        )}
        {changed > 0 && (
          <button type="button" className="prp-link" onClick={() => onTab("files")}>
            See the changes first
          </button>
        )}
        {shipping && <ShipDialog state={state} sid={sid} invite={invite} send={send} lane={lane} start="pr" onClose={() => setShipping(false)} />}
      </div>
    );
  }

  const st = got?.status ?? null;
  const d = got?.detail ?? null;
  const number = prUrl.match(/\/pull\/(\d+)/)?.[1];
  const repo = prUrl.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1];
  // Seen through to merge by Friday: that one is merged, whichever is shown.
  const merged = st?.state === "merged" || (state.pr?.url === prUrl && !!state.pr.merged) || !!d?.mergedAt;
  const closed = !merged && (st?.state === "closed" || (!!d?.closedAt && !st));
  const open = !merged && !closed;
  const seeing = state.shepherd?.prUrl === prUrl;
  const failures = got?.checks && "failures" in got.checks ? got.checks.failures : [];
  const pending = got?.checks && "pending" in got.checks ? got.checks.pending : 0;
  const checksErr = got?.checks && "error" in got.checks ? got.checks.error : "";
  const body = commit?.body.type === "folder.committed" ? commit.body : null;
  const title = d?.title || (body?.message.split("\n")[0] ?? `Pull request #${number ?? ""}`);
  const base = d?.base || body?.base || "main";
  const head = d?.head || body?.branch || "";
  const files = state.diffs[lane]?.files ?? [];
  const adds = d ? d.additions : files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const dels = d ? d.deletions : files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const fileCount = d ? d.changedFiles : (body?.files ?? files.length);
  const by = d?.author ? who(d.author) : opener ? opener.actor.name.replace(/^[^']+'s /, "") : "";
  const draft = !!(st?.draft || d?.mergeState === "DRAFT");
  const stand: { word: string; tone: BadgeTone; icon: IconName } = merged
    ? { word: "Merged", tone: "purple", icon: "gitMerge" }
    : closed
      ? { word: "Closed", tone: "danger", icon: "gitPullRequest" }
      : draft
        ? { word: "Draft", tone: "neutral", icon: "gitPullRequest" }
        : { word: "Open", tone: "info", icon: "gitPullRequest" };
  const ago = (ts: number) => ((t) => (t === "now" ? "just now" : /\d$/.test(t) ? t : `${t} ago`))(relTime(ts));
  // Whose work it is: what the panel's "Send to" buttons name.
  const agentName = engine?.tool ? engineName(engine.tool) : "the agent";

  // Every check, the failing first (pr-detail.ts); the counts by how each stands.
  const checks = [...(d?.checks ?? [])].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state] || a.name.localeCompare(b.name));
  const count = (k: PrCheckState) => checks.filter((c) => c.state === k).length;
  const tally = { pass: count("pass"), fail: count("fail"), pending: count("pending"), skip: count("skip") + count("neutral") };
  // How the checks stand: from the list of checks when there is one, since the summary beside it can be from an earlier look (it said
  // "still running" over four that had all passed); the summary when there's no list.
  const checksNow: "passing" | "failing" | "pending" | "none" | undefined = checks.length ? (tally.fail ? "failing" : tally.pending ? "pending" : tally.pass ? "passing" : "none") : (st?.checks as "passing" | "failing" | "pending" | "none" | undefined);
  const reviewers = d?.reviewers ?? [];
  const asking = reviewers.filter((r) => r.state === "pending");
  const conflicts = st?.mergeable === false || d?.mergeState === "DIRTY";
  const behind = !conflicts && d?.mergeState === "BEHIND";

  // Where it stands, as three steps (Arun's mock, 2026-12-05): each a colored bar, its name and one short word.
  const fails = tally.fail || failures.length;
  const steps: { key: string; name: string; word: string; tone: Tone }[] =
    st || d
      ? [
          checksNow === "failing"
            ? { key: "checks", name: "Checks", word: checks.length ? `${fails} of ${checks.length} failed` : `${fails || "Some"} failing`, tone: "bad" }
            : checksNow === "pending"
              ? { key: "checks", name: "Checks", word: `${tally.pending || pending || "Some"} running`, tone: "wait" }
              : checksNow === "passing"
                ? { key: "checks", name: "Checks", word: checks.length ? `${tally.pass} passed` : "Passing", tone: "ok" }
                : { key: "checks", name: "Checks", word: "None run", tone: "none" },
          st?.review === "approved" || (!st && reviewers.some((r) => r.state === "approved"))
            ? { key: "review", name: "Review", word: "Approved", tone: "ok" }
            : st?.review === "changes_requested"
              ? { key: "review", name: "Review", word: "Changes asked", tone: "bad" }
              : st?.review === "review_required"
                ? { key: "review", name: "Review", word: asking[0] ? `Waiting on ${first(who(asking[0].who))}` : "Waiting on a review", tone: "wait" }
                : { key: "review", name: "Review", word: reviewers.some((r) => r.state === "commented") ? "Commented" : "Not needed", tone: "none" },
          merged
            ? { key: "merge", name: "Merge", word: d?.mergedAt ? `Merged ${ago(d.mergedAt)}` : "Merged", tone: "merged" }
            : closed
              ? { key: "merge", name: "Merge", word: "Closed", tone: "none" }
              : conflicts
                ? { key: "merge", name: "Merge", word: "Conflicts", tone: "bad" }
                : checksNow === "failing" || st?.review === "changes_requested"
                  ? { key: "merge", name: "Merge", word: "Blocked", tone: "todo" }
                  : st?.review === "review_required"
                    ? { key: "merge", name: "Merge", word: "After review", tone: "todo" }
                    : checksNow === "pending"
                      ? { key: "merge", name: "Merge", word: "After checks", tone: "todo" }
                      : behind
                        ? { key: "merge", name: "Merge", word: `Behind ${base}`, tone: "wait" }
                        : { key: "merge", name: "Merge", word: "Ready", tone: "ok" },
        ]
      : [];

  const handLogs = open && fails > 0 && may && !seeing && (
    <Button variant="secondary" size="sm" loading={busy === "checks"} disabled={!!busy} onClick={() => void act("checks", { type: "pr.checks", lane }, "The failing checks are with the agent.")}>
      Send to {agentName}
    </Button>
  );
  const sendReview = (label: string) =>
    open && may && !seeing && st?.review && st.review !== "none" ? (
      <Button variant="secondary" size="sm" loading={busy === "feedback"} disabled={!!busy} onClick={() => void act("feedback", { type: "pr.feedback", lane }, "Review comments sent to the agent.")}>
        {label}
      </Button>
    ) : null;
  // The newest ask for changes, as a card under its reviewer (the mock's "Changes asked" with what they said).
  const asked = [...reviewers].filter((r) => r.state === "changes" && r.body?.trim()).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const opened = d?.createdAt || opener?.ts;
  const updated = d?.updatedAt && (!opened || d.updatedAt - opened > 60_000) ? d.updatedAt : undefined;
  const commitCount = d?.commitCount ?? 0;
  const counts = [commitCount ? `${commitCount} commit${commitCount === 1 ? "" : "s"}` : "", fileCount ? `${fileCount} file${fileCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");

  if (listing && all.length > 1)
    return (
      <PrList
        all={all}
        shown={prUrl}
        sid={sid}
        invite={invite}
        onPick={(url) => {
          setPicked(url);
          setListing(false);
        }}
      />
    );

  return (
    <div className="prp prx">
      {/* Which one: its state and number, its title, where it goes, then its small facts (Arun, 2026-12-05: "other small important stuff"). */}
      <header className="prx-head">
        <div className="prx-row">
          {all.length > 1 && (
            <button type="button" className="prx-icon prx-back" aria-label={`All ${all.length} pull requests`} title={`All ${all.length} pull requests from this session`} onClick={() => setListing(true)}>
              <ChevronLeftIcon className="size-4" aria-hidden="true" />
            </button>
          )}
          <Badge tone={stand.tone} size="md" icon={<Icon name={stand.icon} size={12} />}>
            {stand.word}
          </Badge>
          <span className="prx-num" title={repo}>
            #{number ?? "?"}
          </span>
          <span className="prx-grow" />
          <button type="button" className="prx-icon" aria-label="Copy its link" title="Copy its link" onClick={() => void navigator.clipboard?.writeText(prUrl).then(() => setNote("Link copied."))}>
            <Icon name="copy" size={13} />
          </button>
          {/* Its branch is the session's folder: the whole pull request as a diff in the IDE (Arun, 2026-11-20: "Review in the IDE from anywhere"). */}
          {open && isLocal() && <IdeLink className="prx-icon" pr={{ folder: engine?.cwd, base, head, url: prUrl, compact: true }} />}
          <a className="prx-gh" href={prUrl} target="_blank" rel="noreferrer" title="Open on GitHub">
            GitHub <Icon name="arrowUpRight" size={12} />
          </a>
        </div>
        <h3 className="prx-title">{title}</h3>
        <div className="prx-row prx-branch">
          {head && (
            <>
              <code className="prx-ref" title={head}>
                {head}
              </code>
              <Icon name="arrowRight" size={12} className="prx-to" />
            </>
          )}
          <code className="prx-ref">{base}</code>
          <span className="prx-grow" />
          {(adds > 0 || dels > 0) && (
            <span className="prx-lines" title={`${adds.toLocaleString()} lines added, ${dels.toLocaleString()} removed`}>
              <span className="add">+{adds.toLocaleString()}</span>
              <span className="del">−{dels.toLocaleString()}</span>
            </span>
          )}
        </div>
        <p className="prx-facts">
          {merged ? (
            <span>
              Merged{d?.mergedBy ? ` by ${who(d.mergedBy)}` : ""}
              {d?.mergedAt ? ` ${ago(d.mergedAt)}` : ""}
            </span>
          ) : (
            (by || opened) && (
              <span title={opened ? new Date(opened).toLocaleString() : undefined}>
                Opened{by ? ` by ${by}` : ""}
                {opened ? ` ${ago(opened)}` : ""}
              </span>
            )
          )}
          {!merged && updated && <span title={new Date(updated).toLocaleString()}>updated {ago(updated)}</span>}
          {counts && <span>{counts}</span>}
        </p>
        {(!!d?.closes.length || !!d?.labels.length || (open && st)) && (
          <div className="prx-row prx-tags">
            {d?.closes.map((i) => (
              <a key={i.url} className="prx-tag" href={i.url} target="_blank" rel="noreferrer" title="It closes this issue when it merges">
                Fixes {i.repo && i.repo !== repo ? `${i.repo}#${i.number}` : `#${i.number}`}
              </a>
            ))}
            {d?.labels.map((l) => (
              <span key={l.name} className="prx-tag prx-label" style={{ ["--label" as string]: `#${l.color}` }}>
                {l.name}
              </span>
            ))}
            <span className="prx-grow" />
            {open && (conflicts ? <span className="prx-merge bad">Conflicts with {base}</span> : behind ? <span className="prx-merge wait">Behind {base}</span> : st?.mergeable === true ? <span className="prx-merge ok"><Icon name="check" size={11} /> No conflicts</span> : null)}
          </div>
        )}
      </header>

      {got === undefined && <p className="prx-quiet">Asking GitHub where it stands…</p>}
      {got !== undefined && !st && !d && <p className="prx-quiet">GitHub didn't answer. Signing in to gh on this computer (gh auth login) lets Friday read the pull request.</p>}

      {d && <Description text={d.body} />}

      {steps.length > 0 && (
        <ol className="prx-steps" aria-label="Where it stands">
          {steps.map((x) => (
            <li key={x.key} className={`prx-step ${x.tone}`}>
              <span className="prx-bar" aria-hidden="true" />
              <span className="prx-step-name">{x.name}</span>
              <span className="prx-step-word">{x.word}</span>
            </li>
          ))}
        </ol>
      )}

      {open && <SeeItThrough prUrl={prUrl} state={state} events={events} status={st} lane={lane} seeing={seeing} may={may} viewer={me.role === "viewer"} busy={busy === "see"} repo={repo} ago={ago} onToggle={() => void act("see", { type: "pr.shepherd", on: !seeing, lane }, seeing ? "Friday stopped watching it." : "Friday is seeing it through.")} />}

      {note && (
        <p className="prx-quiet" role="status">
          {note}
        </p>
      )}

      {d && reviewers.length > 0 && (
        <Sec title="Reviewers" count={reviewers.length} acts={!asked ? sendReview(`Send comments to ${agentName}`) : undefined}>
          <ul className="prx-list">
            {reviewers.map((r) => (
              <li key={r.who.login}>
                <div className="prx-item" title={r.who.name ? `${r.who.name} (@${r.who.login})` : `@${r.who.login}`}>
                  <Avatar name={who(r.who)} id={r.who.login} size={20} />
                  <span className="prx-name">{who(r.who)}</span>
                  <span className={`prx-review ${r.state}`}>
                    {r.state === "approved" && <Icon name="check" size={11} />}
                    {r.state === "pending" && r.at ? `Asked ${ago(r.at)}` : REVIEW_WORD[r.state]}
                  </span>
                </div>
                {asked === r && (
                  <div className="prx-said">
                    <p>{r.body!.trim().split("\n").slice(0, 4).join("\n")}</p>
                    {sendReview(`Send to ${agentName}`)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Sec>
      )}

      {d && checks.length > 0 && <Checks checks={checks} act={handLogs || null} took={took} />}
      {/* Without the whole of it (an older runner), the failing checks it named, as before. */}
      {!d && open && failures.length > 0 && (
        <Sec title="Checks" count={failures.length} acts={handLogs || undefined}>
          <ul className="prx-list">
            {failures.map((f) => (
              <li key={`${f.workflow ?? ""}/${f.name}`} className="prx-item prx-check fail">
                <CheckMark state="fail" />
                <span className="prx-name">{f.name}</span>
                {f.link && (
                  <a className="prx-log" href={f.link} target="_blank" rel="noreferrer" title="Its log on GitHub">
                    Log
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Sec>
      )}
      {open && checksErr && <p className="prx-quiet">{checksErr}</p>}

      {d && d.commits.length > 0 && <Commits commits={d.commits} total={d.commitCount} repo={repo} prUrl={prUrl} />}

      {d && d.files.length > 0 && <Files files={d.files} total={d.changedFiles} prUrl={prUrl} />}
    </div>
  );
}

// ── Pieces ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Tone = "ok" | "bad" | "wait" | "none" | "todo" | "merged";
const CHECK_ORDER: Record<PrCheckState, number> = { fail: 0, pending: 1, pass: 2, neutral: 3, skip: 4 };
const CHECK_WORD: Record<PrCheckState, string> = { pass: "Passed", fail: "Failed", pending: "Running", skip: "Skipped", neutral: "Neutral" };
const REVIEW_WORD: Record<PrDetail["reviewers"][number]["state"], string> = { approved: "Approved", changes: "Changes asked", commented: "Commented", pending: "Asked", dismissed: "Dismissed" };
const who = (p: PrPerson) => p.name || p.login;
const first = (name: string) => name.split(/\s+/)[0] ?? name;
/** "1m 52s", "40s", "1h 3m": how long a check ran. */
const took = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

/** A section: its name and count, its actions at the end. */
function Sec({ title, count, acts, children }: { title: string; count?: number; acts?: ReactNode; children: ReactNode }) {
  return (
    <section className="prx-sec" aria-label={title}>
      <header className="prx-sec-head">
        <h3>
          {title} {count !== undefined && <span className="prx-count">{count}</span>}
        </h3>
        {acts && <span className="prx-acts">{acts}</span>}
      </header>
      {children}
    </section>
  );
}

function CheckMark({ state }: { state: PrCheckState }) {
  return (
    <span className="prx-mark" role="img" aria-label={CHECK_WORD[state]}>
      {state === "pass" ? <Icon name="check" size={10} /> : state === "fail" ? <Icon name="x" size={10} /> : state === "pending" ? <span className="prp-spin" /> : <Icon name="minus" size={10} />}
    </span>
  );
}

/** Every check: what failed and what still runs, always; what passed or was skipped, a press away. */
function Checks({ checks, act, took }: { checks: PrDetail["checks"]; act: ReactNode; took: (ms: number) => string }) {
  const [all, setAll] = useState(false);
  const urgent = checks.filter((c) => c.state === "fail" || c.state === "pending");
  const rest = checks.filter((c) => c.state !== "fail" && c.state !== "pending");
  // Nothing failing or running: the first two that passed stand for them all.
  const lead = urgent.length ? urgent : rest.slice(0, 2);
  const folded = rest.length - (urgent.length ? 0 : lead.length);
  const shown = all ? checks : lead;
  const skipped = rest.filter((c) => c.state !== "pass").length;
  return (
    <Sec title="Checks" count={checks.length} acts={act}>
      <ul className="prx-list">
        {shown.map((c, i) => (
          <li key={`${c.workflow ?? ""}/${c.name}/${i}`} className={`prx-item prx-check ${c.state}`}>
            <CheckMark state={c.state} />
            <span className="prx-name" title={c.workflow ? `${c.workflow} · ${c.name}` : c.name}>
              {c.name}
            </span>
            {c.link && (
              <a className="prx-log" href={c.link} target="_blank" rel="noreferrer" title={`${c.name}: its log on GitHub`}>
                Log
              </a>
            )}
            <span className="prx-took">{c.startedAt && c.completedAt ? took(c.completedAt - c.startedAt) : CHECK_WORD[c.state]}</span>
          </li>
        ))}
      </ul>
      {folded > 0 && (
        <button type="button" className="prx-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? "Show less" : skipped && skipped < folded ? `${folded} more finished` : skipped ? `${folded} more skipped` : `${folded} more passed`}
        </button>
      )}
    </Sec>
  );
}

const DESC_KEY = "friday.prp.description";
/** Its description, near the top and folded by its heading; once open, the first lines and Show all. Open or shut is remembered. */
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(DESC_KEY) !== "shut";
    } catch {
      return true;
    }
  });
  const [full, setFull] = useState(false);
  const long = text.length > 360 || text.split("\n").length > 6;
  const flip = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(DESC_KEY, o ? "shut" : "open");
      } catch {}
      return !o;
    });
  };
  return (
    <section className="prx-desc-sec" aria-label="Description">
      <h3 className="prx-desc-head">
        <button type="button" aria-expanded={open} onClick={flip}>
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
          Description
        </button>
      </h3>
      {open &&
        (text.trim() ? (
          <>
            <div className={`prp-desc${long && !full ? " folded" : ""}`}>
              <MessageResponse>{text}</MessageResponse>
            </div>
            {long && (
              <button type="button" className="prx-more" aria-expanded={full} onClick={() => setFull((f) => !f)}>
                {full ? "Show less" : "Show all"}
              </button>
            )}
          </>
        ) : (
          <p className="prx-quiet">No description.</p>
        ))}
    </section>
  );
}

/** Its commits, newest first: the short sha and its line; each opens on GitHub. */
function Commits({ commits, total, repo, prUrl }: { commits: PrDetail["commits"]; total: number; repo: string | undefined; prUrl: string }) {
  const [all, setAll] = useState(false);
  const newest = [...commits].reverse();
  const shown = all ? newest : newest.slice(0, 5);
  return (
    <Sec title="Commits" count={total}>
      <ul className="prx-list">
        {shown.map((c) => (
          <li key={c.sha}>
            <a className="prx-item" href={repo ? `https://github.com/${repo}/commit/${c.sha}` : prUrl} target="_blank" rel="noreferrer" title={`${c.who ?? c.login ?? "Someone"}${c.at ? `, ${new Date(c.at).toLocaleString()}` : ""}`}>
              <code className="prx-sha">{c.sha.slice(0, 7)}</code>
              <span className="prx-name">{c.headline || "(no message)"}</span>
            </a>
          </li>
        ))}
      </ul>
      {newest.length > shown.length ? (
        <button type="button" className="prx-more" onClick={() => setAll(true)}>
          Show all {newest.length}
        </button>
      ) : total > commits.length ? (
        <a className="prx-more" href={`${prUrl}/commits`} target="_blank" rel="noreferrer">
          All {total} on GitHub
        </a>
      ) : null}
    </Sec>
  );
}

/** Its files: the path and its lines added and removed. */
function Files({ files, total, prUrl }: { files: PrDetail["files"]; total: number; prUrl: string }) {
  const [all, setAll] = useState(false);
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const shown = all ? sorted : sorted.slice(0, 12);
  return (
    <Sec
      title="Files"
      count={total}
      acts={
        <a className="prx-link" href={`${prUrl}/files`} target="_blank" rel="noreferrer">
          Open the diff
        </a>
      }
    >
      <ul className="prx-list">
        {shown.map((f) => (
          <li key={f.path}>
            <a className={`prx-item prx-file ${f.change}`} href={`${prUrl}/files`} target="_blank" rel="noreferrer" title={`${f.path} (${f.change})`}>
              <span className="prx-path">
                {f.path.includes("/") && <span className="prx-dir">{f.path.slice(0, f.path.lastIndexOf("/") + 1)}</span>}
                {f.path.slice(f.path.lastIndexOf("/") + 1)}
              </span>
              <span className="prx-lines">
                {f.additions > 0 && <span className="add">+{f.additions}</span>}
                {f.deletions > 0 && <span className="del">−{f.deletions}</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {sorted.length > shown.length ? (
        <button type="button" className="prx-more" onClick={() => setAll(true)}>
          Show all {sorted.length}
        </button>
      ) : total > files.length ? (
        <a className="prx-more" href={`${prUrl}/files`} target="_blank" rel="noreferrer">
          {total - files.length} more on GitHub
        </a>
      ) : null}
    </Sec>
  );
}

/**
 * Every pull request the session opened, newest first: where each stands as its mark, its title, its number and a word on it.
 * Picking one shows it in the panel.
 */
type Brief = { title: string; additions: number; deletions: number; draft: boolean; mergedAt?: string; closed?: boolean };
function PrList({ all, shown, sid, invite, onPick }: { all: { url: string; ts: number }[]; shown: string; sid: string; invite: string; onPick: (url: string) => void }) {
  const { prs } = usePrs();
  // What Code Review has read already, and the rest asked of the session's computer, one each (the server keeps each half a minute).
  const [asked, setAsked] = useState<Record<string, Brief>>({});
  const known = new Map<string, Brief>([...(prs?.merged ?? []), ...(prs?.review ?? []), ...(prs?.mine ?? [])].map((p: PullRequest) => [p.url, p]));
  const merged = new Set((prs?.merged ?? []).map((p) => p.url));
  const missing = all.filter((p) => !known.has(p.url)).map((p) => p.url).join(" ");
  useEffect(() => {
    if (!missing) return;
    let live = true;
    for (const url of missing.split(" "))
      void fetch(`/api/sessions/${encodeURIComponent(sid)}/pr?invite=${encodeURIComponent(invite)}&detail=1&url=${encodeURIComponent(url)}`, { credentials: "same-origin" })
        .then((r) => r.json() as Promise<{ pr: Got }>)
        .then((r) => {
          const d = r.pr?.detail;
          if (!live || !d) return;
          setAsked((a) => ({ ...a, [url]: { title: d.title, additions: d.additions, deletions: d.deletions, draft: d.mergeState === "DRAFT" || !!r.pr?.status?.draft, ...(d.mergedAt ? { mergedAt: String(d.mergedAt) } : {}), closed: r.pr?.status?.state === "closed" } }));
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [missing, sid, invite]);
  const ago = (ts: number) => ((t) => (t === "now" ? "just now" : /\d$/.test(t) ? t : `${t} ago`))(relTime(ts));
  return (
    <div className="prp prx prp-list-view">
      <header className="prx-list-head">
        <h3>
          Pull requests <span className="prx-count">{all.length}</span>
        </h3>
      </header>
      <ul className="prx-prs" aria-label="Pull requests from this session">
        {all.map(({ url, ts }) => {
          const pr = known.get(url) ?? asked[url];
          const ref = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
          const isMerged = merged.has(url) || !!pr?.mergedAt;
          const mergedAt = pr?.mergedAt ? (/^\d+$/.test(pr.mergedAt) ? Number(pr.mergedAt) : Date.parse(pr.mergedAt)) : NaN;
          const kind = isMerged ? "merged" : pr?.closed ? "closed" : pr?.draft ? "draft" : "open";
          const word = isMerged ? (Number.isFinite(mergedAt) ? `merged ${ago(mergedAt)}` : "merged") : pr?.closed ? "closed" : pr?.draft ? "draft" : `opened ${ago(ts)}`;
          return (
            <li key={url}>
              <button type="button" className="prx-pr" aria-current={url === shown ? "true" : undefined} onClick={() => onPick(url)}>
                <span className={`prx-pr-mark ${kind}`} role="img" aria-label={kind === "merged" ? "Merged" : kind === "closed" ? "Closed" : kind === "draft" ? "Draft" : "Open"}>
                  <Icon name={isMerged ? "gitMerge" : "gitPullRequest"} size={15} />
                </span>
                <span className="prx-pr-text">
                  <span className="prx-pr-title">{pr?.title ?? (ref ? `${ref[1]} #${ref[2]}` : url)}</span>
                  <span className="prx-pr-sub">
                    {ref ? `#${ref[2]} · ` : ""}
                    {word}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type LogLine = { seq: number; ts: number; icon: IconName; text: string; tone?: "ok" | "bad" | "warn"; sha?: string };

/** What Friday does next, in words, from the same decision its loop makes every 45 seconds (shepherd.ts). */
function nowWords(a: ReturnType<typeof shepherdNext>): { text: string; tone?: "bad" | "ok" } {
  switch (a.kind) {
    case "wait":
      return { text: a.why === "nothing to watch" ? "Starting…" : `Waiting: ${a.why}.` };
    case "checks":
      return { text: `Handing the failing checks to the agent, round ${a.round} of ${MAX_CHECK_ROUNDS}.`, tone: "bad" };
    case "conflicts":
      return { text: `Handing the conflict with the base to the agent, try ${a.round} of ${MAX_CONFLICT_ROUNDS}.`, tone: "bad" };
    case "comments":
      return { text: "Checks pass and it merges cleanly: watching for new review comments." };
    case "push":
      return { text: "Committing and pushing the agent's fix." };
    case "end":
      return { text: a.text, tone: a.outcome === "merged" ? "ok" : undefined };
  }
}

/**
 * See it through to merge (shepherd.ts), as one row with a switch (Arun's mock, 2026-12-05): what it does, or the last thing it did,
 * under its name. While it works, what it is doing now, the rounds it has used, and every step it took a press away.
 */
function SeeItThrough({ prUrl, state, events, status, lane, seeing, may, viewer, busy, repo, ago, onToggle }: { prUrl: string; state: SessionState; events: readonly SessionEvent[]; status: PrStatus | null; lane: string; seeing: boolean; may: boolean; /** Watching only: no switch. */ viewer: boolean; busy: boolean; repo: string | undefined; ago: (ts: number) => string; onToggle: () => void }) {
  const [all, setAll] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const watch = state.shepherd;
  // This pull request's last watch, from when it was last handed over: another one's in the same session isn't its (Arun's
  // screenshot, 2026-11-20: "Last time: Merged" under an open #2, about #1).
  const from = [...events].reverse().find((e) => e.body.type === "pr.shepherd" && e.body.on && e.body.prUrl === prUrl);
  const ended = from ? events.find((e) => e.seq > from.seq && e.body.type === "pr.shepherd.ended" && (e.lane ?? MAIN_LANE) === (from.lane ?? MAIN_LANE)) : undefined;
  const inWatch = from ? events.filter((e) => e.seq >= from.seq && (e.lane ?? MAIN_LANE) === (from.lane ?? MAIN_LANE)) : [];
  let handedAt = 0;
  const log: LogLine[] = [];
  for (const e of inWatch) {
    const b = e.body;
    if (b.type === "pr.shepherd") log.push({ seq: e.seq, ts: e.ts, icon: b.on ? "play" : "stop", text: b.on ? `${e.actor.name.split(/\s+/)[0]} handed it to Friday` : `${e.actor.name.split(/\s+/)[0]} took it back` });
    else if (b.type === "pr.shepherd.step") {
      if (b.step !== "pushed" && b.step !== "rerequested") handedAt = e.seq;
      log.push({ seq: e.seq, ts: e.ts, icon: b.step === "pushed" ? "gitCommit" : b.step === "comments" ? "chat" : b.step === "conflicts" ? "gitMerge" : b.step === "rerequested" ? "refresh" : "x", text: b.text, tone: b.step === "checks" || b.step === "conflicts" ? "bad" : b.step === "pushed" ? "ok" : undefined, ...(b.sha ? { sha: b.sha } : {}) });
    } else if (b.type === "pr.shepherd.ended") log.push({ seq: e.seq, ts: e.ts, icon: b.outcome === "merged" ? "gitMerge" : b.outcome === "stopped" ? "hand" : "check", text: b.text, tone: b.outcome === "merged" ? "ok" : b.outcome === "stopped" ? "warn" : undefined });
    // The agent's work on what it was handed: when it took it up and how its run ended.
    else if (handedAt && b.type === "run.started" && e.seq > handedAt) log.push({ seq: e.seq, ts: e.ts, icon: "agent", text: "The agent started on it" });
    else if (handedAt && b.type === "run.ended" && e.seq > handedAt) log.push({ seq: e.seq, ts: e.ts, icon: b.outcome === "error" ? "x" : "check", text: b.outcome === "error" ? `The agent stopped with an error${b.error ? `: ${b.error}` : ""}` : b.outcome === "done" ? "The agent finished its fix" : `The agent's run ended (${b.outcome})`, tone: b.outcome === "error" ? "bad" : undefined });
    else if (handedAt && b.type === "review.done" && e.seq > handedAt) log.push({ seq: e.seq, ts: e.ts, icon: "eye", text: b.error ? `The second review couldn't run: ${b.error}` : b.findings.length ? `The second review found ${b.findings.length} thing${b.findings.length === 1 ? "" : "s"} to look at` : "The second review found nothing to fix", tone: b.findings.some((f) => f.severity !== "low") ? "warn" : undefined });
  }
  const shown = (all ? log : log.slice(-8)).slice().reverse();
  const rounds = (step: string) => inWatch.filter((e) => e.body.type === "pr.shepherd.step" && e.body.step === step).length;
  const pushes = rounds("pushed");
  const next = seeing ? nowWords(shepherdNext(state, events as SessionEvent[], status, Date.now(), { reviewer: !isLocal() && !!state.options.review })) : null;
  const last = !seeing && ended?.body.type === "pr.shepherd.ended" ? ended.body : null;
  const handedBy = watch?.by.split(/\s+/)[0];
  const newest = log.at(-1);
  // Under its name: what it does while off; the last thing it did while on (or who handed it over); why it stopped last time.
  const sub = seeing
    ? newest && newest.text && !/handed it to Friday$/.test(newest.text)
      ? `${newest.text.replace(/\.$/, "")} · ${ago(newest.ts)}`
      : `Handed over by ${handedBy ?? "you"}${from ? ` ${ago(from.ts)}` : ""}`
    : last?.outcome === "stopped"
      ? `Stopped ${ended ? ago(ended.ts) : ""}: ${last.text}`
      : "Fixes failing checks, conflicts and review comments until it can merge. You merge.";
  return (
    <section className={`prx-see${seeing ? " on" : ""}`} aria-label="See it through">
      <div className="prx-see-row">
        <span className="prx-see-mark" aria-hidden="true">
          <Icon name="shield" size={15} />
        </span>
        {viewer ? (
          <div className="prx-see-text">
            <b>Friday sees it through</b>
            <span>{sub}</span>
          </div>
        ) : (
          <span className="prx-see-switch" title={may ? undefined : "Its agent isn't connected: start or reconnect it, then Friday can see this through."}>
            <Switch placement="end" checked={seeing} disabled={busy || !may} onChange={onToggle} label="Friday sees it through" description={sub} />
          </span>
        )}
      </div>
      {seeing && next && (
        <div className="prx-see-now">
          <p className={next.tone ? next.tone : undefined}>{next.text}</p>
          <p className="prx-see-meters">
            {rounds("checks")}/{MAX_CHECK_ROUNDS} check fixes · {rounds("conflicts")}/{MAX_CONFLICT_ROUNDS} conflict tries · {pushes} push{pushes === 1 ? "" : "es"}
          </p>
        </div>
      )}
      {seeing && log.length > 0 && (
        <div className="prx-see-log">
          <button type="button" className="prx-more" aria-expanded={logOpen} onClick={() => setLogOpen((o) => !o)}>
            <Icon name={logOpen ? "chevronDown" : "chevronRight"} size={12} /> What Friday did
          </button>
          {logOpen && (
            <>
              <ol aria-label="What Friday did">
                {shown.map((l) => (
                  <li key={l.seq} data-tone={l.tone}>
                    <span className="prx-see-log-text">
                      {l.text}
                      {l.sha && repo ? (
                        <a href={`https://github.com/${repo}/commit/${l.sha}`} target="_blank" rel="noreferrer" title="The commit on GitHub">
                          <code>{l.sha.slice(0, 7)}</code>
                        </a>
                      ) : l.sha ? (
                        <code>{l.sha.slice(0, 7)}</code>
                      ) : null}
                    </span>
                    <time dateTime={new Date(l.ts).toISOString()} title={new Date(l.ts).toLocaleString()}>
                      {ago(l.ts)}
                    </time>
                  </li>
                ))}
              </ol>
              {log.length > 8 && (
                <button type="button" className="prx-more" onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show all ${log.length} steps`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The session's Checks (check-panel v2, frames 8–11; Arun, 2026-12-06: "we need to work on the side panel for it to show all of the
 * checks in a session for audit/visibility!"): every check the session ran, every lane and every try, newest first (check-list.ts),
 * as the Agent Inbox rebuild draws them. A summary line, filters (All, Failed, Not proven, Needs you), List / Timeline / Table (the
 * table from 640 wide), and Export (Copy as Markdown, Copy as JSON, Save as file…). A row opens its check, which has All checks to
 * come back.
 */
import { useMinuteTick } from "./check-out.js";
import { useMemo, useState } from "react";
import type { SessionEvent } from "../types.js";
import type { SessionState } from "../session/projection.js";
import { agentNameFor } from "./agent-name.js";
import { checksJson, checksMarkdown, checksSummary, dayOf, filterChecks, sessionChecks, type CheckFilter, type CheckRow } from "../check-list.js";
import { AgentInbox, type InboxItem } from "./components/affect-pro/agent-inbox.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { useWidth } from "./CheckPanel.js";

const at = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function useSessionChecks(state: SessionState, events: readonly SessionEvent[]): CheckRow[] {
  // Read again on every new event (a reconnect hands over a new list of the same length, and another session's list may be as
  // long: each is its own), and once a minute while one is checking, so one cut short turns to stopped.
  const checking = useMemo(() => events.some((e) => e.body.type === "proof.verdict" && e.body.phase === "checking"), [events]);
  const tick = useMinuteTick(checking);
  return useMemo(() => sessionChecks(events, (l) => agentNameFor(state, l), (l) => state.engines[l]?.tool), [events, state.engines, tick]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function CheckList({ state, events, onOpen }: { state: SessionState; events: readonly SessionEvent[]; onOpen: (row: CheckRow) => void }) {
  const rows = useSessionChecks(state, events);
  const [root, width] = useWidth<HTMLDivElement>();
  const [filter, setFilter] = useState<CheckFilter>("all");
  const [note, setNote] = useState("");
  const s = checksSummary(rows);
  const shown = filterChecks(rows, filter);
  const title = state.title || "This session";
  const say = (t: string) => {
    setNote(t);
    setTimeout(() => setNote((n) => (n === t ? "" : n)), 2200);
  };
  const copy = (text: string, what: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => say(`Copied ${what}`),
      () => say("It couldn't be copied here"),
    );
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([checksMarkdown(rows, title)], { type: "text/markdown" }));
    a.download = `checks-${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "session"}.md`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    say("Saved");
  };
  const items: InboxItem[] = shown.map((r) => ({
    id: r.key,
    tone: r.tone,
    title: r.task || "The work",
    word: r.accepted ? `${r.word} · tests counted` : r.sent ? `${r.word} · sent back` : r.word,
    who: r.tool ? <EngineMark tool={r.tool} size={14} /> : <Icon name="agent" size={13} />,
    whoName: r.agent,
    sub: `Try ${r.try}`,
    at: at(r.at),
    day: dayOf(r.at),
    ...(r.commit ? { commit: r.commit } : {}),
    facts: [r.tests, r.review, r.walk].map((f) => ({ text: f.text, tone: f.tone === "live" ? "none" : f.tone })),
    ...(r.follows ? { follows: true } : {}),
  }));
  return (
    <div className={`vfp cp cp-list${width < 440 ? " narrow" : ""}`} aria-label="Checks" ref={root}>
      <div className="cp-pb">
        <b className="cp-pb-t">Checks</b>
        <span className="cp-pb-c">This session</span>
        <span className="cp-sp" />
        <span className="cp-pb-note" role="status" aria-live="polite">
          {note}
        </span>
      </div>
      <div className="cp-b">
        {rows.length ? (
          <AgentInbox<CheckFilter>
            items={items}
            width={width}
            filter={filter}
            onFilter={setFilter}
            onOpen={(id) => {
              const r = rows.find((x) => x.key === id);
              if (r) onOpen(r);
            }}
            columns={["Tests", "Review", "Walk"]}
            summary={
              <>
                <b>
                  {s.all} {s.all === 1 ? "check" : "checks"}
                </b>
                {[
                  s.verified ? <span key="v">{s.verified} verified</span> : null,
                  s.failed ? <span key="f" className="rd">{s.failed} failed</span> : null,
                  s.unproven ? <span key="u" className="am">{s.unproven} not proven</span> : null,
                  s.needs ? <span key="n" className="am">{s.needs} needs you</span> : null,
                  s.accepted ? <span key="a">{s.accepted} counted by a person</span> : null,
                  s.checking ? <span key="c">{s.checking} checking</span> : null,
                ]
                  .filter(Boolean)
                  .flatMap((x, i) => (i ? [<i key={`d${i}`}>·</i>, x] : [x]))}
              </>
            }
            filters={[
              { value: "all", label: "All", count: s.all },
              { value: "failed", label: "Failed", count: s.failed },
              { value: "unproven", label: "Not proven", count: s.unproven },
              { value: "needs", label: "Needs you", count: s.needs },
            ]}
            exportItems={[
              { label: "Copy as Markdown", description: "A table for a PR or a doc", icon: <Icon name="copy" size={15} />, onSelect: () => copy(checksMarkdown(rows, title), "as Markdown") },
              { label: "Copy as JSON", description: "Every check with its proof", icon: <Icon name="code" size={15} />, onSelect: () => copy(checksJson(rows, title), "as JSON") },
              { label: "Save as file…", icon: <Icon name="download" size={15} />, divider: true, onSelect: save },
            ]}
            empty={filter === "all" ? "No checks yet." : "No checks here."}
          />
        ) : (
          <div className="cp-empty">
            <p>No checks yet</p>
          </div>
        )}
      </div>
    </div>
  );
}

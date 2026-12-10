// Agent Inbox (affectUI Pro, rebuilt by hand from its public docs, clean style; no Pro source fetched), as one calm list: each item's
// status, title, agent and latest facts, newest first, grouped by day; filter tabs; a list, a timeline (later attempts hang off the one
// before) or, wide, a table; an Export menu. The Check panel's session Checks (check-panel v2, frames 8–11).
import { useState, type ReactNode } from "react";
import { SegmentedControl } from "../affect/segmented-control.js";
import { DropdownMenu, type DropdownMenuItem } from "../affect/dropdown-menu.js";
import { Icon } from "../../icons.js";
import { Mark, type Tone } from "./check-parts.js";

export type InboxFact = { text: string; tone: Tone | "none" };
export type InboxItem = {
  id: string;
  tone: Tone;
  title: string;
  word: string;
  /** Who did it: a face or mark. */
  who: ReactNode;
  whoName: string;
  sub: string;
  at: string;
  day: string;
  commit?: string;
  /** Tests, review, walk: shown at the row's right and as the table's columns. */
  facts: InboxFact[];
  /** It follows another item (a later try): indented on the timeline. */
  follows?: boolean;
};
export type InboxFilter<F extends string> = { value: F; label: string; count: number };
export type InboxView = "list" | "timeline" | "table";

const toneClass = (t: Tone | "none") => (t === "bad" ? "rd" : t === "need" ? "am" : "");

export function AgentInbox<F extends string>({
  items,
  summary,
  filters,
  filter,
  onFilter,
  width,
  view: view0,
  onOpen,
  exportItems,
  columns,
  empty,
}: {
  items: InboxItem[];
  summary: ReactNode;
  filters: InboxFilter<F>[];
  filter: F;
  onFilter: (f: F) => void;
  /** The panel's width: a table from 640 up; filter counts drop under 440 (the summary already says them). */
  width: number;
  view?: InboxView;
  onOpen: (id: string) => void;
  exportItems: DropdownMenuItem[];
  /** The table's fact columns, in the facts' order. */
  columns: string[];
  empty?: ReactNode;
}) {
  const wide = width >= 640;
  const [pick, setPick] = useState<InboxView | null>(view0 ?? null);
  const view: InboxView = pick === "table" && !wide ? "list" : (pick ?? (wide ? "table" : "list"));
  const days = [...new Set(items.map((c) => c.day))];
  const facts = (c: InboxItem) => (
    <span className="cp-fa">
      {c.facts.map((f, i) => (
        <span key={i} className={toneClass(f.tone)}>
          {f.text}
        </span>
      ))}
    </span>
  );
  const row = (c: InboxItem) => (
    <button type="button" className={`cp-ck-r ${c.tone}`} onClick={() => onOpen(c.id)} aria-label={`${c.word}: ${c.title}, ${c.sub}, ${c.at}`}>
      <Mark t={c.tone} />
      <span className="cp-ck-m">
        <span className="cp-ck-1">
          <span className="cp-ck-t">{c.title}</span>
          <span className="cp-ck-at">{c.at}</span>
        </span>
        <span className="cp-ck-2">
          <span className={`cp-ck-v ${c.tone}`}>{c.word}</span>
          <i>·</i>
          {c.who}
          <span>{c.sub}</span>
          <span className="cp-sp" />
          {facts(c)}
        </span>
      </span>
    </button>
  );
  return (
    <div className="cp-ck">
      <div className="cp-ck-sum">{summary}</div>
      <div className="cp-ck-tools">
        <SegmentedControl<F> size="sm" variant="tray" aria-label="Filter the checks" value={filter} onChange={onFilter} options={filters.map((f) => ({ value: f.value, label: f.label, ...(width >= 440 ? { count: f.count } : {}) }))} />
        <span className="cp-sp" />
        <div className="cp-ck-vw" role="radiogroup" aria-label="Layout">
          {(
            [
              ["list", "list", "List"],
              ["timeline", "gitCommit", "Timeline"],
              ...(wide ? [["table", "columns", "Table"]] : []),
            ] as [InboxView, "list" | "gitCommit" | "columns", string][]
          ).map(([v, ic, l]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} aria-label={l} title={l} className={`cp-ib${view === v ? " on" : ""}`} onClick={() => setPick(v)}>
              <Icon name={ic} size={14} />
            </button>
          ))}
        </div>
        <DropdownMenu
          align="end"
          title="Export"
          width={236}
          items={exportItems}
          trigger={({ triggerProps }) => (
            <button {...triggerProps} type="button" className="cp-ib" aria-label="Export" title="Export">
              <Icon name="download" size={14} />
            </button>
          )}
        />
      </div>
      {!items.length ? (
        <div className="cp-ck-empty">{empty ?? "No checks here."}</div>
      ) : view === "table" ? (
        <div className="cp-tb" role="table" aria-label="Checks">
          <div className="cp-tb-r th" role="row">
            {["", "Task", "Agent", ...columns, "Commit", "Time"].map((h, i) => (
              <span key={i} role="columnheader" className={i >= 3 ? "num" : ""}>
                {h}
              </span>
            ))}
          </div>
          {items.map((c) => (
            <div key={c.id} role="row" className={`cp-tb-r ${c.tone}`} tabIndex={0} onClick={() => onOpen(c.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(c.id))} aria-label={`${c.word}: ${c.title}`}>
              <span role="cell">
                <Mark t={c.tone} />
              </span>
              <span role="cell" className="cp-tb-tc">
                <span className="cp-tb-t" title={c.title}>
                  {c.title}
                </span>
                <span className="cp-tb-v">
                  <span className={`cp-ck-v ${c.tone}`}>{c.word}</span>
                  <i>·</i>
                  {c.sub}
                </span>
              </span>
              <span role="cell" className="cp-tb-a" title={c.whoName}>
                {c.who}
              </span>
              {c.facts.map((f, i) => (
                <span key={i} role="cell" className={`num ${toneClass(f.tone)}`}>
                  {f.text}
                </span>
              ))}
              <span role="cell" className="num">
                {c.commit ? <code>{c.commit}</code> : "—"}
              </span>
              <span role="cell" className="num cp-mu">
                {c.at}
              </span>
            </div>
          ))}
        </div>
      ) : view === "timeline" ? (
        <ol className="cp-tl" aria-label="Checks over time">
          {items.map((c, i) => (
            <li key={c.id} className={`cp-tl-r ${c.tone}${c.follows ? " chain" : ""}${i === items.length - 1 ? " last" : ""}`}>
              <span className="cp-tl-at">{c.at}</span>
              <span className="cp-tl-rail">
                <Mark t={c.tone} />
              </span>
              <button type="button" className="cp-tl-m" onClick={() => onOpen(c.id)}>
                <span className="cp-ck-t">{c.title}</span>
                <span className="cp-ck-2">
                  <span className={`cp-ck-v ${c.tone}`}>{c.word}</span>
                  <i>·</i>
                  {c.who}
                  <span>{c.sub}</span>
                  {c.commit && (
                    <>
                      <i>·</i>
                      <code>{c.commit}</code>
                    </>
                  )}
                </span>
                <span className="cp-ck-3">{facts(c)}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        days.map((d) => (
          <section key={d} className="cp-ck-day" aria-label={d}>
            <div className="cp-ck-dh">{d}</div>
            <ol className="cp-ck-l">
              {items
                .filter((c) => c.day === d)
                .map((c) => (
                  <li key={c.id}>{row(c)}</li>
                ))}
            </ol>
          </section>
        ))
      )}
    </div>
  );
}

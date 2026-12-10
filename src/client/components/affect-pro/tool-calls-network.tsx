// Tool Calls Network (affectUI Pro, rebuilt by hand from its public docs, clean style; no Pro source fetched): every call a row with
// its status, its exit, its time and, wide, a waterfall bar; the picked call's body under it; an errors-only filter. The Check panel's
// Output (check-panel v2, frame 7).
import { useState, type ReactNode } from "react";
import { SegmentedControl } from "../affect/segmented-control.js";
import { Log, Mark, type LogLine } from "./check-parts.js";

export type NetworkCall = {
  id: string;
  what: string;
  fact?: string;
  cmd: string;
  /** Undefined: it never ran, or its exit isn't known. */
  exit?: number;
  time?: string;
  /** Where it sits on the waterfall, 0–100, and how long, 0–100. */
  start?: number;
  len?: number;
  by?: string;
  log?: LogLine[];
  /** More than the log shows: "Show all 38 lines" and what it opens. */
  more?: { words: string; lines: LogLine[] };
  extra?: ReactNode;
};

export function ToolCallsNetwork({ calls, wide, open: first, head }: { calls: NetworkCall[]; wide: boolean; open?: string | undefined; head?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(first ?? null);
  const [only, setOnly] = useState<"all" | "failed">("all");
  const [full, setFull] = useState<Set<string>>(() => new Set());
  const bad = calls.filter((c) => c.exit !== undefined && c.exit !== 0);
  const shown = only === "failed" ? bad : calls;
  return (
    <div className="cp-nw-wrap">
      <div className="cp-op-h">
        {head}
        <span className="cp-sp" />
        {bad.length > 0 && (
          <SegmentedControl<"all" | "failed">
            size="sm"
            variant="tray"
            aria-label="Show"
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", label: "All" },
              { value: "failed", label: "Exited ≠ 0", count: bad.length },
            ]}
          />
        )}
      </div>
      <ol className="cp-nw" aria-label="Commands">
        {shown.map((c) => {
          const on = open === c.id;
          const t = c.exit === undefined ? "none" : c.exit ? "bad" : "ok";
          const lines = full.has(c.id) && c.more ? c.more.lines : c.log;
          return (
            <li key={c.id} className={`cp-nw-r ${t}${on ? " on" : ""}`}>
              <button type="button" className="cp-nw-h" aria-expanded={on} onClick={() => setOpen(on ? null : c.id)}>
                <Mark t={t} />
                <span className="cp-nw-m">
                  <span className="cp-nw-w">
                    {c.what}
                    {c.fact && <span className="cp-nw-f">{c.fact}</span>}
                  </span>
                  <code className="cp-nw-c" title={c.cmd}>
                    {c.cmd}
                  </code>
                </span>
                {wide && c.start !== undefined && (
                  <span className="cp-nw-wf" aria-hidden="true">
                    <span className={`cp-nw-bar ${t}`} style={{ left: `${c.start}%`, width: `${Math.max(c.len ?? 0, 1.5)}%` }} />
                  </span>
                )}
                <span className={`cp-nw-x ${t}`}>{c.exit === undefined ? "–" : `exit ${c.exit}`}</span>
                <span className="cp-nw-ms">{c.time ?? ""}</span>
              </button>
              {on && (
                <div className="cp-nw-b">
                  {c.by && <div className="cp-nw-by">{c.by}</div>}
                  {lines?.length ? <Log lines={lines} more={!full.has(c.id) ? c.more?.words : undefined} onMore={() => setFull(new Set(full).add(c.id))} /> : <p className="cp-mu cp-sm">It printed nothing.</p>}
                  {c.extra}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

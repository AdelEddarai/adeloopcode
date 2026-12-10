/**
 * The project's audit log (verdict.ts auditRows; the proof-everywhere mock's seventh frame): every checked run of the project's
 * threads, newest first: when, the task, the agent, what checked it, the verdict, its tries and what happened to it after. A row opens
 * to its record: what was asked, the commit checked, its claims, where it ran, each command with its exit code, and what went back to
 * the agent. Filtered to Not proven, Sent back or Undone later, and exported whole as JSON.
 */
import { useEffect, useMemo, useState } from "react";
import type { AuditRow } from "../verdict.js";
import { verdictWords } from "../verdict.js";
import type { EngineTool } from "../types.js";
import { api } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import type { Identity } from "./storage.js";
import "./verify.css";

type Row = AuditRow & { agent: string; tool?: EngineTool };
type Filter = "all" | "unproven" | "sent" | "undone";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["unproven", "Not proven"],
  ["sent", "Sent back"],
  ["undone", "Undone later"],
];
const keep = (f: Filter) => (r: Row) => f === "all" || (f === "unproven" ? r.phase === "unproven" || !!r.unbacked : f === "sent" ? r.sent : !!r.undoneAt);
const when = (ts: number) => {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const checksLine = (r: Row) => {
  const t = r.checks.find((c) => c.kind === "tests" && c.ran);
  const parts = [t ? `${(t.passed ?? 0) + (t.failed ?? 0) || ""} tests`.trim() : "", ...r.checks.filter((c) => c.kind !== "tests" && c.ran).map((c) => c.kind)];
  return parts.filter(Boolean).join(" · ") || "none";
};

export function AuditLog({ identity, sids, onClose }: { identity: Identity; sids: string[]; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const key = sids.join(",");
  useEffect(() => {
    let live = true;
    setErr("");
    api<{ rows: Row[] }>(identity, "/api/verify/log", { method: "POST", body: JSON.stringify({ sids }) }).then(
      (r) => live && setRows(r.rows),
      (e: Error) => live && (setErr(e.message || "Couldn't read the log."), setRows((was) => was ?? [])),
    );
    return () => void (live = false);
  }, [identity, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (rows ?? []).filter(keep(filter)), [rows, filter]);
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), rows: rows ?? [] }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `friday-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <div className="aud" role="dialog" aria-label="Audit">
      <div className="aud-top">
        <h3>Audit</h3>
        <div className="aud-chips" role="group" aria-label="Show">
          {FILTERS.map(([f, label]) => (
            <button key={f} type="button" className={`aud-chip${filter === f ? " on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label}
              <span className="aud-n">{(rows ?? []).filter(keep(f)).length}</span>
            </button>
          ))}
        </div>
        <span className="evc-sp" />
        <button type="button" className="btn small" onClick={exportJson} disabled={!rows?.length}>
          Export
        </button>
        <button type="button" className="aud-x" aria-label="Close the audit" title="Close" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="aud-scroll">
        <div className="aud-row aud-h" aria-hidden="true">
          <span>Time</span>
          <span>Task</span>
          <span>Agent</span>
          <span>Checks</span>
          <span>Verdict</span>
          <span>Reviewed by</span>
          <span>Tries</span>
          <span>After</span>
        </div>
        {rows === null && <p className="aud-empty">Reading the log…</p>}
        {rows !== null && !shown.length && <p className="aud-empty">{err || (filter === "all" ? "No checked runs here yet." : "None.")}</p>}
        {shown.map((r) => {
          const id = `${r.sid}:${r.lane}:${r.run}`;
          const w = verdictWords(r);
          const on = open === id;
          return (
            <div key={id} className={`aud-item${on ? " open" : ""}`}>
              <button type="button" className="aud-row" aria-expanded={on} onClick={() => setOpen(on ? null : id)}>
                <span className="aud-m">{when(r.at)}</span>
                <span className="aud-t" title={r.asked || r.title}>
                  {r.asked || r.title || "Untitled"}
                </span>
                <span className="aud-agent">
                  {r.tool && <EngineMark tool={r.tool} size={13} />}
                  {r.agent}
                </span>
                <span className="aud-m">{checksLine(r)}</span>
                <span>
                  <span className={`vf-pill sm ${w.tone}`}>{r.phase === "verified" && r.try > 1 ? `${w.text} · try ${r.try}` : w.text}</span>
                </span>
                <span className="aud-agent aud-m">
                  {r.review?.tool && r.review.verdict && <EngineMark tool={r.review.tool} size={13} />}
                  {r.review?.verdict ? r.review.name : "—"}
                </span>
                <span className="aud-m">{r.try}</span>
                <span className={`aud-m${r.undoneAt ? " bad" : ""}`}>{r.undoneAt ? `Undone ${when(r.undoneAt)}` : "Kept"}</span>
              </button>
              {on && (
                <dl className="aud-rec">
                  <div>
                    <dt>Asked</dt>
                    <dd>{r.asked ? `“${r.asked}”${r.askedAt ? ` · ${when(r.askedAt)}` : ""}` : "Not said"}</dd>
                  </div>
                  <div>
                    <dt>Commit checked</dt>
                    <dd>{r.commit ? <code>{r.commit}</code> : "Not known"}{r.files ? ` + ${r.files} changed ${r.files === 1 ? "file" : "files"}` : ""}</dd>
                  </div>
                  <div>
                    <dt>Claims</dt>
                    <dd>{r.claims}{r.unbacked ? ` · not backed: “${r.unbacked}”` : ""}</dd>
                  </div>
                  <div>
                    <dt>Ran on</dt>
                    <dd>{r.where}</dd>
                  </div>
                  <div>
                    <dt>Commands</dt>
                    <dd>
                      {r.checks.length
                        ? r.checks.map((c, i) => (
                            <span key={i} className="aud-cmd">
                              <code>{c.command}</code> {c.ran ? `exit ${c.exit ?? (c.ok ? 0 : "?")}` : "didn't run"} · {c.by === "friday" ? "Friday" : r.agent}
                            </span>
                          ))
                        : "None"}
                    </dd>
                  </div>
                  <div>
                    <dt>Review</dt>
                    <dd>{r.review?.verdict ? `${r.review.name}: ${r.review.verdict === "right" ? "looks right" : "has issues"}${r.review.summary ? `. ${r.review.summary}` : ""}${r.review.issues.length ? ` · ${r.review.issues.join("; ")}` : ""}` : (r.review?.skipped ?? "Not reviewed")}</dd>
                  </div>
                  {r.accepted && (
                    <div>
                      <dt>Chosen</dt>
                      <dd>
                        {r.accepted.by} counted the tests as the proof · {when(r.accepted.at)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>Sent back</dt>
                    <dd>{r.sentBack ? `${r.sentBack} ${r.sentBack === 1 ? "time" : "times"}${r.why ? `: ${r.why}` : ""}` : "No"}</dd>
                  </div>
                </dl>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One thing a reviewer found, as the evidence card and the check panel both show it (Arun, 2026-12-02, on Codex's issues as long
 * red paragraphs: "design this better....", "this gives me nothing really idk what im looking at"). A severity chip, the issue's first
 * sentence as its title, where it is (`backtest_soak.py:77`, the whole path in its tooltip; pressed, the file opens at that line, or
 * the path is copied where nothing can open it), and the rest of what it said behind More.
 */
import { useState } from "react";
import { Badge } from "./components/affect/badge.js";
import { Tooltip } from "./components/affect/tooltip.js";
import { issueParts, SEVERITY_WORD, type ReviewIssue } from "../verdict.js";
import { MAIN_LANE } from "../types.js";

const TONE = { high: "danger", medium: "warning", low: "neutral", nit: "neutral" } as const;

/** A file and line as a chip: its name and line, the whole path in the tooltip. */
export function FileChip({ path, line, lane }: { path: string; line?: number | undefined; lane: string }) {
  const [copied, setCopied] = useState(false);
  const name = path.replace(/\\/g, "/").split("/").pop() || path;
  const label = `${name}${line ? `:${line}` : ""}`;
  return (
    <Tooltip content={copied ? "Path copied" : `${path}${line ? `:${line}` : ""}`}>
      <button
        type="button"
        className="iss-loc"
        aria-label={`Open ${path}${line ? ` at line ${line}` : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          const ev = new CustomEvent("friday:open-file", { detail: { path, ...(line ? { line } : {}), ...(lane !== MAIN_LANE ? { lane } : {}), from: e.currentTarget }, cancelable: true });
          // Nothing here to open it in (a window with no folder): the path is copied instead.
          if (dispatchEvent(ev))
            void navigator.clipboard?.writeText(path).then(
              () => (setCopied(true), setTimeout(() => setCopied(false), 1400)),
              () => {},
            );
        }}
      >
        {label}
      </button>
    </Tooltip>
  );
}

export function IssueItem({ issue, lane, open: openFirst = false }: { issue: ReviewIssue; lane: string; /** The rest shown at first (the panel); the card keeps it closed. */ open?: boolean }) {
  const [open, setOpen] = useState(openFirst);
  const { title, rest } = issueParts(issue.text);
  return (
    <div className={`iss sev-${issue.severity}`}>
      <div className="iss-top">
        <Badge tone={TONE[issue.severity]} size="sm" className="iss-sev">
          {SEVERITY_WORD[issue.severity]}
        </Badge>
        <span className="iss-title">{title}</span>
      </div>
      {(issue.file || rest) && (
        <div className="iss-meta">
          {issue.file && <FileChip path={issue.file} line={issue.line} lane={lane} />}
          {rest && (
            <button
              type="button"
              className="iss-more"
              aria-expanded={open}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(!open);
              }}
            >
              {open ? "Less" : "More"}
            </button>
          )}
        </div>
      )}
      {open && rest && <p className="iss-body">{rest}</p>}
    </div>
  );
}

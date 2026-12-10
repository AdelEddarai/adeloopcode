/**
 * PRs your reviewers like, in the PR form (spec 26, item 4; pr-craft.ts): a few quiet rows under the description for what a reviewer
 * looks for: its size (with Split into a stack), the story it tells, a picture for a UI change, the title in the repo's style, and the
 * repo's own checks, run as the form opens. Until they pass, it goes up as a draft (Arun, 2026-12-09: "nothing goes up until it passes
 * the repo's own checks", and "a subtle hint or suggestion").
 */
import { useEffect, useMemo, useState } from "react";
import { CheckIcon, XIcon } from "lucide-react";
import { craftRows, plainBody, readyForReview, type CheckRun, type CraftRow } from "../../pr-craft.js";
import { subjectInStyle } from "../../repo-ways.js";
import type { EngWays as RepoWays } from "../../runner/eng.js";
import { isLocal } from "../edition.js";
import { dismiss, eng, isQuiet } from "./eng-api.js";
import "./eng.css";

export interface PrCraft {
  rows: CraftRow[];
  /** Ready for review: the repo's checks passed, or it has none. Otherwise the form opens a draft. */
  ready: boolean;
  running: boolean;
  checks: CheckRun[] | null;
  ways: RepoWays | null;
  run: () => void;
}

export function usePrCraft(cwd: string | undefined, o: { files: { path: string; additions: number; deletions: number }[]; title: string; body: string; pictures: boolean }): PrCraft {
  const [ways, setWays] = useState<RepoWays | null>(null);
  const [checks, setChecks] = useState<CheckRun[] | null>(null);
  const [running, setRunning] = useState(false);
  const has = !!ways && !!(ways.commands.test || ways.commands.lint || ways.commands.typecheck);
  const run = () => {
    if (!cwd || running) return;
    setRunning(true);
    void eng<{ checks: CheckRun[] }>("eng.checks", { cwd })
      .then((r) => setChecks(r.checks))
      .catch(() => setChecks(null))
      .finally(() => setRunning(false));
  };
  useEffect(() => {
    if (!cwd || !isLocal()) return;
    let live = true;
    void eng<RepoWays>("eng.ways", { cwd })
      .then((w) => {
        if (!live) return;
        setWays(w);
        // The repo's own checks, run as the form opens: they decide whether it goes up for review or as a draft.
        if (w.commands.test || w.commands.lint || w.commands.typecheck) run();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [cwd]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(
    () => (ways ? craftRows({ files: o.files, title: o.title, body: o.body, style: ways.commit, checks, hasChecks: has, running, pictures: o.pictures }) : []),
    [ways, o.files, o.title, o.body, checks, has, running, o.pictures],
  );
  return { rows, ready: readyForReview(has, checks), running, checks, ways, run };
}

/** The rows: what's fine in grey with a check, a hint with its one action and ×; nothing said that the person put away twice. */
export function PrRows({ craft, title, body, files, onTitle, onBody, onStack }: { craft: PrCraft; title: string; body: string; files: string[]; onTitle: (t: string) => void; onBody: (b: string) => void; onStack?: () => void }) {
  const [away, setAway] = useState<Set<string>>(new Set());
  if (!craft.ways) return null;
  const rows = craft.rows.filter((r) => !(r.state === "hint" && (away.has(r.key) || isQuiet(`pr-${r.key}`))));
  const put = (k: string) => (dismiss(`pr-${k}`), setAway((s) => new Set(s).add(k)));
  const action = (r: CraftRow) => {
    if (r.key === "size" && r.state === "hint" && onStack) return <button type="button" className="eng-act" onClick={onStack}>Split into a stack</button>;
    if (r.key === "title" && craft.ways) return <button type="button" className="eng-act" onClick={() => onTitle(subjectInStyle(craft.ways!.commit, title, { files }))}>Use it</button>;
    if (r.key === "story" && r.state === "hint" && !craft.ways?.template) return <button type="button" className="eng-act" onClick={() => onBody(`${body.trim() ? `${body.trim()}\n\n` : ""}${plainBody({ changes: [], tested: craft.checks ?? [] })}`)}>Add the sections</button>;
    if (r.key === "checks" && !craft.running && (r.state === "bad" || r.state === "hint")) return <button type="button" className="eng-act" onClick={craft.run}>Run again</button>;
    return null;
  };
  const failed = craft.checks?.find((c) => c.ok === false);
  return (
    <section className="eng-rows" aria-label="Before it goes up">
      {rows.map((r) => (
        <div key={r.key} className="eng-row" data-state={r.state}>
          <span className="eng-row-ic" aria-hidden>
            {r.state === "ok" ? <CheckIcon size={12} /> : r.state === "wait" ? <span className="spinner tiny" /> : r.state === "bad" ? <XIcon size={12} /> : <span className="eng-hint-dot" />}
          </span>
          <span className="eng-row-t" title={r.key === "checks" && failed?.tail ? failed.tail : r.text}>
            {r.text}
          </span>
          {action(r)}
          {r.state === "hint" && (
            <button type="button" className="eng-x" aria-label="Not now" title="Not now" onClick={() => put(r.key)}>
              <XIcon size={12} />
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

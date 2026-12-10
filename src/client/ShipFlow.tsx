import { useEffect, useMemo, useRef, useState } from "react";
import { isLocal } from "./edition.js";
import { driverOf, runOf, type SessionState } from "../session/projection.js";
import type { Member, SessionEvent } from "../types.js";
import { Icon } from "./icons.js";
import { scriptsIn, type Script } from "./Problems.js";
import type { Send } from "./useSession.js";
import "./ship-flow.css";

/**
 * From the changes to a pull request, docked at the foot of the Changes panel's agents' view (Arun, 2026-11-03: the Changes panel
 * "like this", after Conductor's checks and Claude Code's Changes card): the project's checks as one card, each with its state and,
 * when it failed, the agent asked to fix it; and once committed, what the commit did, with the pull request's own next steps (review
 * comments, failing checks, See it through). The commit itself is the tab's own box now, under both views (GitFlow.tsx CommitBox;
 * Arun, 2026-12-05: "an inline commit box in the Changes tab, replacing the modal").
 */

/** Ticked to begin with: what proves a change is sound, as opposed to what builds it or starts a server. */
const FIRST = ["typecheck", "lint", "test", "check"];

interface Ran {
  command: string;
  ok: boolean;
  output: string;
  seq: number;
}

export function ShipFlow({ state, me, sid, invite, send, lane, events }: { state: SessionState; me: Member; sid: string; invite: string; send: Send; lane: string; events: SessionEvent[] }) {
  const engine = state.engines[lane] ?? Object.values(state.engines)[0];
  const files = state.diffs[lane]?.files ?? [];
  const may = me.role === "owner" || driverOf(state, lane)?.id === me.id;
  const running = runOf(state, lane).status === "running";
  const online = !!engine?.online;
  // A Plan-mode machine is look-only: nothing runs or commits there. Manual and Auto both take a person's press as the yes.
  const plan = online && engine?.mode === "plan";
  const canAct = online && !plan;

  // Where the log stood when the drawer opened, so a commit made now is told apart from one made last week.
  const base = useRef(events.at(-1)?.seq ?? 0);

  // 2. Checks: what this project says proves it works.
  const [scripts, setScripts] = useState<Script[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [started, setStarted] = useState(0);
  const [current, setCurrent] = useState("");
  const [skipped, setSkipped] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (isLocal() || scripts || !canAct || !files.length) return;
    let live = true;
    const read = (path: string) =>
      fetch(`/api/sessions/${encodeURIComponent(sid)}/repo?op=read&raw=1&path=${encodeURIComponent(path)}&invite=${encodeURIComponent(invite)}${lane ? `&lane=${encodeURIComponent(lane)}` : ""}`)
        .then((r) => r.json() as Promise<{ output?: string; error?: string }>)
        .then((r) => (r.error ? null : { path, text: r.output ?? "" }))
        .catch(() => null);
    void Promise.all(["package.json", "Makefile", "Cargo.toml", "pyproject.toml"].map(read)).then((found) => {
      if (!live) return;
      const list = scriptsIn(found.filter((f): f is { path: string; text: string } => !!f)).filter((s) => !["dev", "start", "format", "e2e"].includes(s.name));
      setScripts(list);
      setPicked(new Set(list.filter((s) => FIRST.includes(s.name)).map((s) => s.run)));
    });
    return () => {
      live = false;
    };
  }, [canAct, sid, invite, lane, scripts, files.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The newest result of each command since this round of checks began. */
  const results = useMemo(() => {
    const out = new Map<string, Ran>();
    for (const e of events) if (e.seq > started && e.body.type === "folder.ran") out.set(e.body.command, { command: e.body.command, ok: !e.body.isError, output: e.body.output, seq: e.seq });
    return out;
  }, [events, started]);
  const chosen = (scripts ?? []).filter((s) => picked.has(s.run));
  const failed = chosen.filter((s) => results.get(s.run) && !results.get(s.run)!.ok);
  const passed = chosen.filter((s) => results.get(s.run)?.ok);
  const checking = !!current;

  const runChecks = async () => {
    setStarted(events.at(-1)?.seq ?? 0);
    setSkipped(false);
    for (const s of chosen) {
      setCurrent(s.run);
      const r = await send({ type: "folder.run", command: s.run, lane });
      // A refusal (not the driver, plan-only) stops the round: nothing after it would be let through either.
      if (!r.ok) {
        setError(r.error ?? "That check couldn't run.");
        break;
      }
    }
    setCurrent("");
  };

  const [error, setError] = useState("");
  const [fetched, setFetched] = useState("");

  // What the commit did, read from the log it was recorded in.
  const landed = [...events].reverse().find((e) => e.seq > base.current && e.body.type === "folder.committed");
  const done = landed?.body.type === "folder.committed" ? landed.body : null;
  const prUrl = done?.prUrl ?? [...events].reverse().map((e) => (e.body.type === "folder.committed" ? e.body.prUrl : undefined)).find(Boolean);

  const pullReview = async () => {
    setFetched("Asking GitHub…");
    const r = await send({ type: "pr.feedback", lane });
    setFetched(r.ok ? "Review comments are with the agent." : (r.error ?? "Couldn't read the review. Make sure gh is signed in on the connected machine, then try again."));
  };
  // The failed checks' logs, read through gh and handed over; green or still running is said as such.
  const fixChecks = async () => {
    setFetched("Reading the checks…");
    const r = await send({ type: "pr.checks", lane });
    setFetched(r.ok ? "The failing checks are with the agent." : (r.error ?? "Couldn't read the checks. Make sure gh is signed in on the connected machine, then try again."));
  };

  if (!files.length && !done) return null;
  // Not committed yet, and no Checks block in this edition (or nothing for it to run): the tab's own box is all there is.
  if (!done && (isLocal() || !canAct || !scripts?.length)) return null;

  // A failed check handed to the agent with what it said, as a person would paste it.
  const fixIt = async (c: Script) => {
    const out = results.get(c.run)?.output.slice(-4000) ?? "";
    const r = await send({ type: "instruct", lane, text: `The check \`${c.run}\` failed after your changes. Fix what it reports, then run it again.\n\nWhat it said:\n\`\`\`\n${out}\n\`\`\`` });
    if (!r.ok) setError(r.error ?? "Couldn't hand that to the agent.");
  };
  const needs = failed.length;
  const checksSay = checking ? "running…" : needs ? `${needs} need${needs === 1 ? "s" : ""} you` : chosen.length && passed.length === chosen.length ? "all passed" : "not run yet";

  if (done)
    return (
      <section className="ship-dock" aria-label="Ship these changes">
        <div className="sd-done">
          <span className="sd-mk ok" aria-hidden="true">
            <Icon name="check" size={10} />
          </span>
          <span className="sd-done-text">
            <b>{done.message.split("\n")[0]}</b>
            <em>
              {done.sha.slice(0, 7)} on {done.branch || "this branch"} · {done.prOnly ? "pull request" : `${done.files} file${done.files === 1 ? "" : "s"}`}
              {done.pushed ? " · pushed" : ""}
            </em>
          </span>
        </div>
        {done.error && <p className="error small">{done.error}</p>}
        {prUrl ? (
          <div className="sd-row">
            <button type="button" className="sd-act" onClick={() => void pullReview()}>
              Pull in review comments
            </button>
            <button type="button" className="sd-act" onClick={() => void fixChecks()}>
              Fix failing checks
            </button>
            {may && !/\/compare\//.test(prUrl) && (
              <button
                type="button"
                className="sd-act"
                title="Friday watches the pull request, hands red checks and new review comments to the agent, and pushes the fixes until it merges"
                onClick={async () => {
                  const r = await send({ type: "pr.shepherd", on: state.shepherd?.prUrl !== prUrl, lane });
                  if (!r.ok) setFetched(r.error ?? "Couldn't hand the pull request over.");
                }}
              >
                {state.shepherd?.prUrl === prUrl ? "Stop seeing it through" : "See it through to merge"}
              </button>
            )}
            <a className="sd-go" href={prUrl} target="_blank" rel="noreferrer">
              <Icon name="gitPullRequest" size={13} /> {done.prCreated === false ? "Open the PR page" : "Open the PR"}
            </a>
          </div>
        ) : (
          !done.pushed && <p className="sd-note">It's committed on this computer. {done.local ? "There is no remote to push to from here." : "Push it with the button below when you're ready."}</p>
        )}
        {fetched && <p className="sd-note">{fetched}</p>}
      </section>
    );

  return (
    <section className="ship-dock" aria-label="Ship these changes">
      {/* No Checks block in the open-source edition (Arun, 2026-11-16: "get rid of the checks thing too"): a crew mate's "the tests
          pass" is checked on its own (claims.ts), and a pull request's checks are the Pull request panel's. */}
      {!isLocal() && canAct && !!scripts?.length && (
        <div className="sd-checks">
          <div className="sd-checks-head">
            <b>Checks</b>
            <span className={needs ? "bad" : ""}>· {checksSay}</span>
            {chosen.length > 0 && (
              <button type="button" className="sd-act" disabled={checking || !may || running} onClick={() => void runChecks()}>
                {checking ? <span className="spinner tiny" /> : null}
                {checking ? "Running" : failed.length || passed.length ? "Run again" : "Run"}
              </button>
            )}
          </div>
          {scripts.map((c) => {
            const r = results.get(c.run);
            const on = picked.has(c.run);
            const now = current === c.run;
            return (
              <div key={c.run} className={`sd-chk${on ? "" : " off"}`}>
                <button
                  type="button"
                  className={`sd-mk${now ? " run" : r ? (r.ok ? " ok" : " bad") : ""}`}
                  aria-pressed={on}
                  disabled={checking}
                  title={on ? "Left out of the next run" : "Run it with the others"}
                  aria-label={on ? `Leave ${c.name} out` : `Run ${c.name}`}
                  onClick={() =>
                    setPicked((all) => {
                      const next = new Set(all);
                      if (next.has(c.run)) next.delete(c.run);
                      else next.add(c.run);
                      return next;
                    })
                  }
                >
                  {now ? null : r ? <Icon name={r.ok ? "check" : "x"} size={9} /> : null}
                </button>
                <button type="button" className="sd-chk-t" disabled={!r} onClick={() => setShown(shown === c.run ? null : c.run)} title={r ? (shown === c.run ? "Hide what it said" : "What it said") : c.run}>
                  {c.name} <em>· {now ? "running…" : r ? (r.ok ? "passed" : "failed") : c.run}</em>
                </button>
                {r && !r.ok && may && (
                  <button type="button" className="sd-act" onClick={() => void fixIt(c)}>
                    Fix it
                  </button>
                )}
                {shown === c.run && r && <pre className="cmd-out sd-out">{r.output.slice(-6000)}</pre>}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Reviewing others' pull requests faster (spec 26, item 6; review-others.ts): a teammate's pull request read for you: what it does in a
 * few lines, its risks, the files worth reading closely and why, and comments suggested in your voice, each kept, changed or dropped
 * by you. Post sends the ones you kept as one review from you; nothing goes before that press. In Code Review it waits behind one
 * quiet row (Arun, 2026-12-09: "a subtle hint or suggestion"); "Review #491" (⌘K) opens it read already.
 */
import { useEffect, useState } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { PrInfo, ReviewBrief, Suggested } from "../../review-others.js";
import type { ReviewFinding } from "../../types.js";
import { openOutside } from "../openOutside.js";
import { eng } from "./eng-api.js";
import "./eng.css";

type Read = { pr: PrInfo; brief: ReviewBrief };
type Kept = Suggested & { keep: boolean };

export function ReviewHelp({ refText, cwd, findings, auto = false }: { refText: string; cwd?: string; findings?: ReviewFinding[]; auto?: boolean }) {
  const [read, setRead] = useState<Read | null>(null);
  const [kept, setKept] = useState<Kept[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<number | null>(null);
  const [posted, setPosted] = useState("");
  const go = async () => {
    setBusy("read");
    setError("");
    try {
      const r = await eng<Read>("eng.review", { ref: refText, ...(cwd ? { cwd } : {}), ...(findings?.length ? { findings } : {}) });
      setRead(r);
      setKept(r.brief.suggested.map((s) => ({ ...s, keep: true })));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    setRead(null);
    setPosted("");
    if (auto && refText) void go();
  }, [refText, auto]); // eslint-disable-line react-hooks/exhaustive-deps
  const post = async () => {
    if (!read) return;
    setBusy("post");
    setError("");
    try {
      const r = await eng<{ url: string }>("eng.post", { url: read.pr.url, head: read.pr.head, comments: kept.filter((k) => k.keep).map(({ path, line, body }) => ({ path, line, body })) });
      setPosted(r.url || read.pr.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  if (!read)
    return (
      <section className="eng-sec" aria-label="Review help">
        <div className="eng-row" data-state="hint">
          <span className="eng-row-t">{busy ? "Reading it…" : "A summary, its risks and comments you might leave"}</span>
          {!busy && (
            <button type="button" className="eng-act" onClick={() => void go()}>
              Read it for me
            </button>
          )}
        </div>
        {error && (
          <p className="eng-note" data-bad="" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  const b = read.brief;
  const n = kept.filter((k) => k.keep).length;
  return (
    <section className="eng-sec eng-brief" aria-label="Review help">
      <h3 className="eng-h">
        #{read.pr.number} {read.pr.title}
      </h3>
      <ul className="eng-plain">
        {b.summary.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {b.risks.length > 0 && (
        <p className="eng-facts">
          <span className="eng-k">Risks</span> {b.risks.join(" · ")}
        </p>
      )}
      {b.lookAt.length > 0 && (
        <div className="eng-look">
          <span className="eng-k">Read closely</span>
          {b.lookAt.map((l) => (
            <button key={l.path} type="button" className="eng-file" title={l.why} onClick={() => openOutside(`${read.pr.url}/files`)}>
              <span className="eng-mono">{l.path}</span> <span className="eng-quiet">{l.why}</span>
            </button>
          ))}
        </div>
      )}
      {kept.length > 0 && (
        <>
          <span className="eng-k">Comments you might leave</span>
          <ul className="eng-list">
            {kept.map((k, i) => (
              <li key={i} className="eng-item" data-off={k.keep ? undefined : ""}>
                <div className="emb-head eng-head">
                  <input type="checkbox" className="eng-check" checked={k.keep} aria-label={`Keep: ${k.body}`} onChange={(e) => setKept((all) => all.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)))} />
                  <span className="emb-tt">
                    <button type="button" className="eng-title" onClick={() => setEdit(edit === i ? null : i)} title="Change it">
                      {k.body}
                    </button>
                    <span className="emb-line">
                      {k.kind}
                      {k.path ? ` · ${k.path}${k.line ? `:${k.line}` : ""}` : ""}
                    </span>
                  </span>
                  <button type="button" className="eng-x" aria-label="Drop it" title="Drop it" onClick={() => setKept((all) => all.filter((_, j) => j !== i))}>
                    <XIcon size={12} />
                  </button>
                </div>
                {edit === i && (
                  <div className="eng-reply">
                    <Textarea rows={2} autoFocus value={k.body} aria-label="Comment" onChange={(e) => setKept((all) => all.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="eng-reply-foot">
        {posted ? (
          <span className="eng-quiet" role="status">
            Posted.{" "}
            <button type="button" className="eng-act" onClick={() => openOutside(posted)}>
              Open on GitHub
            </button>
          </span>
        ) : (
          <>
            <span className="eng-quiet">{n ? "Posted as you, only when you press Post." : "Nothing kept to post."}</span>
            <Button type="button" size="xs" disabled={!n || busy === "post"} onClick={() => void post()}>
              {busy === "post" ? "Posting…" : `Post ${n} comment${n === 1 ? "" : "s"}`}
            </Button>
          </>
        )}
      </div>
      {error && (
        <p className="eng-note" data-bad="" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

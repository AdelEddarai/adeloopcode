/**
 * Review comments handled (spec 26, item 5; review-replies.ts): on your own pull request in Code Review, each teammate's comment that
 * waits on you is one row: Fix hands it to an agent (the session that made the pull request, or a new one), and Reply opens the reply
 * Friday drafted ("Done in a1b2c3d: …" once the fix is pushed) for you to change and Send. Nothing is posted until you press Send.
 * Nothing shows when nothing waits.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fixAskFor, type Thread } from "../../review-replies.js";
import { api } from "../api.js";
import { isLocal } from "../edition.js";
import { openOutside } from "../openOutside.js";
import { relTime } from "../ui.js";
import { eng } from "./eng-api.js";
import "./eng.css";

type Row = Thread & { draft: string; fixed: { sha: string; subject: string } | null };

export function PrThreads({ pr, session, onWork }: { pr: { url: string; number: number; title: string; branch?: string; head?: string }; session?: { sid: string; invite: string } | null; onWork: (brief: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  useEffect(() => {
    if (!isLocal()) return;
    let live = true;
    setRows(null);
    void eng<{ threads: Row[] }>("eng.threads", { url: pr.url })
      .then((r) => live && setRows(r.threads))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
    // Asked again when the pull request moves on: a pushed fix changes the draft.
  }, [pr.url, pr.head]);
  if (!rows?.length) return null;
  const fix = async (t: Row) => {
    const ask = fixAskFor(t, pr);
    if (!session) return onWork(ask);
    setBusy(`f${t.id}`);
    try {
      await api({ id: "local", name: "You" }, `/api/sessions/${encodeURIComponent(session.sid)}/instruct?invite=${encodeURIComponent(session.invite)}`, { method: "POST", body: JSON.stringify({ text: ask }) });
      setNote({ text: "With the agent that made it. Push the fix, then send the reply." });
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true });
    } finally {
      setBusy("");
    }
  };
  const send = async (t: Row) => {
    setBusy(`s${t.id}`);
    try {
      await eng("eng.reply", { url: pr.url, id: t.id, where: t.where, body: text });
      setRows((r) => (r ?? []).filter((x) => x.id !== t.id));
      setOpen(null);
      setNote({ text: `Replied to ${t.author}.` });
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true });
    } finally {
      setBusy("");
    }
  };
  return (
    <section className="eng-sec" aria-label="Review comments">
      <h3 className="eng-h">Review comments</h3>
      <ul className="eng-list">
        {rows.map((t) => (
          <li key={t.id} className="eng-item">
            <div className="emb-head eng-head">
              <span className="eng-av" aria-hidden>
                {t.author.slice(0, 1).toUpperCase()}
              </span>
              <span className="emb-tt">
                <button type="button" className="eng-title" title={t.body} onClick={() => t.url && openOutside(t.url)}>
                  {t.body.replace(/```[\s\S]*?```/g, "(suggestion)").replace(/\s+/g, " ").trim()}
                </button>
                <span className="emb-line">
                  {t.author}
                  {t.path ? ` · ${t.path}${t.line ? `:${t.line}` : ""}` : ""} · {relTime(t.at)}
                  {t.fixed ? ` · fixed in ${t.fixed.sha.slice(0, 7)}` : ""}
                </span>
              </span>
              {!t.fixed && (
                <Button type="button" size="xs" variant="ghost" disabled={busy === `f${t.id}`} onClick={() => void fix(t)}>
                  Fix
                </Button>
              )}
              <Button type="button" size="xs" variant={t.fixed ? "outline" : "ghost"} onClick={() => (setOpen(open === t.id ? null : t.id), setText(t.draft))}>
                Reply
              </Button>
            </div>
            {open === t.id && (
              <div className="eng-reply">
                <Textarea rows={2} value={text} autoFocus aria-label={`Reply to ${t.author}`} onChange={(e) => setText(e.target.value)} />
                <div className="eng-reply-foot">
                  <span className="eng-quiet">Sent as you, only when you press Send.</span>
                  <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(null)}>
                    Cancel
                  </Button>
                  <Button type="button" size="xs" disabled={!text.trim() || busy === `s${t.id}`} onClick={() => void send(t)}>
                    {busy === `s${t.id}` ? "Sending…" : "Send"}
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {note && (
        <p className="eng-note" data-bad={note.bad ? "" : undefined} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </section>
  );
}

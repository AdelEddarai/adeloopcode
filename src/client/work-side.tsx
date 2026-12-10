import { useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactChange, ArtifactNote } from "../artifacts.js";
import { Icon } from "./icons.js";
import { ago, colourOf, homeMate, nameOf, Who, type KindProps } from "./work-kit.js";

/**
 * Beside an open artifact (Arun, 2026-11-30: "add various QoL features and editing features", after affectUI's Comments Panel):
 * its Comments, the mates' notes and questions, the edits the person asked for (/edit, run by a mate) and the changes waiting to be
 * kept; and its History, every version kept, each shown against now and brought back in one press.
 */

type Tab = "all" | "questions" | "edits";

/** "Nov 3 or Nov 4?": a question's choices, to answer in one press. */
function choicesOf(text: string): string[] {
  const m = /([^.?!:]{1,40}?)\s+or\s+([^.?!:]{1,40}?)\?\s*$/i.exec(text.trim());
  if (!m) return [];
  const a = m[1]!.replace(/^.*\b(is it|should (?:we|it|i)|which|use|go with|pick)\s+/i, "").trim();
  const b = m[2]!.trim();
  return a.length && b.length && a.length <= 28 && b.length <= 28 ? [a, b] : [];
}

export function CommentsPanel({ a, mates, act, ask, quote, clearQuote, onClose }: KindProps & { quote: string; clearQuote: () => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("all");
  const [text, setText] = useState("");
  const [who, setWho] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (quote) box.current?.focus();
  }, [quote]);
  const editing = /^\/edit\b/i.test(text.trim());
  const home = homeMate(a, mates);
  const mention = useMemo(() => {
    const m = /@(\w+)/.exec(text);
    return m ? (mates.find((l) => nameOf(l, "").toLowerCase() === m[1]!.toLowerCase()) ?? null) : null;
  }, [text, mates]);
  const target = who ?? mention ?? home;
  const notes = [...a.notes].reverse();
  const questions = notes.filter((n) => n.kind === "question" || /\?\s*$/.test(n.text));
  const edits = notes.filter((n) => n.kind === "edit");
  const list: ({ note: ArtifactNote } | { change: ArtifactChange })[] =
    tab === "questions" ? questions.map((note) => ({ note })) : tab === "edits" ? [...a.changes.map((change) => ({ change })), ...edits.map((note) => ({ note }))] : [...a.changes.map((change) => ({ change })), ...notes.map((note) => ({ note }))];

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    let ok = false;
    if (editing) ok = !!target && (await ask(target, quote, t.replace(/^\/edit\s*/i, "").trim() || "Make this better.", true));
    else if (mention) ok = (await act("note", { text: t, ...(quote ? { quote } : {}), kind: "question" })) && (await ask(mention, quote, t));
    else ok = await act("note", { text: t, ...(quote ? { quote } : {}) });
    setBusy(false);
    if (ok) (setText(""), setWho(null), clearQuote());
  };

  return (
    <aside className="art-side art-comments" aria-label="Comments" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && (e.preventDefault(), onClose())}>
      <div className="art-side-head">
        <b>Comments</b>
        <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close comments">
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="art-seg art-side-tabs" role="tablist" aria-label="Show">
        {(
          [
            ["all", "All", a.notes.length + a.changes.length],
            ["questions", "Questions", questions.length],
            ["edits", "Edits", edits.length + a.changes.length],
          ] as const
        ).map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            {label}
            {id !== "all" && n > 0 && <span className="art-count">{n}</span>}
          </button>
        ))}
      </div>
      <div className="art-side-list">
        {!list.length && <p className="art-side-empty">{tab === "all" ? "Notes, questions and edits on it show here. Select text to comment on it, or ask a mate with /edit." : tab === "questions" ? "No questions open." : "No edits yet."}</p>}
        {list.map((x) => ("change" in x ? <ChangeItem key={x.change.id} c={x.change} /> : <NoteItem key={x.note.id} n={x.note} act={act} ask={ask} />))}
      </div>
      <form
        className="art-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {quote && (
          <span className="art-composer-quote">
            <span>“{quote.slice(0, 90)}”</span>
            <button type="button" className="icon-btn tiny" onClick={clearQuote} aria-label="Not about this passage">
              <Icon name="x" size={12} />
            </button>
          </span>
        )}
        <div className="art-composer-row">
          <span className="art-you" style={{ width: 18, height: 18 }} />
          <textarea
            ref={box}
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send());
            }}
            placeholder="Add a comment or /edit…"
            aria-label="Add a comment, or /edit to ask a mate to change it"
          />
          <button type="submit" className="art-send" disabled={!text.trim() || busy} aria-label={editing ? "Run edit" : "Comment"}>
            <Icon name="arrowUp" size={13} />
          </button>
        </div>
        {(editing || mention) && mates.length > 0 && (
          <div className="art-composer-who">
            <span>{editing ? "Run edit with" : "Ask"}</span>
            {mates.slice(0, 6).map((l) => (
              <button key={l} type="button" className={`art-who-pick${target === l ? " on" : ""}`} onClick={() => setWho(l)} style={{ ["--who" as string]: colourOf(l) }} aria-pressed={target === l}>
                <Who lane={l} size={16} />
                {nameOf(l)}
              </button>
            ))}
          </div>
        )}
      </form>
    </aside>
  );
}

function ChangeItem({ c }: { c: ArtifactChange }) {
  return (
    <div className="art-item" style={{ ["--who" as string]: colourOf(c.lane) }}>
      <div className="art-item-top">
        <Who lane={c.lane} size={18} />
        <b>{c.name}</b>
        <span className="art-item-kind">{c.whole ? "rewrote it" : c.before && c.after ? "changed" : c.after ? "added" : "took out"}</span>
        <time>{ago(c.at)}</time>
      </div>
      {!c.whole && (
        <div className="art-diff">
          {c.before && <del>{c.before.slice(0, 160)}</del>}
          {c.after && <ins>{c.after.slice(0, 160)}</ins>}
        </div>
      )}
    </div>
  );
}

function NoteItem({ n, act, ask }: { n: ArtifactNote; act: KindProps["act"]; ask: KindProps["ask"] }) {
  const [reply, setReply] = useState("");
  const [open, setOpen] = useState(false);
  const mate = n.lane !== "you";
  const choices = mate ? choicesOf(n.text) : [];
  const answer = async (t: string) => {
    if (!t.trim()) return;
    const ok = await act("reply", { note: n.id, text: t.trim() });
    if (ok && mate) await ask(n.lane, n.quote ?? "", `About your note "${n.text.slice(0, 200)}": ${t.trim()}`);
    if (ok) (setReply(""), setOpen(false));
  };
  return (
    <div className={`art-item${n.kind === "edit" ? " is-edit" : ""}`} style={{ ["--who" as string]: colourOf(n.lane) }}>
      <div className="art-item-top">
        <Who lane={n.lane} size={18} />
        <b>{n.lane === "you" ? "You" : n.name}</b>
        {n.kind === "edit" && n.to && <span className="art-item-kind">asked {n.to.name}</span>}
        <time>{ago(n.at)}</time>
      </div>
      {n.quote && <blockquote className="art-item-quote">{n.quote.slice(0, 140)}</blockquote>}
      <p className="art-item-text">
        {n.kind === "edit" && <span className="art-slash">/edit</span>} {n.text}
      </p>
      {(n.replies ?? []).map((r, i) => (
        <div key={i} className="art-reply-line">
          <Who lane={r.by.lane} size={14} />
          <b>{r.by.lane === "you" ? "You" : r.by.name}</b> {r.text}
        </div>
      ))}
      {choices.length > 0 && !(n.replies ?? []).length && (
        <div className="art-item-choices">
          {choices.map((c) => (
            <button key={c} type="button" className="btn small ghost" onClick={() => void answer(c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      {open ? (
        <form
          className="art-item-reply"
          onSubmit={(e) => {
            e.preventDefault();
            void answer(reply);
          }}
        >
          <input value={reply} autoFocus onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} placeholder={mate ? `Reply to ${n.name}…` : "Add to it…"} aria-label={`Reply to ${n.name}`} />
        </form>
      ) : (
        <div className="art-item-acts">
          {n.kind === "edit" && n.to && !(n.replies ?? []).length && (
            <span className="art-running" style={{ ["--who" as string]: colourOf(n.to.lane) }}>
              <Who lane={n.to.lane} size={14} />
              {n.to.name} on it
            </span>
          )}
          <button type="button" className="btn small ghost" onClick={() => setOpen(true)}>
            Reply
          </button>
          <button type="button" className="btn small ghost" onClick={() => void act("resolve", { note: n.id })}>
            Resolve
          </button>
        </div>
      )}
    </div>
  );
}

// ── History ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Two texts' lines, what stayed, went and came (longest common run; past 600 lines each, as two halves). */
export function lineDiff(a: string, b: string): { t: "same" | "del" | "ins"; s: string }[] {
  const x = a.split("\n");
  const y = b.split("\n");
  if (x.length > 600 || y.length > 600) return [...x.map((s) => ({ t: "del" as const, s })), ...y.map((s) => ({ t: "ins" as const, s }))];
  const n = x.length;
  const m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: { t: "same" | "del" | "ins"; s: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) (out.push({ t: "same", s: x[i]! }), i++, j++);
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ t: "del", s: x[i++]! });
    else out.push({ t: "ins", s: y[j++]! });
  }
  while (i < n) out.push({ t: "del", s: x[i++]! });
  while (j < m) out.push({ t: "ins", s: y[j++]! });
  return out;
}

export function HistoryPanel({ a, act, onClose }: KindProps & { onClose: () => void }) {
  const versions = [{ version: a.version, body: a.body, by: a.last, at: a.updated, now: true }, ...[...a.history].reverse().map((h) => ({ ...h, now: false }))];
  const [pick, setPick] = useState<number | null>(a.history.at(-1)?.version ?? null);
  const v = versions.find((x) => x.version === pick);
  const diff = useMemo(() => (v && !v.now ? lineDiff(v.body, a.body) : []), [v, a.body]);
  const changed = diff.filter((d) => d.t !== "same").length;
  return (
    <aside className="art-side art-history" aria-label="History" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && (e.preventDefault(), onClose())}>
      <div className="art-side-head">
        <b>History</b>
        <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close history">
          <Icon name="x" size={14} />
        </button>
      </div>
      <ol className="art-versions">
        {versions.map((x) => (
          <li key={x.version}>
            <button type="button" className={`art-version${pick === x.version || (x.now && pick === null) ? " on" : ""}`} onClick={() => setPick(x.now ? null : x.version)} aria-pressed={pick === x.version}>
              <Who lane={x.by.lane} size={16} />
              <span>
                <b>{x.now ? "Now" : `Version ${x.version}`}</b>
                <small>
                  {x.by.lane === "you" ? "You" : x.by.name} · {new Date(x.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {v && !v.now ? (
        <div className="art-vdiff">
          <div className="art-vdiff-head">
            <span>
              Version {v.version} against now · {changed} line{changed === 1 ? "" : "s"}
            </span>
            <button type="button" className="btn small" onClick={() => void act("restore", { version: v.version }).then((ok) => ok && setPick(null))}>
              Restore
            </button>
          </div>
          <pre className="art-vdiff-body">
            {diff.map((d, i) =>
              d.t === "same" ? (
                <span key={i} className="d-same">
                  {d.s || " "}
                  {"\n"}
                </span>
              ) : (
                <span key={i} className={d.t === "del" ? "d-del" : "d-ins"}>
                  {d.t === "del" ? "− " : "+ "}
                  {d.s || " "}
                  {"\n"}
                </span>
              ),
            )}
          </pre>
        </div>
      ) : (
        <p className="art-side-empty">{versions.length > 1 ? "Pick a version to see what changed since, and bring it back." : "Each change makes a version; they show here."}</p>
      )}
    </aside>
  );
}

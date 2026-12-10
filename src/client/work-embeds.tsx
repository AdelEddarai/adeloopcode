import { lazy, Suspense, useMemo, useState } from "react";
import type { ArtifactNote, ArtifactSummary } from "../artifacts.js";
import { tableOf } from "../artifact-model.js";
import { artifactsOfReply, refIs } from "../artifact-presence.js";
import { draws } from "../live-draft.js";
import type { SessionEvent, ToolCall } from "../types.js";
import { ANSWER } from "./AnswerParts.js";
import { actOnArtifact, artifactTick, kindLabel, showArtifact, useArtifact, useArtifactList } from "./artifacts-client.js";
import { MessageResponse } from "./components/ai-elements/message.js";
import { Icon, type IconName } from "./icons.js";
import { MenuButton } from "./ui.js";
import { useLaneStream } from "./useSession.js";
import { ago, colourOf, nameOf } from "./work-kit.js";

const KIND_ICON: Partial<Record<string, IconName>> = { doc: "file", table: "grid", canvas: "diagram", app: "webBrowser" };
import "./work-embeds.css";

const LiveMaking = lazy(() => import("./work-live.js").then((m) => ({ default: m.LiveMaking })));
const LiveChange = lazy(() => import("./work-live.js").then((m) => ({ default: m.LiveChange })));

/**
 * An artifact shown in the chat, in the reply that made or changed it (Arun, 2026-11-30: "these crew mates can also display some of
 * these artifact components within chat as well"): a Table's rows with the question waiting on the person answered on the card,
 * an email ready to Send, a chart, a Doc's changes as they land, a poll answered in place, a Board's columns, and one being
 * written filling in as the mate types. Open takes it to Work. A page, a canvas or a table being made or changed is drawn as the
 * thing itself while the mate writes it (work-live.tsx), not as its code.
 */
export function ArtifactCards({ sid, invite, events, calls, failed, lane }: { sid: string; invite: string; events: SessionEvent[]; calls: readonly ToolCall[]; failed: (id: string) => boolean; lane: string }) {
  const touched = artifactsOfReply(calls, failed);
  const list = useArtifactList(sid, invite, events, touched.length > 0);
  if (!touched.length || !list) return null;
  const cards = touched.flatMap((t) => {
    const a = list.find((x) => refIs(t.ref, x));
    return a ? [{ a, act: t.act }] : [];
  });
  if (!cards.length) return null;
  return (
    <div className="art-embeds" role="list" aria-label="What it made">
      {cards.slice(0, 3).map(({ a, act }) => (
        <Embed key={a.id} s={a} act={act} sid={sid} invite={invite} events={events} lane={lane} />
      ))}
    </div>
  );
}

function Embed({ s, act, sid, invite, events, lane }: { s: ArtifactSummary; act: "make" | "edit" | "note"; sid: string; invite: string; events: SessionEvent[]; lane: string }) {
  const tick = useMemo(() => artifactTick(events), [events, events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const { artifact: a, reload } = useArtifact(sid, invite, s.id, tick + s.version);
  const stream = useLaneStream(sid, lane, 120);
  const draft = stream?.art && refIs(stream.art.ref, s) ? stream.art : null;
  const [said, setSaid] = useState("");
  const open = () => showArtifact(sid, s.id);
  // One request at a time from the card: a double press doesn't send, answer or ask twice.
  const [busy, setBusy] = useState(false);
  const doAct = async (what: Parameters<typeof actOnArtifact>[3], body: Parameters<typeof actOnArtifact>[4] = {}) => {
    if (busy) return false;
    setBusy(true);
    const r = await actOnArtifact(sid, invite, s.id, what, body).finally(() => setBusy(false));
    if (!r.ok) return (setSaid(r.error), false);
    setSaid("");
    reload();
    return true;
  };
  const mine = a?.changes.filter((c) => c.lane === lane) ?? [];
  const question = a?.notes.filter((n) => n.lane === lane && (n.kind === "question" || /\?\s*$/.test(n.text)) && !(n.replies ?? []).length).at(-1);
  const meta = s.meta ?? {};
  // The head as affectUI's clean Card draws one (built here in Friday's own CSS): a small tile for the kind, the title with one
  // quiet line under it, and Open; the whole card opens it (Arun, 2026-12-08: "design this better and simplier more beautiful").
  const mail = s.kind === "doc" && meta.format === "email" ? (meta.email ?? {}) : null;
  const when = (t: string) => new Date(t).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  const line = draft ? null : mail ? ["Email", mail.to ? `To ${mail.to}` : null, mail.sendAt ? `Sends ${when(mail.sendAt)}` : `${nameOf(s.last.lane, s.last.name)} · ${ago(s.updated)}`].filter(Boolean).join(" · ") : act === "edit" && mine.length ? `${mine.length} change${mine.length === 1 ? "" : "s"} by ${nameOf(lane, mine[0]!.name)}` : [s.kind === "table" && meta.view && meta.view !== "grid" ? `${meta.view[0]!.toUpperCase()}${meta.view.slice(1)}` : kindLabel(s), s.kind === "table" ? `${tableOf(s.head).rows.length} rows` : null, `${nameOf(s.last.lane, s.last.name)} · ${ago(s.updated)}`].filter(Boolean).join(" · ");
  const head = (
    <div className="emb-head">
      <span className="emb-ic" aria-hidden>
        <Icon name={mail ? "mail" : s.kind === "table" && meta.view === "chart" ? "chart" : s.kind === "table" && meta.view === "board" ? "kanban" : (KIND_ICON[s.kind] ?? "file")} size={15} />
      </span>
      <span className="emb-tt">
        <button type="button" className="emb-title" onClick={open}>
          {s.title}
        </button>
        {line && <span className="emb-line">{line}</span>}
      </span>
      {draft && <span className="art-badge blue live">{nameOf(lane)} is writing</span>}
      {mail && !draft && (
        <>
          <MenuButton
            className="emb-more"
            label="Schedule"
            above
            end
            width={190}
            items={() => [
              { label: "Send tomorrow, 9:00", icon: "clock" as IconName, onSelect: () => void sched(1) },
              { label: "Send Monday, 9:00", icon: "clock" as IconName, onSelect: () => void sched(((8 - new Date().getDay()) % 7) || 7) },
            ]}
          />
          <button type="button" className="btn small primary emb-send" disabled={busy} onClick={() => void sendIt()}>
            Send
          </button>
        </>
      )}
      <button type="button" className="emb-open" onClick={open} aria-label={`Open ${s.title}`}>
        <Icon name="arrowUpRight" size={14} />
      </button>
    </div>
  );
  let body: React.ReactNode = null;
  let foot: React.ReactNode = null;
  // A page, a canvas or a table being made or changed: drawn as the thing itself, small (work-live.tsx).
  const drawn = !!draft && ((draft.act === "make" && s.kind !== "doc") || (draft.act === "edit" && (s.kind === "app" || s.kind === "canvas") && draws(draft)));
  if (draft && drawn) {
    body = (
      <Suspense fallback={<div className="wl is-card" aria-busy="true" />}>
        {draft.act === "make" ? <LiveMaking lane={lane} draft={{ ...draft, kind: draft.kind ?? s.kind }} size="card" /> : <LiveChange lane={lane} draft={draft} kind={s.kind} body={a?.body ?? s.head} size="card" />}
      </Suspense>
    );
  } else if (draft && draft.typing !== undefined && (draft.act === "make" || !draft.find)) {
    body = (
      <div className="emb-doc is-live" style={{ ["--who" as string]: colourOf(lane) }}>
        <MessageResponse {...ANSWER}>{(draft.typing || " ").slice(-1400)}</MessageResponse>
        <i className="art-caret" />
      </div>
    );
  } else if (act === "edit" && mine.length && a && s.kind === "doc") {
    body = (
      <div className="emb-diff">
        {mine.slice(-3).map((c) => (
          <div key={c.id}>
            {c.before && (
              <p className="d-del">
                <span>−</span>
                <del>{c.before.slice(0, 160)}</del>
              </p>
            )}
            {c.after && (
              <p className="d-ins">
                <span>+</span>
                <ins>{c.after.slice(0, 160)}</ins>
              </p>
            )}
          </div>
        ))}
      </div>
    );
    foot = (
      <div className="emb-foot">
        <span className="emb-sub">Version {a.version}</span>
      </div>
    );
  } else if (s.kind === "table") {
    // One clean row like a doc, the table, chart or board itself a click away (Arun, 2026-12-08: "do the same for the table and
    // chart cards"); only a question waiting on the person keeps its row of answers.
    const choices = question ? choicesIn(question) : [];
      if (question)
        foot = (
          <div className="emb-foot">
            <span className="art-badge amber">Waiting on you</span>
            <span className="emb-q">{question.text.slice(0, 80)}</span>
            <span className="art-sp" />
            {choices.map((c, k) => (
              <button key={c} type="button" className={`btn small${k === choices.length - 1 ? " primary" : ""}`} onClick={() => void answerQ(question, c)}>
                {c}
              </button>
            ))}
          </div>
        );
  } else if (mail) {
    // One clean row like the rest: who it's to and when in the line, Send and Schedule on it, the email itself a click away
    // (Arun, 2026-12-08: "make the email cards clean like that too"). Sent only when the person presses Send.
    body = null;
  } else if (s.kind === "doc") {
    // Its first lines in plain words, not the page drawn small: the title said twice and a heading cut off at the fade.
    // One clean row: the title says what it is, the card opens it (Arun, 2026-12-08: "more simpler and cleaner").
    body = null;
  } else {
    // Canvases and apps too: one clean row, the thing itself a click away (Arun, 2026-12-08: "make the canvas and app cards clean
    // like that too").
    body = null;
  }
  async function answerQ(n: ArtifactNote, c: string) {
    const ok = await doAct("reply", { note: n.id, text: c });
    if (ok) await actOnArtifact(sid, invite, s.id, "ask", { lane: n.lane, quote: n.quote ?? "", text: `About your question "${n.text.slice(0, 160)}": ${c}.` });
  }
  async function sched(days: number) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(9, 0, 0, 0);
    if (await doAct("meta", { meta: { email: { sendAt: d.toISOString() } } }))
      await actOnArtifact(sid, invite, s.id, "ask", { lane, text: `Schedule it to go ${d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}, exactly as written in Work then. You have my OK for that time.`, keep: true });
  }
  async function sendIt() {
    if (busy) return;
    setBusy(true);
    const r = await actOnArtifact(sid, invite, s.id, "ask", { lane, text: `Send it now, exactly as it is written in Work${meta.email?.to ? `, to ${meta.email.to}` : ""}. I've read it: you have my OK to send this one.`, keep: true });
    setSaid(r.ok ? `Asked ${nameOf(lane)} to send it` : r.error);
    // Kept down a moment after asking, so a second press can't ask again at once.
    setTimeout(() => setBusy(false), 1500);
  }
  return (
    <div className={`art-embed k-${s.kind}${draft ? " is-live" : ""}${body || foot ? "" : " is-bare"}`} role="listitem" style={draft ? { ["--who" as string]: colourOf(lane) } : undefined}>
      {head}
      {body}
      {foot}
      {said && <p className="emb-said">{said}</p>}
    </div>
  );
}

/** "Team at $15 or $19?": its choices. */
function choicesIn(n: ArtifactNote): string[] {
  const m = /([^\s?]+(?:\s[^\s?]+)?)\s+or\s+([^\s?]+(?:\s[^\s?]+)?)\?\s*$/i.exec(n.text.trim());
  if (!m) return [];
  const a = m[1]!.split(/\s/).pop()!;
  const b = m[2]!.split(/\s/)[0]!;
  return a.length <= 16 && b.length <= 16 ? [a, b] : [];
}


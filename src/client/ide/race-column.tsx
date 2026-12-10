import { useEffect, useRef, useState } from "react";
import { doingNow } from "../../activity-line.js";
import { EngineMark } from "../BrandMarks.js";
import { Icon } from "../icons.js";
import { RACE_PREFIX, discardRacer, useRaceRows } from "../Race.js";
import { Shine } from "../shine.js";
import type { Identity } from "../storage.js";
import { MenuButton, useConfirm } from "../ui.js";
import type { Send } from "../useSession.js";
import { MAIN_LANE, type Member, type SessionEvent } from "../../types.js";
import type { SessionState } from "../../session/projection.js";
import { compareDetail, keptNote, keptShort, leadReason, raceHeadLine, raceTokens, racerLine } from "./race.js";
import "./race.css";

/** A clock for the rows while anything works: once a second, and not at all once every racer is done. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/**
 * A race in Code's column (Arun, 2026-11-19, wave 2: "Race the tools"), reworked (Arun, 2026-12-08: "we need to fix and rework the
 * race agents in the IDE as well"). Each racer is one row the way an artifact's card is (work-embeds.tsx): its tool's mark in a tile,
 * its name over one live line (the step it is on and its clock while it works; what it changed, its tests and its time once done;
 * why it stopped if it failed), Compare and Keep at the row's end once there is something to compare. The one the evidence leans to
 * is marked quietly and its Keep is the filled one. Compare opens that racer's own diff in the IDE; Keep brings its changes into
 * the folder and puts every copy away. The racing itself, the scoring and the copies are Race.tsx's.
 */
export function RaceColumn({ state, me, events, identity, sid, send }: { state: SessionState; me: Member; events: SessionEvent[]; identity: Identity; sid: string; invite: string; send: Send }) {
  const { rows, attempts, scored } = useRaceRows(state, events);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, confirmUI] = useConfirm();
  // What came of Keep, said where the race was: it is gone from the column once the copies are, so this has to outlive it.
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const owner = me.role === "owner";
  // The log as it is now, for Keep to read the answer from after it has waited.
  const log = useRef(events);
  log.current = events;
  const working = rows.filter((r) => r.run.status === "running").length;
  const now = useNow(working > 0);
  const base = state.engines[MAIN_LANE]?.branch;
  const nameOf = (r: (typeof rows)[number]) => r.name.slice(RACE_PREFIX.length);
  const toolName = (r: (typeof rows)[number]) => nameOf(r).replace(/^[A-Z] · /, "");

  const discard = (lane: string) => discardRacer(identity, sid, send, state.engines[lane]?.cwd, lane);

  /** Keep: the racer's changes go into the folder first (nothing is lost if that fails), then every copy is put away. */
  const keep = async (lane: string) => {
    const r = rows.find((x) => x.id === lane);
    if (!r) return;
    setBusy(lane);
    setNote(null);
    try {
      const before = log.current.at(-1)?.seq ?? 0;
      const done = await send({ type: "folder.apply", lane });
      // Nothing new is a copy whose changes are in the folder already (brought over from the IDE, say): what Keep is for is done.
      const already = !done.ok && /nothing new to bring over/i.test(done.error ?? "");
      if (!done.ok && !already) {
        setNote({ text: done.error || "Couldn't bring the changes into the folder.", bad: true });
        return;
      }
      // What it brought over is in the log a moment after the answer: files and any conflicts, as the folder has them.
      let applied: SessionEvent | undefined;
      for (let i = 0; i < 15 && !applied && !already; i++) {
        applied = log.current.find((e) => e.seq > before && e.body.type === "folder.applied");
        if (!applied) await new Promise((res) => setTimeout(res, 100));
      }
      const body = applied?.body.type === "folder.applied" ? applied.body : null;
      const files = body?.files ?? r.files.length;
      const conflicts = body?.conflicts?.length ?? 0;
      await Promise.all(rows.map((x) => discard(x.id)));
      // The log says what came over ("You brought 1 file into app"); this says what that line does not: which tool, and that the rest
      // are gone. Without that line (or with conflicts to settle) it says the count itself.
      setNote({ text: (body && !conflicts) || already ? keptShort(toolName(r)) : keptNote(toolName(r), files, conflicts) });
    } finally {
      setBusy(null);
    }
  };

  /** Compare: the IDE opens that racer's checkout. The window event is answered by the IDE's page (VsCodeView.tsx); with none listening, or the IDE refusing, the card says so. */
  const compare = (cwd: string, tool: string) => {
    setNote(null);
    const detail = { ...compareDetail(cwd, base, tool), handled: false, failed: (why: string) => setNote({ text: why, bad: true }) };
    window.dispatchEvent(new CustomEvent("friday:vsc-review", { detail }));
    if (!detail.handled) setNote({ text: "Open Friday IDE to compare in it.", bad: true });
  };

  const end = async () => {
    setBusy("end");
    try {
      await Promise.all(rows.map((r) => discard(r.id)));
      // Whatever was brought over from a copy by hand stays: the note says only what this did.
      setNote({ text: "Race ended. The copies are gone." });
    } finally {
      setBusy(null);
    }
  };

  const noteRow = note && (
    <div className={`rcol-note${note.bad ? " bad" : ""}`} role={note.bad ? "alert" : "status"}>
      <Icon name={note.bad ? "x" : "check"} size={13} />
      <span>{note.text}</span>
      <button type="button" className="rcol-note-x" aria-label="Dismiss" onClick={() => setNote(null)}>
        <Icon name="x" size={11} />
      </button>
    </div>
  );

  // The last racer standing (the others dropped some other way) is still a race to finish: it can be kept or ended, never stranded
  // with no way into the folder (its run card offers no Apply in Code's column, RunReview.tsx).
  if (!rows.length) return noteRow ? <>{noteRow}{confirmUI}</> : confirmUI;

  const lean = !working && scored?.lean ? attempts?.find((a) => a.id === scored.lean) ?? null : null;
  const why = lean && attempts ? leadReason(attempts, lean.id) : "";
  const changed = rows.filter((r) => r.files.length).length;
  const failed = rows.filter((r) => r.run.status === "error").length;
  const head = raceHeadLine({ total: rows.length, working, failed, changed, lead: lean ? { name: lean.name.replace(/^[A-Z] · /, ""), why } : null });

  return (
    <section className="rcol" aria-label="Race" aria-busy={working > 0}>
      <header className="rcol-head">
        <span className="rcol-ic" aria-hidden="true">
          <Icon name="zap" size={15} />
        </span>
        <span className="rcol-tt">
          <span className="rcol-title">Race</span>
          <span className="rcol-line" title={!working && scored ? scored.why : undefined}>
            {head}
          </span>
        </span>
        {owner && (
          <MenuButton
            className="rcol-more"
            label="Race options"
            end
            width={200}
            items={() => [
              {
                label: working ? "Stop and end the race" : "End the race",
                icon: "x",
                danger: true,
                disabled: !!busy,
                onSelect: () =>
                  ask({
                    title: working ? "Stop the race?" : "End the race?",
                    body: "Every tool's copy is thrown away. Your folder stays as it is.",
                    action: working ? "Stop and end" : "End race",
                    danger: true,
                    onConfirm: () => void end(),
                  }),
              },
            ]}
          />
        )}
      </header>
      {note?.bad && noteRow}
      <ul className="rcol-rows">
        {rows.map((r) => {
          const a = attempts?.find((x) => x.id === r.id);
          const running = r.run.status === "running";
          const leads = lean?.id === r.id;
          const flags = r.receipt.flags.filter((f) => f.level === "bad").map((f) => f.text);
          // A run's clock: since it started while it works, what its runs took once done.
          const seconds = running && r.run.sinceAt ? (now - r.run.sinceAt) / 1000 : (a?.seconds ?? 0);
          const facts = racerLine({
            status: r.run.status,
            doing: running ? doingNow(events, r.id)?.text : null,
            ...(r.run.error ? { error: r.run.error } : {}),
            files: r.files.length,
            added: r.files.reduce((n, f) => n + f.additions, 0),
            removed: r.files.reduce((n, f) => n + f.deletions, 0),
            tests: r.receipt.tests,
            flags,
            seconds,
          });
          const cwd = state.engines[r.id]?.cwd;
          const tool = state.engines[r.id]?.tool ?? "";
          const name = toolName(r);
          const tokens = raceTokens(a?.tokens ?? null);
          const tone = running ? "live" : r.run.status === "error" ? "bad" : r.run.status === "waiting_for_human" ? "warn" : "done";
          const can = !running && r.files.length > 0;
          return (
            <li key={r.id} className={`rcol-row${leads ? " leads" : ""}`} data-state={tone}>
              <span className={`rcol-tile ${tone}`} aria-hidden="true">
                <EngineMark tool={tool} size={16} />
              </span>
              <span className="rcol-tt">
                <span className="rcol-name-row">
                  <b className="rcol-name" title={nameOf(r)}>
                    {name}
                  </b>
                  {leads && (
                    <span className="rcol-leads" title={scored?.why} aria-label="Leads">
                      <Icon name="check" size={11} />
                      <span className="rcol-leads-word">Leads</span>
                    </span>
                  )}
                </span>
                <span className="rcol-facts" title={tokens ? `${facts.map((f) => f.text).join(" · ")} · ${tokens}` : undefined}>
                  {facts.map((f, i) => (
                    <span key={i} className={f.tone ?? ""}>
                      {i === 0 && running ? <Shine className="rcol-doing">{f.text}</Shine> : f.text}
                    </span>
                  ))}
                </span>
              </span>
              {can && (
                <span className="rcol-acts">
                  <button type="button" className="rcol-cmp" disabled={!cwd} aria-label={`Compare ${name}'s changes in the IDE`} title={`Open ${name}'s changes in the IDE's diff`} onClick={() => compare(cwd!, name)}>
                    <Icon name="columns" size={14} />
                  </button>
                  {owner && (
                    <button
                      type="button"
                      className={`rcol-keep${leads ? " primary" : ""}`}
                      disabled={!!busy}
                      title={`Bring ${name}'s changes into the folder and throw the other copies away`}
                      onClick={() => void keep(r.id)}
                    >
                      {busy === r.id ? "Keeping…" : "Keep"}
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {confirmUI}
    </section>
  );
}

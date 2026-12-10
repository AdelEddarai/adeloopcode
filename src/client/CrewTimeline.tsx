import { useEffect, useState } from "react";
import { overnightWords, type Timeline, type TimelineNext, type TimelineRow } from "../crew-timeline.js";
import { api } from "./api.js";
import { Shine } from "./shine.js";
import type { Identity, RecentSession } from "./storage.js";
import { Face, openTeammate, useTeam } from "./Teammates.js";
import { Button } from "@/components/affect";
import { SkeletonRows } from "./ui.js";
import "./crew-timeline.css";

/**
 * The crew's timeline (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"; spec 24 wave 4, "You
 * always know"): from the Agents page, one row a crew mate in the clean one-row style (work-embeds.css .emb-head: a tile, a title
 * over one muted line, one small action), three cells across. Now, its live step, shining while it works. Next, the first thing it
 * does next and when, held work saying why in one line. Overnight, since 6 pm yesterday, what it finished, drafted and has waiting
 * on you. Read every fifteen seconds; nothing it says needs a model.
 */

/** "3:00 PM" today, "Tue 9:00 AM" this week. */
const at = (ts: number) => {
  const d = new Date(ts);
  const today = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return today ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
};

/** The Next cell: its first item as the title, the rest (or held work's reason) as the muted line. */
function nextWords(next: TimelineNext[]): { title: string; line: string; held: boolean } {
  const first = next[0];
  if (!first) return { title: "Nothing planned", line: "Free for new work", held: false };
  const title = first.kind === "held" ? first.title : first.kind === "routine" || first.kind === "goal" ? `${first.title} · ${at(first.at!)}` : first.title;
  const line = first.kind === "held" ? first.line ?? "" : first.kind === "wake" ? (first.line ?? "Wakes when it happens") : next.length > 1 ? `then ${next.slice(1, 3).map((n) => (n.at ? `${n.title} · ${at(n.at)}` : n.title)).join(", ")}` : first.kind === "routine" ? "Routine" : first.kind === "goal" ? "Goal check" : "In its queue";
  return { title, line, held: first.kind === "held" };
}

export default function CrewTimeline({ identity, onOpen }: { identity: Identity; onOpen: (r: RecentSession) => void }) {
  const t = useTeam(identity);
  const [tl, setTl] = useState<Timeline | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    const read = () =>
      void api<Timeline>(identity, "/api/teammates/timeline")
        .then((r) => live && (setTl(r), setErr("")))
        .catch((e: Error) => live && setErr(e.message || "The timeline didn't load."));
    read();
    const every = setInterval(read, 15_000);
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [identity, t?.news]);
  if (err && !tl) return <p className="ctl-empty" role="alert">{err}</p>;
  if (!tl) return <SkeletonRows rows={4} />;
  if (!tl.rows.length) return <p className="ctl-empty">No crew mates yet.</p>;
  return (
    <div className="ctl" role="table" aria-label="Crew timeline">
      <div className="ctl-cols" role="row">
        <span role="columnheader">Crew mate</span>
        <span role="columnheader">Now</span>
        <span role="columnheader">Next</span>
        <span role="columnheader" title={`Since ${at(tl.since)}`}>
          Overnight
        </span>
        <span role="columnheader" className="ctl-sr">
          Open
        </span>
      </div>
      {tl.rows.map((r) => (
        <Row key={r.id} r={r} open={() => t && openTeammate(t, r.lane, onOpen)} />
      ))}
    </div>
  );
}

function Row({ r, open }: { r: TimelineRow; open: () => void }) {
  const n = nextWords(r.next);
  const o = r.overnight;
  const nowLine = r.status === "working" ? "Working" : r.status === "waiting" ? "Needs you" : r.status === "stopped" ? "Stopped" : r.status === "limited" ? "Out of usage" : r.status === "offline" ? "Offline" : "Free";
  const tone = o.blocked ? "needs" : o.failed ? "failed" : o.done.length ? "done" : "";
  return (
    <div className="ctl-row" role="row" data-state={r.status}>
      <span className="ctl-who" role="cell">
        <Face seed={r.look ?? r.name} size={28} status={r.status} />
        <b>{r.name}</b>
      </span>
      <span className="ctl-cell" role="cell" data-label="Now">
        <Shine on={r.status === "working"} className="ctl-title">
          {r.now || (r.status === "idle" ? "Free" : nowLine)}
        </Shine>
        <span className="ctl-line" data-tone={r.status === "waiting" ? "needs" : r.status === "stopped" ? "failed" : undefined}>
          {nowLine}
        </span>
      </span>
      <span className="ctl-cell" role="cell" data-label="Next">
        <span className="ctl-title" title={n.title}>
          {n.title}
        </span>
        <span className="ctl-line" data-held={n.held ? "" : undefined} title={n.line}>
          {n.line}
        </span>
      </span>
      <span className="ctl-cell" role="cell" data-label="Overnight">
        <span className="ctl-title" data-tone={tone || undefined}>
          {overnightWords(o)}
        </span>
        <span className="ctl-line" title={o.done.map((d) => d.text).join("\n")}>
          {o.done[0]?.text ?? (o.blocked ? "Open it to answer" : "Nothing since 6 pm")}
        </span>
      </span>
      <span className="ctl-act" role="cell">
        <Button size="sm" variant="ghost" onClick={open}>
          Open
        </Button>
      </span>
    </div>
  );
}

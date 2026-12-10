import { useState } from "react";
import { FileTextIcon, FolderIcon, GlobeIcon, PlusIcon, StickyNoteIcon } from "lucide-react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import type { SessionEvent } from "../types.js";
import { mateOn } from "./Teammates.js";
import "./mate-knowledge.css";

/**
 * What a crew mate's reply says of what it read and learned, in the chat (Arun, 2026-11-30: "next is other stuff to truly enhance
 * capabilities of these crew mates as well like we did with artifacts"): its "Sources:" line as small chips under its words
 * (sources-line.ts), and a quiet "Ivy learned: …" line with Undo when its turn added to its memory (types.ts mate.learned).
 * Lazy-loaded from Activity.tsx, so a chat without either never loads it.
 */

type Kind = "file" | "link" | "folder" | "note";
const ICON: Record<Kind, typeof FileTextIcon> = { file: FileTextIcon, link: GlobeIcon, folder: FolderIcon, note: StickyNoteIcon };

/** The chips for a reply's Sources line: each matched to the mate's own source by title, for its kind and its link. */
export function SourceChips({ lane, sources }: { lane: string; sources: string[] }) {
  const known = mateOn(lane)?.knowledge ?? [];
  return (
    <div className="kn-chips" aria-label="Sources it used">
      {sources.map((title) => {
        const s = known.find((x) => x.title.toLowerCase() === title.toLowerCase()) ?? known.find((x) => x.title.toLowerCase().startsWith(title.toLowerCase()) || title.toLowerCase().startsWith(x.title.toLowerCase()));
        const kind: Kind = s?.kind ?? (/^(https?:\/\/|[\w-]+\.[a-z]{2,}(\/|$))/i.test(title) ? "link" : "file");
        const I = ICON[kind];
        const body = (
          <>
            <I aria-hidden="true" />
            <span>{title}</span>
          </>
        );
        return s?.url ? (
          <a key={title} className="kn-chip" href={s.url} target="_blank" rel="noreferrer noopener" title={s.url}>
            {body}
          </a>
        ) : (
          <span key={title} className="kn-chip" title={s?.path ?? title}>
            {body}
          </span>
        );
      })}
    </div>
  );
}

type Learned = Extract<SessionEvent["body"], { type: "mate.learned" }>;
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** "Ivy learned: … Undo", under the reply whose turn added it; "Undone" once taken back, here or from its Knowledge page. */
export function LearnedLine({ identity, ev, events, sid, replaying }: { identity: Identity; ev: SessionEvent; events: readonly SessionEvent[]; sid: string; replaying?: boolean }) {
  const b = ev.body as Learned;
  const [undone, setUndone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = undone || events.some((e) => e.body.type === "mate.learned" && e.body.undone && e.body.of === ev.seq);
  const said = clip(b.lines.join("; "), 160) + (b.more ? ` and ${b.more} more` : "");
  const undo = async () => {
    setBusy(true);
    setError("");
    try {
      await api(identity, `/api/teammates/${encodeURIComponent(b.mate)}/memory/undo`, { method: "POST", body: JSON.stringify({ change: b.change, sid, seq: ev.seq }) });
      setUndone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`kn-learned${done ? " is-undone" : ""}`} title={b.lines.join("\n")}>
      <PlusIcon aria-hidden="true" />
      <span className="kn-learned-who">{done ? "Undone:" : `${b.name} learned:`}</span>
      <span className="kn-learned-what">{said}</span>
      {!done && !replaying && (
        <button type="button" className="kn-undo" disabled={busy} onClick={() => void undo()}>
          Undo
        </button>
      )}
      {error && <span className="kn-err">{error}</span>}
    </div>
  );
}

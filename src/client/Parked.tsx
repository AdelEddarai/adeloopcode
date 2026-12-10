import { useEffect, useState } from "react";
import { carryOnText, parkedLine, parkedOf, showBack, type Back } from "../park.js";
import { Icon } from "./icons.js";
import { clearBack, resumeChat } from "./park-actions.js";
import { loadRecents, type RecentSession } from "./storage.js";
import "./plate.css";

/**
 * Parked chats on Home (park.ts; spec 26 item 9): a few quiet rows in the quick start, the plate's shape, each with Resume. Nothing
 * parked: nothing drawn.
 */
export function ParkedRows({ recents }: { recents: RecentSession[] }) {
  const parked = parkedOf(recents);
  if (!parked.length) return null;
  return (
    <section className="plate" aria-label="Parked">
      <div className="plate-h">Parked</div>
      <ul className="plate-list">
        {parked.slice(0, 4).map((r) => (
          <li key={r.sid} className="plate-row" data-kind="parked">
            <span className="plate-ic" aria-hidden="true">
              <Icon name="pause" size={14} />
            </span>
            <span className="plate-tt">
              <span className="plate-title" title={r.alias || r.title}>
                {r.alias || r.title}
              </span>
              <span className="plate-line">{parkedLine(r.park!)}</span>
            </span>
            <button type="button" className="plate-go" onClick={() => resumeChat(r)}>
              Resume
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Back from parked, over the chat's box: one quiet line for an hour after Resume. Carry on has the agent say where things stood and go
 * on from there; × or simply typing leaves it. Nothing is sent without the press.
 */
export function BackLine({ sid, send }: { sid: string; send: (text: string) => Promise<unknown> }) {
  const [back, setBack] = useState<Back | undefined>(() => loadRecents().find((r) => r.sid === sid)?.back);
  useEffect(() => {
    const read = () => setBack(loadRecents().find((r) => r.sid === sid)?.back);
    read();
    // The row is changed by this window's App a moment after Resume opened the chat.
    const t = setTimeout(read, 150);
    addEventListener("friday:update-recent", read);
    addEventListener("storage", read);
    return () => (clearTimeout(t), removeEventListener("friday:update-recent", read), removeEventListener("storage", read));
  }, [sid]);
  if (!back || !showBack(back)) return null;
  const done = () => (clearBack(sid), setBack(undefined));
  return (
    <div className="park-back" role="status">
      <Icon name="play" size={12} />
      <span className="park-back-t">Back from parked{back.branch ? <> on <code>{back.branch}</code></> : null}</span>
      <button type="button" className="park-back-go" onClick={() => void send(carryOnText(back)).then(done)}>
        Carry on
      </button>
      <button type="button" className="p-hint-x park-back-x" aria-label="Dismiss" onClick={done}>
        <Icon name="x" size={10} />
      </button>
    </div>
  );
}

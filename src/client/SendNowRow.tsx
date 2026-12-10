import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { MAIN_LANE } from "../types.js";
import type { Send } from "./useSession.js";
import "./send-now-row.css";

/**
 * Under a person's message handed to the agent mid-step that it hasn't come to yet (steer-wait.ts): "Queued for the next step ·
 * Send now". Send now cuts the step under way short, as the box's own interrupt send does, and the agent reads it at once; the
 * row goes when it has (Arun, 2026-12-06: "can you also add a send now button under the text to send the message right now
 * instead of queuing as well"). `blocked`: why it can't be pressed now, said beside it (its tool offline, a question to answer,
 * somebody else driving). `cut`: pressed already, by anyone: it says so until the agent has it.
 */
export function SendNowRow({ send, notify, lane, cut, blocked, mine, shortcut }: { send: Send; notify: (m: string) => void; lane: string; cut: boolean; blocked: string | null; mine: boolean; shortcut: string }) {
  const [sending, setSending] = useState(false);
  // Pressed, it shows at once; a tool that takes a while to stop gets the button back after a while, as the queue's does.
  useEffect(() => {
    if (!sending) return;
    const t = window.setTimeout(() => setSending(false), 20_000);
    return () => window.clearTimeout(t);
  }, [sending]);
  const busy = sending || cut;
  const press = async () => {
    if (busy || blocked) return;
    setSending(true);
    const r = await send({ type: "run.interrupt", ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (r.ok) return;
    setSending(false);
    // The step ended meanwhile and the agent is reading it anyway: nothing failed, and the row goes by itself.
    if (/isn't running|Nothing is queued/i.test(r.error ?? "")) return;
    notify(r.error ?? "Couldn't send it now. It's still queued and the agent reads it after this step.");
  };
  return (
    <div className={cn("delivery queued sn-row", mine && "justify-end")} data-testid="send-now-row">
      <span className="pulse-dot" /> {busy ? "Cutting this step short" : "Queued for the next step"}
      {!busy && (
        <>
          <span className="sn-sep" aria-hidden>
            ·
          </span>
          <button type="button" className="sn-btn" disabled={!!blocked} title={blocked ?? `Send it now, cutting the current step short (${shortcut} in the box)`} onClick={() => void press()}>
            Send now
          </button>
          {blocked && <span className="sn-why">{blocked}</span>}
        </>
      )}
    </div>
  );
}

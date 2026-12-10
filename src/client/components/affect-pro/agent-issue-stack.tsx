// Agent Issue Stack / Review Center (affectUI Pro, rebuilt by hand from its public docs, clean style; no Pro source fetched), laid
// flat: each thing a reviewer found as a card with its number, title, weight (Blocks in amber, Worth a look in grey), why, where, and
// one action each (Send to the agent, Dismiss). The Check panel's review row (check-panel v2, frame 4).
import { useState, type ReactNode } from "react";
import { Badge } from "../affect/badge.js";
import { Button } from "../affect/button.js";
import { Icon } from "../../icons.js";

export type StackIssue = {
  title: string;
  /** The rest of what it said. */
  text?: string;
  weight: "blocks" | "look";
  where?: ReactNode;
};

export function AgentIssueStack({ issues, to, onSend, onDismiss, sent, dismissed }: { issues: StackIssue[]; to: string; onSend?: ((i: number) => void) | undefined; onDismiss?: ((i: number) => void) | undefined; sent?: ReadonlySet<number>; dismissed?: ReadonlySet<number> }) {
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  return (
    <div className="cp-ics" role="list" aria-label="Issues">
      {issues.map((x, i) => {
        const gone = dismissed?.has(i);
        const long = (x.text ?? "").length > 220 && !open.has(i);
        return (
          <article key={i} role="listitem" className={`cp-ic${gone ? " gone" : ""}`} aria-label={x.title}>
            <div className="cp-ic-1">
              <span className="cp-ic-n">{i + 1}</span>
              <b className="cp-ic-t">{x.title}</b>
              <Badge tone={x.weight === "blocks" ? "warning" : "neutral"} size="sm">
                {x.weight === "blocks" ? "Blocks" : "Worth a look"}
              </Badge>
            </div>
            {x.text && (
              <p className="cp-ic-x">
                {long ? `${x.text.slice(0, 200).trimEnd()}… ` : x.text}
                {long && (
                  <button type="button" className="cp-lnk" onClick={() => setOpen(new Set(open).add(i))}>
                    More
                  </button>
                )}
              </p>
            )}
            {x.where && <div className="cp-ic-w">{x.where}</div>}
            {!gone && (onSend || onDismiss) && (
              <div className="cp-ic-a">
                {onSend && (
                  <Button size="sm" variant="secondary" icon={<Icon name={sent?.has(i) ? "check" : "send"} size={13} />} disabled={sent?.has(i)} onClick={() => onSend(i)}>
                    {sent?.has(i) ? `Sent to ${to}` : `Send to ${to}`}
                  </Button>
                )}
                {onDismiss && !sent?.has(i) && (
                  <Button size="sm" variant="ghost" onClick={() => onDismiss(i)}>
                    Dismiss
                  </Button>
                )}
              </div>
            )}
            {gone && <div className="cp-ic-gone">Dismissed</div>}
          </article>
        );
      })}
    </div>
  );
}

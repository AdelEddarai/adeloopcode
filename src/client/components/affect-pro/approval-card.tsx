// Approval Card (affectUI Pro, rebuilt by hand from its public preview, clean style): an agent asks before it acts, with a risk badge, a preview, Approve and Deny with shortcuts, a pausing countdown and a morph into a resolved row.
"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/*
 * One self-contained file, the clean style. Pending: a white card with a hairline, a 32px icon tile, the title and one line of
 * context, a tinted risk badge, the preview (custom content, then label/value rows) under a hairline, and the answers: the
 * "Always allow" checkbox, Deny with Esc and Approve with ⌘↵. actions="card" keeps the answers inside the card under a second
 * hairline (the clean preview); actions="tray" (the documented default) sets the card on a gray tray and puts the answers, and the
 * countdown, on the tray below it. On a decision the card fades and blurs out, the height glides to a 48px row, and the check or
 * cross draws itself in. Friday's go-ahead fits the same API: alwaysLabel="Allow for this task" carries the third answer
 * (onApprove({ always: true })), and a <pre> or <code> in the preview shows the exact command in mono.
 */

export type ApprovalStatus = "pending" | "approved" | "denied";
export type ApprovalRisk = "low" | "medium" | "high";
export type ApprovalDetail = { label: string; value: ReactNode };

export type ApprovalCardProps = {
  /** The action, e.g. "Send campaign email"; also the card's accessible name */
  title: string;
  /** One line of context below the title; truncates */
  description?: ReactNode;
  /** Tinted badge in the header (gray, amber, red); leave out to hide it */
  risk?: ApprovalRisk;
  /** Friday: the badge's words in place of "Low/Medium/High risk", the kind of thing it does ("Deletes files"), in the risk's colour. */
  riskLabel?: string;
  /** Icon in the 32px header tile; SVGs get a 16px stroke style. Defaults to a shield */
  icon?: ReactNode;
  /** Key-value rows in the preview panel */
  details?: ApprovalDetail[];
  /** Custom content above the details, e.g. recipients, a diff or a command */
  preview?: ReactNode;
  /** Used as the preview when preview isn't set */
  children?: ReactNode;
  /** Controlled status; setting it back to "pending" starts a fresh request */
  status?: ApprovalStatus;
  /** Starting status when uncontrolled */
  defaultStatus?: ApprovalStatus;
  /** Approve or ⌘/Ctrl+Enter. Return a promise to show a spinner and lock the card; a rejection keeps it pending */
  onApprove?: (opts: { always: boolean }) => void | Promise<unknown>;
  /** Deny, Escape, or the countdown running out */
  onDeny?: (opts: { reason: "user" | "timeout" }) => void;
  /** Shows an Edit button before Deny */
  onEdit?: () => void;
  /** Seconds until the request expires; quiet "Expires in 0:42" next to the buttons, amber in the last 10s, paused on hover/focus */
  expiresIn?: number;
  /** Called when the countdown runs out, right before onDeny({ reason: "timeout" }) */
  onExpire?: () => void;
  /** Show the "Always allow this action" checkbox */
  allowAlways?: boolean;
  alwaysLabel?: string;
  approveLabel?: string;
  denyLabel?: string;
  editLabel?: string;
  /** Show the ⌘↵ / Esc hints on the buttons; the shortcuts work either way */
  shortcuts?: boolean;
  /** Small label on the gray tray above the card, e.g. "Step 4 · gmail.send" */
  label?: ReactNode;
  /** Where the buttons sit: on the gray tray below the card, or inside the card */
  actions?: "tray" | "card";
  className?: string;
};

const RISK_WORD: Record<ApprovalRisk, string> = { low: "Low", medium: "Medium", high: "High" };

const isMac = () => {
  if (typeof navigator === "undefined") return true;
  const n = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad/i.test(n.userAgentData?.platform || n.platform || n.userAgent);
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const ago = (at: number, now: number) => {
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
};

const ShieldIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5 5 6.2v5.3c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6.2z" />
    <path d="m9.2 12 2 2 3.8-4" />
  </svg>
);

export function ApprovalCard({
  title,
  description,
  risk,
  riskLabel,
  icon,
  details,
  preview,
  children,
  status,
  defaultStatus = "pending",
  onApprove,
  onDeny,
  onEdit,
  expiresIn,
  onExpire,
  allowAlways = true,
  alwaysLabel = "Always allow this action",
  approveLabel = "Approve",
  denyLabel = "Deny",
  editLabel = "Edit",
  shortcuts = true,
  label,
  actions = "tray",
  className,
}: ApprovalCardProps) {
  const id = useId();
  const [inner, setInner] = useState<ApprovalStatus>(defaultStatus);
  const cur = status ?? inner;
  const pending = cur === "pending";

  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<"user" | "timeout" | null>(null);
  const [left, setLeft] = useState(expiresIn ?? 0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [mac, setMac] = useState(true);
  const [decidedAt, setDecidedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // The morph: `morph` while the resolved row animates in, `leaving` while the pending card fades out on top of it.
  const [shown, setShown] = useState(cur);
  const [morph, setMorph] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const heightRef = useRef(0);
  const topRef = useRef(0);
  const busyRef = useRef(false);
  const request = useRef(0);

  // Status changed: from pending it morphs; back to pending is a fresh request.
  if (shown !== cur) {
    setShown(cur);
    if (cur === "pending") {
      setMorph(false);
      setLeaving(false);
      setAlways(false);
      setBusy(false);
      setReason(null);
      setDecidedAt(null);
      setLeft(expiresIn ?? 0);
    } else if (shown === "pending") {
      setMorph(true);
      setLeaving(true);
      setDecidedAt(Date.now());
      setNow(Date.now());
    }
  }

  useEffect(() => setMac(isMac()), []);
  useEffect(() => {
    if (cur === "pending") busyRef.current = false;
    request.current += 1;
  }, [cur]);
  useEffect(() => {
    if (pending) setLeft(expiresIn ?? 0);
  }, [expiresIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // While pending, remember the card's height and where it sits, so the morph can start from there.
  useLayoutEffect(() => {
    if (!pending) return;
    const root = rootRef.current;
    const card = pendingRef.current;
    if (!root || !card) return;
    const read = () => {
      heightRef.current = root.offsetHeight;
      topRef.current = card.offsetTop;
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(root);
    return () => ro.disconnect();
  }, [pending, actions, label]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!morph) {
      root.style.height = "";
      return;
    }
    const card = pendingRef.current;
    if (card) card.style.top = `${topRef.current}px`;
    // Focus that was in the card moves to the resolved row, so it is never lost.
    if (card && card.contains(document.activeElement)) rowRef.current?.focus({ preventScroll: true });
    const from = heightRef.current;
    root.style.height = "auto";
    const to = root.offsetHeight;
    root.style.height = `${from}px`;
    void root.offsetHeight;
    root.style.height = `${to}px`;
    const done = () => {
      if (rootRef.current) rootRef.current.style.height = "";
    };
    const onEnd = (e: TransitionEvent) => {
      if (e.target === root && e.propertyName === "height") done();
    };
    root.addEventListener("transitionend", onEnd);
    const t1 = window.setTimeout(() => setLeaving(false), 300);
    const t2 = window.setTimeout(done, 600);
    return () => {
      root.removeEventListener("transitionend", onEnd);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [morph]);

  // "just now" grows into "2m ago" while the row stays on screen.
  useEffect(() => {
    if (decidedAt == null) return;
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, [decidedAt]);

  const resolve = useCallback(
    (next: "approved" | "denied", why: "user" | "timeout") => {
      setReason(why);
      setInner(next);
    },
    [],
  );

  const approve = useCallback(async () => {
    if (!pending || busyRef.current) return;
    const ticket = request.current;
    const r = onApprove?.({ always: allowAlways && always });
    if (r && typeof (r as Promise<unknown>).then === "function") {
      busyRef.current = true;
      setBusy(true);
      try {
        await r;
      } catch {
        if (ticket === request.current) {
          busyRef.current = false;
          setBusy(false);
        }
        return;
      }
      busyRef.current = false;
      if (ticket !== request.current) return;
      setBusy(false);
    }
    resolve("approved", "user");
  }, [pending, onApprove, allowAlways, always, resolve]);

  const deny = useCallback(
    (why: "user" | "timeout") => {
      if (!pending || busyRef.current) return;
      onDeny?.({ reason: why });
      resolve("denied", why);
    },
    [pending, onDeny, resolve],
  );

  // The countdown: one tick a second, paused while the card is hovered, focused or busy.
  const counting = pending && expiresIn != null && expiresIn > 0;
  const paused = hovered || focused || busy;
  useEffect(() => {
    if (!counting || paused || left <= 0) return;
    const t = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [counting, paused, left]);
  const expireRef = useRef({ onExpire, deny });
  expireRef.current = { onExpire, deny };
  useEffect(() => {
    if (!counting || left > 0) return;
    expireRef.current.onExpire?.();
    expireRef.current.deny("timeout");
  }, [counting, left]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!pending) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!busyRef.current) deny("user");
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void approve();
    }
  };

  const body = preview ?? children;
  const hasPreview = body != null || (details != null && details.length > 0);
  const word = cur === "approved" ? "Approved" : reason === "timeout" ? "Expired" : "Denied";
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const cdId = `${id}-cd`;
  const rowId = `${id}-row`;
  const describedBy = [description != null && pending ? descId : null, counting ? cdId : null].filter(Boolean).join(" ") || undefined;

  const expires = counting ? (
    <span className="ui-apc__expires" data-soon={left <= 10 || undefined} aria-hidden="true">
      Expires in {clock(Math.max(0, left))}
    </span>
  ) : null;

  const checkbox = allowAlways ? (
    <label className="ui-apc__always">
      <span className="ui-apc__box">
        <input type="checkbox" checked={always} disabled={busy} onChange={(e) => setAlways(e.target.checked)} />
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 8.3 6.8 11 12 5.2" />
        </svg>
      </span>
      <span className="ui-apc__always-label">{alwaysLabel}</span>
    </label>
  ) : null;

  const buttons = (
    <div className="ui-apc__actions">
      {onEdit && (
        <button type="button" className="ui-apc__btn ui-apc__btn--quiet ui-apc__edit" aria-disabled={busy || undefined} onClick={() => !busy && onEdit()}>
          {editLabel}
        </button>
      )}
      <button
        type="button"
        className="ui-apc__btn ui-apc__btn--quiet ui-apc__deny"
        data-kbd={shortcuts || undefined}
        aria-keyshortcuts="Escape"
        aria-disabled={busy || undefined}
        onClick={() => deny("user")}
      >
        {denyLabel}
        {shortcuts && (
          <kbd className="ui-apc__kbd" aria-hidden="true">
            Esc
          </kbd>
        )}
      </button>
      <button
        type="button"
        className="ui-apc__btn ui-apc__btn--primary ui-apc__approve"
        data-kbd={shortcuts || busy || undefined}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        aria-disabled={busy || undefined}
        onClick={() => void approve()}
      >
        {approveLabel}
        {busy ? (
          <svg className="ui-apc__spinner" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
          </svg>
        ) : (
          shortcuts && (
            <kbd className="ui-apc__kbd" aria-hidden="true">
              {mac ? "⌘↵" : "Ctrl ↵"}
            </kbd>
          )
        )}
      </button>
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={["ui-apc", className].filter(Boolean).join(" ")}
      role="group"
      aria-labelledby={pending ? titleId : rowId}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      data-status={cur}
      data-actions={actions}
      data-busy={busy || undefined}
      data-morph={morph || undefined}
      onKeyDown={onKeyDown}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <style href="ui-approval-card-clean" precedence="default">
        {css}
      </style>

      {label != null && actions === "tray" && <div className="ui-apc__label">{label}</div>}

      {!pending && (
        <div ref={rowRef} className="ui-apc__card ui-apc__resolved" tabIndex={-1} data-status={cur}>
          <span className="ui-apc__mark" aria-hidden="true">
            <svg viewBox="0 0 16 16">
              {cur === "approved" ? <path d="M4.2 8.4 6.9 11 11.8 5.6" pathLength={1} /> : <path d="M5.2 5.2 10.8 10.8M10.8 5.2 5.2 10.8" pathLength={1} />}
            </svg>
          </span>
          <span className="ui-apc__row-title" dir="auto" title={title} id={rowId}>
            {title}
          </span>
          <span className="ui-apc__row-status">
            {word}
            {decidedAt != null && <span className="ui-apc__row-time"> · {ago(decidedAt, now)}</span>}
          </span>
        </div>
      )}

      {(pending || leaving) && (
        <div ref={pendingRef} className="ui-apc__pending" data-leaving={!pending || undefined} inert={!pending}>
          <div className="ui-apc__card">
            {label != null && actions === "card" && <div className="ui-apc__label">{label}</div>}
            <div className="ui-apc__head">
              <span className="ui-apc__icon" aria-hidden="true">
                {icon ?? <ShieldIcon />}
              </span>
              <div className="ui-apc__titles">
                <h3 className="ui-apc__title" dir="auto" title={title} id={titleId}>
                  {title}
                </h3>
                {description != null && (
                  <p className="ui-apc__desc" dir="auto" title={typeof description === "string" ? description : undefined} id={descId}>
                    {description}
                  </p>
                )}
              </div>
              {risk && (
                <span className="ui-apc__risk" data-risk={risk}>
                  {riskLabel ?? (
                    <>
                      {RISK_WORD[risk]}
                      <span className="ui-apc__risk-word"> risk</span>
                    </>
                  )}
                </span>
              )}
            </div>
            {hasPreview && (
              <div className="ui-apc__preview">
                {body != null && <div className="ui-apc__custom">{body}</div>}
                {details && details.length > 0 && (
                  <dl className="ui-apc__details">
                    {details.map((d, i) => (
                      <div className="ui-apc__detail" key={`${d.label}-${i}`}>
                        <dt dir="auto" title={d.label}>
                          {d.label}
                        </dt>
                        <dd dir="auto">{d.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
            {actions === "card" ? (
              <div className="ui-apc__foot">
                {checkbox}
                {expires}
                {buttons}
              </div>
            ) : (
              checkbox
            )}
          </div>
          {actions === "tray" && (
            <div className="ui-apc__foot">
              {expires}
              {buttons}
            </div>
          )}
        </div>
      )}

      {counting && (
        <span className="ui-apc__sr" id={cdId}>
          Expires in {Math.max(0, left)} seconds unless approved.
        </span>
      )}
      <span className="ui-apc__sr" role="status" aria-live="polite">
        {pending ? "" : `${word}: ${title}`}
      </span>
    </div>
  );
}

export default ApprovalCard;

const css = /* css */ `
.ui-apc {
  --ui-apc-card: var(--aui-surface, #ffffff);
  --ui-apc-ink: var(--aui-ink, #171717);
  --ui-apc-text: var(--aui-muted, #6b6b6b);
  --ui-apc-faint: color-mix(in srgb, var(--ui-apc-text) 78%, var(--ui-apc-card));
  --ui-apc-line: var(--aui-border, #ececec);
  --ui-apc-line-strong: var(--aui-border-strong, #d4d4d4);
  --ui-apc-tray: color-mix(in srgb, var(--ui-apc-ink) 6%, var(--ui-apc-card));
  --ui-apc-hover: color-mix(in srgb, var(--ui-apc-ink) 10%, transparent);
  --ui-apc-kbd: color-mix(in srgb, var(--ui-apc-ink) 6%, transparent);
  --ui-apc-primary: var(--aui-primary, #171717);
  --ui-apc-on-primary: var(--aui-on-primary, #ffffff);
  --ui-apc-amber: var(--aui-amber, #8f6c00);
  --ui-apc-amber-soft: var(--aui-warning-soft, #fbf5e2);
  --ui-apc-red: var(--aui-red, #c42b1c);
  --ui-apc-red-soft: var(--aui-danger-soft, #fdecea);
  --ui-apc-green: var(--aui-green, #1e8a4f);
  --ui-apc-green-soft: var(--aui-success-soft, #e9f6ee);
  --ui-apc-gray-soft: var(--aui-subtle, #f2f2f2);
  --ui-apc-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --ui-apc-ease: var(--aui-ease, cubic-bezier(0.22, 1, 0.36, 1));
  --ui-apc-r: var(--aui-radius-lg, 16px);
  --ui-apc-pad: 0px;
  position: relative;
  container-type: inline-size;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: var(--ui-apc-r);
  font-family: var(--aui-font, Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: 13px;
  line-height: 1.45;
  letter-spacing: -0.006em;
  color: var(--ui-apc-text);
  transition: height 0.52s cubic-bezier(0.22, 1, 0.36, 1);
  -webkit-font-smoothing: antialiased;
}
.ui-apc *, .ui-apc *::before, .ui-apc *::after { box-sizing: border-box; }
.ui-apc[data-actions="tray"] {
  --ui-apc-pad: 4px;
  padding: 4px;
  background: var(--ui-apc-tray);
  border-radius: calc(var(--ui-apc-r) + 4px);
}

.ui-apc__card {
  position: relative;
  padding: 16px;
  background: var(--ui-apc-card);
  border-radius: var(--ui-apc-r);
  box-shadow: inset 0 0 0 1px var(--ui-apc-line);
}
.ui-apc[data-actions="tray"] .ui-apc__card { box-shadow: inset 0 0 0 1px var(--ui-apc-line), 0 1px 2px rgba(0, 0, 0, 0.04); }

.ui-apc__label {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  line-height: 16px;
  color: var(--ui-apc-faint);
}
.ui-apc > .ui-apc__label { padding: 3px 10px 7px; }
.ui-apc__card > .ui-apc__label { margin: -2px 0 10px; }

/* Header */
.ui-apc__head { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 12px; align-items: start; }
.ui-apc__icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--aui-radius, 9px);
  color: var(--ui-apc-ink);
  box-shadow: inset 0 0 0 1px var(--ui-apc-line);
}
.ui-apc__icon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.ui-apc__titles { min-width: 0; padding-top: 1px; }
.ui-apc__title {
  margin: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 14px;
  font-weight: 550;
  line-height: 20px;
  letter-spacing: -0.011em;
  color: var(--ui-apc-ink);
}
.ui-apc__desc { margin: 1px 0 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 18px; }
.ui-apc__risk {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  margin-top: 1px;
  padding: 0 7px;
  border-radius: var(--aui-radius-sm, 6px);
  font-size: 12px;
  font-weight: 500;
  line-height: 12px;
  white-space: nowrap;
  color: var(--ui-apc-text);
  background: var(--ui-apc-gray-soft);
}
.ui-apc__risk[data-risk="medium"] { color: var(--ui-apc-amber); background: var(--ui-apc-amber-soft); }
/* Friday: high risk is still a heads-up, amber (Cobalt: red only for failed). */
.ui-apc__risk[data-risk="high"] { color: var(--ui-apc-amber); background: var(--ui-apc-amber-soft); }

/* Preview */
.ui-apc__preview {
  display: grid;
  gap: 12px;
  min-width: 0;
  max-height: 320px;
  overflow: auto;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-apc-line);
}
.ui-apc__custom { min-width: 0; color: var(--ui-apc-ink); }
.ui-apc__custom pre, .ui-apc__custom code, .ui-apc__details code {
  font-family: var(--aui-font-mono, ui-monospace, "SF Mono", Menlo, monospace);
  font-size: 12px;
  line-height: 18px;
  letter-spacing: 0;
  color: var(--ui-apc-ink);
}
.ui-apc__custom pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.ui-apc__details { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 16px; margin: 0; padding-top: 2px; }
.ui-apc__detail { display: contents; }
.ui-apc__details dt { min-width: 0; max-width: 140px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ui-apc-faint); }
.ui-apc__details dd { min-width: 0; margin: 0; overflow-wrap: anywhere; color: var(--ui-apc-ink); }

/* Answers */
.ui-apc__foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.ui-apc[data-actions="card"] .ui-apc__foot { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--ui-apc-line); }
.ui-apc[data-actions="tray"] .ui-apc__foot { padding: 6px 2px 2px 10px; }
.ui-apc[data-actions="tray"] .ui-apc__card > .ui-apc__always { margin-top: 14px; }
.ui-apc__always { display: flex; align-items: flex-start; gap: 8px; min-width: 0; cursor: pointer; user-select: none; }
.ui-apc__box { position: relative; display: grid; place-items: center; flex: none; width: 16px; height: 16px; margin-top: 1.5px; }
.ui-apc__box input {
  appearance: none;
  -webkit-appearance: none;
  grid-area: 1 / 1;
  width: 16px;
  height: 16px;
  margin: 0;
  border-radius: calc(var(--aui-radius-sm, 6px) - 1px);
  background: var(--ui-apc-card);
  box-shadow: inset 0 0 0 1px var(--ui-apc-line-strong);
  cursor: pointer;
  transition: background-color 0.16s, box-shadow 0.16s;
}
.ui-apc__always:hover input:not(:checked):not(:disabled) { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ui-apc-line-strong) 70%, var(--ui-apc-ink)); }
.ui-apc__box input:checked { background: var(--ui-apc-ink); box-shadow: inset 0 0 0 1px var(--ui-apc-ink); }
.ui-apc__box input:focus-visible { outline: 2px solid var(--ui-apc-focus); outline-offset: 2px; }
.ui-apc__box svg {
  grid-area: 1 / 1;
  width: 9.6px;
  height: 9.6px;
  fill: none;
  stroke: var(--ui-apc-card);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  opacity: 0;
  transform: scale(0.5);
  transition: opacity 0.16s, transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}
.ui-apc__box input:checked + svg { opacity: 1; transform: none; }
.ui-apc[data-busy] .ui-apc__always { opacity: 0.5; cursor: default; transition: opacity 0.16s; }
.ui-apc__always-label { min-width: 0; }

.ui-apc__expires { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ui-apc-faint); }
.ui-apc__expires[data-soon] { color: var(--ui-apc-amber); }
.ui-apc__actions { display: flex; justify-content: flex-end; gap: 4px; margin-left: auto; }
.ui-apc__expires + .ui-apc__actions { margin-left: 0; }

.ui-apc__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 34px;
  margin: 0;
  padding: 0 12px;
  border: 0;
  border-radius: var(--aui-radius, 10px);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 13px;
  letter-spacing: normal;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.16s, box-shadow 0.16s, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s;
}
.ui-apc__btn[data-kbd] { padding: 0 8px 0 12px; }
.ui-apc__btn:active:not([aria-disabled]) { transform: scale(0.97); }
.ui-apc__btn:focus-visible { outline: 2px solid var(--ui-apc-focus); outline-offset: 2px; }
.ui-apc__btn--quiet { color: var(--ui-apc-ink); background: transparent; }
.ui-apc__btn--quiet:hover:not([aria-disabled]) { background: var(--ui-apc-hover); }
.ui-apc__btn--primary { color: var(--ui-apc-on-primary); background: var(--ui-apc-primary); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12); }
.ui-apc__btn--primary:hover:not([aria-disabled]) { background: color-mix(in srgb, var(--ui-apc-primary) 88%, var(--ui-apc-on-primary)); }
.ui-apc__btn--quiet[aria-disabled] { opacity: 0.5; cursor: default; }
.ui-apc__btn--primary[aria-disabled] { cursor: progress; }
.ui-apc__kbd {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: var(--aui-radius-sm, 6px);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 11px;
  color: var(--ui-apc-faint);
  background: var(--ui-apc-kbd);
}
.ui-apc__btn--primary .ui-apc__kbd {
  color: color-mix(in srgb, var(--ui-apc-on-primary) 72%, transparent);
  background: color-mix(in srgb, var(--ui-apc-on-primary) 14%, transparent);
}
.ui-apc__spinner { width: 14px; height: 14px; margin: 0 3px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-dasharray: 26 38; animation: ui-apc-spin 0.8s linear infinite; }

/* Resolved row */
.ui-apc__resolved {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 12px 14px;
  outline: none;
}
.ui-apc__resolved:focus-visible { box-shadow: inset 0 0 0 1px var(--ui-apc-line), 0 0 0 2px var(--ui-apc-focus); }
.ui-apc__mark { display: grid; place-items: center; flex: none; width: 22px; height: 22px; border-radius: 50%; color: var(--ui-apc-text); background: var(--ui-apc-gray-soft); }
.ui-apc__resolved[data-status="approved"] .ui-apc__mark { color: var(--ui-apc-green); background: var(--ui-apc-green-soft); }
.ui-apc__mark svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.ui-apc__mark path { stroke-dasharray: 1; }
.ui-apc__row-title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13.5px; font-weight: 500; line-height: 1.45; color: var(--ui-apc-ink); }
.ui-apc__row-status { flex: none; white-space: nowrap; color: var(--ui-apc-faint); }
.ui-apc__row-time { font-variant-numeric: tabular-nums; }

/* The morph */
.ui-apc__pending[data-leaving] {
  position: absolute;
  left: var(--ui-apc-pad);
  right: var(--ui-apc-pad);
  pointer-events: none;
  animation: ui-apc-out 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.ui-apc[data-morph] .ui-apc__resolved { animation: ui-apc-in 0.42s cubic-bezier(0.22, 1, 0.36, 1) 0.12s both; }
.ui-apc[data-morph] .ui-apc__mark { animation: ui-apc-pop 0.46s cubic-bezier(0.22, 1, 0.36, 1) 0.14s both; }
.ui-apc[data-morph] .ui-apc__mark path { animation: ui-apc-draw 0.42s cubic-bezier(0.22, 1, 0.36, 1) 0.3s both; }
@keyframes ui-apc-out { to { opacity: 0; filter: blur(2px); transform: translateY(-6px) scale(0.985); } }
@keyframes ui-apc-in { from { opacity: 0; filter: blur(2px); transform: translateY(4px); } }
@keyframes ui-apc-pop { from { opacity: 0; transform: scale(0.5); } }
@keyframes ui-apc-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes ui-apc-spin { to { transform: rotate(360deg); } }

.ui-apc__sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

/* Narrow: the badge drops "risk", the hints go, the buttons share the row */
@container (max-width: 380px) {
  .ui-apc__risk-word, .ui-apc__kbd { display: none; }
  .ui-apc__actions { flex: 1 1 100%; margin-left: 0; }
  .ui-apc__actions .ui-apc__btn { flex: 1; padding: 0 12px; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-apc, .ui-apc *, .ui-apc *::before, .ui-apc *::after { transition-duration: 1ms !important; animation-duration: 1ms !important; animation-delay: 0ms !important; }
  .ui-apc__pending[data-leaving] { display: none; }
  .ui-apc .ui-apc__spinner { animation: ui-apc-spin 1.6s linear infinite !important; }
}

/* Dark mode without the kit's variables: a .dark class or data-theme="dark" on any ancestor */
:where(.dark, [data-theme="dark"]) .ui-apc {
  --ui-apc-card: var(--aui-surface, #19191b);
  --ui-apc-ink: var(--aui-ink, #ededed);
  --ui-apc-text: var(--aui-muted, #a1a1a1);
  --ui-apc-line: var(--aui-border, #2a2a2e);
  --ui-apc-line-strong: var(--aui-border-strong, rgba(255, 255, 255, 0.2));
  --ui-apc-primary: var(--aui-primary, #ededed);
  --ui-apc-on-primary: var(--aui-on-primary, #19191b);
  --ui-apc-amber: var(--aui-amber, #e6c24d);
  --ui-apc-amber-soft: var(--aui-warning-soft, rgba(230, 194, 77, 0.12));
  --ui-apc-red: var(--aui-red, #ff8a7a);
  --ui-apc-red-soft: var(--aui-danger-soft, rgba(255, 107, 95, 0.12));
  --ui-apc-green: var(--aui-green, #5fc88a);
  --ui-apc-green-soft: var(--aui-success-soft, rgba(125, 207, 159, 0.13));
  --ui-apc-gray-soft: var(--aui-subtle, rgba(255, 255, 255, 0.07));
  --ui-apc-focus: var(--aui-focus, rgba(77, 141, 255, 0.8));
}
`;

import { createContext, useContext, useId, useState, type FormEvent, type ReactNode } from "react";
import { Badge, Tooltip } from "@/components/affect";
import { Icon } from "../icons.js";
import { Dialog as Modal, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import "./settings.css";

/**
 * Settings' page pieces (Arun, 2026-12-04, approving the redesign mock): a heading over a card of rows, each row its label on the
 * left and its control on the right; a long explanation behind a "?" rather than grey text under every label; the rows most
 * people never change folded under More; one status badge. Built on the vendored affectUI kit (components/affect) in Friday's
 * tokens, so both themes and frosted follow.
 */

/** A titled card on a page. `id` gives its heading an anchor (`set-<id>`) for old section links. */
export function SetSection({
  id,
  title,
  badge,
  action,
  tone,
  children,
  className,
}: {
  id?: string;
  title?: ReactNode;
  /** Beside the title: a Status. */
  badge?: ReactNode;
  action?: ReactNode;
  tone?: "danger";
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={["set-sec", className].filter(Boolean).join(" ")} id={id ? `set-${id}` : undefined} aria-labelledby={title && id ? `set-${id}-h` : undefined}>
      {(title || action) && (
        <div className="set-sec-head">
          {title && (
            <h3 className="set-sec-title" id={id ? `set-${id}-h` : undefined}>
              {title}
            </h3>
          )}
          {badge}
          {action && <div className="set-sec-action">{action}</div>}
        </div>
      )}
      <div className="set-card2" data-tone={tone}>
        {children}
      </div>
    </section>
  );
}

/** What a search is showing: its words, to mark in a label. */
export const SearchWords = createContext<string[]>([]);

/** A label with the search's words marked. */
export function Marked({ text }: { text: string }) {
  const words = useContext(SearchWords);
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 ? (
          <mark key={i} className="set-hl">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * One setting: its label (with a "?" for a longer explanation, a badge, and a short value beside it), at most one short line
 * under it that changes what you'd do, and its control on the right. `setting` is the search's id for it (registry.tsx): a
 * search result's chevron scrolls to the row with it. A form when it saves on Enter.
 */
export function SetRow({
  label,
  help,
  badge,
  meta,
  sub,
  icon,
  children,
  setting,
  htmlFor,
  onSubmit,
  className,
  stack,
}: {
  label: ReactNode;
  help?: ReactNode;
  badge?: ReactNode;
  /** Quiet words beside the label: an account, "Nothing yet", "3 accounts". */
  meta?: ReactNode;
  /** One short line under the label, only where it changes what you'd do ("Allow Friday in System Settings"). */
  sub?: ReactNode;
  /** A 32px tile before the label: a tool's mark, a service's icon. */
  icon?: ReactNode;
  children?: ReactNode;
  setting?: string;
  htmlFor?: string;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  className?: string;
  /** The control under the label, full width (a list, a form). */
  stack?: boolean;
}) {
  const body = (
    <>
      {icon && (
        <span className="set-row-icon" aria-hidden>
          {icon}
        </span>
      )}
      <div className="set-row-text">
        <div className="set-row-label">
          {htmlFor ? <label htmlFor={htmlFor}>{typeof label === "string" ? <Marked text={label} /> : label}</label> : <span className="set-row-name">{typeof label === "string" ? <Marked text={label} /> : label}</span>}
          {help && <Help text={help} label={typeof label === "string" ? label : undefined} />}
          {meta && <span className="set-row-meta">{meta}</span>}
          {badge}
        </div>
        {sub && <div className="set-row-sub">{sub}</div>}
      </div>
      {children && <div className={stack ? "set-row-wide" : "set-row-ctl"}>{children}</div>}
    </>
  );
  const cls = ["set-row2", stack && "set-row-stack", className].filter(Boolean).join(" ");
  return onSubmit ? (
    <form
      className={cls}
      data-set-row=""
      data-setting={setting}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(e);
      }}
    >
      {body}
    </form>
  ) : (
    <div className={cls} data-set-row="" data-setting={setting}>
      {body}
    </div>
  );
}

/** A "?" beside a label: the longer explanation, on hover or focus, instead of grey text under it. */
export function Help({ text, label }: { text: ReactNode; label?: string }) {
  return (
    <Tooltip content={<span className="set-help-tip">{text}</span>} side="top" delay={150}>
      <button type="button" className="set-help" aria-label={label ? `About ${label}` : "More about this"}>
        <Icon name="help" size={14} />
      </button>
    </Tooltip>
  );
}

/** One status style for the whole of Settings: a tinted badge, the accent with a dot when it is connected or ready (Cobalt: green is only for done). */
export function Status({ tone = "neutral", children, title }: { tone?: "ok" | "warn" | "bad" | "info" | "neutral"; children: ReactNode; title?: string }) {
  return (
    <Badge tone={tone === "ok" ? "info" : tone === "warn" ? "warning" : tone === "bad" ? "danger" : tone === "info" ? "info" : "neutral"} dot={tone === "ok"} className="set-status" title={title}>
      {children}
    </Badge>
  );
}

/**
 * The rows most people never change, folded under "More" at the foot of a card, with how many there are. A native <details>, so
 * its rows are in the page (a search result's chevron opens it to reach one) and it folds without script.
 */
export function SetMore({ label = "More", count, children, open: startOpen }: { label?: ReactNode; count?: number; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const id = useId();
  return (
    <details className="set-more" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="set-more-sum" aria-controls={id}>
        <Icon name="chevronRight" size={14} className="set-more-chev" />
        <span>{label}</span>
        {count !== undefined && <span className="set-more-n">{count}</span>}
      </summary>
      <div className="set-more-in" id={id}>
        {children}
      </div>
    </details>
  );
}

/** A page's title, with a status beside it (Coding tools' "7 ready"). No line under it. */
export function PageTitle({ title, badge, titleRef }: { title: ReactNode; badge?: ReactNode; titleRef?: React.Ref<HTMLHeadingElement> }) {
  return (
    <header className="set-page-head">
      <h2 className="set-page-title" ref={titleRef} tabIndex={-1}>
        {title}
      </h2>
      {badge}
    </header>
  );
}

/**
 * A dialog opened from a row (Connect, Pair a phone, Add a computer, shortcuts): the app's own dialog, so the menus and pickers
 * inside it (ui.tsx floating) open over it and take presses, with Settings' look inside.
 */
export function SetDialog({ open, onOpenChange, title, sub, children, wide }: { open: boolean; onOpenChange: (open: boolean) => void; title: ReactNode; sub?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`set-dialog max-h-[min(860px,calc(100vh-48px))] overflow-y-auto ${wide ? "sm:max-w-[720px]" : "sm:max-w-[560px]"}`}>
        <DialogHeader>
          <DialogTitle className="text-[16px]">{title}</DialogTitle>
          {sub ? <DialogDescription className="text-[13px]">{sub}</DialogDescription> : null}
        </DialogHeader>
        <div className="settings-page set-page set-dialog-body">{children}</div>
      </DialogContent>
    </Modal>
  );
}

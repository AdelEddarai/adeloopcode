"use client";

import {
  Children,
  isValidElement,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

/*
 * Tool Call Card (Tree) – flat, compact delegation tree for AI tool execution.
 * Monochrome-first rows aligned on a hairline trunk and elbow connectors: each row has a compact
 * status node, a muted 13px tool glyph, concise action + target, optional inline telemetry,
 * duration, and chevron. Expanding a row anchors its details cleanly under its own node rail
 * with zero double-boxed nesting. ToolCallGroup folds a turn's calls into one crisp line.
 */

export type ToolCallStatus = "queued" | "running" | "success" | "error";

export type ToolCallCardProps = {
  /** Tool name or concise action verb – e.g. "Read" or "search_web" */
  name: string;
  /** Optional concise action label shown instead of mono tool name when provided */
  action?: ReactNode;
  /** Short human summary / target – e.g. "src/app.ts" or "npm test" */
  summary?: ReactNode;
  /** Optional right-aligned compact telemetry (e.g. "+12 −3", "14 passed") */
  meta?: ReactNode;
  /** Monochrome glyph – defaults to a wrench */
  icon?: ReactNode;
  status: ToolCallStatus;
  /** Arguments the tool was called with – objects are pretty-printed, JSON strings parsed */
  args?: unknown;
  /** What the tool returned – objects are pretty-printed, JSON strings parsed, other text shown as is */
  result?: unknown;
  /** Error message, shown when status is "error" */
  error?: string;
  /** When the call started (ms since epoch, e.g. Date.now()) – the live timer counts from here */
  startedAt?: number;
  /** Final duration in ms – otherwise measured while the card shows "running" */
  duration?: number;
  /** Start expanded (uncontrolled) */
  defaultOpen?: boolean;
  /** Expanded state (controlled) */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Opens the card when the call fails and closes it again on the next run, unless someone toggled it */
  openOnError?: boolean;
  /** Shows a Retry button next to the error */
  onRetry?: () => void;
  /** Height in px after which arguments and result are capped with a fade and "Show all" */
  maxCodeHeight?: number;
  className?: string;
  /** Rich call body (diff, terminal, test counts, file list) in place of raw arguments/result. */
  body?: ReactNode;
};

export type ToolCallGroupProps = {
  /** ToolCallCard elements – the group reads their name, icon, status and duration */
  children: ReactNode;
  /** Label once all calls are done – defaults to "Used 3 tools" */
  label?: string;
  /** Label while any call is running */
  runningLabel?: string;
  /** Total duration in ms – otherwise the sum of the cards' durations, or the time measured while running */
  duration?: number;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
};

/* ---------- Card ---------- */

function sameValue(x: unknown, y: unknown): boolean {
  if (Object.is(x, y)) return true;
  if (typeof x !== "object" || typeof y !== "object" || !x || !y) return false;
  try {
    const sx = JSON.stringify(x);
    const sy = JSON.stringify(y);
    return sx !== undefined && sx === sy && sx.length < 20000;
  } catch {
    return false;
  }
}
const iconKeyOf = (el: unknown): unknown => (isValidElement(el) ? (el.props as { k?: unknown }).k : el);

function sameCardProps(a: ToolCallCardProps, b: ToolCallCardProps): boolean {
  return (
    a.name === b.name &&
    a.action === b.action &&
    a.summary === b.summary &&
    a.meta === b.meta &&
    a.status === b.status &&
    a.startedAt === b.startedAt &&
    a.duration === b.duration &&
    a.error === b.error &&
    a.defaultOpen === b.defaultOpen &&
    a.open === b.open &&
    a.openOnError === b.openOnError &&
    a.maxCodeHeight === b.maxCodeHeight &&
    a.className === b.className &&
    iconKeyOf(a.icon) === iconKeyOf(b.icon) &&
    a.body === b.body &&
    a.onRetry === b.onRetry &&
    a.onOpenChange === b.onOpenChange &&
    sameValue(a.args, b.args) &&
    sameValue(a.result, b.result)
  );
}

function ToolCallCardInner({
  name,
  action,
  summary,
  meta,
  icon,
  status,
  args,
  result,
  error,
  startedAt,
  duration,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  openOnError = true,
  onRetry,
  maxCodeHeight = 220,
  className,
  body,
}: ToolCallCardProps) {
  const id = useId();
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next);
    onOpenChange?.(next);
  };

  // Open on failure, close again on the next run – only while nobody has toggled it by hand
  const [prevStatus, setPrevStatus] = useState(status);
  const [autoOpened, setAutoOpened] = useState(false);
  if (status !== prevStatus) {
    setPrevStatus(status);
    if (openProp === undefined && openOnError) {
      if (status === "error" && !openState) {
        setOpenState(true);
        setAutoOpened(true);
      } else if (prevStatus === "error" && autoOpened) {
        setOpenState(false);
        setAutoOpened(false);
      }
    }
  }

  const measured = useStopwatch(status === "running", startedAt, false);
  const ms = status === "running" ? (measured ?? 0) : (duration ?? measured);

  const cmdRaw = !body && args && typeof args === "object" ? (args as { command?: unknown }).command : undefined;
  const cmd = typeof cmdRaw === "string" && cmdRaw.trim() ? cmdRaw : null;
  const cmdOut = useMemo(() => {
    if (!cmd || result === undefined) return "";
    const { text } = toText(result);
    const clean = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
    return clean.length > 8000 ? `… ${clean.slice(-8000)}` : clean;
  }, [cmd, result]);

  const hasBody = !!(
    body ||
    cmd ||
    status === "error" ||
    status === "running" ||
    args !== undefined ||
    result !== undefined
  );

  const announce =
    status === "queued"
      ? `${name} queued`
      : status === "running"
        ? `${name} running`
        : status === "success"
          ? `${name} finished`
          : `${name} failed${error ? `: ${error}` : ""}`;

  return (
    <div
      className={["ui-tclc", className].filter(Boolean).join(" ")}
      data-status={status}
      data-open={open || undefined}
      data-rich={body ? "1" : undefined}
    >
      <style href="ui-tool-call-clean" precedence="default">
        {css}
      </style>
      <span className="ui-tclc-sr" role="status" aria-live="polite">
        {announce}
      </span>

      <button
        type="button"
        className="ui-tclc__head"
        disabled={!hasBody}
        aria-expanded={hasBody ? open : undefined}
        aria-controls={`${id}-body`}
        onClick={() => {
          if (!hasBody) return;
          setAutoOpened(false);
          setOpen(!open);
        }}
      >
        <span className="ui-tclc__node" data-status={status} aria-hidden="true">
          {status === "queued" && <span className="ui-tclc__ring" />}
          {status === "running" && <span className="ui-tclc__spin" />}
          {status === "success" && (
            <svg className="ui-tclc__disc is-ok" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M5.2 8.3 7.2 10.2 10.9 6" pathLength={1} />
            </svg>
          )}
          {status === "error" && (
            <svg className="ui-tclc__disc is-err" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" />
            </svg>
          )}
        </span>
        <span className="ui-tclc__icon" aria-hidden="true">
          {icon ?? <WrenchIcon />}
        </span>
        <span className="ui-tclc__main">
          {action !== undefined ? (
            <span className="ui-tclc__action">{action}</span>
          ) : (
            <code className="ui-tclc__name" title={name}>
              {name}
            </code>
          )}
          {summary != null && (
            <span className="ui-tclc__summary" dir="auto" title={typeof summary === "string" ? summary : undefined}>
              {summary}
            </span>
          )}
        </span>
        {meta != null && <span className="ui-tclc__meta">{meta}</span>}
        {(status === "error" || ms != null) && (
          <span className="ui-tclc__time" key={status}>
            {status === "error" ? "Failed" : ms != null ? formatMs(ms, status === "running") : null}
          </span>
        )}
        {hasBody && <Chevron />}
      </button>

      <div className="ui-tclc__body" id={`${id}-body`} inert={!open}>
        <div className="ui-tclc__clip">
          <div className={`ui-tclc__sections${body ? " is-flat" : ""}`}>
            {status === "error" && !body && (
              <div className="ui-tclc__error">
                <ErrorIcon />
                <p className="ui-tclc__error-text" dir="auto">{error ?? "The tool call failed."}</p>
                {onRetry && (
                  <button type="button" className="ui-tclc__retry" onClick={onRetry}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.77" />
                      <path d="M2.5 2.5v2.75h2.75" />
                    </svg>
                    Retry
                  </button>
                )}
              </div>
            )}
            {body && <div className="ui-tclc__rich">{body}</div>}
            {!body && cmd ? (
              <div className="ui-tclc__term">
                <div className="ui-tclc__term-cmd">
                  <span aria-hidden="true">$</span>
                  <span>{cmd}</span>
                </div>
                {cmdOut ? <pre className="ui-tclc__term-out">{cmdOut}</pre> : <p className="ui-tclc__term-wait">{status === "running" ? "Running…" : "No output"}</p>}
              </div>
            ) : (
              <>
                {!body && args !== undefined && <CodeSection label="Arguments" value={args} cap={maxCodeHeight} />}
                {body ? null : result !== undefined ? (
                  <CodeSection label="Result" value={result} cap={maxCodeHeight} />
                ) : status === "running" ? (
                  <div className="ui-tclc__section">
                    <div className="ui-tclc__section-head">
                      <span className="ui-tclc__label">Result</span>
                    </div>
                    <p className="ui-tclc__pending">Waiting for result…</p>
                  </div>
                ) : null}
              </>
            )}
            {!body && args === undefined && result === undefined && status === "success" && (
              <p className="ui-tclc__pending">No arguments or result.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Memoised on value (see sameCardProps): a feed re-render on each new event then redraws only the rows that changed. */
export const ToolCallCard = memo(ToolCallCardInner, sameCardProps);

/* ---------- Group ---------- */

export function ToolCallGroup({
  children,
  label,
  runningLabel = "Using tools…",
  duration,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  className,
}: ToolCallGroupProps) {
  const id = useId();
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;

  const calls = Children.toArray(children)
    .filter(isValidElement)
    .map((c) => (c as ReactElement<Partial<ToolCallCardProps>>).props);
  const running = calls.some((c) => c.status === "running");
  const failed = calls.filter((c) => c.status === "error").length;

  const since = calls.reduce<number | undefined>(
    (min, c) => (c.status === "running" && c.startedAt != null && (min == null || c.startedAt < min) ? c.startedAt : min),
    undefined,
  );
  const measured = useStopwatch(running, since, true);
  const sum = calls.length && calls.every((c) => c.duration != null) ? calls.reduce((t, c) => t + (c.duration ?? 0), 0) : null;
  const ms = running ? measured : (duration ?? sum ?? measured);

  const count = `Used ${calls.length.toLocaleString("en-US")} ${calls.length === 1 ? "tool" : "tools"}`;
  const title = running ? runningLabel : (label ?? count);

  return (
    <div
      className={["ui-tclc-group", className].filter(Boolean).join(" ")}
      data-running={running || undefined}
      data-failed={failed > 0 || undefined}
      data-open={open || undefined}
    >
      <style href="ui-tool-call-clean" precedence="default">
        {css}
      </style>
      <span className="ui-tclc-sr" role="status" aria-live="polite">
        {running ? runningLabel : `${count}${failed ? `, ${failed} failed` : ""}`}
      </span>

      <button
        type="button"
        className="ui-tclc-group__head"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onClick={() => {
          if (openProp === undefined) setOpenState(!open);
          onOpenChange?.(!open);
        }}
      >
        <span className="ui-tclc-group__mark" aria-hidden="true">
          <Chevron className="ui-tclc-group__chev" />
        </span>
        {running && <span className="ui-tclc__spin ui-tclc-group__spin" aria-hidden="true" />}
        <span className="ui-tclc-group__title" key={running ? "busy" : "done"}>
          <span className={running ? "ui-tclc-group__label ui-tclc__shine" : "ui-tclc-group__label"} data-text={title}>
            {title}
          </span>
          {!running && failed > 0 && <span className="ui-tclc-group__failed">· {failed} failed</span>}
        </span>
        {ms != null && <span className="ui-tclc-group__time">{formatMs(ms, running)}</span>}
      </button>

      <div className="ui-tclc__body" id={`${id}-list`} inert={!open}>
        <div className="ui-tclc__clip">
          <div className="ui-tclc-group__list">{children}</div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Pieces ---------- */

const OPEN_MAX = 640;

function CodeSection({ label, value, cap }: { label: string; value: unknown; cap: number }) {
  const { text, json } = useMemo(() => toText(value), [value]);
  const pre = useRef<HTMLPreElement>(null);
  const [full, setFull] = useState(false);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const el = pre.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => setHeight(el.scrollHeight > cap + 24 ? Math.min(el.scrollHeight, OPEN_MAX + 1) : 0));
    ro.observe(inner);
    return () => ro.disconnect();
  }, [text, cap]);

  const capped = height > cap + 24;

  return (
    <div className="ui-tclc__section">
      <div className="ui-tclc__section-head">
        <span className="ui-tclc__label">{label}</span>
        <CopyButton text={text} label={label.toLowerCase()} />
      </div>
      <pre
        ref={pre}
        className="ui-tclc__code"
        data-capped={(capped && !full) || undefined}
        data-scroll={(capped && full && height > OPEN_MAX) || undefined}
        style={capped ? { maxHeight: full ? Math.min(height, OPEN_MAX) : cap } : undefined}
      >
        <code>{json && text.length <= 4000 ? highlight(text) : text}</code>
      </pre>
      {capped && (
        <button type="button" className="ui-tclc__more" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <button
      type="button"
      className="ui-tclc__copy"
      data-copied={copied || undefined}
      aria-label={copied ? "Copied" : `Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
      onClick={() => copyText(text).then((ok) => ok && setCopied(true))}
    >
      <svg className="ui-tclc__copy-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="5.5" y="5.5" width="8.5" height="8.5" rx="2" />
        <path d="M10.5 3.75v-.25A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h.25" />
      </svg>
      <svg className="ui-tclc__copy-done" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength={1} />
      </svg>
    </button>
  );
}

function ErrorIcon() {
  return (
    <svg className="ui-tclc__err" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" />
      <path d="M8 4.9v3.5M8 10.9v.1" />
    </svg>
  );
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg className={className ? `ui-tclc__chevron ${className}` : "ui-tclc__chevron"} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M4.25 2.75 7.5 6 4.25 9.25" />
    </svg>
  );
}

function WrenchIcon() {
  return (
    <svg viewBox="0 0 16 16">
      <path d="M10.2 2.4a3.5 3.5 0 0 0-4.3 4.6L2.6 10.3a1.4 1.4 0 0 0 2 2L7.9 9a3.5 3.5 0 0 0 4.6-4.3l-2 2-1.6-.4-.4-1.6 1.7-2.3Z" />
    </svg>
  );
}

/* ---------- Helpers ---------- */

const tickers = new Set<() => void>();
let tickerTimer: number | null = null;
function everyTick(fn: () => void): () => void {
  tickers.add(fn);
  if (tickerTimer === null) tickerTimer = window.setInterval(() => tickers.forEach((f) => f()), 250);
  return () => {
    tickers.delete(fn);
    if (!tickers.size && tickerTimer !== null) {
      window.clearInterval(tickerTimer);
      tickerTimer = null;
    }
  };
}

function useStopwatch(running: boolean, startedAt: number | undefined, accumulate: boolean) {
  const start = useRef<number | null>(null);
  const base = useRef(0);
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    if (!running) {
      if (start.current !== null) {
        base.current += Date.now() - start.current;
        start.current = null;
        setMs(base.current);
      }
      return;
    }
    if (!accumulate) base.current = 0;
    start.current = startedAt ?? Date.now();
    const tick = () => setMs(base.current + Date.now() - (start.current ?? Date.now()));
    tick();
    return everyTick(tick);
  }, [running, startedAt, accumulate]);
  return ms;
}

function formatMs(ms: number, live: boolean) {
  if (!live && ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (live && ms < 60_000) return `${Math.floor(ms / 1000)}s`;
  if (ms < 60_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`;
  const s = Math.floor(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(s / 3600);
  if (h < 24) return `${h}h ${String(Math.floor(s / 60) % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function toText(value: unknown): { text: string; json: boolean } {
  if (typeof value === "string") {
    const t = value.trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        return { text: JSON.stringify(JSON.parse(t), null, 2), json: true };
      } catch {
        /* plain text */
      }
    }
    return { text: value, json: false };
  }
  try {
    const s = JSON.stringify(value, null, 2);
    return s === undefined ? { text: String(value), json: false } : { text: s, json: true };
  } catch {
    return { text: String(value), json: false };
  }
}

const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = new RegExp(TOKEN.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      out.push(
        <span key={m.index} className="ui-tclc__t-key">
          {m[1]}
        </span>,
        m[2],
      );
    } else {
      const kind = m[1] ? "str" : /^[tfn]/.test(m[0]) ? "lit" : "num";
      out.push(
        <span key={m.index} className={`ui-tclc__t-${kind}`}>
          {m[0]}
        </span>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

const css = /* css */ `
.ui-tclc,
.ui-tclc-group {
  --ui-tclc-card: var(--aui-surface, #ffffff);
  --ui-tclc-strong: var(--aui-ink, rgba(0, 0, 0, 0.9));
  --ui-tclc-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --ui-tclc-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ui-tclc-muted: var(--aui-muted, rgba(0, 0, 0, 0.48));
  --ui-tclc-faint: var(--aui-placeholder, rgba(0, 0, 0, 0.36));
  --ui-tclc-icon: var(--aui-muted, rgba(0, 0, 0, 0.52));
  --ui-tclc-line: var(--aui-border-strong, rgba(0, 0, 0, 0.12));
  --ui-tclc-wash: var(--aui-subtle, rgba(0, 0, 0, 0.04));
  --ui-tclc-code: var(--aui-code, #f5f5f3);
  --ui-tclc-cut: var(--bg, var(--aui-surface, #ffffff));
  --ui-tclc-accent: var(--aui-blue, #2563eb);
  --ui-tclc-flow: color-mix(in srgb, var(--ui-tclc-accent) 45%, var(--ui-tclc-line));
  --ui-tclc-ok: var(--aui-success, #137337);
  --ui-tclc-red: var(--aui-red, #c62828);
  --ui-tclc-badflow: color-mix(in srgb, var(--ui-tclc-red) 50%, var(--ui-tclc-line));
  --ui-tclc-red-bg: var(--aui-danger-soft, rgba(198, 40, 40, 0.08));
  --ui-tclc-key: var(--ui-tclc-ink);
  --ui-tclc-str: var(--aui-cyan, #0f766e);
  --ui-tclc-num: var(--aui-warning, #9a5507);
  --ui-tclc-lit: var(--aui-purple, #7c5cd6);
  --ui-tclc-focus: var(--aui-focus, rgba(37, 99, 235, 0.55));
  --ui-tclc-ease: var(--aui-ease, cubic-bezier(0.2, 0.8, 0.2, 1));
  --ui-tclc-mono: var(--aui-font-mono, ui-monospace, "SF Mono", Menlo, monospace);
  box-sizing: border-box;
  min-width: 0;
  color: var(--ui-tclc-ink);
  font-family: var(--aui-font, "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 12.5px;
  line-height: 18px;
  -webkit-font-smoothing: antialiased;
}
:where(.dark, [data-theme="dark"]) .ui-tclc,
:where(.dark, [data-theme="dark"]) .ui-tclc-group {
  --ui-tclc-card: var(--aui-surface, #1f1f1f);
  --ui-tclc-strong: var(--aui-ink, #ededed);
  --ui-tclc-ink: var(--aui-ink, #ededed);
  --ui-tclc-text: var(--aui-muted, #929292);
  --ui-tclc-muted: var(--aui-muted, #929292);
  --ui-tclc-faint: var(--aui-placeholder, #6e6e73);
  --ui-tclc-icon: var(--aui-muted, #929292);
  --ui-tclc-line: var(--aui-border-strong, rgba(255, 255, 255, 0.12));
  --ui-tclc-wash: var(--aui-subtle, rgba(255, 255, 255, 0.05));
  --ui-tclc-code: var(--aui-code, #161616);
  --ui-tclc-cut: var(--bg, #191919);
  --ui-tclc-accent: var(--aui-blue, #6b9bf5);
  --ui-tclc-ok: var(--aui-success, #3fb67b);
  --ui-tclc-red: var(--aui-red, #ef5b5b);
  --ui-tclc-red-bg: var(--aui-danger-soft, rgba(239, 91, 91, 0.12));
  --ui-tclc-str: var(--aui-cyan, #43d1c2);
  --ui-tclc-num: var(--aui-warning, #f2b453);
  --ui-tclc-lit: var(--aui-purple, #a58bf0);
}
.ui-tclc *,
.ui-tclc-group * { box-sizing: border-box; }

.ui-tclc,
.ui-tclc-group { position: relative; }

.ui-tclc-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ---------- Tree Connectors (pixel-locked to 26px group head & 25px child rows) ---------- */
/* Group trunk starts directly below the 14px left chevron (center at x = 10px) when open. */
.ui-tclc-group[data-open] > .ui-tclc-group__head::after {
  content: "";
  position: absolute;
  left: 10px;
  top: 20px;
  bottom: 0;
  width: 1px;
  background: var(--ui-tclc-line);
  pointer-events: none;
}

.ui-tclc-group__list {
  display: grid;
  gap: 0;
  padding-left: 20px;
}

/* Child trunk continues for all non-last siblings; stops cleanly at the last sibling's elbow. */
.ui-tclc-group__list > * {
  position: relative;
  min-width: 0;
}
.ui-tclc-group__list > :not(:last-child)::before {
  content: "";
  position: absolute;
  left: -10px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--ui-tclc-line);
  pointer-events: none;
}
/* Curved branch elbow from trunk (x = -10px) into row center (y = 12.5px) touching the node (x = 2px). */
.ui-tclc-group__list > *::after {
  content: "";
  position: absolute;
  left: -10px;
  top: 0;
  width: 12px;
  height: 13px;
  border-left: 1px solid var(--ui-tclc-line);
  border-bottom: 1px solid var(--ui-tclc-line);
  border-bottom-left-radius: 5px;
  pointer-events: none;
}
.ui-tclc-group__list > .ui-tclc[data-status="running"]::after { border-color: var(--ui-tclc-flow); }
.ui-tclc-group__list > .ui-tclc[data-status="error"]::after { border-color: var(--ui-tclc-badflow); }

/* Expanded card body connects directly under its own node (center at x = 9px). */
.ui-tclc[data-open] > .ui-tclc__body > .ui-tclc__clip {
  position: relative;
}
.ui-tclc[data-open] > .ui-tclc__body > .ui-tclc__clip::before {
  content: "";
  position: absolute;
  left: 9px;
  top: 0;
  bottom: 8px;
  width: 1px;
  background: var(--ui-tclc-line);
  pointer-events: none;
}

/* ---------- Group Header ---------- */
.ui-tclc-group__head {
  all: unset;
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 26px;
  padding: 2px 6px 2px 3px;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.ui-tclc-group__mark {
  display: grid;
  place-items: center;
  flex: none;
  width: 14px;
  height: 14px;
}
.ui-tclc-group__chev {
  transition: transform 160ms var(--ui-tclc-ease), stroke 120ms ease;
}
.ui-tclc-group[data-open] > .ui-tclc-group__head .ui-tclc-group__chev {
  transform: rotate(90deg);
}
.ui-tclc-group__spin {
  width: 11px !important;
  height: 11px !important;
  flex: none;
}
.ui-tclc-group__title {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  overflow: hidden;
  white-space: nowrap;
}
.ui-tclc-group__label {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ui-tclc-text);
  transition: color 120ms ease;
}
.ui-tclc-group[data-running] .ui-tclc-group__label,
.ui-tclc-group[data-open] .ui-tclc-group__label,
.ui-tclc-group__head:hover .ui-tclc-group__label {
  color: var(--ui-tclc-ink);
}
.ui-tclc-group__failed {
  flex: none;
  color: var(--ui-tclc-red);
  font-size: 11.5px;
  font-weight: 500;
}
.ui-tclc-group__time {
  flex: none;
  margin-left: auto;
  color: var(--ui-tclc-faint);
  font-family: var(--ui-tclc-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* ---------- Row Header ---------- */
.ui-tclc__head {
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 25px;
  padding: 2px 6px 2px 2px;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 120ms ease;
}
.ui-tclc__head:disabled { cursor: default; }
.ui-tclc[data-open] > .ui-tclc__head {
  background: var(--ui-tclc-wash);
}
.ui-tclc__head:focus-visible,
.ui-tclc-group__head:focus-visible,
.ui-tclc__copy:focus-visible,
.ui-tclc__more:focus-visible,
.ui-tclc__retry:focus-visible {
  outline: 2px solid var(--ui-tclc-focus);
  outline-offset: -1px;
}
@media (hover: hover) {
  .ui-tclc__head:not(:disabled):hover,
  .ui-tclc-group__head:hover { background: var(--ui-tclc-wash); }
  .ui-tclc__head:hover .ui-tclc__chevron,
  .ui-tclc-group__head:hover .ui-tclc__chevron { stroke: var(--ui-tclc-ink); }
  .ui-tclc__head:hover .ui-tclc__icon,
  .ui-tclc[data-open] > .ui-tclc__head .ui-tclc__icon { color: var(--ui-tclc-ink); }
  .ui-tclc__copy:hover { background: var(--ui-tclc-wash); color: var(--ui-tclc-ink); }
  .ui-tclc__more:hover { color: var(--ui-tclc-ink); }
  .ui-tclc__retry:hover { background: var(--ui-tclc-wash); }
}

/* Status node (14x14 centered at x = 9px) */
.ui-tclc__node {
  position: relative;
  z-index: 1;
  flex: none;
  width: 14px;
  height: 14px;
  display: grid;
  place-items: center;
}
.ui-tclc__ring {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ui-tclc-cut);
  box-shadow: inset 0 0 0 1.5px var(--ui-tclc-faint);
}
.ui-tclc__spin {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--ui-tclc-accent) 24%, var(--ui-tclc-cut));
  border-top-color: var(--ui-tclc-accent);
  background: var(--ui-tclc-cut);
  animation: ui-tclc-rot 0.75s linear infinite;
}
@keyframes ui-tclc-rot { to { transform: rotate(360deg); } }
.ui-tclc__disc {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--ui-tclc-cut);
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ui-tclc__disc.is-ok circle { fill: color-mix(in srgb, var(--ui-tclc-ok) 16%, var(--ui-tclc-cut)); }
.ui-tclc__disc.is-ok path {
  stroke: var(--ui-tclc-ok);
  stroke-width: 1.7;
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: ui-tclc-draw 240ms var(--ui-tclc-ease) forwards;
}
.ui-tclc__disc.is-err circle { fill: color-mix(in srgb, var(--ui-tclc-red) 18%, var(--ui-tclc-cut)); }
.ui-tclc__disc.is-err path { stroke: var(--ui-tclc-red); stroke-width: 1.7; }
@keyframes ui-tclc-draw { to { stroke-dashoffset: 0; } }

/* Monochrome 13px tool glyph (no candy background tile) */
.ui-tclc__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--ui-tclc-icon);
  transition: color 120ms ease;
}
.ui-tclc__icon > svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ui-tclc[data-status="error"] .ui-tclc__icon { color: var(--ui-tclc-red); }

.ui-tclc__main {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex: 1 1 0;
  min-width: 0;
}
.ui-tclc__action {
  flex: none;
  color: var(--ui-tclc-ink);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
}
.ui-tclc[data-status="queued"] .ui-tclc__action,
.ui-tclc[data-status="queued"] .ui-tclc__name {
  color: var(--ui-tclc-faint);
}
.ui-tclc[data-status="error"] .ui-tclc__action {
  color: var(--ui-tclc-red);
}
.ui-tclc__name {
  flex: 0 1 auto;
  max-width: 45%;
  overflow: hidden;
  color: var(--ui-tclc-strong);
  font-family: var(--ui-tclc-mono);
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ui-tclc__summary {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  color: var(--ui-tclc-text);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ui-tclc[data-status="running"] .ui-tclc__summary,
.ui-tclc__shine {
  background: linear-gradient(90deg, var(--ui-tclc-text) 0%, var(--ui-tclc-text) 35%, var(--ui-tclc-ink) 50%, var(--ui-tclc-text) 65%, var(--ui-tclc-text) 100%) 0 0 / 260% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
  animation: ui-tclc-shim 1.9s linear infinite;
}
@keyframes ui-tclc-shim { to { background-position: -260% 0; } }

.ui-tclc__meta {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-tclc-text);
  font-family: var(--ui-tclc-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ui-tclc__time {
  flex: none;
  color: var(--ui-tclc-faint);
  font-family: var(--ui-tclc-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ui-tclc[data-status="error"] .ui-tclc__time { color: var(--ui-tclc-red); font-weight: 500; }

.ui-tclc__chevron {
  flex: none;
  width: 11px;
  height: 11px;
  fill: none;
  stroke: var(--ui-tclc-faint);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 160ms var(--ui-tclc-ease), stroke 120ms ease;
}
.ui-tclc[data-open] > .ui-tclc__head .ui-tclc__chevron { transform: rotate(90deg); }

/* ---------- Body ---------- */
.ui-tclc__body {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 180ms var(--ui-tclc-ease), opacity 140ms ease;
}
.ui-tclc[data-open] > .ui-tclc__body,
.ui-tclc-group[data-open] > .ui-tclc__body {
  grid-template-rows: 1fr;
  opacity: 1;
}
.ui-tclc__clip { min-height: 0; overflow: hidden; }

.ui-tclc__sections {
  display: grid;
  gap: 8px;
  margin: 2px 0 6px 20px;
  padding: 8px 10px;
  border: 1px solid var(--ui-tclc-line);
  border-radius: 6px;
  background: var(--ui-tclc-code);
}
.ui-tclc__sections.is-flat {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.ui-tclc__section { display: grid; gap: 4px; min-width: 0; }
.ui-tclc__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 20px;
}
.ui-tclc__label {
  color: var(--ui-tclc-muted);
  font-size: 10.5px;
  line-height: 14px;
  font-weight: 500;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}
.ui-tclc__pending { margin: 0; color: var(--ui-tclc-muted); font-size: 12px; line-height: 16px; }
.ui-tclc__rich { min-width: 0; }

.ui-tclc__copy {
  all: unset;
  position: relative;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  border: 1px solid var(--ui-tclc-line);
  color: var(--ui-tclc-icon);
  cursor: pointer;
}
.ui-tclc__copy svg {
  position: absolute;
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: opacity 140ms ease;
}
.ui-tclc__copy-icon rect { fill: currentColor; stroke: none; }
.ui-tclc__copy-done { opacity: 0; stroke-width: 1.7; }
.ui-tclc__copy[data-copied] { color: var(--ui-tclc-ok); }
.ui-tclc__copy[data-copied] .ui-tclc__copy-icon { opacity: 0; }
.ui-tclc__copy[data-copied] .ui-tclc__copy-done { opacity: 1; }

.ui-tclc__more {
  all: unset;
  cursor: pointer;
  justify-self: start;
  color: var(--ui-tclc-text);
  font-size: 11.5px;
  padding: 2px 0;
}
.ui-tclc__more:focus-visible { outline: 2px solid var(--ui-tclc-focus); outline-offset: 1px; }

.ui-tclc__code {
  position: relative;
  margin: 0;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--ui-tclc-ink);
  font-family: var(--ui-tclc-mono);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ui-tclc__code[data-capped] { overflow: hidden; }
.ui-tclc__code[data-scroll] { overflow: auto; }
.ui-tclc__t-key { color: var(--ui-tclc-key); font-weight: 500; }
.ui-tclc__t-str { color: var(--ui-tclc-str); }
.ui-tclc__t-num { color: var(--ui-tclc-num); }
.ui-tclc__t-lit { color: var(--ui-tclc-lit); }

.ui-tclc__error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 9px;
  border-left: 2px solid var(--ui-tclc-red);
  border-radius: 0 4px 4px 0;
  background: var(--ui-tclc-red-bg);
  font-size: 12px;
}
.ui-tclc__error .ui-tclc__err { flex: none; width: 13px; height: 13px; margin-top: 2px; fill: none; stroke-linecap: round; }
.ui-tclc__error .ui-tclc__err circle { stroke: var(--ui-tclc-red); stroke-width: 1.5; }
.ui-tclc__error .ui-tclc__err path { stroke: var(--ui-tclc-red); stroke-width: 1.6; }
.ui-tclc__error-text { margin: 0; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ui-tclc__retry {
  all: unset;
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--ui-tclc-line);
  border-radius: 5px;
  background: transparent;
  color: var(--ui-tclc-ink);
  font-size: 11.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.ui-tclc__retry svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

.ui-tclc__term { overflow: hidden; border: 1px solid var(--ui-tclc-line); border-radius: 6px; background: #101418; }
.ui-tclc[data-status="error"] .ui-tclc__term { border-color: var(--ui-tclc-badflow); }
.ui-tclc__term-cmd {
  display: flex;
  gap: 7px;
  align-items: baseline;
  padding: 6px 9px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
  color: #f2f5f9;
  font-family: var(--ui-tclc-mono);
  font-size: 11.5px;
  font-weight: 500;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ui-tclc__term-cmd > span:first-child { color: #7ee787; user-select: none; flex: none; }
.ui-tclc[data-status="error"] .ui-tclc__term-cmd { background: color-mix(in srgb, var(--ui-tclc-red) 12%, transparent); }
.ui-tclc__term-out {
  max-height: 220px;
  margin: 0;
  padding: 7px 9px;
  overflow: auto;
  color: #c9d4e3;
  font-family: var(--ui-tclc-mono);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ui-tclc__term-wait { margin: 0; padding: 7px 9px; color: #8b98ab; font-size: 11.5px; }

@media (prefers-reduced-motion: reduce) {
  .ui-tclc *,
  .ui-tclc-group * { animation: none !important; transition: none !important; }
  .ui-tclc__disc.is-ok path { stroke-dashoffset: 0; }
}
`;

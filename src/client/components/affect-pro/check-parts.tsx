// The small parts the Check panel's Pro rebuilds share (check-panel v2, 2026-12-06): the one mark every state uses, a log with its
// bad lines marked, and a file reference. Styles: check-panel.css (cp-*). Grey for passed (no green), red only for failed, amber only
// for needs-you; hollow for what didn't run.
import type { ReactNode } from "react";
import { Icon } from "../../icons.js";
import { failLine } from "../../../test-failures.js";

export type Tone = "ok" | "bad" | "need" | "none" | "live";

/** A round mark: grey tick, red cross, amber bang, a hollow ring for nothing, a spinner for under way. */
export function Mark({ t, big, label }: { t: Tone; big?: boolean; label?: string }) {
  return (
    <span className={`cp-mk ${t}${big ? " big" : ""}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {t === "ok" && <Icon name="check" size={big ? 15 : 10} strokeWidth={3} />}
      {t === "bad" && <Icon name="x" size={big ? 15 : 10} strokeWidth={3} />}
      {t === "need" && <b>!</b>}
      {t === "live" && <span className="cp-spin" />}
    </span>
  );
}

export type LogLine = { s: string; k?: "bad" | "key" | "mu" };

/** Lines from a text, the ones that say something failed marked red. */
export const linesOf = (text: string, n = 12): LogLine[] =>
  text
    .replace(/\s+$/, "")
    .split(/\r?\n/)
    .slice(-n)
    .map((s) => ({ s, ...(failLine(s) ? { k: "bad" as const } : {}) }));

/** The last lines of something, marked; "Show all N lines" under them when there are more. */
export function Log({ lines, more, onMore }: { lines: LogLine[]; more?: string | undefined; onMore?: (() => void) | undefined }) {
  if (!lines.length) return null;
  return (
    <div className="cp-lg">
      <pre>
        {lines.map((l, i) => (
          <span key={i} className={`cp-lg-l ${l.k ?? ""}`}>
            {l.s || " "}
            {"\n"}
          </span>
        ))}
      </pre>
      {more && onMore && (
        <button className="cp-lg-more" type="button" onClick={onMore}>
          {more}
        </button>
      )}
    </div>
  );
}

/** A path with its folder quiet and its name plain, the line after it; the whole path on hover. */
export function FileRef({ path, line, onOpen }: { path: string; line?: number | undefined; onOpen?: (() => void) | undefined }) {
  const p = path.replace(/\\/g, "/");
  const i = p.lastIndexOf("/");
  const body = (
    <>
      <Icon name="file" size={12} />
      <span className="cp-fr-d">{p.slice(0, i + 1)}</span>
      <b>{p.slice(i + 1)}</b>
      {line ? <span className="cp-fr-l">:{line}</span> : null}
    </>
  );
  return onOpen ? (
    <button type="button" className="cp-fr" title={p + (line ? `:${line}` : "")} aria-label={`Open ${p}${line ? ` at line ${line}` : ""}`} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <span className="cp-fr" title={p + (line ? `:${line}` : "")}>
      {body}
    </span>
  );
}

/** A quiet link-like button. */
export const LinkButton = ({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) => (
  <button type="button" className="cp-lnk" onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

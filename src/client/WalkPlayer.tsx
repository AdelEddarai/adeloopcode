/**
 * A web walk's evidence (spec 19 mock, frames 2, 3 and 6; walk.ts): the video in a browser's frame with its address, the step timeline
 * under it (a segment a step, green, red or dim, pressed to seek), Desktop and Phone, the steps as rows that follow the video, and a
 * facts line. A failed walk opens paused on the moment it broke: the still of that frame, its ring and caption drawn on, "Paused at
 * 0:24", then what was expected and what showed, with the console and network lines nearest it.
 *
 * Friday's own player in the kit's style (components/affect: Segmented Control, Tooltip), in the app's tokens so both themes follow.
 * Used by the check line (EvidenceCard.tsx) and, larger, by the Check panel (VerifyPane.tsx).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { fileUrl } from "./api.js";
import { Icon } from "./icons.js";
import { SegmentedControl } from "./components/affect/segmented-control.js";
import { Tooltip } from "./components/affect/tooltip.js";
import { clock, consoleText, failedStep, nearFailure, networkText, walkFacts } from "../walk-read.js";
import type { WalkResult, WalkStepResult, WalkWidth } from "../walk.js";
import "./walk.css";

/** A step's mark, as the check's rows draw them. */
export function StepMark({ s }: { s: Pick<WalkStepResult, "state"> }) {
  if (s.state === "skipped") return <span className="vf-mark wait" aria-label="Skipped" />;
  return (
    <span className={`vf-mark ${s.state === "ok" ? "ok" : "bad"}`} aria-hidden="true">
      <Icon name={s.state === "ok" ? "check" : "x"} size={10} />
    </span>
  );
}

const Monitor = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
    <rect x="1.75" y="2.5" width="12.5" height="8.5" rx="1.5" />
    <path d="M6 13.75h4M8 11v2.75" />
  </svg>
);

/** The steps of a walk, in time: where each begins, and where the video ends. */
function spans(w: WalkResult): { s: WalkStepResult; from: number; to: number }[] {
  const end = Math.max(w.durationMs, 1);
  const shown = w.steps.filter((s) => s.state !== "skipped");
  return w.steps.map((s) => {
    const i = shown.indexOf(s);
    const next = i >= 0 ? shown[i + 1] : undefined;
    return { s, from: s.state === "skipped" ? end : s.atMs, to: s.state === "skipped" ? end : (next?.atMs ?? end) };
  });
}

export function WalkPlayer({ sid, invite, walks, big, facts, onOpen, onStep, seek: seekTo, width: startWidth }: {
  sid: string;
  invite: string;
  walks: readonly WalkResult[];
  /** The panel's: larger, no step rows (the panel lists them down its side). */
  big?: boolean;
  /** Facts that lead the line under the steps ("46 tests pass"). */
  facts?: string[];
  /** The expand button: the Check panel. */
  onOpen?: () => void;
  /** The step now under the playhead, for the panel's list. */
  onStep?: (n: number, width: WalkWidth) => void;
  /** Seek here, asked from outside (the panel's step list); `at` tells one ask from the next. */
  seek?: { ms: number; at: number } | undefined;
  /** The width to show first. */
  width?: WalkWidth | undefined;
}) {
  const walked = walks.filter((w) => w.ok !== null && w.video);
  const failedOne = walked.find((w) => w.ok === false);
  const [width, setWidth] = useState<WalkWidth>(startWidth ?? failedOne?.width ?? walked[0]?.width ?? "desktop");
  const w = walked.find((x) => x.width === width) ?? walked[0];
  const video = useRef<HTMLVideoElement>(null);
  const fail = w ? failedStep(w) : undefined;
  const pausedAt = fail ? Math.min(w!.durationMs, fail.atMs + 400) : null;
  const [t, setT] = useState(pausedAt ?? 0);
  const [playing, setPlaying] = useState(false);
  // A failed walk shows its still until it is played: the frame it broke on, ring and caption on.
  const [still, setStill] = useState(!!(fail && w?.frame));
  useEffect(() => {
    setStill(!!(fail && w?.frame));
    setT(pausedAt ?? 0);
    setPlaying(false);
  }, [w?.video]); // eslint-disable-line react-hooks/exhaustive-deps
  function seek(ms: number) {
    setStill(false);
    setT(ms);
    const v = video.current;
    if (v) v.currentTime = ms / 1000;
  }
  const parts = useMemo(() => (w ? spans(w) : []), [w]);
  const now = parts.findLast((p) => p.s.state !== "skipped" && t >= p.from)?.s;
  useEffect(() => {
    if (now && w) onStep?.(now.n, w.width);
  }, [now?.n, w?.width]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (seekTo) seek(seekTo.ms);
  }, [seekTo?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w) return null;
  const dur = Math.max(w.durationMs, 1);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    setStill(false);
    if (v.paused) {
      if (v.ended || v.currentTime * 1000 >= dur - 50) v.currentTime = 0;
      void v.play().catch(() => {});
    } else v.pause();
  };
  const phone = walks.find((x) => x.width === "phone");
  const src = (id: string) => fileUrl(sid, invite, id);
  const near = w.ok === false ? nearFailure(w) : {};
  const lines = [...(facts ?? []), ...walkFacts(walks), ...(walks.some((x) => x.ok === false && x.attempts > 1) ? ["failed twice"] : [])];
  return (
    <div className={`wkp${big ? " big" : ""}${w.width === "phone" ? " is-phone" : ""}`} data-width={w.width}>
      <figure className="wkp-frame">
        <div className="wkp-bar">
          <span className="wkp-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="wkp-url" title={w.url}>
            {w.url}
          </span>
          {fail && (still || !playing) && Math.abs(t - (pausedAt ?? 0)) < 600 && <span className="wkp-paused">Paused at {clock(pausedAt ?? 0)}</span>}
        </div>
        <div className="wkp-screen">
          <video
            ref={video}
            key={w.video}
            muted
            playsInline
            preload="auto"
            aria-label={`The walk “${w.name}” at ${w.width === "phone" ? "a phone's" : "a laptop's"} width`}
            onLoadedMetadata={(e) => {
              if (pausedAt !== null) e.currentTarget.currentTime = pausedAt / 1000;
            }}
            onTimeUpdate={(e) => setT(e.currentTarget.currentTime * 1000)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onClick={toggle}
          >
            {w.mp4 && <source src={src(w.mp4)} type="video/mp4" />}
            <source src={src(w.video!)} type="video/webm" />
          </video>
          {still && w.frame && <img className="wkp-still" src={src(w.frame)} alt={`The moment step ${fail?.n} failed`} onClick={toggle} />}
        </div>
      </figure>
      <div className="wkp-controls">
        <button type="button" className="wkp-play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
          <Icon name={playing ? "pause" : "play"} size={13} />
        </button>
        <span className="wkp-clock">
          {clock(t)} / {clock(dur)}
        </span>
        <div className="wkp-line" role="group" aria-label="Steps">
          {parts.map(({ s, from, to }) => (
            <button
              key={s.n}
              type="button"
              className={`wkp-seg ${s.state}`}
              style={{ left: `${(from / dur) * 100}%`, width: `${Math.max(0, ((to - from) / dur) * 100)}%` }}
              aria-label={`Step ${s.n}: ${s.title}${s.state === "failed" ? " (failed)" : ""}`}
              disabled={s.state === "skipped"}
              onClick={() => seek(from)}
            >
              <i className="wkp-dot" />
            </button>
          ))}
          {parts.some((p) => p.s.state === "skipped") && <span className="wkp-rest" style={{ left: `${Math.min(100, (Math.max(...parts.filter((p) => p.s.state !== "skipped").map((p) => p.to)) / dur) * 100)}%` }} />}
          <span className="wkp-head" style={{ left: `${Math.min(100, (t / dur) * 100)}%` }} aria-hidden="true" />
        </div>
      </div>
      <div className="wkp-switches">
        {(phone || walks.length > 0) && (
          <SegmentedControl<WalkWidth>
            size="sm"
            aria-label="Width"
            variant="tray"
            value={w.width}
            onChange={setWidth}
            options={[
              { value: "desktop", label: "Desktop", icon: <Monitor /> },
              { value: "phone", label: "Phone", icon: <Icon name="phone" size={13} />, disabled: !phone || phone.ok === null || !phone.video },
            ]}
          />
        )}
        {!phone && walks.some((x) => x.width === "desktop" && x.ok === false) && <span className="wkp-note">Phone width: after desktop passes</span>}
        <span className="wkp-sp" />
        {onOpen && (
          <Tooltip content="Open in the Check panel">
            <button type="button" className="wkp-icon" aria-label="Open in the Check panel" onClick={onOpen}>
              <Icon name="expand" size={14} />
            </button>
          </Tooltip>
        )}
      </div>
      {!big && w.ok === false && fail && (
        <dl className="wkp-moment" aria-label="Where it failed">
          <dt>Step {fail.n}</dt>
          <dd>{w.steps.findLast((s) => s.n < fail.n && s.kind === "action" && !/^Opened /.test(s.title))?.title ?? fail.title}</dd>
          <dt>Expected</dt>
          <dd>{fail.expected ? `“${fail.expected}”${fail.kind === "expect" && !/^No /.test(fail.title) ? " within 5s" : ""}` : fail.title}</dd>
          {fail.saw && (
            <>
              <dt>Saw</dt>
              <dd>“{fail.saw}”</dd>
            </>
          )}
          {near.console && (
            <>
              <dt>Console</dt>
              <dd className="mono">{consoleText(near.console)}</dd>
            </>
          )}
          {near.network && (
            <>
              <dt>Network</dt>
              <dd className="mono">{networkText(near.network)}</dd>
            </>
          )}
        </dl>
      )}
      {!big && (
        <ol className="wkp-steps" aria-label="Walk steps">
          {w.steps.map((s) => (
            <li key={s.n}>
              <button type="button" className={`wkp-step${now?.n === s.n ? " on" : ""}${s.state === "failed" ? " bad" : ""}`} disabled={s.state === "skipped"} onClick={() => seek(s.atMs)}>
                <StepMark s={s} />
                <span className="wkp-st">{s.title}</span>
                <span className="wkp-at">{s.state === "skipped" ? "–" : clock(s.atMs)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {lines.length > 0 && (
        <p className="wkp-facts">
          {lines.map((l, i) => (
            <span key={i} className={i === 0 && facts?.length && /pass/.test(l) ? "ok" : /flaky|failed twice/.test(l) ? "warn" : undefined}>
              {l}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

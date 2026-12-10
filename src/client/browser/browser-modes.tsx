/**
 * The browser side panel's drawer and modes, loaded the first time one opens (Preview.tsx imports this lazily, as point-it.js is):
 * the Console / Network / Server log drawer (frame 3), Compare between versions (frame 5), the responsive check (frame 6) and the
 * Record a test bar (frame 11). designs/browser-panel; Arun, 2026-12-06.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../icons.js";
import { MenuButton } from "../ui.js";
import type { ConsoleEntry } from "../../page-console.js";
import { parseStack, placeLabel, type Place, type SourceMapper } from "./source-map.js";
import type { PageVersion } from "./versions.js";
import { SourceLink } from "./BrowserChrome.js";

export interface NetRow {
  id: string;
  url: string;
  method: string;
  type?: string;
  status?: number;
  failed?: string;
  ms?: number;
  size?: number;
}

export type DrawerTab = "console" | "network" | "server";

const when = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

/** An entry's place and its frames' places in the project, found through the page's source maps. */
function usePlaces(e: ConsoleEntry, mapper: SourceMapper | null): { at: Place | null; frames: { fn?: string; place: Place | null; raw: string }[] } {
  const [got, setGot] = useState<{ at: Place | null; frames: { fn?: string; place: Place | null; raw: string }[] }>({ at: null, frames: [] });
  useEffect(() => {
    let live = true;
    const frames = e.stack ? parseStack(e.stack).slice(0, 8) : [];
    if (!mapper) return;
    void (async () => {
      const placed = await Promise.all(frames.map(async (f) => ({ ...(f.fn ? { fn: f.fn } : {}), place: await mapper.place(f).catch(() => null), raw: `${f.url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "")}:${f.line}` })));
      const first = placed.find((p) => p.place)?.place ?? (e.source && e.line ? await mapper.place({ url: e.source, line: e.line, col: e.col ?? 1 }).catch(() => null) : null);
      if (live) setGot({ at: first, frames: placed });
    })();
    return () => {
      live = false;
    };
  }, [e.id, e.stack, e.source, e.line, mapper]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

function Entry({ e, mapper, onOpen, onAsk, askName, open, onToggle }: { e: ConsoleEntry; mapper: SourceMapper | null; onOpen: (p: Place) => void; onAsk: ((e: ConsoleEntry, at: Place | null) => void) | null; askName: string; open: boolean; onToggle: () => void }) {
  const { at, frames } = usePlaces(e, mapper);
  const first = e.text.split("\n")[0]!;
  const lvl = e.level === "error" ? "err" : e.level === "warn" ? "warn" : "";
  return (
    <>
      <div className={`bp-lg ${lvl}`} onClick={e.level === "error" ? onToggle : undefined} role={e.level === "error" ? "button" : undefined} aria-expanded={e.level === "error" ? open : undefined}>
        <span className="bp-lk">{e.level === "error" ? <Icon name="x" size={12} /> : e.level === "warn" ? <Icon name="help" size={12} /> : <Icon name="chevronRight" size={12} />}</span>
        <span className="bp-lt">
          {first}
          {e.count > 1 && <span className="bp-rep">×{e.count}</span>}
        </span>
        <span onClick={(x) => x.stopPropagation()}>{at ? <SourceLink label={placeLabel(at)} onOpen={() => onOpen(at)} className={lvl} /> : e.source ? <span className="bp-mu bp-mono">{e.source.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "").slice(-40)}{e.line ? `:${e.line}` : ""}</span> : null}</span>
        <span className="bp-lat">{when(e.at)}</span>
      </div>
      {open && e.level === "error" && (
        <>
          {frames.length > 0 && (
            <div className="bp-lg-stack">
              {frames.map((f, i) => (
                <div key={i}>
                  at {f.fn ?? "(anonymous)"} {f.place ? <SourceLink label={placeLabel(f.place)} onOpen={() => onOpen(f.place!)} /> : <span className="bp-mu">{f.raw}</span>}
                </div>
              ))}
            </div>
          )}
          <div className="bp-lg-act">
            {onAsk && (
              <button type="button" className="btn primary small" onClick={() => onAsk(e, at)}>
                Ask {askName} to fix
              </button>
            )}
            {e.afterSave && <span className="bp-mu">Happened after the last save</span>}
          </div>
        </>
      )}
    </>
  );
}

export function ConsoleDrawer({
  tab,
  onTab,
  entries,
  errors,
  warns,
  mapper,
  onOpen,
  onAsk,
  askName,
  net,
  netNote,
  consoleNote,
  serverLog,
  onClear,
  onClose,
}: {
  tab: DrawerTab;
  onTab: (t: DrawerTab) => void;
  entries: readonly ConsoleEntry[];
  errors: number;
  warns: number;
  mapper: SourceMapper | null;
  onOpen: (p: Place) => void;
  onAsk: ((e: ConsoleEntry, at: Place | null) => void) | null;
  askName: string;
  net: readonly NetRow[];
  netNote: string | null;
  consoleNote: string | null;
  serverLog: string[] | null;
  onClear: () => void;
  onClose: () => void;
}) {
  const [show, setShow] = useState<"errors" | "warnings" | "all">(errors ? "errors" : "all");
  const [open, setOpen] = useState<number | null>(null);
  const list = entries.filter((e) => show === "all" || (show === "errors" ? e.level === "error" : e.level === "warn")).slice().reverse();
  // The newest error opens by itself, with its frames and Ask to fix (frame 3).
  const newestErr = entries.findLast?.((e) => e.level === "error")?.id ?? null;
  useEffect(() => setOpen((o) => o ?? newestErr), [newestErr]);
  const failedNet = net.filter((r) => r.failed || (r.status ?? 0) >= 400).length;
  const logEnd = useRef<HTMLDivElement | null>(null);
  useEffect(() => logEnd.current?.scrollIntoView({ block: "end" }), [tab, serverLog?.length]);
  return (
    <section className="bp-drawer" aria-label="Console">
      <div className="bp-dr-h" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "console"} className={`bp-drt ${tab === "console" ? "on" : ""}`} onClick={() => onTab("console")}>
          Console {errors > 0 ? <span className="bp-bad">{errors}</span> : warns > 0 ? <span className="bp-mu">{warns}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === "network"} className={`bp-drt ${tab === "network" ? "on" : ""}`} onClick={() => onTab("network")}>
          Network {net.length > 0 && <span className={failedNet ? "bp-bad" : "bp-mu"}>{failedNet || net.length}</span>}
        </button>
        {serverLog && (
          <button type="button" role="tab" aria-selected={tab === "server"} className={`bp-drt ${tab === "server" ? "on" : ""}`} onClick={() => onTab("server")}>
            Server log
          </button>
        )}
        <span className="bp-sp" />
        {tab === "console" && (
          <span className="bp-seg2" role="radiogroup" aria-label="Show">
            {(["errors", "warnings", "all"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>
                {k === "errors" ? "Errors" : k === "warnings" ? "Warnings" : "All"}
              </button>
            ))}
          </span>
        )}
        {tab === "console" && entries.length > 0 && (
          <button type="button" className="bp-ib" title="Clear the console" aria-label="Clear the console" onClick={onClear}>
            <Icon name="trash" size={12} />
          </button>
        )}
        <button type="button" className="bp-ib" title="Close" aria-label="Close the console" onClick={onClose}>
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="bp-dr-b">
        {tab === "console" &&
          (consoleNote && !entries.length ? (
            <p className="bp-dr-note">{consoleNote}</p>
          ) : list.length ? (
            list.map((e) => <Entry key={e.id} e={e} mapper={mapper} onOpen={onOpen} onAsk={onAsk} askName={askName} open={open === e.id} onToggle={() => setOpen(open === e.id ? -1 : e.id)} />)
          ) : (
            <p className="bp-dr-note">{show === "errors" ? "No errors since the page loaded." : show === "warnings" ? "No warnings." : "Nothing logged yet."}</p>
          ))}
        {tab === "network" &&
          (net.length ? (
            net
              .slice(-200)
              .reverse()
              .map((r) => (
                <div key={r.id} className={`bp-net ${r.failed || (r.status ?? 0) >= 400 ? "err" : ""}`}>
                  <span className="bp-mono">{r.method}</span>
                  <span className="bp-lt" title={r.url}>
                    {r.url.replace(/^https?:\/\/[^/]+/, "") || "/"}
                  </span>
                  <span className="bp-mono">{r.failed ? "failed" : (r.status ?? "…")}</span>
                  <span className="bp-lat">{r.ms !== undefined ? `${r.ms} ms` : ""}</span>
                </div>
              ))
          ) : (
            <p className="bp-dr-note">{netNote ?? "No requests since the page loaded."}</p>
          ))}
        {tab === "server" && serverLog && (
          <pre className="bp-slog">
            {serverLog.length ? serverLog.join("\n") : "The server hasn't printed anything yet."}
            <div ref={logEnd} />
          </pre>
        )}
      </div>
    </section>
  );
}

/** Compare: an older version's picture over the live page with a handle, or the two side by side (frame 5). */
export function CompareView({ older, now, view, onPos, width }: { older: PageVersion; now: PageVersion | null; view: "slider" | "side"; onPos?: (p: number) => void; /** The page as drawn, so the older picture lines up with it however much of it shows. */ width: number }) {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement | null>(null);
  const drag = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const p = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    setPos(p);
    onPos?.(p);
  };
  if (view === "side")
    return (
      <div className="bp-cmp-side">
        <figure>
          <img src={older.shot} alt={`v${older.n}`} />
          <figcaption>
            v{older.n} · {older.name}
          </figcaption>
        </figure>
        <figure>
          {now ? <img src={now.shot} alt="Now" /> : <div className="bp-cmp-none">Now</div>}
          <figcaption>Now{now ? ` · v${now.n}` : ""}</figcaption>
        </figure>
      </div>
    );
  return (
    <div className="bp-cmp" ref={box} aria-label="Compare versions">
      <div className="bp-cmp-l" style={{ width: `${pos}%` }}>
        <img src={older.shot} alt={`v${older.n}`} draggable={false} style={{ width }} />
      </div>
      <div
        className="bp-cmp-h"
        style={{ left: `${pos}%` }}
        role="slider"
        aria-label="Before and after"
        aria-valuenow={Math.round(pos)}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setPos((p) => Math.max(0, p - 5));
          if (e.key === "ArrowRight") setPos((p) => Math.min(100, p + 5));
        }}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag(e.clientX);
        }}
        onPointerMove={(e) => e.buttons === 1 && drag(e.clientX)}
      >
        <span className="bp-knob">
          <Icon name="navBack" size={10} />
          <Icon name="navForward" size={10} />
        </span>
      </div>
      <span className="bp-cmp-tag bp-l">
        v{older.n} · {older.name}
      </span>
      <span className="bp-cmp-tag bp-r">Now · live</span>
    </div>
  );
}

/** The bar while comparing: which version, slider or side by side, Done. */
export function CompareBar({ versions, older, onOlder, view, onView, onDone }: { versions: readonly PageVersion[]; older: PageVersion; onOlder: (n: number) => void; view: "slider" | "side"; onView: (v: "slider" | "side") => void; onDone: () => void }) {
  const latest = versions.at(-1);
  return (
    <div className="bp-under bp-cbar">
      <Icon name="splitView" size={13} />
      <span>Compare</span>
      <MenuButton label="Which version" className="bp-pick" width={240} items={() => versions.slice(0, -1).map((v) => ({ label: `v${v.n} · ${v.name}`, hint: when(v.at), checked: v.n === older.n, onSelect: () => onOlder(v.n) }))}>
        v{older.n}
        <Icon name="chevronDown" size={11} />
      </MenuButton>
      <span className="bp-mu">with v{latest?.n} (now)</span>
      <span className="bp-sp" />
      <span className="bp-seg2" role="radiogroup" aria-label="Compare as">
        <button type="button" role="radio" aria-checked={view === "slider"} className={view === "slider" ? "on" : ""} onClick={() => onView("slider")}>
          Slider
        </button>
        <button type="button" role="radio" aria-checked={view === "side"} className={view === "side" ? "on" : ""} onClick={() => onView("side")}>
          Side by side
        </button>
      </span>
      <button type="button" className="btn ghost small" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

export type Overflow = { px: number; selector: string; label: string } | null;

/** The responsive check: the same page at three widths side by side, any that runs past its edge outlined in red (frame 6). */
export function ResponsiveView({ widths, room, render, results, onAsk, askName, onPictures, canPictures, onDone }: { widths: readonly number[]; room: { w: number; h: number }; render: (w: number, scale: number, h: number) => ReactNode; results: Record<number, Overflow | undefined>; onAsk: () => void; askName: string; onPictures: (() => void) | null; canPictures: boolean; onDone: () => void }) {
  const gap = 16;
  const total = widths.reduce((a, b) => a + b, 0);
  // Room for the padding, the gaps and a scrollbar; the frames as tall as the panel leaves under their labels and actions.
  const scale = Math.min(1, Math.max(0.1, (room.w - 48 - gap * (widths.length - 1)) / total));
  const h = Math.max(240, (room.h - 150) / scale);
  const bad = widths.filter((w) => results[w]);
  return (
    <div className="bp-r3wrap">
      <div className="bp-r3">
        {widths.map((w) => {
          const r = results[w];
          return (
            <div key={w} className="bp-rw" data-width={w}>
              <div className="bp-rw-h">
                <b>{w}</b>
                <span className="bp-mu">{w < 600 ? "Phone" : w < 1024 ? "Tablet" : "Laptop"}</span>
                {r === undefined && <span className="spinner tiny" aria-label="Checking" />}
              </div>
              <div className={`bp-rw-f ${r ? "bad" : ""}`} style={{ width: w * scale, height: h * scale }}>
                {render(w, scale, h)}
              </div>
            </div>
          );
        })}
      </div>
      {bad.length > 0 && (
        <div className="bp-r3-bad">
          {bad.map((w) => (
            <div key={w} className="bp-rw-bad" data-width={w}>
              <Icon name="x" size={12} />
              <span>
                <b>{w}</b> The {results[w]!.label || results[w]!.selector || "page"} runs {results[w]!.px}px past the edge
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="bp-r3-act">
        {bad.length > 0 && (
          <button type="button" className="btn primary small" onClick={onAsk}>
            Ask {askName} to fix
          </button>
        )}
        {onPictures && (
          <button type="button" className="btn ghost small" onClick={onPictures} disabled={!canPictures}>
            Send all three as pictures
          </button>
        )}
        <button type="button" className="btn ghost small" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

export type RecordState = { phase: "asking" | "recording" | "done" | "failed"; startedAt: number; note?: string; errors: number };

/** Record a test (frame 11): time, what it is doing, console errors during the walk, Stop. */
export function RecordBar({ rec, onStop, onConsole }: { rec: RecordState; onStop: () => void; onConsole: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (rec.phase !== "recording" && rec.phase !== "asking") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [rec.phase]);
  const s = Math.max(0, Math.round((now - rec.startedAt) / 1000));
  const time = useMemo(() => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, [s]);
  return (
    <div className={`bp-recbar ${rec.phase}`} role="status">
      <span className={`bp-rdot ${rec.phase === "failed" || rec.errors ? "bad" : ""}`} />
      {rec.phase === "asking" || rec.phase === "recording" ? <b className="bp-mono">{time}</b> : null}
      <span>{rec.note ?? (rec.phase === "recording" ? "Friday is walking the planned flow, on video" : rec.phase === "done" ? "Recorded: the clip is in the chat" : "Starting…")}</span>
      {rec.errors > 0 && (
        <button type="button" className="bp-link err" onClick={onConsole}>
          {rec.errors} console error{rec.errors === 1 ? "" : "s"} during the walk
        </button>
      )}
      <button type="button" className="btn ghost small" onClick={onStop}>
        {rec.phase === "recording" || rec.phase === "asking" ? "Hide" : "Close"}
      </button>
    </div>
  );
}

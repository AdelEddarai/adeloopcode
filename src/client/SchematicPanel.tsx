/**
 * The schematic panel (tab-bodies.tsx, kind "schematic"): a KiCad schematic or board drawn large — rendered to SVG
 * by kicad-cli (runner engtools.render) with pan/zoom like the whiteboard, refreshed while the agent works.
 * Changes since it was last seen whole are called out with an Accept, the same conversation as the notebook's
 * cell diffs: the agent draws and wires over KiCad MCP, this surface shows it. Needs KiCad on this computer;
 * without it the panel says so plainly instead of a blank page.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { isPcbPath } from "../engtools.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import "./surfaces.css";

/** KiCad's own SVG output without scripts or handlers: the drawing kept, everything executable stripped. */
function cleanSvg(svg: string): string {
  try {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    doc.querySelectorAll("script, foreignObject, iframe, object, embed, form").forEach((el) => el.remove());
    doc.querySelectorAll("*").forEach((el) => {
      for (const attr of [...el.attributes]) if (attr.name.toLowerCase().startsWith("on")) el.removeAttribute(attr.name);
    });
    return new XMLSerializer().serializeToString(doc.documentElement);
  } catch {
    return "";
  }
}

interface RenderResult {
  changed: boolean;
  hash: string;
  svg?: string;
}

export function SchematicPanel({ path, cwd, identity, shown }: { path: string; cwd?: string | null; identity: Identity; shown?: boolean }) {
  const kind = isPcbPath(path) ? "pcb" : "sch";
  const [svg, setSvg] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [missing, setMissing] = useState(false);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const hashRef = useRef<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const shownOn = shown !== false;

  const load = useCallback(
    async (force = false) => {
      if (!cwd) {
        setErr("This session has no folder on this computer, so KiCad can't render from here.");
        return;
      }
      try {
        const r = await hostApi<RenderResult>(identity, "/api/runner/engtools.render", {
          method: "POST",
          body: JSON.stringify({ cwd, path, kind, ...(force || !hashRef.current ? {} : { sinceHash: hashRef.current }) }),
        });
        if (!r.changed) return;
        hashRef.current = r.hash;
        setHash(r.hash);
        setSvg(r.svg ? cleanSvg(r.svg) : null);
        setErr("");
        setMissing(false);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Couldn't render this drawing.";
        if (/^There's no file at /.test(msg)) setMissing(true);
        else setErr(msg);
      }
    },
    [cwd, path, kind, identity],
  );

  useEffect(() => {
    hashRef.current = null;
    setSvg(null);
    setHash(null);
    setAccepted(null);
    setErr("");
    setMissing(false);
    setView({ s: 1, tx: 0, ty: 0 });
    void load(true);
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!shownOn || !svg) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [shownOn, !!svg, load]);

  /* wheel zoom to the pointer, drag to pan — the whiteboard's hands, on the drawing */
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      const v = viewRef.current;
      const s = Math.min(6, Math.max(0.15, v.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      const bx = (cx - v.tx) / v.s;
      const by = (cy - v.ty) / v.s;
      setView({ s, tx: cx - bx * s, ty: cy - by * s });
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [svg]);

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, ...viewRef.current };
    const move = (ev: PointerEvent) => setView({ s: start.s, tx: start.tx + (ev.clientX - start.x), ty: start.ty + (ev.clientY - start.y) });
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

  const base = path.split(/[\\/]/).pop() ?? path;
  const dir = path.slice(0, path.length - base.length);
  const changed = !!hash && hash !== accepted;
  const pct = Math.round(view.s * 100);

  return (
    <div className="sc">
      <div className="sc-bar">
        <span className="nb-title" title={path}>
          <Icon name="schematic" size={14} /> {base}
          {dir && <span className="nb-dir">{dir}</span>}
        </span>
        <span className="nb-chip">{kind === "pcb" ? "Board" : "Schematic"}</span>
        {changed && (
          <span className="nb-chip nb-chip-agent">
            Changed since you looked
            <button type="button" className="nb-chip-btn" onClick={() => setAccepted(hash)}>
              Accept
            </button>
          </span>
        )}
        <span className="nb-sp" />
        <button type="button" className="nb-btn" onClick={() => void load(true)} title="Re-render from KiCad">
          Re-render
        </button>
        <div className="sc-zoom" role="toolbar" aria-label="Drawing view">
          <button type="button" className="nb-btn sc-zbtn" onClick={() => setView((v) => ({ ...v, s: Math.max(0.15, v.s / 1.25) }))} aria-label="Zoom out">
            −
          </button>
          <button type="button" className="nb-btn sc-zbtn sc-pct" onClick={() => setView({ s: 1, tx: 0, ty: 0 })} title="Fit to screen">
            {pct}%
          </button>
          <button type="button" className="nb-btn sc-zbtn" onClick={() => setView((v) => ({ ...v, s: Math.min(6, v.s * 1.25) }))} aria-label="Zoom in">
            +
          </button>
        </div>
      </div>

      {missing ? (
        <div className="sc-empty">
          <Icon name="schematic" size={26} />
          <strong>No {kind === "pcb" ? "board" : "schematic"} here yet</strong>
          <span>
            Ask the agent to draw one — with KiCad connected in Plugins it designs the circuit and this surface shows it as it works.
          </span>
        </div>
      ) : err && !svg ? (
        <div className="sc-empty" role="alert">
          <strong>Can't draw this yet</strong>
          <span>{err}</span>
        </div>
      ) : (
        <div className="sc-viewport" ref={boxRef} onPointerDown={onDown} aria-label={`${kind === "pcb" ? "Board" : "Schematic"} drawing: drag to pan, scroll to zoom`}>
          {svg ? (
            <div className="sc-canvas" style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.s})` }} dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <p className="sc-loading">Rendering with KiCad…</p>
          )}
        </div>
      )}
      {err && svg && (
        <p className="nb-errline" role="alert">
          {err}
          <button type="button" className="nb-chip-btn" onClick={() => setErr("")}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
}

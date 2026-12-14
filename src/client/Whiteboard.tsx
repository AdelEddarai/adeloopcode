/**
 * The whiteboard panel (beside Terminal and Browser): sketch a design, then send it to the agent as an image,
 * so a vision-capable coding tool can code it — no mockup tool or screenshot round-trip needed.
 *
 * Their shape follows DesignMe's whiteboard template (MIT): a floating tool rail on the left (select V, pan H,
 * sticky S, pen P, eraser E, shape R, arrow A, text T), a floating zoom bar along the bottom (per cent, fit,
 * dot grid, undo/redo). Drawn natively on canvas from a small vector model — no drawing library, works offline,
 * and the export is one PNG upload through the session's existing attachment flow.
 *
 * The board is kept per session in localStorage; the tab body stays mounted while another tab is in front, so a drawing
 * survives tab switches.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { uploadFile } from "./api.js";
import type { Identity } from "./storage.js";
import type { Send } from "./useSession.js";
import "./whiteboard.css";

/* ---------- model ---------- */

export type WbEl =
  | { id: string; kind: "stroke"; pts: [number, number][]; color: string; width: number }
  | { id: string; kind: "line" | "arrow"; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | { id: string; kind: "rect" | "ellipse"; x: number; y: number; w: number; h: number; color: string; width: number }
  | { id: string; kind: "text"; x: number; y: number; text: string; color: string; size: number }
  | { id: string; kind: "sticky"; x: number; y: number; w: number; h: number; text: string; fill: string };

export type WbView = { s: number; tx: number; ty: number };
type Pt = [number, number];

let seq = 0;
const newId = () => `wb${Date.now().toString(36)}${(seq++).toString(36)}`;

/** An element's bounds in board space (text estimated: the canvas measures at draw time, this is for hit/fit). */
export function wbBbox(el: WbEl): [number, number, number, number] {
  switch (el.kind) {
    case "stroke": {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of el.pts) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
      const pad = el.width / 2 + 2;
      return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
    }
    case "line":
    case "arrow":
      return [Math.min(el.x1, el.x2) - 4, Math.min(el.y1, el.y2) - 4, Math.max(el.x1, el.x2) + 4, Math.max(el.y1, el.y2) + 4];
    case "rect":
    case "ellipse":
    case "sticky":
      return [el.x, el.y, el.x + el.w, el.y + el.h];
    case "text": {
      const lines = el.text.split("\n");
      const w = Math.max(...lines.map((l) => l.length * el.size * 0.62), 10);
      return [el.x, el.y - el.size, el.x + w, el.y + lines.length * el.size * 1.25];
    }
  }
}

/** The topmost element under a board point, if any. */
export function wbHit(els: WbEl[], p: Pt, pad = 6): WbEl | undefined {
  for (let i = els.length - 1; i >= 0; i--) {
    const [x0, y0, x1, y1] = wbBbox(els[i]!);
    if (p[0] >= x0 - pad && p[0] <= x1 + pad && p[1] >= y0 - pad && p[1] <= y1 + pad) return els[i];
  }
  return undefined;
}

/** A copy of the element shifted by dx,dy. */
export function wbTranslate(el: WbEl, dx: number, dy: number): WbEl {
  switch (el.kind) {
    case "stroke":
      return { ...el, pts: el.pts.map(([x, y]) => [x + dx, y + dy] as Pt) };
    case "line":
    case "arrow":
      return { ...el, x1: el.x1 + dx, y1: el.y1 + dy, x2: el.x2 + dx, y2: el.y2 + dy };
    case "text":
      return { ...el, x: el.x + dx, y: el.y + dy };
    default:
      return { ...el, x: el.x + dx, y: el.y + dy };
  }
}

/** The view that fits the elements (with padding) into a w×h surface; the plain view when empty. */
export function wbFitView(els: WbEl[], w: number, h: number): WbView {
  if (!els.length || w <= 0 || h <= 0) return { s: 1, tx: 0, ty: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of els) {
    const b = wbBbox(el);
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
  }
  const pad = 48;
  const bw = Math.max(x1 - x0, 1), bh = Math.max(y1 - y0, 1);
  const s = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh, 2);
  return { s, tx: (w - bw * s) / 2 - x0 * s, ty: (h - bh * s) / 2 - y0 * s };
}

/* ---------- drawing ---------- */

const FONT = `"InterVariable", "Inter", ui-sans-serif, system-ui, sans-serif`;

/** The "ink" palette entry resolves against the app theme on screen, and to near-black on the exported PNG. */
function inkOf(color: string, forExport: boolean): string {
  if (color !== "ink") return color;
  if (forExport) return "#171717";
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
    if (v) return v;
  } catch { /* no document (tests) */ }
  return "#171717";
}

function drawEl(ctx: CanvasRenderingContext2D, el: WbEl, forExport: boolean): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (el.kind) {
    case "stroke": {
      if (el.pts.length === 1) {
        ctx.fillStyle = inkOf(el.color, forExport);
        ctx.beginPath();
        ctx.arc(el.pts[0]![0], el.pts[0]![1], el.width / 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      ctx.strokeStyle = inkOf(el.color, forExport);
      ctx.lineWidth = el.width;
      ctx.beginPath();
      ctx.moveTo(el.pts[0]![0], el.pts[0]![1]);
      for (let i = 1; i < el.pts.length; i++) ctx.lineTo(el.pts[i]![0], el.pts[i]![1]);
      ctx.stroke();
      break;
    }
    case "line":
    case "arrow": {
      ctx.strokeStyle = inkOf(el.color, forExport);
      ctx.lineWidth = el.width;
      ctx.beginPath();
      ctx.moveTo(el.x1, el.y1);
      ctx.lineTo(el.x2, el.y2);
      ctx.stroke();
      if (el.kind === "arrow") {
        const ang = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
        const head = Math.max(10, el.width * 3.4);
        ctx.beginPath();
        ctx.moveTo(el.x2, el.y2);
        ctx.lineTo(el.x2 - head * Math.cos(ang - 0.42), el.y2 - head * Math.sin(ang - 0.42));
        ctx.moveTo(el.x2, el.y2);
        ctx.lineTo(el.x2 - head * Math.cos(ang + 0.42), el.y2 - head * Math.sin(ang + 0.42));
        ctx.stroke();
      }
      break;
    }
    case "rect":
    case "ellipse": {
      ctx.strokeStyle = inkOf(el.color, forExport);
      ctx.lineWidth = el.width;
      ctx.beginPath();
      if (el.kind === "rect") ctx.rect(el.x, el.y, el.w, el.h);
      else ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, Math.abs(el.w) / 2, Math.abs(el.h) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "text": {
      ctx.fillStyle = inkOf(el.color, forExport);
      ctx.font = `500 ${el.size}px ${FONT}`;
      ctx.textBaseline = "alphabetic";
      el.text.split("\n").forEach((line, i) => ctx.fillText(line, el.x, el.y + i * el.size * 1.25));
      break;
    }
    case "sticky": {
      ctx.fillStyle = el.fill;
      ctx.beginPath();
      ctx.roundRect(el.x, el.y, el.w, el.h, 6);
      ctx.fill();
      ctx.fillStyle = "#33302a";
      ctx.font = `500 13px ${FONT}`;
      ctx.textBaseline = "top";
      let y = el.y + 10;
      for (const raw of el.text.split("\n")) {
        let line = raw;
        const maxLines = Math.max(0, Math.floor((el.h - 16) / 18));
        let used = 0;
        while (line && used < maxLines) {
          // Wrap by measured width so the note reads the same in the export.
          let cut = line.length;
          while (cut > 0 && ctx.measureText(line.slice(0, cut)).width > el.w - 20) cut--;
          ctx.fillText(line.slice(0, cut), el.x + 10, y);
          line = line.slice(cut).trimStart();
          y += 18;
          used++;
          if (used >= maxLines) break;
        }
        if (y > el.y + el.h - 14) break;
      }
      break;
    }
  }
  ctx.restore();
}

/* ---------- tools ---------- */

type Tool = "select" | "pan" | "pen" | "eraser" | "rect" | "ellipse" | "line" | "arrow" | "sticky" | "text";
const SHAPES: Tool[] = ["rect", "ellipse", "line", "arrow"];
const TOOL_KEYS: Record<string, Tool> = { v: "select", h: "pan", p: "pen", e: "eraser", s: "sticky", t: "text", a: "arrow" };
const COLORS = ["ink", "#ffffff", "#6b7280", "#d92d20", "#f79009", "#12805c", "#175cd3", "#6941c6"];
const STICKY_FILLS = ["#ffe98a", "#ffc7d1", "#b8e6c8", "#bcd8ff", "#ddd0ff", "#ffd9b3"];
const WIDTHS = [2, 4, 8];
const TEXT_SIZES = [13, 16, 22];

const key = (sid: string) => `acode.whiteboard.${sid}`;
function loadBoard(sid: string): WbEl[] {
  try {
    const raw = localStorage.getItem(key(sid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WbEl[]) : [];
  } catch {
    return [];
  }
}

export function WhiteboardPanel({ sid, invite, identity, send, shown }: { sid: string; invite: string; identity: Identity; send: Send; shown?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [els, setEls] = useState<WbEl[]>(() => loadBoard(sid));
  const [past, setPast] = useState<WbEl[][]>([]);
  const [future, setFuture] = useState<WbEl[][]>([]);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]!);
  const [stickyFill, setStickyFill] = useState(STICKY_FILLS[0]!);
  const [widthIdx, setWidthIdx] = useState(1);
  const [view, setView] = useState<WbView>({ s: 1, tx: 0, ty: 0 });
  const [dots, setDots] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; x: number; y: number; w: number; size: number; value: string; isNew: boolean } | null>(null);
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // The drawing in progress (not committed): a stroke's points, or a shape's second corner.
  const drag = useRef<{ mode: "stroke" | "shape" | "move" | "pan" | "erase"; from: Pt; pts?: Pt[]; id?: string; startView?: WbView; moved?: boolean; before?: WbEl[] } | null>(null);
  const draftRef = useRef<WbEl | null>(null);
  const [, setFrame] = useState(0); // bumped to redraw the draft
  const viewRef = useRef(view);
  viewRef.current = view;
  const elsRef = useRef(els);
  elsRef.current = els;

  const toBoard = useCallback((clientX: number, clientY: number): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(clientX - r.left - v.tx) / v.s, (clientY - r.top - v.ty) / v.s];
  }, []);
  const toScreen = useCallback((p: Pt): Pt => {
    const v = viewRef.current;
    return [p[0] * v.s + v.tx, p[1] * v.s + v.ty];
  }, []);

  const commit = useCallback((next: WbEl[]) => {
    setEls((cur) => {
      setPast((p) => [...p.slice(-59), cur]);
      setFuture([]);
      return next;
    });
  }, []);

  /* persist (debounced) */
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(key(sid), JSON.stringify(els));
      } catch { /* a full or blocked store: the board still works for this session */ }
    }, 400);
    return () => clearTimeout(t);
  }, [els, sid]);

  // The tab is hidden with CSS (display: none) when another tab is in front; `active` mirrors that without depending on a caller passing shown.
  const active = shown !== false;
  /* fit once on first open when there is a saved drawing, as soon as the board has a real size */
  const fitted = useRef(false);
  const fitOnce = useCallback(() => {
    if (fitted.current || !active) return;
    const wrap = wrapRef.current;
    if (!wrap || !wrap.clientWidth || !wrap.clientHeight) return;
    fitted.current = true;
    if (elsRef.current.length) setView(wbFitView(elsRef.current, wrap.clientWidth, wrap.clientHeight));
  }, [active]);
  useEffect(fitOnce, [fitOnce]);

  /* ---------- render ---------- */
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    fitOnce();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const v = viewRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.tx, dpr * v.ty);
    for (const el of elsRef.current) drawEl(ctx, el, false);
    if (draftRef.current) drawEl(ctx, draftRef.current, false);
    if (selectedId) {
      const el = elsRef.current.find((e) => e.id === selectedId);
      if (el) {
        const [x0, y0, x1, y1] = wbBbox(el);
        ctx.strokeStyle = inkOf("ink", false);
        ctx.lineWidth = 1.2 / v.s;
        ctx.setLineDash([5 / v.s, 4 / v.s]);
        ctx.strokeRect(x0 - 5 / v.s, y0 - 5 / v.s, x1 - x0 + 10 / v.s, y1 - y0 + 10 / v.s);
        ctx.setLineDash([]);
      }
    }
  }, [selectedId, fitOnce]);

  useLayoutEffect(draw);
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  /* ---------- pointer ---------- */
  const makeShape = (kind: Tool, a: Pt, b: Pt): WbEl => {
    const w = WIDTHS[widthIdx]!;
    if (kind === "rect" || kind === "ellipse")
      return { id: "draft", kind, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]), color, width: w };
    return { id: "draft", kind: kind as "line" | "arrow", x1: a[0], y1: a[1], x2: b[0], y2: b[1], color, width: w };
  };

  const onDown = (e: React.PointerEvent) => {
    if (editing) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = toBoard(e.clientX, e.clientY);
    const space = e.button === 1 || tool === "pan";
    if (space) {
      drag.current = { mode: "pan", from: [e.clientX, e.clientY], startView: viewRef.current };
      return;
    }
    if (tool === "select") {
      const hit = wbHit(elsRef.current, p);
      setSelectedId(hit?.id ?? null);
      if (hit) drag.current = { mode: "move", from: p, id: hit.id, before: elsRef.current };
      return;
    }
    if (tool === "pen") {
      drag.current = { mode: "stroke", from: p, pts: [p] };
      draftRef.current = { id: "draft", kind: "stroke", pts: [p], color, width: WIDTHS[widthIdx]! };
      setFrame((n) => n + 1);
      return;
    }
    if (tool === "eraser") {
      drag.current = { mode: "erase", from: p };
      eraseAt(p);
      return;
    }
    if (tool === "sticky") {
      const el: WbEl = { id: newId(), kind: "sticky", x: p[0] - 80, y: p[1] - 40, w: 160, h: 110, text: "", fill: stickyFill };
      commit([...elsRef.current, el]);
      setSelectedId(el.id);
      openEditor(el, true);
      return;
    }
    if (tool === "text") {
      const el: WbEl = { id: newId(), kind: "text", x: p[0], y: p[1], text: "", color, size: TEXT_SIZES[widthIdx]! };
      commit([...elsRef.current, el]);
      setSelectedId(el.id);
      openEditor(el, true);
      return;
    }
    drag.current = { mode: "shape", from: p };
    draftRef.current = makeShape(tool, p, p);
    setFrame((n) => n + 1);
  };

  const eraseAt = (p: Pt) => {
    const hit = wbHit(elsRef.current, p, 10);
    if (!hit) return;
    commit(elsRef.current.filter((e) => e.id !== hit.id));
    if (selectedId === hit.id) setSelectedId(null);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.mode === "pan" && d.startView) {
      setView({ ...d.startView, tx: d.startView.tx + (e.clientX - d.from[0]), ty: d.startView.ty + (e.clientY - d.from[1]) });
      return;
    }
    const p = toBoard(e.clientX, e.clientY);
    if (d.mode === "stroke" && d.pts) {
      const last = d.pts[d.pts.length - 1]!;
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 2 / viewRef.current.s) return;
      d.pts.push(p);
      draftRef.current = { id: "draft", kind: "stroke", pts: d.pts, color, width: WIDTHS[widthIdx]! };
      setFrame((n) => n + 1);
    } else if (d.mode === "shape") {
      draftRef.current = makeShape(tool, d.from, p);
      setFrame((n) => n + 1);
    } else if (d.mode === "move" && d.id) {
      const dx = p[0] - d.from[0], dy = p[1] - d.from[1];
      if (!dx && !dy) return;
      d.moved = true;
      setEls((cur) => cur.map((el) => (el.id === d.id ? wbTranslate(el, dx, dy) : el)));
      d.from = p;
    } else if (d.mode === "erase") {
      eraseAt(p);
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch { /* already released */ }
    if (!d) return;
    if (d.mode === "stroke" && d.pts && d.pts.length) {
      const el: WbEl = { id: newId(), kind: "stroke", pts: d.pts, color, width: WIDTHS[widthIdx]! };
      draftRef.current = null;
      commit([...elsRef.current, el]);
      setSelectedId(el.id);
    } else if (d.mode === "shape") {
      const p = toBoard(e.clientX, e.clientY);
      const el = makeShape(tool, d.from, p);
      draftRef.current = null;
      const big = el.kind === "rect" || el.kind === "ellipse" ? el.w > 4 && el.h > 4 : Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) > 4;
      if (big) {
        const id = newId();
        commit([...elsRef.current, { ...el, id }]);
        setSelectedId(id);
      }
      setFrame((n) => n + 1);
    } else if (d.mode === "move") {
      // The move already applied live; record it as ONE history step from the pre-drag snapshot.
      if (d.moved && d.before) {
        const before = d.before;
        setPast((p) => [...p.slice(-59), before]);
        setFuture([]);
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool !== "select") return;
    const hit = wbHit(elsRef.current, toBoard(e.clientX, e.clientY));
    if (hit && (hit.kind === "text" || hit.kind === "sticky")) openEditor(hit, false);
  };

  /* ---------- text editing ---------- */
  const openEditor = (el: WbEl, isNew: boolean) => {
    const v = viewRef.current;
    const [sx, sy] = toScreen([el.x, el.y]);
    if (el.kind === "sticky") {
      setEditing({ id: el.id, x: sx + 10 * v.s, y: sy + 8 * v.s, w: Math.max(120, (el.w - 20) * v.s), size: Math.max(11, 13 * v.s), value: el.text, isNew });
    } else if (el.kind === "text") {
      setEditing({ id: el.id, x: sx, y: sy - el.size * v.s * 0.9, w: Math.max(160, 240 * v.s), size: Math.max(11, el.size * v.s), value: el.text, isNew });
    } else {
      setEditing({ id: el.id, x: sx, y: sy, w: 190, size: 13, value: "", isNew });
    }
  };
  const commitEdit = (saveIt: boolean) => {
    if (!editing) return;
    const { id, value, isNew } = editing;
    setEditing(null);
    if (!saveIt) {
      if (isNew) setEls(elsRef.current.filter((e) => e.id !== id));
      return;
    }
    const text = value.trim();
    if (!text && isNew) {
      setEls(elsRef.current.filter((e) => e.id !== id));
      return;
    }
    commit(elsRef.current.map((el) => (el.id === id && (el.kind === "text" || el.kind === "sticky") ? { ...el, text: value } : el)));
  };

  /* ---------- view ---------- */
  const zoomAt = useCallback((factor: number, center?: Pt) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const v = viewRef.current;
    const s = Math.min(4, Math.max(0.1, v.s * factor));
    const c = center ?? [wrap.clientWidth / 2, wrap.clientHeight / 2];
    const board = [(c[0] - v.tx) / v.s, (c[1] - v.ty) / v.s];
    setView({ s, tx: c[0] - board[0] * s, ty: c[1] - board[1] * s });
  }, []);
  const fit = useCallback(() => {
    const wrap = wrapRef.current;
    if (wrap) setView(wbFitView(elsRef.current, wrap.clientWidth, wrap.clientHeight));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, [e.clientX - r.left, e.clientY - r.top]);
      else setView((v) => ({ ...v, tx: v.tx - e.deltaX, ty: v.ty - e.deltaY }));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  /* ---------- history ---------- */
  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1]!;
      setFuture((f) => [elsRef.current, ...f]);
      setEls(prev);
      return p.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      const next = f[0]!;
      setPast((p) => [...p, elsRef.current]);
      setEls(next);
      return f.slice(1);
    });
  }, []);

  /* ---------- keyboard (their shortcuts) ---------- */
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod) return;
      if (k === "delete" || k === "backspace") {
        if (selectedId) {
          e.preventDefault();
          commit(elsRef.current.filter((el) => el.id !== selectedId));
          setSelectedId(null);
        }
        return;
      }
      if (k === "+" || k === "=") {
        e.preventDefault();
        return zoomAt(1.2);
      }
      if (k === "-") {
        e.preventDefault();
        return zoomAt(1 / 1.2);
      }
      if (e.shiftKey && k === "1") {
        e.preventDefault();
        return fit();
      }
      if (k === "r") {
        setTool((cur) => {
          const at = SHAPES.indexOf(cur as Tool);
          return SHAPES[(at + 1) % SHAPES.length]!;
        });
        return;
      }
      const next = TOOL_KEYS[k];
      if (next) setTool(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, undo, redo, zoomAt, fit, selectedId, commit]);

  /* ---------- export + send ---------- */
  const exportPng = useCallback(async (): Promise<string> => {
    const list = elsRef.current;
    let x0 = 0, y0 = 0, x1 = 1200, y1 = 800;
    if (list.length) {
      x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
      for (const el of list) {
        const b = wbBbox(el);
        x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
      }
      x0 -= 32; y0 -= 32; x1 += 32; y1 += 32;
    }
    const bw = Math.max(x1 - x0, 1), bh = Math.max(y1 - y0, 1);
    const s = Math.min(1800 / bw, 1400 / bh, 2.5);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bw * s));
    c.height = Math.max(1, Math.round(bh * s));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(s, 0, 0, s, -x0 * s, -y0 * s);
    for (const el of list) drawEl(ctx, el, true);
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error("Couldn't make the picture."))), "image/png"));
  }, []);

  const sendToAgent = async () => {
    if (sending || !els.length) return;
    setSending(true);
    setStatus("Sending the sketch…");
    try {
      const url = await exportPng();
      const att = await uploadFile(sid, invite, identity.id, { url, mediaType: "image/png", filename: "whiteboard.png" });
      const r = await send({
        type: "instruct",
        text: "Code this design from my whiteboard sketch (attached). Match its layout, labels and colours; reuse this project's components and styles. If anything in the sketch is unclear, ask me.",
        attachments: [att],
      });
      setStatus(r.ok ? "Sent — the agent has your sketch." : `Couldn't send: ${r.error ?? "try again"}`);
    } catch (e) {
      setStatus(`Couldn't send: ${e instanceof Error ? e.message : "try again"}`);
    } finally {
      setSending(false);
    }
  };

  const clear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 2600);
      return;
    }
    setConfirmClear(false);
    commit([]);
    setSelectedId(null);
  };

  const pct = Math.round(view.s * 100);
  const gridGap = 24 * view.s;

  return (
    <div className="wbd" ref={wrapRef} data-tool={tool}>
      {dots && gridGap >= 7 && (
        <div
          className="wbd-grid"
          aria-hidden="true"
          style={{ backgroundSize: `${gridGap}px ${gridGap}px`, backgroundPosition: `${view.tx}px ${view.ty}px` }}
        />
      )}
      <canvas
        ref={canvasRef}
        className="wbd-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDoubleClick}
        aria-label="Whiteboard: sketch a design, then send it to the agent"
      />
      {editing && (
        <textarea
          className="wbd-edit"
          style={{ left: editing.x, top: editing.y, width: editing.w, fontSize: editing.size }}
          autoFocus
          value={editing.value}
          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
          onBlur={() => commitEdit(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") commitEdit(false);
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commitEdit(true);
          }}
          rows={2}
          aria-label="Note text"
        />
      )}

      <div className="wbd-rail" role="toolbar" aria-label="Board tools">
        <ToolBtn t="select" cur={tool} set={setTool} label="Select (V)" d="M4 4l7.07 17 2.51-7.39L21 11.07z" />
        <ToolBtn t="pan" cur={tool} set={setTool} label="Pan (H)" d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
        <span className="wbd-sep-v" aria-hidden="true" />
        <ToolBtn t="sticky" cur={tool} set={setTool} label="Sticky note (S)" d="M5 4h14a1 1 0 0 1 1 1v9l-5 5H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM15 19.5V14a.5.5 0 0 1 .5-.5H20" />
        <ToolBtn t="pen" cur={tool} set={setTool} label="Pen (P)" d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
        <ToolBtn t="eraser" cur={tool} set={setTool} label="Eraser (E)" d="m7 21-4.3-4.3a1.9 1.9 0 0 1 0-2.8l9.6-9.6a1.9 1.9 0 0 1 2.8 0l5.6 5.6a1.9 1.9 0 0 1 0 2.8L13 21M22 21H7M5 11l8 8" />
        <span className="wbd-sep-v" aria-hidden="true" />
        <ToolBtn t="rect" cur={tool} set={setTool} label="Rectangle (R)" d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
        <ToolBtn t="ellipse" cur={tool} set={setTool} label="Ellipse" d="M12 5a8 7 0 1 0 0 14 8 7 0 0 0 0-14z" />
        <ToolBtn t="line" cur={tool} set={setTool} label="Line" d="M5 19 19 5" />
        <ToolBtn t="arrow" cur={tool} set={setTool} label="Arrow (A)" d="M5 19 19 5M11 5h8v8" />
        <ToolBtn t="text" cur={tool} set={setTool} label="Text (T)" d="M5 6V4h14v2M12 4v16M9 20h6" />
      </div>

      <div className="wbd-opts" aria-label="Colour and stroke">
        {(tool === "sticky" ? STICKY_FILLS : COLORS).map((c) => (
          <button
            key={c}
            type="button"
            className={`wbd-swatch${(tool === "sticky" ? stickyFill : color) === c ? " on" : ""}`}
            style={{ background: c === "ink" ? "var(--ink, #171717)" : c }}
            aria-label={c === "ink" ? "Ink" : c}
            title={c === "ink" ? "Ink" : c}
            onClick={() => (tool === "sticky" ? setStickyFill(c) : setColor(c))}
          />
        ))}
        {tool !== "sticky" && (
          <span className="wbd-widths" role="group" aria-label="Stroke width">
            {WIDTHS.map((w, i) => (
              <button key={w} type="button" className={`wbd-width${widthIdx === i ? " on" : ""}`} onClick={() => setWidthIdx(i)} aria-label={`Stroke ${w}`} aria-pressed={widthIdx === i}>
                <span style={{ height: Math.max(1.5, w / 2) }} />
              </button>
            ))}
          </span>
        )}
      </div>

      <div className="wbd-actions">
        <button type="button" className="wbd-clear" onClick={clear} disabled={!els.length} title="Clear the board">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5" />
          </svg>
          {confirmClear ? "Clear all?" : "Clear"}
        </button>
        <button type="button" className="wbd-send" onClick={() => void sendToAgent()} disabled={!els.length || sending} title="Send the sketch to the agent">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
          </svg>
          <span className="wbd-send-wide">{sending ? "Sending…" : "Send sketch to agent"}</span>
          <span className="wbd-send-short">{sending ? "Sending…" : "Send"}</span>
        </button>
      </div>

      <div className="wbd-zoombar" role="toolbar" aria-label="Board view">
        <button type="button" className="wbd-zbtn" onClick={undo} disabled={!past.length} title="Undo (⌘Z)" aria-label="Undo">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10a5 5 0 0 1 0 10h-3" />
          </svg>
        </button>
        <button type="button" className="wbd-zbtn" onClick={redo} disabled={!future.length} title="Redo (⇧⌘Z)" aria-label="Redo">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H10a5 5 0 0 0 0 10h3" />
          </svg>
        </button>
        <span className="wbd-sep wbd-vsep" aria-hidden="true" />
        <button type="button" className="wbd-zbtn wbd-zoom" onClick={() => zoomAt(1 / 1.25)} title="Zoom out (−)" aria-label="Zoom out">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        <button type="button" className="wbd-pct wbd-zoom" onClick={() => zoomAt(1 / view.s)} title="Actual size (100%)">
          {pct}%
        </button>
        <button type="button" className="wbd-zbtn wbd-zoom" onClick={() => zoomAt(1.25)} title="Zoom in (+)" aria-label="Zoom in">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <span className="wbd-sep wbd-vsep" aria-hidden="true" />
        <button type="button" className="wbd-zbtn" onClick={fit} title="Fit to screen (⇧1)" aria-label="Fit to screen">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
          </svg>
        </button>
        <button type="button" className={`wbd-zbtn${dots ? " on" : ""}`} onClick={() => setDots((d) => !d)} title="Dot grid" aria-label="Toggle dot grid" aria-pressed={dots}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 5h.01M12 5h.01M19 5h.01M5 12h.01M12 12h.01M19 12h.01M5 19h.01M12 19h.01M19 19h.01" />
          </svg>
        </button>
      </div>

      {status && <div className="wbd-note" role="status">{status}</div>}
      {!els.length && !editing && (
        <div className="wbd-hint">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M8 9h4M8 12.5h8M8 16h5" />
          </svg>
          <strong>Sketch your idea</strong>
          <span>Drop sticky notes, draw a layout — then send it to the agent to code.</span>
        </div>
      )}
    </div>
  );
}

function ToolBtn({ t, cur, set, label, d }: { t: Tool; cur: Tool; set: (t: Tool) => void; label: string; d: string }) {
  return (
    <button type="button" className={`wbd-btn${cur === t ? " on" : ""}`} onClick={() => set(t)} title={label} aria-label={label} aria-pressed={cur === t}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={d} />
      </svg>
    </button>
  );
}

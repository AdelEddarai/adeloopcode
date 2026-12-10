import { useEffect, useMemo, useRef, useState } from "react";
import { canvasOf, type CanvasDoc, type CanvasItem } from "../artifact-model.js";
import type { ArtifactPresence } from "../artifact-presence.js";
import { draws, landedCanvas } from "../live-draft.js";
import { curve, fitView, ItemInner, itemClass, linkCurve, LinkPills, Links, portOf, SIZE, sizeOf, tagsOf, type Side } from "./canvas-draw.js";
import { Icon, type IconName } from "./icons.js";
import { MenuButton } from "./ui.js";
import { colourOf, copyText, Cursors, download, fileName, homeMate, InFoot, nameOf, typingIn, useHeld, useInMore, usePresenceSpots, Who, type KindProps } from "./work-kit.js";

/**
 * A Canvas (Arun, 2026-11-30: whiteboards and diagrams as one kind, after affectUI's Flow Builder): notes, text, shapes, the steps of
 * a flow and the lines between them, pictures, and frames that group them, on one board to pan and zoom. Everything moves where the
 * person drags it and is saved as they let go; a mate adding a step has its pointer on it. Drawn in affectUI's Workflow Builder
 * look (canvas-draw.tsx; Arun, 2026-11-30: "can we use like actual UI components like affectUI for the canvas stuff"): kinds dragged
 * in from a palette, lines drawn from a card's ports, the next step added under one, the tools and zoom in a bar at the foot; a
 * mate's change shown landed on the board while it writes it.
 */

type Tool = "select" | "frame" | "text" | "shape" | "note" | "step" | "link" | "image";
const COLOURS = ["yellow", "pink", "blue", "green", "purple", "gray"] as const;
const SIDES: Side[] = ["top", "right", "bottom", "left"];
const nid = () => Math.random().toString(36).slice(2, 8);
const KINDS: { id: Exclude<Tool, "select" | "link">; icon: IconName | string; label: string; key: string }[] = [
  { id: "step", icon: "diagram", label: "Step", key: "S" },
  { id: "note", icon: "▭", label: "Note", key: "N" },
  { id: "text", icon: "T", label: "Text", key: "T" },
  { id: "shape", icon: "○", label: "Shape", key: "O" },
  { id: "frame", icon: "□", label: "Frame", key: "F" },
  { id: "image", icon: "image", label: "Picture", key: "I" },
];
const glyph = (icon: string, size = 15) => (icon.length === 1 ? <span className="art-tool-g">{icon}</span> : <Icon name={icon as IconName} size={size} />);
const PALETTE_KEY = "mpa.canvasPalette";

export function CanvasKind(p: KindProps) {
  const parsed = useMemo(() => canvasOf(p.edit.body) ?? { items: [], links: [] }, [p.edit.body]);
  // While the person drags or types, theirs; otherwise the saved one.
  const [local, setLocal] = useState<CanvasDoc | null>(null);
  const doc = local ?? parsed;
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<string | null>(null);
  const [selLink, setSelLink] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [view, setView] = useState({ x: 40, y: 30, z: 1 });
  const [snap, setSnap] = useState(true);
  const [imageAt, setImageAt] = useState<{ x: number; y: number; url: string } | null>(null);
  // Open unless the person closed it (remembered), on a board wide enough for it; on a narrow one, only once opened there.
  const [palette, setPalette] = useState<boolean | null>(() => {
    try {
      const v = localStorage.getItem(PALETTE_KEY);
      return v === null ? null : v === "1";
    } catch {
      return null;
    }
  });
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const el = vp.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const paletteOn = width >= 640 ? (palette ?? width >= 760) : narrowOpen;
  const showPalette = (on: boolean) => {
    if ((vp.current?.clientWidth ?? 1000) < 640) return setNarrowOpen(on);
    setPalette(on);
    try {
      localStorage.setItem(PALETTE_KEY, on ? "1" : "0");
    } catch {
      /* a private window */
    }
  };
  // A line being drawn out of a port, to the pointer; the card it would land on.
  const [wire, setWire] = useState<{ from: string; side: Side; x: number; y: number; over: string | null } | null>(null);
  // A kind being dragged in from the palette.
  const [ghost, setGhost] = useState<{ type: Tool; x: number; y: number } | null>(null);
  const vp = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "size" | "pan" | "wire"; id?: string; sx: number; sy: number; ox: number; oy: number; ow?: number; oh?: number; moved: boolean } | null>(null);
  const save = (d: CanvasDoc, now = true) => {
    setLocal(null);
    p.edit.change(JSON.stringify(d, null, 1), { now });
  };
  const world = (cx: number, cy: number) => {
    const r = vp.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };
  const at = (cx: number, cy: number) => {
    const { x, y } = world(cx, cy);
    return snap ? { x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10 } : { x, y };
  };
  const item = (id: string | null) => doc.items.find((x) => x.id === id) ?? null;
  const change = (id: string, ch: Partial<CanvasItem>, now = true) => save({ ...doc, items: doc.items.map((x) => (x.id === id ? { ...x, ...ch } : x)) }, now);
  const remove = (id: string) => save({ items: doc.items.filter((x) => x.id !== id), links: doc.links.filter((l) => l.from !== id && l.to !== id) });
  const add = (type: CanvasItem["type"], x: number, y: number, extra: Partial<CanvasItem> = {}, linkFromId?: string) => {
    const [w, h] = SIZE[type];
    const it: CanvasItem = { id: nid(), type, x: x - (type === "frame" ? 0 : w / 2), y: y - (type === "frame" ? 0 : h / 2), text: type === "frame" ? "Frame" : "", ...(type === "note" ? { color: "yellow" } : {}), ...(type === "shape" ? { shape: "rect" as const } : {}), ...extra };
    save({ items: type === "frame" ? [it, ...doc.items] : [...doc.items, it], links: linkFromId ? [...doc.links, { from: linkFromId, to: it.id }] : doc.links });
    setSel(it.id);
    setTool("select");
    if (type !== "image") setEditing(it.id);
  };
  /** The card under a point on the board (the topmost; a frame only when nothing else is there). */
  const itemAt = (pt: { x: number; y: number }, not?: string) => {
    const hit = (i: CanvasItem) => i.id !== not && pt.x >= i.x && pt.y >= i.y && pt.x <= i.x + sizeOf(i)[0] && pt.y <= i.y + sizeOf(i)[1];
    return [...doc.items].reverse().find((i) => i.type !== "frame" && hit(i)) ?? [...doc.items].reverse().find((i) => i.type === "frame" && hit(i)) ?? null;
  };
  /** The next step under a step, joined to it (affectUI's + under a node). */
  const addNext = (from: CanvasItem) => {
    const [w, h] = sizeOf(from);
    add("step", from.x + w / 2, from.y + h + 70 + SIZE.step[1] / 2, w !== SIZE.step[0] ? { w } : {}, from.id);
  };

  // Moving, resizing and panning with the pointer.
  const down = (e: React.PointerEvent, id?: string, size = false) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!id) {
      if (tool !== "select" && tool !== "link") {
        const pt = at(e.clientX, e.clientY);
        if (tool === "image") return setImageAt({ ...pt, url: "" });
        return add(tool, pt.x, pt.y);
      }
      setSel(null);
      setSelLink(null);
      setEditing(null);
      drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
    } else {
      if (tool === "link") {
        if (!linkFrom) return setLinkFrom(id);
        if (linkFrom !== id && !doc.links.some((l) => l.from === linkFrom && l.to === id)) save({ ...doc, links: [...doc.links, { from: linkFrom, to: id }] });
        setLinkFrom(null);
        return setTool("select");
      }
      if (editing === id) return;
      setSel(id);
      setSelLink(null);
      const it = item(id)!;
      const [w, h] = sizeOf(it);
      drag.current = { kind: size ? "size" : "move", id, sx: e.clientX, sy: e.clientY, ox: it.x, oy: it.y, ow: w, oh: h, moved: false };
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  /** A line drawn out of a card's port: let go on another card to join them. */
  const startWire = (e: React.PointerEvent, id: string, side: Side) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const pt = world(e.clientX, e.clientY);
    setWire({ from: id, side, x: pt.x, y: pt.y, over: null });
    drag.current = { kind: "wire", id, sx: e.clientX, sy: e.clientY, ox: 0, oy: 0, moved: false };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    if (d.kind === "pan") return setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    if (d.kind === "wire") {
      const pt = world(e.clientX, e.clientY);
      return setWire((w) => (w ? { ...w, x: pt.x, y: pt.y, over: itemAt(pt, w.from)?.id ?? null } : w));
    }
    const s = (n: number) => (snap ? Math.round(n / 10) * 10 : n);
    const base = local ?? doc;
    // A frame takes what is inside it along.
    const it = base.items.find((x) => x.id === d.id);
    if (!it) return;
    if (d.kind === "size") return setLocal({ ...base, items: base.items.map((x) => (x.id === d.id ? { ...x, w: Math.max(60, s(d.ow! + dx / view.z)), h: Math.max(30, s(d.oh! + dy / view.z)) } : x)) });
    const nx = s(d.ox + dx / view.z);
    const ny = s(d.oy + dy / view.z);
    const ddx = nx - it.x;
    const ddy = ny - it.y;
    const [fw, fh] = sizeOf(it);
    const inside = it.type === "frame" ? new Set(base.items.filter((x) => x.id !== it.id && x.x >= it.x && x.y >= it.y && x.x + sizeOf(x)[0] <= it.x + fw && x.y + sizeOf(x)[1] <= it.y + fh).map((x) => x.id)) : new Set<string>();
    setLocal({ ...base, items: base.items.map((x) => (x.id === d.id ? { ...x, x: nx, y: ny } : inside.has(x.id) ? { ...x, x: x.x + ddx, y: x.y + ddy } : x)) });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "wire") {
      const w = wire;
      setWire(null);
      if (w?.over && w.over !== w.from && !doc.links.some((l) => l.from === w.from && l.to === w.over)) save({ ...doc, links: [...doc.links, { from: w.from, to: w.over }] });
      return;
    }
    if (d && d.kind !== "pan" && d.moved && local) save(local);
  };
  const wheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const r = vp.current!.getBoundingClientRect();
      const z = Math.min(3, Math.max(0.25, view.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => ({ z, x: mx - ((mx - v.x) * z) / v.z, y: my - ((my - v.y) * z) / v.z }));
    } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  };
  /** Zoom by a step about the middle of the board. */
  const zoomBy = (f: number) => {
    const el = vp.current;
    const mx = (el?.clientWidth ?? 0) / 2;
    const my = (el?.clientHeight ?? 0) / 2;
    setView((v) => {
      const z = Math.min(3, Math.max(0.25, v.z * f));
      return { z, x: mx - ((mx - v.x) * z) / v.z, y: my - ((my - v.y) * z) / v.z };
    });
  };
  useEffect(() => {
    const el = vp.current;
    if (!el) return;
    const stop = (e: WheelEvent) => (e.ctrlKey || e.metaKey) && e.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // Only for the board: focus in it, or nowhere in particular while it shows; not a menu's key, nor one already used.
      const board = document.querySelector<HTMLElement>(".art-canvas");
      const inside = e.target instanceof Node && !!board?.contains(e.target);
      if (e.defaultPrevented || typingIn(e.target) || !board || (!inside && (e.target !== document.body || !board.offsetParent))) return;
      if (inside && e.target instanceof HTMLElement && e.target.closest("button, [role=menu], [role=menuitem]") && (e.key === "Backspace" || e.key === "Delete" || e.key === "Escape")) return;
      if ((e.key === "Backspace" || e.key === "Delete") && sel) (e.preventDefault(), remove(sel), setSel(null));
      else if ((e.key === "Backspace" || e.key === "Delete") && selLink !== null) (e.preventDefault(), save({ ...doc, links: doc.links.filter((_, k) => k !== selLink) }), setSelLink(null));
      else if (e.key === "Escape") (setSel(null), setTool("select"), setLinkFrom(null));
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && sel) {
        e.preventDefault();
        const it = item(sel)!;
        const copy = { ...it, id: nid(), x: it.x + 24, y: it.y + 24 };
        save({ ...doc, items: [...doc.items, copy] });
        setSel(copy.id);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const k = ({ v: "select", f: "frame", t: "text", o: "shape", n: "note", s: "step", l: "link", i: "image" } as Record<string, Tool>)[e.key.toLowerCase()];
        if (k) setTool(k);
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
  // Fit what's there into view when it opens.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !doc.items.length || !vp.current) return;
    fitted.current = true;
    fit(true);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Everything in view (the Fit button). On opening, never so small its words can't be read: under 75% it opens at 75% on the
   * board's top-left, its first frame, and the rest is a scroll or a Fit away (design audit, 2026-11-30: it opened at 51%).
   */
  const fit = (opening = false) => {
    const el = vp.current;
    if (!el || !doc.items.length) return;
    // Clear of the palette at the left when it is open and there is room (on a narrow board it floats over), and of the toolbar.
    const left = paletteOn && el.clientWidth >= 640 ? 204 : 0;
    const v = fitView(doc.items, el.clientWidth - left, el.clientHeight - 56, 48, 1.2, 0.3);
    if (opening && v.z < 0.75) {
      const x0 = Math.min(...doc.items.map((it) => it.x));
      const y0 = Math.min(...doc.items.map((it) => it.y));
      return setView({ z: 0.75, x: left + 48 - x0 * 0.75, y: 48 - y0 * 0.75 });
    }
    setView({ ...v, x: v.x + left });
  };

  // A mate changing it: its change drawn landed on the board while it writes it, what it touches in its colour (live-draft.ts).
  const landing = p.here.find((x) => x.live && x.act === "edit" && draws(x.draft));
  const shown = useHeld(useMemo(() => (landing?.draft && !local ? landedCanvas(p.edit.body, landing.draft) : null), [landing?.draft, local, p.edit.body]), p.edit.body);
  const board = shown?.doc ?? doc;
  const tags = useMemo(() => tagsOf(board), [board]);

  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const getAnchor = (pr: ArtifactPresence) => {
    if (shown?.newest && landing && pr.lane === landing.lane) return page.current?.querySelector(`[data-item="${CSS.escape(shown.newest)}"]`) ?? null;
    let words = pr.anchor ?? "";
    if (!words && pr.typing) {
      const m = [...pr.typing.matchAll(/"text"\s*:\s*"((?:[^"\\]|\\.)*)/g)].at(-1);
      words = m?.[1] ?? "";
    }
    const tx = words.replace(/\\n/g, " ").trim().toLowerCase();
    if (!tx) return null;
    const it = [...board.items].reverse().find((x) => (x.text ?? "").toLowerCase().includes(tx.slice(0, 40)) || tx.includes((x.text ?? "").toLowerCase().slice(0, 40) || "\u0000"));
    return it ? (page.current?.querySelector(`[data-item="${CSS.escape(it.id)}"]`) ?? null) : null;
  };
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, tick: `${view.x},${view.y},${view.z},${p.edit.body.length},${shown?.newest ?? ""},${board.items.length}`, getAnchor });
  const counts = useMemo(() => {
    const n = (t: CanvasItem["type"]) => doc.items.filter((x) => x.type === t).length;
    const parts: string[] = [];
    if (n("frame")) parts.push(`${n("frame")} frame${n("frame") === 1 ? "" : "s"}`);
    if (n("step")) parts.push(`a flow of ${n("step")} step${n("step") === 1 ? "" : "s"}`);
    if (n("note")) parts.push(`${n("note")} note${n("note") === 1 ? "" : "s"}`);
    if (n("shape")) parts.push(`${n("shape")} shape${n("shape") === 1 ? "" : "s"}`);
    if (n("image")) parts.push(`${n("image")} picture${n("image") === 1 ? "" : "s"}`);
    return parts.join(" · ") || "Empty";
  }, [doc]);
  const selected = item(sel);
  const home = homeMate(p.a, p.mates);
  /**
   * The selection's bar: beside it, under it (clear of a step's + button) or over it, the first of those that covers no other card
   * and stays on the board (over it, it would cover the step before); else the first on the board.
   */
  const floatAt = (it: CanvasItem): React.CSSProperties => {
    const [w, h] = sizeOf(it);
    const W = vp.current?.clientWidth ?? 0;
    const H = (vp.current?.clientHeight ?? 0) - 64;
    const need = it.type === "note" || it.type === "shape" || it.type === "frame" ? 330 : 190;
    const sx = view.x + it.x * view.z;
    const sy = view.y + it.y * view.z;
    const left = Math.max(4, Math.min(sx, W - need - 4));
    const spots = [
      { left: sx + w * view.z + 14, top: sy + (h * view.z) / 2 - 19 },
      { left, top: sy + h * view.z + (it.type === "step" ? 44 * view.z + 6 : 10) },
      { left, top: sy - (tags.has(it.id) ? 70 : 48) },
    ];
    const fits = (r: { left: number; top: number }) => r.left >= 0 && r.left + need <= W && r.top >= 4 && r.top + 38 <= H;
    const clear = (r: { left: number; top: number }) =>
      !board.items.some((o) => {
        if (o.id === it.id || o.type === "frame") return false;
        const [ow, oh] = sizeOf(o);
        const ox = view.x + o.x * view.z;
        const oy = view.y + (o.y - (tags.has(o.id) ? 24 : 0)) * view.z;
        return r.left < ox + ow * view.z && r.left + need > ox && r.top < oy + oh * view.z && r.top + 38 > oy;
      });
    return spots.find((r) => fits(r) && clear(r)) ?? spots.find(fits) ?? spots[2]!;
  };

  const wirePath = wire ? (() => {
    const a = item(wire.from);
    if (!a) return null;
    const over = item(wire.over);
    if (over) return { path: linkCurve(a, over).path };
    const s = portOf(a, wire.side);
    const back: Side = Math.abs(wire.x - s.x) > Math.abs(wire.y - s.y) ? (wire.x > s.x ? "left" : "right") : wire.y > s.y ? "top" : "bottom";
    return { path: curve(s, wire.side, { x: wire.x, y: wire.y }, back).path };
  })() : null;

  // A kind dragged in from the palette, or pressed to place with a click.
  const fromPalette = (e: React.PointerEvent, type: Tool) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
      moved = true;
      setGhost({ type, x: ev.clientX, y: ev.clientY });
    };
    const fin = (ev: PointerEvent) => {
      removeEventListener("pointermove", mv);
      removeEventListener("pointerup", fin);
      setGhost(null);
      if (!moved) return (setTool((t) => (t === type ? "select" : type)), setLinkFrom(null));
      const r = vp.current?.getBoundingClientRect();
      if (!r || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
      const pt = at(ev.clientX, ev.clientY);
      if (type === "image") return setImageAt({ ...pt, url: "" });
      if (type !== "select" && type !== "link") add(type, pt.x, pt.y);
    };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", fin);
  };

  useInMore(() => [
    { label: "Copy as an outline", icon: "copy" as IconName, onSelect: () => copyText(outline(doc), "Copied as an outline") },
    { label: "JSON", icon: "download" as IconName, onSelect: () => download(`${fileName(p.a.title)}.json`, JSON.stringify(doc, null, 2), "application/json") },
  ]);
  return (
    <div className="art-canvas">
      <div
        className={`art-canvas-vp tool-${tool}${snap ? " snap" : ""}${wire ? " wiring" : ""}`}
        ref={vp}
        onPointerDown={(e) => down(e)}
        onPointerMove={move}
        onPointerUp={up}
        onWheel={wheel}
        style={{ ["--z" as string]: view.z, backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${20 * view.z}px ${20 * view.z}px`, ...(landing ? { ["--who" as string]: colourOf(landing.lane) } : {}) }}
      >
        <div className="art-paper art-canvas-layer" ref={layer}>
          <div className="art-world" ref={page} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
            <Links doc={board} sel={selLink} ghost={wirePath} onPick={(k, e) => (e.stopPropagation(), setSelLink(k), setSel(null))} />
            {board.items.map((it) => {
              const [w, h] = sizeOf(it);
              const on = sel === it.id;
              const live = shown ? (shown.ghosts.has(it.id) ? " is-ghost" : shown.changed.has(it.id) ? " is-changed" : "") : "";
              return (
                <div
                  key={it.id}
                  data-item={it.id}
                  className={itemClass(it, `${on ? " on" : ""}${linkFrom === it.id ? " linking" : ""}${wire?.over === it.id ? " drop" : ""}${live}${shown && !parsed.items.some((x) => x.id === it.id) ? " is-new" : ""}`)}
                  style={{ left: it.x, top: it.y, width: w, height: h }}
                  onPointerDown={(e) => down(e, it.id)}
                  onDoubleClick={(e) => (e.stopPropagation(), it.type !== "image" && setEditing(it.id))}
                >
                  <ItemInner it={it} tag={tags.get(it.id)} editor={editing === it.id ? <ItemText it={it} onDone={(text) => (change(it.id, { text }), setEditing(null))} /> : undefined} />
                  {it.type !== "frame" && editing !== it.id && SIDES.map((s) => <span key={s} className={`art-port p-${s}`} onPointerDown={(e) => startWire(e, it.id, s)} aria-hidden="true" />)}
                  {on && <span className="art-size" onPointerDown={(e) => down(e, it.id, true)} aria-hidden="true" />}
                  {on && it.type === "step" && !editing && (
                    <button type="button" className="art-add-next" onPointerDown={(e) => e.stopPropagation()} onClick={() => addNext(it)} aria-label="Add the next step" title="Add the next step">
                      <Icon name="plus" size={12} />
                    </button>
                  )}
                </div>
              );
            })}
            <LinkPills doc={board} sel={selLink} />
          </div>
          <div className="art-layer">
            <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} caret={false} />
            {selected && !editing && !drag.current && (
              <div className="art-float" style={floatAt(selected)} onPointerDown={(e) => e.stopPropagation()}>
                {(selected.type === "note" || selected.type === "shape" || selected.type === "frame") && (
                  <>
                    {COLOURS.map((c) => (
                      <button key={c} type="button" className={`art-swatch c-${c}${selected.color === c ? " on" : ""}`} aria-label={c} onClick={() => change(selected.id, { color: c })} />
                    ))}
                    <span className="art-float-sep" />
                  </>
                )}
                {selected.type === "shape" && (
                  <MenuButton className="art-tbtn" label="Shape" text={selected.shape ?? "rect"} width={150} items={() => (["rect", "ellipse", "diamond"] as const).map((s) => ({ label: s === "rect" ? "Rectangle" : s === "ellipse" ? "Ellipse" : "Diamond", checked: selected.shape === s, onSelect: () => change(selected.id, { shape: s }) }))} />
                )}
                <button type="button" className="art-tbtn" onClick={() => setEditing(selected.id)}>
                  Edit
                </button>
                {home && (
                  <button type="button" className="art-tbtn" onClick={() => void p.ask(home, selected.text ?? "", `About "${selected.text ?? "this"}" on the canvas: build on it.`, true)} title={`Ask ${nameOf(home)} to build on it`}>
                    <Who lane={home} size={14} />
                    Ask
                  </button>
                )}
                <button type="button" className="icon-btn tiny" aria-label="Delete" onClick={() => (remove(selected.id), setSel(null))}>
                  <Icon name="trash" size={12} />
                </button>
              </div>
            )}
            {selLink !== null && doc.links[selLink] && item(doc.links[selLink]!.from) && item(doc.links[selLink]!.to) && (
              <LinkLabel
                at={(() => {
                  const l = doc.links[selLink]!;
                  const d = linkCurve(item(l.from)!, item(l.to)!);
                  return { x: view.x + d.mx * view.z, y: view.y + d.my * view.z };
                })()}
                value={doc.links[selLink]!.label ?? ""}
                onDone={(label) => save({ ...doc, links: doc.links.map((l, k) => (k === selLink ? { ...l, ...(label ? { label } : { label: undefined }) } : l)) })}
                onDelete={() => (save({ ...doc, links: doc.links.filter((_, k) => k !== selLink) }), setSelLink(null))}
              />
            )}
            {imageAt && (
              <form
                className="art-float"
                style={{ left: view.x + imageAt.x * view.z - 120, top: view.y + imageAt.y * view.z }}
                onPointerDown={(e) => e.stopPropagation()}
                onSubmit={(e) => {
                  e.preventDefault();
                  add("image", imageAt.x, imageAt.y, imageAt.url.trim() ? { src: imageAt.url.trim() } : { color: "blue" });
                  setImageAt(null);
                }}
              >
                <input autoFocus value={imageAt.url} placeholder="Picture address (https://…), or leave empty" onChange={(e) => setImageAt({ ...imageAt, url: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setImageAt(null)} aria-label="Picture address" />
                <button type="submit" className="btn small">
                  Add
                </button>
              </form>
            )}
          </div>
        </div>
        {!board.items.length && (
          <div className="art-canvas-empty">
            <b>An empty canvas</b>
            <span>Drag a step or a note in from Add, or ask a mate to sketch a flow.</span>
          </div>
        )}
        {paletteOn && (
          <div className="art-palette" role="toolbar" aria-label="Add to the canvas" onPointerDown={(e) => e.stopPropagation()}>
            <div className="art-palette-head">
              <span>Add</span>
              <button type="button" className="icon-btn tiny" aria-label="Close Add" onClick={() => showPalette(false)}>
                <Icon name="x" size={12} />
              </button>
            </div>
            <span className="art-palette-h">Flow</span>
            {KINDS.slice(0, 1).map((k) => (
              <PaletteRow key={k.id} k={k} on={tool === k.id} onDown={(e) => fromPalette(e, k.id)} onPick={() => setTool(tool === k.id ? "select" : k.id)} />
            ))}
            <span className="art-palette-h">Board</span>
            {KINDS.slice(1).map((k) => (
              <PaletteRow key={k.id} k={k} on={tool === k.id} onDown={(e) => fromPalette(e, k.id)} onPick={() => setTool(tool === k.id ? "select" : k.id)} />
            ))}
          </div>
        )}
        <div className="art-tools" role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className={`is-add${paletteOn ? " on" : ""}`} aria-pressed={paletteOn} title="Add" aria-label="Add" onClick={() => showPalette(!paletteOn)}>
            <Icon name="plus" size={15} />
          </button>
          <button type="button" className={tool === "select" ? "on" : ""} aria-pressed={tool === "select"} title="Select (V)" aria-label="Select" onClick={() => (setTool("select"), setLinkFrom(null))}>
            <Icon name="pointer" size={15} />
          </button>
          <button type="button" className={tool === "link" ? "on" : ""} aria-pressed={tool === "link"} title="Connector (L)" aria-label="Connector" onClick={() => (setTool(tool === "link" ? "select" : "link"), setLinkFrom(null))}>
            <Icon name="link" size={15} />
          </button>
          <button type="button" className="is-extra" title={selected ? "Comment on it" : "Comment"} aria-label="Comment" onClick={() => p.comment(selected?.text ?? "")}>
            <Icon name="message" size={15} />
          </button>
          <span className="art-tools-sep" />
          <button type="button" title="Fit to screen" aria-label="Fit to screen" onClick={() => fit()}>
            <Icon name="shrink" size={14} />
          </button>
          <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / 1.2)}>
            <Icon name="minus" size={14} />
          </button>
          <button type="button" className="art-zoom-n" onClick={() => setView((v) => ({ ...v, z: 1 }))} title="Zoom to 100%">
            {Math.round(view.z * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(1.2)}>
            <Icon name="plus" size={14} />
          </button>
          <span className="art-tools-sep is-extra" />
          <button type="button" className={`is-extra${snap ? " on" : ""}`} aria-pressed={snap} title="Snap to the grid" aria-label="Snap to the grid" onClick={() => setSnap((s) => !s)}>
            <span className="art-tool-g">#</span>
          </button>
        </div>
        {tool === "link" && <div className="art-canvas-tip">{linkFrom ? "Now click where it goes" : "Click where the line starts, or drag from a card's dot"}</div>}
        {tool !== "select" && tool !== "link" && <div className="art-canvas-tip">Click to place {KINDS.find((k) => k.id === tool)?.label.toLowerCase() ?? "it"}</div>}
      </div>
      {ghost && (
        <div className="art-drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
          <div className={itemClass({ id: "g", type: ghost.type as CanvasItem["type"], x: 0, y: 0, ...(ghost.type === "note" ? { color: "yellow" } : {}) })} style={{ position: "relative", width: SIZE[ghost.type as CanvasItem["type"]][0] * view.z, height: SIZE[ghost.type as CanvasItem["type"]][1] * view.z }}>
            <ItemInner it={{ id: "g", type: ghost.type as CanvasItem["type"], x: 0, y: 0, text: ghost.type === "frame" ? "Frame" : KINDS.find((k) => k.id === ghost.type)?.label }} />
          </div>
        </div>
      )}
      <InFoot>
        <span>{counts}</span>
      </InFoot>
    </div>
  );
}

function PaletteRow({ k, on, onDown, onPick }: { k: (typeof KINDS)[number]; on: boolean; onDown: (e: React.PointerEvent) => void; onPick: () => void }) {
  return (
    // Enter or Space picks it as the tool, as its key does; a pointer drags it in (onDown).
    <button type="button" className={`art-palette-row${on ? " on" : ""}`} aria-pressed={on} title={`Drag in, or press then click to place (${k.key})`} onPointerDown={onDown} onClick={(e) => e.detail === 0 && onPick()}>
      <span className="art-pal-ic">{glyph(k.icon, 14)}</span>
      <span>{k.label}</span>
      <kbd>{k.key}</kbd>
    </button>
  );
}

function ItemText({ it, onDone }: { it: CanvasItem; onDone: (text: string) => void }) {
  const [v, setV] = useState(it.text ?? "");
  const gone = useRef(false);
  return (
    <textarea
      className="art-item-in"
      autoFocus
      value={v}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(gone.current ? (it.text ?? "") : v)}
      onKeyDown={(e) => {
        // Escape puts its words back as they were; Enter (or clicking away) keeps the new ones.
        if (e.key === "Escape") (e.preventDefault(), (gone.current = true), (e.currentTarget as HTMLTextAreaElement).blur());
        else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && it.type !== "note") (e.preventDefault(), (e.currentTarget as HTMLTextAreaElement).blur());
      }}
      aria-label="Its words"
    />
  );
}

function LinkLabel({ at, value, onDone, onDelete }: { at: { x: number; y: number }; value: string; onDone: (v: string) => void; onDelete: () => void }) {
  const [v, setV] = useState(value);
  return (
    <form className="art-float" style={{ left: at.x - 110, top: at.y + 14 }} onPointerDown={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), onDone(v.trim()))}>
      <input value={v} placeholder="Label (yes, no, then…)" onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onDone(v.trim())} aria-label="Line label" />
      <button type="button" className="icon-btn tiny" aria-label="Delete line" onClick={onDelete}>
        <Icon name="trash" size={12} />
      </button>
    </form>
  );
}

/** The canvas as an outline: frames with what is in them, then the flow's steps in order. */
function outline(doc: CanvasDoc): string {
  const lines: string[] = [];
  const frames = doc.items.filter((i) => i.type === "frame");
  const inFrame = (f: CanvasItem, i: CanvasItem) => i.x >= f.x && i.y >= f.y && i.x <= f.x + sizeOf(f)[0] && i.y <= f.y + sizeOf(f)[1];
  for (const f of frames) {
    lines.push(`# ${f.text || "Frame"}`);
    for (const i of doc.items.filter((x) => x.type !== "frame" && inFrame(f, x))) lines.push(`- ${i.text ?? ""}${i.sub ? ` (${i.sub})` : ""}`);
  }
  const loose = doc.items.filter((i) => i.type !== "frame" && !frames.some((f) => inFrame(f, i)));
  for (const i of loose) lines.push(`- ${i.text ?? ""}`);
  for (const l of doc.links) lines.push(`${doc.items.find((x) => x.id === l.from)?.text ?? l.from} → ${doc.items.find((x) => x.id === l.to)?.text ?? l.to}${l.label ? ` (${l.label})` : ""}`);
  return lines.join("\n");
}

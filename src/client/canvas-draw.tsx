import type { ReactNode } from "react";
import type { CanvasDoc, CanvasItem } from "../artifact-model.js";
import { Icon, type IconName } from "./icons.js";
import { tintOf } from "./work-kit.js";
import "./canvas-draw.css";

/**
 * How a Canvas is drawn, shared by its editor (work-canvas.tsx) and by a mate making or changing one live (work-live.tsx), in
 * affectUI's Workflow Builder look rebuilt in Friday's own tokens (Arun, 2026-11-30: "can we use like actual UI components like
 * affectUI for the canvas stuff like for the workflow and other things as well", then "Rebuild in their style"): clean cards on a
 * dotted board, a small caps tag over a step that has one, smooth curves between hollow port dots, and labels in pills.
 */

export const SIZE: Record<CanvasItem["type"], [number, number]> = { frame: [440, 320], step: [260, 64], note: [180, 140], text: [220, 40], shape: [170, 100], image: [230, 150] };
export const sizeOf = (i: CanvasItem): [number, number] => [i.w ?? SIZE[i.type][0], i.h ?? SIZE[i.type][1]];

export type Tag = { label: string; tint: string; icon: IconName | null };

/**
 * A step's tag: its own (`tag`, said by the mate), else where it stands in the flow when the canvas has lines: where it starts,
 * a question that branches, where it ends. Steps in the middle have none, so the tags say something.
 */
export function tagsOf(doc: CanvasDoc): Map<string, Tag> {
  const out = new Map<string, Tag>();
  const into = new Map<string, number>();
  const outOf = new Map<string, number>();
  for (const l of doc.links) (into.set(l.to, (into.get(l.to) ?? 0) + 1), outOf.set(l.from, (outOf.get(l.from) ?? 0) + 1));
  for (const it of doc.items) {
    if (it.tag) {
      const w = it.tag.toLowerCase();
      out.set(it.id, { label: it.tag, tint: /trigger|start|when/.test(w) ? "blue" : /agent|ai|model/.test(w) ? "purple" : /logic|branch|if|decision/.test(w) ? "amber" : /action|send|done|end/.test(w) ? "green" : /tool/.test(w) ? "gray" : tintOf(it.tag), icon: null });
      continue;
    }
    if (it.type !== "step" || !doc.links.length) continue;
    const i = into.get(it.id) ?? 0;
    const o = outOf.get(it.id) ?? 0;
    if (/\?\s*$/.test(it.text ?? "") || o >= 2) out.set(it.id, { label: "Decision", tint: "amber", icon: "gitBranch" });
    else if (!i && o) out.set(it.id, { label: "Start", tint: "blue", icon: "play" });
    else if (i && !o) out.set(it.id, { label: "End", tint: "green", icon: "check" });
  }
  return out;
}

/** An item's class names: its kind, shape and colour, and the states it is in. */
export const itemClass = (it: CanvasItem, more = "") => `art-item-c t-${it.type}${it.shape ? ` s-${it.shape}` : ""} c-${it.color ?? "none"}${more}`;

/** What is inside an item's card: a picture, a frame's name, or its words (a step with its icon and small line). */
export function ItemInner({ it, tag, editor }: { it: CanvasItem; tag?: Tag; /** Its words being typed by the person, in place of them. */ editor?: ReactNode }) {
  if (it.type === "image") return it.src ? <img src={it.src} alt={it.text ?? ""} draggable={false} /> : <span className="art-img-ph" />;
  if (it.type === "frame") return <span className="art-frame-label">{editor ?? (it.text || "Frame")}</span>;
  return (
    <>
      {tag && (
        <span className={`art-tag tint-${tag.tint}`} data-no-find>
          {tag.label}
        </span>
      )}
      {editor ?? (
        <>
          {it.type === "step" && (
            <span className="art-step-ic" data-no-find>
              {tag?.icon ? <Icon name={tag.icon} size={13} /> : /\?\s*$/.test(it.text ?? "") ? <Icon name="help" size={13} /> : it.sub && /%/.test(it.sub) ? <Icon name="chart" size={13} /> : <i className="art-step-dot" />}
            </span>
          )}
          <span className="art-item-words">
            <span className="art-item-t">{it.text}</span>
            {it.sub && <small>{it.sub}</small>}
          </span>
        </>
      )}
    </>
  );
}

export type Pt = { x: number; y: number };
export type Side = "top" | "right" | "bottom" | "left";

/** Where a side's port is on an item. */
export function portOf(it: CanvasItem, side: Side): Pt {
  const [w, h] = sizeOf(it);
  return side === "top" ? { x: it.x + w / 2, y: it.y } : side === "bottom" ? { x: it.x + w / 2, y: it.y + h } : side === "left" ? { x: it.x, y: it.y + h / 2 } : { x: it.x + w, y: it.y + h / 2 };
}

const out: Record<Side, Pt> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** A smooth curve leaving `s` along its side and arriving at `e` along its own: the line's path and its middle, for its label. */
export function curve(s: Pt, ss: Side, e: Pt, es: Side) {
  const d = Math.max(28, Math.min(140, Math.hypot(e.x - s.x, e.y - s.y) / 2));
  const c1 = { x: s.x + out[ss].x * d, y: s.y + out[ss].y * d };
  const c2 = { x: e.x + out[es].x * d, y: e.y + out[es].y * d };
  // The curve's own middle (t = .5), where its label sits on it.
  const mx = (s.x + 3 * c1.x + 3 * c2.x + e.x) / 8;
  const my = (s.y + 3 * c1.y + 3 * c2.y + e.y) / 8;
  return { path: `M${s.x},${s.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${e.x},${e.y}`, mx, my, s, e };
}

/** A line between two items: from the side of one facing the other, to the facing side of the other, as a curve. */
export function linkCurve(a: CanvasItem, b: CanvasItem) {
  const [aw, ah] = sizeOf(a);
  const [bw, bh] = sizeOf(b);
  const dx = b.x + bw / 2 - (a.x + aw / 2);
  const dy = b.y + bh / 2 - (a.y + ah / 2);
  // Stacked (more apart up and down than across, allowing for their widths): bottom to top; else side to side.
  const vertical = Math.abs(dy) - (ah + bh) / 4 >= Math.abs(dx) - (aw + bw) / 4;
  const [ss, es]: [Side, Side] = vertical ? (dy > 0 ? ["bottom", "top"] : ["top", "bottom"]) : dx > 0 ? ["right", "left"] : ["left", "right"];
  return curve(portOf(a, ss), ss, portOf(b, es), es);
}

/**
 * The lines, under the items: each a curve between hollow port dots, dashed when it is a maybe; `fresh` ones draw themselves in.
 * `onPick` makes them pressable (the editor), with a wider invisible stroke to catch the pointer.
 */
export function Links({ doc, sel, fresh, onPick, ghost }: { doc: CanvasDoc; sel?: number | null; fresh?: ReadonlySet<string>; onPick?: (k: number, e: React.PointerEvent) => void; /** A line being dragged out from a port, to the pointer. */ ghost?: { path: string } | null }) {
  const byId = new Map(doc.items.map((i) => [i.id, i]));
  return (
    <svg className="art-links" width="1" height="1" overflow="visible" aria-hidden="true">
      {doc.links.map((l, k) => {
        const a = byId.get(l.from);
        const b = byId.get(l.to);
        if (!a || !b) return null;
        const c = linkCurve(a, b);
        const isNew = fresh?.has(`${l.from}>${l.to}`);
        return (
          <g key={`${l.from}>${l.to}>${k}`} className={`art-link-g${sel === k ? " on" : ""}${isNew ? " is-new" : ""}${onPick ? " pick" : ""}`} onPointerDown={onPick ? (e) => onPick(k, e) : undefined}>
            {onPick && <path d={c.path} className="art-link-hit" />}
            <path d={c.path} className="art-link" pathLength={1} strokeDasharray={l.label === "maybe" || l.label === "later" ? "0.02 0.02" : undefined} />
            <circle cx={c.s.x} cy={c.s.y} r={3.6} className="art-port-dot" />
            <circle cx={c.e.x} cy={c.e.y} r={3.6} className="art-port-dot" />
          </g>
        );
      })}
      {ghost && <path d={ghost.path} className="art-link art-link-ghost" />}
    </svg>
  );
}

/** The lines' labels, as pills on their curves (HTML over the lines, so they read at any zoom). */
export function LinkPills({ doc, sel, fresh }: { doc: CanvasDoc; sel?: number | null; fresh?: ReadonlySet<string> }) {
  const byId = new Map(doc.items.map((i) => [i.id, i]));
  return (
    <>
      {doc.links.map((l, k) => {
        const a = byId.get(l.from);
        const b = byId.get(l.to);
        if (!a || !b || !l.label) return null;
        const c = linkCurve(a, b);
        return (
          <span key={`${l.from}>${l.to}>${k}`} className={`art-link-pill${sel === k ? " on" : ""}${fresh?.has(`${l.from}>${l.to}`) ? " is-new" : ""}`} style={{ left: c.mx, top: c.my }}>
            {l.label}
          </span>
        );
      })}
    </>
  );
}

/** The box around some items, for fitting them into a view. */
export function boundsOf(items: readonly CanvasItem[]) {
  if (!items.length) return null;
  return {
    minX: Math.min(...items.map((i) => i.x)),
    minY: Math.min(...items.map((i) => i.y - (i.type === "frame" ? 30 : 0))),
    maxX: Math.max(...items.map((i) => i.x + sizeOf(i)[0])),
    maxY: Math.max(...items.map((i) => i.y + sizeOf(i)[1])),
  };
}

/** The view (offset and zoom) that fits `items` into a box `w`×`h`, with `pad` around, never closer than `most`. */
export function fitView(items: readonly CanvasItem[], w: number, h: number, pad = 40, most = 1.2, least = 0.2) {
  const b = boundsOf(items);
  if (!b) return { x: pad, y: pad, z: 1 };
  const bw = b.maxX - b.minX || 1;
  const bh = b.maxY - b.minY || 1;
  const z = Math.min(most, Math.max(least, Math.min((w - pad * 2) / bw, (h - pad * 2) / bh)));
  return { z, x: (w - bw * z) / 2 - b.minX * z, y: (h - bh * z) / 2 - b.minY * z };
}

// The code map as a repo map (code-map-route.ts; Arun, 2026-11-28, mockup A with its lines "better placed and not crowd stuff"):
// tiles in rows by band that never overlap, and a picked part's lines that keep to the gaps, never crossing a tile.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Band } from "../src/code-map.js";
import { repoLayout, ROUTE, routeLinks, type MapLayout, type Tile } from "../src/code-map-route.js";

const BANDS: Band[] = ["start", "middle", "base", "apart"];
/** A made-up repo: n parts, a seeded spread of sizes and bands, and links going down the bands (and some sideways). */
function repo(n: number, seed: number) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
  const parts = Array.from({ length: n }, (_, i) => ({ lines: Math.round(80 + rnd() * 4000), band: i < 2 ? "start" : i === n - 1 ? "apart" : BANDS[Math.floor(rnd() * 3)]! }));
  const links: [number, number][] = [];
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (a !== b && parts[a]!.band !== "apart" && parts[b]!.band !== "apart" && rnd() < 0.25) links.push([a, b]);
  return { parts, links };
}
const boxes = (l: MapLayout): Tile[] => [...l.tiles.filter((t): t is Tile => !!t), ...l.more.map((m) => m.tile)];

/** Whether an upright or level stretch from a to b runs through a tile's inside (its edges don't count). */
function crosses(a: [number, number], b: [number, number], t: Tile) {
  const e = 0.5;
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return x1 > t.x + e && x0 < t.x + t.w - e && y1 > t.y + e && y0 < t.y + t.h - e;
}

test("tiles: rows by band top to bottom, none overlapping, every tile inside the width, none under the least size", () => {
  for (const [n, seed, w, h] of [[6, 1, 700, 420], [14, 7, 760, 460], [32, 3, 900, 520], [32, 11, 520, 420]] as const) {
    const { parts } = repo(n, seed);
    const l = repoLayout(parts, w, h);
    const all = boxes(l);
    for (const t of all) assert.ok(t.x >= ROUTE.side - 0.01 && t.x + t.w <= l.width + 0.01, `inside the width: ${JSON.stringify(t)}`);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i]!, all[j]!];
        assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01, `no overlap (${n} parts)`);
      }
    const order = l.rows.map((r) => BANDS.indexOf(r.band));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "start, middle, base, then apart");
    for (const t of l.tiles) if (t && l.rows[t.row]!.band !== "apart") assert.ok(t.w >= Math.min(ROUTE.minW, 80) - 0.01 && t.h >= ROUTE.minH - 0.01, "not under the least size");
    // Every part is a tile or counted in its band's "+N more".
    const folded = new Set(l.more.flatMap((m) => m.parts));
    parts.forEach((_, i) => assert.ok(l.tiles[i] || folded.has(i), `part ${i} shown or folded`));
  }
});

test("lines keep to the gaps: whichever part is picked, no line crosses a tile, and each starts and ends on its two tiles' edges", () => {
  for (const [n, seed, w, h] of [[8, 2, 720, 440], [16, 5, 800, 480], [24, 9, 900, 520], [32, 13, 640, 460]] as const) {
    const { parts, links } = repo(n, seed);
    const l = repoLayout(parts, w, h);
    const all = boxes(l);
    for (let sel = 0; sel < n; sel++) {
      if (!l.tiles[sel]) continue;
      const mine = [...links.filter(([a]) => a === sel).map(([, b]) => ({ to: b, kind: "uses" as const })), ...links.filter(([, b]) => b === sel).map(([a]) => ({ to: a, kind: "by" as const }))];
      for (const r of routeLinks(l, sel, mine)) {
        for (let k = 1; k < r.pts.length; k++) {
          const [a, b] = [r.pts[k - 1]!, r.pts[k]!];
          assert.ok(a[0] === b[0] || a[1] === b[1], "square turns only");
          for (const t of all) assert.ok(!crosses(a, b, t), `part ${sel} → ${r.to} crosses a tile at stretch ${k}: ${JSON.stringify([a, b])} through ${JSON.stringify(t)}`);
        }
        const S = l.tiles[sel]!;
        const T = l.tiles[r.to]!;
        const onEdge = (p: [number, number], t: Tile) => (Math.abs(p[1] - t.y) < 0.6 || Math.abs(p[1] - t.y - t.h) < 0.6 || Math.abs(p[0] - t.x) < 0.6 || Math.abs(p[0] - t.x - t.w) < 0.6) && p[0] >= t.x - 0.6 && p[0] <= t.x + t.w + 0.6 && p[1] >= t.y - 0.6 && p[1] <= t.y + t.h + 0.6;
        assert.ok(onEdge(r.pts[0]!, S), "starts on the picked tile's edge");
        assert.ok(onEdge(r.pts[r.pts.length - 1]!, T), "ends on the other tile's edge");
      }
    }
  }
});

test("next-door tiles are bridged straight across; a row two away goes by the lane at the left", () => {
  const parts = [
    { lines: 3000, band: "start" as Band },
    { lines: 2000, band: "middle" as Band },
    { lines: 1500, band: "middle" as Band },
    { lines: 1000, band: "base" as Band },
  ];
  const l = repoLayout(parts, 700, 420);
  const routes = routeLinks(l, 1, [
    { to: 2, kind: "uses" },
    { to: 3, kind: "uses" },
    { to: 0, kind: "by" },
  ]);
  const bridge = routes.find((r) => r.to === 2)!;
  assert.equal(bridge.pts.length, 2, "one straight stretch");
  assert.equal(bridge.pts[0]![1], bridge.pts[1]![1], "level");
  const far = routeLinks(l, 0, [{ to: 3, kind: "uses" }])[0]!;
  assert.ok(far.pts.some(([x]) => x < ROUTE.side), "down the lane at the left");
});

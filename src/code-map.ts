import type { CodeGraph } from "./code-graph.js";

/**
 * Deep Dive's code map, worked out from the graph of which file uses which (code-graph.ts; Arun, 2026-11-22: "visualizing or making
 * a web of connections or showing how your code works for the deep dive", then "Both, a switch"): the repo's parts, the links between
 * them, and the two ways of laying them out, Flow and Web. Pure, so the page draws it and the tests check it.
 *
 * Parts are the ones Deep Dive's pages already explain: each page's own files seed a part named as the page is, and every other
 * file joins the part it is most linked to; what is linked to none is grouped by its folder. So a part reads "Session core" and
 * opens on its page, rather than "src" holding four hundred files.
 */

export interface MapPage {
  id: string;
  title: string;
  /** What a reader learns on the page: said on its part's tile. */
  purpose?: string;
  files: string[];
}
/**
 * Where a part sits in the whole, read from its links (Arun, 2026-11-23: the map was "lacking basically everything, design, logic,
 * UX"): where the code starts (nothing in the repo uses it), the middle, what it rests on (it uses nothing of the repo's), and what
 * stands apart (linked to nothing). Parts that use one another in a ring share a band, since neither comes first.
 */
export type Band = "start" | "middle" | "base" | "apart";
export const BAND_WORDS: Record<Band, string> = { start: "Starts here", middle: "In the middle", base: "Foundations", apart: "Stands apart" };
export const BAND_SAYS: Record<Band, string> = {
  start: "Nothing else in the repo uses these",
  middle: "Used from above, using what's below",
  base: "Used by the rest, using nothing of their own",
  apart: "Linked to no other part",
};
export interface Part {
  id: string;
  name: string;
  /** The Deep Dive page that explains it, when one does. */
  page?: string;
  /** That page's purpose, in a sentence. */
  purpose?: string;
  /** Named after its folder, with no page about it. */
  folder: boolean;
  band: Band;
  /** Steps from where the code starts, following what uses what (rings counted once). */
  depth: number;
  /** The ring of parts that use one another it is in (an index into `rings`), or -1. */
  ring: number;
  /** Parts it uses, and parts that use it. */
  uses: number;
  usedBy: number;
  /** Indexes into the graph's files. */
  files: number[];
  lines: number;
}
export interface PartLink {
  from: number;
  to: number;
  /** Imports from one part's files to the other's. */
  n: number;
}
export interface CodeMapModel {
  parts: Part[];
  links: PartLink[];
  /** Each file's part, by its index in the graph's files. */
  partOf: number[];
  /** Parts that use one another, directly or round a loop: two or more each, the biggest first. */
  rings: number[][];
}

/** Parts past this are hard to read on one map: the smallest folder parts are gathered into "Other files". */
export const MAX_PARTS = 32;
const folderOf = (file: string) => {
  const parts = file.split("/");
  return parts.length <= 1 ? "." : parts.length === 2 ? parts[0]! : `${parts[0]}/${parts[1]}`;
};
const BOOKENDS = new Set(["overview", "glossary"]);

export function buildMap(graph: CodeGraph, pages: readonly MapPage[] = []): CodeMapModel {
  const n = graph.files.length;
  const label = new Array<string>(n).fill("");
  const index = new Map(graph.files.map((f, i) => [f, i]));
  // Seeds: each page's own files (the overview and glossary cover everything, so seed nothing). A file two pages name goes to the
  // page about fewer files, the more particular one.
  const named = pages.filter((p) => !BOOKENDS.has(p.id) && p.files.length);
  const bySize = [...named].sort((a, b) => b.files.length - a.files.length);
  for (const p of bySize) for (const f of p.files) if (index.has(f)) label[index.get(f)!] = `p:${p.id}`;
  // Who may pull a file into their part: a file that uses it (a helper only the engine uses is the engine's), and a file in its own
  // folder it uses. Never a part it merely uses from elsewhere: a way in (cli.ts using the engine) stays where things start, or the
  // Flow view would lose its left side.
  const near: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  const folder = graph.files.map(folderOf);
  for (const [a, b, k] of graph.edges) {
    near[b]!.set(a, (near[b]!.get(a) ?? 0) + k);
    if (folder[a] === folder[b]) near[a]!.set(b, (near[a]!.get(b) ?? 0) + k);
  }
  // Each file not yet in a part joins the part those files are most in, a round at a time, so parts grow out from their seeds.
  for (let round = 0; round < 8; round++) {
    const next = label.slice();
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (label[i]) continue;
      const votes = new Map<string, number>();
      for (const [j, k] of near[i]!) if (label[j]) votes.set(label[j]!, (votes.get(label[j]!) ?? 0) + k);
      let best = "";
      let most = 0;
      for (const [l, v] of votes) if (v > most || (v === most && l < best)) (best = l), (most = v);
      if (best) (next[i] = best), moved++;
    }
    label.splice(0, n, ...next);
    if (!moved) break;
  }
  for (let i = 0; i < n; i++) if (!label[i]) label[i] = `f:${folderOf(graph.files[i]!)}`;
  // The parts, biggest first; past MAX_PARTS the smallest folder parts become "Other files".
  const groups = new Map<string, number[]>();
  for (let i = 0; i < n; i++) (groups.get(label[i]!) ?? groups.set(label[i]!, []).get(label[i]!)!).push(i);
  const sizeOf = (fs: number[]) => fs.reduce((s, i) => s + (graph.lines[i] ?? 0), 0) || fs.length;
  let entries = [...groups].sort((a, b) => sizeOf(b[1]) - sizeOf(a[1]));
  if (entries.length > MAX_PARTS) {
    const keep = entries.filter(([l]) => l.startsWith("p:"));
    const folders = entries.filter(([l]) => l.startsWith("f:"));
    const room = Math.max(0, MAX_PARTS - 1 - keep.length);
    const other = folders.slice(room).flatMap(([, fs]) => fs);
    entries = [...keep, ...folders.slice(0, room), ...(other.length ? [["o:other", other] as [string, number[]]] : [])].sort((a, b) => sizeOf(b[1]) - sizeOf(a[1]));
  }
  const pageById = new Map(pages.map((p) => [p.id, p]));
  const parts: Part[] = entries.map(([l, fs]) => {
    const page = l.startsWith("p:") ? pageById.get(l.slice(2)) : undefined;
    return {
      id: l,
      name: page ? page.title : l === "o:other" ? "Other files" : l.slice(2) === "." ? "Top level" : l.slice(2),
      ...(page ? { page: page.id } : {}),
      ...(page?.purpose ? { purpose: page.purpose } : {}),
      folder: !page && l !== "o:other",
      files: fs,
      lines: fs.reduce((s, i) => s + (graph.lines[i] ?? 0), 0),
      band: "apart" as Band,
      depth: 0,
      ring: -1,
      uses: 0,
      usedBy: 0,
    };
  });
  const partOf = new Array<number>(n).fill(-1);
  parts.forEach((p, pi) => p.files.forEach((i) => (partOf[i] = pi)));
  const linkN = new Map<string, number>();
  for (const [a, b, k] of graph.edges) {
    const pa = partOf[a]!, pb = partOf[b]!;
    if (pa < 0 || pb < 0 || pa === pb) continue;
    linkN.set(`${pa}>${pb}`, (linkN.get(`${pa}>${pb}`) ?? 0) + k);
  }
  const links = [...linkN].map(([key, k]) => {
    const [from, to] = key.split(">").map(Number) as [number, number];
    return { from, to, n: k };
  });
  for (const l of links) (parts[l.from]!.uses++, parts[l.to]!.usedBy++);
  const rings = placeParts(parts, links);
  return { parts, links, partOf, rings };
}

/**
 * Each part's band and depth, and the rings: Tarjan's strongly connected parts, then the longest path from where the code starts over
 * the rings taken as one. A ring nothing outside uses starts the code; one that uses nothing outside is a foundation.
 */
function placeParts(parts: Part[], links: readonly PartLink[]): number[][] {
  const n = parts.length;
  const comp = strongParts(n, links);
  const comps = Math.max(0, ...comp) + 1;
  const cOut: Set<number>[] = Array.from({ length: comps }, () => new Set());
  const cIn: Set<number>[] = Array.from({ length: comps }, () => new Set());
  for (const l of links) {
    const a = comp[l.from]!, b = comp[l.to]!;
    if (a !== b) (cOut[a]!.add(b), cIn[b]!.add(a));
  }
  const depth = new Array<number>(comps).fill(0);
  const left = cIn.map((s) => s.size);
  const queue = [...Array(comps).keys()].filter((c) => !left[c]);
  while (queue.length) {
    const c = queue.shift()!;
    for (const d of cOut[c]!) {
      depth[d] = Math.max(depth[d]!, depth[c]! + 1);
      if (--left[d]! === 0) queue.push(d);
    }
  }
  const members: number[][] = Array.from({ length: comps }, () => []);
  parts.forEach((_, i) => members[comp[i]!]!.push(i));
  const rings = members.filter((m) => m.length > 1).sort((a, b) => b.length - a.length || a[0]! - b[0]!);
  rings.forEach((r, k) => r.forEach((i) => (parts[i]!.ring = k)));
  parts.forEach((p, i) => {
    const c = comp[i]!;
    p.depth = depth[c]!;
    p.band = !p.uses && !p.usedBy ? "apart" : !cIn[c]!.size ? "start" : !cOut[c]!.size ? "base" : "middle";
  });
  return rings;
}

/** Each part's strongly connected group (iterative Tarjan, so a long chain can't run out of stack). */
function strongParts(n: number, links: readonly PartLink[]): number[] {
  const out: number[][] = Array.from({ length: n }, () => []);
  for (const l of links) out[l.from]!.push(l.to);
  const comp = new Array<number>(n).fill(-1);
  const low = new Array<number>(n).fill(0);
  const num = new Array<number>(n).fill(-1);
  const stack: number[] = [];
  const on = new Array<boolean>(n).fill(false);
  let counter = 0;
  let comps = 0;
  for (let v = 0; v < n; v++) {
    if (num[v] !== -1) continue;
    const work: [number, number][] = [[v, 0]];
    num[v] = low[v] = counter++;
    stack.push(v);
    on[v] = true;
    while (work.length) {
      const top = work[work.length - 1]!;
      const [u, i] = top;
      if (i < out[u]!.length) {
        top[1]++;
        const w = out[u]![i]!;
        if (num[w] === -1) {
          num[w] = low[w] = counter++;
          stack.push(w);
          on[w] = true;
          work.push([w, 0]);
        } else if (on[w]) low[u] = Math.min(low[u]!, num[w]!);
      } else {
        work.pop();
        if (work.length) {
          const p = work[work.length - 1]![0];
          low[p] = Math.min(low[p]!, low[u]!);
        }
        if (low[u] === num[u]) {
          let w: number;
          do {
            w = stack.pop()!;
            on[w] = false;
            comp[w] = comps;
          } while (w !== u);
          comps++;
        }
      }
    }
  }
  return comp;
}

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/**
 * The map in a sentence, said over it: where the code starts, what it runs through, what it rests on. "Starts in 5 places, runs
 * through a ring of 13 parts that all use one another, and rests on Router management. 10 more stand apart."
 */
export function describeMap(m: CodeMapModel): string {
  const by = (b: Band) => m.parts.filter((p) => p.band === b);
  const start = by("start"), middle = by("middle"), base = by("base"), apart = by("apart");
  if (!m.links.length) return m.parts.length === 1 ? "One part, all its own." : `${m.parts.length} parts, none of them using another.`;
  const bits: string[] = [];
  bits.push(start.length === 1 ? `Starts in ${start[0]!.name}` : start.length ? `Starts in ${start.length} places` : "Has no clear way in");
  if (middle.length) {
    const ring = m.rings[0] && m.rings[0].length >= 3 && m.parts[m.rings[0][0]!]!.band === "middle" ? m.rings[0].length : 0;
    const rest = middle.length - ring;
    bits.push(
      ring
        ? `runs through a ring of ${ring} parts that all use one another${rest ? ` and ${rest} more` : ""}`
        : `runs through ${middle.length === 1 ? middle[0]!.name : `${middle.length} parts`}`,
    );
  }
  if (base.length) bits.push(`rests on ${base.length <= 2 ? list(base.map((p) => p.name)) : `${base.length} foundations`}`);
  const said = bits.length === 1 ? bits[0]! : `${bits.slice(0, -1).join(", ")}${bits.length > 2 ? "," : ""} and ${bits[bits.length - 1]}`;
  return `${said}.${apart.length ? ` ${apart.length === 1 ? "One more stands" : `${apart.length} more stand`} apart.` : ""}`;
}

/** Everything a part reaches by what it uses, and what it uses, and so on (`down`), or everything that reaches it (`up`). */
export function reach(m: CodeMapModel, from: number, way: "down" | "up"): Set<number> {
  const next: number[][] = Array.from({ length: m.parts.length }, () => []);
  for (const l of m.links) way === "down" ? next[l.from]!.push(l.to) : next[l.to]!.push(l.from);
  const seen = new Set<number>();
  const stack = [from];
  while (stack.length) for (const w of next[stack.pop()!]!) if (w !== from && !seen.has(w)) (seen.add(w), stack.push(w));
  return seen;
}

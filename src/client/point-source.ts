/**
 * Which React component drew an element on Friday's own page, and the file and line it is defined at, in the built app as it
 * ships (Point at it, point-it.tsx; Arun, 2026-12-02, the workflow-boost mock).
 *
 * A production React keeps no source locations (React 19 dropped `_debugSource`, and its dev-only `_debugStack` isn't built), and
 * the bundle's names are minified. So nothing is added to the bundle at all: the open-source edition's build writes an external
 * source map beside each script (client-build.ts, never loaded by the page), and only when someone points does this:
 *
 *   1. the element's React fiber (`__reactFiber$…`, there in production too) up to the nearest function or class components;
 *   2. each component function's own source text (Function.prototype.toString, exact bytes of the bundle) found in the scripts
 *      this page loaded (performance entries), which gives its line and column in the built file;
 *   3. that position read back through the file's `.map`: the original file, line, and the component's real name (esbuild keeps
 *      minified identifiers' names in `names`).
 *
 * Exact to the line the component is defined at, costs nothing until used, and works in the packaged app. Limits: a component's
 * definition, not the JSX line that drew the element; a function whose source text appears twice in the bundle resolves to the
 * first; nothing for a page built without maps (the hosted client), where the names alone are said.
 */

/** One mapping segment: generated column, then source index, source line, source column and name index when it has them. */
type Segment = [number, number?, number?, number?, number?];
export interface SourceMap {
  sources: string[];
  names: string[];
  /** Decoded lazily, one array of segments per generated line. */
  lines: Segment[][];
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** A version 3 source map's `mappings` decoded: each value relative to the one before it, as the format keeps them. */
export function decodeMappings(mappings: string): Segment[][] {
  const lines: Segment[][] = [];
  let src = 0;
  let srcLine = 0;
  let srcCol = 0;
  let name = 0;
  for (const line of mappings.split(";")) {
    const segs: Segment[] = [];
    let col = 0;
    if (line)
      for (const part of line.split(",")) {
        if (!part) continue;
        const vals: number[] = [];
        let shift = 0;
        let value = 0;
        for (const ch of part) {
          const d = B64_INDEX.get(ch);
          if (d === undefined) break;
          value += (d & 31) << shift;
          if (d & 32) shift += 5;
          else {
            vals.push(value & 1 ? -(value >>> 1) : value >>> 1);
            value = 0;
            shift = 0;
          }
        }
        col += vals[0] ?? 0;
        if (vals.length >= 4) {
          src += vals[1]!;
          srcLine += vals[2]!;
          srcCol += vals[3]!;
          if (vals.length >= 5) {
            name += vals[4]!;
            segs.push([col, src, srcLine, srcCol, name]);
          } else segs.push([col, src, srcLine, srcCol]);
        } else segs.push([col]);
      }
    lines.push(segs);
  }
  return lines;
}

export function parseSourceMap(json: { sources?: unknown; names?: unknown; mappings?: unknown }): SourceMap {
  return {
    sources: Array.isArray(json.sources) ? json.sources.map(String) : [],
    names: Array.isArray(json.names) ? json.names.map(String) : [],
    lines: decodeMappings(typeof json.mappings === "string" ? json.mappings : ""),
  };
}

/** The segment covering a generated position: the last one at or before the column on that line. */
export function segmentAt(map: SourceMap, line: number, col: number): Segment | null {
  const segs = map.lines[line];
  if (!segs?.length) return null;
  let lo = 0;
  let hi = segs.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid]![0] <= col) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best >= 0 ? segs[best]! : null;
}

/** A source path as a person reads it: from `src/` (or the package's own folder) on, never the build's `../../`. */
export function tidySource(p: string): string {
  const s = p.replace(/\\/g, "/").replace(/^webpack:\/\/\/?|^file:\/\//, "");
  const at = s.search(/(^|\/)(src|app|pages|components|lib|node_modules)\//);
  return (at > 0 ? s.slice(at + 1) : at === 0 ? s : s.replace(/^(\.\.\/)+/, "")).replace(/^\/+/, "");
}

/** Line (0-based) and column of an offset in a text. */
export function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 0;
  let start = 0;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
    line++;
    start = i + 1;
  }
  return { line, col: offset - start };
}

export interface Found {
  /** The component's own name, as written. */
  name?: string;
  /** e.g. src/client/run-line.tsx */
  file: string;
  /** 1-based. */
  line: number;
}

/**
 * Where a function whose source text starts at `offset` of a built file is defined, by that file's map. The name is read at the
 * function's own name (`function r(`) or the variable it is assigned to (`o=(…)=>`), which esbuild maps to the original name.
 */
export function locate(text: string, offset: number, map: SourceMap): Found | null {
  const head = text.slice(offset, offset + 200);
  let namePos = -1;
  const decl = /^(?:async\s*)?(?:function\s*\*?|class)\s*([\w$]+)/.exec(head);
  if (decl) namePos = offset + decl[0].length - decl[1]!.length;
  else {
    const before = text.slice(Math.max(0, offset - 60), offset);
    const assigned = /([\w$]+)\s*=\s*$/.exec(before);
    if (assigned) namePos = offset - before.length + assigned.index;
  }
  const at = (pos: number) => {
    const { line, col } = lineCol(text, pos);
    return { seg: segmentAt(map, line, col), col };
  };
  const named = namePos >= 0 ? at(namePos) : null;
  const start = at(offset);
  const seg = named?.seg && named.seg[1] !== undefined ? named.seg : start.seg;
  if (!seg || seg[1] === undefined || seg[2] === undefined) return null;
  const source = map.sources[seg[1]];
  if (!source) return null;
  const name = named?.seg && named.seg[0] === named.col && named.seg[4] !== undefined ? map.names[named.seg[4]] : undefined;
  return { ...(name ? { name } : {}), file: tidySource(source), line: seg[2] + 1 };
}

// ── In the page ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Fiber = { tag: number; type: unknown; elementType?: unknown; return: Fiber | null; stateNode?: unknown };
/** Function, class, forwardRef, memo, simple memo. */
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
const WRAPPERS = /^(Fragment|Suspense|Provider|Consumer|ForwardRef|Memo|StrictMode|Profiler|Guard|ErrorBoundary)$/;

export function fiberOf(el: Element): Fiber | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  return key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
}

/** The function behind a component fiber: the inner one of a memo or forwardRef. */
function fnOf(f: Fiber): ((...a: unknown[]) => unknown) | null {
  let t = f.type as { render?: unknown; type?: unknown } | ((...a: unknown[]) => unknown) | null;
  for (let i = 0; i < 3 && t && typeof t === "object"; i++) t = (t.render ?? t.type) as typeof t;
  return typeof t === "function" ? t : null;
}

const fnName = (fn: { displayName?: string; name?: string }) => fn.displayName || fn.name || "";

/** The components an element sits in, nearest first, each with its function: at most `max`. */
export function componentsOf(el: Element, max = 8): { fn: (...a: unknown[]) => unknown; minified: string }[] {
  const out: { fn: (...a: unknown[]) => unknown; minified: string }[] = [];
  const seen = new Set<unknown>();
  for (let f = fiberOf(el), i = 0; f && i < 200 && out.length < max; f = f.return, i++) {
    if (!COMPONENT_TAGS.has(f.tag)) continue;
    const fn = fnOf(f);
    if (!fn || seen.has(fn)) continue;
    seen.add(fn);
    const n = fnName(fn as { displayName?: string; name?: string });
    if (WRAPPERS.test(n)) continue;
    out.push({ fn, minified: n });
  }
  return out;
}

const texts = new Map<string, Promise<string | null>>();
const maps = new Map<string, Promise<SourceMap | null>>();
const getText = (url: string) => {
  let p = texts.get(url);
  if (!p) texts.set(url, (p = fetch(url, { credentials: "same-origin" }).then((r) => (r.ok ? r.text() : null), () => null)));
  return p;
};
const getMap = (url: string) => {
  let p = maps.get(url);
  if (!p)
    maps.set(
      url,
      (p = fetch(`${url.split("?")[0]}.map`, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j ? parseSourceMap(j as Record<string, unknown>) : null), () => null)),
    );
  return p;
};

/** The page's own scripts: the entry and every chunk it has loaded since. */
function scriptUrls(): string[] {
  const own = location.origin;
  const urls = new Set<string>();
  for (const s of document.querySelectorAll<HTMLScriptElement>("script[src]")) if (s.src.startsWith(own)) urls.add(s.src);
  try {
    for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) if (e.name.startsWith(own) && /\.js(\?|$)/.test(e.name)) urls.add(e.name);
  } catch {
    // No timing entries: the entry scripts alone.
  }
  return [...urls].filter((u) => !/voice-worker/.test(u));
}

/** Where a component function is defined, through the built scripts and their maps; null when the build has none. */
export async function sourceOfFn(fn: (...a: unknown[]) => unknown): Promise<Found | null> {
  let code: string;
  try {
    code = Function.prototype.toString.call(fn);
  } catch {
    return null;
  }
  if (!code || code.includes("[native code]")) return null;
  const needle = code.length > 400 ? code.slice(0, 400) : code;
  for (const url of scriptUrls()) {
    const text = await getText(url);
    if (!text) continue;
    const at = text.indexOf(needle);
    if (at < 0) continue;
    const map = await getMap(url);
    if (!map) return null;
    return locate(text, at, map);
  }
  return null;
}

export interface ElementSource {
  /** The nearest component of the app's own (not a shared primitive under components/), and where it is. */
  component?: string;
  source?: string;
  /** Every component around it, nearest first, with where each is when known. */
  chain: { name: string; source?: string }[];
}

/** A shared building block rather than the app's own piece: said, but the app's own one is named first. */
const PRIMITIVE = /(^|\/)(components\/(affect|ui|aicss|dass)\/|node_modules\/)/;

/** The components an element sits in, named and placed through the build's maps where it has them. */
export async function sourceOf(el: Element): Promise<ElementSource> {
  const comps = componentsOf(el);
  const chain = await Promise.all(
    comps.map(async (c) => {
      const f = await sourceOfFn(c.fn).catch(() => null);
      return { name: f?.name || c.minified || "Component", ...(f ? { source: `${f.file}:${f.line}` } : {}) };
    }),
  );
  const own = chain.find((c) => c.source && !PRIMITIVE.test(c.source)) ?? chain.find((c) => c.source) ?? chain[0];
  return { ...(own ? { component: own.name, ...(own.source ? { source: own.source } : {}) } : {}), chain };
}

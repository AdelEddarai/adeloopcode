/**
 * A console error's place in the project's own files (the browser side panel's Console drawer: "SeatStepper.tsx:22", each frame a
 * link). A dev server serves the project's modules with source maps (Vite inline, webpack/Next beside the file); read through the
 * page itself (it fetches its own scripts), the map turns the served line into the file and line the person and the agent edit.
 * Where no map answers, the address's own path stands, which for Vite is already the project's file.
 *
 * Pure but for `fetchText`, which the panel gives (the desktop webview's own fetch, or the preview bridge's).
 */

export interface Frame {
  fn?: string;
  url: string;
  line: number;
  col: number;
}

export interface Place {
  /** The project's file, as a path in it: "src/SeatStepper.tsx". */
  file: string;
  line: number;
  col?: number;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VAL = new Map([...B64].map((c, i) => [c, i]));

/** Source map "mappings" as segments per generated line: [generated col, source index, source line, source col], all 0-based. */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let src = 0;
  let sline = 0;
  let scol = 0;
  for (const line of mappings.split(";")) {
    const segs: number[][] = [];
    let gcol = 0;
    for (const seg of line.split(",")) {
      if (!seg) continue;
      const vals: number[] = [];
      let shift = 0;
      let value = 0;
      for (const ch of seg) {
        const d = VAL.get(ch);
        if (d === undefined) break;
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          vals.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      gcol += vals[0] ?? 0;
      if (vals.length >= 4) {
        src += vals[1]!;
        sline += vals[2]!;
        scol += vals[3]!;
        segs.push([gcol, src, sline, scol]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

export interface RawMap {
  sources: string[];
  sourceRoot?: string;
  mappings: string;
}

/** Where a 1-based line and column of the served script came from, by its map: the last segment at or before the column. */
export function originalPosition(map: RawMap, line: number, col: number, decoded = decodeMappings(map.mappings)): { source: string; line: number; col: number } | null {
  const segs = decoded[line - 1];
  if (!segs?.length) return null;
  let best = segs[0]!;
  for (const s of segs) if (s[0]! <= Math.max(0, col - 1)) best = s;
  const source = map.sources[best[1]!];
  if (source === undefined) return null;
  return { source: (map.sourceRoot ? `${map.sourceRoot.replace(/\/$/, "")}/` : "") + source, line: best[2]! + 1, col: best[3]! + 1 };
}

/** The `//# sourceMappingURL=` a script names, last one wins. */
export function mapUrlOf(script: string): string | null {
  const all = [...script.matchAll(/\/[/*][#@]\s*sourceMappingURL=([^\s*'"]+)/g)];
  return all.at(-1)?.[1] ?? null;
}

/** A data: URL's JSON (base64 or not), or null. */
export function dataJson(url: string): unknown {
  const m = /^data:application\/json(?:;charset=[\w-]+)?(;base64)?,(.*)$/i.exec(url);
  if (!m) return null;
  try {
    const text = m[1] ? (typeof atob === "function" ? decodeURIComponent(escape(atob(m[2]!))) : Buffer.from(m[2]!, "base64").toString("utf8")) : decodeURIComponent(m[2]!);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * A served address or a map's source as a path in the project: the origin, the query (Vite's ?t=, ?v=), webpack:// and /@fs/ prefixes,
 * leading ./ and ../ taken off. Never a dependency's file: null for node_modules, Vite's /@vite/ and /@react-refresh, and Next's chunks.
 */
export function projectFile(raw: string): string | null {
  let p = raw.trim();
  if (!p) return null;
  p = p.replace(/^webpack:\/\/[^/]*\//, "").replace(/^[a-z]+:\/\/[^/]+/i, "");
  p = p.replace(/[?#].*$/, "");
  try {
    p = decodeURIComponent(p);
  } catch {
    // As it came.
  }
  if (/node_modules|^\/?@(vite|react-refresh|id)\b|\/_next\/static\/chunks\/|^\/?\.vite\//.test(p)) return null;
  // A page served through Friday (a hosted Friday, a linked machine): its ticket's prefix isn't part of the project.
  p = p.replace(/^\/api\/preview\/[\w-]+(?=\/)/, "");
  p = p.replace(/^\/@fs\//, "/").replace(/^(\.\.?\/)+/, "").replace(/^\/+/, "");
  // A path from the root of the disk (Vite's /@fs/): from the first of the folders projects keep their code in.
  const inside = /(?:^|\/)((?:src|app|pages|components|lib|client|server)\/.+)$/.exec(p);
  if (raw.includes("/@fs/") && inside) p = inside[1]!;
  return p || null;
}

/** "SeatStepper.tsx:22", for a place. */
export const placeLabel = (p: Place): string => `${p.file.replace(/^.*\//, "")}:${p.line}`;

/** A stack's frames, Chrome's ("at fn (url:line:col)", "at url:line:col") and Firefox/Safari's ("fn@url:line:col"). */
export function parseStack(stack: string): Frame[] {
  const out: Frame[] = [];
  for (const raw of stack.split("\n")) {
    const l = raw.trim();
    const chrome = /^at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/.exec(l);
    const moz = chrome ? null : /^(.*?)@(.+?):(\d+):(\d+)$/.exec(l);
    const m = chrome ?? moz;
    if (!m) continue;
    const url = m[2]!;
    if (!/^(https?:|webpack:|\/)/.test(url)) continue;
    out.push({ ...(m[1] ? { fn: m[1] } : {}), url, line: Number(m[3]), col: Number(m[4]) });
  }
  return out;
}

/** Resolves frames to the project's files, each script and map fetched once (a session's worth of errors shares them). */
export class SourceMapper {
  private maps = new Map<string, Promise<{ map: RawMap; decoded: number[][][]; base: string } | null>>();
  constructor(private fetchText: (url: string) => Promise<string | null>) {}

  private mapFor(url: string) {
    const key = url.replace(/[?#].*$/, "");
    let p = this.maps.get(key);
    if (!p) {
      p = (async () => {
        const script = await this.fetchText(url).catch(() => null);
        const at = script ? mapUrlOf(script) : null;
        if (!at) return null;
        let json: unknown = null;
        let base = url;
        if (at.startsWith("data:")) json = dataJson(at);
        else {
          try {
            base = new URL(at, url).href;
            const text = await this.fetchText(base).catch(() => null);
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
        }
        const m = json as RawMap | null;
        if (!m || !Array.isArray(m.sources) || typeof m.mappings !== "string") return null;
        return { map: m, decoded: decodeMappings(m.mappings), base };
      })();
      this.maps.set(key, p);
    }
    return p;
  }

  /** A frame's place in the project, by the map when there is one, else by the address; null for a dependency's frame. */
  async place(f: Frame): Promise<Place | null> {
    const m = await this.mapFor(f.url);
    if (m) {
      const o = originalPosition(m.map, f.line, f.col, m.decoded);
      if (o) {
        let src = o.source;
        try {
          if (!/^[a-z]+:/i.test(src) && !src.startsWith("/")) src = new URL(src, m.base).pathname;
        } catch {
          // As the map says it.
        }
        const file = projectFile(src);
        return file ? { file, line: o.line, col: o.col } : null;
      }
    }
    const file = projectFile(f.url);
    return file ? { file, line: f.line, col: f.col } : null;
  }
}

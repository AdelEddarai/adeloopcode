/**
 * Point at it's side on this computer (point-it.tsx; Arun, 2026-12-02): which project holds the file pointed at, and where each
 * component named is defined in that project's own copy. app.ts serves it under `o.local`, from this computer's own page only.
 */
import { promises as fs } from "node:fs";
import type http from "node:http";
import path from "node:path";

/** Which of `folders` holds `file` (a path relative to a project, as Point at it names one): the first that does, or null. */
export async function folderHolding(file: string, folders: string[]): Promise<string | null> {
  const rel = file.replace(/\\/g, "/").replace(/:\d+$/, "");
  if (!rel || path.isAbsolute(rel) || rel.split("/").includes("..")) return null;
  for (const f of folders.slice(0, 40)) {
    if (typeof f !== "string" || !path.isAbsolute(f)) continue;
    if (await fs.stat(path.join(f, rel)).then((s) => s.isFile(), () => false)) return f;
  }
  return null;
}

/**
 * Where a component really is in a project's own copy of a file: the line of its definition (`function Name`, `const Name =`, `class
 * Name`) nearest the line the build's map said. The built app's lines are those of the source it was built from, which can differ
 * from the checkout (the open-source export takes out lines, and the checkout moves on after a build); null when it isn't there.
 */
export async function lineIn(folder: string, file: string, name: string, line: number): Promise<number | null> {
  if (!/^[\w$]{1,80}$/.test(name)) return null;
  const rel = file.replace(/\\/g, "/");
  if (path.isAbsolute(rel) || rel.split("/").includes("..")) return null;
  const text = await fs.readFile(path.join(folder, rel), "utf8").catch(() => null);
  if (text === null || text.length > 4_000_000) return null;
  const def = new RegExp(`\\b(?:function\\s*\\*?\\s*|class\\s+|(?:const|let|var)\\s+)${name.replace(/\$/g, "\\$")}\\b`);
  let best: number | null = null;
  text.split("\n").forEach((l, i) => {
    if (def.test(l) && (best === null || Math.abs(i + 1 - line) < Math.abs(best - line))) best = i + 1;
  });
  return best;
}

/** `POST /api/local/point/has`: the folder holding the file, and each named component's line in it. False when not its route. */
export async function pointHttp(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname !== "/api/local/point/has" || req.method !== "POST") return false;
  const b = await body(req);
  const folders = Array.isArray(b.folders) ? (b.folders as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const folder = typeof b.file === "string" ? await folderHolding(b.file, folders) : null;
  const asked = Array.isArray(b.find) ? (b.find as { file?: unknown; name?: unknown; line?: unknown }[]).slice(0, 20) : [];
  const lines = folder ? await Promise.all(asked.map((f) => (typeof f?.file === "string" && typeof f.name === "string" ? lineIn(folder, f.file, f.name, Number(f.line) || 0) : null))) : [];
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ folder, lines }));
  return true;
}

async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 256_000) break;
    parts.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

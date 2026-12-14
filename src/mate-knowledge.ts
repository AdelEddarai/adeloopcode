import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { toText } from "./agent/fetch-url.js";

/**
 * What a crew mate reads (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these crew mates as well like we
 * did with artifacts"): the person hands it a brand guide, a website, a folder of changelogs, or a passage picked in the browser,
 * and it looks things up there with its own tools and says which it used (sources-line.ts). A file or a page is kept in the mate's
 * own folder, under Knowledge/, as a file its tools read; a folder is read where it is. A page is read again on its schedule.
 */

export type SourceKind = "file" | "link" | "folder" | "note";
export type Refresh = "daily" | "weekly" | "never";
export interface KnowledgeSource {
  id: string;
  kind: SourceKind;
  title: string;
  /** Where its tools read it: the file under Knowledge/, or the folder itself. */
  path: string;
  url?: string;
  size?: number;
  pages?: number;
  words?: number;
  files?: number;
  /** A page's schedule: read again daily or weekly (the default), or never. */
  refresh?: Refresh;
  addedAt: number;
  readAt: number;
  /** The last read that failed, and why: the copy read before stays. */
  error?: string;
  triedAt?: number;
}

export const MAX_SOURCES = 30;
export const KNOWLEDGE_DIR = "Knowledge";
/** A file dropped in, at most: a brand guide or a handbook, not a video. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_PAGE_BYTES = 2_000_000;
const MAX_PAGE_TEXT = 200_000;
const MAX_NOTE = 100_000;

const DAY = 86_400_000;
export const refreshEvery = (r: Refresh | undefined): number | null => (r === "never" ? null : r === "daily" ? DAY : 7 * DAY);
/** A page due to be read again: its schedule passed, and a failed read not tried again within six hours. */
export const dueForRefresh = (s: KnowledgeSource, now = Date.now()): boolean => {
  const every = s.kind === "link" ? refreshEvery(s.refresh) : null;
  if (!every || now - s.readAt < every) return false;
  return !s.triedAt || now - s.triedAt > 6 * 3_600_000;
};

/** The sources as stored, checked: anything malformed left out, at most MAX_SOURCES. */
export function cleanSources(v: unknown): KnowledgeSource[] {
  if (!Array.isArray(v)) return [];
  const out: KnowledgeSource[] = [];
  for (const x of v as Partial<KnowledgeSource>[]) {
    if (!x || typeof x !== "object" || typeof x.id !== "string" || typeof x.title !== "string" || typeof x.path !== "string") continue;
    if (!["file", "link", "folder", "note"].includes(x.kind as string)) continue;
    const n = (k: keyof KnowledgeSource) => (typeof x[k] === "number" && Number.isFinite(x[k]) ? { [k]: x[k] } : {});
    out.push({
      id: x.id.slice(0, 40),
      kind: x.kind as SourceKind,
      title: x.title.slice(0, 120),
      path: x.path,
      ...(typeof x.url === "string" ? { url: x.url.slice(0, 2000) } : {}),
      ...n("size"),
      ...n("pages"),
      ...n("words"),
      ...n("files"),
      ...(x.kind === "link" && ["daily", "weekly", "never"].includes(x.refresh as string) ? { refresh: x.refresh } : {}),
      addedAt: typeof x.addedAt === "number" ? x.addedAt : 0,
      readAt: typeof x.readAt === "number" ? x.readAt : 0,
      ...(typeof x.error === "string" && x.error ? { error: x.error.slice(0, 300) } : {}),
      ...n("triedAt"),
    } as KnowledgeSource);
    if (out.length >= MAX_SOURCES) break;
  }
  return out;
}

const sourceId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const wordsIn = (t: string) => (t.match(/\S+/g) ?? []).length;

/** A name safe to keep as a file in Knowledge/: no folders, no dot first, nothing a file system minds. */
export function safeName(name: string, fallback = "source"): string {
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f<>:"/\\|?*]/g, "-").replace(/^\.+/, "").trim().slice(0, 100);
  return base || fallback;
}
const slug = (t: string) => t.toLowerCase().replace(/^https?:\/\//, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "page";

/** A file name in `dir` not taken yet: "guide.pdf", then "guide 2.pdf". */
async function freeName(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 500; i++) {
    const n = i === 1 ? name : `${stem} ${i}${ext}`;
    if (!(await stat(path.join(dir, n)).catch(() => null))) return n;
  }
  return `${stem} ${Date.now()}${ext}`;
}

const TEXTISH = /\.(md|markdown|txt|text|csv|tsv|json|ya?ml|html?|xml|rst|org|log)$/i;

/** A PDF's page count, from its page objects (good enough to say "24 pages"; null when they are packed where it can't see). */
export function pdfPages(buf: Buffer): number | null {
  const s = buf.toString("latin1");
  const n = (s.match(/\/Type\s*\/Page(?!s)\b/g) ?? []).length;
  return n || null;
}

/** A file the person dropped in, kept under Knowledge/ in the mate's folder. */
export async function addFile(folder: string, name: string, data: Buffer, now = Date.now()): Promise<KnowledgeSource> {
  if (data.length > MAX_FILE_BYTES) throw new Error(`That file is ${Math.round(data.length / 1024 / 1024)} MB. Files up to 25 MB can be added.`);
  const dir = path.join(folder, KNOWLEDGE_DIR);
  await mkdir(dir, { recursive: true });
  const file = await freeName(dir, safeName(name, "file"));
  await writeFile(path.join(dir, file), data);
  const pdf = /\.pdf$/i.test(file);
  const pages = pdf ? pdfPages(data) : null;
  const words = TEXTISH.test(file) ? wordsIn(/\.html?$/i.test(file) ? toText(data.toString("utf8")) : data.toString("utf8")) : null;
  return { id: sourceId(), kind: "file", title: safeName(name, "file"), path: path.join(dir, file), size: data.length, ...(pages ? { pages } : {}), ...(words ? { words } : {}), addedAt: now, readAt: now };
}

/** A note the person kept from the browser (the Chrome extension's selection, wave 5) or wrote: a Markdown file under Knowledge/. */
export async function addNote(folder: string, note: { title?: string; text: string; url?: string }, now = Date.now()): Promise<KnowledgeSource> {
  const text = note.text.trim().slice(0, MAX_NOTE);
  if (!text) throw new Error("There's no text to keep.");
  const url = note.url && /^https?:\/\//i.test(note.url) ? note.url.slice(0, 2000) : undefined;
  const title = (note.title?.trim() || (url ? hostPath(url) : text.split("\n")[0]!)).replace(/\s+/g, " ").slice(0, 100);
  const dir = path.join(folder, KNOWLEDGE_DIR);
  await mkdir(dir, { recursive: true });
  const file = await freeName(dir, `${slug(title)}.md`);
  await writeFile(path.join(dir, file), `# ${title}\n\n${url ? `From ${url}\n\n` : ""}${text}\n`);
  return { id: sourceId(), kind: "note", title, path: path.join(dir, file), ...(url ? { url } : {}), words: wordsIn(text), addedAt: now, readAt: now };
}

const hostPath = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname === "/" ? "" : x.pathname.replace(/\/$/, "")}`;
  } catch {
    return u;
  }
};

/** A home-relative or absolute path as an absolute one. */
export const expandHome = (p: string, home = homedir()) => (p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p);

/** A folder on this computer, read where it is: how many files are in it, the usual clutter left out. */
export async function addFolder(dirIn: string, now = Date.now(), home = homedir()): Promise<KnowledgeSource> {
  const dir = path.resolve(expandHome(dirIn.trim(), home));
  const st = await stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`There's no folder at ${dirIn}.`);
  if (dir === home || dir === path.parse(dir).root) throw new Error("Pick a folder inside your home folder, not all of it.");
  return { id: sourceId(), kind: "folder", title: path.basename(dir), path: dir, files: await countFiles(dir), addedAt: now, readAt: now };
}

const SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", ".cache", "__pycache__", ".venv"]);
async function countFiles(dir: string, depth = 0, seen = { n: 0 }): Promise<number> {
  if (depth > 6 || seen.n > 5000) return seen.n;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
    if (e.isDirectory()) await countFiles(path.join(dir, e.name), depth + 1, seen);
    else if (e.isFile()) seen.n++;
  }
  return seen.n;
}

const ENTITY: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });

/**
 * A web page as readable Markdown: its title, and its main part (<main> or <article> when it has one) with headings and list items
 * kept as Markdown, navigation, scripts and styles left out. Not a full converter: what a mate needs to look things up.
 */
export function pageMarkdown(html: string): { title: string; markdown: string } {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()).slice(0, 120);
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ?? /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  const md = main
    .replace(/<(script|style|noscript|svg|template|head|nav|footer|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, t: string) => `\n\n${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()}\n\n`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|ul|ol|table|tr|blockquote|pre|li|dl|dd|dt)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decode(md)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^- *$/gm, "")
    .trim();
  return { title, markdown: text.slice(0, MAX_PAGE_TEXT) };
}

/**
 * A page read and kept as Markdown under Knowledge/: a new source, or `was` read again into the same file. `fetcher` is how it is
 * fetched: on this computer a plain fetch (a page on your own network is an ordinary thing to hand a mate, private-net.ts), on a
 * hosted server publicFetch, which refuses private addresses (fetch-url.ts).
 */
export async function readLink(folder: string, urlIn: string, fetcher: typeof fetch, was?: KnowledgeSource, now = Date.now()): Promise<KnowledgeSource> {
  let url: URL;
  try {
    url = new URL(urlIn.trim());
  } catch {
    throw new Error(`"${urlIn.slice(0, 80)}" isn't a link. Paste a whole one, starting with https://.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http and https links can be read.");
  const res = await fetcher(url, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "ACodeBot/1.0 (+https://github.com/AdelEddarai/adeloopcode)", accept: "text/html,text/plain,text/markdown;q=0.9,*/*;q=0.3" }, redirect: "follow" }).catch((e: Error) => {
    throw new Error(`Couldn't reach ${url.hostname}: ${e.message}`);
  });
  if (!res.ok) throw new Error(`${url.hostname} answered ${res.status}${res.statusText ? ` ${res.statusText}` : ""}.`);
  const type = res.headers.get("content-type") ?? "";
  if (type && !/text\/|json|xml|markdown/i.test(type)) throw new Error(`That link is ${type.split(";")[0]}, not a page. Download it and drop the file in instead.`);
  const buf = Buffer.from(await res.arrayBuffer());
  const raw = buf.subarray(0, MAX_PAGE_BYTES).toString("utf8");
  const page = /html/i.test(type) || /^\s*<(!doctype|html)/i.test(raw) ? pageMarkdown(raw) : { title: "", markdown: raw.slice(0, MAX_PAGE_TEXT).trim() };
  if (!page.markdown.trim()) throw new Error("That page has no text to read.");
  const title = was?.title ?? (page.title || hostPath(url.href));
  const dir = path.join(folder, KNOWLEDGE_DIR);
  await mkdir(dir, { recursive: true });
  const file = was?.path ?? path.join(dir, await freeName(dir, `${slug(hostPath(url.href))}.md`));
  await writeFile(file, `# ${page.title || title}\n\nFrom ${url.href}, read ${new Date(now).toISOString().slice(0, 10)}.\n\n${page.markdown}\n`);
  const { error: _e, triedAt: _t, ...rest } = was ?? ({} as Partial<KnowledgeSource>);
  return { ...rest, id: was?.id ?? sourceId(), kind: "link", title, path: file, url: url.href, words: wordsIn(page.markdown), refresh: was?.refresh ?? "weekly", addedAt: was?.addedAt ?? now, readAt: now } as KnowledgeSource;
}

/** A source taken away: its copy under Knowledge/ removed; a folder read in place is left alone, never deleted. */
export async function removeSource(folder: string, s: KnowledgeSource): Promise<void> {
  if (s.kind === "folder") return;
  const dir = path.resolve(folder, KNOWLEDGE_DIR);
  const p = path.resolve(s.path);
  if (!p.startsWith(dir + path.sep)) return;
  await rm(p, { force: true }).catch(() => undefined);
}

/** What a source is, in a few words for the note and the list: "PDF, 24 pages", "web page", "folder, 41 files". */
export function describeSource(s: KnowledgeSource): string {
  if (s.kind === "folder") return `folder${s.files !== undefined ? `, ${s.files} file${s.files === 1 ? "" : "s"}` : ""}`;
  if (s.kind === "link") return "web page";
  if (s.kind === "note") return "saved note";
  const ext = path.extname(s.path).slice(1).toUpperCase();
  return `${ext || "file"}${s.pages ? `, ${s.pages} page${s.pages === 1 ? "" : "s"}` : ""}`;
}

/**
 * What a mate is told of its knowledge, in its note with every turn: each source by title with where its tools read it, and the
 * rule for saying which it used. Nothing when it has none.
 */
export function knowledgeNote(sources: readonly KnowledgeSource[]): string {
  if (!sources.length) return "";
  const pdf = sources.some((s) => s.kind === "file" && /\.pdf$/i.test(s.path));
  return [
    "The person gave you these to read. When a question touches them, look it up there with your own tools (read, search) rather than answering from memory:",
    ...sources.map((s) => `- ${s.title} (${describeSource(s)}${s.url && s.kind === "link" ? `, from ${s.url}` : ""}): ${s.path}`),
    ...(pdf ? ["A PDF is kept as it is: read it with your tools (your file reader, or pdftotext)."] : []),
    "When your answer used any of them, end it with one line naming those you used, by the titles above: Sources: <title>; <title>. No line when you used none.",
  ].join("\n");
}

/** The folders a mate's tool must be able to read, for its knowledge read in place. */
export const knowledgeDirs = (sources: readonly KnowledgeSource[] | undefined): string[] => (sources ?? []).filter((s) => s.kind === "folder").map((s) => s.path);

/** Read for tests and the list: a source's kept text, a few hundred characters. */
export async function sourcePreview(s: KnowledgeSource): Promise<string> {
  if (s.kind === "folder" || !TEXTISH.test(s.path)) return "";
  return (await readFile(s.path, "utf8").catch(() => "")).slice(0, 400);
}

import { createHash } from "node:crypto";
import { mkdir, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { githubKeys, githubNews, type GithubLook } from "./automations.js";
import { inboxOf, lookEvery, pageName, type WakeOn } from "./teammate-checkins.js";
import { untrusted } from "./untrusted.js";
import { githubRoute, linearItems, linearQuery, newsOf, passes, repoEventItems, slackItems, type LinearNews, type RepoEvent, type SlackMessage, type WorldItem } from "./world-events.js";

/**
 * Crew mates woken by what happens, not only by the clock (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of
 * these crew mates as well like we did with artifacts"). Each look at what a wake watches (teammate-checkins.ts WakeOn), apart
 * from the app so it can be tested: a GitHub repository through this computer's gh (the automations' own look and news), a web
 * page's readable text against the last look's, a folder's files, a connected app's search. The first look only notes what is
 * there, as the GitHub automations do, so setting one up never wakes the mate for what already was; what was seen is kept (in
 * Redis, by the app), so a restart doesn't either.
 */

/** What a wake has seen, kept between looks and restarts. */
export interface WakeSeen {
  /** The trigger it was seen for: a changed trigger starts again from a first look. */
  sig: string;
  /** The keys of what it has seen: issue numbers, files, an app's item ids. */
  keys: string[];
  /** A page's readable text at the last look. */
  text?: string;
  /** When it looks next (ms). */
  next: number;
  /** Looks failed in a row: each waits longer (backOff). */
  fails: number;
  /** When it last looked and could (ms): until then, every look is a first one, which wakes nobody. */
  at?: number;
  /** GitHub's ETag for the last answer to its conditional ask (githubGate): sent back, a 304 says nothing changed. */
  etag?: string;
  /** When it last read the whole of what it watches on GitHub (ms), not only asked whether anything changed. */
  full?: number;
  /** Linear and Slack: the time of the newest thing it has seen, asked from next time (an ISO time, or Slack's ts). */
  since?: string;
}

/** Something that happened, for one wake: the reason (its chat label), what happened in short, and whether outsiders wrote it. */
export interface WakeNews {
  reason: string;
  what: string;
  outside: boolean;
}

/** What a look needs from the app: the runner's gh and the connected apps. Tests give stand-ins. */
export interface LookDeps {
  gh(repo: string, event: string): Promise<GithubLook>;
  /**
   * One conditional read of GitHub through this computer's gh (runner gh.get): 304 when nothing changed since `etag`. Absent (an
   * older runner), every GitHub look reads the whole as before, at the automations' pace.
   */
  ghGet?(route: string, etag: string): Promise<{ status: number; etag: string; body?: unknown }>;
  /** Linear's API with the person's own sign-in or key (GraphQL), and the person's own user id there when the token isn't theirs. */
  linear?(): Promise<{ gql<T>(query: string, variables: Record<string, unknown>): Promise<T>; person?: string } | null>;
  /** A Slack channel's messages newer than `oldest` (Slack's ts), through Friday's Slack app, with people's names. */
  slack?(channel: string, oldest: string): Promise<{ messages: SlackMessage[]; name(id: string): string }>;
  /** Who this computer's gh is signed in as: what it did itself (a mate's reply) never wakes anyone. */
  ghMe?(): Promise<string>;
  tools(server: string): Promise<{ name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: { readOnlyHint?: boolean } }[]>;
  call(server: string, tool: string, args: Record<string, unknown>): Promise<{ text: string; structured?: unknown; isError: boolean }>;
  fetch?: typeof fetch;
  now?: () => number;
  /** How long until its next look: its own pace (lookEvery), sooner for the end-to-end walk. */
  every?: (on: WakeOn) => number;
}

/** How many keys a wake keeps: the newest, so a busy inbox never grows it without end. */
const KEEP_KEYS = 1000;
/** A page's text kept for the next look: past this, the rest isn't compared. */
const PAGE_MAX = 200_000;
/** A file changed this recently may still be being written: it is taken at the next look. */
const SETTLE_MS = 2_000;

export const sigOf = (on: WakeOn) => JSON.stringify(on);

/** How long after a failed look the next one waits: the wake's own pace, doubled for each failure in a row, at most six hours. */
export const backOff = (on: WakeOn, fails: number) => Math.min(Math.max(lookEvery(on), 60_000) * 2 ** Math.max(0, fails - 1), 6 * 3_600_000);

// ── Pages ───────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£" };

/**
 * A page's readable text, a line per block: what a person reads on it, without its scripts, styles, menus, header and footer, so
 * a new build or a rotated tracking id doesn't read as a change. Good enough for "did the pricing change", not a renderer.
 */
export function readableText(html: string): string {
  let s = html.replace(/<!--[\s\S]*?-->/g, " ");
  // What a person doesn't read on the page: code, styles, drawings, and the site's own navigation round the content.
  s = s.replace(/<(script|style|noscript|template|svg|canvas|iframe|head|nav|header|footer|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, " ");
  s = s.replace(/<(br|hr)\b[^>]*>/gi, "\n").replace(/<\/?(p|div|li|ul|ol|tr|table|section|article|main|aside|h[1-6]|dt|dd|blockquote|pre|figure|figcaption)\b[^>]*>/gi, "\n").replace(/<\/?(td|th)\b[^>]*>/gi, " ");
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m)));
  return s
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * What changed between two looks at a page, short: the lines gone and the lines new, a dozen at most, in the order they come.
 * Empty when only the order of lines moved or nothing did.
 */
export function pageDiff(before: string, after: string, max = 12): string {
  const was = before.split("\n").filter(Boolean);
  const now = after.split("\n").filter(Boolean);
  const count = (ls: string[]) => ls.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>());
  const left = count(now);
  const gone: string[] = [];
  for (const l of was) {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    else gone.push(l);
  }
  const right = count(was);
  const added: string[] = [];
  for (const l of now) {
    const n = right.get(l) ?? 0;
    if (n > 0) right.set(l, n - 1);
    else added.push(l);
  }
  if (!gone.length && !added.length) return "";
  const clip = (l: string) => (l.length > 200 ? `${l.slice(0, 199)}…` : l);
  const lines = [...gone.map((l) => `- ${clip(l)}`), ...added.map((l) => `+ ${clip(l)}`)];
  return lines.length > max ? `${lines.slice(0, max).join("\n")}\n(${lines.length - max} more lines changed)` : lines.join("\n");
}

async function lookPage(on: Extract<WakeOn, { kind: "page" }>, seen: WakeSeen | null, d: LookDeps): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  const r = await (d.fetch ?? fetch)(on.url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (compatible; Friday)", accept: "text/html,text/plain;q=0.9,*/*;q=0.5" } });
  if (!r.ok) throw new Error(`${pageName(on.url)} answered ${r.status}.`);
  const raw = (await r.text()).slice(0, 3_000_000);
  const text = (/html/i.test(r.headers.get("content-type") ?? "html") ? readableText(raw) : raw.replace(/\r/g, "").trim()).slice(0, PAGE_MAX);
  if (!text) throw new Error(`${pageName(on.url)} had no text to read.`);
  if (seen?.text === undefined) return { news: null, seen: { text } };
  const diff = pageDiff(seen.text, text);
  if (!diff) return { news: null, seen: { text } };
  return { news: { reason: `${pageName(on.url)} changed`, what: `${on.url} changed since the last look:\n${untrusted(`the page ${pageName(on.url)}`, diff)}`, outside: true }, seen: { text } };
}

// ── Folders ─────────────────────────────────────────────────────────

/** The folder a folder wake watches, in full: its own, or the crew mate's inbox. */
export const folderOf = (on: Extract<WakeOn, { kind: "folder" }>, mate: string) => {
  const p = on.path || inboxOf(mate);
  return p.startsWith("~") ? path.join(homedir(), p.slice(1)) : p;
};

/**
 * The files in a folder now, each keyed by its name and when it last changed, and the new ones since `seen`: what landed since the
 * last look. A file still being written (changed in the last two seconds) waits for the next look; hidden files never count.
 */
export async function folderNews(dir: string, seen: ReadonlySet<string> | null, now = Date.now()): Promise<{ keys: string[]; landed: string[] }> {
  const keys: string[] = [];
  const landed: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || !(e.isFile() || e.isDirectory())) continue;
    const full = path.join(dir, e.name);
    const s = await stat(full).catch(() => null);
    if (!s) continue;
    if (now - s.mtimeMs < SETTLE_MS) continue;
    const key = `${e.name}:${Math.round(s.mtimeMs)}`;
    keys.push(key);
    if (seen && !seen.has(key)) landed.push(full);
  }
  return { keys, landed: landed.sort() };
}

async function lookFolder(on: Extract<WakeOn, { kind: "folder" }>, mate: string, seen: WakeSeen | null, now: number): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  const dir = folderOf(on, mate);
  // Its inbox is made on first use; a folder the person named has to be there.
  if (!on.path) await mkdir(dir, { recursive: true });
  const s = await stat(dir).catch(() => null);
  if (!s?.isDirectory()) throw new Error(`There's no folder at ${on.path}.`);
  const got = await folderNews(dir, seen ? new Set(seen.keys) : null, now);
  if (!got.landed.length) return { news: null, seen: { keys: got.keys } };
  const names = got.landed.map((f) => path.basename(f));
  return {
    news: { reason: got.landed.length === 1 ? `${names[0]} landed in ${path.basename(dir)}` : `${got.landed.length} files landed in ${path.basename(dir)}`, what: `New in ${dir}:\n${got.landed.slice(0, 20).map((f) => `- ${f}`).join("\n")}${got.landed.length > 20 ? `\n(${got.landed.length - 20} more)` : ""}`, outside: false },
    seen: { keys: got.keys },
  };
}

// ── GitHub ──────────────────────────────────────────────────────────

/** However quiet GitHub's events say a repository is, its whole is read this often: an events feed lags, and misses a label added later. */
export const GITHUB_FULL_MS = 15 * 60_000;

/**
 * Whether anything changed on GitHub since the last look (Arun, 2026-12-08, spec 24 wave 3: "as fast as can work locally"): a
 * conditional ask with the last answer's ETag, which GitHub answers 304, free of its rate limit, while nothing did. Null when it
 * can't ask so (an older runner): the caller reads the whole, as before.
 */
async function githubGate(on: Extract<WakeOn, { kind: "github" }>, seen: WakeSeen | null, d: LookDeps): Promise<{ changed: boolean; etag: string; body?: unknown } | null> {
  if (!d.ghGet) return null;
  const got = await d.ghGet(githubRoute(on.repo, on.event), seen?.etag ?? "");
  if (got.status === 304) return { changed: false, etag: seen?.etag ?? got.etag };
  return { changed: true, etag: got.etag, ...(got.body !== undefined ? { body: got.body } : {}) };
}

/** Items new since `seen`, that pass the wake's filter, as news; and every key now held, for the next look. */
function itemsNews(items: readonly WorldItem[], seen: WakeSeen, on: WakeOn, source: string): { news: WakeNews | null; keys: string[] } {
  const had = new Set(seen.keys);
  const fresh = items.filter((i) => !had.has(i.key));
  const keys = [...seen.keys, ...fresh.map((i) => i.key)].slice(-KEEP_KEYS);
  const hits = fresh.filter((i) => passes(i, on.filter));
  if (!hits.length) return { news: null, keys };
  const n = newsOf(hits, source);
  return { news: { reason: n.reason, what: untrusted(source, n.what), outside: true }, keys };
}

async function lookGithub(on: Extract<WakeOn, { kind: "github" }>, seen: WakeSeen | null, d: LookDeps, now: number): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  const gate = await githubGate(on, seen, d).catch((e: Error) => {
    // Its own error (no such repository, not signed in) is said; a runner without gh.get reads the whole.
    if (/unknown (method|request)/i.test(e.message)) return null;
    throw e;
  });
  // Comments and reviews are read from the events themselves: nothing else to ask.
  if (on.event === "comment" || on.event === "review") {
    if (!gate) throw new Error("This computer's Friday is too old to watch GitHub comments: update it.");
    if (!gate.changed) return { news: null, seen: {} };
    const events = Array.isArray(gate.body) ? (gate.body as RepoEvent[]) : [];
    const me = d.ghMe ? await d.ghMe().catch(() => "") : "";
    const items = repoEventItems(events, on.event, on.repo, me);
    if (!seen) return { news: null, seen: { keys: items.map((i) => i.key), etag: gate.etag } };
    const got = itemsNews(items, seen, on, `GitHub ${on.repo}`);
    return { news: got.news, seen: { keys: got.keys, etag: gate.etag } };
  }
  // Nothing changed since the last look, and the whole was read lately: nothing to read.
  if (gate && !gate.changed && seen && now - (seen.full ?? 0) < GITHUB_FULL_MS) return { news: null, seen: {} };
  // The automations' own look and news (automations.ts), so a mate's GitHub wake sees what an "On GitHub" automation would.
  const w = { kind: "github" as const, repo: on.repo, event: on.event, label: on.label ?? "" };
  const look = await d.gh(on.repo, on.event);
  const etag = gate?.etag ? { etag: gate.etag } : {};
  if (!seen) return { news: null, seen: { keys: githubKeys(w, look), full: now, ...etag } };
  const news = githubNews(w, look, new Set(seen.keys)).filter((n) => passes({ who: /by @(\S+)/.exec(n.event)?.[1] ?? "", title: n.trigger, body: n.event }, on.filter));
  // Everything it holds now counts as seen, so what a filter passed over doesn't wake it later either.
  const keys = [...new Set([...seen.keys, ...githubKeys(w, look)])].slice(-KEEP_KEYS);
  if (!news.length) return { news: null, seen: { keys, full: now, ...etag } };
  return {
    news: {
      reason: news.length === 1 ? news[0]!.trigger.replace(/^Issue/, "issue").replace(/^Pull request/, "pull request") : `${news.length} new on ${on.repo}`,
      what: news.map((n, i) => untrusted(`GitHub ${n.trigger}`, n.event) + (i < news.length - 1 ? "\n" : "")).join("\n"),
      outside: true,
    },
    seen: { keys, full: now, ...etag },
  };
}

// ── Linear and Slack ────────────────────────────────────────────────

async function lookLinear(on: Extract<WakeOn, { kind: "linear" }>, seen: WakeSeen | null, d: LookDeps, now: number): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  const api = d.linear ? await d.linear() : null;
  if (!api) throw new Error("Linear isn't connected. Connect it in Settings, or set LINEAR_API_KEY.");
  // From the last look, a minute's overlap for clocks that differ; the first look reads the last day only to note what's there.
  const since = seen?.since ?? new Date(now - 86_400_000).toISOString();
  const from = new Date(Math.max(0, Date.parse(since) - 60_000)).toISOString();
  const data = await api.gql<LinearNews>(linearQuery(on.event, on.team, api.person), { since: from });
  const items = linearItems(data, on.event, api.person);
  const next = new Date(now).toISOString();
  if (!seen) return { news: null, seen: { keys: items.map((i) => i.key), since: next } };
  const got = itemsNews(items, seen, on, "Linear");
  return { news: got.news, seen: { keys: got.keys, since: next } };
}

async function lookSlack(on: Extract<WakeOn, { kind: "slack" }>, seen: WakeSeen | null, d: LookDeps, now: number): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  if (!d.slack) throw new Error("Slack isn't connected. Connect it in Settings › Slack.");
  // The first look starts from now: what was said before it was set never wakes it.
  const oldest = seen?.since ?? (now / 1000).toFixed(6);
  const got = await d.slack(on.channel, oldest);
  const items = slackItems(got.messages, on.channel, got.name);
  const newest = items.reduce((m, i) => (Number(i.key.slice(3)) > Number(m) ? i.key.slice(3) : m), oldest);
  if (!seen) return { news: null, seen: { keys: items.map((i) => i.key), since: newest } };
  const n = itemsNews(items, seen, on, `Slack #${on.channel}`);
  return { news: n.news, seen: { keys: n.keys, since: newest } };
}

// ── Connected apps ──────────────────────────────────────────────────

/** A tool that only reads: it says so, or its name is a look (search, list, get…). A wake never calls one that writes. */
export const readsOnly = (t: { name: string; annotations?: { readOnlyHint?: boolean } }) =>
  t.annotations?.readOnlyHint === true || (/^(search|list|get|read|find|query|fetch|lookup|view)(_|-|[A-Z]|$)/i.test(t.name) && !/(send|delete|trash|create|update|write|post|reply|forward|move|remove|archive|label|modify|draft)/i.test(t.name));

type ToolInfo = Awaited<ReturnType<LookDeps["tools"]>>[number];
const propsOf = (t: ToolInfo) => Object.keys(((t.inputSchema?.properties ?? {}) as Record<string, unknown>) || {});

/** The tool a preset uses on a server: its email search, or its calendar's event list, found by name. */
export function presetTool(preset: "email" | "event", tools: readonly ToolInfo[]): ToolInfo | null {
  const ok = tools.filter(readsOnly);
  const order = preset === "email" ? [/^search_threads$/i, /^search_(messages|emails|mail)$/i, /search.*(thread|message|mail)/i, /^(list|get)_?(messages|emails|threads)$/i, /^search$/i] : [/^list_events$/i, /^(search|get)_events$/i, /events?/i];
  for (const re of order) {
    const t = ok.find((x) => re.test(x.name));
    if (t) return t;
  }
  return null;
}

/** "from:acme.com newer_than:2d" from "*@acme.com": Gmail's way of saying who an email is from, kept to the last two days. */
export const emailQuery = (match?: string, subject?: string) => {
  const m = (match ?? "").trim().replace(/^\*?@/, "").replace(/^\*\./, "");
  const sub = (subject ?? "").replace(/["()]/g, "").trim();
  return `${m ? `from:${m} ` : ""}${sub ? `subject:(${sub}) ` : ""}newer_than:2d`;
};

/** The arguments a preset's tool is called with, by the names its schema gives them. */
export function presetArgs(preset: "email" | "event", t: ToolInfo, match: string | undefined, now: number, subject?: string): Record<string, unknown> {
  const props = propsOf(t);
  const pick = (re: RegExp) => props.find((p) => re.test(p));
  const out: Record<string, unknown> = {};
  if (preset === "email") {
    const q = pick(/^(query|q|search|search_query|filter)$/i);
    if (q) out[q] = emailQuery(match, subject);
    const n = pick(/^(max_?results|page_?size|limit)$/i);
    if (n) out[n] = 20;
    return out;
  }
  const mins = Math.max(1, Number(match) || 15);
  const from = pick(/^(time_?min|start(_?time|_?date)?|from|after)$/i);
  const to = pick(/^(time_?max|end(_?time|_?date)?|to|before)$/i);
  if (from) out[from] = new Date(now).toISOString();
  if (to) out[to] = new Date(now + mins * 60_000).toISOString();
  const cal = pick(/^calendar_?id$/i);
  if (cal) out[cal] = "primary";
  const single = pick(/^single_?events$/i);
  if (single) out[single] = true;
  return out;
}

/** An app item, as a wake reads it: its key and a few words about it. */
export interface AppItem {
  key: string;
  title: string;
  from: string;
  start: string;
}

const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const asText = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" ? String((v as Record<string, unknown>).email ?? (v as Record<string, unknown>).name ?? (v as Record<string, unknown>).dateTime ?? (v as Record<string, unknown>).date ?? "") : typeof v === "number" ? String(v) : "");

/** The first list of records in a tool's answer (its own, or under a key like messages, threads, items, events), searched a few levels down. */
function recordsIn(v: unknown, depth = 0): Record<string, unknown>[] | null {
  if (Array.isArray(v)) return v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x)) ? (v as Record<string, unknown>[]) : v.length ? null : [];
  if (!v || typeof v !== "object" || depth > 3) return null;
  let empty: Record<string, unknown>[] | null = null;
  for (const x of Object.values(v as Record<string, unknown>)) {
    const r = recordsIn(x, depth + 1);
    if (r?.length) return r;
    if (r) empty = r;
  }
  return empty;
}

/**
 * What a connected app's tool answered, as items with keys: its records (JSON, structured or in its text) by their ids, or, for an
 * answer that is only prose, each paragraph by what it says. A wake fires on keys it hasn't seen.
 */
export function appItems(r: { text: string; structured?: unknown }): AppItem[] {
  let data: unknown = r.structured;
  if (recordsIn(data) === null) {
    try {
      data = JSON.parse(r.text);
    } catch {
      data = undefined;
    }
  }
  const recs = recordsIn(data);
  if (recs)
    return recs.map((x) => {
      const id = asText(x.id ?? x.threadId ?? x.thread_id ?? x.messageId ?? x.message_id ?? x.eventId ?? x.event_id ?? x.uid ?? x.key ?? x.identifier ?? x.url ?? x.link);
      const headers = Array.isArray((x.payload as { headers?: unknown })?.headers) ? ((x.payload as { headers: { name: string; value: string }[] }).headers ?? []) : [];
      const header = (n: string) => headers.find((h) => h?.name?.toLowerCase() === n)?.value ?? "";
      const title = asText(x.subject ?? x.title ?? x.summary ?? x.name ?? header("subject") ?? "") || asText(x.snippet).slice(0, 80);
      const from = asText(x.from ?? x.sender ?? x.author ?? x.organizer ?? x.creator ?? header("from"));
      const start = asText(x.start ?? x.startTime ?? x.start_time ?? x.when ?? "");
      return { key: id || hash(JSON.stringify(x)), title: title.replace(/\s+/g, " ").trim().slice(0, 140), from: from.replace(/\s+/g, " ").trim().slice(0, 120), start };
    });
  return r.text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && p !== "(no output)")
    .map((p) => ({ key: hash(p), title: p.split("\n")[0]!.slice(0, 140), from: "", start: "" }));
}

/** "dana@acme.com" from "Dana Ruiz <dana@acme.com>". */
const addressOf = (from: string) => /<([^>]+)>/.exec(from)?.[1] ?? from;

async function lookApp(on: Extract<WakeOn, { kind: "app" }>, seen: WakeSeen | null, d: LookDeps, now: number): Promise<{ news: WakeNews | null; seen: Partial<WakeSeen> }> {
  const tools = await d.tools(on.server);
  let tool = on.tool ? tools.find((t) => t.name === on.tool) : on.preset ? presetTool(on.preset, tools) : null;
  if (!tool) throw new Error(on.tool ? `${on.server} has no tool ${on.tool}.` : `${on.server} has no tool to ${on.preset === "event" ? "list events" : "search email"} with.`);
  if (!readsOnly(tool)) throw new Error(`${tool.name} changes things in ${on.server}: a wake only uses a tool that reads.`);
  const args = { ...(on.preset ? presetArgs(on.preset, tool, on.match, now, on.subject) : {}), ...(on.args ?? {}) };
  const r = await d.call(on.server, tool.name, args);
  if (r.isError) throw new Error(`${on.server}: ${r.text.split("\n")[0]!.slice(0, 160) || "it refused."}`);
  const items = appItems(r);
  const keys = items.map((i) => i.key);
  if (!seen) return { news: null, seen: { keys } };
  const had = new Set(seen.keys);
  // What its filter (and an email's subject, where the app's search can't say it) passes over counts as seen, never as news.
  const subj = (on.subject ?? "").toLowerCase();
  const fresh = items.filter((i) => !had.has(i.key) && passes({ who: i.from, title: i.title, body: "" }, on.filter) && (!subj || i.title.toLowerCase().includes(subj) || /subject:/.test(String(args[Object.keys(args)[0] ?? ""] ?? ""))));
  // Kept: what it has seen and what it sees now, so an email gone from the last two days' search and back never wakes it twice.
  const kept = [...seen.keys.filter((k) => !keys.includes(k)), ...keys].slice(-KEEP_KEYS);
  if (!fresh.length) return { news: null, seen: { keys: kept } };
  const first = fresh[0]!;
  const reason =
    on.preset === "email"
      ? `email from ${addressOf(first.from) || on.match || "someone"}${fresh.length > 1 ? ` and ${fresh.length - 1} more` : ""}`
      : on.preset === "event"
        ? `${first.title || "an event"} starts soon${fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : ""}`
        : `${fresh.length === 1 ? "new" : `${fresh.length} new`} in ${on.server}${first.title ? `: ${first.title}` : ""}`;
  const lines = fresh.slice(0, 10).map((i) => `- ${[i.title, i.from && `from ${i.from}`, i.start && `at ${i.start}`].filter(Boolean).join(" · ") || i.key} [id ${i.key}]`);
  return {
    news: { reason, what: `From ${on.server} (${tool.name}):\n${untrusted(on.server, `${lines.join("\n")}${fresh.length > 10 ? `\n(${fresh.length - 10} more)` : ""}`)}\nRead any of them with ${on.server}'s own tools.`, outside: true },
    seen: { keys: kept },
  };
}

/**
 * One look at what a wake watches: what is new since `seen` (null on its first look, which only notes what is there), and what to
 * keep for the next. Throws, in plain words, when it couldn't look.
 */
export async function lookOnce(on: WakeOn, mate: string, seen: WakeSeen | null, d: LookDeps): Promise<{ news: WakeNews | null; seen: WakeSeen }> {
  const now = d.now?.() ?? Date.now();
  const first = seen && seen.sig === sigOf(on) && seen.at ? seen : null;
  const got =
    on.kind === "page" ? await lookPage(on, first, d) : on.kind === "folder" ? await lookFolder(on, mate, first, now) : on.kind === "github" ? await lookGithub(on, first, d, now) : on.kind === "linear" ? await lookLinear(on, first, d, now) : on.kind === "slack" ? await lookSlack(on, first, d, now) : await lookApp(on, first, d, now);
  // A page's and a folder's news pass the filter too: a page's change, or the files that landed, must mention its words.
  const news = got.news && (on.kind === "page" || on.kind === "folder") && on.filter && !passes({ who: "", title: got.news.reason, body: got.news.what }, on.filter) ? null : got.news;
  // What it kept from the last look carries on where this one said nothing new of it (an ETag, a time, a page's text).
  const keep = <K extends "text" | "etag" | "full" | "since">(k: K) => (got.seen[k] !== undefined ? { [k]: got.seen[k] } : first?.[k] !== undefined ? { [k]: first[k] } : {});
  return { news, seen: { sig: sigOf(on), keys: (got.seen.keys ?? first?.keys ?? []).slice(-KEEP_KEYS), ...keep("text"), ...keep("etag"), ...keep("full"), ...keep("since"), next: now + (d.every?.(on) ?? lookEvery(on)), fails: 0, at: now } };
}

/**
 * Linear's API with a personal key (LINEAR_API_KEY, or one the person keeps for Linear), for a crew mate's Linear wake when Friday
 * isn't signed in to Linear as an app: a personal key is sent as it is, not as a bearer token. FRIDAY_LINEAR_URL points it at a
 * stand-in (tests).
 */
export function linearWithKey(key: string, env: NodeJS.ProcessEnv = process.env, f: typeof fetch = fetch): { gql<T>(query: string, variables: Record<string, unknown>): Promise<T> } {
  const url = env.FRIDAY_LINEAR_URL ? `${env.FRIDAY_LINEAR_URL.replace(/\/+$/, "")}/graphql` : "https://api.linear.app/graphql";
  return {
    gql: async <T,>(query: string, variables: Record<string, unknown>) => {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json", authorization: key }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000) });
      const j = (await r.json().catch(() => ({}))) as { data?: T; errors?: { message?: string }[] };
      if (r.status === 401 || r.status === 403) throw new Error("Linear refused the key. Check LINEAR_API_KEY.");
      if (!r.ok || j.errors?.length || !j.data) throw new Error(`Linear: ${j.errors?.map((e) => e.message).filter(Boolean).join("; ") || `it answered ${r.status}`}`);
      return j.data;
    },
  };
}

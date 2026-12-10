import { touchesSecrets } from "./command-class.js";
import { pieces } from "./guardrails.js";

/**
 * Overnight trust, per crew mate (spec 24 wave 2; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY
 * AGENTS"). While the person is away every go-ahead is skipped and kept as a draft for the morning (app.ts crewGoAhead). This is a
 * short list, set by the person for one mate, of outside actions it may take while they are away, each scoped to one place: a
 * site's forms, a channel, a repository's issues, its own branches. Off until the person adds one. Never money, keys, deleting,
 * the computer's settings, a sign-in, a push to main, a deploy or a release: those stay drafts whatever the list says.
 *
 * Pure: the app reads a mate's list, matches each go-ahead it asks while the person is away, says yes as them for a match and logs it.
 */

export type OvernightKind = "form" | "post" | "reply" | "push";

export interface OvernightRule {
  id: string;
  kind: OvernightKind;
  /** Where it holds: a site (futuretools.io), a channel (updates), a repository (owner/name), a branch pattern (friday/*); "*" for any where the kind allows it. */
  scope: string;
  at: number;
}

/** What the app knows of a go-ahead: its guard kind, the one item it is about, and where it goes when the runner could tell. */
export interface OvernightAsk {
  guard: string;
  item: string;
  /** The runner's read of a connector call's input (askTarget): "slack:updates", "github:owner/name", "web:host". */
  target?: string;
}

export const OVERNIGHT_KINDS: readonly OvernightKind[] = ["form", "post", "reply", "push"];
/** The most rules one mate keeps: the list stays short and readable. */
export const MAX_OVERNIGHT = 8;
/** Kinds whose action can be taken back afterwards (a post or comment deleted, a branch pushed back); a form sent can't. */
export const UNDOABLE: ReadonlySet<OvernightKind> = new Set(["post", "reply", "push"]);

/** A branch that is shared or ships: never pushed to under overnight trust. Kept with guardrails.ts SHARED_BRANCH. */
const SHARED_BRANCH = /^(?:(?:origin|upstream)\/)?(?:main|master|trunk|develop|release(?:[/-].*)?|prod(?:uction)?|deploy(?:[/-].*)?|live|stable|gh-pages|HEAD)$/i;

const host = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/:?#].*$/, "");
const channel = (s: string) => s.trim().toLowerCase().replace(/^#/, "");
const repo = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");

/** A scope as the page sends it, made plain; "" when it isn't one for that kind. */
export function cleanScope(kind: OvernightKind, raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim().slice(0, 120) : "";
  if (s === "*" || /^any\b/i.test(s)) return kind === "post" ? "" : "*";
  if (kind === "form") return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host(s)) ? host(s) : "";
  if (kind === "post") return /^[\w.-]{1,80}$/.test(channel(s)) ? channel(s) : "";
  if (kind === "reply") return /^[\w.-]+\/[\w.-]+$/.test(repo(s)) ? repo(s) : "";
  // A branch or a prefix pattern; never a shared one.
  const b = s.replace(/^refs\/heads\//, "");
  return /^[\w./*-]{1,80}$/.test(b) && !SHARED_BRANCH.test(b.replace(/\/?\*$/, "")) ? b : "";
}

/** A mate's list as the page sends it: known kinds, a scope each, no repeats, at most MAX_OVERNIGHT. Undefined when empty. */
export function cleanOvernight(v: unknown, now = Date.now()): OvernightRule[] | undefined {
  const out: OvernightRule[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const kind = r.kind as OvernightKind;
    if (!OVERNIGHT_KINDS.includes(kind)) continue;
    const scope = cleanScope(kind, r.scope);
    if (!scope || out.some((y) => y.kind === kind && y.scope === scope)) continue;
    const id = typeof r.id === "string" && /^[\w-]{2,24}$/.test(r.id) ? r.id : `${kind}-${now.toString(36)}${out.length}`;
    out.push({ id, kind, scope, at: typeof r.at === "number" ? r.at : now });
    if (out.length >= MAX_OVERNIGHT) break;
  }
  return out.length ? out : undefined;
}

/** The rule in plain words, as the mate's page and the room's line say it. */
export function ruleWords(r: Pick<OvernightRule, "kind" | "scope">): string {
  const any = r.scope === "*";
  switch (r.kind) {
    case "form":
      return any ? "Submit forms on any site" : `Submit forms on ${r.scope}`;
    case "post":
      return `Post in #${r.scope}`;
    case "reply":
      return any ? "Reply on GitHub issues and pull requests" : `Reply on GitHub issues in ${r.scope}`;
    case "push":
      return any ? "Push to its own branches" : `Push to ${r.scope}`;
  }
}

/** What a go-ahead is about, read from its item and target: the kind it could be allowed as, where, and what it does in words. */
export interface AskRead {
  kind: OvernightKind;
  /** The place, as a scope reads it: a host, a channel, owner/name ("" when the command didn't say), a branch. */
  place: string;
  /** "clicked “Submit” on futuretools.io", "posted in #updates", "replied on issue #12 in o/r", "pushed friday/fix". */
  did: string;
}

const CHROME_CLICK = /^Click “(.+)” on (\S+) in Chrome$/;
const SEND_VERB = /(post|send|reply|message|chat_postmessage|create_message)/;
const COMMENT_VERB = /(add_issue_comment|create_issue_comment|add_comment|comment_on|create_comment|add_pull_request_comment|reply_to_review|pull_request_review_comment)/;

/** Words of a shell line, quotes kept together and taken off. */
function wordsOf(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

/** The one command in a line that does something: `cd x && gh issue comment …` is the comment; two real commands are none. */
function oneCommand(line: string): string | null {
  const ps = pieces(line).filter((p) => !/^(cd|pushd|popd|echo|true|set)\b/.test(p));
  return ps.length === 1 ? ps[0]! : null;
}

/** A go-ahead read for overnight trust; null when it is nothing the list can allow (an email, a release, money, keys…). */
export function readAsk(a: OvernightAsk): AskRead | null {
  const item = (a.item ?? "").trim();
  // Secrets never go out under it, however the rest reads.
  if (!item || touchesSecrets(item)) return null;
  if (a.guard === "outside") {
    const click = CHROME_CLICK.exec(item);
    if (click) {
      const h = host(click[2]!);
      return h ? { kind: "form", place: h, did: `clicked “${click[1]!.slice(0, 60)}” on ${h}` } : null;
    }
    const [svc, where = ""] = (a.target ?? "").split(":", 2) as [string, string?];
    if (/^mcp__/i.test(item)) {
      const verb = item.toLowerCase().split("__").slice(2).join("_");
      if ((svc === "slack" || svc === "discord") && where && SEND_VERB.test(verb)) return { kind: "post", place: channel(where), did: `posted in #${channel(where)}` };
      if (svc === "github" && COMMENT_VERB.test(verb)) return { kind: "reply", place: repo(where), did: `commented on GitHub${where ? ` in ${repo(where)}` : ""}` };
      return null;
    }
    const cmd = oneCommand(item);
    if (!cmd) return null;
    const w = wordsOf(cmd);
    if (w[0] === "gh" && (w[1] === "issue" || w[1] === "pr") && w[2] === "comment") {
      const at = w.findIndex((x) => x === "-R" || x === "--repo");
      const r = at > 0 ? repo(w[at + 1] ?? "") : (/^--repo=(.+)$/.exec(w.find((x) => x.startsWith("--repo=")) ?? "")?.[1] ?? "");
      const num = /^\d+$/.test(w[3] ?? "") ? w[3] : /\/(?:issues|pull)\/(\d+)/.exec(w[3] ?? "")?.[1];
      const fromUrl = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\//.exec(w[3] ?? "")?.[1];
      const place = repo(r || fromUrl || (svc === "github" ? where : ""));
      return { kind: "reply", place, did: `replied on ${w[1] === "pr" ? "pull request" : "issue"}${num ? ` #${num}` : ""}${place ? ` in ${place}` : ""}` };
    }
    return null;
  }
  if (a.guard === "ship") {
    const cmd = oneCommand(item);
    if (!cmd) return null;
    const w = wordsOf(cmd);
    if (w[0] !== "git" || w[1] !== "push") return null;
    const args = w.slice(2);
    // Force, mirror, tags, deleting a branch: never under overnight trust.
    if (args.some((x) => /^(-f|--force.*|--mirror|--tags|--all|-d|--delete|--prune)$/.test(x) || /^-[a-z]*f/.test(x) || x.startsWith("+") || x.startsWith(":"))) return null;
    const pos = args.filter((x) => !x.startsWith("-"));
    const ref = pos[1] ?? "";
    // A plain `git push` names no branch: what it pushes isn't known here, so it isn't allowed.
    if (!ref) return null;
    const branch = (ref.includes(":") ? ref.split(":")[1]! : ref).replace(/^refs\/heads\//, "");
    if (!branch || SHARED_BRANCH.test(branch) || /^v?\d+\.\d+/.test(branch)) return null;
    return { kind: "push", place: branch, did: `pushed ${branch}` };
  }
  return null;
}

const globMatch = (pattern: string, s: string) => (pattern.endsWith("*") ? s.startsWith(pattern.slice(0, -1)) : s === pattern);

/** Whether one rule covers a read go-ahead. */
export function covers(r: OvernightRule, x: AskRead): boolean {
  if (r.kind !== x.kind) return false;
  if (r.scope === "*") return r.kind !== "post";
  if (!x.place) return false;
  switch (r.kind) {
    case "form":
      return x.place === r.scope || x.place.endsWith(`.${r.scope}`);
    case "post":
      return x.place === r.scope;
    case "reply":
      return x.place === r.scope;
    case "push":
      return globMatch(r.scope, x.place);
  }
}

/** The rule on a mate's list that lets it take this go-ahead while the person is away, with the read; null: it stays a draft. */
export function overnightMatch(rules: readonly OvernightRule[] | undefined, a: OvernightAsk): { rule: OvernightRule; read: AskRead } | null {
  if (!rules?.length) return null;
  // The never list, whatever the rules say: only the two kinds of go-ahead the list is for.
  if (a.guard !== "outside" && a.guard !== "ship") return null;
  const read = readAsk(a);
  if (!read) return null;
  const rule = rules.find((r) => covers(r, read));
  return rule ? { rule, read } : null;
}

/** The rule to offer after the person said yes to this by day ("Allow this overnight from now on"); null when there is none to offer. */
export function offerFor(a: OvernightAsk): Pick<OvernightRule, "kind" | "scope"> | null {
  if (a.guard !== "outside" && a.guard !== "ship") return null;
  const read = readAsk(a);
  if (!read) return null;
  const scope = read.kind === "push" ? "*" : read.place;
  return scope ? { kind: read.kind, scope } : null;
}

/** The one quiet line in the room for an action taken under it: "Sage clicked “Submit” on futuretools.io". The tag is the UI's. */
export const overnightLine = (name: string, did: string) => `${name} ${did}`;

/** What the mate is told, as the person, when they press Undo on such a line. */
export function undoText(did: string, item: string): string {
  return `Undo what you did while I was away: you ${did} (${item.slice(0, 300)}). Take it back now (delete the post or comment you made, or push the branch back to where it was before), then say in one line that it's undone.`;
}

/** A short line on the mate's own list, for its instructions: what it may do while the person is away, or nothing. */
export function overnightNote(rules: readonly OvernightRule[] | undefined): string | null {
  if (!rules?.length) return null;
  return `While the person is away you may still do these without waiting for them: ${rules.map((r) => ruleWords(r).replace(/^./, (c) => c.toLowerCase())).join("; ")}. Everything else outside stays a draft for the morning.`;
}

/**
 * Where a connector call goes, from its input, for the go-ahead (runner.ts): "slack:updates", "github:owner/name". Only what a rule
 * can name; "" otherwise.
 */
export function askTarget(tool: string, input: Record<string, unknown>): string {
  const n = tool.toLowerCase();
  if (!n.startsWith("mcp__")) return "";
  const server = n.split("__")[1] ?? "";
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string).trim() : "");
  if (/slack/.test(server) || /discord/.test(server)) {
    const ch = s("channel_name") || s("channel") || s("channel_id") || s("channelId");
    return ch ? `${/discord/.test(server) ? "discord" : "slack"}:${channel(ch)}` : "";
  }
  if (/github/.test(server)) {
    const owner = s("owner"),
      name = s("repo") || s("repository");
    const r = name.includes("/") ? name : owner && name ? `${owner}/${name}` : "";
    return r ? `github:${repo(r)}` : "github:";
  }
  return "";
}

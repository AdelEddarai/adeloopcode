/**
 * The apps each crew mate gets, at a level (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these crew
 * mates as well like we did with artifacts"; the crew-powers mock's frame 3, "Apps, per mate"). Before this every MCP server set
 * up on the computer (runner/connections.ts) went to every coding tool and every mate. Now a mate gets only the apps given to it:
 *
 * - Read: what only looks (get, list, search, read).
 * - Draft: that, and what prepares something for the person to send (a draft, a preview).
 * - Act: all of the app's tools. What it does for the person outside (sending, shipping, spending) still stops at a go-ahead
 *   (guardrails.ts) unless they have trusted it with that.
 *
 * Absent `apps` on a mate is how it was before: every app. A new mate starts with none, and asks for one (request_app) when it
 * needs it. Code sessions are not mates, and keep every app.
 *
 * Shared by the server, the runner and the page: no Node here.
 */

export type AppLevel = "read" | "draft" | "act";
export const APP_LEVELS: readonly AppLevel[] = ["read", "draft", "act"];
export const LEVEL_LABEL: Record<AppLevel, string> = { read: "Read", draft: "Draft", act: "Act" };

/** One app given to a mate: how far it goes, a note on where (an instruction to the mate, not enforced), and when it was given. */
export interface MateApp {
  level: AppLevel;
  /** "#launch, #crew only", "splashxmoon/*": told to the mate with its note. Not enforced: the app itself has no such switch. */
  scope?: string;
  /** When the person gave it, for "Allowed just now". */
  at?: number;
}

/** By connection id (runner/connections.ts Connection.id). */
export type MateApps = Record<string, MateApp>;

/** What a server said of a tool when it listed it (MCP tool annotations), kept with its test: ro read-only, rw writes, x destructive. */
export type ToolHint = "ro" | "rw" | "x";

/** A tool's hint from its MCP annotations, or undefined when it gave none. */
export function hintOf(annotations: unknown): ToolHint | undefined {
  if (!annotations || typeof annotations !== "object") return undefined;
  const a = annotations as { readOnlyHint?: unknown; destructiveHint?: unknown };
  if (a.readOnlyHint === true) return "ro";
  if (a.destructiveHint === true) return "x";
  if (a.readOnlyHint === false) return "rw";
  return undefined;
}

const READ_VERBS = new Set(["get", "list", "search", "read", "fetch", "query", "find", "lookup", "describe", "show", "view", "count", "check", "download", "retrieve", "browse", "inspect", "whoami", "me", "info", "status", "explain", "summarize"]);
const ACT_VERBS = new Set(["send", "post", "reply", "forward", "create", "update", "delete", "remove", "trash", "archive", "add", "set", "edit", "write", "put", "patch", "move", "copy", "merge", "deploy", "publish", "close", "open", "approve", "invite", "share", "assign", "label", "mark", "upload", "run", "execute", "start", "stop", "cancel", "pay", "charge", "refund", "submit", "comment", "react", "schedule", "book", "rename", "import", "sync", "subscribe", "unsubscribe", "enable", "disable", "grant", "revoke", "transfer", "accept", "decline", "rsvp", "insert", "append", "clear", "reset", "restore", "untrash", "spam", "unlabel", "modify", "save"]);
/** Words that make a writing tool one that only prepares: a draft the person sends. */
const DRAFT_WORDS = new Set(["draft", "drafts", "prepare", "compose", "preview"]);
/** Never a draft, whatever else it says: it goes out, or it is gone. */
const NEVER_DRAFT = new Set(["send", "delete", "remove", "trash", "publish", "post", "forward", "reply", "submit"]);

/** A tool's name as words: "gmail_createDraft" → ["gmail", "create", "draft"]. */
const wordsOf = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * The least level a tool needs. The server's own annotations first where it gave them (read-only is Read; destructive is Act);
 * else its name: the first verb in it says (get, list, search… Read), then a draft named as one (create_draft, prepare…) is
 * Draft, and anything else is Act, so a tool it can't place is never handed out below Act.
 */
export function toolLevel(name: string, hint?: ToolHint): AppLevel {
  const w = wordsOf(name);
  if (hint === "x") return "act";
  if (hint === "ro") return "read";
  const verb = w.find((x) => READ_VERBS.has(x) || ACT_VERBS.has(x));
  // "list_drafts" only looks: its verb says so before the word draft does.
  if (!hint && verb && READ_VERBS.has(verb)) return "read";
  if (w.some((x) => DRAFT_WORDS.has(x)) && !w.some((x) => NEVER_DRAFT.has(x))) return "draft";
  return "act";
}

const RANK: Record<AppLevel, number> = { read: 0, draft: 1, act: 2 };
/** Whether a tool that needs `needs` is within `level`. */
export const within = (needs: AppLevel, level: AppLevel) => RANK[needs] <= RANK[level];

/** A server's tools above `level`, by their own names: what's held back from a mate given the app at that level. */
export function blockedTools(names: readonly string[], hints: Record<string, ToolHint> | undefined, level: AppLevel): string[] {
  if (level === "act") return [];
  return names.filter((n) => !within(toolLevel(n, hints?.[n]), level));
}

/** The apps as the page sends them, checked: a level each, a short scope; null is back to every app (how it was before). */
export function cleanApps(v: unknown): MateApps | undefined {
  if (v === null || v === undefined || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: MateApps = {};
  for (const [id, raw] of Object.entries(v as Record<string, unknown>).slice(0, 200)) {
    if (!/^[\w-]{1,64}$/.test(id) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (!APP_LEVELS.includes(r.level as AppLevel)) continue;
    const scope = typeof r.scope === "string" ? r.scope.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    out[id] = { level: r.level as AppLevel, ...(scope ? { scope } : {}), ...(typeof r.at === "number" && Number.isFinite(r.at) ? { at: r.at } : {}) };
  }
  return out;
}

/** What a level lets it do, in a few words, for the page and the card. */
export const LEVEL_WORDS: Record<AppLevel, string> = {
  read: "can look things up, and change nothing",
  draft: "can look things up and prepare things, and you send them",
  act: "can do it all, asking you before it speaks for you, ships or spends",
};

/** The lines a mate's note gets for its apps: which, at what level, and where; or that it has none and how to ask. */
export function appsNote(apps: MateApps | undefined, named: (id: string) => string | null): string {
  if (!apps) return "";
  const given = Object.entries(apps).flatMap(([id, a]) => {
    const n = named(id);
    return n ? [`${n} (${LEVEL_LABEL[a.level]}${a.scope ? `; only ${a.scope}` : ""})`] : [];
  });
  const how = "Read only looks; Draft also prepares things the person sends; Act does it all, still asking before it speaks for them, ships or spends.";
  return given.length
    ? `Your apps: ${given.join(", ")}. ${how} Keep to the scope given. For an app you don't have, or a higher level, ask with Friday's request_app and end your turn.`
    : "You have no apps (MCP servers) yet. When you need one (their email, calendar, Slack, GitHub…), ask with Friday's request_app and end your turn.";
}

/** A connection matched to what a mate asked for by name: its own name, its directory entry's name or id, or one that starts so. */
export function findApp<T extends { id: string; name: string; catalog?: string }>(list: readonly T[], asked: string, catalogName: (catalog: string) => string | undefined): T | undefined {
  const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const want = k(asked);
  if (!want) return undefined;
  const names = (c: T) => [c.id, c.name, ...(c.catalog ? [c.catalog, catalogName(c.catalog) ?? ""] : [])].map(k).filter(Boolean);
  return list.find((c) => names(c).includes(want)) ?? list.find((c) => names(c).some((n) => n.startsWith(want) || want.startsWith(n)));
}

/** How request_app's answer starts when the card was shown: the chat card is drawn only for that (client/mate-apps.tsx). */
export const APP_ASKED = "Shown to the person:";

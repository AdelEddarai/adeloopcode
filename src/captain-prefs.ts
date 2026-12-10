/**
 * A Captain's own settings (Arun, 2026-12-04: "more customization for the captains setup like giving the user more control on how
 * this can go about like what models, tools etc go all out", the mock at claude.ai/artifact/XfxJmMtHkrrrx8CTSBnz5f): which coding
 * tools its crew may use and on which models, how it picks between them, how many agents at once, who plays which role, what the
 * crew may run without asking, how work is checked and shipped, and what it may spend. Every field is optional: absent is what a
 * Captain did before these settings existed, so an old record runs exactly as it did, with one exception said at PERM_DEFAULT.
 *
 * Pure: the store (managers.ts cleanManager), the run loop (managers-run.ts) and the runner (runner.ts) read these helpers, never
 * the raw fields, so a default lives in one place.
 */
import { classesOf, COMMAND_CLASSES, type CommandClass } from "./command-class.js";
import { ENGINE_TOOLS, type EngineTool } from "./types.js";

export type PermLevel = "allow" | "ask" | "never";
export const PERM_LEVELS: readonly PermLevel[] = ["allow", "ask", "never"];
/** How the crew's tool is picked for a step: the best fit (the router's odds, spread over the crew), the least busy, or your order. */
export type CrewPick = "fit" | "spread" | "order";
/** When the Captain itself moves to its step-up model: on a hard call (today's rule), only when a step fails, or never. */
export type StepWhen = "hard" | "fails" | "never";
/** How it cuts a goal into steps. */
export type PlanSize = "big" | "balanced" | "small";
/** When a plan gets a Code Reviewer step added at its end: when two or more steps write code (today's rule), on every plan, or never. */
export type AddReview = "auto" | "always" | "never";
/** What happens to a step after its last try fails: the Captain revises or asks you (today's rule), another tool tries, or it's skipped. */
export type AfterTries = "ask" | "other" | "skip";
/** A tool near its usage limit: the step goes to another ready tool (today's rule), or waits for that one. */
export type NearLimit = "move" | "wait";
/** When finished steps' copies come into the project folder: when a later step needs them or at the end (today's rule), or as each passes. */
export type BringWhen = "needed" | "each";
/** Who checks a finished step: as in Settings › Checks (absent), off, another tool than the author's, or one tool. */
export type ReviewBy = "off" | "auto" | EngineTool;

/** A role pinned to a tool and model, or one of the person's own ("Accessibility Reviewer") with what it does. */
export interface RolePin {
  name: string;
  /** A tool; "other" for one other than the tool that wrote what it checks; absent, the Captain picks. */
  tool?: EngineTool | "other";
  /** A model id that tool takes; absent, the tool's own pick for the role. */
  model?: string;
  /** For a role of the person's own: what an agent in it does. */
  brief?: string;
}

export interface CaptainPrefs {
  stepWhen?: StepWhen;
  planSize?: PlanSize;
  /** The most steps in a plan, 2 to 12. */
  planMax?: number;
  /** Each coding tool the crew may use (absent: on) and its model (absent: the tool's own pick per role). */
  tools?: Partial<Record<EngineTool, { off?: true; model?: string }>>;
  /** The tools in the person's order, first first: for pick "order", and how Crew lists them. */
  order?: EngineTool[];
  pick?: CrewPick;
  /** Agents running at once in a plan, 1 to 8. */
  atOnce?: number;
  /** "(two tries)" on a hard step: two agents on different tools and a judge. */
  twins?: boolean;
  /** A step that checks others' work goes to another tool than the one that wrote it. */
  crossReview?: boolean;
  addReview?: AddReview;
  nearLimit?: NearLimit;
  roles?: RolePin[];
  /** Said to every agent and to the Captain when it plans. */
  rules?: string;
  perms?: Partial<Record<CommandClass, PermLevel>>;
  /** Paths the crew never changes: globs from the project's root ("infra/**", ".env*"). */
  keepOut?: string[];
  review?: ReviewBy;
  walk?: boolean;
  /** Tries per step, 1 to 3: a run that errors is tried again, a failed check sent back, up to this many in all. */
  tries?: number;
  afterTries?: AfterTries;
  /** What its branches start with ("friday/"). */
  branchPrefix?: string;
  draftPr?: boolean;
  /** The branch its pull requests go into; absent, the repo's default. */
  base?: string;
  bring?: BringWhen;
  /** Dollars a day for the Captain and its crew together; past it no new step starts until tomorrow (running ones finish). */
  usdDay?: number;
  /** Dollars for one goal, every round of it; past it no new step of that goal starts. */
  usdGoal?: number;
  /** The days it works, 0 Sunday to 6 Saturday; absent, every day. A day off is quiet all day. */
  days?: number[];
}

export const PLAN_MAX_DEFAULT = 8;
export const PLAN_MAX_MOST = 12;
export const AT_ONCE_DEFAULT = 4;
export const AT_ONCE_MOST = 8;
export const TRIES_DEFAULT = 2;
export const BRANCH_PREFIX_DEFAULT = "friday/";
export const RULES_MAX = 4000;
export const KEEP_OUT_MAX = 30;
export const ROLES_MAX = 24;

/**
 * What the crew may run when nothing is set. Before these settings a crew agent ran everything; now pushing and opening pull
 * requests (publish) and deploys ask first, since shipping is the person's (memory: crew-asks-only-important, autonomy-first).
 * Everything routine runs.
 */
export const PERM_DEFAULT: Record<CommandClass, PermLevel> = { read: "allow", checks: "allow", build: "allow", install: "allow", git: "allow", publish: "ask", deploy: "ask", destructive: "allow", other: "allow" };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));
export const planMaxOf = (p?: CaptainPrefs) => clamp(p?.planMax ?? PLAN_MAX_DEFAULT, 2, PLAN_MAX_MOST);
export const atOnceOf = (p?: CaptainPrefs) => clamp(p?.atOnce ?? AT_ONCE_DEFAULT, 1, AT_ONCE_MOST);
export const triesOf = (p?: CaptainPrefs) => clamp(p?.tries ?? TRIES_DEFAULT, 1, 3);
export const twinsOn = (p?: CaptainPrefs) => p?.twins !== false;
export const crossOn = (p?: CaptainPrefs) => p?.crossReview !== false;
export const prefixOf = (p?: CaptainPrefs) => p?.branchPrefix || BRANCH_PREFIX_DEFAULT;
export const draftOf = (p?: CaptainPrefs) => p?.draftPr === true;
/** Kinds that always ask at least, whatever is set: pushing, pull requests and releases are the person's (the approved pick, 2026-12-04). */
export const ALWAYS_ASKS: readonly CommandClass[] = ["publish"];
const floor = (k: CommandClass, v: PermLevel): PermLevel => (v === "allow" && ALWAYS_ASKS.includes(k) ? "ask" : v);
export const permsOf = (p?: CaptainPrefs): Record<CommandClass, PermLevel> => {
  const all = { ...PERM_DEFAULT, ...(p?.perms ?? {}) };
  for (const k of COMMAND_CLASSES) all[k] = floor(k, all[k]);
  return all;
};
/** Whether a tool may take the crew's work. */
export const toolOn = (p: CaptainPrefs | undefined, t: EngineTool) => !p?.tools?.[t]?.off;
/** A day it doesn't work (CaptainPrefs.days), which counts as quiet all day. */
export const dayOff = (p: CaptainPrefs | undefined, now: number) => !!p?.days && !p.days.includes(new Date(now).getDay());

/**
 * The ranked tools as this Captain's crew may use them: tools turned off dropped, each one's model set where the person set one,
 * and in the person's order when it picks by order. Same shape in, same shape out, so pickCrewTool reads it as before.
 */
export function crewRanked<T extends { tool: EngineTool; model: string | null }>(ranked: readonly T[], p?: CaptainPrefs): T[] {
  const on = ranked.filter((r) => toolOn(p, r.tool)).map((r) => (p?.tools?.[r.tool]?.model ? { ...r, model: p.tools[r.tool]!.model! } : r));
  if (p?.pick !== "order" || !p.order?.length) return on;
  const at = (t: EngineTool) => ((i) => (i < 0 ? 99 : i))(p.order!.indexOf(t));
  return [...on].sort((a, b) => at(a.tool) - at(b.tool));
}

/**
 * The pin for a role, by the role's canonical name or its words: "Reviewer" pins "Code Reviewer", "Tester" pins "Test Engineer"
 * only through `canon` (managers.ts roleCanon knows the aka's). The exact name wins over a near one.
 */
export function rolePin(p: CaptainPrefs | undefined, role: string, canon: (s: string) => string | undefined = () => undefined): RolePin | undefined {
  const list = p?.roles ?? [];
  if (!list.length || !role.trim()) return undefined;
  const key = (s: string) => (canon(s) ?? s.trim()).toLowerCase();
  const r = key(role);
  return list.find((x) => key(x.name) === r) ?? list.find((x) => r.split(/\s+/).includes(x.name.trim().toLowerCase()));
}

/** A branch for a goal: the person's prefix, then its name. */
export const branchFor = (p: CaptainPrefs | undefined, slug: string, id: string) => `${prefixOf(p)}${slug}-${id}`;

/* ── What the crew may run (runner.ts reads the resolved rules) ───────────────────────────────────────────────────────────── */

/** The crew's command rules as the runner holds them: every class's level, and the paths kept out. */
export interface CrewRules {
  classes: Record<CommandClass, PermLevel>;
  keepOut: string[];
}
export const crewRulesOf = (p?: CaptainPrefs): CrewRules => ({ classes: permsOf(p), keepOut: p?.keepOut ?? [] });

/** Rules as sent over the wire, checked: unknown classes and levels dropped, anything missing at its default. Null when not rules. */
export function cleanCrewRules(x: unknown): CrewRules | null {
  if (!x || typeof x !== "object") return null;
  const o = x as { classes?: unknown; keepOut?: unknown };
  const classes = { ...PERM_DEFAULT };
  if (o.classes && typeof o.classes === "object")
    for (const [k, v] of Object.entries(o.classes as Record<string, unknown>)) if ((COMMAND_CLASSES as readonly string[]).includes(k) && (PERM_LEVELS as readonly unknown[]).includes(v)) classes[k as CommandClass] = floor(k as CommandClass, v as PermLevel);
  const keepOut = Array.isArray(o.keepOut) ? o.keepOut.filter((g): g is string => typeof g === "string" && !!cleanGlob(g)).slice(0, KEEP_OUT_MAX) : [];
  return { classes, keepOut };
}

const STRICT: Record<PermLevel, number> = { allow: 0, ask: 1, never: 2 };
/**
 * A command against the rules: the strictest level among its parts' kinds ("npm test && npm publish" is as strict as publish), and
 * the kind that made it so, for the reason. A command that names a kept-out path to change it (rm, mv, a redirect) is never.
 */
export function commandRule(line: string, r: CrewRules): { level: PermLevel; kind: CommandClass; path?: string } {
  const kinds = classesOf(line);
  let worst: { level: PermLevel; kind: CommandClass } = { level: "allow", kind: kinds[0] ?? "other" };
  for (const k of kinds) if (STRICT[r.classes[k]] > STRICT[worst.level]) worst = { level: r.classes[k], kind: k };
  if (worst.level !== "never" && r.keepOut.length && /(^|[;&|]\s*)(rm|mv|cp|tee|truncate|sed\s+-i|chmod|chown)\b|>/.test(line)) {
    const hit = line
      .split(/\s+/)
      .map((w) => w.replace(/^["'>]+|["';&|]+$/g, ""))
      .find((w) => w && keptOut(w, r.keepOut));
    if (hit) return { level: "never", kind: worst.kind, path: hit };
  }
  return worst;
}

/** A glob from the person, tidied: trimmed, no leading "./" or "/", no "..". Empty when it can't be one. */
export function cleanGlob(g: string): string {
  const s = g.trim().replace(/^\.\//, "").replace(/^\/+/, "");
  if (!s || s.length > 200 || s.split("/").includes("..") || /[\0\n]/.test(s)) return "";
  return s;
}
const globRe = (g: string) =>
  new RegExp(
    `^${g
      .split("**")
      .map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]"))
      .join(".*")}(/.*)?$`,
  );
/**
 * Whether a path (relative to the project, or absolute inside it, or inside one of its copies) is kept out. A bare name with no
 * slash ("secrets.json", ".env*") matches at any depth, as .gitignore reads it.
 */
export function keptOut(path: string, globs: readonly string[]): boolean {
  const rel = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const tails = [rel];
  // An absolute path or a copy's path: every tail of it, so "infra/**" matches /x/proj/infra/a and /x/.friday/worktrees/proj-1/infra/a.
  const parts = rel.split("/").filter(Boolean);
  for (let i = 1; i < parts.length; i++) tails.push(parts.slice(i).join("/"));
  return globs.some((g0) => {
    const g = cleanGlob(g0);
    if (!g) return false;
    const re = globRe(g);
    if (!g.includes("/")) return parts.some((seg) => re.test(seg));
    return tails.some((t) => re.test(t));
  });
}

/* ── Checking what the page sends ─────────────────────────────────────────────────────────────────────────────────────────── */

const isTool = (x: unknown): x is EngineTool => (ENGINE_TOOLS as readonly unknown[]).includes(x);
const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T => (list as readonly unknown[]).includes(x);
const modelId = (x: unknown) => (typeof x === "string" && /^[\w.:@/\-[\]]{1,80}$/.test(x.trim()) ? x.trim() : "");
const words = (x: unknown, n: number) => (typeof x === "string" ? x.replace(/\r/g, "").trim().slice(0, n) : "");
/** A branch name's start git takes: letters, numbers, ".", "_", "-" and "/", not starting with "-" or "/", no "..", "//" or ".lock". */
export function cleanPrefix(x: string): string | null {
  const s = x.trim();
  if (!s) return "";
  if (s.length > 40 || !/^[A-Za-z0-9._/-]+$/.test(s) || /^[-/.]/.test(s) || /\.\.|\/\/|\.lock(\/|$)|@\{/.test(s)) return null;
  return s;
}
/** A branch to open pull requests into: one git name, nothing a command line could read as a flag. */
export function cleanBase(x: string): string | null {
  const s = x.trim();
  if (!s) return "";
  if (s.length > 100 || !/^[A-Za-z0-9._/-]+$/.test(s) || /^[-/.]/.test(s) || /\.\.|\/\/|\.lock$|\/$/.test(s)) return null;
  return s;
}

/**
 * A change from the settings page, applied over what it had: each key it sends is checked and set, `null` puts that one back to its
 * default, keys it doesn't send stay. A string is why it can't be (said on the page). Undefined when nothing is left set.
 */
export function cleanPrefs(raw: unknown, had: CaptainPrefs | undefined): CaptainPrefs | undefined | string {
  if (raw === null) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "Those settings couldn't be read.";
  const b = raw as Record<string, unknown>;
  const out: CaptainPrefs = { ...(had ?? {}) };
  const set = <K extends keyof CaptainPrefs>(k: K, v: CaptainPrefs[K] | undefined) => (v === undefined ? delete out[k] : (out[k] = v));
  const has = (k: string) => Object.prototype.hasOwnProperty.call(b, k);
  const pick = <K extends keyof CaptainPrefs>(k: K, list: readonly string[]) => {
    if (!has(k)) return;
    set(k, b[k] === null ? undefined : oneOf(list, b[k]) ? (b[k] as CaptainPrefs[K]) : out[k]);
  };
  const num = <K extends keyof CaptainPrefs>(k: K, lo: number, hi: number) => {
    if (!has(k)) return;
    const v = b[k];
    set(k, (v === null ? undefined : typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : out[k]) as CaptainPrefs[K]);
  };
  const flag = <K extends keyof CaptainPrefs>(k: K) => {
    if (!has(k)) return;
    set(k, (b[k] === null ? undefined : typeof b[k] === "boolean" ? b[k] : out[k]) as CaptainPrefs[K]);
  };
  pick("stepWhen", ["hard", "fails", "never"]);
  pick("planSize", ["big", "balanced", "small"]);
  num("planMax", 2, PLAN_MAX_MOST);
  pick("pick", ["fit", "spread", "order"]);
  num("atOnce", 1, AT_ONCE_MOST);
  flag("twins");
  flag("crossReview");
  pick("addReview", ["auto", "always", "never"]);
  pick("nearLimit", ["move", "wait"]);
  pick("afterTries", ["ask", "other", "skip"]);
  num("tries", 1, 3);
  flag("walk");
  flag("draftPr");
  pick("bring", ["needed", "each"]);
  if (has("review")) set("review", b.review === null ? undefined : b.review === "off" || b.review === "auto" || isTool(b.review) ? (b.review as ReviewBy) : out.review);
  if (has("tools")) {
    if (b.tools === null) set("tools", undefined);
    else if (b.tools && typeof b.tools === "object") {
      // Merged per tool: the page sends the one row that changed.
      const next: NonNullable<CaptainPrefs["tools"]> = { ...(out.tools ?? {}) };
      for (const [t, v] of Object.entries(b.tools as Record<string, unknown>)) {
        if (!isTool(t)) continue;
        if (v === null) {
          delete next[t];
          continue;
        }
        if (!v || typeof v !== "object") continue;
        const o = v as { off?: unknown; model?: unknown };
        const cur = { ...(next[t] ?? {}) };
        if ("off" in o) o.off === true ? (cur.off = true) : delete cur.off;
        if ("model" in o) modelId(o.model) ? (cur.model = modelId(o.model)) : delete cur.model;
        if (cur.off || cur.model) next[t] = cur;
        else delete next[t];
      }
      set("tools", Object.keys(next).length ? next : undefined);
      // Every tool off leaves nobody to work: refused, so the crew always has one.
      if (out.tools && ENGINE_TOOLS.every((t) => out.tools![t]?.off)) return "Leave at least one coding tool on for the crew.";
    }
  }
  if (has("order")) set("order", Array.isArray(b.order) ? [...new Set(b.order.filter(isTool))] : undefined);
  if (has("roles")) {
    if (b.roles === null) set("roles", undefined);
    else if (Array.isArray(b.roles)) {
      const roles: RolePin[] = [];
      for (const r of b.roles.slice(0, ROLES_MAX)) {
        if (!r || typeof r !== "object") continue;
        const o = r as Record<string, unknown>;
        const name = words(o.name, 40).replace(/\s+/g, " ");
        if (!name || roles.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
        roles.push({ name, ...(o.tool === "other" || isTool(o.tool) ? { tool: o.tool as RolePin["tool"] } : {}), ...(modelId(o.model) ? { model: modelId(o.model) } : {}), ...(words(o.brief, 600) ? { brief: words(o.brief, 600) } : {}) });
      }
      set("roles", roles.length ? roles : undefined);
    }
  }
  if (has("rules")) set("rules", words(b.rules, RULES_MAX) || undefined);
  if (has("perms")) {
    if (b.perms === null) set("perms", undefined);
    else if (b.perms && typeof b.perms === "object") {
      const next: NonNullable<CaptainPrefs["perms"]> = { ...(out.perms ?? {}) };
      for (const [k, v] of Object.entries(b.perms as Record<string, unknown>)) {
        if (!oneOf(COMMAND_CLASSES, k)) continue;
        // The default is not kept: a level said once stays even if the default changes, the rest follow it.
        if (v === null || v === PERM_DEFAULT[k]) delete next[k];
        else if (oneOf(PERM_LEVELS, v)) {
          if (floor(k, v) !== v) return `${k === "publish" ? "Pushing and pull requests" : "That"} always asks you first.`;
          next[k] = v;
        }
      }
      set("perms", Object.keys(next).length ? next : undefined);
    }
  }
  if (has("keepOut")) {
    if (b.keepOut === null) set("keepOut", undefined);
    else if (Array.isArray(b.keepOut)) {
      const globs: string[] = [];
      for (const g of b.keepOut) {
        if (typeof g !== "string") continue;
        const c = cleanGlob(g);
        if (!c) return `“${g.trim().slice(0, 60)}” isn't a path or pattern inside the project.`;
        if (!globs.includes(c)) globs.push(c);
      }
      if (globs.length > KEEP_OUT_MAX) return `At most ${KEEP_OUT_MAX} paths.`;
      set("keepOut", globs.length ? globs : undefined);
    }
  }
  if (has("branchPrefix")) {
    const c = typeof b.branchPrefix === "string" ? cleanPrefix(b.branchPrefix) : b.branchPrefix === null ? "" : null;
    if (c === null) return "A branch name can use letters, numbers, “.”, “_”, “-” and “/”, and can't start with “-”, “/” or “.”.";
    set("branchPrefix", c && c !== BRANCH_PREFIX_DEFAULT ? c : undefined);
  }
  if (has("base")) {
    const c = typeof b.base === "string" ? cleanBase(b.base) : b.base === null ? "" : null;
    if (c === null) return "That isn't a branch name git takes.";
    set("base", c || undefined);
  }
  for (const k of ["usdDay", "usdGoal"] as const) {
    if (!has(k)) continue;
    const v = b[k];
    if (v === null) set(k, undefined);
    else if (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 10_000) set(k, Math.round(v * 100) / 100);
    else return "A spending cap is a number of dollars above 0.";
  }
  if (has("days")) {
    if (b.days === null) set("days", undefined);
    else if (Array.isArray(b.days)) {
      const days = [...new Set(b.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
      if (!days.length) return "Pick at least one day for it to work.";
      set("days", days.length === 7 ? undefined : days);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/* ── Words for the Captain's planning turn ────────────────────────────────────────────────────────────────────────────────── */

/** The person's own rules and kept-out paths, said once to whoever reads them (a planning turn, every agent's brief). */
export function rulesText(p?: CaptainPrefs): string {
  const lines = [
    p?.rules ? `The person's rules for this project, which every agent follows:\n${p.rules}` : "",
    p?.keepOut?.length ? `Never change these paths (the person keeps them out of the crew's reach; a command that would is refused): ${p.keepOut.join(", ")}.` : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

/** How to cut a goal into steps, as the person set it. */
export function planSizeText(p?: CaptainPrefs): string {
  if (p?.planSize === "big") return "Cut it into a few big steps: one agent per area of the code, not one per file.";
  if (p?.planSize === "small") return "Cut it into small steps an agent can finish in minutes, running at once wherever they don't depend on each other.";
  return "";
}

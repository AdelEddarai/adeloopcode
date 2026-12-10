/**
 * The agentic session's cards, read from what the agents already do (ADE redesign, Arun 2026-12-06: "I want the coding sessions to feel
 * so agentic and basically an ADE, agents can build and display or whatever in the chats like this needs to be beautifully designed and
 * close any gaps"). Design: Friday Work HQ/product/designs/ade-session (gaps.md, notes.md, frames 1-10).
 *
 * The audit's key finding: since Dec 1 agents made no show or show_ui calls at all (Claude Code keeps MCP tools behind ToolSearch), so
 * every card here comes from the calls an agent makes anyway, with no cooperation asked of it: a plan tool becomes the plan card, reads
 * fold into one readable line, edits become story diffs, a test command becomes the test card, a long output becomes a log card, a dev
 * server becomes a live preview card, a query becomes a data card, a question with options becomes a form. Pure functions only: the
 * client draws them (client/ade/AdeCards.tsx), the phone and Slack say them as text (cardText).
 */
import { editLines } from "./rich-steps.js";
import { durationIn, testCounts } from "./test-proof.js";
import { cleanOutput, testFailures, type TestFailure } from "./test-failures.js";
import { parseAsks, type Ask } from "./ask-parse.js";

/** A call as the cards read it: the step's tool call, with its result once it is back. */
export interface AdeCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  output?: string;
  failed?: boolean;
  /** Still under way. */
  running?: boolean;
  /** When it was made, and how long it took (from the call to its answer). */
  at?: number;
  ms?: number;
  /** The whole output, kept on disk by the runner when the log only has its head and tail (runner/output-keep.ts). */
  full?: FullOutput;
}

/** What the runner kept of an output too long for the log: where, how big, how many lines. */
export interface FullOutput {
  file: string;
  bytes: number;
  lines: number;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const base = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? p;
const dirOf = (p: string) => p.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
const clip = (s: string, n: number) => ((t) => (t.length > n ? `${t.slice(0, n - 1)}…` : t))(s.replace(/\s+/g, " ").trim());
export const commandOf = (c: Pick<AdeCall, "name" | "args">): string => (/^(shell|bash|run_command|exec_command|local_shell)$/i.test(c.name) ? (Array.isArray(c.args.command) ? (c.args.command as unknown[]).join(" ") : str(c.args.command) || str(c.args.cmd)).trim() : "");
const pathOf = (args: Record<string, unknown>) => str(args.file_path) || str(args.path) || str(args.filePath) || str(args.notebook_path);

// ── Plan (frame 1) ─────────────────────────────────────────────────────────────────────────────

export type PlanStatus = "done" | "running" | "pending" | "gate" | "cancelled";
export interface PlanSub {
  title: string;
  /** "+64", "4s": one fact beside it. */
  fact?: string;
  running?: boolean;
}
export interface PlanStep {
  title: string;
  status: PlanStatus;
  /** How long it took (done) or has taken (running), in ms, from the plan updates' own times. */
  ms?: number;
  /** While it runs: what it has done for it so far, in words. */
  subs?: PlanSub[];
}
export interface PlanCard {
  steps: PlanStep[];
  done: number;
  total: number;
  /** The plan tool it came from. */
  from: "todo" | "update_plan" | "text";
}

/** A plan tool's call, whatever the tool named it: Claude Code's TodoWrite (as Friday's "todo"), Codex's update_plan, Friday's own. */
export const PLAN_CALL = /^(todo|todowrite|todo_write|update_plan)$/i;

/** Steps that wait on a person before they start: opening a pull request, pushing, deploying, publishing, sending, merging. */
const GATE = /\b(pull request|open (?:a |the )?pr\b|push(?:es|ing)? (?:to|the)|deploy|publish|release|merge|send (?:it|the|an?)\b|email|post (?:it|to))\b/i;

function stepsIn(args: Record<string, unknown>): { title: string; status: string }[] {
  const raw = Array.isArray(args.todos) ? args.todos : Array.isArray(args.steps) ? args.steps : Array.isArray(args.plan) ? args.plan : Array.isArray(args.items) ? args.items : [];
  return raw.slice(0, 30).flatMap((t: unknown) => {
    const o = (t ?? {}) as Record<string, unknown>;
    const title = str(o.content) || str(o.title) || str(o.step) || str(o.text);
    return title.trim() ? [{ title: title.trim(), status: str(o.status).toLowerCase() || "pending" }] : [];
  });
}
const statusWord = (s: string, live: boolean): PlanStatus =>
  s === "completed" || s === "done" ? "done" : s === "cancelled" || s === "canceled" ? "cancelled" : (s === "in_progress" || s === "in-progress" || s === "active") && live ? "running" : "pending";

/** A step's sub-steps in words: what each call did, for the plan card's running step ("SeatStepper with a floor of 3 free seats +64"). */
export function subStepOf(c: AdeCall): PlanSub | null {
  if (PLAN_CALL.test(c.name)) return null;
  const n = c.name.toLowerCase();
  const p = pathOf(c.args);
  const cmd = commandOf(c);
  const secs = c.ms !== undefined ? `${Math.max(1, Math.round(c.ms / 1000))}s` : "";
  const sub = (title: string, fact?: string): PlanSub => ({ title, ...(fact ? { fact } : {}), ...(c.running ? { running: true } : {}) });
  if (/edit|write|patch|str_replace|create_file/.test(n)) {
    const e = editLines(c.args, Number.MAX_SAFE_INTEGER);
    const added = e ? e.new.length + (e.old.length ? 0 : e.more) : 0;
    return sub(p ? `${e && !e.old.length ? "Wrote" : "Changed"} ${base(p)}` : "Changed files", added ? `+${added}` : "");
  }
  if (cmd) {
    if (/\b(tsc|typecheck|type-check)\b/.test(cmd)) return sub(c.running ? "Typechecking" : "Typechecked", secs);
    if (/\b(test|vitest|jest|pytest|mocha|playwright)\b|go test|cargo test/.test(cmd)) return sub(c.running ? "Running the tests" : "Ran the tests", secs);
    if (/\b(build|compile)\b/.test(cmd)) return sub(c.running ? "Building" : "Built it", secs);
    if (/\b(lint|eslint|ruff)\b/.test(cmd)) return sub(c.running ? "Linting" : "Linted", secs);
    return sub(clip(cmd, 48), secs);
  }
  if (/^(read|read_file|view|cat)$/.test(n) && p) return sub(`Read ${base(p)}`);
  if (/grep|search|glob|find/.test(n)) return sub(`Searched for ${clip(str(c.args.pattern) || str(c.args.query) || "it", 32)}`);
  return null;
}

/**
 * The turn's plan, as it stands now: the last plan tool call's steps, each timed from the plan updates (a step's time runs from the
 * update that set it running to the one that set it done), the running step's sub-steps from the calls made since it started, and a
 * step that would go outward ("Open a pull request") marked as asking first. Null when the turn made no plan.
 */
export function planOf(calls: readonly AdeCall[], live: boolean, now = Date.now()): PlanCard | null {
  const plans = calls.map((c, i) => ({ c, i })).filter((x) => PLAN_CALL.test(x.c.name));
  const last = plans.at(-1);
  if (!last) return null;
  const steps0 = stepsIn(last.c.args);
  if (!steps0.length) return null;
  // When each step was first seen running, and first seen done, across the updates.
  const began = new Map<string, number>();
  const ended = new Map<string, number>();
  let startedAt = -1;
  for (const { c, i } of plans) {
    for (const s of stepsIn(c.args)) {
      const at = c.at ?? 0;
      if ((s.status === "in_progress" || s.status === "active") && !began.has(s.title)) began.set(s.title, at), s.title === steps0.find((x) => x.status === "in_progress")?.title && (startedAt = i);
      if ((s.status === "completed" || s.status === "done") && !ended.has(s.title)) ended.set(s.title, at);
    }
  }
  const steps: PlanStep[] = steps0.map((s, k) => {
    let status = statusWord(s.status, live);
    // Nothing is under way in a finished turn, so a step left "in progress" reads as not done.
    if (status === "pending" && GATE.test(s.title) && k >= steps0.findIndex((x) => x.status !== "completed")) status = "gate";
    const b = began.get(s.title);
    const e = ended.get(s.title);
    const ms = b !== undefined && b > 0 ? (e !== undefined ? e - b : status === "running" ? now - b : undefined) : undefined;
    const out: PlanStep = { title: s.title, status, ...(ms !== undefined && ms >= 0 ? { ms } : {}) };
    if (status === "running") {
      const from = startedAt >= 0 ? startedAt : last.i;
      const subs = calls.slice(from + 1).map(subStepOf).filter((x): x is PlanSub => !!x).slice(-4);
      if (subs.length) out.subs = subs;
    }
    return out;
  });
  const done = steps.filter((s) => s.status === "done").length;
  return { steps, done, total: steps.filter((s) => s.status !== "cancelled").length, from: /update_plan/i.test(last.c.name) ? "update_plan" : "todo" };
}

/** A plan written as text when the tool has no plan tool: "Plan:" (or "Here's the plan") then a numbered list. */
export function planInText(text: string): PlanCard | null {
  const m = /(?:^|\n)\s*(?:#+\s*)?(?:\*\*)?(?:the\s+)?plan(?:\*\*)?:?\s*\n((?:\s*\d+[.)]\s+.+\n?){2,12})/i.exec(text);
  if (!m) return null;
  const steps = m[1]!.split("\n").map((l) => /^\s*\d+[.)]\s+(.+)$/.exec(l)?.[1]?.replace(/\*\*/g, "").trim()).filter((s): s is string => !!s).map((title): PlanStep => ({ title, status: GATE.test(title) ? "gate" : "pending" }));
  return steps.length >= 2 ? { steps, done: 0, total: steps.length, from: "text" } : null;
}

// ── Grouped reads (frame 1) ────────────────────────────────────────────────────────────────────

export { foldReads, topicOf, type FoldItem, type ReadKind } from "./ade-fold.js";

// ── Story diffs (frame 1) ──────────────────────────────────────────────────────────────────────

export interface HunkLine {
  t: " " | "+" | "-";
  s: string;
  /** Its line number in the new file (or old, for a removed line), when known. */
  n?: number;
}
export interface Hunk {
  lines: HunkLine[];
  /** Lines it had that aren't shown. */
  more?: number;
}
export interface StoryEdit {
  id: string;
  path: string;
  hunks: Hunk[];
  added: number;
  removed: number;
  /** A whole new file. */
  created?: boolean;
  at?: number;
}
export interface StoryBatch {
  /** Stable for the turn: the first edit's id. */
  key: string;
  edits: StoryEdit[];
  files: string[];
  added: number;
  removed: number;
}

/** Hunks from a unified diff or Codex's apply_patch body: one per "@@", with line numbers when it says them. */
export function patchHunks(patch: string): { path: string; hunks: Hunk[]; created: boolean }[] {
  const files: { path: string; hunks: Hunk[]; created: boolean }[] = [];
  let cur: { path: string; hunks: Hunk[]; created: boolean } | null = null;
  let h: Hunk | null = null;
  let oldN = 0;
  let newN = 0;
  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    const f = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(raw) ?? (/^\+\+\+ b\/(.+)$/.exec(raw) ? ["", "Update", /^\+\+\+ b\/(.+)$/.exec(raw)![1]!] : null);
    if (f) {
      cur = { path: f[2]!.trim(), hunks: [], created: f[1] === "Add" };
      files.push(cur);
      h = null;
      continue;
    }
    if (!cur) continue;
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (at || raw.startsWith("@@")) {
      oldN = at ? Number(at[1]) : 0;
      newN = at ? Number(at[2]) : 0;
      h = { lines: [] };
      cur.hunks.push(h);
      continue;
    }
    if (/^(---|\+\+\+|diff |index |\*\*\* (Begin|End) Patch)/.test(raw)) continue;
    if (!h) (h = { lines: [] }), cur.hunks.push(h);
    const t = raw[0];
    if (t === "+") h.lines.push({ t: "+", s: raw.slice(1), ...(newN ? { n: newN++ } : {}) });
    else if (t === "-") h.lines.push({ t: "-", s: raw.slice(1), ...(oldN ? { n: oldN++ } : {}) });
    else if (t === " ") h.lines.push({ t: " ", s: raw.slice(1), ...(newN ? { n: newN++ } : {}) }), oldN && oldN++;
  }
  return files.filter((x) => x.hunks.some((y) => y.lines.length));
}

const EDIT_CALL = /^(edit|edit_file|multiedit|write|write_file|create_file|str_replace|str_replace_based_edit_tool|apply_patch|patch)$/i;

/** Each edit call of a turn as a story edit: its file, its hunks, its counts. A failed edit changed nothing and is left out. */
export function storyEdits(calls: readonly AdeCall[], maxLines = 14): StoryEdit[] {
  const out: StoryEdit[] = [];
  for (const c of calls) {
    if (!EDIT_CALL.test(c.name) || c.failed) continue;
    const patch = str(c.args.patch) || str(c.args.input) || (str(c.args.diff).includes("@@") ? str(c.args.diff) : "");
    if (patch && /^(\*\*\* |@@|--- |\+\+\+ )/m.test(patch)) {
      for (const f of patchHunks(patch)) {
        const all = f.hunks.flatMap((x) => x.lines);
        out.push({ id: `${c.id}:${f.path}`, path: f.path, hunks: f.hunks.map((x) => clipHunk(x, maxLines)), added: all.filter((l) => l.t === "+").length, removed: all.filter((l) => l.t === "-").length, ...(f.created ? { created: true } : {}), ...(c.at ? { at: c.at } : {}) });
      }
      continue;
    }
    const e = editLines(c.args, Number.MAX_SAFE_INTEGER);
    const p = pathOf(c.args);
    if (!e || !p) continue;
    const lines: HunkLine[] = [...e.old.map((s): HunkLine => ({ t: "-", s })), ...e.new.map((s): HunkLine => ({ t: "+", s }))];
    if (!lines.length) continue;
    const created = !e.old.length && /write|create/i.test(c.name);
    // A whole new file shows its first few lines: the card is about the change, the file is a press away.
    out.push({ id: c.id, path: p, hunks: [clipHunk({ lines, ...(e.more ? { more: e.more } : {}) }, !e.old.length ? Math.min(6, maxLines) : maxLines)], added: e.new.length + (e.old.length ? 0 : e.more), removed: e.old.length, ...(created ? { created: true } : {}), ...(c.at ? { at: c.at } : {}) });
  }
  return out;
}

function clipHunk(h: Hunk, max: number): Hunk {
  if (h.lines.length <= max) return h;
  return { lines: h.lines.slice(0, max), more: (h.more ?? 0) + h.lines.length - max };
}

/** Two files that belong to one change: the same folder, or the same name stem (plan.ts and plan.test.ts, Seats.tsx and seats.css). */
const related = (a: string, b: string) => dirOf(a) === dirOf(b) || stem(a) === stem(b);
const stem = (p: string) => base(p).toLowerCase().replace(/\.(test|spec|stories|module)\b/, "").replace(/\.[^.]+$/, "");

/**
 * The turn's edits as story cards: consecutive edits to one file are one, and an edit to a related file right after joins it (the
 * component and its styles, the code and its test), up to three files a card. "Edit 2 of 5 in this turn" pages between them.
 */
export function batchEdits(edits: readonly StoryEdit[], maxFiles = 3): StoryBatch[] {
  const out: StoryBatch[] = [];
  for (const e of edits) {
    const last = out.at(-1);
    const same = last && last.files.includes(e.path);
    if (last && (same || (last.files.length < maxFiles && last.files.some((f) => related(f, e.path))))) {
      last.edits.push(e);
      if (!same) last.files.push(e.path);
      last.added += e.added;
      last.removed += e.removed;
      continue;
    }
    out.push({ key: e.id, edits: [e], files: [e.path], added: e.added, removed: e.removed });
  }
  return out;
}

/** A story card's title and why, before (or without) a model's notes: from the agent's own words when they name the file. */
export interface StoryWords {
  title: string;
  why: string;
  /** One note per hunk, in order, when written. */
  notes?: string[];
  /** Where the words came from: the agent's message, a small model, or neither (a plain title). */
  from: "agent" | "model" | "plain";
}

const sentencesOf = (t: string) => t.replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/\*\*|__/g, "").split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/^[-*\d.)\s]+/, "").trim()).filter((s) => s.length > 12);

/** The agent's own words about a batch: the first sentence near it that names one of its files, else a plain title. */
export function storyWords(b: StoryBatch, said: readonly string[]): StoryWords {
  const names = b.files.map(base);
  const stems = b.files.map(stem);
  for (const text of said) {
    const hit = sentencesOf(text).find((s) => names.some((n) => s.includes(n)) || stems.some((n) => n.length > 3 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(s)));
    if (hit && !/^(let me|i'll|i will|now i|next,? i|i'm going to)\b/i.test(hit)) return { title: plainTitle(b), why: clip(hit, 200), from: "agent" };
  }
  return { title: plainTitle(b), why: "", from: "plain" };
}

/** "Changed plan.ts", "Wrote SeatStepper.tsx", "Changed cart.ts and tax.ts". */
export function plainTitle(b: Pick<StoryBatch, "files" | "edits">): string {
  const names = b.files.map(base);
  const verb = b.edits.every((e) => e.created) ? "Wrote" : "Changed";
  return names.length === 1 ? `${verb} ${names[0]}` : names.length === 2 ? `${verb} ${names[0]} and ${names[1]}` : `${verb} ${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** A batch as the plain diff a small model reads for its notes: each hunk numbered, lines marked + and -. */
export function batchDiff(b: StoryBatch, max = 2400): string {
  let n = 0;
  const parts: string[] = [];
  for (const e of b.edits)
    for (const h of e.hunks) {
      n++;
      parts.push(`Hunk ${n} (${e.path}):\n${h.lines.map((l) => `${l.t}${l.s}`).join("\n")}`);
    }
  const all = parts.join("\n\n");
  return all.length > max ? `${all.slice(0, max)}\n…` : all;
}
export const hunkCount = (b: StoryBatch) => b.edits.reduce((n, e) => n + e.hunks.length, 0);

// ── Tests and stack traces (frame 5) ───────────────────────────────────────────────────────────

export interface Frame {
  fn: string;
  file: string;
  line: number;
  col?: number;
}
export interface TestFail {
  name: string;
  file?: string;
  line?: number;
  expected?: string;
  got?: string;
  /** The project's own frames, nearest first. */
  frames: Frame[];
  /** Frames in libraries and the runtime, folded into one line: how many, and where ("vitest and node"). */
  lib: number;
  libWhere: string[];
  excerpt: string;
}
export interface TestCard {
  command: string;
  passed: number;
  failed: number;
  skipped: number;
  ms?: number;
  fails: TestFail[];
  /** Failed the same way on a run before (same names): not flaky; failed differently: maybe flaky. */
  repeat?: "same" | "different";
}

const TEST_CMD = /\b(test|tests|vitest|jest|pytest|mocha|playwright|cypress|rspec|ava|tap)\b|go test|cargo test|node --test/i;
export const isTestCommand = (cmd: string) => TEST_CMD.test(cmd) && !/\b(install|add|i)\s+-D\b|\bnpm (?:i|install)\b/.test(cmd);

const LIB = /node_modules[\\/](?:\.pnpm[\\/])?(@[^\\/]+[\\/][^\\/]+|[^\\/]+)|^node:|\bnode:internal|\(internal[\\/]|<anonymous>|site-packages[\\/]([^\\/]+)|\/usr\/lib\/|\bruntime[\\/]|_pytest/;
const libName = (s: string) => {
  const m = LIB.exec(s);
  if (!m) return "";
  if (m[1]) return m[1].replace(/\\/g, "/").replace(/^@([^/]+)\/.*/, "$1");
  if (m[2]) return m[2];
  if (/node:|internal|anonymous/.test(m[0])) return "node";
  return "runtime";
};
/** A path cut to where it is in the project: "/Users/me/edge/src/a.ts" → "src/a.ts". */
const ROOTS = ["src", "test", "tests", "spec", "specs", "e2e", "__tests__", "lib", "packages", "server", "client", "pkg", "internal", "app"];
export const projectPath = (p: string) => {
  const s = p.replace(/\\/g, "/").replace(/^file:\/\//, "").replace(/^[A-Za-z]:/, "");
  // The first of the usual roots, in the order they are likeliest to be the project's (src before an "app" folder it sits in).
  for (const r of ROOTS) {
    const at = s.startsWith(`${r}/`) ? 0 : s.indexOf(`/${r}/`) + 1;
    if (at > 0 || s.startsWith(`${r}/`)) return s.slice(at);
  }
  return s.replace(/^\.\//, "");
};

/** The stack frames in a failure's lines: node and V8's "at fn (file:line:col)", Vitest's "❯ file:line:col", pytest's "file:line: in fn", Go's "file.go:12". */
export function framesIn(text: string): { own: Frame[]; lib: number; libWhere: string[] } {
  const own: Frame[] = [];
  const where: string[] = [];
  let lib = 0;
  for (const l of cleanOutput(text).split("\n")) {
    let fn = "";
    let file = "";
    let line = 0;
    let col: number | undefined;
    let m: RegExpExecArray | null;
    if ((m = /^\s*at (?:async )?(.+?) \((.+?):(\d+):(\d+)\)\s*$/.exec(l))) [fn, file, line, col] = [m[1]!, m[2]!, Number(m[3]), Number(m[4])];
    else if ((m = /^\s*at (?:async )?((?:[A-Za-z]:)?[^\s()]+?):(\d+):(\d+)\s*$/.exec(l))) [file, line, col] = [m[1]!, Number(m[2]), Number(m[3])];
    else if ((m = /^\s*❯\s+(?:(\S+)\s+)?((?:[A-Za-z]:)?[^\s:]+?):(\d+):(\d+)\s*$/.exec(l))) [fn, file, line, col] = [m[1] ?? "", m[2]!, Number(m[3]), Number(m[4])];
    else if ((m = /^\s*((?:[A-Za-z]:)?[^\s:]+\.py):(\d+): in (\S+)/.exec(l))) [file, line, fn] = [m[1]!, Number(m[2]), m[3]!];
    else if ((m = /^\s*File "(.+?)", line (\d+), in (\S+)/.exec(l))) [file, line, fn] = [m[1]!, Number(m[2]), m[3]!];
    else continue;
    const name = libName(file) || libName(l);
    if (name) {
      lib++;
      if (!where.includes(name)) where.push(name);
      continue;
    }
    const f: Frame = { fn: fn.replace(/^Object\.|^Module\./, "") || "(anonymous)", file: projectPath(file), line, ...(col ? { col } : {}) };
    if (!own.some((x) => x.file === f.file && x.line === f.line)) own.push(f);
  }
  return { own: own.slice(0, 8), lib, libWhere: where.slice(0, 3) };
}

/** Playwright's list and line reporters: "  1) [chromium] › e2e/seats.spec.ts:42:18 › seats › adds a seat", then its error. */
function playwright(output: string): TestFailure[] {
  const lines = cleanOutput(output).split("\n");
  const out: TestFailure[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\d+\)\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?):(\d+):\d+\s+›\s+(.+?)\s*(?:─+)?\s*$/.exec(lines[i]!);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !/^\s*\d+\)\s+/.test(lines[j]!) && !/^\s*\d+ (failed|passed|flaky)/.test(lines[j]!)) j++;
    const body = lines.slice(i + 1, j);
    out.push({ name: m[3]!.replace(/\s+›\s+/g, " › "), file: m[1]!, line: Number(m[2]), excerpt: body.filter((l) => l.trim()).slice(0, 10).join("\n") });
    i = j - 1;
  }
  return out;
}

const PW_COUNTS = /^\s*(\d+) failed\b[\s\S]*?^\s*(\d+) passed\b/m;

/** Where a failure's own lines are in the whole output: from its name to the next failure's (or 60 lines on). */
function blockOf(lines: readonly string[], name: string, others: readonly string[]): string {
  const key = name.split(" › ").at(-1) ?? name;
  const at = lines.findIndex((l) => l.includes(key) && /✖|✕|×|FAIL|●|not ok|---|\d\)|Error|fail/i.test(l));
  if (at < 0) return "";
  let end = Math.min(lines.length, at + 60);
  for (let k = at + 1; k < end; k++) if (others.some((o) => o !== name && lines[k]!.includes(o.split(" › ").at(-1) ?? o))) (end = k);
  return lines.slice(at, end).join("\n");
}

/**
 * A test command's card: its counts, and each failing test with what it expected and what it got and its stack, the project's frames as
 * links and the libraries' folded. Null for a command that isn't a test run or whose output says nothing a card could draw. `before`:
 * the output of the same command on an earlier run, for "Failed the same way twice: not flaky".
 */
export function testCardOf(command: string, output: string, ms?: number, before?: string): TestCard | null {
  if (!isTestCommand(command) || !output.trim()) return null;
  const counts = testCounts(output);
  let fails0 = testFailures(output, 12);
  if (!fails0.length) fails0 = playwright(output);
  const pw = PW_COUNTS.exec(cleanOutput(output));
  const passed = counts.passed ?? (pw ? Number(pw[2]) : 0);
  const failed = counts.failed ?? (pw ? Number(pw[1]) : fails0.length);
  if (!passed && !failed && !fails0.length) return null;
  const lines = cleanOutput(output).split("\n");
  const names = fails0.map((f) => f.name);
  const fails: TestFail[] = fails0.map((f) => {
    const fr = framesIn(blockOf(lines, f.name, names) || f.excerpt);
    return { name: f.name, ...(f.file ? { file: projectPath(f.file) } : {}), ...(f.line ? { line: f.line } : {}), ...(f.expected !== undefined ? { expected: f.expected } : {}), ...(f.got !== undefined ? { got: f.got } : {}), frames: fr.own, lib: fr.lib, libWhere: fr.libWhere, excerpt: f.excerpt };
  });
  const took = ms ?? durationIn(output);
  let repeat: TestCard["repeat"];
  if (before !== undefined && fails.length) {
    const was = new Set(testFailures(before, 12).map((f) => f.name));
    if (was.size) repeat = fails.every((f) => was.has(f.name)) ? "same" : "different";
  }
  return { command, passed, failed: Math.max(failed, fails.length), skipped: counts.skipped ?? 0, ...(took !== undefined ? { ms: took } : {}), fails, ...(repeat ? { repeat } : {}) };
}

/** What Fix it sends: the failures in a few lines each, for the agent to fix. */
export function fixText(card: TestCard): string {
  const each = card.fails.slice(0, 6).map((f) => {
    const at = f.frames[0] ? ` at ${f.frames[0].file}:${f.frames[0].line}` : f.file ? ` in ${f.file}${f.line ? `:${f.line}` : ""}` : "";
    const eg = f.expected !== undefined ? ` Expected ${f.expected}, got ${f.got ?? "something else"}.` : "";
    return `- ${f.name}${at}.${eg}`;
  });
  return [`\`${clip(card.command, 120)}\` has ${card.failed} failing test${card.failed === 1 ? "" : "s"}. Fix ${card.failed === 1 ? "it" : "them"}, then run it again:`, ...each].join("\n");
}

// ── Long output (frame 9) ──────────────────────────────────────────────────────────────────────

/** Over this many lines (or characters) a command's output is a log card rather than a step's text. */
export const LONG_LINES = 2000;
export const LONG_CHARS = 60_000;

export interface Cluster {
  text: string;
  count: number;
  /** Its first line, from 1. */
  first: number;
  level: "error" | "warn";
}
export interface LogCard {
  lines: number;
  bytes: number;
  errors: Cluster[];
  warnings: Cluster[];
  errorCount: number;
  warnCount: number;
  /** The first error's line, from 1. */
  firstError?: number;
  /** Lines the log shows in its excerpt: around the first errors, with folded runs between. */
  excerpt: ExcerptRow[];
  /** Only the head and tail are here: the rest is in the full file. */
  partial: boolean;
}
export type ExcerptRow = { n: number; s: string; level?: "error" | "warn" | "pass" } | { fold: number };

const ERR = /\b(error|exception|fatal|panic|failed|failure|traceback)\b|\b[A-Z]\w*(?:Error|Exception)\b|✗|✖|✕|\bFAIL\b|^E\s{2,}|ERR!/i;
const NOT_ERR = /\b0 (errors?|failed|failures?)\b|\berrors?: 0\b|no errors|without errors|error_?handling|onError|\.error\(|errorBoundary/i;
const WARN = /\b(warn(?:ing)?|deprecat\w*)\b|⚠/i;
const PASS = /^\s*(?:✓|✔|PASS\b|ok\s+\d)/;

/** A line's shape, for grouping: numbers, paths, quoted bits, hex and times taken out, so the same error on another line groups. */
export function shapeOf(line: string): string {
  return line
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/^\s*\[?\d{1,4}[-/:.T ]\d{1,2}[-/:.]\d{1,2}[\dT:.Z+ -]*\]?\s*/, "")
    .replace(/(["'`]).*?\1/g, "…")
    .replace(/(?:[A-Za-z]:)?(?:[\w.@-]+[\\/])+[\w.@-]+/g, "<path>")
    .replace(/0x[0-9a-f]+/gi, "<hex>")
    .replace(/\(\d+(?:\.\d+)?m?s\)/g, "")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}
/** Prose and markup (a document's lines, a table row, a heading, a list item) are never a log's errors, whatever words they use. */
const PROSE = /^\s*(?:#{1,6}\s|\|.*\|\s*$|[-*+]\s+[A-Za-z]|>\s)/;
const levelOf = (l: string): "error" | "warn" | "pass" | undefined => (PASS.test(l) ? "pass" : ERR.test(l) && !NOT_ERR.test(l) && !PROSE.test(l) ? "error" : WARN.test(l) && !PROSE.test(l) ? "warn" : undefined);

/** Whether an output is long enough for a log card. */
export const isLong = (output: string, full?: FullOutput) => !!full || output.length > LONG_CHARS || (output.match(/\n/g)?.length ?? 0) > LONG_LINES;

/**
 * A long output read for you: how many lines, the distinct errors and warnings grouped by shape with counts, where the first error
 * is, and an excerpt around the first errors with runs of like lines folded ("1,204 lines like the ones above"). `full` says how big
 * the whole was when only its head and tail are here (the runner kept it on disk).
 */
export function logSummary(output: string, full?: FullOutput, excerptMax = 14): LogCard {
  const lines = cleanOutput(output).split("\n");
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  // The runner's mark where it cut the middle out (runner/output-keep.ts): not a line of the output.
  const groups = new Map<string, Cluster>();
  let errorCount = 0;
  let warnCount = 0;
  let firstError: number | undefined;
  lines.forEach((l, i) => {
    const lv = levelOf(l);
    if (lv !== "error" && lv !== "warn") return;
    if (/^…\[\d[\d,]* (lines|chars)/.test(l.trim())) return;
    if (lv === "error") (errorCount++, firstError ??= i + 1);
    else warnCount++;
    const key = `${lv}:${shapeOf(l)}`;
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { text: clip(l.trim(), 160), count: 1, first: i + 1, level: lv });
  });
  const all = [...groups.values()];
  const errors = all.filter((g) => g.level === "error").sort((a, b) => b.count - a.count || a.first - b.first).slice(0, 6);
  const warnings = all.filter((g) => g.level === "warn").sort((a, b) => b.count - a.count || a.first - b.first).slice(0, 6);
  return { lines: full?.lines ?? lines.length, bytes: full?.bytes ?? output.length, errors, warnings, errorCount, warnCount, ...(firstError ? { firstError } : {}), excerpt: excerptOf(lines, firstError, excerptMax), partial: !!full };
}

/** Rows around the first errors, a few lines of context each, with what's between them folded. */
export function excerptOf(lines: readonly string[], firstError: number | undefined, max = 14): ExcerptRow[] {
  const pick = new Set<number>();
  const errs = lines.map((l, i) => (levelOf(l) === "error" ? i : -1)).filter((i) => i >= 0);
  const centres = errs.length ? errs.slice(0, 3) : [Math.max(0, lines.length - 4)];
  for (const c of centres) for (let k = c - 2; k <= c + 2; k++) if (k >= 0 && k < lines.length && pick.size < max) pick.add(k);
  if (!errs.length) for (let k = Math.max(0, lines.length - max); k < lines.length; k++) pick.add(k);
  void firstError;
  const sorted = [...pick].sort((a, b) => a - b);
  const out: ExcerptRow[] = [];
  let prev = -1;
  for (const i of sorted) {
    if (prev >= 0 && i > prev + 1) out.push({ fold: i - prev - 1 });
    const lv = levelOf(lines[i]!);
    out.push({ n: i + 1, s: clip(lines[i]!, 220), ...(lv ? { level: lv } : {}) });
    prev = i;
  }
  return out;
}

/** Where `query` (or each error, with none) sits in a log, as fractions 0..1 down it, for the minimap strip; at most `max` marks. */
export function marksOf(lines: readonly string[], query: string, max = 60): { at: number; error: boolean }[] {
  const q = query.trim().toLowerCase();
  const n = Math.max(1, lines.length);
  const out: { at: number; error: boolean }[] = [];
  lines.forEach((l, i) => {
    const e = levelOf(l) === "error";
    if (q ? l.toLowerCase().includes(q) : e) out.push({ at: i / n, error: e });
  });
  if (out.length <= max) return out;
  const step = out.length / max;
  return Array.from({ length: max }, (_, k) => out[Math.floor(k * step)]!);
}

/** Lines matching `query`, and how many of them are within three lines of an error. */
export function searchLog(lines: readonly string[], query: string): { hits: number[]; nearErrors: number } {
  const q = query.trim().toLowerCase();
  if (!q) return { hits: [], nearErrors: 0 };
  const errs = new Set(lines.flatMap((l, i) => (levelOf(l) === "error" ? [i] : [])));
  const hits = lines.flatMap((l, i) => (l.toLowerCase().includes(q) ? [i] : []));
  const near = hits.filter((i) => [-3, -2, -1, 0, 1, 2, 3].some((d) => errs.has(i + d)));
  return { hits, nearErrors: new Set(near.map((i) => [...errs].find((e) => Math.abs(e - i) <= 3))).size };
}

/** Consecutive lines of one shape, folded: "1,204 lines like the ones above" for runs past `min`. */
export function foldRuns(rows: readonly { n: number; s: string }[], min = 6): ({ n: number; s: string } | { fold: number })[] {
  const out: ({ n: number; s: string } | { fold: number })[] = [];
  let i = 0;
  while (i < rows.length) {
    let j = i + 1;
    while (j < rows.length && shapeOf(rows[j]!.s) === shapeOf(rows[i]!.s)) j++;
    if (j - i > min) out.push(rows[i]!, rows[i + 1]!, { fold: j - i - 2 });
    else for (let k = i; k < j; k++) out.push(rows[k]!);
    i = j;
  }
  return out;
}

// ── Dev servers (frame 2) ──────────────────────────────────────────────────────────────────────

const DEV_CMD = /\b(dev|serve|start|preview|vite|next|nuxt|astro|remix|webpack-dev-server|http-server|live-server|parcel|rails s(?:erver)?|manage\.py runserver|flask run|uvicorn|python3? -m http\.server)\b/i;
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{2,5})?(?:\/[^\s)>\]`'"]*)?/i;

/** A dev server a command started: its local address, from what it printed (Vite's "Local: http://localhost:5173/"). Null otherwise. */
export function devServerOf(command: string, output: string): { url: string; port: number } | null {
  if (!DEV_CMD.test(command) || isTestCommand(command)) return null;
  const m = LOCAL_URL.exec(cleanOutput(output));
  if (!m) return null;
  const url = m[0].replace("0.0.0.0", "localhost").replace(/[.,;]+$/, "");
  const port = Number(/:(\d{2,5})/.exec(url)?.[1] ?? 80);
  return { url, port };
}

/** "Preview: http://localhost:5173/settings" written in an answer (the system note's way without the tool). */
export function previewIn(text: string): string | null {
  const m = /^\s*Preview:\s*(https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?[^\s]*)\s*$/im.exec(text);
  return m ? m[1]! : null;
}

// ── Data (frame 3) ─────────────────────────────────────────────────────────────────────────────

export interface DataTable {
  columns: string[];
  rows: string[][];
  /** Columns whose every cell is a number. */
  numeric: boolean[];
}

const SQL_CMD = /\b(psql|sqlite3|mysql|duckdb|clickhouse(?:-client)?|sqlcmd|bq query|EXPLAIN|SELECT)\b/i;
export const isDataCommand = (cmd: string) => SQL_CMD.test(cmd);

/**
 * Whether a query only reads: SELECT, WITH, EXPLAIN (without ANALYZE of a write), SHOW, PRAGMA, sqlite's dot commands and `-readonly`,
 * never INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, TRUNCATE, GRANT, a COPY into a table or a VACUUM. Friday re-runs only these.
 */
export function readOnlyQuery(cmd: string): boolean {
  const c = cmd.replace(/--[^\n]*/g, " ");
  if (/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|replace|merge|vacuum|attach|detach|reindex|call|exec(?:ute)?)\b/i.test(c)) return false;
  if (/\bcopy\b[\s\S]*\bfrom\b/i.test(c)) return false;
  if (/>\s*\S/.test(c.replace(/2>&1|>=|->>?|<>/g, ""))) return false;
  return /\b(select|with|explain|show|pragma|describe|desc)\b|^\s*sqlite3\b[^|;]*\.(tables|schema)\b|-readonly\b/i.test(c);
}

/** How a pinned data card keeps up: re-run on save when it only reads and its last run took under ten seconds, else "Out of date". */
export function rerunPolicy(cmd: string, lastMs: number | undefined): "auto" | "manual" {
  return readOnlyQuery(cmd) && lastMs !== undefined && lastMs < 10_000 ? "auto" : "manual";
}

const isNum = (s: string) => /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(s.trim()) || /^\$[\d,.]+$/.test(s.trim());

/** A query's result as a table: psql's "a | b" with a "---+---" rule, sqlite3's -header -column or its "a|b", or a Markdown table. */
export function tableIn(output: string): DataTable | null {
  const lines = cleanOutput(output).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() && !/^\(\d+ rows?\)$/.test(l.trim()));
  let head = -1;
  let split: (l: string) => string[] = () => [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const rule = lines[i + 1]!.trim();
    if (/^[-+|: ]{3,}$/.test(rule) && /-/.test(rule) && lines[i]!.includes("|")) {
      head = i;
      split = (l) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((x) => x.trim());
      break;
    }
    if (/^-{2,}(?:\s+-{2,})+$/.test(rule)) {
      // sqlite3 -column: widths from the rule's dashes.
      const widths = [...rule.matchAll(/-+/g)].map((m) => [m.index!, m.index! + m[0].length] as const);
      head = i;
      split = (l) => widths.map(([a, b], k) => l.slice(a, k === widths.length - 1 ? undefined : widths[k + 1]![0]).trim());
      void widths.map(([, b]) => b);
      break;
    }
  }
  if (head < 0) {
    // sqlite3's default "a|b|c" with -header: every line the same number of bars.
    const bars = lines.map((l) => (l.match(/\|/g) ?? []).length);
    if (lines.length >= 2 && bars[0]! > 0 && bars.every((b) => b === bars[0])) {
      head = 0;
      split = (l) => l.split("|").map((x) => x.trim());
      const columns = split(lines[0]!);
      const rows = lines.slice(1).map(split);
      return shape(columns, rows);
    }
    return null;
  }
  const columns = split(lines[head]!);
  const rows = lines.slice(head + 2).filter((l) => !/^[-+|: ]{3,}$/.test(l.trim())).map(split).filter((r) => r.length === columns.length);
  return rows.length ? shape(columns, rows) : null;
}
const shape = (columns: string[], rows: string[][]): DataTable | null => (columns.length && rows.length ? { columns, rows: rows.slice(0, 500), numeric: columns.map((_, k) => rows.every((r) => !r[k] || isNum(r[k]!))) } : null);

/** A table as CSV, for its card's export. */
export function toCsv(t: DataTable): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [t.columns, ...t.rows].map((r) => r.map(q).join(",")).join("\n");
}

/** The series a data card can chart: the first text column as labels and each number column as a series. Null when there's nothing to chart. */
export function chartOf(t: DataTable): { labels: string[]; series: { name: string; values: number[] }[] } | null {
  const label = t.numeric.findIndex((n) => !n);
  const nums = t.numeric.flatMap((n, k) => (n && k !== label ? [k] : []));
  if (!nums.length || t.rows.length < 2) return null;
  const val = (s: string) => Number(s.replace(/[$,%]/g, ""));
  return { labels: t.rows.map((r, i) => (label >= 0 ? r[label]! : String(i + 1))), series: nums.slice(0, 4).map((k) => ({ name: t.columns[k]!, values: t.rows.map((r) => val(r[k] ?? "0")) })) };
}

// ── Questions (frame 8) ────────────────────────────────────────────────────────────────────────

/** "Should seats be priced the same, or in tiers?": an either-or question at the end of an answer, as two choices. */
export function orAsk(text: string): Ask | null {
  const last = text.trim().split(/\n+/).at(-1) ?? "";
  const q = sentencesOf(last).findLast((s) => s.endsWith("?"));
  if (!q || !/\b(should|do you want|would you like|shall|which|prefer|want|keep)\b/i.test(q)) return null;
  const m = /^(.*?),?\s+or\s+([^,?]{2,48})\?$/i.exec(q);
  if (!m) return null;
  const b = m[2]!.trim();
  // The first choice mirrors the second: as many words back from "or" (after a comma, if there is one close by).
  const left = m[1]!.split(",").at(-1)!.trim().split(/\s+/);
  const n = Math.min(6, Math.max(1, b.split(/\s+/).length));
  const a = left.slice(-n).join(" ");
  if (!a || b.split(/\s+/).length > 7 || /\b(should|do you|would|shall|which|want)\b/i.test(a)) return null;
  return { question: q, options: [{ key: "a", label: cap(a) }, { key: "b", label: cap(b) }] };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The questions an answer ends on, as the form card asks them: numbered lists with options, else an either-or. */
export function asksIn(text: string): Ask[] {
  const asks = parseAsks(text);
  if (asks.length) return asks;
  const one = orAsk(text);
  return one ? [one] : [];
}

/** The option the agent would pick, when it says ("I'd pick b", "I recommend Same for everyone"): its index in the ask's options, or -1. */
export function pickedIn(text: string, ask: Ask): number {
  const m = /\b(?:i'?d (?:pick|go with|choose|suggest|recommend)|i (?:recommend|suggest|lean towards?)|recommended:?|my pick:?)\s+\(?["“]?([^."”\n)]{1,60})/i.exec(text);
  if (!m) return ask.options.findIndex((o) => /\(recommended\)|recommended/i.test(o.detail ?? "") || /\(recommended\)/i.test(o.label));
  const said = m[1]!.trim().toLowerCase();
  return ask.options.findIndex((o) => said === o.key.toLowerCase() || said.startsWith(`${o.key.toLowerCase()} `) || said.startsWith(`${o.key.toLowerCase()})`) || said.startsWith(o.label.toLowerCase()) || o.label.toLowerCase().startsWith(said));
}

/** A question whose options are few short words is asked as a segmented choice; one with details as option cards; a file one as a pick. */
export function fieldOf(ask: Ask): "cards" | "segmented" | "file" | "text" {
  if (/\b(file|sheet|pdf|csv|spreadsheet|document|screenshot|attach|upload)\b/i.test(ask.question) && ask.options.length === 0) return "file";
  if (!ask.options.length) return "text";
  if (ask.options.length <= 3 && ask.options.every((o) => !o.detail && o.label.length <= 24)) return "segmented";
  return "cards";
}

// ── Crew in the turn (frame 6) ─────────────────────────────────────────────────────────────────

export interface CrewLane {
  lane: string;
  name: string;
  task: string;
  /** What it does now, in a few words, and since when. */
  now: string;
  since?: number;
  state: "working" | "waiting" | "needs" | "done" | "idle" | "error";
  /** The state as a word: Working, Waiting, Needs you, Done. */
  word: string;
  files: string[];
  /** Plan progress, when it has a plan: done of total. */
  done?: number;
  total?: number;
  /** A command it waits on a person to allow. */
  ask?: string;
  /** Whom it waits on, for "Waiting on Claude Code". */
  waitsOn?: string;
}

/** The crew's state word: grey for working and waiting, amber only for needs-you (design rule: grey everywhere, amber for you, red for failures). */
export const crewWord = (s: CrewLane["state"], waitsOn?: string): string => (s === "needs" ? "Needs you" : s === "working" ? "Working" : s === "waiting" ? (waitsOn ? `Waiting on ${waitsOn}` : "Waiting") : s === "done" ? "Done" : s === "error" ? "Stopped" : "Ready");

// ── Diagrams (frame 4) ─────────────────────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;
  label: string;
  file?: string;
  symbol?: string;
  /** Outside the code (a service, a person): drawn dashed. */
  outside?: boolean;
  /** Its functions or parts, with lines, for its hover card. */
  parts?: { name: string; line?: number }[];
}
export interface GraphSpec {
  title?: string;
  nodes: GraphNode[];
  edges: { from: string; to: string; label?: string }[];
  /** "from: src/checkout": the graph is drawn from that folder's imports by Friday. */
  from?: string;
}

/**
 * A ```friday-graph fence: JSON ({ nodes: [{ id, label, file }], edges: [{ from, to, label }] }) or lines:
 *   title: Checkout
 *   from: src/checkout
 *   node cart "Cart totals" src/checkout/cart.ts#totalOf
 *   node tax src/checkout/tax.ts
 *   node bank "Payments" outside
 *   cart -> tax "adds"
 */
export function parseGraph(src: string): GraphSpec | null {
  const t = src.trim();
  if (t.startsWith("{")) {
    try {
      const j = JSON.parse(t) as Partial<GraphSpec>;
      const nodes = (Array.isArray(j.nodes) ? j.nodes : []).filter((n) => n && typeof n.id === "string").slice(0, 40).map((n) => ({ ...n, label: typeof n.label === "string" ? n.label : n.file ? base(n.file) : n.id }));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = (Array.isArray(j.edges) ? j.edges : []).filter((e) => e && ids.has(e.from) && ids.has(e.to)).slice(0, 80);
      return nodes.length || j.from ? { ...(typeof j.title === "string" ? { title: j.title } : {}), ...(typeof j.from === "string" ? { from: j.from } : {}), nodes, edges } : null;
    } catch {
      return null;
    }
  }
  const nodes: GraphNode[] = [];
  const edges: GraphSpec["edges"] = [];
  let title: string | undefined;
  let from: string | undefined;
  const ensure = (id: string) => nodes.find((n) => n.id === id) ?? (nodes.push({ id, label: id }), nodes.at(-1)!);
  for (const raw of t.split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith("#") || l.startsWith("//")) continue;
    let m: RegExpExecArray | null;
    if ((m = /^title:\s*(.+)$/i.exec(l))) title = m[1]!.trim();
    else if ((m = /^from:\s*(.+)$/i.exec(l))) from = m[1]!.trim();
    else if ((m = /^node\s+([\w.-]+)(?:\s+"([^"]+)")?(?:\s+(outside))?(?:\s+(\S+?)(?:#(\S+))?)?(?:\s+(outside))?$/i.exec(l))) {
      const n = ensure(m[1]!);
      const file = m[4] && m[4] !== "outside" ? m[4] : undefined;
      n.label = m[2] ?? (file ? base(file) : m[1]!);
      if (file) n.file = file;
      if (m[5]) n.symbol = m[5];
      if (m[3] || m[6] || m[4] === "outside") n.outside = true;
    } else if ((m = /^([\w.-]+)\s*-+>\s*([\w.-]+)(?:\s+"([^"]+)")?$/.exec(l))) {
      ensure(m[1]!);
      ensure(m[2]!);
      edges.push({ from: m[1]!, to: m[2]!, ...(m[3] ? { label: m[3] } : {}) });
    }
  }
  return nodes.length || from ? { ...(title ? { title } : {}), ...(from ? { from } : {}), nodes: nodes.slice(0, 40), edges: edges.slice(0, 80) } : null;
}

/** A layered layout: each node's column is its longest path from a node nothing points at; rows in order within a column. */
export function layoutGraph(g: GraphSpec, w = 180, h = 64, gx = 56, gy = 22): { nodes: (GraphNode & { x: number; y: number; w: number; h: number })[]; width: number; height: number } {
  const col = new Map<string, number>(g.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < g.nodes.length; pass++) {
    let moved = false;
    for (const e of g.edges) {
      const c = (col.get(e.from) ?? 0) + 1;
      if (c > (col.get(e.to) ?? 0) && c < g.nodes.length) col.set(e.to, c), (moved = true);
    }
    if (!moved) break;
  }
  const rows = new Map<number, number>();
  const nodes = g.nodes.map((n) => {
    const c = col.get(n.id) ?? 0;
    const r = rows.get(c) ?? 0;
    rows.set(c, r + 1);
    return { ...n, x: c * (w + gx), y: r * (h + gy), w, h };
  });
  const cols = Math.max(1, ...[...col.values()].map((c) => c + 1));
  const maxRows = Math.max(1, ...rows.values());
  return { nodes, width: cols * w + (cols - 1) * gx, height: maxRows * h + (maxRows - 1) * gy };
}

// ── The shelf (frame 7) and text for the phone and Slack (phase 3) ─────────────────────────────

export type MadeKind = "page" | "data" | "diagram" | "doc" | "test" | "log" | "file" | "preview";
export interface MadeItem {
  id: string;
  kind: MadeKind;
  title: string;
  /** "v2 · 3 rows", "212 passed · 2 failed". */
  facts: string;
  lane: string;
  seq: number;
  /** The same thing made again later: its versions, oldest first, by id. */
  versions?: string[];
  /** Text it can be edited as and sent back (an html, svg or mermaid fence, a doc). */
  source?: string;
  lang?: string;
}

/** The fences an answer drew, as shelf items: ```html, ```svg, ```mermaid and ```friday-graph, titled by their first heading or comment. */
export function fencesMade(text: string, lane: string, seq: number): MadeItem[] {
  const out: MadeItem[] = [];
  let k = 0;
  for (const m of text.matchAll(/```(html|svg|mermaid|friday-graph)\s*\n([\s\S]*?)```/g)) {
    const lang = m[1]!;
    const src = m[2]!;
    const titled = /<title>([^<]{1,80})<\/title>|<h1[^>]*>([^<]{1,80})<\/h1>|^\s*title:?\s*(.{1,80})$|<!--\s*(.{1,60}?)\s*-->|%%\s*(.{1,60})$/im.exec(src);
    const title = (titled?.slice(1).find(Boolean) ?? "").trim() || (lang === "html" ? "Page" : lang === "svg" ? "Drawing" : "Diagram");
    out.push({ id: `${seq}:${k++}`, kind: lang === "html" ? "page" : "diagram", title, facts: lang === "html" ? "Page" : lang === "svg" ? "Drawing" : lang === "mermaid" ? "Mermaid" : "Code diagram", lane, seq, source: src, lang });
  }
  return out;
}

/** Shelf items of one kind and title made again are one item with versions, newest kept as the item. */
export function versioned(items: readonly MadeItem[]): MadeItem[] {
  const by = new Map<string, MadeItem>();
  for (const it of items) {
    const key = `${it.kind}:${it.title.toLowerCase()}`;
    const was = by.get(key);
    by.set(key, was ? { ...it, versions: [...(was.versions ?? [was.id]), it.id] } : it);
  }
  return [...by.values()];
}

/** Edited and sent back: the message telling the agent what changed in what it made. */
export function sendBackText(item: Pick<MadeItem, "title" | "lang">, before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  const changed: string[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max && changed.length < 40; i++) if (a[i] !== b[i]) changed.push(`${i + 1}: ${a[i] === undefined ? "" : `- ${a[i]}`}${a[i] !== undefined && b[i] !== undefined ? "  →  " : ""}${b[i] === undefined ? "" : `+ ${b[i]}`}`);
  return [`I edited "${item.title}" (the ${item.lang ?? "item"} you made). Take my version as the new one and carry on from it. What I changed:`, "```diff", ...changed, "```", `My version in full:`, "```" + (item.lang ?? ""), after, "```"].join("\n");
}

/** A card said as one or two lines of text, for the phone's feed, Slack and anywhere that can't draw it. */
export function cardText(c: { kind: "test"; card: TestCard } | { kind: "log"; card: LogCard; title: string } | { kind: "plan"; card: PlanCard } | { kind: "story"; title: string; files: string[]; added: number; removed: number } | { kind: "data"; table: DataTable; title: string } | { kind: "preview"; url: string }): string {
  switch (c.kind) {
    case "test": {
      const t = c.card;
      const head = `Tests: ${t.passed} passed${t.failed ? ` · ${t.failed} failed` : ""}${t.skipped ? ` · ${t.skipped} skipped` : ""}`;
      const first = t.fails[0];
      return first ? `${head}\n✗ ${first.name}${first.expected !== undefined ? ` (expected ${first.expected}, got ${first.got ?? "?"})` : ""}${first.frames[0] ? ` at ${first.frames[0].file}:${first.frames[0].line}` : ""}` : head;
    }
    case "log":
      return `${c.title}: ${c.card.lines.toLocaleString("en-US")} lines · ${c.card.errorCount} error${c.card.errorCount === 1 ? "" : "s"} · ${c.card.warnCount} warning${c.card.warnCount === 1 ? "" : "s"}${c.card.errors[0] ? `\n✗ ${c.card.errors[0].text}${c.card.errors[0].count > 1 ? ` ×${c.card.errors[0].count}` : ""}` : ""}`;
    case "plan": {
      const now = c.card.steps.find((s) => s.status === "running");
      return `Plan ${c.card.done} of ${c.card.total}${now ? ` · now: ${now.title}` : ""}`;
    }
    case "story":
      return `${c.title} · ${c.files.map(base).join(", ")} · +${c.added} −${c.removed}`;
    case "data":
      return `${c.title}: ${c.table.rows.length} row${c.table.rows.length === 1 ? "" : "s"} · ${c.table.columns.join(", ")}`;
    case "preview":
      return `Live preview: ${c.url}`;
  }
}

// ── From the log ───────────────────────────────────────────────────────────────────────────────

/** A lane's calls between two points of the log, each with its result, as the cards read them (the server's notes use this too). */
export function callsOf(events: readonly { seq: number; ts: number; lane?: string; body: { type: string } }[], lane: string, from: number, to: number): AdeCall[] {
  const results = new Map<string, { output: string; isError: boolean; ts: number; full?: FullOutput }>();
  const calls: AdeCall[] = [];
  for (const e of events) {
    if (e.seq < from || e.seq > to || (e.lane ?? "main") !== lane) continue;
    const b = e.body as { type: string; toolCalls?: { id: string; name: string; arguments: string }[]; callId?: string; output?: string; isError?: boolean; full?: FullOutput };
    if (b.type === "tool.result" && b.callId) results.set(b.callId, { output: b.output ?? "", isError: !!b.isError, ts: e.ts, ...(b.full ? { full: b.full } : {}) });
    if (b.type === "agent.message")
      for (const c of b.toolCalls ?? []) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(c.arguments || "{}") as Record<string, unknown>;
        } catch {
          // A call cut short in the log: no arguments to read.
        }
        calls.push({ id: c.id, name: c.name, args, at: e.ts });
      }
  }
  return calls.map((c) => {
    const r = results.get(c.id);
    return r ? { ...c, output: r.output, failed: r.isError, ms: Math.max(0, r.ts - (c.at ?? r.ts)), ...(r.full ? { full: r.full } : {}) } : { ...c, running: true };
  });
}

/** A diagram drawn from the code itself (Deep Dive's import graph, code-graph.ts): the files under `from`, the biggest first, with which uses which. */
export function graphFromCode(g: { files: string[]; lines: number[]; edges: [number, number, number][] }, from: string, max = 24): GraphSpec {
  const dir = from.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "");
  const inside = g.files.map((f, i) => ({ f, i })).filter((x) => !dir || x.f === dir || x.f.startsWith(`${dir}/`));
  const keep = inside.sort((a, b) => (g.lines[b.i] ?? 0) - (g.lines[a.i] ?? 0)).slice(0, max);
  const ids = new Map(keep.map((x) => [x.i, `n${x.i}`]));
  const nodes: GraphNode[] = keep.map((x) => ({ id: `n${x.i}`, label: base(x.f), file: x.f }));
  const edges = g.edges.filter(([a, b]) => ids.has(a) && ids.has(b) && a !== b).map(([a, b]) => ({ from: ids.get(a)!, to: ids.get(b)! }));
  return { title: dir || "The code", from: dir, nodes, edges };
}

/**
 * A step's card as text, for a surface that can't draw it (phase 3: the phone's feed, Slack threads): a test run's counts and first
 * failure, a long output's size and errors, a query's table in a line, a dev server's address. Null when the step is none of these.
 */
export function cardTextFor(c: AdeCall): string | null {
  const cmd = commandOf(c);
  const out = c.output ?? "";
  if (!cmd || !out || c.running) return null;
  const t = testCardOf(cmd, out, c.ms);
  if (t) return cardText({ kind: "test", card: t });
  if (isLong(out, c.full)) return cardText({ kind: "log", card: logSummary(out, c.full), title: cmd.length > 48 ? `${cmd.slice(0, 47)}…` : cmd });
  const table = isDataCommand(cmd) ? tableIn(out) : null;
  if (table) return cardText({ kind: "data", table, title: "Query" });
  const dev = devServerOf(cmd, out);
  if (dev) return cardText({ kind: "preview", url: dev.url });
  return null;
}

/** A turn's cards as lines of text, newest of each command only, for a thread's closing message. */
export function turnCardsText(calls: readonly AdeCall[], max = 3): string[] {
  const by = new Map<string, string>();
  for (const c of calls) {
    const t = cardTextFor(c);
    if (t) by.set(commandOf(c), t);
  }
  const plan = planOf(calls, false);
  const lines = [...by.values()];
  if (plan && plan.done < plan.total) lines.unshift(cardText({ kind: "plan", card: plan }));
  return lines.slice(-max);
}

/**
 * Walks: the changed thing used the way a person would, with what it should show said up front (spec 19, Arun, 2026-12-04: "next i
 * want to completely redesign the checks thing also look into end to end verification with video proof"; the mock approved the same
 * day: "your mockups of ... check/proof is good"). Phase 1 is the web: a walk opens the app's dev server in a real browser, presses,
 * types and looks, at a laptop's width and a phone's, recorded with a caption per step and the clicks marked. A walk can fail, and a
 * failure goes back to the agent as the moment it broke: the frame, what was expected and what showed, the console and the network.
 *
 * What is here is pure and shared by the server (app.ts walkStage), the runner (runner/walk.ts), the in-page driver (walk-run.ts) and
 * the card and panel: the step language and its plain-YAML file (`.friday/walks/<slug>.yaml`, kept by Keep this walk in phase 2), the
 * words each step is said in, the masking of what was typed, how a re-run tells a flake from a failure, and what goes back.
 */
import { hideSecrets } from "./secrets.js";
import { clock, consoleText, failedStep, nearFailure, networkText, walkWhy } from "./walk-read.js";

export { clock, consoleText, failedStep, nearFailure, networkText, walkFacts, walkLabel, walkWhy } from "./walk-read.js";

// ── The step language ─────────────────────────────────────────────────────────────────────────────────────────────

/** One step. `see` and `no` are the expectations; the rest are actions. `status` and `exit` belong to the http and terminal drivers (phase 3). */
export type WalkStep =
  | { open: string }
  | { press: string }
  | { type: { field: string; text: string } }
  | { key: string }
  | { see: string }
  | { no: string }
  | { status: number }
  | { exit: number };

export type WalkWidth = "desktop" | "phone";
export interface WalkSpec {
  name: string;
  driver: "web";
  /** The page it starts on, a path on the dev server ("/checkout"). */
  start: string;
  /** A test account from Proof settings, by name (phase 2): never a real one. */
  as?: string;
  widths: WalkWidth[];
  steps: WalkStep[];
}

/** At most this many steps: a walk proves one flow, not the app. */
export const MAX_STEPS = 16;
/** How long a `see` waits for its words before the step fails. */
export const SEE_MS = 5000;
/** The most walking one check does, every width and the re-run included (spec 19 limits). */
export const WALK_BUDGET_MS = 3 * 60_000;
/** The most model calls one check spends on its walk: the plan now, and the two recovery turns of phase 2. */
export const MAX_MODEL_CALLS = 3;
/** The sizes walked: a laptop's and a phone's (preview-check.ts VIEWS). */
export const WALK_SIZES: Record<WalkWidth, { width: number; height: number }> = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

/** What a step is: an action or an expectation. */
export const stepKind = (s: WalkStep): "action" | "expect" => ("see" in s || "no" in s || "status" in s || "exit" in s ? "expect" : "action");

const clip = (s: unknown, n = 200): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** A path on the dev server, or a full address on this computer: anything else isn't opened. */
export function safePath(p: string): string | null {
  const t = clip(p, 300);
  if (!t) return null;
  if (t.startsWith("/") && !t.startsWith("//")) return t;
  try {
    const u = new URL(t);
    return /^https?:$/.test(u.protocol) && /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/i.test(u.hostname) ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

/** A step as kept, checked: unknown keys dropped, words cut to size, paths only on this computer. Null when it is nothing usable. */
export function stepOf(raw: unknown): WalkStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.open === "string") {
    const p = safePath(r.open);
    return p ? { open: p } : null;
  }
  if (typeof r.press === "string" && clip(r.press)) return { press: clip(r.press, 120) };
  if (typeof r.click === "string" && clip(r.click)) return { press: clip(r.click, 120) };
  if (r.type && typeof r.type === "object") {
    const t = r.type as Record<string, unknown>;
    if (typeof t.field === "string" && clip(t.field) && (typeof t.text === "string" || typeof t.text === "number")) return { type: { field: clip(t.field, 120), text: String(t.text).slice(0, 300) } };
    return null;
  }
  if (typeof r.key === "string" && /^(Enter|Tab|Escape|ArrowDown|ArrowUp|Space|Backspace)$/i.test(r.key.trim())) return { key: r.key.trim().replace(/^./, (c) => c.toUpperCase()) };
  if ((typeof r.see === "string" || typeof r.see === "number") && clip(r.see)) return { see: clip(r.see, 160) };
  if (typeof r.no === "string" && clip(r.no)) return { no: clip(r.no, 160) };
  if (typeof r.status === "number" && Number.isInteger(r.status)) return { status: r.status };
  if (typeof r.exit === "number" && Number.isInteger(r.exit)) return { exit: r.exit };
  return null;
}

/** A walk as kept, checked; it always begins by opening a page. Null when it has no step worth walking. */
export function normalizeWalk(raw: unknown): WalkSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const steps = (Array.isArray(r.steps) ? r.steps : []).map(stepOf).filter((s): s is WalkStep => !!s);
  const start = (typeof r.start === "string" && safePath(r.start)) || (steps[0] && "open" in steps[0] ? steps[0].open : "/");
  if (!steps.length || !("open" in steps[0]!)) steps.unshift({ open: start });
  if (!steps.some((s) => stepKind(s) === "expect")) return null;
  const widths = (Array.isArray(r.widths) ? r.widths : ["desktop", "phone"]).filter((w): w is WalkWidth => w === "desktop" || w === "phone");
  return {
    name: clip(r.name, 80) || `Walk ${start}`,
    driver: "web",
    start,
    ...(typeof r.as === "string" && clip(r.as) ? { as: clip(r.as, 60) } : {}),
    widths: widths.length ? [...new Set(widths)] : ["desktop", "phone"],
    steps: steps.slice(0, MAX_STEPS),
  };
}

/** A file name for a walk: "checkout-with-a-promo-code". */
export const walkSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "walk";

// ── The YAML it is kept in ────────────────────────────────────────────────────────────────────────────────────────────

/** A scalar as YAML reads it: quoted strings unquoted, numbers as numbers, a trailing comment dropped. */
function scalar(raw: string): string | number {
  let t = raw.trim();
  if (t.startsWith('"')) {
    const end = closing(t, 0, '"');
    try {
      return JSON.parse(t.slice(0, end + 1)) as string;
    } catch {
      return t.slice(1, end);
    }
  }
  if (t.startsWith("'")) {
    const end = closing(t, 0, "'");
    return t.slice(1, end).replace(/''/g, "'");
  }
  t = t.replace(/\s+#.*$/, "").trim();
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}
/** Where a quoted string that opens at `i` closes. */
function closing(t: string, i: number, q: string): number {
  for (let k = i + 1; k < t.length; k++) {
    if (q === '"' && t[k] === "\\") k++;
    else if (t[k] === q) {
      if (q === "'" && t[k + 1] === "'") k++;
      else return k;
    }
  }
  return t.length - 1;
}
/** Splits on commas that aren't inside quotes or brackets. */
function splitTop(t: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '"' || c === "'") {
      const end = closing(t, i, c);
      cur += t.slice(i, end + 1);
      i = end;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    if (c === "}" || c === "]") depth--;
    if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
/** A value: a flow map `{ a: 1 }`, a flow list `[a, b]`, or a scalar. */
function value(raw: string): unknown {
  const t = raw.trim();
  if (t.startsWith("{") && t.endsWith("}")) {
    const o: Record<string, unknown> = {};
    for (const part of splitTop(t.slice(1, -1))) {
      const m = /^\s*([\w-]+)\s*:\s*([\s\S]*)$/.exec(part);
      if (m) o[m[1]!] = value(m[2]!);
    }
    return o;
  }
  if (t.startsWith("[") && t.endsWith("]")) return splitTop(t.slice(1, -1)).map((x) => value(x));
  return scalar(t);
}

/**
 * A walk read from its YAML (or JSON): the small shape the step language uses, not YAML whole. Top-level `key: value` lines, a flow
 * list or map as a value, and `steps:` as a list of one-key maps whose value may be a flow map or an indented block of `key: value`.
 */
export function parseWalk(text: string): WalkSpec | null {
  const t = (text ?? "").replace(/\r\n/g, "\n").replace(/^﻿/, "");
  const fenced = /```(?:ya?ml|json)?\s*\n([\s\S]*?)```/.exec(t);
  const body = (fenced ? fenced[1]! : t).trim();
  if (!body) return null;
  if (body.startsWith("{")) {
    try {
      return normalizeWalk(JSON.parse(body));
    } catch {
      return null;
    }
  }
  const top: Record<string, unknown> = {};
  const steps: Record<string, unknown>[] = [];
  let inSteps = false;
  let open: { key: string; obj: Record<string, unknown>; indent: number } | null = null;
  for (const line of body.split("\n")) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    const item = /^(\s*)-\s+([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (inSteps && item) {
      const [, , key, rest] = item;
      const step: Record<string, unknown> = {};
      if (rest!.trim()) step[key!] = value(rest!);
      else {
        const obj: Record<string, unknown> = {};
        step[key!] = obj;
        open = { key: key!, obj, indent: indent + 2 };
      }
      if (rest!.trim()) open = null;
      steps.push(step);
      continue;
    }
    const kv = /^(\s*)([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    if (open && indent >= open.indent) {
      open.obj[kv[2]!] = value(kv[3]!);
      continue;
    }
    open = null;
    if (indent === 0) {
      inSteps = kv[2] === "steps";
      if (!inSteps) top[kv[2]!] = value(kv[3]!);
    }
  }
  return normalizeWalk({ ...top, steps });
}

const q = (s: string): string => (/^[\w/ .,$%€£-]+$/.test(s) && !/^\d|^(true|false|null|yes|no)$/i.test(s) && !/:\s|\s#/.test(s) ? s : JSON.stringify(s));

/** A walk as the YAML kept in `.friday/walks/` and shown in the panel's Walk tab. */
export function walkYaml(w: WalkSpec): string {
  const lines = [`name: ${q(w.name)}`, `driver: ${w.driver}`, `start: ${w.start}`, ...(w.as ? [`as: ${q(w.as)}`] : []), `widths: [${w.widths.join(", ")}]`, "steps:"];
  for (const s of w.steps) {
    if ("open" in s) lines.push(`  - open: ${s.open}`);
    else if ("press" in s) lines.push(`  - press: ${JSON.stringify(s.press)}`);
    else if ("type" in s) lines.push(`  - type: { field: ${JSON.stringify(s.type.field)}, text: ${JSON.stringify(s.type.text)} }`);
    else if ("key" in s) lines.push(`  - key: ${s.key}`);
    else if ("see" in s) lines.push(`  - see: ${JSON.stringify(s.see)}`);
    else if ("no" in s) lines.push(`  - no: ${/^(console-errors|failed-requests)$/.test(s.no) ? s.no : JSON.stringify(s.no)}`);
    else if ("status" in s) lines.push(`  - status: ${s.status}`);
    else lines.push(`  - exit: ${s.exit}`);
  }
  return lines.join("\n") + "\n";
}

// ── Masking what was typed ────────────────────────────────────────────────────────────────────────────────────────────

/** What the page says about a field, read as the walk types into it. */
export interface FieldInfo {
  type?: string;
  name?: string;
  autocomplete?: string;
  label?: string;
}
export type SecretKind = "password" | "card number" | "email" | "token" | "secret";

/** Whether a field holds something private, and what: a password, a card, an email, a token or key. Null for an ordinary field. */
export function secretField(f: FieldInfo): SecretKind | null {
  const type = (f.type ?? "").toLowerCase();
  const ac = (f.autocomplete ?? "").toLowerCase();
  const words = `${f.name ?? ""} ${f.label ?? ""}`.toLowerCase();
  if (type === "password" || /current-password|new-password|one-time-code/.test(ac) || /\b(pass(word|code|phrase)?|pwd|pin|otp)\b/.test(words)) return "password";
  if (/^cc-(number|csc|exp)/.test(ac) || /\b(card|cc|cvc|cvv|iban|account number|routing)\b/.test(words)) return "card number";
  if (/\b(token|api[ _-]?key|secret|bearer|private key)\b/.test(words)) return /secret|private/.test(words) ? "secret" : "token";
  if (type === "email" || ac === "email" || /\be-?mail\b/.test(words)) return "email";
  return null;
}

/** What was typed, as a caption or a trace says it: the words themselves for an ordinary field, never a private one's. */
export function typedText(text: string, f: FieldInfo): { shown: string; masked: boolean } {
  const kind = secretField(f);
  if (kind) return { shown: `the ${kind}`, masked: true };
  const h = hideSecrets(text);
  if (h.hidden) return { shown: "a secret", masked: true };
  return { shown: text, masked: false };
}

/** The CSS a recorded page gets: what is private blurred in every frame, motion stopped so a re-run looks the same. */
export const PRIVATE_CSS =
  "input[type=password],input[type=email],input[autocomplete^=cc-],input[autocomplete=email],input[name*=card i],input[name*=token i],input[name*=secret i],input[name*=password i],[data-private]{filter:blur(6px)!important}" +
  "*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;animation-delay:0s!important;caret-color:transparent!important}";

/** A trace's text with keys hidden and cut short. */
export const maskLine = (s: string, n = 300): string => hideSecrets(String(s ?? "")).text.replace(/\s+/g, " ").trim().slice(0, n);

// ── What a walk did ───────────────────────────────────────────────────────────────────────────────────────────────

export interface WalkRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface WalkStepResult {
  /** 1-based, as the card counts. */
  n: number;
  title: string;
  kind: "action" | "expect";
  state: "ok" | "failed" | "skipped";
  /** When it began, in the video's time. */
  atMs: number;
  ms?: number;
  /** For a failed step: what it looked for, and what showed instead. */
  expected?: string;
  saw?: string;
  /** Where it pressed, or where the words it saw were, in the frame (the red ring on the failing frame). */
  box?: WalkRect;
}
export interface WalkConsoleLine {
  text: string;
  /** "Checkout.tsx:88". */
  where?: string;
  atMs: number;
}
export interface WalkNetLine {
  method: string;
  /** The path on the dev server, or the whole address elsewhere. */
  url: string;
  /** 0: the request failed outright. */
  status: number;
  body?: string;
  atMs: number;
}
/** One walk at one width, as kept on the verdict (types.ts proof.verdict `walks`). File ids are the session's files. */
export interface WalkResult {
  name: string;
  width: WalkWidth;
  /** The page's address it started on, "localhost:3000/checkout". */
  url: string;
  /** true: every step passed; false: a step failed; null: it couldn't be walked (`why`). */
  ok: boolean | null;
  why?: string;
  steps: WalkStepResult[];
  console: WalkConsoleLine[];
  network: WalkNetLine[];
  durationMs: number;
  /** Wall time it took, the re-run included. */
  ms: number;
  video?: string;
  mp4?: string;
  gif?: string;
  /** The failing moment as a still, with the ring and caption drawn on. */
  frame?: string;
  /** Failed once and passed when walked again from the start. */
  flaky?: true;
  attempts: number;
}

/** A step's words: "Opened /checkout", "Typed SAVE10 into Promo code", "Pressed Apply", "Saw “−$4.20”". */
export function stepTitle(s: WalkStep, field?: FieldInfo): string {
  if ("open" in s) return `Opened ${s.open}`;
  if ("press" in s) return `Pressed ${s.press}`;
  if ("type" in s) {
    const t = typedText(s.type.text, { ...field, label: field?.label ?? s.type.field });
    return t.masked ? `Typed ${t.shown} into ${s.type.field}` : `Typed ${s.type.text} into ${s.type.field}`;
  }
  if ("key" in s) return `Pressed ${s.key}`;
  if ("see" in s) return `Saw “${s.see}”`;
  if ("no" in s) return s.no === "console-errors" ? "No console errors" : s.no === "failed-requests" ? "No failed requests" : `Didn't see “${s.no}”`;
  if ("status" in s) return `Answered ${s.status}`;
  return `Exited ${s.exit}`;
}






// ── A flake, or a failure ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a failed walk is walked again: once, from the start, when it failed (not when it couldn't run at all) and there is time
 * left for it. A walk that fails twice is a real failure; one that passes the second time was flaky.
 */
export const shouldRerun = (first: Pick<WalkResult, "ok">, leftMs: number, firstMs: number): boolean => first.ok === false && leftMs > Math.min(firstMs * 1.2, 90_000);

/** The two attempts as one result: a pass after a failure says it was flaky; two failures keep the second; a re-run that couldn't run keeps the first. */
export function settle(first: WalkResult, again?: WalkResult | null): WalkResult {
  if (!again || first.ok !== false) return first;
  const ms = first.ms + again.ms;
  if (again.ok === true) return { ...again, flaky: true, attempts: 2, ms };
  if (again.ok === null) return { ...first, attempts: 2, ms };
  return { ...again, attempts: 2, ms };
}

// ── What goes back to the agent ───────────────────────────────────────────────────────────────────────────────────────


/** The failing frame's file name, "frame-0-24.jpg". */
export const frameName = (w: WalkResult): string => `frame-${clock(failedStep(w)?.atMs ?? w.durationMs).replace(":", "-")}.jpg`;

/**
 * The moment, as it goes back to the agent (spec 19 "Sent back to the agent"): which walk, which step at what time, what was pressed
 * before it, what was expected and what showed, the console and network lines around it, the frame (attached, and named), and the
 * walk itself so it can be followed by hand.
 */
export function walkSendBack(o: { walk: WalkResult; spec: WalkSpec; tryNext: number; maxTries: number }): string {
  const w = o.walk;
  const f = failedStep(w);
  const head = `[Friday] Friday walked “${w.name}” after your turn, at ${w.width === "phone" ? "a phone's" : "a laptop's"} width (try ${o.tryNext} of ${o.maxTries}).`;
  const total = Math.max(o.spec.steps.length, w.steps.length);
  let what = "";
  if (f) {
    const before = [...w.steps].reverse().find((s) => s.n < f.n && s.kind === "action" && !/^Opened /.test(s.title));
    const did = before ? `${before.title.replace(/^./, (c) => c.toLowerCase())}, ` : "";
    what =
      f.kind === "action"
        ? `Step ${f.n} of ${total} failed at ${clock(f.atMs)}: couldn't find “${f.expected ?? ""}” on the page${f.saw ? ` (it showed “${f.saw}”)` : ""}.`
        : `Step ${f.n} of ${total} failed at ${clock(f.atMs)}: ${did}expected ${f.expected ? `“${f.expected}”` : f.title.toLowerCase()}${f.saw ? `, saw “${f.saw}”` : ""}.`;
  } else what = `The walk failed: ${w.why ?? "it didn't finish"}.`;
  const near = nearFailure(w);
  const lines = [head, what];
  if (near.console) lines.push(`Console: ${consoleText(near.console)}`);
  if (near.network) lines.push(`Network: ${networkText(near.network)}`);
  if (w.frame) lines.push(`The frame at ${clock(f?.atMs ?? w.durationMs)} is attached (${frameName(w)}).`);
  lines.push("", "The walk, in Friday's step language:", "```yaml", walkYaml(o.spec).trimEnd(), "```", "", "Fix the first failure, open the page and follow the walk yourself until it passes, and say where it stands. Don't change what the page is expected to show to get there.");
  return lines.join("\n");
}

/**
 * Who writes the walk (spec 19 "Proof plan"): Friday, with one cheap model call on the fast model of the session's own coding tool
 * (app.ts learnerFor, the same path lessons take; memory: cost-optimization), never the author grading its own work. What it is
 * given, best first: the project's own e2e tests that touch the changed pages, the agent's final words, the person's ask and the
 * diff. When the model can't be asked or answers nothing usable, the walk is built without one: from those e2e tests, else from the
 * words the change added to the page (clip-walk.ts clipTargets), else a smoke walk (open the page, no console errors).
 *
 * "Done when" (the person's own criteria, the strongest source) and kept walks are phase 2; the planner's input leaves room for them.
 */
import { clipTargets } from "./clip-walk.js";
import { normalizeWalk, parseWalk, walkLabel, walkYaml, type WalkSpec, type WalkStep } from "./walk.js";

export type WalkSource = "done-when" | "kept" | "e2e" | "plan" | "diff" | "template";
export interface PlannedWalk {
  spec: WalkSpec;
  source: WalkSource;
  /** Model calls it took (0 or 1 here). */
  calls: number;
}

export interface PlanInput {
  /** What the person asked for. */
  ask: string;
  /** The agent's final message. */
  said: string;
  /** The changed files with their diffs. */
  files: readonly { path: string; patch?: string; status?: string }[];
  /** The pages the change touches, first is likeliest ("/checkout"). */
  pages: readonly string[];
  /** The project's e2e specs that mention those pages: their file and text. */
  e2e?: readonly { file: string; text: string }[];
  /** Phase 2: the person's "Done when" lines. */
  doneWhen?: readonly string[];
}

/** Marks the planner's prompt, so a stand-in model (scripts/ui-checks/stand-in-claude.mjs) knows what it is asked. */
export const PLAN_MARK = "FRIDAY-WALK-PLAN";

export const PLAN_SYSTEM = [
  `${PLAN_MARK}. You write one short walk that proves a web change works, the way a careful person would check it in a browser.`,
  "Answer with the walk only, as YAML in a ```yaml block, in exactly this step language:",
  "```yaml",
  "name: Checkout with a promo code",
  "driver: web",
  "start: /checkout",
  "widths: [desktop, phone]",
  "steps:",
  "  - open: /checkout",
  '  - see: "Order summary"',
  '  - type: { field: "Promo code", text: "SAVE10" }',
  '  - press: "Apply"',
  '  - see: "−$4.20"',
  "  - no: console-errors",
  "```",
  "Rules: open paths on the dev server only. Find things by the words a person sees (a button's label, a field's label or placeholder), never CSS. Every action that should change the page is followed by a `see:` of the words that prove it worked. 3 to 10 steps. End with `no: console-errors`. Use made-up test data only, never a real person's details. Don't press anything that deletes or pays for real.",
].join("\n");

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n…` : s);

/** The planner's prompt: the ask, what the agent said, the pages, the e2e tests that touch them, then the diff, cut to size. */
export function planPrompt(i: PlanInput, max = 14_000): string {
  const parts = [`What the person asked for:\n${i.ask.trim() || "(not said)"}`, `What the coding agent said when it finished:\n${cut(i.said.trim() || "(nothing)", 1500)}`, `Pages the change touches: ${i.pages.join(", ") || "/"}`];
  if (i.doneWhen?.length) parts.push(`The person said it is done when:\n${i.doneWhen.map((d) => `- ${d}`).join("\n")}`);
  for (const e of (i.e2e ?? []).slice(0, 2)) parts.push(`The project's own e2e test ${e.file} (follow its flow where it fits):\n${cut(e.text, 2500)}`);
  let diff = "";
  for (const f of i.files) {
    const part = `--- ${f.path}\n${(f.patch ?? "").trim()}\n`;
    if (diff.length + part.length > max) break;
    diff += part;
  }
  parts.push(`The change:\n${diff || "(no diff)"}`);
  return parts.join("\n\n");
}

/** Quoted text in a call: the first string argument. */
const arg = (s: string): string | null => /^\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(s)?.[2]?.replace(/\\(.)/g, "$1") ?? null;
/** `{ name: 'Save' }` in a getByRole call. */
const named = (s: string): string | null => /name\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(s)?.[2] ?? null;

/**
 * A Playwright or Cypress spec's flow as walk steps, read line by line (no model): visits, clicks by role or text, fills by label or
 * placeholder, and what it expects to see. Good enough for the plain specs most projects have; anything clever is left to the model.
 */
export function stepsFromE2e(text: string): WalkStep[] {
  const steps: WalkStep[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^\/\//.test(line)) continue;
    let m: RegExpExecArray | null;
    if ((m = /\b(?:page\.goto|cy\.visit)\(([^)]*)\)/.exec(line))) {
      const p = arg(m[1]!);
      if (p && p.startsWith("/")) steps.push({ open: p });
      continue;
    }
    const fill = /getBy(Label|Placeholder)\(([^)]*)\)\.(?:fill|type|pressSequentially)\(([^)]*)\)/.exec(line);
    if (fill) {
      const field = arg(fill[2]!);
      const text = arg(fill[3]!);
      if (field && text !== null) steps.push({ type: { field, text } });
      continue;
    }
    const role = /getByRole\(([^)]*)\)\.click\(/.exec(line);
    if (role) {
      const n = named(role[1]!);
      if (n) steps.push({ press: n });
      continue;
    }
    const clickText = /(?:getByText\(([^)]*)\)\.click\(|cy\.contains\(([^)]*)\)\.click\()/.exec(line);
    if (clickText) {
      const t = arg(clickText[1] ?? clickText[2]!);
      if (t) steps.push({ press: t });
      continue;
    }
    const see = /expect\(\s*page\.getBy(?:Text|Role)\(([^)]*)\)\s*\)\.(?:toBeVisible|toHaveCount)|cy\.contains\(([^)]*)\)\s*;?$/.exec(line);
    if (see) {
      const inner = see[1] ?? see[2]!;
      const t = named(inner) ?? arg(inner);
      if (t) steps.push({ see: t });
    }
  }
  return steps;
}

/** The first e2e spec that reads as a walk with something to see. */
export function walkFromE2e(e2e: readonly { file: string; text: string }[], page: string): WalkSpec | null {
  for (const e of e2e) {
    const steps = stepsFromE2e(e.text);
    const spec = normalizeWalk({ name: `${e.file.split("/").pop()!.replace(/\.(spec|test|cy)\.[jt]sx?$/, "")} (its e2e test)`, start: steps.find((s) => "open" in s && s.open === page) ? page : undefined, steps: [...steps, { no: "console-errors" }] });
    if (spec && spec.steps.some((s) => "see" in s)) return spec;
  }
  return null;
}

/** The words the change added to the page, read from the files' diffs (clip-walk.ts clipTargets). */
export function addedWords(files: PlanInput["files"], max = 4): { text: string; click?: boolean }[] {
  const diff = files.map((f) => `+++ b/${f.path}\n${f.patch ?? ""}`).join("\n");
  return clipTargets(diff, max);
}

/**
 * A walk without a model: the changed page opened, each word the change added seen (a button among them pressed, then the page
 * looked at again), and no console errors. With no new words, a smoke walk: the page opens and logs no error.
 */
export function templateWalk(i: Pick<PlanInput, "files" | "pages">): { spec: WalkSpec; source: WalkSource } {
  const page = i.pages[0] ?? "/";
  const words = addedWords(i.files);
  const steps: WalkStep[] = [{ open: page }];
  for (const w of words) {
    steps.push({ see: w.text });
    if (w.click) steps.push({ press: w.text });
  }
  steps.push({ no: "console-errors" });
  const label = walkLabel({ start: page });
  return { spec: normalizeWalk({ name: words.length ? `What changed on ${label}` : `Open ${label}`, start: page, steps })!, source: words.length ? "diff" : "template" };
}

/**
 * The walk for a change: the model's when it can be asked (one call, `ask`), checked against the step language; else the e2e test's;
 * else the template. `ask` returns the model's text, or throws.
 */
export async function planWalk(i: PlanInput, ask: ((q: { system: string; prompt: string }) => Promise<string>) | null): Promise<PlannedWalk> {
  const page = i.pages[0] ?? "/";
  if (ask) {
    try {
      const text = await ask({ system: PLAN_SYSTEM, prompt: planPrompt(i) });
      const spec = parseWalk(text);
      if (spec && spec.steps.length >= 2) return { spec, source: i.e2e?.length ? "e2e" : "plan", calls: 1 };
    } catch {
      // Falls back below: the walk is still made, without a model.
    }
  }
  const e2e = i.e2e?.length ? walkFromE2e(i.e2e, page) : null;
  if (e2e) return { spec: e2e, source: "e2e", calls: ask ? 1 : 0 };
  const t = templateWalk(i);
  return { ...t, calls: ask ? 1 : 0 };
}

export { walkYaml };

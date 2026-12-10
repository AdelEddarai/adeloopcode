import { ASKS_SEVERAL, type Ask } from "./ask-parse.js";

/**
 * A coding tool's own question to the person, asked mid-turn while the tool waits for the answer: Claude Code's AskUserQuestion
 * and Codex's requestUserInput. T3 Code and Orca put both to the person in every mode, Full access included, and never answer
 * them for the person (Arun, 2026-12-07, after the T3 Code and Orca research). Friday does the same while the person is around:
 * the question goes up as the coding tool's question card (the AskCard the session already draws for a question at the end of a
 * turn), its answer goes back into the waiting tool, and only when nobody is there to answer (Away, a crew's room) is the tool
 * told to decide for itself, as before.
 *
 * Shared by the runner (which reads the tool's question and writes its answer) and the page (which shows it). Nothing here
 * touches Node.
 */

/** Option keys as the card shows them and askReply says them: a, b, c… */
const KEY = "abcdefghijklmnopqrstuvwxyz";
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Each question as the card takes it: numbered when there are several, so the one answer says which is which. */
function asked(list: { question: string; options: { label: string; detail?: string }[]; multi?: boolean }[]): Ask[] {
  const several = list.length > 1;
  return list.map((q, i) => ({
    ...(several ? { n: i + 1 } : {}),
    question: clip(q.question, 600),
    options: q.options.slice(0, KEY.length).map((o, k) => ({ key: KEY[k]!, label: clip(o.label, 200), ...(o.detail ? { detail: clip(o.detail, 400) } : {}) })),
    // Several picks when the tool allows them (multiSelect), or its question asks for "all that apply" (Codex has no flag).
    ...(q.options.length > 1 && (q.multi || ASKS_SEVERAL.test(q.question)) ? { multi: true } : {}),
  }));
}

/**
 * Claude Code's AskUserQuestion input (`questions: [{ question, header, options: [{ label, description }], multiSelect }]`), as
 * the card's questions. None when it holds none (an older or newer shape): the runner then tells it to decide for itself.
 */
export function claudeQuestions(input: Record<string, unknown>): Ask[] {
  const qs = Array.isArray(input.questions) ? input.questions : [];
  return asked(
    qs.flatMap((q: Record<string, unknown>) => {
      const question = str(q?.question).trim() || str(q?.header).trim();
      if (!question) return [];
      const options = (Array.isArray(q.options) ? q.options : []).flatMap((o: Record<string, unknown>) => (str(o?.label).trim() ? [{ label: str(o.label).trim(), ...(str(o.description).trim() ? { detail: str(o.description).trim() } : {}) }] : []));
      return [{ question, options, ...(q.multiSelect === true ? { multi: true } : {}) }];
    }),
  );
}

/**
 * Codex's requestUserInput params (`questions: [{ id, header, question, options?: [{ label, description }] }]`), as the card's
 * questions, with each one's id for the answer.
 */
export function codexQuestions(params: unknown): { asks: Ask[]; ids: string[] } {
  const qs = (params as { questions?: unknown } | null)?.questions;
  const list = (Array.isArray(qs) ? qs : []).filter((q: Record<string, unknown>) => typeof q?.id === "string" && (str(q.question).trim() || str(q.header).trim())) as Record<string, unknown>[];
  return {
    ids: list.map((q) => q.id as string),
    asks: asked(
      list.map((q) => ({
        question: str(q.question).trim() || str(q.header).trim(),
        options: (Array.isArray(q.options) ? q.options : []).flatMap((o: Record<string, unknown>) => (str(o?.label).trim() ? [{ label: str(o.label).trim(), ...(str(o.description).trim() ? { detail: str(o.description).trim() } : {}) }] : [])),
      })),
    ),
  };
}

/**
 * One answer's words: the option's own label when it was picked ("b, Postgres" or a bare "b"), else the person's words. A question
 * taking several picks takes several keys too ("a, c" or "a c"): their labels joined with ", ", as Claude Code reads a multiSelect.
 */
function oneAnswer(a: Ask, said: string): string {
  const t = said.trim();
  if (a.multi) {
    const keys = t.split(/[\s,]+/).filter(Boolean);
    const picked = keys.map((k) => a.options.find((o) => o.key.toLowerCase() === k.toLowerCase()));
    if (keys.length > 1 && picked.every(Boolean)) return picked.map((o) => o!.label).join(", ");
  }
  const keyed = /^([a-z0-9]{1,2})(?:[,.):]\s*(.*))?$/is.exec(t);
  if (keyed) {
    const o = a.options.find((x) => x.key.toLowerCase() === keyed[1]!.toLowerCase());
    if (o && (!keyed[2] || keyed[2].trim() === o.label)) return o.label;
  }
  return t;
}

/**
 * The person's one message back, as an answer to each question: the card says them "1: b, Postgres" a line each (askReply), and
 * a message typed in the box is the answer to every question it doesn't number. "" for one left unanswered.
 */
export function splitAnswer(asks: readonly Ask[], text: string): string[] {
  if (asks.length <= 1) return asks.map((a) => oneAnswer(a, text));
  const by = new Map<number, string[]>();
  let at: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d{1,2})\s*[:.)]\s*(.*)$/.exec(line);
    if (m && asks.some((a) => a.n === Number(m[1]))) {
      at = Number(m[1]);
      by.set(at, [m[2]!]);
    } else if (at !== null) by.get(at)!.push(line);
  }
  if (!by.size) return asks.map(() => text.trim());
  return asks.map((a) => ((said) => (said ? oneAnswer(a, said) : ""))((by.get(a.n ?? -1) ?? []).join("\n").trim()));
}

/** What the tool is told for a question the person left blank, among others they answered. */
export const NO_ANSWER = "(no answer: decide this one yourself)";

/** AskUserQuestion allowed with the person's answers, as the Agent SDK hands them back: `answers`, by each question's text. */
export function claudeAnswerInput(input: Record<string, unknown>, asks: readonly Ask[], text: string): Record<string, unknown> {
  const said = splitAnswer(asks, text);
  const qs = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  const answers: Record<string, string> = {};
  qs.forEach((q, i) => {
    const key = str(q?.question).trim() || str(q?.header).trim();
    if (key) answers[key] = said[i] || NO_ANSWER;
  });
  return { ...input, answers };
}

/** Codex's requestUserInput answered with the person's words, by each question's id. */
export function codexAnswers(ids: readonly string[], asks: readonly Ask[], text: string): Record<string, { answers: string[] }> {
  const said = splitAnswer(asks, text);
  return Object.fromEntries(ids.map((id, i) => [id, { answers: [said[i] || NO_ANSWER] }]));
}

/** The line a live question shows where a command would (`engine.approval` items): its first question. */
export const questionItem = (asks: readonly Ask[]): string => clip(asks[0]?.question ?? "A question", 300);

/** What the tool is told when the person leaves the choice to it ("Decide for me", or a Yes with no words). */
export const DECIDE_GIVEN = "The person left this to you. Decide for yourself, and say in your answer what you chose and why.";
/** What the tool is told when the person put its question aside without answering. */
export const NOBODY_ANSWERED = "The person put this question aside without answering. Carry on with your best judgement, and say what you chose and why.";

/**
 * Whether somebody is there to answer a coding tool's own question: not while the person is Away, not in a crew's room (the mates
 * work on their own), not in a session a Captain runs (its own, or a task it split), nor one an automation or the pull request
 * autopilot started (Arun, 2026-12-07: Captain runs and automations count as nobody there). Elsewhere the tool waits for the answer.
 */
export function someoneThere(o: { team?: boolean; manager?: string; byCaptain?: string; unattended?: string }, away: boolean): boolean {
  return !away && !o.team && !o.manager && !o.byCaptain && !o.unattended;
}

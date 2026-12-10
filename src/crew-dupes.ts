/**
 * The duplicate check (spec 24 wave 2; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"):
 * before a crew mate starts a piece of work on its own (a routine, a wake, a goal step, a board task), the work already under way
 * across the crew (the room plans, the boards, each mate's live step and its goal steps) is looked over for the same thing, so two
 * mates never both do it. Cheap: the same link, issue, pull request or file, or near-identical words, decide it with no model call;
 * only a close call in between may ask one small question (the app's, cost-guarded).
 *
 * Pure: the app gathers the work and acts on the answer (skips with one quiet line, or tells the mate who has it).
 */

/** A piece of work some mate has now. */
export interface Work {
  /** Whose: the mate's id, and its name. */
  who: string;
  name: string;
  /** Its words: a task's title, a plan step, what its live turn was asked, a goal step. */
  text: string;
  /** Where it was read from. */
  from: "board" | "plan" | "live" | "goal" | "routine";
}

export interface Dupe {
  work: Work;
  /** same: the same link, issue, PR or file, or near-identical words. unclear: close, for a small judge to settle. */
  how: "same" | "unclear";
  score: number;
}

const STOP = new Set(
  "a an the and or of to for in on at by with from into onto about as is are be it its this that these those our your their my me we you they them do does did done make made get got go new please now then today tonight tomorrow again also just all any some each every".split(" "),
);

/** The words that carry meaning, stemmed roughly: "Submitting the listings to FutureTools" → submit list futuretool. */
export function keyWords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .split(/[^a-z0-9]+/)) {
    // Bare numbers say nothing alone ("#12" of which repository?); a link or owner/name#12 is a key instead.
    if (raw.length < 2 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    let w = raw;
    for (const suf of ["ings", "ing", "ies", "ied", "es", "ed", "s"]) {
      if (w.length > suf.length + 3 && w.endsWith(suf)) {
        w = w.slice(0, -suf.length) + (suf === "ies" || suf === "ied" ? "y" : "");
        // "submitting" and "submit" alike: a doubled last letter left by -ing or -ed is one.
        if ((suf === "ing" || suf === "ings" || suf === "ed") && /([b-df-hj-np-rtv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
        break;
      }
    }
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * The things a piece of work is unmistakably about: a link (host and path, no query), a GitHub issue or pull request, a file path.
 * Two pieces with one of these in common are the same work.
 */
export function workKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s)>\]"'`]+/gi)) {
    const u = m[0]!.replace(/[.,;:!?]+$/, "");
    const gh = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/i.exec(u);
    if (gh) keys.add(`gh:${gh[1]!.toLowerCase()}#${gh[2]}`);
    else
      try {
        const x = new URL(u);
        keys.add(`url:${x.host.replace(/^www\./, "").toLowerCase()}${x.pathname.replace(/\/+$/, "").toLowerCase()}`);
      } catch {
        // Not a link after all.
      }
  }
  for (const m of text.matchAll(/(?:^|[\s(`'"])([\w.-]+\/[\w.-]+)?#(\d{1,6})\b/g)) if (m[1]) keys.add(`gh:${m[1].toLowerCase()}#${m[2]}`);
  for (const m of text.matchAll(/(?:^|[\s(`'"])((?:[\w.-]+\/)+[\w.-]+\.[a-z]{1,5})\b/gi)) if (!/^https?:/.test(m[1]!) && !m[1]!.includes("github.com")) keys.add(`file:${m[1]!.toLowerCase()}`);
  return [...keys];
}

/** Whether two pieces of work share a link, an issue, a pull request or a file: then they are the same work. */
export function sharesKey(a: string, b: string): boolean {
  const kb = new Set(workKeys(b));
  return workKeys(a).some((k) => kb.has(k));
}

/**
 * How alike two pieces of work are: 1 for a shared link, issue or file; 0 when each names its own and none is the other's ("Part a:
 * change src/a.ts" and "Part b: change src/b.ts" are two pieces, however alike the words); else how many key words they share.
 */
export function likeness(a: string, b: string): number {
  if (sharesKey(a, b)) return 1;
  if (workKeys(a).length && workKeys(b).length) return 0;
  const wa = keyWords(a),
    wb = new Set(keyWords(b));
  if (!wa.length || !wb.size) return 0;
  const both = wa.filter((w) => wb.has(w)).length;
  // Overlap over the shorter: a short task title inside a longer ask still reads as the same work.
  return both / Math.min(wa.length, wb.size);
}

/** At or above: the same work, decided here. Between the two: a close call. Below: different. */
export const SAME_AT = 0.8;
export const UNCLEAR_AT = 0.5;
/** Fewer words than this say little alone ("Check status"): at most a close call, for the judge, never decided here. */
const MIN_WORDS = 3;

/** The work already under way that `text` repeats, if any; never a mate's own work (`me`). The closest first. */
export function findDuplicate(text: string, me: string, work: readonly Work[]): Dupe | null {
  if (!text.trim()) return null;
  let best: Dupe | null = null;
  const few = keyWords(text).length < MIN_WORDS;
  for (const w of work) {
    if (w.who === me || !w.text.trim()) continue;
    const keyed = sharesKey(text, w.text);
    const score = likeness(text, w.text);
    const how = keyed || (score >= SAME_AT && !few) ? "same" : score >= UNCLEAR_AT ? "unclear" : null;
    if (!how) continue;
    if (!best || score > best.score) best = { work: w, how, score };
  }
  return best;
}

/** Within one list (the tasks a lead posts at once): the later ones that repeat an earlier one, by index. */
export function repeatsWithin(texts: readonly string[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 1; i < texts.length; i++)
    for (let j = 0; j < i; j++)
      if (!out.has(j) && (sharesKey(texts[i]!, texts[j]!) || (likeness(texts[i]!, texts[j]!) >= SAME_AT && keyWords(texts[i]!).length >= MIN_WORDS - 1))) {
        out.set(i, j);
        break;
      }
  return out;
}

/** The one small question for a close call, answered SAME or DIFFERENT. */
export function judgePrompt(text: string, other: Work): { system: string; prompt: string } {
  return {
    system: "You decide whether two pieces of work are the same task, so two people don't both do it. Answer with one word: SAME or DIFFERENT.",
    prompt: `A: ${text.slice(0, 600)}\n\nB (${other.name} is on it): ${other.text.slice(0, 600)}\n\nSame task?`,
  };
}
export const judgedSame = (answer: string) => /^\s*same\b/i.test(answer);

/** The first line of what a mate was asked, as work: the Friday prefixes and a check-in's tag taken off. */
export function workLine(text: string): string {
  return (
    text
      .replace(/^\s*\[(?:Friday|Check-in|Routine|Wake)[^\]]*\]\s*/i, "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? ""
  ).slice(0, 300);
}

/** The quiet line in the mate's chat when it leaves work to another: "Left “Check the downloads” to Ivy, who's already on it". */
export const foldedWords = (what: string, withName: string) => `Left “${what}” to ${withName}, who's already on it`;

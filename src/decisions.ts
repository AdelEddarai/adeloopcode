import { parseChoices } from "./ask-parse.js";

/**
 * An open decision: an agent ending its turn on something only the person can settle, in prose (Arun, 2026-12-02: "also handle
 * support for open decisions as well like this or ones that were sent by the agent after a turn or something").
 *
 * A coding tool's questions with lettered choices are read by ask-parse.ts and Friday's own agents ask with ask_human; this is
 * the rest: a section headed "Decision for you" with a recommendation and "the choice is whether to X, or to Y", a closing
 * "Should I …?", "Option A / Option B". Read off the agent's last message when its turn ends, in the projection, so every
 * window and the sidebar's count agree; cheap and deterministic, no model.
 *
 * Meant to say nothing far more often than not: only the end of the message counts, code and quotes are never read, and the
 * questions agents end on out of habit ("Let me know if you have questions", "Want me to go deeper on any of these?") are not
 * decisions.
 */
export interface DecisionOption {
  /** What the button says. */
  label: string;
  /** What the agent said the choice means, after its label ("**Patch forward** — adds a migration…"), in full. */
  detail?: string;
  /** What pressing it sends to the agent. */
  send: string;
}

export interface OpenDecision {
  /** The question, or the decision's first sentence, in full (the dock wraps it; only a runaway paragraph is cut). */
  title: string;
  /** The other questions asked with it, each in full and in order: one answer covers them all. */
  more?: string[];
  /** The agent's own pick, in its words, when it said one. */
  recommend?: string;
  options: DecisionOption[];
  /** The option the recommendation names, by label. */
  recommended?: string;
}

// Room for every word: cut at 120, then 280, it read as text running off (Arun, 2026-12-02: "the text is getting off"; 2026-12-05:
// "it is not covering everything that is being asked and text is being cutoff"). Only a runaway paragraph is cut.
const TITLE_MAX = 1200;
const RECOMMEND_MAX = 600;
const LABEL_MAX = 300;

/** Bold, italics, code ticks, links and heading marks gone: the dock shows plain words. */
const plain = (s: string): string =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,:;!?]|$)/g, "$1$2")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/\s+/g, " ")
    .trim();

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * A heading or label that hands a decision to the person: "## Decision for you", "**Your call:** …", "Needs your input",
 * "Question for you", "Before I continue". What follows it on the same line, after a colon, is part of the decision.
 */
const HEAD =
  /^\s*(?:#{1,6}\s+|[-*+]\s+)?(?:\*\*|__)?\s*(?:(?:an?\s+|one\s+|the\s+|open\s+)?decisions?\s+(?:for\s+you|needed|for\s+(?:arun|the\s+(?:user|person|team)))|(?:a\s+|one\s+)?decision\s+(?:to\s+make|on\s+your\s+side)|your\s+(?:call|decision|input|choice)(?:\s+needed)?|(?:this\s+)?needs?\s+(?:your|a)\s+(?:decision|input|call|answer|choice|go-ahead|sign-off)|(?:open\s+|one\s+)?questions?\s+for\s+you|(?:a\s+few\s+|some\s+|two\s+|three\s+|open\s+)?questions?\s+before\s+I\s+(?:continue|go\s+on|proceed|start|push|ship|merge|go\s+further)|before\s+I\s+(?:continue|go\s+on|proceed|go\s+further)|over\s+to\s+you|waiting\s+on\s+you|for\s+you\s+to\s+decide)\b\s*(?:\*\*|__)?\s*([:.—–-])?\s*(?:\*\*|__)?\s*(.*)$/i;

/** The questions agents end on by habit, which decide nothing. */
const HABIT =
  /\b(?:any\s+(?:other\s+)?questions|(?:does|did)\s+(?:that|this)\s+(?:make\s+sense|help|work\s+for\s+you)|make\s+sense|anything\s+else|(?:go|dig)\s+deeper|more\s+detail|elaborate|explain\s+(?:more|further|any)|walk\s+you\s+through|help\s+with\s+anything|questions\s+about\s+(?:this|that|it|any)|sound\s+good|look\s+good|clear\s+enough|(?:is|was)\s+(?:that|this)\s+(?:what\s+you|helpful|clear))\b/i;

/** A question put to the person about what happens next: asked of them, about the work. */
const DIRECT = /^(?:so,?\s+|and\s+|then,?\s+|now,?\s+)?(?:should\s+(?:i|we)|shall\s+(?:i|we)|do\s+you\s+want|would\s+you\s+(?:like|prefer|rather)|(?:do\s+you\s+)?want\s+me\s+to|which\b|what\s+(?:would|do)\s+you\s+(?:prefer|want|like)|how\s+(?:would|do)\s+you\s+want|can\s+i\s+(?:go\s+ahead|proceed|merge|push|ship|deploy|delete|remove)|(?:is\s+it\s+)?ok(?:ay)?\s+(?:to|if\s+i)|are\s+you\s+ok(?:ay)?\s+with|may\s+i|go\s+ahead\s+with|keep\b|ship\b|merge\b)/i;

/** A yes or no question: offered as Yes and No. */
const YES_NO = /^(?:so,?\s+|and\s+|then,?\s+|now,?\s+)?(?:should\s+(?:i|we)|shall\s+(?:i|we)|do\s+you\s+want\s+me\s+to|(?:do\s+you\s+)?want\s+me\s+to|can\s+i|(?:is\s+it\s+)?ok(?:ay)?\s+(?:to|if\s+i)|are\s+you\s+ok(?:ay)?\s+with|may\s+i|go\s+ahead\s+with)\b/i;

const RECOMMEND =
  /\b(?:i(?:'d|’d|\s+would)?\s+(?:strongly\s+)?recommend(?:ed)?|my\s+recommendation(?:\s+is)?|my\s+(?:pick|vote|suggestion)(?:\s+is)?|i(?:'d|’d|\s+would)\s+(?:go\s+with|suggest|pick|lean\s+(?:toward|towards))|i\s+(?:suggest|lean\s+(?:toward|towards))|recommended?:|recommendation:)\s*:?\s*/i;

/** "whether to X, or to Y", "whether X or Y". */
const WHETHER = /\bwhether\s+(.+?)(?:,\s*|\s+)or\s+(?:whether\s+)?(.+?)\s*[.?!]?$/i;

/** Sentences, roughly: a stop, a question mark or an exclamation, then a space. Decimal points and "e.g." survive. */
function sentences(text: string): string[] {
  return text
    .replace(/\b(e\.g|i\.e|etc|vs)\./gi, "$1․")
    .split(/(?<=[.?!])["”’)]?\s+(?=[A-Z0-9"“(*_`])/)
    .map((s) => s.replace(/․/g, ".").trim())
    .filter(Boolean);
}

/** A question mark the writer means, not one inside quotes ("They asked "why not Redis?"") or a URL. */
const asks = (s: string): boolean => /\?\W*$/.test(s.replace(/["“][^"”]*["”]/g, "").replace(/'[^']*\?'/g, "").replace(/https?:\S+/g, "").trim());

/** The text a person reads: no code blocks, no quoted lines, no tables, no HTML comments. */
function readable(text: string): string[] {
  const parts = text.replace(/<!--[\s\S]*?-->/g, "").split(/^\s*(?:```|~~~).*$/m);
  // An unclosed fence: everything after it is code.
  const kept = parts.filter((_, i) => i % 2 === 0).join("\n\u0000\n");
  return kept.split("\n").map((l) => (/^\s*(?:>|\|)/.test(l) ? "\u0000" : l));
}

/** List items: "- …", "* …", "1. …", "a) …", "**Option A** — …", "Option B: …". */
const ITEM = /^\s*(?:[-*+•]\s+|\d{1,2}[.)]\s+|\(?[A-Ha-h][.)]\s+)(.*\S)\s*$/;
const OPTION_LINE = /^\s*(?:[-*+•]\s+)?(?:\*\*|__)?\s*option\s+([A-H1-8])\b\s*(?:\*\*|__)?\s*[:.)—–-]*\s*(?:\*\*|__)?\s*(.*\S)?\s*$/i;

type Listed = { label: string; detail?: string };

/** A listed choice's label and what it means: "**Label** — why", "Label — why", "Label: why", "Label (why)". */
function optionParts(raw: string): Listed {
  const t = raw.trim();
  const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*(.*)$/.exec(t);
  let cut: string;
  let rest: string;
  if (bold) [cut, rest] = [bold[1]!, bold[2]!];
  else {
    const m = /\s+(?:—|–|--|-)\s+|:\s+|\s+(?=\()/.exec(t);
    [cut, rest] = m ? [t.slice(0, m.index), t.slice(m.index + m[0].length)] : [t, ""];
  }
  const t2 = plain(cut).replace(/[.;,:]$/, "");
  const label = clip(t2 ? t2[0]!.toUpperCase() + t2.slice(1) : t2, LABEL_MAX);
  const detail = plain(rest.replace(/^\s*(?:—|–|--|-|:)\s*/, ""));
  return detail ? { label, detail } : { label };
}

/** Options listed in these lines: two to six, of one kind (Option A/B lines, or list items). */
function listedOptions(lines: string[]): Listed[] {
  const opts: Listed[] = [];
  for (const l of lines) {
    const o = OPTION_LINE.exec(l);
    if (o) opts.push(o[2] ? optionParts(o[2]) : { label: `Option ${o[1]!.toUpperCase()}` });
  }
  if (opts.length >= 2) return opts.slice(0, 6);
  // List items in one run: a list broken by prose is not one set of choices.
  let run: Listed[] = [];
  let best: Listed[] = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    const m = ITEM.exec(l);
    if (m) run.push(optionParts(m[1]!));
    else if (/^\s{2,}\S/.test(l) && run.length) continue;
    else {
      if (run.length >= 2) best = run;
      run = [];
    }
  }
  if (run.length >= 2) best = run;
  return best.length >= 2 && best.length <= 6 && best.every((o) => o.label.length > 0) ? best : [];
}

/** "Postgres or SQLite?", "ship it now, or wait for the tests?": two short sides of one question. */
function eitherOr(q: string): string[] {
  const w = WHETHER.exec(q);
  if (w) return [w[1]!, w[2]!].map((s) => sideOf(s));
  const body = plain(q)
    .replace(/\?\W*$/, "")
    .replace(DIRECT, "")
    .replace(/^\s*(?:should|shall|do|does|would|will|can|could|is|are)\s+/i, "")
    .replace(/^\s*(?:i|we|you)\s+/i, "");
  const m = /^(.+?)(?:,\s*|\s+)or\s+(.+)$/i.exec(body);
  if (!m || /\bor\s+not$/i.test(body)) return [];
  const [a, b] = [sideOf(m[1]!), sideOf(m[2]!)];
  if (!a || !b || a.split(/\s+/).length > 10 || b.split(/\s+/).length > 10) return [];
  return [a, b];
}
const sideOf = (s: string): string => {
  const t = plain(s).replace(/^(?:to|we|i|you)\s+/i, "").replace(/[.?!,;]+$/, "").trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
};

/** The option the recommendation names: the one sharing the most words with it, when one clearly does. */
function pickOf(recommend: string, options: string[]): string | undefined {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9][a-z0-9.+#-]{2,}/g) ?? []);
  const rec = words(recommend);
  const STOP = new Set(["the", "and", "for", "with", "that", "this", "option", "keep", "use", "now", "then", "because", "would", "should", "it's", "its"]);
  const scored = options.map((o) => ({ o, n: [...words(o)].filter((w) => !STOP.has(w) && rec.has(w)).length }));
  // "Option B", said in the recommendation.
  const lettered = /\boption\s+([A-H1-8])\b/i.exec(recommend);
  if (lettered) {
    const i = /\d/.test(lettered[1]!) ? Number(lettered[1]) - 1 : lettered[1]!.toUpperCase().charCodeAt(0) - 65;
    if (options[i]) return options[i];
  }
  const top = [...scored].sort((a, b) => b.n - a.n);
  return top[0] && top[0].n > 0 && top[0].n > (top[1]?.n ?? 0) ? top[0].o : undefined;
}

function recommendIn(text: string): string | undefined {
  for (const s of sentences(text)) {
    const m = RECOMMEND.exec(s);
    if (!m) continue;
    const said = plain(s.slice(m.index));
    return clip(said[0]!.toUpperCase() + said.slice(1), RECOMMEND_MAX);
  }
  return undefined;
}

function decision(title: string, body: string, listed: Listed[], more: string[] = [], recommend?: string): OpenDecision {
  // Several questions at once: one answer covers them, so no Yes and No or either-or guessed from the first alone.
  let options = listed;
  if (!options.length && !more.length) options = eitherOr(title).map((label) => ({ label }));
  const yesNo = !options.length && !more.length && asks(title) && YES_NO.test(title);
  const opts: DecisionOption[] = yesNo
    ? [{ label: "Yes", send: "Yes, go ahead." }, { label: "No", send: "No, don't." }]
    : options.map((o) => ({ label: o.label, send: `Go with: ${o.label}`, ...(o.detail ? { detail: o.detail } : {}) }));
  const rec = recommend ?? recommendIn(body);
  const recommended = rec && !yesNo ? pickOf(rec, options.map((o) => o.label)) : undefined;
  let t = plain(title);
  const whether = /^(?:so,?\s+)?(?:the\s+(?:choice|decision|question|call)\s+(?:here\s+)?is\s+|it(?:'s|’s|\s+is)\s+)whether\s+(.+)$/i.exec(t);
  if (whether) t = `Whether ${whether[1]}`;
  t = t ? t[0]!.toUpperCase() + t.slice(1) : t;
  const rest = more.map((m) => clip(plain(m), TITLE_MAX)).filter(Boolean);
  return { title: clip(t, TITLE_MAX), ...(rest.length ? { more: rest } : {}), ...(rec ? { recommend: rec } : {}), options: opts, ...(recommended ? { recommended } : {}) };
}

/** The open decision a message ends on, or null. */
export function openDecisionIn(text: string): OpenDecision | null {
  if (!text || !text.trim()) return null;
  const lines = readable(text);

  // 1. A section or label handing a decision over: the last one in the message.
  let at = -1;
  let rest = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = HEAD.exec(lines[i]!);
    // A heading or label, not a sentence that happens to start the same: short, or marked as a heading, or followed by a colon.
    if (m && (/^\s*(?:#{1,6}\s|\*\*|__)/.test(lines[i]!) || !!m[1] || !m[2])) {
      at = i;
      rest = m[2] ?? "";
      break;
    }
  }
  if (at >= 0) {
    // The section: to the next heading, or the end.
    const tail: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (/^\s*#{1,6}\s/.test(l) || l === "\u0000") break;
      tail.push(l);
    }
    const body = [rest, ...tail].join("\n").trim();
    const prose = [rest, ...tail.filter((l) => !ITEM.test(l) && !OPTION_LINE.test(l))].join(" ").replace(/\s+/g, " ").trim();
    if (!plain(body)) return null;
    const ss = sentences(prose).filter((s) => !RECOMMEND.test(s));
    const qs = ss.filter((s) => asks(s) && !HABIT.test(s));
    const q = qs[0];
    const whether = ss.find((s) => /\bwhether\b/i.test(s));
    // A list item's own words, without its marker: "- Whether to merge…" read as "Whether to merge…" (Arun, 2026-12-02).
    const itemOf = (l: string) => plain(ITEM.exec(l)?.[1] ?? l);
    const items = tail.filter((l) => ITEM.test(l)).map(itemOf);
    // A list of questions or long points under the heading is several decisions, not choices for one: no option buttons, each
    // a sentence; the first is the title when the prose asks nothing ("Whether to merge…", "The new order you want, if it differs").
    // Option lines are choices, and a choice's explanation after its dash doesn't make it a question: only its label is weighed.
    const options = tail.some((l) => OPTION_LINE.test(l));
    const several = !options && items.length >= 2 && items.filter((o) => /^(?:whether|if|which|what|how|should|do|does|can|the)\b/i.test(o) || /\?$/.test(o) || optionParts(o).label.split(/\s+/).length > 12).length * 2 >= items.length;
    const title = q ?? whether ?? (several ? items[0] : undefined) ?? ss[0] ?? itemOf(tail.find((l) => l.trim()) ?? "");
    const listed = several ? [] : listedOptions(tail);
    // Everything else it asks: the prose's other questions, and every question in a list of them.
    const more = [...qs.slice(1), ...(several ? items.filter((i) => i !== title) : [])];
    return title ? decision(title, prose, listed.length ? listed : whether && !several && !more.length ? eitherOr(whether).map((label) => ({ label })) : [], more) : null;
  }

  // 2. Otherwise the end of the message: its last paragraph, with any list under it.
  const paras: string[][] = [];
  let cur: string[] = [];
  for (const l of lines) {
    if (!l.trim() || l === "\u0000") {
      if (cur.length) paras.push(cur);
      cur = l === "\u0000" ? ["\u0000"] : [];
      if (l === "\u0000") (paras.push(cur), (cur = []));
      continue;
    }
    cur.push(l);
  }
  if (cur.length) paras.push(cur);
  // Habit lines after the decision ("Let me know!", "Happy to adjust.") don't end it.
  while (paras.length && paras.at(-1)!.length === 1 && /^\s*(?:let\s+me\s+know|happy\s+to|i(?:'m|\s+am)\s+happy|thanks|cheers|either\s+way)\b/i.test(paras.at(-1)![0]!) && !asks(paras.at(-1)![0]!)) paras.pop();
  const last = paras.at(-1);
  if (!last || last[0] === "\u0000") return null;
  // A list as the last thing: its question is the line (or paragraph) over it.
  const listed = listedOptions(last);
  let prose = last.filter((l) => !ITEM.test(l) && !OPTION_LINE.test(l) && !/^\s{2,}\S/.test(l));
  let listedHere = listed;
  if (!prose.length && paras.length > 1 && listed.length) prose = paras.at(-2)!;
  else if (!listed.length && paras.length > 1 && last.every((l) => ITEM.test(l) || OPTION_LINE.test(l))) return null;
  // Options in the paragraph before, the question after: "Option A: … / Option B: … \n\n Which do you prefer?".
  if (!listedHere.length && paras.length > 1) {
    const before = listedOptions(paras.at(-2)!);
    if (before.length) listedHere = before;
  }
  const text2 = prose.map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+)/, "")).join(" ").replace(/\s+/g, " ").trim();
  const ss = sentences(text2);
  const q = ss.at(-1);
  if (!q || !asks(q) || HABIT.test(q)) return null;
  // Every question it ends on, not only the last: "Should I squash them? And do you want a draft PR?".
  let from = ss.length - 1;
  while (from > 0 && asks(ss[from - 1]!) && !HABIT.test(ss[from - 1]!)) from--;
  const qs = ss.slice(from);
  // Inline lettered choices are ask-parse's: "Which next? A) … B) …" is a question card already.
  if (qs.some((x) => parseChoices(x).options.length >= 2)) return null;
  // Each as it is put, without a lead-in ("Two things before I push: should I…").
  const saids = qs.map((x) => plain(x).replace(/^[^:?]{1,60}:\s+(?=\S)/, ""));
  // Put to another agent by name ("@Kit, should I take the tests?"): theirs to answer, not the person's.
  if (saids.some((x) => /(?:^|\s)@[\w-]/.test(x))) return null;
  const directedOne = (x: string) => DIRECT.test(x) || /\b(?:you|your)\b/i.test(x) || /\bwhether\b/i.test(x);
  // Asked of the person, about the work, with something to choose: a yes or no on going on, either-or, or listed options.
  if (!saids.some(directedOne)) return null;
  const choosing = (x: string) => YES_NO.test(x) || eitherOr(x).length > 0 || /^(?:so,?\s+|and\s+)?(?:which|what\s+(?:would|do)\s+you\s+(?:prefer|want)|how\s+(?:would|do)\s+you\s+want|would\s+you\s+(?:prefer|rather))\b/i.test(x) || (qs.length > 1 && /^(?:and\s+|also,?\s+)?(?:do|would)\s+you\s+want\b/i.test(x));
  if (!listedHere.length && !saids.some(choosing)) return null;
  return decision(qs[0]!, paras.slice(-2).flat().join(" "), listedHere, qs.slice(1));
}

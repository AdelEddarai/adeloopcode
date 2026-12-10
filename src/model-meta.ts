/**
 * What the model menu says about each model on its row (the refined design, Arun 2026-12-06: "more details and proper layout"):
 * how hard it is on your limit as three bars, and how much it can hold in mind. Context sizes as the makers give them (December
 * 2026); a model not listed shows neither, never a guess dressed as a fact.
 */
export interface ModelMeta {
  /** 1 light, 2 medium, 3 heavy on your limit; 0 not known (Smart, a tool's own default, somebody's own model). */
  strength: 0 | 1 | 2 | 3;
  /** "1M", "400k"; "varies" for Smart routing; "" when not known. */
  ctx: string;
}

const META: Record<string, ModelMeta> = {
  auto: { strength: 0, ctx: "varies" },
  // Claude Code, by alias and by full name.
  fable: { strength: 3, ctx: "1M" },
  opus: { strength: 3, ctx: "1M" },
  sonnet: { strength: 2, ctx: "1M" },
  haiku: { strength: 1, ctx: "200k" },
  "claude-fable-5-1": { strength: 3, ctx: "1M" },
  "claude-fable-5": { strength: 3, ctx: "1M" },
  "claude-opus-5": { strength: 3, ctx: "1M" },
  "claude-opus-4-8": { strength: 3, ctx: "1M" },
  "claude-opus-4-7": { strength: 3, ctx: "1M" },
  "claude-opus-4-6": { strength: 3, ctx: "200k" },
  "claude-sonnet-5": { strength: 2, ctx: "1M" },
  "claude-sonnet-4-6": { strength: 2, ctx: "200k" },
  "claude-haiku-4-5": { strength: 1, ctx: "200k" },
  // Codex.
  "gpt-6.2-astra": { strength: 3, ctx: "400k" },
  "gpt-6.2-sol": { strength: 2, ctx: "400k" },
  "gpt-6.1-terra": { strength: 2, ctx: "400k" },
  "gpt-6-luna": { strength: 1, ctx: "400k" },
  "gpt-6.1-sol": { strength: 2, ctx: "400k" },
  "gpt-6-astra": { strength: 3, ctx: "400k" },
  "gpt-6-sol": { strength: 2, ctx: "400k" },
  "gpt-5.6-sol": { strength: 2, ctx: "400k" },
  "gpt-5.6-terra": { strength: 2, ctx: "400k" },
  "gpt-5.6-luna": { strength: 1, ctx: "400k" },
};

/** A model's row facts: from the table, else its strength guessed from its line (Smartest and Deep heavy, Fast light). */
export function modelMeta(id: string, blurb = ""): ModelMeta {
  const known = META[id];
  if (known) return known;
  if (!blurb || blurb === id) return { strength: 0, ctx: "" };
  if (/most capable|longest, hardest|smartest|frontier|strongest|ultra/i.test(blurb)) return { strength: 3, ctx: "" };
  if (/fast|light|quick|cheap|simple|affordable/i.test(blurb)) return { strength: 1, ctx: "" };
  if (/everyday|balanced|good pace|default|general|workhorse/i.test(blurb)) return { strength: 2, ctx: "" };
  return { strength: 0, ctx: "" };
}

/** The tool's own name for a model, as its row's mono column shows it: Claude Code's full names without "claude-". */
export const toolName = (id: string): string => id.replace(/^claude-/, "");

/** How the bars read in words, for a tooltip and a screen reader. */
export const LIMIT_WORDS = ["", "light on your limit", "moderate on your limit", "heavy on your limit"] as const;

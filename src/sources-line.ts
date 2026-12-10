/**
 * The line a crew mate ends a reply with when it used what it was given to read (mate-knowledge.ts knowledgeNote): "Sources: Brand
 * guide; tryfridaywork.com". The chat draws it as small chips under the message and hides the line itself (Arun, 2026-11-30: "next
 * is other stuff to truly enhance capabilities of these crew mates as well like we did with artifacts"). Shared by the server's
 * tests and the client, so it stays free of either's imports.
 */

/** At most this many chips under one reply: a line listing more is still hidden, its first few shown. */
export const MAX_SOURCE_CHIPS = 8;

const LINE = /^\s*(?:[*_]{1,2})?sources?(?:[*_]{1,2})?\s*:(?:[*_]{1,2})?\s*(.+?)\s*$/i;

/**
 * A reply split into its words and the sources its last line names. Only the last line that isn't blank counts, so a reply that
 * talks about "Sources:" mid-way keeps its words. Titles are split on ";" (titles have commas), trimmed of quotes and backticks.
 */
export function sourcesOf(text: string): { body: string; sources: string[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = lines.length - 1;
  while (i >= 0 && !lines[i]!.trim()) i--;
  if (i < 0) return { body: text, sources: [] };
  const m = LINE.exec(lines[i]!);
  if (!m) return { body: text, sources: [] };
  const seen = new Set<string>();
  const sources = m[1]!
    .split(";")
    .map((s) => s.trim().replace(/^[`"'“”*_]+|[`"'“”*_.]+$/g, "").trim().slice(0, 80))
    .filter((s) => s && !seen.has(s.toLowerCase()) && (seen.add(s.toLowerCase()), true))
    .slice(0, MAX_SOURCE_CHIPS);
  if (!sources.length) return { body: text, sources: [] };
  return { body: lines.slice(0, i).join("\n").trimEnd(), sources };
}

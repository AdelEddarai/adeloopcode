/**
 * A question or edit asked of a mate from Work carries a line for the mate (app.ts, act "ask"): which artifact, the passage, and
 * how to answer. The chat shows the person's own words, with only which artifact and passage under them, never that line.
 */
export function workAskOf(text: string): { text: string; title: string; quote: string } | null {
  const m = /\n\n\[In "([^"\n]{1,200})" in Work(?:, about: "([\s\S]{0,700}?)")?\. Read it, then change it with edit_artifact or answer with note_artifact(?: \(reply: [\w-]+\))?\.\]\s*$/.exec(text);
  return m ? { text: text.slice(0, m.index).trim(), title: m[1]!, quote: m[2] ?? "" } : null;
}

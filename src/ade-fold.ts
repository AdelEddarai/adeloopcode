/**
 * Consecutive reads and searches folded into one readable line (ADE redesign, frame 1): "Looked at how the cart is totalled · cart.ts ·
 * tax.ts · 4 more". Its own small module, since the turn's tool group (client/run-line.tsx) loads with the session screen.
 */
const base = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? p;
const dirOf = (p: string) => p.replace(/\\/g, "/").split("/").slice(0, -1).join("/");

export type ReadKind = "read" | "search";
export interface FoldItem<T> {
  kind: "one" | "reads";
  /** "one": the step itself. */
  step?: T;
  /** "reads": its steps, its title in words, and the files it looked at. */
  steps?: T[];
  title?: string;
  files?: string[];
  more?: number;
}

/** What a stretch of reading was for, from what the agent thought before it: "how plans are priced". */
export function topicOf(thought: string): string {
  const t = thought.replace(/\s+/g, " ");
  const m = /\b(?:look(?:ing)? (?:at|into|over)|check(?:ing)?|read(?:ing)?|find(?:ing)? out|see(?:ing)?|understand(?:ing)?|figure out|learn(?:ing)?)\s+((?:how|what|where|which|why|whether)\s+[^.?!\n;:]{3,64})/i.exec(t);
  if (!m) return "";
  return m[1]!.replace(/\s+(?:first|now|here|so|and then|before).*$/i, "").replace(/[,\s]+$/, "").trim();
}

/**
 * Consecutive reads and searches as one line ("Looked at how the cart is totalled · cart.ts · tax.ts · 4 more"), everything else as
 * itself. Two or more in a row fold; one alone stays a step. `kindOf` says which steps are reads or searches; `fileOf` the file a read
 * read; `thoughtOf` what the agent thought before the step, for the topic.
 */
export function foldReads<T>(steps: readonly T[], kindOf: (s: T) => ReadKind | null, fileOf: (s: T) => string, thoughtOf: (s: T) => string = () => "", shown = 2): FoldItem<T>[] {
  const out: FoldItem<T>[] = [];
  let run: T[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const files = [...new Set(run.map(fileOf).filter(Boolean).map(base))];
      const topic = topicOf(thoughtOf(run[0]!));
      const searched = run.every((s) => kindOf(s) === "search");
      const dirs = [...new Set(run.map(fileOf).filter(Boolean).map(dirOf).filter(Boolean))];
      const title = topic ? `Looked at ${topic}` : searched ? "Searched the code" : dirs.length === 1 ? `Looked at ${dirs[0]}` : `Looked at ${files.length || run.length} file${(files.length || run.length) === 1 ? "" : "s"}`;
      out.push({ kind: "reads", steps: run, title, files: files.slice(0, shown), more: Math.max(0, files.length - shown) });
    } else for (const s of run) out.push({ kind: "one", step: s });
    run = [];
  };
  for (const s of steps) {
    if (kindOf(s)) run.push(s);
    else flush(), out.push({ kind: "one", step: s });
  }
  flush();
  return out;
}

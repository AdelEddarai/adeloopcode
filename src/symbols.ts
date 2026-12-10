/**
 * Where a name is defined and used in a folder, for going to a definition from Friday's own file and diff views (Arun,
 * 2026-11-30: "code navigation", mock 4 in Friday Work HQ/product/designs/2026-11-30-sessions-plus). Found by searching the folder
 * (the runner's own search, with its filters for keys and .env values) and reading each line: no language server, so it works in
 * any language and needs nothing installed. The IDE keeps its full language features.
 */

export interface SymbolHit {
  path: string;
  line: number;
  text: string;
}

export interface SymbolHits {
  name: string;
  defs: SymbolHit[];
  uses: SymbolHit[];
  /** The search stopped at its limit: there may be more uses than shown. */
  more?: true;
}

/** A name worth looking up: an identifier, as most languages spell one. */
export const SYMBOL = /^[A-Za-z_$][\w$]{0,79}$/;

const esc = (s: string) => s.replace(/[$]/g, "\\$&");

/**
 * Whether a line defines `name`, by the shapes definitions take across the common languages: a declaration keyword before it
 * (function, class, def, fn, func, struct, enum, interface, type, trait, const/let/var/val), an assignment of a function or value to
 * it at the start of a statement, a method in a class body (`name(…) {`), or an object or dict key followed by a function.
 */
export function definesName(text: string, name: string): boolean {
  const n = esc(name);
  const keyword = new RegExp(
    String.raw`(^|[\s(])(export\s+)?(default\s+)?(public\s+|private\s+|protected\s+|static\s+|async\s+|pub(\([\w:]+\))?\s+|override\s+|abstract\s+|final\s+|inline\s+|suspend\s+)*` +
      String.raw`(function\*?|class|def|fn|func|struct|enum|interface|type|trait|module|object|protocol|record|union|macro_rules!|const|let|var|val|alias)\s+(\([^)]*\)\s*)?${n}\b`,
  );
  if (keyword.test(text)) return true;
  // Go's methods: func (r *T) Name(
  if (new RegExp(String.raw`^\s*func\s*\([^)]*\)\s*${n}\s*[(\[]`).test(text)) return true;
  // name = function / arrow / lambda, at the start of a statement (not a use inside an expression).
  if (new RegExp(String.raw`^\s*(export\s+)?(module\.)?(exports\.)?${n}\s*(:[^=]+)?=\s*(async\s+)?(function\b|\(|[\w$]+\s*=>|lambda\b)`).test(text)) return true;
  // A method in a class body: name(…) { or name(…): T {, not a call (no ; and not after a dot or keyword).
  if (new RegExp(String.raw`^\s*(async\s+|static\s+|get\s+|set\s+|public\s+|private\s+|protected\s+)*${n}\s*(<[^>]*>)?\s*\([^;]*\)\s*(:\s*[^={;]+)?\s*\{\s*$`).test(text) && !/^\s*(if|for|while|switch|catch|return)\b/.test(text)) return true;
  // An object key holding a function: name: function / name: (…) => / name(…) { in an object literal.
  if (new RegExp(String.raw`^\s*["']?${n}["']?\s*:\s*(async\s+)?(function\b|\([^)]*\)\s*=>)`).test(text)) return true;
  return false;
}

/** The runner's search answer ("N matches for…" and one `path:line: text` a line) as hits on `name` as a whole word. */
export function symbolHits(searchOutput: string, name: string, from = ""): SymbolHits {
  const word = new RegExp(String.raw`(^|[^\w$])${esc(name)}([^\w$]|$)`);
  const defs: SymbolHit[] = [];
  const uses: SymbolHit[] = [];
  for (const l of searchOutput.split("\n")) {
    const m = /^(.+?):(\d+): (.*)$/.exec(l);
    if (!m || !word.test(m[3]!)) continue;
    const hit = { path: m[1]!, line: Number(m[2]), text: m[3]!.slice(0, 200) };
    (definesName(hit.text, name) ? defs : uses).push(hit);
  }
  // The file it was asked from first, then the rest in the folder's order; a definition there is the likeliest one meant.
  const first = (a: SymbolHit, b: SymbolHit) => Number(b.path === from) - Number(a.path === from);
  defs.sort(first);
  return { name, defs: defs.slice(0, 20), uses: uses.slice(0, 60), ...(/\[stopped at \d+ matches\]/.test(searchOutput) ? { more: true as const } : {}) };
}

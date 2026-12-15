/**
 * The notebook model (NotebookPanel.tsx): an .ipynb parsed into cells a person and an agent both work on, and the
 * cell-by-cell source diff that shows what the agent changed since the notebook was last seen whole.
 *
 * Pure and dependency-free, like the whiteboard's geometry: nbformat in, nbformat out, unknown fields on a cell or the
 * document carried through untouched so a round trip never loses what another tool wrote there (metadata, attachments,
 * cell tags). Sources normalise to one string here; they go back as line arrays, the nbformat convention.
 */

export interface NbOutput {
  output_type?: string;
  name?: string;
  text?: string | string[];
  ename?: string;
  evalue?: string;
  traceback?: string[];
  data?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  execution_count?: number | null;
  [key: string]: unknown;
}

export interface NbCell {
  /** nbformat 4.5 cell id, when the file has one. The diff matches on it first. */
  id?: string;
  cell_type: "code" | "markdown" | "raw";
  source: string;
  metadata: Record<string, unknown>;
  execution_count?: number | null;
  outputs?: NbOutput[];
  /** Everything else the cell carried, kept verbatim for the way back out. */
  extra: Record<string, unknown>;
}

export interface NbDoc {
  cells: NbCell[];
  metadata: Record<string, unknown>;
  nbformat: number;
  nbformat_minor: number;
  /** Document-level fields beyond the four above, kept verbatim. */
  extra: Record<string, unknown>;
}

export const isNotebookPath = (path: string): boolean => /\.ipynb$/i.test(path);

const asLines = (v: unknown): string => (Array.isArray(v) ? v.map((x) => String(x)).join("") : typeof v === "string" ? v : "");

const toLines = (s: string): string[] => (s ? (s.match(/[^\n]*\n|[^\n]+$/g) ?? []) : []);

/** A document's kernel, as its metadata names it; python3 when it names none. */
export function kernelNameOf(doc: NbDoc): string {
  const k = (doc.metadata as { kernelspec?: { name?: unknown } }).kernelspec?.name;
  return typeof k === "string" && k ? k : "python3";
}

/** Parse notebook JSON text. Throws with the JSON error when it is not a notebook at all. */
export function parseNotebook(text: string): NbDoc {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.cells)) throw new Error("This file is not a notebook (no cells in it).");
  const { cells, metadata, nbformat, nbformat_minor, ...extra } = raw;
  return {
    cells: (cells as Record<string, unknown>[]).map((c) => {
      const { id, cell_type, source, metadata: cm, execution_count, outputs, ...rest } = c;
      return {
        ...(typeof id === "string" ? { id } : {}),
        cell_type: (cell_type === "markdown" || cell_type === "raw" ? cell_type : "code") as NbCell["cell_type"],
        source: asLines(source),
        metadata: (cm && typeof cm === "object" ? cm : {}) as Record<string, unknown>,
        ...(cell_type === "code" ? { execution_count: typeof execution_count === "number" ? execution_count : null, outputs: (Array.isArray(outputs) ? outputs : []) as NbOutput[] } : {}),
        extra: rest,
      };
    }),
    metadata: (metadata && typeof metadata === "object" ? metadata : {}) as Record<string, unknown>,
    nbformat: typeof nbformat === "number" ? nbformat : 4,
    nbformat_minor: typeof nbformat_minor === "number" ? nbformat_minor : 5,
    extra,
  };
}

/** The notebook text for `doc`: every field the model does not hold written back as it was read. */
export function serializeNotebook(doc: NbDoc): string {
  const out: Record<string, unknown> = {
    ...doc.extra,
    cells: doc.cells.map((c) => ({
      ...c.extra,
      ...(c.id ? { id: c.id } : {}),
      cell_type: c.cell_type,
      source: toLines(c.source),
      metadata: c.metadata,
      ...(c.cell_type === "code" ? { execution_count: c.execution_count ?? null, outputs: c.outputs ?? [] } : {}),
    })),
    metadata: doc.metadata,
    nbformat: doc.nbformat,
    nbformat_minor: doc.nbformat_minor,
  };
  return `${JSON.stringify(out, null, 1)}\n`;
}

/** A fresh notebook: one empty code cell, named for the kernel it will run on. */
export function newNotebook(kernel = "python3"): NbDoc {
  return {
    cells: [{ cell_type: "code", source: "", metadata: {}, execution_count: null, outputs: [], extra: {} }],
    metadata: { kernelspec: { display_name: "Python 3", language: "python", name: kernel }, language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: 5,
    extra: {},
  };
}

/** The cell's stable key for diffing and React lists: its id when it has one, else its place. */
export const cellKey = (cell: NbCell, index: number): string => cell.id ?? `idx:${index}`;

export type DiffRow = { kind: "same" | "add" | "del"; text: string };

/** Line diff of two sources: common head and tail taken as same, the middle by longest common subsequence. */
export function lineDiff(before: string, after: string): DiffRow[] {
  if (before === after) return after.split("\n").map((text) => ({ kind: "same" as const, text }));
  const a = before.split("\n");
  const b = after.split("\n");
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let aHi = a.length, bHi = b.length;
  while (aHi > lo && bHi > lo && a[aHi - 1] === b[bHi - 1]) {
    aHi--;
    bHi--;
  }
  const rows: DiffRow[] = a.slice(0, lo).map((text) => ({ kind: "same", text }));
  const ma = a.slice(lo, aHi);
  const mb = b.slice(lo, bHi);
  if (ma.length * mb.length > 60_000) {
    for (const text of ma) rows.push({ kind: "del", text });
    for (const text of mb) rows.push({ kind: "add", text });
  } else {
    // LCS over the differing middle.
    const dp: number[][] = Array.from({ length: ma.length + 1 }, () => new Array<number>(mb.length + 1).fill(0));
    for (let i = ma.length - 1; i >= 0; i--)
      for (let j = mb.length - 1; j >= 0; j--) dp[i]![j] = ma[i] === mb[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < ma.length && j < mb.length) {
      if (ma[i] === mb[j]) {
        rows.push({ kind: "same", text: ma[i]! });
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        rows.push({ kind: "del", text: ma[i]! });
        i++;
      } else {
        rows.push({ kind: "add", text: mb[j]! });
        j++;
      }
    }
    for (; i < ma.length; i++) rows.push({ kind: "del", text: ma[i]! });
    for (; j < mb.length; j++) rows.push({ kind: "add", text: mb[j]! });
  }
  for (let k = aHi; k < a.length; k++) rows.push({ kind: "same", text: a[k]! });
  return rows;
}

export type CellDiff =
  | { status: "same" }
  | { status: "changed"; rows: DiffRow[] }
  | { status: "added" };

/**
 * What changed between two readings of a notebook, cell by cell, aligned to `after`'s cells: matched by cell id
 * first (a moved cell is still itself), then by place. Only source counts — outputs changing is running, not editing.
 */
export function diffCells(before: NbCell[], after: NbCell[]): CellDiff[] {
  const byId = new Map<string, NbCell>();
  for (const c of before) if (c.id) byId.set(c.id, c);
  return after.map((cell, i) => {
    const prev = (cell.id ? byId.get(cell.id) : undefined) ?? before[i];
    if (!prev || (prev.id && cell.id && prev.id !== cell.id && before[i]?.id !== cell.id && !byId.has(cell.id))) {
      // No match by id and the cell at this place is a different cell that arrived: added here.
      if (!prev || (cell.id && !byId.has(cell.id) && prev.id !== cell.id)) return { status: "added" } as CellDiff;
    }
    if (!prev) return { status: "added" };
    if (prev.source === cell.source && prev.cell_type === cell.cell_type) return { status: "same" };
    return { status: "changed", rows: lineDiff(prev.source, cell.source) };
  });
}

/** ANSI colour escapes in kernel output: stripped for the panel's own flat colours. */
export const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

/** How the Jupyter MCP server (Datalayer, BSD-3) is launched for agents: uvx first, then Docker, then a pip install. */
export type McpLauncher = "uvx" | "docker" | "pip";

/** The launcher to offer, from what this machine has. Pure, so the choice is tested without a machine. */
export function chooseLauncher(has: { uvx: boolean; docker: boolean; pip: boolean }): McpLauncher | null {
  return has.uvx ? "uvx" : has.docker ? "docker" : has.pip ? "pip" : null;
}

/**
 * ACode's proxy in front of that server (runner/jupyter-proxy.ts, written to disk by the runner): it makes the
 * notebook open in ACode's JupyterLab tab the path of least resistance — the open notebook is its `default`, cell
 * tools accept it by path, basename or omission, and a `current_notebook` tool says which notebook is open. When
 * given, agents launch the proxy (node + script) and the proxy spawns the real launcher command behind `--`.
 */
export interface JupyterProxy {
  node: string;
  script: string;
}

/** The stdio command + env that hands a Jupyter server to agents over MCP, per launcher, through the proxy when given. */
export function jupyterMcpCommand(url: string, token: string, launcher: McpLauncher, proxy?: JupyterProxy): { command: string; args: string[]; env: Record<string, string> } {
  const env = { JUPYTER_URL: url, ...(token ? { JUPYTER_TOKEN: token } : {}), ALLOW_IMG_OUTPUT: "true" };
  const base =
    launcher === "uvx"
      ? { command: "uvx", args: ["jupyter-mcp-server@latest"] }
      : launcher === "docker"
        ? { command: "docker", args: ["run", "-i", "--rm", "-e", "JUPYTER_URL", "-e", "JUPYTER_TOKEN", "-e", "DOCUMENT_ID", "-e", "ALLOW_IMG_OUTPUT", "datalayer/jupyter-mcp-server:latest"] }
        : { command: "jupyter-mcp-server", args: [] as string[] };
  return proxy ? { command: proxy.node, args: [proxy.script, "--", base.command, ...base.args], env } : { ...base, env };
}

/** The cell tools that act on the active notebook (the proxy's rewriting and guidance apply to these). */
export const JUPYTER_CELL_TOOLS: readonly string[] = [
  "read_notebook",
  "read_cell",
  "insert_cell",
  "edit_cell_source",
  "overwrite_cell_source",
  "delete_cell",
  "move_cell",
  "clear_cell_output",
  "execute_cell",
  "insert_execute_code_cell",
  "restart_notebook",
];

const slashNorm = (p: unknown): string => String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "");

/**
 * Whether a notebook name or path an agent guessed is the notebook open in ACode (server-relative `openRel`):
 * "default", the path itself, a trailing slice of it, or its file name. The proxy rewrites these to "default";
 * pure here so the rule is tested without a server.
 */
export function jupyterOpenAlias(name: unknown, openRel: string): boolean {
  if (!openRel || typeof name !== "string" || !name) return false;
  if (name === "default") return true;
  const n = slashNorm(name);
  const open = slashNorm(openRel);
  return n === open || open.endsWith(`/${n}`) || n.split("/").pop() === open.split("/").pop();
}

/** The one line the proxy appends to the cell tools' descriptions while a notebook is open ("" when none is). */
export function jupyterToolsGuide(openRel: string): string {
  return openRel
    ? ` The notebook open in ACode's JupyterLab tab is "${slashNorm(openRel)}" and already active here as "default": omit notebook_name (or pass "default"). Call current_notebook to confirm which notebook is open.`
    : "";
}

const slashes = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "");
const foldDrive = (p: string): string => (/^[A-Za-z]:(?:$|\/)/.test(p) ? p.toLowerCase() : p);

/**
 * Where a project file sits inside a Jupyter server's root (the path JupyterLab's /lab/tree/ URL takes), or null
 * when the file is outside that root. Windows paths compare case-insensitively and either slash reads the same; a
 * server rooted at "/" or "C:/" covers every path on that volume. With no cwd the path is taken as already relative.
 */
export function jupyterRelativePath(rootDir: string | undefined, cwd: string | null | undefined, path: string): string | null {
  const rel = path.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!rootDir || !cwd) return rel;
  const abs = `${slashes(cwd)}/${rel}`;
  const root = slashes(rootDir);
  if (!root) return abs.replace(/^\/+/, "");
  const a = foldDrive(abs);
  const r = foldDrive(root);
  if (a === r) return "";
  if (!a.startsWith(`${r}/`)) return null;
  return abs.slice(root.length + 1);
}

/** The volume a path is on ("C:/" on Windows, "/" elsewhere): the widest root a managed server can use to cover it. */
export function jupyterVolumeRoot(path: string): string {
  const m = /^([A-Za-z]:)\//.exec(path.replace(/\\/g, "/"));
  return m ? `${m[1]}/` : "/";
}

/** The JupyterLab URL that opens one notebook in the real Jupyter UI, with the server's token when it has one. */
export function jupyterLabUrl(baseUrl: string, token: string, relPath: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const rel = relPath.replace(/\\/g, "/").replace(/^\/+/, "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `${base}/lab/tree/${rel}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

/** The settings plugin that decides JupyterLab's theme, and the built-in theme names ACode's dark/light map to. */
export const JUPYTER_THEMES_PLUGIN = "@jupyterlab/apputils-extension:themes";

export function jupyterThemeName(theme: "dark" | "light"): string {
  return theme === "dark" ? "JupyterLab Dark" : "JupyterLab Light";
}

/**
 * The themes settings with ACode's theme chosen: the server's current settings kept whole (font sizes, overrides),
 * the adaptive (follow-the-OS) switch off so ACode's choice is the one JupyterLab obeys, and `theme` set.
 */
export function mergeJupyterThemeSettings(current: Record<string, unknown>, themeName: string): Record<string, unknown> {
  return { ...current, theme: themeName, "adaptive-theme": false };
}

/**
 * The Marimo view of the same file: its editor opening one notebook (server-relative path), its server's access
 * token in the query as Marimo's own startup URL carries it. `/` is Marimo's edit page; a `file` query opens that
 * notebook directly.
 */
export function marimoEditUrl(baseUrl: string, token: string, relPath: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const rel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const q = new URLSearchParams();
  if (rel) q.set("file", rel);
  if (token) q.set("access_token", token);
  const s = q.toString();
  return `${base}/${s ? `?${s}` : ""}`;
}

/** Marimo's MCP endpoint (its code mode: list the open notebooks, run code in one's kernel), token included. */
export function marimoMcpUrl(baseUrl: string, token: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/mcp/server${token ? `?access_token=${encodeURIComponent(token)}` : ""}`;
}

/** Whether a Python file is a Marimo notebook (the marker Marimo itself rewrites on save), not a plain script. */
export function isMarimoNotebook(text: string): boolean {
  return /^\s*import\s+marimo\b/m.test(text) && /\bmarimo\.App\s*\(/.test(text);
}

/**
 * A new, empty Marimo notebook: Python cells as Marimo writes them, so its editor opens a real notebook and its
 * `app.run()` works from a terminal too.
 */
export function newMarimoNotebook(): string {
  return [
    "import marimo",
    "",
    "app = marimo.App()",
    "",
    "",
    "@app.cell",
    "def _():",
    "    import marimo as mo",
    "    return (mo,)",
    "",
    "",
    "@app.cell",
    "def _(mo):",
    '    mo.md("# Notebook")',
    "    return",
    "",
    "",
    'if __name__ == "__main__":',
    "    app.run()",
    "",
  ].join("\n");
}

/**
 * Marimo's config with ACode's theme set, everything else kept: the same file Marimo's own settings screen writes
 * (display width, runtime options) is edited in place — the `theme` line of `[display]` replaced or added, other
 * sections and comments untouched. ACode gives its managed server a config home of its own
 * (~/.acode/marimo-config), so this never overwrites the person's own Marimo settings; the server reads it on
 * every request, which is why a theme change needs no restart.
 */
/**
 * One `key = value` line set inside one `[section]` of a Marimo config, everything else kept: the shared shape
 * of the theme merge below and the auto-instantiate default. With `replace`, an existing line is rewritten in
 * place; without, an existing key (whatever its value — the person's own setting) wins and nothing changes.
 */
function mergeMarimoSectionKey(current: string, section: string, key: string, line: string, replace: boolean): string {
  const normalized = current.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\[([^\]]+)\]\s*$/.exec(lines[i]!);
    if (!m) continue;
    if (start >= 0) {
      end = i;
      break;
    }
    if (m[1]!.trim() === section) start = i;
  }
  if (start < 0) {
    const base = normalized.replace(/\s+$/, "");
    return `${base ? `${base}\n\n` : ""}[${section}]\n${line}\n`;
  }
  const keyRe = new RegExp(`^\\s*${key}\\s*=`);
  let replaced = false;
  for (let i = start + 1; i < end; i++) {
    if (keyRe.test(lines[i]!)) {
      if (!replace) return lines.join("\n").replace(/\n*$/, "\n");
      lines[i] = line;
      replaced = true;
      break;
    }
  }
  if (!replaced) {
    // Beside the section's own settings, not after its blank line: the file stays the shape Marimo writes.
    let at = end;
    while (at > start + 1 && lines[at - 1]!.trim() === "") at--;
    lines.splice(at, 0, line);
  }
  return lines.join("\n").replace(/\n*$/, "\n");
}

export function mergeMarimoThemeConfig(current: string, theme: "dark" | "light"): string {
  return mergeMarimoSectionKey(current, "display", "theme", `theme = "${theme}"`, true);
}

/**
 * ACode's managed Marimo runs a notebook's cells when the editor connects (`runtime.auto_instantiate`), unless
 * the config already says otherwise: a .py notebook stores no outputs, so without this the editor opens blank,
 * the agents' scratchpad reads an empty kernel, and edited cells show nothing until run by hand. With it,
 * opening shows results and agent reads see real state (verified live against Marimo 0.26.1). An explicit
 * `auto_instantiate = false` in the config is the person's choice and is kept.
 */
export function mergeMarimoAutoInstantiate(current: string): string {
  return mergeMarimoSectionKey(current, "runtime", "auto_instantiate", "auto_instantiate = true", false);
}

/**
 * ACode's managed default for agent edits: `watcher_on_save = "autorun"` — when the file changes outside the
 * editor (an agent saving the .py), affected cells run instead of only being marked stale (Marimo's documented
 * agent workflow, guides/editor_features/watching). Verified live against 0.26.1: the edited cell's stdout is
 * broadcast to the editor and its variables land in the kernel. An existing setting wins, as above; the key
 * exists since at least 0.25.2, so the runner only writes it where the installed Marimo is new enough.
 */
export function mergeMarimoWatcherOnSave(current: string): string {
  return mergeMarimoSectionKey(current, "runtime", "watcher_on_save", 'watcher_on_save = "autorun"', false);
}

/** A fresh config for a managed server's first start. */
export function marimoThemeConfig(theme: "dark" | "light"): string {
  return mergeMarimoThemeConfig("", theme);
}

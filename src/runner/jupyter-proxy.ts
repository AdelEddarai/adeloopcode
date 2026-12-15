/**
 * ACode's proxy in front of the agents' Jupyter MCP server (Datalayer's jupyter-mcp-server), written to disk by the
 * runner like acode-mcp.ts's shim: `node jupyter-mcp-proxy.mjs -- <launcher command...>`. Everything passes through
 * except what makes the notebook open in ACode's JupyterLab tab actually reachable by an agent:
 *
 * - Datalayer's cell tools act on the "currently activated" notebook, auto-connected as `default` from the
 *   DOCUMENT_ID env the runner maintains. An agent that guesses `notebook_name` as the path or file name (verified
 *   live: the natural guess) gets "not connected". The proxy rewrites those guesses — and read_notebook's required
 *   notebook_name when omitted — to `default`, and short-circuits use_notebook for the open path.
 * - It appends one guidance line to the cell tools' descriptions, relaxes read_notebook's schema, and adds a
 *   `current_notebook` tool answering which notebook is open, so an agent asked to work in Jupyter identifies the
 *   open notebook in one call instead of searching servers and folders.
 *
 * The alias and guide rules mirror notebook.ts (jupyterOpenAlias, jupyterToolsGuide, JUPYTER_CELL_TOOLS), which are
 * unit-tested; this script runs standalone under any node, so the few lines are duplicated here on purpose.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { acodeHome } from "../home-dir.js";

export const JUPYTER_PROXY = String.raw`// ACode's proxy in front of the Jupyter MCP server. Written by ACode's runner; safe to delete.
// Usage: node jupyter-mcp-proxy.mjs -- <server command> [args...]  (env carries JUPYTER_URL/JUPYTER_TOKEN/DOCUMENT_ID)
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const at = process.argv.indexOf("--");
const cmd = process.argv[at + 1];
const args = process.argv.slice(at + 2);
if (!cmd) { console.error("ACode Jupyter proxy: no server command after --"); process.exit(1); }
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
const OPEN = norm(process.env.DOCUMENT_ID || "");
const baseOf = (p) => norm(p).split("/").filter(Boolean).pop() || "";
const isOpenPath = (p) => !!OPEN && typeof p === "string" && !!p && (norm(p) === OPEN || OPEN.endsWith("/" + norm(p)) || baseOf(p) === baseOf(OPEN));
const isOpenName = (n) => n === "default" || isOpenPath(n);
const GUIDE = OPEN ? " The notebook open in ACode's JupyterLab tab is \"" + OPEN + "\" and already active here as \"default\": omit notebook_name (or pass \"default\"). Call current_notebook to confirm which notebook is open." : "";
const CELL_TOOLS = ["read_notebook", "read_cell", "insert_cell", "edit_cell_source", "overwrite_cell_source", "delete_cell", "move_cell", "clear_cell_output", "execute_cell", "insert_execute_code_cell", "restart_notebook"];

const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
child.on("error", (e) => { console.error("ACode Jupyter proxy: could not start " + cmd + ": " + e.message); process.exit(1); });
const pending = new Map();
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
const forward = (line) => child.stdin.write(line + "\n");
const answer = (id, text) => { pending.delete(String(id)); send({ jsonrpc: "2.0", id: id, result: { content: [{ type: "text", text: text }] } }); };

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let m = null;
  try { m = JSON.parse(line); } catch {}
  if (!m || typeof m !== "object" || !m.method) { forward(line); return; }
  if (m.id !== undefined && m.id !== null) pending.set(String(m.id), m.method);
  const params = m.params || {};
  if (m.method === "tools/call" && typeof params.name === "string") {
    const a = params.arguments || (params.arguments = {});
    if (params.name === "current_notebook") {
      answer(m.id, JSON.stringify(OPEN
        ? { notebook: OPEN, name: "default", note: "This is the notebook open in ACode's JupyterLab tab and the active notebook here. Omit notebook_name (or pass \"default\") for cell tools." }
        : { notebook: null, note: "No notebook is open in ACode right now. Call use_notebook with a notebook path on the Jupyter server, or open one in ACode's JupyterLab tab." }));
      return;
    }
    if (params.name === "use_notebook" && isOpenPath(a.notebook_path)) {
      answer(m.id, "Notebook '" + OPEN + "' is open in ACode's JupyterLab tab and already active here as 'default'. Omit notebook_name (or pass 'default') for cell tools such as read_notebook, insert_cell, edit_cell_source, delete_cell and execute_cell.");
      return;
    }
    if (CELL_TOOLS.indexOf(params.name) >= 0) {
      if (typeof a.notebook_name === "string" && isOpenName(a.notebook_name)) a.notebook_name = "default";
      else if (a.notebook_name === undefined && OPEN && params.name === "read_notebook") a.notebook_name = "default";
    }
    forward(JSON.stringify(m));
    return;
  }
  forward(line);
});

const out = createInterface({ input: child.stdout });
out.on("line", (line) => {
  if (!line.trim()) { process.stdout.write(line + "\n"); return; }
  let m = null;
  try { m = JSON.parse(line); } catch {}
  if (m && m.id !== undefined && m.id !== null && pending.get(String(m.id)) === "tools/list" && m.result && Array.isArray(m.result.tools)) {
    pending.delete(String(m.id));
    const tools = m.result.tools;
    for (const t of tools) {
      if (CELL_TOOLS.indexOf(t.name) >= 0 && GUIDE) t.description = String(t.description || "") + GUIDE;
      if (t.name === "read_notebook" && t.inputSchema) {
        if (Array.isArray(t.inputSchema.required)) t.inputSchema.required = t.inputSchema.required.filter((r) => r !== "notebook_name");
        const props = t.inputSchema.properties || (t.inputSchema.properties = {});
        const p = props.notebook_name || (props.notebook_name = {});
        p.description = String(p.description || "") + " Optional: defaults to the notebook open in ACode ('default').";
      }
    }
    if (!tools.some((t) => t.name === "current_notebook"))
      tools.push({ name: "current_notebook", description: "Which notebook is open in ACode's JupyterLab tab (and active here as 'default'), so cell tools land on the notebook the person is looking at instead of some other notebook. Call this first when asked to work in Jupyter.", inputSchema: { type: "object", properties: {} } });
    send(m);
    return;
  }
  process.stdout.write(line + "\n");
});
process.stdin.on("end", () => { try { child.kill(); } catch {} });
child.on("exit", (code) => process.exit(code === null ? 0 : code));
`;

const stateDir = () => process.env.ACODE_STATE_DIR || path.join(acodeHome());

/** The proxy script on disk, written when it is missing or this runner's copy is newer. Checked once per run:
 * detect and every agent sync used to re-read the whole script from disk to compare it. */
let ensured: Promise<string> | null = null;
export function ensureJupyterProxy(): Promise<string> {
  if (!ensured)
    ensured = (async () => {
      const file = path.join(stateDir(), "jupyter-mcp-proxy.mjs");
      if ((await readFile(file, "utf8").catch(() => "")) !== JUPYTER_PROXY) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JUPYTER_PROXY);
      }
      return file;
    })().catch((e: unknown) => {
      ensured = null;
      throw e;
    });
  return ensured;
}

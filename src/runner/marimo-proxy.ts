/**
 * ACode's Marimo tools for agents, written to disk by the runner like jupyter-proxy.ts: `node marimo-mcp-proxy.mjs`
 * (env MARIMO_MCP_URL, MARIMO_FILE). Marimo's own code-mode MCP (0.26+) exposes list_sessions + execute_code over
 * HTTP, but handed to agents raw it fails in practice (verified live in ACode's sessions): execute_code demands a
 * session_id nobody has said out loud, and its scratchpad semantics — reads notebook variables on a copy, touches
 * no cells — are invisible from the tool name, so agents run code into the void and the person sees nothing.
 *
 * This shim speaks MCP over stdio and translates for the agent:
 * - marimo_current_notebook: which notebook is open in ACode (sessions + the file the panel reported), one call.
 * - marimo_execute: runs code in that notebook's kernel scratchpad, session_id resolved from MARIMO_FILE (or the
 *   most recent open session) when omitted, with the scratchpad's limits stated in its description.
 * - marimo_read_notebook: the open .py's text.
 * - marimo_append_cell: appends a real cell to the .py (Marimo re-derives refs/defs from the body on load,
 *   verified live, so a placeholder signature loads), which the editor shows via --watch on the next click of
 *   Run; then executes the same code in the scratchpad and returns the result as verification.
 *
 * The script runs standalone under any node, so the few lines are duplicated here on purpose.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { acodeHome } from "../home-dir.js";

export const MARIMO_PROXY = String.raw`// ACode's Marimo tools for agents. Written by ACode's runner; safe to delete.
// Usage: node marimo-mcp-proxy.mjs   (env: MARIMO_MCP_URL = Marimo's code-mode MCP endpoint incl. token, MARIMO_FILE = open notebook path)
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";

const MCP_URL = process.env.MARIMO_MCP_URL || "";
const OPEN_FILE = process.env.MARIMO_FILE || "";
const GUIDE = " Workflow: call marimo_current_notebook to identify the open notebook; edit its cells with your file-editing tools (the ACode editor reloads the .py live and, in ACode-managed Marimo, runs the edited cells on save) or use marimo_append_cell for a new cell; verify with marimo_execute. Note the scratchpad limits in marimo_execute's description.";

const TOOLS = [
  {
    name: "marimo_current_notebook",
    description: "Which Marimo notebook is open in ACode's Marimo tab right now: the file ACode last opened plus every live Marimo session (name, path, session_id). Call this first when asked to work in the open notebook." + GUIDE,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "marimo_execute",
    description: "Run Python code in the open Marimo notebook's kernel scratchpad and return its stdout/result or error (30 s limit). It can read every variable the notebook's run cells define (in ACode-managed Marimo, cells run when the editor opens). Limits, stated plainly: the scratchpad sees a copy of the notebook's variables, so assignments here do NOT persist into notebook cells, and its output appears here, not in a cell. To change the notebook, edit the .py (live in the editor) or marimo_append_cell; to make a result persist for later cells, the code must live in a cell the person runs. session_id is optional: omitted, the notebook ACode has open (or the only/most recent open session) is used.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Python code to run in the notebook's kernel." },
        session_id: { type: "string", description: "Optional Marimo session (from marimo_current_notebook). Omit to use the open notebook." },
      },
      required: ["code"],
      additionalProperties: false,
    },
  },
  {
    name: "marimo_read_notebook",
    description: "Read the open Marimo notebook (.py) and return its text. Cells are @app.cell functions; edit them with your normal file-editing tools and the ACode editor reloads the change live (--watch).",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Optional notebook path. Defaults to the notebook open in ACode." } },
      additionalProperties: false,
    },
  },
  {
    name: "marimo_append_cell",
    description: "Append a new cell containing this code to the open Marimo notebook (.py), then run the same code in its kernel scratchpad and return the result. The editor shows the new cell (--watch) and, in ACode-managed Marimo, runs it automatically on save — its output appears in the editor; this call's returned output verifies it now. Give cell code (imports, assignments, prints, mo.md(...)), not a whole file.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "The new cell's code." },
        path: { type: "string", description: "Optional notebook path. Defaults to the notebook open in ACode." },
      },
      required: ["code"],
      additionalProperties: false,
    },
  },
];

let rpcId = 0;
async function upstream(method, params) {
  if (!MCP_URL) throw new Error("This connection has no Marimo endpoint (MARIMO_MCP_URL unset). Reconnect Marimo in ACode's Plugins.");
  const call = async (id, m, p, sessionHeader) => {
    const r = await fetch(MCP_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(sessionHeader ? { "mcp-session-id": sessionHeader } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: id, method: m, ...(p ? { params: p } : {}) }),
      signal: AbortSignal.timeout(45_000),
    });
    const text = await r.text();
    let found = null;
    for (const line of text.split("\n")) {
      const t = line.trim();
      const json = t.startsWith("data:") ? t.slice(5).trim() : t.startsWith("{") ? t : "";
      if (!json) continue;
      try {
        const o = JSON.parse(json);
        if (o && (o.result !== undefined || o.error)) found = o;
      } catch {}
    }
    return { msg: found, session: r.headers.get("mcp-session-id") || sessionHeader || "" };
  };
  const init = await call(++rpcId, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "acode-marimo", version: "1" } });
  const out = await call(++rpcId, method, params, init.session);
  if (!out.msg) throw new Error("Marimo's agent endpoint didn't answer in a shape this tool understands.");
  if (out.msg.error) throw new Error(out.msg.error.message || "Marimo's agent endpoint returned an error.");
  return out.msg.result;
}

async function sessions() {
  const r = await upstream("tools/call", { name: "list_sessions", arguments: {} });
  const list = (r && r.structuredContent && r.structuredContent.sessions) || [];
  return Array.isArray(list) ? list : [];
}

const norm = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
function pickSession(list, wantedId, file) {
  if (wantedId) return list.find((s) => s.session_id === wantedId) || null;
  const f = file || OPEN_FILE;
  if (f) {
    const hit = list.find((s) => norm(s.path) === norm(f));
    if (hit) return hit;
  }
  return list[0] || null;
}

function resultText(r) {
  const parts = ((r && r.content) || []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text);
  return parts.length ? parts.join("\n") : JSON.stringify(r);
}

async function execute(code, sessionId, file) {
  if (typeof code !== "string" || !code.trim()) throw new Error("Give the code to run.");
  const list = await sessions();
  const session = pickSession(list, sessionId, file);
  if (!session) throw new Error("No Marimo notebook is open in ACode right now. Open the notebook in ACode's Marimo tab first (its editor must be showing), then try again.");
  const r = await upstream("tools/call", { name: "execute_code", arguments: { session_id: session.session_id, code: code } });
  return resultText(r);
}

async function callTool(name, args) {
  const text = (t) => ({ content: [{ type: "text", text: t }] });
  if (name === "marimo_current_notebook") {
    const list = await sessions();
    return text(JSON.stringify({ openFile: OPEN_FILE || null, sessions: list, note: "Edit this notebook's .py with your file tools; the editor reloads it live. Run code with marimo_execute (session_id optional)." }, null, 2));
  }
  if (name === "marimo_execute") return text(await execute(String(args.code ?? ""), args.session_id, null));
  if (name === "marimo_read_notebook") {
    const p = String(args.path || OPEN_FILE || "");
    if (!p) throw new Error("No notebook path given, and ACode has no Marimo notebook open to read. Open one in the Marimo tab, or pass path.");
    const body = await readFile(p, "utf8");
    return text(body.length > 80_000 ? body.slice(0, 80_000) + "\n…[truncated]" : body);
  }
  if (name === "marimo_append_cell") {
    const p = String(args.path || OPEN_FILE || "");
    if (!p) throw new Error("No notebook path given, and ACode has no Marimo notebook open to append to. Open one in the Marimo tab, or pass path.");
    const code = String(args.code ?? "").replace(/\s+$/, "");
    if (!code) throw new Error("Give the new cell's code.");
    const original = await readFile(p, "utf8");
    const indented = code.split("\n").map((l) => (l.trim() ? "    " + l : l)).join("\n");
    const cell = "@app.cell\ndef _():\n" + indented + "\n    return\n";
    const lines = original.split("\n");
    const at = lines.findIndex((l) => /^if __name__\s*==\s*["']__main__["']/.test(l));
    let next;
    if (at >= 0) {
      const before = lines.slice(0, at).join("\n").replace(/\n*$/, "\n\n");
      next = before + cell + "\n\n" + lines.slice(at).join("\n");
    } else {
      next = original.replace(/\n*$/, "\n\n") + cell;
    }
    await writeFile(p, next, "utf8");
    let ran;
    try {
      ran = await execute(code, null, p);
    } catch (e) {
      ran = "Not run in the kernel yet: " + (e instanceof Error ? e.message : String(e));
    }
    return text("Cell appended to " + p + ". The Marimo editor shows it via --watch and, in ACode-managed Marimo, runs it on save so its output appears in the editor.\nScratchpad result:\n" + ran);
  }
  throw new Error("Unknown tool " + name + ". Tools: " + TOOLS.map((t) => t.name).join(", ") + ".");
}

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  const t = line.trim();
  if (!t) continue;
  let m = null;
  try { m = JSON.parse(t); } catch { continue; }
  if (!m || typeof m !== "object" || !m.method) continue;
  const id = m.id;
  const reply = (result) => { if (id !== undefined && id !== null) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: id, result: result }) + "\n"); };
  const fail = (code, message) => { if (id !== undefined && id !== null) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: id, error: { code: code, message: message } }) + "\n"); };
  try {
    if (m.method === "initialize") reply({ protocolVersion: (m.params && m.params.protocolVersion) || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "acode-marimo", version: "1" } });
    else if (m.method === "ping") reply({});
    else if (m.method === "tools/list") reply({ tools: TOOLS });
    else if (m.method === "tools/call") reply(await callTool(m.params && m.params.name, (m.params && m.params.arguments) || {}));
    else if (id !== undefined && id !== null) fail(-32601, "Unknown method " + m.method);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (m.method === "tools/call") reply({ content: [{ type: "text", text: message }], isError: true });
    else fail(-32603, message);
  }
}
`;

const stateDir = () => process.env.ACODE_STATE_DIR || path.join(acodeHome());

/** The shim script on disk, written when missing or stale. Checked once per run (jupyter-proxy.ts's pattern). */
let ensured: Promise<string> | null = null;
export function ensureMarimoProxy(): Promise<string> {
  if (!ensured)
    ensured = (async () => {
      const file = path.join(stateDir(), "marimo-mcp-proxy.mjs");
      if ((await readFile(file, "utf8").catch(() => "")) !== MARIMO_PROXY) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, MARIMO_PROXY);
      }
      return file;
    })().catch((e: unknown) => {
      ensured = null;
      throw e;
    });
  return ensured;
}

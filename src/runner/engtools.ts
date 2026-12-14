/**
 * Engineering tools on this computer, for the Plugins connectors and surfaces (local-api ops `engtools.*`):
 * what is installed (uvx/npx/Docker, KiCad, ngspice, arduino-cli, the MCP commands themselves), KiCad schematic/board
 * rendered to SVG by kicad-cli for the Schematic panel, and .xlsx read/written through openpyxl for the Spreadsheet
 * panel. Everything runs locally with the person's own installs; missing pieces say so plainly with the install step,
 * the way jupyter.ts does. All paths are confined to the session folder the panel opened them from.
 */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { kicadExportArgs, type EngPresence, type EngToolId } from "../engtools.js";

export interface EngDetect {
  present: { uvx: boolean; npx: boolean; docker: boolean };
  python?: string;
  openpyxl?: string;
  tools: Record<EngToolId, EngPresence>;
}

const run = (cmd: string, args: string[], ms = 8_000): Promise<string | null> =>
  new Promise((res) => {
    execFile(cmd, args, { timeout: ms, windowsHide: true }, (_e, stdout, stderr) => {
      const out = `${stdout}${stderr}`.trim();
      res(out ? out : null);
    });
  });

/** On PATH by exit code: `where` says "could not find" on stderr with a failing exit, so output alone would lie. */
const onPath = (cmd: string): Promise<boolean> =>
  new Promise((res) => {
    execFile(process.platform === "win32" ? "where" : "which", [cmd], { timeout: 6_000, windowsHide: true }, (e) => res(!e));
  });

/** npx presence: on Windows it is a .cmd/.ps1 shim no spawned process can run shell-less, so ask through the shell connections.ts itself launches with. */
const npxPresent = (): Promise<boolean> =>
  new Promise((res) => {
    execFile("npx", ["--version"], { timeout: 15_000, windowsHide: true, shell: process.platform === "win32" }, (e, stdout) => res(!e && /^\d+\./.test(String(stdout).trim())));
  });

const firstLine = (s: string | null): string | undefined => s?.split("\n")[0]?.trim() || undefined;

/** What this machine has for the engineering connectors: launchers, apps, and the MCP commands themselves. */
export async function engDetect(): Promise<EngDetect> {
  const [uvxV, npxV, dockerV, pythonOut, kicadCli, ngspiceBin, arduinoCli, spicebridgeBin, excelBin, kicadMcpBin] = await Promise.all([
    run("uvx", ["--version"]),
    npxPresent().then((ok) => (ok ? "present" : null)),
    run("docker", ["--version"]),
    run("python", ["--version"]).then((v) => v ?? run("python3", ["--version"])),
    onPath("kicad-cli"),
    onPath("ngspice"),
    onPath("arduino-cli"),
    onPath("spicebridge"),
    onPath("excel-mcp-server"),
    onPath("kicad-mcp-server"),
  ]);
  const openpyxl = firstLine(await run("python", ["-c", "import openpyxl; print(openpyxl.__version__)"]).then(async (v) => v ?? (await run("python3", ["-c", "import openpyxl; print(openpyxl.__version__)"]))));
  const present = { uvx: !!uvxV, npx: !!npxV, docker: !!dockerV };
  return {
    present,
    ...(firstLine(pythonOut) ? { python: firstLine(pythonOut) } : {}),
    ...(openpyxl ? { openpyxl } : {}),
    tools: {
      excel: { uvx: present.uvx, npx: false, docker: present.docker, pip: excelBin, app: true },
      kicad: { uvx: present.uvx, npx: false, docker: false, pip: kicadMcpBin, app: kicadCli },
      spice: { uvx: present.uvx, npx: false, docker: false, pip: spicebridgeBin, app: ngspiceBin },
      arduino: { uvx: false, npx: present.npx, docker: false, pip: false, app: arduinoCli },
    },
  };
}

/** A path inside the folder, or refused plainly: surfaces open only what the session opened. */
function inside(cwd: string, path: string): string {
  const root = resolve(cwd);
  const abs = resolve(root, path);
  if (abs !== root && !abs.startsWith(root + sep)) throw new Error("That file is outside this folder.");
  return abs;
}

const fileHash = (abs: string): string => createHash("sha256").update(readFileSync(abs)).digest("hex").slice(0, 16);

export interface RenderResult {
  changed: boolean;
  hash: string;
  svg?: string;
}

/**
 * One schematic or board as SVG, via kicad-cli (the Schematic panel draws it). Re-rendered only when the source
 * file changed since `sinceHash` — the panel polls cheaply while an agent works. Refused plainly without KiCad.
 */
export async function engRender(params: { cwd: string; path: string; kind: "sch" | "pcb"; sinceHash?: string }): Promise<RenderResult> {
  const abs = inside(params.cwd, params.path);
  if (!existsSync(abs)) throw new Error(`There's no file at ${params.path}.`);
  const hash = fileHash(abs);
  if (params.sinceHash && params.sinceHash === hash) return { changed: false, hash };
  if (!(await onPath("kicad-cli"))) throw new Error("KiCad isn't installed on this computer yet (kicad-cli not found). Install KiCad, then the schematic will draw here.");
  const dir = mkdtempSync(join(tmpdir(), "acode-kicad-"));
  const outFile = join(dir, "out.svg");
  try {
    await new Promise<void>((res, rej) => {
      execFile("kicad-cli", kicadExportArgs(params.kind, outFile, abs), { timeout: 90_000, windowsHide: true }, (e, _so, stderr) => {
        if (e) rej(new Error(`KiCad couldn't render this file: ${String(stderr).trim().split("\n").slice(-2).join(" ").slice(0, 240) || e.message}`));
        else res();
      });
    });
    const svg = readFileSync(outFile, "utf8");
    if (svg.length > 6_000_000) throw new Error("This drawing is too large to render here.");
    return { changed: true, hash, svg };
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* temp cleanup is best-effort */
    }
  }
}

/** The workbook script (dump/write) run under openpyxl. Exported so its syntax is smoke-checked even without openpyxl. */
export const XLSX_SCRIPT = `
import hashlib, json, os, sys
p = json.loads(os.environ["ACODE_SHEET_PARAMS"])
def hpath(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()[:16]
def out(obj):
    print(json.dumps(obj))
if p["mode"] == "dump":
    path = p["path"]
    h = hpath(path)
    if p.get("sinceHash") == h:
        out({"changed": False, "hash": h})
        sys.exit(0)
    from openpyxl import load_workbook
    wb = load_workbook(path, data_only=False)
    wbv = load_workbook(path, data_only=True)
    sheets = []
    truncated = False
    for ws in wb.worksheets:
        wsv = wbv[ws.title]
        cells = {}
        count = 0
        stop = False
        for row in ws.iter_rows():
            if stop:
                break
            if row and row[0].row > 1000:
                truncated = True
                break
            for cell in row:
                if cell.column > 200:
                    truncated = True
                    stop = True
                    break
                v = cell.value
                if v is None or v == "":
                    continue
                count += 1
                if count > 20000:
                    truncated = True
                    stop = True
                    break
                ref = cell.coordinate
                if cell.data_type == "f":
                    cached = wsv[ref].value
                    cells[ref] = {"v": "" if cached is None else str(cached), "f": str(v)}
                else:
                    cells[ref] = {"v": str(v)}
        sheets.append({"name": ws.title, "cells": cells})
    active = wb.worksheets[0].title if wb.worksheets else "Sheet1"
    out({"changed": True, "hash": h, "truncated": truncated, "workbook": {"sheets": sheets, "active": active}})
elif p["mode"] == "write":
    from openpyxl import load_workbook, Workbook
    path = p["path"]
    if os.path.exists(path):
        wb = load_workbook(path, keep_vba=path.lower().endswith(".xlsm"))
    else:
        wb = Workbook()
        if wb.worksheets:
            wb.remove(wb.active)
    for item in p["cells"]:
        ws = wb[item["sheet"]] if item["sheet"] in wb.sheetnames else wb.create_sheet(item["sheet"])
        ws[item["ref"]] = item["value"]
    tmp = path + ".acode-tmp"
    wb.save(tmp)
    os.replace(tmp, path)
    out({"ok": True, "hash": hpath(path)})
`;

/** Whether this python imports openpyxl — by exit code: a clean import prints nothing at all. */
const importsOpenpyxl = (py: string): Promise<boolean> =>
  new Promise((res) => {
    execFile(py, ["-c", "import openpyxl"], { timeout: 10_000, windowsHide: true }, (e) => res(!e));
  });

/** How to run openpyxl here: the person's python when it has the package, else uvx with it bundled. */
async function pythonForOpenpyxl(): Promise<{ cmd: string; args: string[] } | null> {
  for (const py of ["python", "python3"]) {
    if (await importsOpenpyxl(py)) return { cmd: py, args: [] };
  }
  if (await run("uvx", ["--version"])) return { cmd: "uvx", args: ["--with", "openpyxl", "python"] };
  return null;
}

async function runXlsxScript(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const py = await pythonForOpenpyxl();
  if (!py) throw new Error("Reading Excel files needs openpyxl: install it with `pip install openpyxl` (or install uv), then try again.");
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(py.cmd, [...py.args, "-"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ACODE_SHEET_PARAMS: JSON.stringify(params) },
    });
    let out = "";
    let bad = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      reject(new Error("Excel took too long; try again."));
    }, 90_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (bad += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = out.trim().split("\n").filter(Boolean).pop();
      if (code !== 0 || !line) return reject(new Error(`Excel couldn't be ${params.mode === "dump" ? "read" : "written"}: ${bad.trim().split("\n").slice(-2).join(" ").slice(0, 240) || "unknown error"}`));
      try {
        resolvePromise(JSON.parse(line) as Record<string, unknown>);
      } catch {
        reject(new Error("Excel answered something unreadable."));
      }
    });
    child.stdin.write(XLSX_SCRIPT);
    child.stdin.end();
  });
}

export interface CellWrite {
  sheet: string;
  ref: string;
  /** string | number | boolean | null (clear). Formulas start with "=". */
  value: string | number | boolean | null;
}

/** A workbook as the sheet model, or {changed:false} when the file is byte-identical to `sinceHash`. */
export async function engXlsxDump(params: { cwd: string; path: string; sinceHash?: string }): Promise<Record<string, unknown>> {
  const abs = inside(params.cwd, params.path);
  if (!existsSync(abs)) throw new Error(`There's no file at ${params.path}.`);
  return runXlsxScript({ mode: "dump", path: abs, ...(params.sinceHash ? { sinceHash: params.sinceHash } : {}) });
}

/** Write cells into a workbook (creating it, and sheets, when missing). Returns the new file hash. */
export async function engXlsxWrite(params: { cwd: string; path: string; cells: CellWrite[] }): Promise<Record<string, unknown>> {
  const abs = inside(params.cwd, params.path);
  const cells = (params.cells ?? []).filter((c) => c && typeof c.ref === "string" && typeof c.sheet === "string").slice(0, 5000);
  if (!cells.length) throw new Error("Nothing to write.");
  // A nested path's folder may not exist yet for a brand-new workbook: its parent is inside the folder by construction.
  return runXlsxScript({ mode: "write", path: abs, cells });
}

import { acodeHome } from "../home-dir.js";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import type { SeenRaw } from "../beside.js";

/**
 * ACode beside you in VS Code and Cursor (spec 23, phase 4): what is selected in the editor, which their window title doesn't say.
 * A tiny extension, kept here as source and packed into a .vsix when the person adds it (Settings › Beside you), installed with the
 * editor's own command line. While its window has the focus it writes the file, the selection and the file's errors to
 * ~/.acode/beside/editor-<app>.json; ACode reads that file only when ⌘⇧Space is pressed over that editor. Nothing leaves the
 * computer, and it writes nothing while the window is in the background.
 */

export const EXT_ID = "acode.acode-beside";
export const EXT_VERSION = "0.1.0";
export const besideDir = () => path.join(acodeHome(), "beside");

/** The extension itself: plain CommonJS, no dependencies. Exported so the test can run it against a stand-in vscode. */
export const EXTENSION_JS = `"use strict";
const vscode = require("vscode");
const fs = require("fs");
const os = require("os");
const path = require("path");

function activate(context) {
  const dir = path.join(process.env.ACODE_HOME || path.join(process.env.HOME || os.homedir(), ".acode"), "beside");
  const app = (vscode.env.appName || "Code").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "code";
  const file = path.join(dir, "editor-" + app + ".json");
  let timer;
  const write = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!vscode.window.state.focused) return;
      const ed = vscode.window.activeTextEditor;
      if (!ed || ed.document.uri.scheme !== "file") return;
      const doc = ed.document;
      const sel = ed.selection;
      const text = sel && !sel.isEmpty ? doc.getText(sel).slice(0, 6000) : "";
      const ws = vscode.workspace.getWorkspaceFolder(doc.uri);
      const problems = vscode.languages
        .getDiagnostics(doc.uri)
        .filter((d) => d.severity === 0)
        .slice(0, 20)
        .map((d) => path.basename(doc.fileName) + ":" + (d.range.start.line + 1) + " " + String(d.message).split("\\n")[0].slice(0, 200));
      const out = {
        app: vscode.env.appName,
        file: doc.fileName,
        folder: ws ? ws.uri.fsPath : undefined,
        language: doc.languageId,
        selection: text ? { text, from: sel.start.line + 1, to: sel.end.line + 1 } : undefined,
        problems,
        at: Date.now(),
      };
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(out));
      } catch (e) {}
    }, 250);
  };
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection(write),
    vscode.window.onDidChangeActiveTextEditor(write),
    vscode.window.onDidChangeWindowState(write),
    vscode.languages.onDidChangeDiagnostics(write),
    { dispose: () => clearTimeout(timer) },
  );
  write();
}

function deactivate() {}

module.exports = { activate, deactivate };
`;

const PACKAGE_JSON = {
  name: "acode-beside",
  displayName: "ACode beside you",
  description: "Lets ACode's ⌘⇧Space box see the file and selection you're on. Stays on your computer.",
  version: EXT_VERSION,
  publisher: "acode",
  engines: { vscode: "^1.70.0" },
  categories: ["Other"],
  activationEvents: ["onStartupFinished"],
  main: "./extension.js",
  license: "MIT",
  repository: { type: "git", url: "https://github.com/AdelEddarai/adeloopcode" },
};

/** The .vsix: a zip with the manifest VS Code reads, its content types, and the extension under extension/. */
export async function packVsix(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json"/><Default Extension=".js" ContentType="application/javascript"/><Default Extension=".vsixmanifest" ContentType="text/xml"/></Types>`,
  );
  zip.file(
    "extension.vsixmanifest",
    `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="acode-beside" Version="${EXT_VERSION}" Publisher="acode"/>
    <DisplayName>ACode beside you</DisplayName>
    <Description xml:space="preserve">${PACKAGE_JSON.description}</Description>
    <Categories>Other</Categories>
    <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${PACKAGE_JSON.engines.vscode}"/></Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>`,
  );
  zip.file("extension/package.json", JSON.stringify(PACKAGE_JSON, null, 2));
  zip.file("extension/extension.js", EXTENSION_JS);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export type EditorName = "VS Code" | "Cursor" | "Windsurf";
const EDITORS: { name: EditorName; app: string; cli: string[]; ext: string }[] = [
  {
    name: "VS Code",
    app: "visual-studio-code",
    ext: ".vscode",
    cli: ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code", path.join(os.homedir(), "Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"), "/usr/local/bin/code", "/opt/homebrew/bin/code", "/usr/bin/code", "/snap/bin/code", path.join(process.env.LOCALAPPDATA ?? "", "Programs/Microsoft VS Code/bin/code.cmd")],
  },
  {
    name: "Cursor",
    app: "cursor",
    ext: ".cursor",
    cli: ["/Applications/Cursor.app/Contents/Resources/app/bin/cursor", path.join(os.homedir(), "Applications/Cursor.app/Contents/Resources/app/bin/cursor"), "/usr/local/bin/cursor", "/usr/bin/cursor", path.join(process.env.LOCALAPPDATA ?? "", "Programs/cursor/resources/app/bin/cursor.cmd")],
  },
  {
    name: "Windsurf",
    app: "windsurf",
    ext: ".windsurf",
    cli: ["/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf", "/usr/local/bin/windsurf", "/usr/bin/windsurf", path.join(process.env.LOCALAPPDATA ?? "", "Programs/Windsurf/bin/windsurf.cmd")],
  },
];

/** The editors on this computer, and whether ACode's extension is in each. */
export async function editorsHere(): Promise<{ name: EditorName; added: boolean }[]> {
  const out: { name: EditorName; added: boolean }[] = [];
  for (const e of EDITORS) {
    if (!e.cli.some((c) => c && existsSync(c))) continue;
    let added = false;
    try {
      added = (await readFile(path.join(os.homedir(), e.ext, "extensions", "extensions.json"), "utf8")).includes(`"${EXT_ID}"`);
    } catch {}
    out.push({ name: e.name, added });
  }
  return out;
}

/** Packed and installed with the editor's own command line; the editor picks it up in its open windows within a few seconds. */
export async function addToEditor(name: EditorName): Promise<{ ok: boolean; error?: string }> {
  const e = EDITORS.find((x) => x.name === name);
  const cli = e?.cli.find((c) => c && existsSync(c));
  if (!e || !cli) return { ok: false, error: `${name} isn't installed here.` };
  await mkdir(besideDir(), { recursive: true });
  const vsix = path.join(besideDir(), `acode-beside-${EXT_VERSION}.vsix`);
  await writeFile(vsix, await packVsix());
  return new Promise((done) =>
    execFile(cli, ["--install-extension", vsix, "--force"], { timeout: 60_000, shell: process.platform === "win32" }, (err, _out, stderr) =>
      done(err ? { ok: false, error: (String(stderr).trim().split("\n").pop() || err.message).slice(0, 200) } : { ok: true }),
    ),
  );
}

/** What the extension last wrote for this editor, if it is fresh (it writes on every selection change while focused). */
export async function readEditorFile(app: string, maxAgeMs = 30 * 60_000): Promise<Partial<SeenRaw> | null> {
  const key = /cursor/i.test(app) ? "cursor" : /windsurf/i.test(app) ? "windsurf" : "visual-studio-code";
  try {
    const j = JSON.parse(await readFile(path.join(besideDir(), `editor-${key}.json`), "utf8")) as {
      file?: unknown;
      folder?: unknown;
      selection?: { text?: unknown; from?: unknown; to?: unknown };
      problems?: unknown;
      at?: unknown;
    };
    if (typeof j.at !== "number" || Date.now() - j.at > maxAgeMs) return null;
    const out: Partial<SeenRaw> = {};
    if (typeof j.file === "string") out.file = j.file.slice(0, 500);
    if (typeof j.folder === "string") out.folder = j.folder.slice(0, 500);
    const s = j.selection;
    if (s && typeof s.text === "string" && s.text.trim()) out.selection = { text: s.text.slice(0, 6000), from: Number(s.from) || 1, to: Number(s.to) || Number(s.from) || 1 };
    if (Array.isArray(j.problems)) out.problems = j.problems.filter((x): x is string => typeof x === "string").slice(0, 20).map((x) => x.slice(0, 240));
    return out;
  } catch {
    return null;
  }
}

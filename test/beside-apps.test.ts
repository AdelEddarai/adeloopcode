import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import JSZip from "jszip";

import { seenFrom, traceInfo, xcodeLogErrors } from "../src/beside.js";
import { EXT_ID, EXTENSION_JS, packVsix, readEditorFile } from "../src/local/editor-extension.js";
import { newestXcodeBuild } from "../src/local/beside-notice.js";

/** ACode beside you, phase 4 (spec 23): copied stack traces, Xcode's build errors, and the editors' selection extension. */

const NODE = `TypeError: Cannot read properties of undefined (reading 'total')
    at sumCart (/Users/me/code/shop/src/cart.ts:42:17)
    at Object.<anonymous> (/Users/me/code/shop/src/checkout.ts:9:3)
    at Module._compile (node:internal/modules/cjs/loader:1256:14)
    at /Users/me/code/shop/node_modules/express/lib/router/layer.js:95:5`;

const PY = `Traceback (most recent call last):
  File "/home/me/app/main.py", line 12, in <module>
    run()
  File "/home/me/app/jobs.py", line 40, in run
    total = rows[0]["total"]
KeyError: 'total'`;

const SWIFT = `Fatal error: Unexpectedly found nil while unwrapping an Optional value
0   libswiftCore.dylib  0x00000001a1b2c3d4 $ss17_assertionFailure + 244
1   Shop                0x0000000100ab12cd CartView.body.getter + 120 (CartView.swift:31)
2   SwiftUI             0x00000001b2c3d4e5 ViewGraph.update + 88`;

test("a copied trace is told from ordinary text", () => {
  const n = traceInfo(NODE);
  assert.equal(n.looks, true);
  assert.match(n.error, /^TypeError: Cannot read properties of undefined/);
  assert.ok(n.paths.includes("/Users/me/code/shop/src/cart.ts"));
  assert.ok(!n.paths.some((p) => p.includes("node_modules")), "library frames aren't where to look");

  const p = traceInfo(PY);
  assert.equal(p.looks, true);
  assert.equal(p.error, "KeyError: 'total'");
  assert.ok(p.paths.includes("/home/me/app/jobs.py"));

  assert.equal(traceInfo(SWIFT).looks, true);

  for (const prose of ["Meet at 3pm at the cafe on Main St.\nBring the notes.\nThanks!", "at home\nat work\nat the gym", "TypeError"]) assert.equal(traceInfo(prose).looks, false, prose);
  assert.equal(traceInfo(NODE.repeat(2000)).looks, false, "a huge paste is left alone");
});

test("Xcode's log gives its errors, one line each", () => {
  const log = [
    "CompileSwift normal arm64 /Users/me/code/Shop/Shop/CartView.swift",
    "/Users/me/code/Shop/Shop/CartView.swift:31:14: error: cannot find 'totl' in scope",
    "/Users/me/code/Shop/Shop/CartView.swift:31:14: error: cannot find 'totl' in scope",
    "/Users/me/code/Shop/Shop/Model.swift:8:5: warning: variable 'x' was never used",
    "/Users/me/code/Shop/Shop/Model.swift:12: fatal error: 'Foo.h' file not found",
  ].join("\r\n");
  assert.deepEqual(xcodeLogErrors(log), ["CartView.swift:31 cannot find 'totl' in scope", "Model.swift:12 'Foo.h' file not found"]);
});

test("the newest Xcode build is read from DerivedData", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "dd-"));
  const dd = path.join(root, "Shop-abcdefghijklmnopqrstuv");
  mkdirSync(path.join(dd, "Logs", "Build"), { recursive: true });
  writeFileSync(path.join(dd, "info.plist"), "<plist><dict><key>WorkspacePath</key>\n<string>/Users/me/code/Shop/Shop.xcodeproj</string></dict></plist>");
  writeFileSync(path.join(dd, "Logs", "Build", "A.xcactivitylog"), gzipSync(Buffer.from("/Users/me/code/Shop/Shop/App.swift:3:1: error: expected '}'")));
  const b = await newestXcodeBuild(root);
  assert.ok(b);
  assert.equal(b.name, "Shop");
  assert.equal(b.folder, "/Users/me/code/Shop");
  assert.deepEqual(b.errors, ["App.swift:3 expected '}'"]);
  assert.equal(await newestXcodeBuild(path.join(root, "none")), null);
});

test("what the box shows for a selection, an editor's errors and a copied trace", () => {
  const ed = seenFrom({ app: "Cursor", file: "/Users/me/code/shop/src/cart.ts", folder: "/Users/me/code/shop", selection: { text: "const t = rows[0].total;", from: 40, to: 44 }, problems: ["cart.ts:42 Object is possibly 'undefined'."] });
  assert.ok(ed);
  assert.ok(ed.parts.includes("lines 40–44"));
  assert.ok(ed.parts.includes("1 error"));
  assert.match(ed.note ?? "", /const t = rows\[0\]\.total;/);
  assert.match(ed.note ?? "", /Object is possibly 'undefined'/);

  const one = seenFrom({ app: "Visual Studio Code", file: "/a/b.ts", selection: { text: "x", from: 7, to: 7 } });
  assert.ok(one?.parts.includes("line 7"));

  const clip = seenFrom({ app: "Clipboard", clip: NODE, folder: "/Users/me/code/shop" });
  assert.ok(clip);
  assert.ok(clip.parts.includes("Copied stack trace"));
  assert.match(clip.note ?? "", /sumCart/);
});

test("the editor extension writes what's selected, and ACode reads it back", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "home-"));
  const was = process.env.HOME;
  const wasProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    const handlers: (() => void)[] = [];
    const on = (f: () => void) => (handlers.push(f), { dispose() {} });
    const doc = {
      uri: { scheme: "file", fsPath: "/Users/me/code/shop/src/cart.ts" },
      fileName: "/Users/me/code/shop/src/cart.ts",
      languageId: "typescript",
      getText: () => "const t = rows[0].total;",
    };
    const vscode = {
      env: { appName: "Cursor" },
      window: {
        state: { focused: true },
        activeTextEditor: { document: doc, selection: { isEmpty: false, start: { line: 39 }, end: { line: 43 } } },
        onDidChangeTextEditorSelection: on,
        onDidChangeActiveTextEditor: on,
        onDidChangeWindowState: on,
      },
      workspace: { getWorkspaceFolder: () => ({ uri: { fsPath: "/Users/me/code/shop" } }) },
      languages: {
        onDidChangeDiagnostics: on,
        getDiagnostics: () => [
          { severity: 0, message: "Object is possibly 'undefined'.\nmore", range: { start: { line: 41 } } },
          { severity: 1, message: "a warning", range: { start: { line: 2 } } },
        ],
      },
    };
    const mod: { exports: { activate?: (c: unknown) => void } } = { exports: {} };
    const req = (n: string) => (n === "vscode" ? vscode : createRequire(import.meta.url)(n));
    new Function("require", "module", EXTENSION_JS)(req, mod);
    mod.exports.activate!({ subscriptions: [] });
    await new Promise((r) => setTimeout(r, 350));
    const written = JSON.parse(readFileSync(path.join(home, ".acode", "beside", "editor-cursor.json"), "utf8"));
    assert.equal(written.folder, "/Users/me/code/shop");
    assert.deepEqual(written.selection, { text: "const t = rows[0].total;", from: 40, to: 44 });
    assert.deepEqual(written.problems, ["cart.ts:42 Object is possibly 'undefined'."]);

    const back = await readEditorFile("Cursor");
    assert.equal(back?.folder, "/Users/me/code/shop");
    assert.equal(back?.selection?.from, 40);
    assert.equal(await readEditorFile("Visual Studio Code"), null, "another editor's file isn't this one's");
  } finally {
    process.env.HOME = was;
    process.env.USERPROFILE = wasProfile;
  }
});

test("the .vsix holds a manifest and the extension", async () => {
  const zip = await JSZip.loadAsync(await packVsix());
  const names = Object.keys(zip.files);
  for (const n of ["[Content_Types].xml", "extension.vsixmanifest", "extension/package.json", "extension/extension.js"]) assert.ok(names.includes(n), n);
  const pkg = JSON.parse(await zip.file("extension/package.json")!.async("string"));
  assert.equal(`${pkg.publisher}.${pkg.name}`, EXT_ID);
  assert.match(await zip.file("extension.vsixmanifest")!.async("string"), new RegExp(`Id="${pkg.name}"`));
});

// The notebook model (notebook.ts): nbformat round trips, kernel naming, and the cell diffs the panel shows for
// what an agent edited. The kernel itself is exercised against a real Jupyter server by hand / smoke script.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cellKey, diffCells, isMarimoNotebook, isNotebookPath, JUPYTER_CELL_TOOLS, JUPYTER_THEMES_PLUGIN, jupyterLabUrl, jupyterOpenAlias, jupyterRelativePath, jupyterThemeName, jupyterToolsGuide, jupyterVolumeRoot, kernelNameOf, lineDiff, marimoEditUrl, marimoMcpUrl, marimoThemeConfig, mergeJupyterThemeSettings, mergeMarimoAutoInstantiate, mergeMarimoThemeConfig, mergeMarimoWatcherOnSave, newMarimoNotebook, newNotebook, parseNotebook, serializeNotebook, stripAnsi } from "../src/notebook.js";

const sample = JSON.stringify({
  cells: [
    { cell_type: "markdown", id: "m1", metadata: {}, source: ["# Title\n", "text"] },
    { cell_type: "code", id: "c1", execution_count: 3, metadata: { tags: ["keep"] }, outputs: [{ output_type: "stream", name: "stdout", text: ["hi\n"] }], source: ["x = 1\n", "print(x)"], custom: 7 },
    { cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: "y = 2" },
  ],
  metadata: { kernelspec: { display_name: "Python 3", name: "python3" }, customDoc: true },
  nbformat: 4,
  nbformat_minor: 5,
  orig_nbformat: 4,
});

test("parse: sources join, ids and unknown fields kept", () => {
  const doc = parseNotebook(sample);
  assert.equal(doc.cells.length, 3);
  assert.equal(doc.cells[0]!.source, "# Title\ntext");
  assert.equal(doc.cells[1]!.id, "c1");
  assert.equal(doc.cells[1]!.source, "x = 1\nprint(x)");
  assert.equal(doc.cells[1]!.execution_count, 3);
  assert.equal(doc.cells[1]!.extra.custom, 7);
  assert.equal(doc.extra.orig_nbformat, 4);
  assert.equal((doc.metadata as { customDoc?: boolean }).customDoc, true);
  assert.equal(kernelNameOf(doc), "python3");
  assert.equal(kernelNameOf(newNotebook("python3")), "python3");
  assert.equal(kernelNameOf({ ...doc, metadata: {} }), "python3", "no kernelspec still names python3");
});

test("round trip: serialize then parse keeps sources, outputs and extras", () => {
  const doc = parseNotebook(sample);
  const back = parseNotebook(serializeNotebook(doc));
  assert.deepEqual(back.cells.map((c) => c.source), doc.cells.map((c) => c.source));
  assert.equal(back.cells[1]!.extra.custom, 7);
  assert.equal(back.cells[1]!.outputs![0]!.text![0], "hi\n");
  assert.equal(back.extra.orig_nbformat, 4);
  assert.deepEqual(back.cells[1]!.metadata, { tags: ["keep"] });
});

test("non-notebooks are refused plainly", () => {
  assert.throws(() => parseNotebook("{}"), /not a notebook/);
  assert.throws(() => parseNotebook("nope"), /JSON/);
  assert.ok(isNotebookPath("analysis.ipynb"));
  assert.ok(isNotebookPath("dir/A.IPYNB"));
  assert.ok(!isNotebookPath("a.py"));
});

test("line diff: head, tail and one changed line", () => {
  assert.deepEqual(lineDiff("a\nb\nc", "a\nx\nc"), [
    { kind: "same", text: "a" },
    { kind: "del", text: "b" },
    { kind: "add", text: "x" },
    { kind: "same", text: "c" },
  ]);
  assert.deepEqual(lineDiff("same", "same"), [{ kind: "same", text: "same" }]);
  assert.deepEqual(lineDiff("", "new"), [
    { kind: "del", text: "" },
    { kind: "add", text: "new" },
  ]);
});

test("cell diff: by id first, then place; new cells are added", () => {
  const before = parseNotebook(sample).cells;
  const after = parseNotebook(sample).cells;
  after[1] = { ...after[1]!, source: "x = 2\nprint(x)" };
  after.push({ cell_type: "code", id: "new1", source: "z = 3", metadata: {}, execution_count: null, outputs: [], extra: {} });
  const diffs = diffCells(before, after);
  assert.equal(diffs[0]!.status, "same");
  assert.equal(diffs[1]!.status, "changed");
  assert.equal(diffs[3]!.status, "added");
  // Outputs alone are not an edit.
  const rerun = parseNotebook(sample).cells;
  rerun[1] = { ...rerun[1]!, outputs: [{ output_type: "stream", name: "stdout", text: "again" }] };
  assert.equal(diffCells(before, rerun)[1]!.status, "same");
  // A cell with a new id at an old place is added, not a rewrite of the cell it replaced.
  const swapped = parseNotebook(sample).cells;
  swapped[0] = { cell_type: "markdown", id: "fresh", source: "# Other", metadata: {}, extra: {} };
  assert.equal(diffCells(before, swapped)[0]!.status, "added");
  assert.equal(cellKey(before[2]!, 2), "idx:2");
  assert.equal(cellKey(before[0]!, 0), "m1");
});

test("ansi is stripped for flat output colours", () => {
  assert.equal(stripAnsi("\x1b[31mred\x1b[0m plain"), "red plain");
});

test("jupyterlab urls: project paths relative to the server root, token carried, spaces and slashes encoded", () => {
  // Windows drive root and case-insensitive paths: C:\MyProject is under C:\ even though the stored root says c:/.
  assert.equal(jupyterRelativePath("C:\\", "C:\\MyProject\\app", "notebooks\\a b.ipynb"), "MyProject/app/notebooks/a b.ipynb");
  assert.equal(jupyterRelativePath("c:/Users/Me", "C:\\Users\\Me\\proj", "nb.ipynb"), "proj/nb.ipynb");
  // Outside the root -> null, so the panel knows to widen a managed server or explain a personal one.
  assert.equal(jupyterRelativePath("C:/Users/Me", "C:\\MyProject\\app", "nb.ipynb"), null);
  assert.equal(jupyterRelativePath("D:/", "C:\\MyProject", "nb.ipynb"), null);
  // POSIX home and the filesystem root.
  assert.equal(jupyterRelativePath("/home/me", "/home/me/work", "a/b.ipynb"), "work/a/b.ipynb");
  assert.equal(jupyterRelativePath("/home/me", "/opt/work", "nb.ipynb"), null);
  assert.equal(jupyterRelativePath("/", "/opt/work", "nb.ipynb"), "opt/work/nb.ipynb");
  assert.equal(jupyterRelativePath(undefined, null, "nb.ipynb"), "nb.ipynb");
  assert.equal(jupyterVolumeRoot("C:\\MyProject\\app\\nb.ipynb"), "C:/");
  assert.equal(jupyterVolumeRoot("/home/me/nb.ipynb"), "/");
  assert.equal(jupyterLabUrl("http://127.0.0.1:8888/", "t k", "My Project/a b.ipynb"), "http://127.0.0.1:8888/lab/tree/My%20Project/a%20b.ipynb?token=t%20k");
  assert.equal(jupyterLabUrl("http://127.0.0.1:8888", "", "nb.ipynb"), "http://127.0.0.1:8888/lab/tree/nb.ipynb");
});

test("marimo: its editor page, notebook path and token; its MCP endpoint; what a Marimo notebook is", () => {
  // Marimo's edit page is `/`; the `file` query opens one notebook, the access token travels with it.
  assert.equal(marimoEditUrl("http://127.0.0.1:2718/", "", "nb.py"), "http://127.0.0.1:2718/?file=nb.py");
  assert.equal(marimoEditUrl("http://127.0.0.1:2718", "abc", "proj\\nb.py"), "http://127.0.0.1:2718/?file=proj%2Fnb.py&access_token=abc");
  assert.equal(marimoEditUrl("http://127.0.0.1:2718", "t k", ""), "http://127.0.0.1:2718/?access_token=t+k");
  assert.equal(marimoMcpUrl("http://127.0.0.1:2718/", "t k"), "http://127.0.0.1:2718/mcp/server?access_token=t%20k");
  assert.equal(marimoMcpUrl("https://marimo.example.com", ""), "https://marimo.example.com/mcp/server");
  // A Marimo notebook is a Python file its own marker announces; a plain script is not one, and won't be rewritten unasked.
  assert.equal(isMarimoNotebook("import marimo\n\napp = marimo.App()\n"), true);
  assert.equal(isMarimoNotebook("import marimo as mo\n@app.cell\ndef _():\n    pass"), false);
  assert.equal(isMarimoNotebook("import pandas as pd\nprint(1)\n"), false);
  const starter = newMarimoNotebook();
  assert.equal(isMarimoNotebook(starter), true);
  assert.match(starter, /if __name__ == "__main__":\n {4}app\.run\(\)\n$/);
  // Written to the private config home ACode gives its managed server; Marimo reads it per request.
  assert.equal(marimoThemeConfig("dark"), '[display]\ntheme = "dark"\n');
  assert.equal(marimoThemeConfig("light"), '[display]\ntheme = "light"\n');
  // Marimo's own settings screen writes that file too: the theme changes in place, everything else stays.
  const kept = '[runtime]\n\nauto_instantiate = true\n\n[display]\noutput_max_bytes = 4096\n# A comment\ntheme = "light"\n\n[server]\nbrowser = "none"\n';
  assert.equal(
    mergeMarimoThemeConfig(kept, "dark"),
    '[runtime]\n\nauto_instantiate = true\n\n[display]\noutput_max_bytes = 4096\n# A comment\ntheme = "dark"\n\n[server]\nbrowser = "none"\n',
  );
  // No theme line yet: added inside [display], not after the next section.
  assert.equal(mergeMarimoThemeConfig('[display]\noutput_max_bytes = 1\n\n[server]\nbrowser = "none"\n', "dark"), '[display]\noutput_max_bytes = 1\ntheme = "dark"\n\n[server]\nbrowser = "none"\n');
  // No [display] at all: appended, the rest kept; Windows line endings come out as the file's own shape.
  assert.equal(mergeMarimoThemeConfig('[runtime]\r\nauto_instantiate = true\r\n', "light"), '[runtime]\nauto_instantiate = true\n\n[display]\ntheme = "light"\n');
  // ACode's managed default: cells run when the editor connects, so outputs show and agent reads see real state —
  // added only when the config doesn't already choose (a person's own false is kept, verified live in Marimo).
  assert.equal(mergeMarimoAutoInstantiate(""), "[runtime]\nauto_instantiate = true\n");
  assert.equal(mergeMarimoAutoInstantiate('[display]\ntheme = "dark"\n'), '[display]\ntheme = "dark"\n\n[runtime]\nauto_instantiate = true\n');
  assert.equal(mergeMarimoAutoInstantiate("[runtime]\nwatch = true\n"), "[runtime]\nwatch = true\nauto_instantiate = true\n");
  assert.equal(mergeMarimoAutoInstantiate("[runtime]\nauto_instantiate = false\n"), "[runtime]\nauto_instantiate = false\n");
  assert.equal(mergeMarimoAutoInstantiate("[runtime]\r\nauto_instantiate = true\r\n"), "[runtime]\nauto_instantiate = true\n");
  // And on save: edits from outside the editor run instead of only going stale (Marimo's agent workflow) —
  // likewise only when the config hasn't already chosen.
  assert.equal(mergeMarimoWatcherOnSave(""), '[runtime]\nwatcher_on_save = "autorun"\n');
  assert.equal(mergeMarimoWatcherOnSave('[runtime]\nauto_instantiate = true\n'), '[runtime]\nauto_instantiate = true\nwatcher_on_save = "autorun"\n');
  assert.equal(mergeMarimoWatcherOnSave('[runtime]\nwatcher_on_save = "lazy"\n'), '[runtime]\nwatcher_on_save = "lazy"\n');
});

test("connect to Marimo is a write too, for the same 35 s reason as Jupyter's", () => {
  const src = readFileSync(new URL("../src/client/MarimoConnect.tsx", import.meta.url), "utf8");
  const call = src.split("\n").find((l) => l.includes("const post = useCallback")) ?? "";
  assert.match(call, /method: "POST"/);
  assert.match(call, /JSON\.stringify\(body \?\? \{\}\)/);
  assert.doesNotMatch(src, /body \? \{ method: "POST"/, "a bodyless op must not fall back to a GET");
});

test("mcp launch choice: uvx, then docker, then pip; commands carry the server's env", async () => {
  const { chooseLauncher, jupyterMcpCommand } = await import("../src/notebook.js");
  assert.equal(chooseLauncher({ uvx: true, docker: true, pip: true }), "uvx");
  assert.equal(chooseLauncher({ uvx: false, docker: true, pip: true }), "docker");
  assert.equal(chooseLauncher({ uvx: false, docker: false, pip: true }), "pip");
  assert.equal(chooseLauncher({ uvx: false, docker: false, pip: false }), null);
  const uvx = jupyterMcpCommand("http://127.0.0.1:8888", "tok", "uvx");
  assert.equal(uvx.command, "uvx");
  assert.deepEqual(uvx.args, ["jupyter-mcp-server@latest"]);
  assert.equal(uvx.env.JUPYTER_TOKEN, "tok");
  assert.equal(uvx.env.ALLOW_IMG_OUTPUT, "true");
  assert.equal(jupyterMcpCommand("http://h:1", "", "pip").command, "jupyter-mcp-server");
  assert.equal(jupyterMcpCommand("http://h:1", "", "pip").env.JUPYTER_TOKEN, undefined, "no token, no env entry");
  // The open notebook reaches the MCP server by env on every launcher, Docker included (its -e list passes names only).
  assert.ok(jupyterMcpCommand("http://h:1", "t", "docker").args.includes("DOCUMENT_ID"));
  // Through ACode's proxy: node + script, the launcher command behind --, env unchanged.
  const proxied = jupyterMcpCommand("http://h:1", "t", "uvx", { node: "/usr/bin/node", script: "/home/me/.acode/jupyter-mcp-proxy.mjs" });
  assert.equal(proxied.command, "/usr/bin/node");
  assert.deepEqual(proxied.args, ["/home/me/.acode/jupyter-mcp-proxy.mjs", "--", "uvx", "jupyter-mcp-server@latest"]);
  assert.equal(proxied.env.JUPYTER_TOKEN, "t");
  const proxiedDocker = jupyterMcpCommand("http://h:1", "t", "docker", { node: "node", script: "p.mjs" });
  assert.deepEqual(proxiedDocker.args.slice(0, 4), ["p.mjs", "--", "docker", "run"]);
  assert.ok(proxiedDocker.args.includes("DOCUMENT_ID"), "the docker child still receives DOCUMENT_ID");
});

test("open-notebook alias: default, the path, its tail and its file name are the open notebook; others are not", () => {
  const open = "MyProject/app/analysis.ipynb";
  assert.ok(jupyterOpenAlias("default", open));
  assert.ok(jupyterOpenAlias(open, open));
  assert.ok(jupyterOpenAlias("app/analysis.ipynb", open), "a trailing slice of the server-relative path");
  assert.ok(jupyterOpenAlias("analysis.ipynb", open), "the file name an agent in the project folder would guess");
  assert.ok(jupyterOpenAlias("C:\\MyProject\\app\\analysis.ipynb", open), "an absolute path reads the same");
  assert.ok(!jupyterOpenAlias("other.ipynb", open));
  assert.ok(!jupyterOpenAlias("", open));
  assert.ok(!jupyterOpenAlias("default", ""), "nothing open, nothing is an alias");
  assert.ok(!jupyterOpenAlias(undefined, open));
  assert.ok(!jupyterOpenAlias(42, open));
  const guide = jupyterToolsGuide(open);
  assert.match(guide, /MyProject\/app\/analysis\.ipynb/);
  assert.match(guide, /current_notebook/);
  assert.equal(jupyterToolsGuide(""), "");
  assert.ok(JUPYTER_CELL_TOOLS.includes("insert_cell") && JUPYTER_CELL_TOOLS.includes("delete_cell") && JUPYTER_CELL_TOOLS.includes("execute_cell"));
});

test("theme: ACode's dark and light become JupyterLab's own theme names, its other settings kept", () => {
  assert.equal(JUPYTER_THEMES_PLUGIN, "@jupyterlab/apputils-extension:themes");
  assert.equal(jupyterThemeName("dark"), "JupyterLab Dark");
  assert.equal(jupyterThemeName("light"), "JupyterLab Light");
  const merged = mergeJupyterThemeSettings({ theme: "JupyterLab Light", "adaptive-theme": true, "code-font-size": "13px" }, jupyterThemeName("dark"));
  assert.deepEqual(merged, { theme: "JupyterLab Dark", "adaptive-theme": false, "code-font-size": "13px" });
  assert.deepEqual(mergeJupyterThemeSettings({}, jupyterThemeName("light")), { theme: "JupyterLab Light", "adaptive-theme": false });
});

test("speed: python probes and their outcomes are remembered this run, and hidden tabs don't boot their editors", () => {
  // Importing marimo / JupyterLab costs seconds: re-probing on every detect and start made the sheets and the
  // notebook tab wait on python imports again and again (measured: a second detect went from ~5-13 s to ~3 ms).
  const marimo = readFileSync(new URL("../src/runner/marimo.ts", import.meta.url), "utf8");
  assert.match(marimo, /probeCached/, "marimo's import probe is cached per python");
  assert.match(marimo, /installedCache/, "a failed MCP-extra install is not retried by every start");
  assert.match(marimo, /!hasEnvDiff && c\.enabled\) continue/, "an unchanged agent connection is not re-tested on every start");
  const jupyter = readFileSync(new URL("../src/runner/jupyter.ts", import.meta.url), "utf8");
  assert.match(jupyter, /pyFound/, "jupyter's python search is found once, like marimo's");
  assert.match(jupyter, /detectFactsCache/, "jupyter detect's installed facts are remembered");
  assert.match(jupyter, /moduleCache/, "jupyter's import probe is cached per python");
  // A restored layout's hidden tabs must not each boot a full editor (and a hidden tab must not move the server).
  const panel = readFileSync(new URL("../src/client/NotebookPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /existenceReady/, "existence is proven once, theme toggles re-check only the theme");
  assert.match(panel, /if \(!shownOn\) return;/, "prep and reroot wait until the tab is actually shown");
  // The last session stays mounted (hidden) in App, like Code does: leaving a route must not reboot its frames.
  const app = readFileSync(new URL("../src/client/App.tsx", import.meta.url), "utf8");
  assert.match(app, /showKeptSession/, "App keeps the last session mounted across routes");
  const view = readFileSync(new URL("../src/client/SessionView.tsx", import.meta.url), "utf8");
  assert.match(view, /keptHidden/, "a kept-hidden session leaves the title and keys to the route in view");
  // A put-away notebook pane must stay laid out: display:none makes its frame a hidden page (throttled timers, a
  // lapsed socket heartbeat, a dead session on return — the editor reloading and its kernel restarting from scratch).
  const css = readFileSync(new URL("../src/client/tab-groups.css", import.meta.url), "utf8");
  assert.match(css, /data-kind="notebook"\]:not\(\[data-on\]\)/, "hidden notebook panes stay laid out, invisible");
  assert.match(panel, /setBackgroundThrottling/, "the desktop webview's guest is not throttled while put away");
  assert.match(marimo, /--session-ttl/, "marimo sessions outlive a dropped editor connection instead of restarting the kernel");
});

test("opening a notebook asks where, marimo roots at the project, and agents get the shim (edit + run)", () => {
  // Every person-opened .ipynb asks Jupyter / Marimo / text; the bench tree's ask hands its env over so the
  // open-file handler doesn't ask a second time.
  const ask = readFileSync(new URL("../src/client/notebook-ask.ts", import.meta.url), "utf8");
  assert.match(ask, /askNotebookEnv/);
  const host = readFileSync(new URL("../src/client/NotebookChoice.tsx", import.meta.url), "utf8");
  assert.match(host, /NotebookChoiceHost/);
  assert.match(host, /settle\("jupyter"\)/);
  assert.match(host, /settle\("marimo"\)/);
  const app = readFileSync(new URL("../src/client/App.tsx", import.meta.url), "utf8");
  assert.match(app, /<NotebookChoiceHost \/>/);
  const groups = readFileSync(new URL("../src/client/TabGroups.tsx", import.meta.url), "utf8");
  assert.match(groups, /askNotebookEnv\(path\)/, "tab-body file clicks ask before opening a notebook");
  const view = readFileSync(new URL("../src/client/SessionView.tsx", import.meta.url), "utf8");
  assert.match(view, /d\.notebookEnv/, "the open-file handler honours an already-asked environment");
  assert.match(view, /askNotebookEnv\(at\)/, "chat/tree file opens ask too");
  const tree = readFileSync(new URL("../src/client/Tree.tsx", import.meta.url), "utf8");
  assert.match(tree, /notebookEnv: choice/, "the bench tree asks itself and hands the answer over");

  // Marimo's managed server roots at the project folder from the panel, so its file explorer shows the project
  // instead of the whole drive; the panel reports the open .py for the agents' tools.
  const panel = readFileSync(new URL("../src/client/NotebookPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /rootDir: cwd/, "marimo starts rooted at the project folder");
  assert.match(panel, /marimo\.open/, "the panel reports the open marimo notebook");

  // Agents reach Marimo through ACode's shim (stdio), migrated in place from the old direct HTTP connection;
  // the shim auto-resolves the open session and can append a cell.
  const marimo = readFileSync(new URL("../src/runner/marimo.ts", import.meta.url), "utf8");
  assert.match(marimo, /ensureMarimoProxy/);
  assert.match(marimo, /mergeMarimoAutoInstantiate/, "cells run on editor connect in the managed config");
  assert.match(marimo, /mergeMarimoWatcherOnSave/, "agent edits run on save in the managed config");
  assert.match(marimo, /transport: "stdio"/);
  assert.match(marimo, /marimoOpened/);
  const api = readFileSync(new URL("../src/runner/local-api.ts", import.meta.url), "utf8");
  assert.match(api, /"marimo\.open"/);
  const shim = readFileSync(new URL("../src/runner/marimo-proxy.ts", import.meta.url), "utf8");
  assert.match(shim, /marimo_execute/);
  assert.match(shim, /marimo_append_cell/);
  assert.match(shim, /marimo_current_notebook/);

  // Converting onto an existing .py (very often the empty starter) offers open-existing / new-name / replace
  // instead of dead-ending; replace backs the current file up first (runner-side, numbered .bak).
  assert.match(panel, /convertConflict/, "the convert card handles the already-exists conflict");
  assert.match(panel, /altConvertedPath/, "convert-as-new-name is offered");
  assert.match(panel, /convertNow\(convertedPath, true\)/, "replace goes through the overwrite path");
  assert.match(marimo, /\.bak/, "replace backs the existing file up before converting");
  assert.match(api, /params\.overwrite === true/, "the runner API carries the overwrite choice");
});

test("connect to Jupyter is a write, never a read: a GET to a computer is cut off at 35 s, and a first start can take longer", () => {
  // The bug this guards: the sheet sent start/install/detect as GETs when they had no body (api.ts waitFor gives a
  // read through to a computer 35 s), so a start that was still installing said "ACode didn't answer in 35 s." and
  // the agent connection was never added, although the runner finished the job.
  const src = readFileSync(new URL("../src/client/JupyterConnect.tsx", import.meta.url), "utf8");
  const call = src.split("\n").find((l) => l.includes("const post = useCallback")) ?? "";
  assert.match(call, /method: "POST"/);
  assert.match(call, /JSON\.stringify\(body \?\? \{\}\)/);
  assert.doesNotMatch(src, /body \? \{ method: "POST"/, "a bodyless op must not fall back to a GET");
});

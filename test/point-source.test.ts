// Point at it's source mapping (src/client/point-source.ts): from a component function's own text in a minified build to the file,
// line and real name it was written with, through the build's external map, as the open-source edition builds its client
// (client-build.ts: minified names, `sourcemap: "external"`, no sources inside).
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { decodeMappings, lineCol, locate, parseSourceMap, segmentAt, tidySource } from "../src/client/point-source.js";

test("mappings decode as the format says", () => {
  // "AAAA" is all zeros; ";" a new generated line; "IAAI" moves 4 columns on, 4 source columns on.
  const lines = decodeMappings("AAAA,IAAI;AACA");
  assert.deepEqual(lines[0], [[0, 0, 0, 0], [4, 0, 0, 4]]);
  assert.deepEqual(lines[1], [[0, 0, 1, 4]], "relative to the segment before, across lines");
  const map = { sources: ["a.ts"], names: [], lines };
  assert.deepEqual(segmentAt(map, 0, 6), [4, 0, 0, 4]);
  assert.equal(segmentAt(map, 3, 0), null);
  assert.deepEqual(lineCol("ab\ncd\nef", 4), { line: 1, col: 1 });
  assert.equal(tidySource("../../src/client/run-line.tsx"), "src/client/run-line.tsx");
  assert.equal(tidySource("../node_modules/react/index.js"), "node_modules/react/index.js");
});

test("a minified build's components found at their file, line and name", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "point-src-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, "src", "client"), { recursive: true });
  await writeFile(
    path.join(dir, "src", "client", "run-line.tsx"),
    ["// a comment", "export function RunLine({ x }: { x: number }) {", "  return <span className=\"rl\">{x}</span>;", "}", "", "export const Clock = ({ t }: { t: string }) => <b>{t}</b>;", "export const Memo = memo(function Inner() { return null; });", "declare function memo<T>(f: T): T;"].join("\n"),
  );
  await writeFile(path.join(dir, "src", "client", "main.tsx"), `import { RunLine, Clock, Memo } from ${JSON.stringify("./run-line")};\n(globalThis as any).out = [RunLine, Clock, Memo];\n`);
  const r = await build({ entryPoints: [path.join(dir, "src", "client", "main.tsx")], bundle: true, format: "esm", jsx: "automatic", minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: true, sourcemap: "external", sourcesContent: false, outdir: path.join(dir, "out"), write: false, external: ["react/jsx-runtime"], logLevel: "silent" });
  const js = r.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
  const map = parseSourceMap(JSON.parse(r.outputFiles.find((f) => f.path.endsWith(".map"))!.text));
  assert.ok(!js.includes("RunLine"), "names minified, as the shipped client is");
  assert.ok(!js.includes("sourceMappingURL"), "the page never loads the map by itself");
  // What Function.prototype.toString gives for each: its exact text in the bundle.
  const fnAt = (re: RegExp) => js.search(re);
  const runLine = locate(js, fnAt(/function \w\(\{x:/), map);
  assert.deepEqual(runLine, { name: "RunLine", file: "src/client/run-line.tsx", line: 2 });
  const clock = locate(js, fnAt(/\(\{t:\w\}\)=>/), map);
  assert.deepEqual(clock, { name: "Clock", file: "src/client/run-line.tsx", line: 6 });
  // A memo's inner function, its own name dropped by the minifier: still its file and line.
  const inner = locate(js, fnAt(/function\(\)\{return null\}/), map);
  assert.equal(inner?.file, "src/client/run-line.tsx");
  assert.equal(inner?.line, 7);
});

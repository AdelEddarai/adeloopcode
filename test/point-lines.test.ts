// Point at it's side on this computer (src/point-lines.ts; Arun, 2026-12-02): which project holds the file pointed at, and where
// each component named is defined in that project's own copy, never outside the folder.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { folderHolding, lineIn, pointHttp } from "../src/point-lines.js";

test("a file found in a folder, and a component's line in that copy", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "point-lines-"));
  const proj = path.join(dir, "proj");
  await mkdir(path.join(proj, "src", "client"), { recursive: true });
  await writeFile(path.join(proj, "src", "client", "run-line.tsx"), "x");
  const server = http.createServer((req, res) => void pointHttp(req, res, new URL(req.url!, "http://x")).then((done) => done || (res.writeHead(418), res.end())));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => (server.close(), await rm(dir, { recursive: true, force: true })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (p: string, init?: RequestInit) => fetch(base + p, init);
  assert.equal((await call("/api/other")).status, 418, "not its route");
  assert.equal((await call("/api/local/point/has")).status, 418, "asked by POST only");
  const has = (file: string, folders: string[]) => call("/api/local/point/has", { method: "POST", body: JSON.stringify({ file, folders }) }).then((r) => r.json() as Promise<{ folder: string | null }>);
  assert.equal((await has("src/client/run-line.tsx", ["/nowhere", proj])).folder, proj);
  assert.equal((await has("src/client/run-line.tsx:12", [proj])).folder, proj, "a line at its end is read past");
  assert.equal((await has("../etc/passwd", [proj])).folder, null, "never outside the folder");
  assert.equal(await folderHolding("/etc/passwd", [proj]), null);
  // Where a component is in this copy: its definition nearest the build's line, by function, const or class.
  await writeFile(path.join(proj, "src", "client", "run-line.tsx"), ["// one", "function RunLine() {}", "", "", "", "", "const RunLine = 1;", "export class Clock {}", "const RunLineish = 2;"].join("\n"));
  assert.equal(await lineIn(proj, "src/client/run-line.tsx", "RunLine", 1), 2);
  assert.equal(await lineIn(proj, "src/client/run-line.tsx", "RunLine", 9), 7, "the nearer of two");
  assert.equal(await lineIn(proj, "src/client/run-line.tsx", "Clock", 1), 8);
  assert.equal(await lineIn(proj, "src/client/run-line.tsx", "Nowhere", 1), null);
  assert.equal(await lineIn(proj, "../x.tsx", "RunLine", 1), null, "never outside the folder");
  assert.equal(await lineIn(proj, "src/client/run-line.tsx", "a(b", 1), null, "a name, nothing else");
  const placed = (await (await call("/api/local/point/has", { method: "POST", body: JSON.stringify({ file: "src/client/run-line.tsx", folders: [proj], find: [{ file: "src/client/run-line.tsx", name: "Clock", line: 3 }] }) })).json()) as { folder: string; lines: number[] };
  assert.deepEqual(placed, { folder: proj, lines: [8] });
});

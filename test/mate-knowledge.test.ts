import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { addFile, addFolder, addNote, cleanSources, dueForRefresh, knowledgeNote, pageMarkdown, pdfPages, readLink, removeSource, safeName, type KnowledgeSource } from "../src/mate-knowledge.js";
import { changeDiff, changesOf, ensureBaseline, memoryRead, parseSections, peopleIn, recordChange, restoreTo, undoChange } from "../src/mate-memory.js";
import { sourcesOf } from "../src/sources-line.js";
import { crewKnowledge } from "../src/crew-knowledge.js";
import type { Teammate } from "../src/teammates.js";

// Knowledge a crew mate reads, and memory you can trust (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of
// these crew mates as well like we did with artifacts"). Every folder here is a temp one, never the person's ~/Friday.
const temp = () => mkdtemp(path.join(tmpdir(), "friday-know-"));

test("a reply's Sources line is read off its end and its titles split on semicolons", () => {
  assert.deepEqual(sourcesOf("The post is 98 characters.\n\nSources: Brand guide; tryfridaywork.com"), { body: "The post is 98 characters.", sources: ["Brand guide", "tryfridaywork.com"] });
  assert.deepEqual(sourcesOf("Done.\n**Sources:** `Launch plan`; \"Changelog\";  \n\n").sources, ["Launch plan", "Changelog"]);
  // Only the last line: one mid-way is words.
  const mid = "Sources: a; b\nthen more words";
  assert.deepEqual(sourcesOf(mid), { body: mid, sources: [] });
  assert.deepEqual(sourcesOf("Source: one").sources, ["one"]);
  assert.equal(sourcesOf("Sources: x; X; y").sources.length, 2, "the same title once");
  assert.equal(sourcesOf("No line here").sources.length, 0);
});

test("stored sources are checked, and what isn't one is left out", () => {
  const ok = { id: "k1", kind: "link", title: "Site", path: "/x/Knowledge/site.md", url: "https://a.b", refresh: "daily", addedAt: 1, readAt: 2, words: 10 };
  const got = cleanSources([ok, { id: "k2", kind: "video", title: "t", path: "/p" }, null, { kind: "file" }, { ...ok, id: "k3", kind: "file", refresh: "daily" }]);
  assert.equal(got.length, 2);
  assert.equal(got[0]!.refresh, "daily");
  assert.equal(got[1]!.refresh, undefined, "only a page has a schedule");
  assert.equal(cleanSources(Array.from({ length: 40 }, (_, i) => ({ ...ok, id: `k${i}` }))).length, 30);
  assert.equal(safeName("../../etc/passwd"), "passwd");
  assert.equal(safeName(".hidden"), "hidden");
});

test("a page is read again on its schedule, and a failed read waits six hours", () => {
  const day = 86_400_000;
  const s = { id: "k", kind: "link", title: "t", path: "p", url: "https://x", addedAt: 0, readAt: 0 } as KnowledgeSource;
  assert.equal(dueForRefresh(s, 6 * day), false, "weekly by default");
  assert.equal(dueForRefresh(s, 7 * day + 1), true);
  assert.equal(dueForRefresh({ ...s, refresh: "daily" }, day + 1), true);
  assert.equal(dueForRefresh({ ...s, refresh: "never" }, 100 * day), false);
  assert.equal(dueForRefresh({ ...s, triedAt: 8 * day - 3_600_000 }, 8 * day), false);
  assert.equal(dueForRefresh({ ...s, kind: "file" }, 100 * day), false);
});

test("a web page becomes readable Markdown: its title, its headings and lists, no scripts or navigation", () => {
  const html = `<!doctype html><html><head><title>Friday &amp; changelog</title><style>.x{}</style></head><body><nav>Home · Docs</nav><main><h1>Changelog</h1><p>Version 0.4.8 &mdash; <b>Work</b> has docs.</p><ul><li>Docs</li><li>Tables</li></ul><script>alert(1)</script><h2>0.4.7</h2><p>Fixes&#33;</p></main><footer>© us</footer></body></html>`;
  const { title, markdown } = pageMarkdown(html);
  assert.equal(title, "Friday & changelog");
  assert.match(markdown, /^# Changelog/m);
  assert.match(markdown, /^## 0\.4\.7/m);
  assert.match(markdown, /^- Docs$/m);
  assert.match(markdown, /Version 0\.4\.8 — Work has docs\./);
  assert.match(markdown, /Fixes!/);
  assert.doesNotMatch(markdown, /alert|Home · Docs|© us/);
});

test("a link is fetched from a local server, kept as Markdown, read again into the same file, and its failure kept beside the old copy", async () => {
  const folder = await temp();
  let body = "<title>Pricing</title><main><h1>Pricing</h1><p>Solo is free.</p></main>";
  let status = 200;
  const srv = http.createServer((_req, res) => (res.writeHead(status, { "content-type": "text/html; charset=utf-8" }), res.end(body)));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/pricing`;
  try {
    const s = await readLink(folder, url, fetch, undefined, 1000);
    assert.equal(s.kind, "link");
    assert.equal(s.title, "Pricing");
    assert.equal(s.refresh, "weekly");
    assert.ok(s.path.startsWith(path.join(folder, "Knowledge")));
    assert.match(await readFile(s.path, "utf8"), /Solo is free\./);
    body = "<title>Pricing</title><main><p>Solo is still free. Team is $15.</p></main>";
    const again = await readLink(folder, url, fetch, s, 2000);
    assert.equal(again.path, s.path);
    assert.equal(again.id, s.id);
    assert.equal(again.readAt, 2000);
    assert.match(await readFile(s.path, "utf8"), /Team is \$15/);
    status = 500;
    await assert.rejects(readLink(folder, url, fetch, again), /answered 500/);
    assert.match(await readFile(s.path, "utf8"), /Team is \$15/, "the copy read before stays");
    await assert.rejects(readLink(folder, "not a link", fetch), /isn't a link/);
    await assert.rejects(readLink(folder, "file:///etc/passwd", fetch), /Only http/);
  } finally {
    srv.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a file, a note and a folder are kept; removing one takes its copy and never the folder read in place", async () => {
  const folder = await temp();
  const home = await temp();
  try {
    const f = await addFile(folder, "brand guide.md", Buffer.from("# Brand\n\nNo exclamation marks."));
    assert.equal(f.title, "brand guide.md");
    assert.equal(f.words, 5);
    const f2 = await addFile(folder, "brand guide.md", Buffer.from("again"));
    assert.notEqual(f2.path, f.path, "a second file of the same name doesn't overwrite the first");
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >>\n2 0 obj << /Type /Page >>\n3 0 obj << /Type /Page >>\n");
    assert.equal(pdfPages(pdf), 2);
    assert.equal((await addFile(folder, "guide.pdf", pdf)).pages, 2);
    const n = await addNote(folder, { title: "Pricing tiers", text: "Team is $15 a seat.", url: "https://example.com/pricing" });
    assert.equal(n.kind, "note");
    assert.match(await readFile(n.path, "utf8"), /^# Pricing tiers\n\nFrom https:\/\/example\.com\/pricing\n\nTeam is \$15/);
    await assert.rejects(addNote(folder, { text: "  " }), /no text/);
    const dir = path.join(home, "changelog");
    await mkdir(path.join(dir, "old"), { recursive: true });
    await writeFile(path.join(dir, "a.md"), "a");
    await writeFile(path.join(dir, "old", "b.md"), "b");
    await writeFile(path.join(dir, ".DS_Store"), "x");
    const d = await addFolder("~/changelog", 1, home);
    assert.equal(d.path, dir);
    assert.equal(d.files, 2);
    await assert.rejects(addFolder("~", 1, home), /inside your home/);
    await assert.rejects(addFolder("~/nope", 1, home), /no folder/);
    await removeSource(folder, f);
    assert.equal(await stat(f.path).catch(() => null), null);
    await removeSource(folder, d);
    assert.ok(await stat(dir), "a folder read in place is never deleted");
    await removeSource(folder, { ...f, path: path.join(home, "changelog", "a.md") });
    assert.ok(await stat(path.join(dir, "a.md")), "nothing outside Knowledge/ is removed");
  } finally {
    await rm(folder, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});

test("a mate's note lists what it reads with paths and asks for a Sources line", () => {
  assert.equal(knowledgeNote([]), "");
  const note = knowledgeNote([
    { id: "a", kind: "file", title: "Brand guide.pdf", path: "/m/Knowledge/Brand guide.pdf", pages: 24, addedAt: 0, readAt: 0 },
    { id: "b", kind: "link", title: "tryfridaywork.com", path: "/m/Knowledge/site.md", url: "https://tryfridaywork.com", addedAt: 0, readAt: 0 },
    { id: "c", kind: "folder", title: "changelog", path: "/Users/x/changelog", files: 41, addedAt: 0, readAt: 0 },
  ]);
  assert.match(note, /- Brand guide\.pdf \(PDF, 24 pages\): \/m\/Knowledge\/Brand guide\.pdf/);
  assert.match(note, /- tryfridaywork\.com \(web page, from https:\/\/tryfridaywork\.com\): \/m\/Knowledge\/site\.md/);
  assert.match(note, /- changelog \(folder, 41 files\): \/Users\/x\/changelog/);
  assert.match(note, /pdftotext/);
  assert.match(note, /Sources: <title>; <title>/);
});

test("memory is read in its sections, the four first and the rest under Other", () => {
  const md = "# Memory\n\n## People\n- Dana Ruiz runs ops at Acme\n- **Sam** writes the newsletter\n  and the blog\n\n## About you\n- Likes short posts\n\n## Random\n- the build takes 4m\n\nloose line";
  const s = parseSections(md);
  assert.deepEqual(s.map((x) => x.name), ["About you", "People", "Other"]);
  assert.equal(s[1]!.notes.length, 2, "an indented line carries its note on");
  assert.deepEqual(peopleIn(s[1]!.notes), ["Dana", "Sam"]);
  assert.equal(s[2]!.notes.length, 2);
  assert.deepEqual(parseSections("", true).map((x) => x.name), ["About you", "People", "How we work", "Facts"], "every one of the four, empty");
});

test("big memory is read by section: every section's newest notes, and what was left out is said", () => {
  const sec = (name: string, n: number) => `## ${name}\n${Array.from({ length: n }, (_, i) => `- ${name} note ${i} ${"x".repeat(30)}`).join("\n")}`;
  const md = [sec("About you", 5), sec("People", 3), sec("Facts", 300)].join("\n\n");
  const read = memoryRead(md, 6000);
  assert.ok(read.length <= 6000, `under a page (${read.length})`);
  assert.match(read, /^\[Friday\] Your memory \(MEMORY\.md\) is [\d,]+ characters/);
  for (let i = 0; i < 5; i++) assert.ok(read.includes(`About you note ${i} `), "a short section kept whole");
  assert.ok(read.includes("People note 2 "));
  assert.ok(read.includes("Facts note 299 "), "the newest fact");
  assert.ok(!read.includes("Facts note 0 "), "the oldest fact left out");
  assert.match(read, /\d+ older in Facts (is|are) left out/);
  assert.ok(read.indexOf("## About you") < read.indexOf("## Facts"));
  // No headings: its newest part, as before.
  const flat = Array.from({ length: 400 }, (_, i) => `- fact ${i}: ${"x".repeat(20)}`).join("\n");
  assert.ok(memoryRead(flat, 6000).includes("- fact 399:") && !memoryRead(flat, 6000).includes("- fact 0:"));
  assert.equal(memoryRead("- short", 6000), "- short");
});

test("every change to its memory is kept with who made it; one can be looked at, undone or put back", async () => {
  const folder = await temp();
  const mem = path.join(folder, "MEMORY.md");
  try {
    await ensureBaseline(folder);
    assert.equal((await changesOf(folder)).length, 0, "the baseline is no change");
    await writeFile(mem, "## How we work\n- Posts say \"AI teammates\"\n");
    const c1 = await recordChange(folder, "mate");
    assert.ok(c1);
    assert.deepEqual(c1.added, ['Posts say "AI teammates"']);
    assert.deepEqual(c1.sections, ["How we work"]);
    assert.equal(await recordChange(folder, "mate"), null, "nothing new, nothing kept");
    // The person adds a line of their own since.
    await writeFile(mem, "## How we work\n- Posts say \"AI teammates\"\n\n## People\n- Dana runs ops\n");
    const c2 = await recordChange(folder, "you");
    assert.equal(c2!.by, "you");
    const d = await changeDiff(folder, c2!.id);
    assert.ok(d!.diff.some((l) => l.kind === "add" && l.text === "- Dana runs ops"));
    // Undo the mate's change: only its line goes, the person's stays.
    const u = await undoChange(folder, c1.id);
    assert.equal(typeof u, "object");
    const now = await readFile(mem, "utf8");
    assert.doesNotMatch(now, /AI teammates/);
    assert.match(now, /Dana runs ops/);
    assert.match(String(await undoChange(folder, c1.id)), /already undone/);
    const list = await changesOf(folder);
    assert.deepEqual(list.map((c) => c.by), ["undo", "you", "mate"], "newest first");
    assert.ok(list[2]!.undone);
    // A change that took lines away is undone only while nothing changed since.
    await writeFile(mem, "## People\n- Dana runs ops at Acme\n");
    const c3 = (await recordChange(folder, "mate"))!;
    assert.equal(c3.removed, 1);
    await writeFile(mem, "## People\n- Dana runs ops at Acme\n- Sam too\n");
    assert.match(String(await undoChange(folder, c3.id)), /changed since/);
    // Put back as it was after the person's change.
    const r = await restoreTo(folder, c2!.id);
    assert.equal(typeof r, "object");
    assert.match(await readFile(mem, "utf8"), /Dana runs ops\n/);
    assert.equal((await changesOf(folder))[0]!.by, "restore");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("history keeps the last 200 changes and their snapshots", async () => {
  const folder = await temp();
  try {
    await ensureBaseline(folder);
    for (let i = 0; i < 205; i++) (await writeFile(path.join(folder, "MEMORY.md"), `- line ${i}\n`), await recordChange(folder, "mate", "MEMORY.md", 1000 + i));
    const list = await changesOf(folder);
    assert.equal(list.length, 200);
    assert.equal(await changeDiff(folder, list.at(-1)!.id).then((d) => !!d), true);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a mate's turn that added to its memory is said under its reply, and Undo from that line says Undone there", async () => {
  const folder = await temp();
  let t: Teammate = { id: "ivy1", name: "Ivy", tool: "claude", folder, lane: "l1", created: 0 } as Teammate;
  const said: { sid: string; lane: string; body: Record<string, unknown> }[] = [];
  const k = crewKnowledge({
    get: async () => t,
    list: async () => [t],
    update: async (_id, fn) => (t = fn(t) ?? t),
    lock: (_id, fn) => fn(),
    mateOn: async (_sid, lane) => (lane === "l1" ? t : null),
    say: async (sid, lane, body) => void said.push({ sid, lane, body: body as never }),
    laneOf: async () => "l1",
    refolded: async () => {},
    fetcher: fetch,
    memoryFile: "MEMORY.md",
  });
  try {
    const note = await k.withNote(async () => ({ note: "base", preamble: [] }))("s1", "l1");
    assert.match(note!.note, /^base\nKeep your memory in sections/);
    await writeFile(path.join(folder, "MEMORY.md"), "## About you\n- Wants posts under 100 characters\n");
    const c = await k.afterRun("s1", "l1");
    assert.ok(c);
    assert.equal(said.length, 1);
    assert.equal(said[0]!.body.type, "mate.learned");
    assert.deepEqual(said[0]!.body.lines, ["Wants posts under 100 characters"]);
    assert.equal(await k.afterRun("s1", "other"), null, "not a mate's lane");
    const v = await k.view(t);
    assert.equal(v.learned.length, 1);
    assert.equal(v.sections.find((s) => s.name === "About you")!.count, 1);
    const r = await k.http(t, "POST", "memory/undo", { change: c.id, sid: "s1", seq: 42 });
    assert.equal(r.status, 200);
    assert.deepEqual({ type: said[1]!.body.type, undone: said[1]!.body.undone, of: said[1]!.body.of }, { type: "mate.learned", undone: true, of: 42 });
    assert.doesNotMatch(await readFile(path.join(folder, "MEMORY.md"), "utf8"), /100 characters/);
    // A note from the browser extension's "add to knowledge", then in its note.
    const add = await k.http(t, "POST", "knowledge", { title: "Selected", text: "Pulse ships Thursday.", url: "https://example.com/a" });
    assert.equal(add.status, 200);
    assert.equal(t.knowledge?.length, 1);
    const withK = await k.withNote(async () => ({ note: "base", preamble: [] }))("s1", "l1");
    assert.match(withK!.note, /- Selected \(saved note\): .*Knowledge/);
    const gone = await k.http(t, "DELETE", `knowledge/${t.knowledge![0]!.id}`, {});
    assert.equal(gone.status, 200);
    assert.equal(t.knowledge?.length, 0);
    assert.equal((await k.http(t, "POST", "knowledge", {})).status, 400);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

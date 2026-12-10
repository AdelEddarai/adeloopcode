// Crew artifacts (Arun, 2026-11-30: "instead of just boring and repeating MD files what if they are able to create artifacts
// instead", "crews can work together on this"): what mates make lives in the room's Work panel, changes a passage at a time, each
// change marked as its mate's until the person keeps or undoes it, and the pointer follows what a mate is typing into one.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyEdits, ArtifactStore, artifactTools, kindOf, mergeEdit, undoIn } from "../src/artifacts.js";
import { artDelta, claude, type AdapterOut, type TurnSpec } from "../src/runner/adapters.js";
import { artifactAct, artifactDraft, draftingWords, partialString } from "../src/step-words.js";
import { withDraftParts } from "../src/live-draft.js";
import { streamsAfter, type Streams } from "../src/client/useSession.js";
import { cleanArt } from "../src/engine/hub.js";

const ivy = { lane: "l-ivy", name: "Ivy" };
const rex = { lane: "l-rex", name: "Rex" };

async function withStore(fn: (s: ArtifactStore) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "friday-artifacts-"));
  try {
    await fn(new ArtifactStore(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("an edit changes the one passage it quotes, and nothing when the passage is missing or twice there", () => {
  assert.deepEqual(applyEdits("a 38% b", [{ find: "38%", replace: "41%" }]), { body: "a 41% b", changes: [{ before: "38%", after: "41%" }] });
  assert.match((applyEdits("a b", [{ find: "c", replace: "d" }]) as { error: string }).error, /isn't in it/);
  assert.match((applyEdits("x x", [{ find: "x", replace: "y" }]) as { error: string }).error, /more than once/);
  assert.match((applyEdits("x", [{ find: "x", replace: "y" }, { find: "z", replace: "w" }]) as { error: string }).error, /Edit 2/, "the lot stops at a bad one");
  assert.equal(undoIn("a 41% b", { before: "38%", after: "41%" }), "a 38% b");
  assert.match((undoIn("a 42% b", { before: "38%", after: "41%" }) as { error: string }).error, /changed since/);
  assert.deepEqual(kindOf("slides"), { kind: "doc", meta: { format: "slides" } });
  assert.deepEqual(kindOf("spreadsheet"), { kind: "table" });
  assert.deepEqual(kindOf("html"), { kind: "app" });
  assert.deepEqual(kindOf("canvas"), { kind: "canvas" }, "a word ending in s isn't cut to canva");
  assert.deepEqual(kindOf("boards"), { kind: "table", meta: { view: "board" } });
  assert.equal(kindOf("poem"), null);
});

test("two mates on one artifact: both changes land, each marked as its own, kept or undone by the person", () =>
  withStore(async (s) => {
    const a = await s.make("room", ivy, "doc", "Launch brief", "# Pulse\n\nTeams lose 38% of their week.\n\nThe hero is the brief.");
    // At once: one after the other, never one lost.
    const [r1, r2] = await Promise.all([s.edit("room", a.id, rex, { edits: [{ find: "38%", replace: "41%" }] }), s.edit("room", a.id, ivy, { edits: [{ find: "the brief.", replace: "the brief, before stand-up." }] })]);
    assert.ok(r1 && !("error" in r1) && r2 && !("error" in r2));
    const now = (await s.get("room", a.id))!;
    assert.match(now.body, /41%/);
    assert.match(now.body, /before stand-up/);
    assert.equal(now.version, 3);
    assert.deepEqual(now.changes.map((c) => c.name).sort(), ["Ivy", "Rex"]);
    assert.deepEqual(now.hands.map((h) => h.name), ["Ivy", "Rex"]);
    const rexs = now.changes.find((c) => c.name === "Rex")!;
    const back = await s.undo("room", a.id, rexs.id, { lane: "you", name: "Arun" });
    assert.ok(back && !("error" in back));
    assert.match((back as { body: string }).body, /38%/);
    await s.keep("room", a.id);
    assert.equal((await s.get("room", a.id))!.changes.length, 0);
    const restored = await s.restore("room", a.id, 1, { lane: "you", name: "Arun" });
    assert.ok(restored && !("error" in restored));
    assert.doesNotMatch((restored as { body: string }).body, /stand-up/);
    assert.equal((await s.summaries("room"))[0]!.title, "Launch brief");
    assert.deepEqual(await s.summaries("elsewhere"), [], "each session has its own");
  }));

test("an artifact is found however an agent names it: no name in a room with one, an id without its ending, a title written as an id, or under id or name (2026-12-07)", () =>
  withStore(async (s) => {
    const t = artifactTools(s, async (sid) => ({ sid, who: ivy }));
    await t.call("room", "l-ivy", "make_artifact", { kind: "doc", title: "PeerPush launch post", content: "Hello." });
    assert.match((await t.call("room", "l-ivy", "read_artifact", {})).output, /"PeerPush launch post"/, "the room's only one");
    assert.match((await t.call("room", "l-ivy", "read_artifact", { artifact: "peerpush-launch-post" })).output, /"PeerPush launch post"/);
    assert.match((await t.call("room", "l-ivy", "read_artifact", { id: "PeerPush launch post" })).output, /"PeerPush launch post"/);
    await t.call("room", "l-ivy", "make_artifact", { kind: "doc", title: "Reddit drafts", content: "Hi." });
    const none = await t.call("room", "l-ivy", "read_artifact", {});
    assert.equal(none.isError, true, "two now: it has to say which");
    assert.match(none.output, /Say which artifact[\s\S]*Reddit drafts/);
    assert.match((await t.call("room", "l-ivy", "edit_artifact", { name: "reddit drafts", edits: [{ find: "Hi.", replace: "Hey." }] })).output, /Changed "Reddit drafts"/);
  }));

test("the tools: made, listed, read, changed by title, noted; a page must be HTML; outside a crew, none", () =>
  withStore(async (s) => {
    const t = artifactTools(s, async (sid, lane) => (sid === "room" ? { sid, who: lane === "l-rex" ? rex : ivy } : null));
    assert.equal(await t.offered("room"), true);
    assert.equal(await t.offered("code"), false);
    assert.equal((await t.call("code", "main", "list_artifacts", {})).isError, true);
    assert.match((await t.call("room", "l-ivy", "make_artifact", { kind: "page", title: "Site", content: "just words" })).output, /HTML/);
    const made = await t.call("room", "l-ivy", "make_artifact", { kind: "doc", title: "Launch brief", content: "Teams lose 38%." });
    assert.equal(made.isError, undefined);
    assert.match((await t.call("room", "l-rex", "list_artifacts", {})).output, /Launch brief.*made by Ivy/);
    assert.equal((await t.call("room", "l-rex", "edit_artifact", { artifact: "launch brief", edits: [{ find: "38%", replace: "41%" }] })).isError, undefined);
    const read = await t.call("room", "l-ivy", "read_artifact", { artifact: "Launch brief" });
    assert.match(read.output, /41%/);
    assert.match(read.output, /Rex wrote "41%"/);
    assert.match((await t.call("room", "l-rex", "note_artifact", { artifact: "Launch brief", quote: "41%", text: "This year's survey." })).output, /Pinned/);
    assert.match((await t.call("room", "l-ivy", "read_artifact", { artifact: "Launch brief" })).output, /Rex on "41%": This year's survey/);
    assert.equal((await t.call("room", "l-ivy", "edit_artifact", { artifact: "Nope", edits: [{ find: "a", replace: "b" }] })).isError, true);
  }));

test("a mate typing into an artifact: which one, the passage, and what it has typed so far", () => {
  assert.equal(artifactAct("mcp__friday__edit_artifact"), "edit");
  assert.equal(artifactAct("make_artifact"), "make");
  assert.equal(artifactAct("list_artifacts"), "list");
  assert.equal(artifactAct("Edit"), null);
  assert.deepEqual({ ...partialString('{"a":"he\\"llo","b":"wor', "b"), end: 0 }, { value: "wor", open: true, end: 0 });
  assert.equal(partialString('{"a":"x\\', "a")!.value, "x", "an escape cut in half");
  const p = '{"artifact":"Launch brief","edits":[{"find":"38%","replace":"41% of their wee';
  assert.deepEqual(artifactDraft("mcp__friday__edit_artifact", p), { act: "edit", ref: "Launch brief", find: "38%", typing: "41% of their wee", replace: "41% of their wee", open: true });
  assert.equal(artifactDraft("edit_artifact", '{"artifact":"Laun'), null, "not named yet");
  assert.deepEqual(artifactDraft("make_artifact", '{"kind":"doc","title":"Pricing","content":"# Pri'), { act: "make", ref: "Pricing", kind: "doc", typing: "# Pri" });
  assert.equal(draftingWords("mcp__friday__make_artifact", '{"kind":"doc","title":"Pricing"'), "Making Pricing");
  assert.equal(draftingWords("edit_artifact", '{"artifact":"Launch brief"'), "Changing Launch brief");
  // Two edits: the pointer is on the second once its passage is quoted whole.
  const two = '{"artifact":"B","edits":[{"find":"one","replace":"1"},{"find":"two","replace":"2 and';
  assert.deepEqual(artifactDraft("edit_artifact", two), { act: "edit", ref: "B", find: "two", typing: "2 and", replace: "2 and", open: true });
  assert.deepEqual(withDraftParts(artifactDraft("edit_artifact", two), two)!.edits, [{ find: "one", replace: "1" }], "the edits before, whole, to draw landed");
  // Drawn as the thing itself (work-live.tsx): a table's view as it will open, a canvas written anew in full.
  const chart = '{"kind":"table","title":"T","view":"chart","chart":{"x":"Week","y":["Sign';
  assert.deepEqual(withDraftParts(artifactDraft("make_artifact", chart), chart), { act: "make", ref: "T", kind: "table", view: { view: "chart", chart: { x: "Week", y: ["Sign"] } } });
  const redraw = artifactDraft("edit_artifact", `{"artifact":"Board","content":"{\\"items\\":[${"x".repeat(900)}`)!;
  assert.equal(redraw.typing!.length, 600);
  assert.ok(redraw.content!.startsWith('{"items":[') && redraw.content!.length > 900);
});

test("the pointer's deltas: sent as it types on, a few letters at a time, through to the page's streams", () => {
  const d = { tool: "edit_artifact", json: "", said: "" };
  const out: AdapterOut[] = [];
  for (const chunk of ['{"artifact":"B",', '"edits":[{"find":"x",', '"replace":"a', "b", "cdefgh", "ijk"]) {
    d.json += chunk;
    out.push(...artDelta(d, draftingWords(d.tool, d.json)));
  }
  const arts = out.map((o) => (o.kind === "delta" ? o.art : undefined));
  assert.deepEqual(arts.at(-1), { act: "edit", ref: "B", find: "x", typing: "abcdefgh", replace: "abcdefgh", open: true }, "the last sent");
  assert.ok(out.length < 6, "not every chunk");
  assert.deepEqual(cleanArt({ act: "edit", ref: "B", typing: "x", evil: 1 }), { act: "edit", ref: "B", typing: "x" });
  assert.equal(cleanArt({ act: "rm", ref: "B" }), null);
  let st: Streams = {};
  st = streamsAfter(st, { kind: "delta", channel: "tool", text: "Changing B", art: { act: "edit", ref: "B", typing: "ab" }, lane: "l-rex" });
  assert.equal(st["l-rex"]!.art!.typing, "ab");
  st = streamsAfter(st, { kind: "delta", channel: "text", text: "Done.", lane: "l-rex" });
  assert.equal(st["l-rex"]!.art, undefined, "its words after mean it finished");
});

test("Claude Code writing an artifact's text: the pointer follows past where a file's words stop", () => {
  const parse = claude.parser({ prompt: "hi", system: "", mode: "full" } as unknown as TurnSpec);
  const feed = (m: unknown) => parse(JSON.stringify(m));
  feed({ type: "stream_event", event: { type: "message_start" } });
  feed({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "mcp__friday__make_artifact" } } });
  const big = "x".repeat(5000);
  let last: AdapterOut | undefined;
  for (const c of ['{"kind":"doc","title":"Plan","content":"', big, "THE END"]) {
    const o = feed({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: c } } });
    if (o.length) last = o.at(-1);
  }
  // Made from the top, so the whole of it so far, sent as it grows: past where a file's words stop following (4,000).
  assert.ok(last && last.kind === "delta" && (last.art?.typing?.length ?? 0) > 4500, "typed past 4000 characters");
});

// Artifacts by default for everything but code (Arun, 2026-11-30: "they should all default to artifacts expect for when coding"):
// a crew mate's note says so where the file rule was, and its content work is told to make artifacts, not .md files.
test("a crew mate is told to make artifacts, not files, for everything but code", async () => {
  const { FILES_RULE, teammateNote } = await import("../src/teammates.js");
  const { ARTIFACT_NOTE } = await import("../src/artifacts.js");
  const { teamWorkNote, useCrewArtifacts, TEAM_WORK_NOTE } = await import("../src/engine/work.js");
  const note = teammateNote({ id: "t1", name: "Ivy", role: "Writer", tool: "claude", folder: "/tmp/ivy", lane: "l1", created: 0 } as never, [] as never);
  const text = typeof note === "string" ? note : JSON.stringify(note);
  assert.ok(text.includes(FILES_RULE), "the base note carries the file rule the app swaps out");
  assert.match(ARTIFACT_NOTE, /unless it is code/);
  assert.match(ARTIFACT_NOTE, /never in a sources\.md/);
  assert.equal(teamWorkNote(), TEAM_WORK_NOTE, "no artifacts kept: as before");
  useCrewArtifacts(true);
  assert.match(teamWorkNote(), /make_artifact/);
  assert.doesNotMatch(teamWorkNote(), /sources\.md|Markdown \(\.md\)/);
  useCrewArtifacts(false);
});

// Your own edit, saved over a version a mate has changed since (Arun, 2026-11-30: "be able edit them as well"): theirs stays, yours
// goes in where you made it; the same passage changed by both is a conflict, never one lost in silence.
test("your edit is put in with a mate's change made meanwhile", () =>
  withStore(async (s) => {
    assert.equal(mergeEdit("a b c", "a B c", "a b c"), "a B c");
    assert.equal(mergeEdit("one two three", "one 2 three", "zero one two three four"), "zero one 2 three four", "theirs around it stays");
    assert.equal(mergeEdit("Teams lose 38%.\n\nRollout soon.", "Teams lose 38%.\n\nRollout plan soon.", "Teams lose 41%.\n\nRollout soon."), "Teams lose 41%.\n\nRollout plan soon.");
    assert.equal(mergeEdit("x 38% y", "x 40% y", "x 41% y"), null, "the same passage: a conflict");
    const a = await s.make("room", ivy, "doc", "Brief", "Teams lose 38%.\n\n## Rollout\n\nSoon.");
    await s.edit("room", a.id, rex, { edits: [{ find: "38%", replace: "41%" }] });
    const mine = await s.write("room", a.id, { lane: "you", name: "Arun" }, { body: "Teams lose 38%.\n\n## Rollout plan\n\nSoon.", base: 1 });
    assert.ok(mine && !("error" in mine));
    assert.equal((mine as { body: string }).body, "Teams lose 41%.\n\n## Rollout plan\n\nSoon.");
    assert.equal((mine as { changes: unknown[] }).changes.length, 1, "Rex's change still his to keep");
    const clash = await s.write("room", a.id, { lane: "you", name: "Arun" }, { body: "Teams lose 40%.\n\n## Rollout\n\nSoon.", base: 1 });
    assert.ok(clash && "conflict" in clash, "the same number changed by both");
    const forced = await s.write("room", a.id, { lane: "you", name: "Arun" }, { body: "Teams lose 40%.", base: 1, force: true });
    assert.equal((forced as { body: string }).body, "Teams lose 40%.");
  }));

test("the four kinds: an old kind read as one of them, a table changed by row and column, a form's questions, slides cut and put back", async () => {
  const { fromOldKind, applyTableOps, tableOf, questionsOf, slidesOf, replaceSlide, reorderSlides, canvasOf } = await import("../src/artifact-model.js");
  assert.deepEqual(fromOldKind("page"), { kind: "app" });
  assert.deepEqual(fromOldKind("sheet"), { kind: "table" });
  assert.deepEqual(fromOldKind("deck"), { kind: "doc", meta: { format: "slides" } });
  const csv = "Plan,Seat,Yearly\nSolo,$0,$0\nTeam,$15,$144";
  const r = applyTableOps(csv, { set: [{ row: "Team", column: "yearly", value: "$182" }], add: [{ plan: "Business", seat: "$30" }], columns: { add: ["Owner"] } });
  assert.ok(!("error" in r));
  const t = tableOf((r as { body: string }).body);
  assert.deepEqual(t.cols, ["Plan", "Seat", "Yearly", "Owner"]);
  assert.deepEqual(t.rows[1], ["Team", "$15", "$182", ""]);
  assert.deepEqual(t.rows[2], ["Business", "$30", "", ""]);
  assert.match((applyTableOps(csv, { set: [{ row: "Nope", column: "Seat", value: "1" }] }) as { error: string }).error, /no row/);
  assert.match((applyTableOps(csv, { set: [{ row: "2", column: "Price", value: "1" }] }) as { error: string }).error, /no column/);
  const qs = questionsOf(tableOf("Useful?,On,Why\n5,Laptop,x\n4,Phone,y\n4,Laptop,z"), { questions: { Why: { type: "long" } } });
  assert.deepEqual(qs.map((q) => q.type), ["rating", "choice", "long"]);
  assert.deepEqual(qs[1]!.options, ["Laptop", "Phone"]);
  const md = "# One\n\nHi\n\n---\n\n## Two\n\n- a\n\nNotes: say a\n";
  const sl = slidesOf(md);
  assert.equal(sl.length, 2);
  assert.equal(sl[1]!.notes, "say a");
  const next = replaceSlide(md, 1, "## Two\n\n- b", "say b");
  assert.equal(slidesOf(next)[1]!.body, "## Two\n\n- b");
  assert.equal(slidesOf(next)[1]!.notes, "say b");
  assert.equal(slidesOf(next)[0]!.body, "# One\n\nHi", "the other slide stays");
  assert.equal(slidesOf(replaceSlide(md, 2, "## Three", "")).length, 3, "a slide added after the last");
  assert.deepEqual(slidesOf(reorderSlides(md, [1, 0])).map((x) => x.body.split("\n")[0]), ["## Two", "# One"]);
  // A deck cut at its headings: a slide added keeps the others apart, and a heading typed away doesn't move the edit onto the next.
  const heads = "# One\n\na\n\n## Two\n\nb\n\n## Three\n\nc\n";
  assert.deepEqual(slidesOf(replaceSlide(heads, 3, "## Four", "")).map((x) => x.body.split("\n")[0]), ["# One", "## Two", "## Three", "## Four"]);
  let typed = replaceSlide(heads, 1, "N", "");
  typed = replaceSlide(typed, 1, "No", "");
  assert.deepEqual(slidesOf(typed).map((x) => x.body), ["# One\n\na", "No", "## Three\n\nc"]);
  assert.equal(canvasOf("nope"), null);
  assert.equal(canvasOf('{"items":[{"type":"note","text":"a"}],"links":[{"from":"i1","to":"zz"}]}')!.links.length, 0, "a line to nothing is dropped");
});

test("the tools on the four kinds: made with its format, a table's cell set by name and marked a row at a time, a question answered", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "friday-art-kinds-"));
  const store = new ArtifactStore(dir);
  const crew = [{ lane: "l1", name: "Ivy" }, { lane: "l2", name: "Rex" }];
  const tools = artifactTools(store, async (_sid, lane) => ({ sid: "s1", who: crew.find((c) => c.lane === lane) ?? crew[0]!, crew }));
  let r = await tools.call("s1", "l1", "make_artifact", { kind: "email", title: "Waitlist email", content: "Hi,\n\nIt's here.", email: { to: "Waitlist", subject: "It's here", channel: "mail" } });
  assert.ok(!r.isError, r.output);
  assert.match(r.output, /doc, email/);
  const mail = (await store.list("s1"))[0]!;
  assert.equal(mail.kind, "doc");
  assert.deepEqual(mail.meta, { format: "email", email: { channel: "mail", to: "Waitlist", subject: "It's here" } });
  r = await tools.call("s1", "l1", "make_artifact", { kind: "table", title: "Pricing", content: "Plan,Seat\nSolo,$0\nTeam,$15" });
  r = await tools.call("s1", "l2", "update_table", { artifact: "Pricing", set: [{ row: "Team", column: "Seat", value: "$19" }] });
  assert.ok(!r.isError, r.output);
  const p = (await store.find("s1", "Pricing"))!;
  assert.equal(p.body, "Plan,Seat\nSolo,$0\nTeam,$19");
  assert.deepEqual(p.changes.map((c) => [c.name, c.before, c.after]), [["Rex", "Team,$15", "Team,$19"]], "Rex's change, a row at a time");
  r = await tools.call("s1", "l2", "update_table", { artifact: "Waitlist email", set: [{ row: "1", column: "a", value: "b" }] });
  assert.ok(r.isError, "a doc isn't a table");
  // The person's question on it, answered by the mate: under the note.
  const n = await store.note("s1", p.id, { lane: "you", name: "Arun" }, "Why $19?", "$19");
  assert.ok(n && !("error" in n) && n.kind === "question");
  r = await tools.call("s1", "l2", "note_artifact", { artifact: "Pricing", text: "The survey says so.", reply: (n as { id: string }).id });
  assert.ok(!r.isError, r.output);
  assert.equal((await store.find("s1", "Pricing"))!.notes[0]!.replies![0]!.text, "The survey says so.");
  // A form's answer: the person's row, not a change to keep.
  const f = await store.make("s1", crew[0]!, "table", "Survey", "Useful?,Why\n");
  const a = await store.answer("s1", f.id, { lane: "you", name: "Arun" }, { "Useful?": "5", Why: "Fast" });
  assert.ok(a && !("error" in a));
  assert.equal((a as { body: string }).body, "Useful?,Why\n5,Fast");
  assert.equal((a as { changes: unknown[] }).changes.length, 0);
  // How it is shown, set by the person: merged, not a version.
  const m = await store.setMeta("s1", mail.id, { email: { sendAt: "2026-12-01T09:00:00.000Z" } });
  assert.equal(m!.meta!.email!.subject, "It's here");
  assert.equal(m!.meta!.email!.sendAt, "2026-12-01T09:00:00.000Z");
  assert.equal(m!.version, 1);
});

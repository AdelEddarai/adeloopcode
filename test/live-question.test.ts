// A coding tool's own question to the person, mid-turn (live-question.ts): Claude Code's AskUserQuestion and Codex's
// requestUserInput go to the person while somebody is there, in every mode, and are answered "decide for yourself" only when
// nobody is (Away, a crew's room).
import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeAnswerInput, claudeQuestions, codexAnswers, codexQuestions, NO_ANSWER, NOBODY_ANSWERED, questionItem, someoneThere, splitAnswer } from "../src/live-question.js";
import { askReply, parseAsks } from "../src/ask-parse.js";
import { ADAPTERS, DECIDE_YOURSELF, type AdapterOut, type TurnSpec } from "../src/runner/adapters.js";

const claudeInput = {
  questions: [
    { question: "Which database?", header: "DB", multiSelect: false, options: [{ label: "Postgres", description: "The one we run" }, { label: "SQLite" }] },
    { question: "Keep the old table?", header: "Old", multiSelect: false, options: [{ label: "Yes" }, { label: "No" }] },
  ],
};

test("Claude Code's questions read as the card's, numbered when there are several, and answered by each question's text", () => {
  const asks = claudeQuestions(claudeInput);
  assert.deepEqual(asks[0], { n: 1, question: "Which database?", options: [{ key: "a", label: "Postgres", detail: "The one we run" }, { key: "b", label: "SQLite" }] });
  assert.equal(asks[1]!.n, 2);
  assert.equal(questionItem(asks), "Which database?");
  // As the card says them (askReply), back as each question's answer: the option's label, or the person's own words.
  const said = askReply(asks, [{ key: "a", label: "Postgres" }, { text: "Yes, for a week" }]);
  assert.deepEqual(claudeAnswerInput(claudeInput, asks, said).answers, { "Which database?": "Postgres", "Keep the old table?": "Yes, for a week" });
  // One left blank: the tool is told to decide that one itself.
  assert.deepEqual(claudeAnswerInput(claudeInput, asks, "1: b, SQLite").answers, { "Which database?": "SQLite", "Keep the old table?": NO_ANSWER });
  // Words typed in the box, numbering nothing, answer every question.
  assert.deepEqual(splitAnswer(asks, "Whatever is simplest"), ["Whatever is simplest", "Whatever is simplest"]);
  // One question: a bare letter is its option.
  const one = claudeQuestions({ questions: [claudeInput.questions[0]] });
  assert.equal(one[0]!.n, undefined);
  assert.deepEqual(splitAnswer(one, "b"), ["SQLite"]);
  assert.deepEqual(splitAnswer(one, "b, SQLite"), ["SQLite"]);
  assert.deepEqual(splitAnswer(one, "Postgres, but on a new port"), ["Postgres, but on a new port"]);
  // A shape it doesn't know: nothing to ask, so the runner tells it to decide.
  assert.deepEqual(claudeQuestions({ question: "old shape" }), []);
});

test("Codex's requestUserInput reads the same, and answers go back by each question's id", () => {
  const { asks, ids } = codexQuestions({ questions: [{ id: "q1", header: "Scope", question: "Only the API?", options: [{ label: "API only", description: "" }, { label: "API and UI", description: "Both" }] }, { id: "q2", header: "Name", question: "" }, { header: "no id", question: "dropped" }] });
  assert.deepEqual(ids, ["q1", "q2"]);
  assert.deepEqual(asks.map((a) => a.question), ["Only the API?", "Name"]);
  assert.deepEqual(codexAnswers(ids, asks, "1: b, API and UI\n2: friday-api"), { q1: { answers: ["API and UI"] }, q2: { answers: ["friday-api"] } });
});

test("Claude Code keeps its question tool in Full access while somebody is there to answer it; Away, it is not offered", () => {
  const spec = (s: Partial<TurnSpec> = {}): TurnSpec => ({ prompt: "Go", resumeId: null, mode: "full", system: "", ...s });
  const disallowed = (a: string[]) => a.flatMap((x, i) => (x === "--disallowedTools" ? [a[i + 1]] : []));
  assert.deepEqual(disallowed(ADAPTERS.claude.args(spec({ ask: true, person: true }))), [], "somebody there: its question waits for them");
  assert.deepEqual(disallowed(ADAPTERS.claude.args(spec({ ask: true }))), ["AskUserQuestion"], "nobody there (Away, a crew's room): as before");
  assert.deepEqual(disallowed(ADAPTERS.claude.args(spec({ person: true }))), ["AskUserQuestion"], "a cold Claude Code can't be answered mid-turn");
  assert.ok(ADAPTERS.claude.args(spec({ ask: true, person: true })).includes("--permission-prompt-tool"));
});

function codex(spec: Partial<TurnSpec>) {
  const c = ADAPTERS.codex;
  const t: TurnSpec = { prompt: "Fix it", resumeId: null, mode: "full", system: "", ...spec };
  const sent: Record<string, any>[] = [JSON.parse(c.stdin(t))];
  const parse = c.parser(t, { cwd: "/work/repo", write: (l) => void sent.push(JSON.parse(l)), end: () => {} });
  const say = (o: Record<string, unknown>): AdapterOut[] => parse(JSON.stringify(o));
  say({ id: 0, result: { userAgent: "codex" } });
  say({ id: sent.at(-1)!.id, result: { thread: { id: "thr_1" } } });
  say({ method: "turn/started", params: { threadId: "thr_1", turn: { id: "turn_1", status: "inProgress" } } });
  return { parse, say, sent, last: () => sent.at(-1)! };
}
const userInput = { id: 12, method: "item/tool/requestUserInput", params: { threadId: "thr_1", turnId: "turn_1", itemId: "u1", questions: [{ id: "q1", header: "Port", question: "Which port?", options: [{ label: "3000", description: "" }, { label: "8080", description: "" }] }] } };

test("Codex: its question goes to the person in Full access and waits; the answer goes back as theirs", () => {
  const s = codex({ ask: true, person: true });
  const out = s.say(userInput);
  const q = out.find((o) => o.kind === "question") as Extract<AdapterOut, { kind: "question" }>;
  assert.ok(q, "put to the person");
  assert.equal(s.last().method, "turn/start", "nothing answered yet: it waits");
  assert.deepEqual(q.asks[0]!.options.map((o) => o.label), ["3000", "8080"]);
  q.reply("b");
  assert.deepEqual(s.last(), { id: 12, result: { answers: { q1: { answers: ["8080"] } } } });
  // Put aside: told nobody answered, never left hanging.
  const again = codex({ ask: true, person: true });
  (again.say({ ...userInput, id: 13 }).find((o) => o.kind === "question") as Extract<AdapterOut, { kind: "question" }>).reply(null);
  assert.deepEqual(again.last(), { id: 13, result: { answers: { q1: { answers: [NOBODY_ANSWERED] } } } });
  // Stopped while it waits: answered so the turn can end.
  const stopped = codex({ ask: true, person: true });
  stopped.say({ ...userInput, id: 14 });
  stopped.parse.cancel?.();
  assert.ok(stopped.sent.some((m) => m.id === 14 && m.result?.answers?.q1), "answered on Stop");
});

test("Codex: nobody there (Away, a crew's room), it is told to decide for itself, as before", () => {
  const s = codex({ ask: true });
  assert.deepEqual(s.say(userInput).filter((o) => o.kind === "question"), []);
  assert.deepEqual(s.last(), { id: 12, result: { answers: { q1: { answers: [DECIDE_YOURSELF] } } } });
});

test("somebody answers a tool's question only where a person is watching", () => {
  assert.equal(someoneThere({}, false), true, "an ordinary session, the person in");
  assert.equal(someoneThere({}, true), false, "Away");
  assert.equal(someoneThere({ team: true }, false), false, "a crew's room");
  assert.equal(someoneThere({ manager: "m1" }, false), false, "a Captain's own session");
  assert.equal(someoneThere({ byCaptain: "m1" }, false), false, "a task a Captain split");
  assert.equal(someoneThere({ unattended: "automation" }, false), false, "an automation's run");
  assert.equal(someoneThere({ unattended: "autopilot" }, false), false, "the pull request autopilot");
});

test("a question taking several picks: Claude Code's multiSelect, or 'all that apply' in its words; the picks go back as labels", () => {
  const input = { questions: [{ question: "Which checks should I add?", header: "Checks", multiSelect: true, options: [{ label: "Lint" }, { label: "Types" }, { label: "Tests" }] }, { question: "Which branch?", header: "Branch", options: [{ label: "main" }, { label: "dev" }] }] };
  const asks = claudeQuestions(input);
  assert.equal(asks[0]!.multi, true);
  assert.equal(asks[1]!.multi, undefined);
  // The card sends the ticked labels as words; a typed "a, c" reads as both.
  assert.deepEqual(splitAnswer(asks, "1: Lint, Tests\n2: b, dev"), ["Lint, Tests", "dev"]);
  assert.deepEqual(splitAnswer(asks, "1: a, c\n2: a"), ["Lint, Tests", "main"]);
  assert.deepEqual((claudeAnswerInput(input, asks, "1: a c\n2: b").answers as Record<string, string>)["Which checks should I add?"], "Lint, Tests");
  const cx = codexQuestions({ questions: [{ id: "q", question: "Select all that apply: which platforms?", options: [{ label: "Mac" }, { label: "Windows" }] }] });
  assert.equal(cx.asks[0]!.multi, true);
  // One option is never several picks.
  assert.equal(claudeQuestions({ questions: [{ question: "Go on?", multiSelect: true, options: [{ label: "Yes" }] }] })[0]!.multi, undefined);
});

test("a question in a reply that asks for all that apply takes several picks", () => {
  const asks = parseAsks("Done with the setup.\n\nWhich of these should I add? (select all that apply)\na. Dark mode\nb. Export to CSV\nc. Keyboard shortcuts");
  assert.equal(asks.length, 1);
  assert.equal(asks[0]!.multi, true);
  assert.equal(parseAsks("Which database should I use?\na. Postgres\nb. SQLite")[0]?.multi, undefined);
});

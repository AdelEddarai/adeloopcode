// A Captain's own settings (captain-prefs.ts) and what they change at run time: the store's checks, the crew's command rules as the
// runner applies them, the tool picks, the plan's shape, bringing work in, quiet days and stepping up (Arun, 2026-12-04: "go with
// your picks and build it all ... be very thorough with this please").
import assert from "node:assert/strict";
import { test } from "node:test";
import { branchFor, cleanCrewRules, cleanPrefs, commandRule, crewRanked, crewRulesOf, keptOut, permsOf, rolePin, type CaptainPrefs } from "../src/captain-prefs.js";
import { ENGINE_TOOLS, type EngineTool } from "../src/types.js";
import { inQuiet, pickCrewTool, readyTasks, roleCanon, stepsUp, toBring, withReview, withTwins, type Plan, type PlanTask, type RankedTool } from "../src/managers.js";
import { ruleVerdict } from "../src/runner/runner.js";

const ok = (x: CaptainPrefs | undefined | string): CaptainPrefs => {
  assert.notEqual(typeof x, "string", String(x));
  return (x ?? {}) as CaptainPrefs;
};

test("settings merge onto what was set, null puts one back to its default, and nonsense is dropped", () => {
  const a = ok(cleanPrefs({ planSize: "small", atOnce: 2, pick: "order", rules: "  Use pnpm.  " }, undefined));
  assert.equal(a.planSize, "small");
  assert.equal(a.atOnce, 2);
  assert.equal(a.rules, "Use pnpm.");
  const b = ok(cleanPrefs({ atOnce: null, planSize: "huge", tries: 9 }, a));
  assert.equal(b.atOnce, undefined, "null resets");
  assert.equal(b.planSize, "small", "an unknown choice keeps what was set");
  assert.ok(b.tries === undefined || (b.tries >= 1 && b.tries <= 3), "tries stay between 1 and 3");
  assert.equal(b.pick, "order", "what wasn't sent stays");
  assert.equal(cleanPrefs(null, a), undefined, "null clears every setting");
});

test("the crew always keeps one tool, and pushing never runs unasked", () => {
  const allOff = Object.fromEntries(ENGINE_TOOLS.map((t) => [t, { off: true }]));
  assert.equal(typeof cleanPrefs({ tools: allOff }, undefined), "string");
  assert.equal(typeof cleanPrefs({ perms: { publish: "allow" } }, undefined), "string");
  const p = ok(cleanPrefs({ perms: { publish: "never", deploy: "never", install: "ask" } }, undefined));
  assert.equal(permsOf(p).publish, "never");
  assert.equal(permsOf(p).install, "ask");
  // Even a record written by hand can't make it run unasked.
  assert.equal(permsOf({ perms: { publish: "allow" } }).publish, "ask");
  assert.equal(cleanCrewRules({ classes: { publish: "allow" }, keepOut: [] })!.classes.publish, "ask");
});

test("by default routine commands run and only shipping asks (crew-asks-only-important)", () => {
  const r = crewRulesOf(undefined);
  assert.equal(commandRule("npm test", r).level, "allow");
  assert.equal(commandRule("npm install left-pad", r).level, "allow");
  assert.equal(commandRule("rm -rf build", r).level, "allow");
  assert.equal(commandRule("git push origin friday/x", r).level, "ask");
  assert.equal(commandRule("gh pr create --fill", r).level, "ask");
});

test("a command is as strict as its strictest part, and kept-out paths are never changed", () => {
  const r = crewRulesOf({ perms: { deploy: "never", install: "ask" }, keepOut: ["infra/**", ".env*"] });
  assert.deepEqual(commandRule("npm test && npm install x", r), { level: "ask", kind: "install" });
  assert.equal(commandRule("vercel deploy --prod", r).level, "never");
  const rm = commandRule("rm infra/main.tf", r);
  assert.equal(rm.level, "never");
  assert.equal(rm.path, "infra/main.tf");
  assert.equal(commandRule("echo KEY=1 > .env.local", r).level, "never");
  assert.equal(commandRule("cat infra/main.tf", r).level, "allow", "reading a kept-out file is fine");
});

test("kept-out globs match from the project root, inside a copy, and bare names at any depth", () => {
  assert.ok(keptOut("infra/main.tf", ["infra/**"]));
  assert.ok(keptOut("/Users/x/shop/infra/modules/a.tf", ["infra/**"]));
  assert.ok(keptOut("/Users/x/.friday/worktrees/shop-2/infra/a.tf", ["infra/**"]));
  assert.ok(keptOut("apps/web/.env.local", [".env*"]));
  assert.ok(!keptOut("src/infra.ts", ["infra/**"]));
  assert.ok(!keptOut("src/env.ts", [".env*"]));
});

test("the runner answers a crew mate's asks by its Captain's rules", () => {
  const r = crewRulesOf({ perms: { deploy: "never" }, keepOut: ["infra/**"] });
  assert.equal(ruleVerdict("Bash", { command: "npm test" }, r).kind, "run");
  const push = ruleVerdict("Bash", { command: "git push -u origin friday/x" }, r);
  assert.equal(push.kind, "ask");
  assert.equal(push.kind === "ask" && push.tag, "rule");
  assert.equal(ruleVerdict("Bash", { command: "kubectl apply -f k8s/" }, r).kind, "never");
  assert.equal(ruleVerdict("Write", { file_path: "/w/shop/infra/main.tf", content: "" }, r).kind, "never");
  assert.equal(ruleVerdict("Edit", { file_path: "/w/shop/src/a.ts" }, r).kind, "run");
  assert.equal(ruleVerdict("Read", { file_path: "/w/shop/infra/main.tf" }, r).kind, "run");
});

test("the crew's tools: off ones dropped, models set, your order kept", () => {
  const ranked: RankedTool[] = [
    { tool: "claude", model: null, success: 0.9, score: 3, out: null },
    { tool: "codex", model: null, success: 0.8, score: 2, out: null },
    { tool: "cursor", model: null, success: 0.7, score: 1, out: null },
  ];
  const p: CaptainPrefs = { tools: { cursor: { off: true }, codex: { model: "gpt-5.5" } }, pick: "order", order: ["codex", "claude"] };
  const got = crewRanked(ranked, p);
  assert.deepEqual(got.map((r) => r.tool), ["codex", "claude"]);
  assert.equal(got[0]!.model, "gpt-5.5");
});

test("a step's tool: a role's pin wins, order picks the first ready one, a failed tool is avoided", () => {
  const ranked: RankedTool[] = [
    { tool: "claude", model: null, success: 0.9, score: 3, out: null },
    { tool: "codex", model: null, success: 0.85, score: 2, out: null },
  ];
  const m = { prefs: { roles: [{ name: "Test Engineer", tool: "codex" as EngineTool, model: "gpt-5.5" }] } };
  const pin = rolePin(m.prefs, "Tester", roleCanon);
  assert.equal(pin?.tool, "codex", "Tester finds Test Engineer's pin");
  const pinned = pickCrewTool(ranked, m, { role: "Test Engineer", pin: "codex" });
  assert.equal(pinned?.tool, "codex");
  assert.equal(pinned?.set, true);
  const ordered = pickCrewTool(ranked, { prefs: { pick: "order", order: ["codex", "claude"] } }, { role: "Software Engineer" });
  assert.equal(ordered?.tool, "codex");
  const avoided = pickCrewTool(ranked, {}, { role: "Software Engineer", tool: "claude" }, { avoid: "claude" });
  assert.equal(avoided?.tool, "codex", "never back on the tool it failed on");
  const limited = pickCrewTool(ranked, { prefs: { nearLimit: "wait" } }, { role: "Software Engineer" }, { limited: ["claude"] });
  assert.equal(limited?.tool, "claude", "set to wait, a tool near its limit is kept");
});

test("the plan's shape: two tries and the added review follow the settings", () => {
  const tasks = [
    { text: "Build the export route", role: "Backend Engineer", after: [] as number[], twice: true as const },
    { text: "Build the export button", role: "Frontend Engineer", after: [] as number[] },
  ];
  assert.ok(withTwins(tasks, { on: true }).some((t) => t.judges), "two tries make a judge");
  assert.ok(!withTwins(tasks, { on: false }).some((t) => t.judges), "off, no second attempt");
  const one = [{ text: "Fix the typo in the README", role: "Software Engineer", after: [] as number[] }];
  assert.equal(withReview(one, "fix the typo", { add: "never" }).length, 1);
  assert.ok(withReview(one, "fix the typo", { add: "always" }).some((t) => /review/i.test(t.role)), "always adds a reviewer");
});

const task = (id: string, status: PlanTask["status"], extra: Partial<PlanTask> = {}): PlanTask => ({ id, text: id, role: "Software Engineer", after: [], status, tries: 1, ...extra });
const plan = (tasks: PlanTask[]): Plan => ({ id: "p", goal: "g", at: 0, status: "running", tasks }) as Plan;

test("agents at once and bringing work in as each passes", () => {
  const p = plan([task("a", "queued"), task("b", "queued"), task("c", "queued"), task("d", "running")]);
  assert.equal(readyTasks(p, 2).length, 1, "two at once, one running: one more starts");
  assert.equal(readyTasks(p, 4).length, 3);
  const q = plan([task("a", "done", { copy: true }), task("b", "running"), task("c", "queued", { after: ["b"] })]);
  assert.equal(toBring(q).length, 0, "by default nothing waits on it yet");
  assert.equal(toBring(q, true).length, 1, "as each passes, it comes in now");
});

test("days off are quiet all day, and when it steps up follows the setting", () => {
  const sunday = new Date(2026, 11, 6, 12, 0).getTime();
  assert.equal(new Date(sunday).getDay(), 0);
  assert.equal(inQuiet({ prefs: { days: [1, 2, 3, 4, 5] } }, sunday), true);
  assert.equal(inQuiet({ prefs: { days: [0, 1, 2, 3, 4, 5, 6] } }, sunday), false);
  assert.equal(stepsUp({ prefs: { stepWhen: "never" } }, { hard: true }), false);
  assert.equal(stepsUp({ prefs: { stepWhen: "fails" } }, { hard: true, kind: "stuck" }), true);
  assert.equal(stepsUp({ prefs: { stepWhen: "fails" } }, { hard: true }), false);
  assert.equal(stepsUp({}, { hard: true }), true, "by default a hard call steps up, as before");
});

test("branches start with the person's prefix", () => {
  assert.equal(branchFor(undefined, "csv-export", "ab12"), "friday/csv-export-ab12");
  assert.equal(branchFor({ branchPrefix: "team/" }, "csv-export", "ab12"), "team/csv-export-ab12");
});

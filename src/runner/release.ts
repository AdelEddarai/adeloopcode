import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  bump,
  checkable,
  DEFAULT_CHECKLIST,
  fill,
  FRIDAY_CHECKLIST,
  holds,
  isFridayRepo,
  notesTitle,
  parseChecklist,
  pinnedCheck,
  readyToPublish,
  type Checklist,
  type Gate,
  type GateResult,
} from "../release-gates.js";
import { testCounts } from "../test-proof.js";
import { git } from "./land.js";
import { runStep, type StepRun } from "./step-run.js";

/**
 * Release as gates, carried out (release-gates.ts holds what is pure; client/ReleasePage.tsx is the page). Every check is a read:
 * a command gate runs what the checklist says in the repository's folder, a file gate looks for files, a pinned gate reads
 * package.json and its lock. Nothing here tags, pushes or publishes, except the locked gate's own command, and that only once
 * the person has said "Release v… now" and then confirmed again (release.publish refuses otherwise).
 *
 * What the person said (approvals, "release now", a version they typed) is kept per version in the repository's own git folder
 * (friday-release.json), so a new version starts with every gate closed again.
 */

const STATE = "friday-release.json";
const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
const MAX_PICTURE = 6 * 1024 * 1024;

interface Kept {
  version?: string;
  approved: Record<string, Record<string, number>>;
  said: Record<string, number>;
}
interface Live {
  results: Record<string, GateResult>;
  current?: StepRun;
  queue: string[];
  draining?: boolean;
  /** The version the results are for: a new one clears them. */
  version: string;
}
const live = new Map<string, Live>();

const str = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");
const read = (p: string) => readFile(p, "utf8").then((t) => t, () => null);

async function topOf(root: unknown): Promise<string> {
  return (await git(path.resolve(str(root) || "."), ["rev-parse", "--show-toplevel"]).catch(() => {
    throw new Error("This folder isn't a git repository.");
  })).trim();
}
async function stateFile(top: string): Promise<string> {
  return path.resolve(top, (await git(top, ["rev-parse", "--git-common-dir"])).trim(), STATE);
}
async function readKept(top: string): Promise<Kept> {
  try {
    const o = JSON.parse((await read(await stateFile(top))) ?? "{}") as Partial<Kept>;
    return { ...(typeof o.version === "string" ? { version: o.version } : {}), approved: o.approved ?? {}, said: o.said ?? {} };
  } catch {
    return { approved: {}, said: {} };
  }
}
async function saveKept(top: string, k: Kept): Promise<void> {
  await writeFile(await stateFile(top), `${JSON.stringify(k, null, 2)}\n`, "utf8");
}

/** The repository's checklist: its own .friday/release.json, Arun's for Friday's repository, else Friday's default. */
async function checklistOf(top: string): Promise<{ list: Checklist; source: "repo" | "friday" | "default"; error?: string }> {
  const own = await read(path.join(top, ".friday", "release.json"));
  if (own !== null) {
    try {
      return { list: parseChecklist(own), source: "repo" };
    } catch (e) {
      return { list: DEFAULT_CHECKLIST, source: "default", error: `.friday/release.json: ${(e as Error).message}` };
    }
  }
  const pkg = await read(path.join(top, "package.json"));
  const hasExport = await stat(path.join(top, "scripts", "oss-export.mts")).then(() => true, () => false);
  return isFridayRepo(pkg, hasExport) && FRIDAY_CHECKLIST ? { list: FRIDAY_CHECKLIST, source: "friday" } : { list: DEFAULT_CHECKLIST, source: "default" };
}

const home = () => homedir();
const at = (top: string, p: string) => path.resolve(top, p);
/**
 * A path filled into a command gate's line ({tmp}, {home}): forward slashes on Windows, where the line runs in Git Bash, which
 * reads each backslash as an escape (C:\Users\me\AppData\Local\Temp reached the program as C:UsersmeAppDataLocalTemp; public
 * CI, v0.4.11). PowerShell, cmd and the programs themselves take forward slashes as well.
 */
export const linePath = (p: string, platform: NodeJS.Platform = process.platform): string => (platform === "win32" ? p.replace(/\\/g, "/") : p);

async function versionOf(top: string, list: Checklist, kept: Kept): Promise<string> {
  if (kept.version) return kept.version;
  const v = list.version;
  if (typeof v === "string") return v.replace(/^v/, "");
  if (v) {
    try {
      const o = JSON.parse((await read(at(top, fill(v.from, { version: "", home: home() })))) ?? "{}") as Record<string, unknown>;
      const now = String(o[v.key ?? "version"] ?? "");
      if (now) return bump(now, v.bump ?? "patch");
    } catch {
      /* Below. */
    }
  }
  return "0.0.1";
}

/** A folder or a file is there: a folder must hold something. */
async function present(p: string): Promise<boolean> {
  const s = await stat(p).catch(() => null);
  if (!s) return false;
  if (!s.isDirectory()) return true;
  return (await readdir(p).catch(() => [])).filter((n) => !n.startsWith(".")).length > 0;
}

/** A file gate or a pinned gate, checked now: quick reads, so they are checked on every look. */
async function quickCheck(top: string, g: Gate, version: string): Promise<GateResult> {
  const t0 = Date.now();
  if (g.kind === "pinned") {
    const r = pinnedCheck(g.package!, (await read(path.join(top, "package.json"))) ?? "", await read(path.join(top, "package-lock.json")));
    const name = g.package!.charAt(0).toUpperCase() + g.package!.slice(1);
    return { id: g.id, state: r.ok ? "pass" : "fail", detail: r.ok ? `${name} ${r.detail}` : r.detail, at: Date.now(), ms: Date.now() - t0 };
  }
  const found = await Promise.all(
    g.files!.map(async (f) => {
      const p = at(top, fill(f.path, { version, home: home() }));
      if (!(await present(p))) return { label: f.label, ok: false };
      if (!f.contains) return { label: f.label, ok: true };
      const text = await read(p);
      return { label: f.label, ok: text !== null && holds(text, f, version, home()) };
    }),
  );
  const missing = found.filter((f) => !f.ok).map((f) => f.label);
  return { id: g.id, state: missing.length ? "fail" : "pass", detail: missing.length ? `Not yet: ${missing.join(", ")}` : found.map((f) => f.label).join(" · "), found, at: Date.now(), ms: Date.now() - t0 };
}

/** The first picture in an approval's preview folder (or the file itself). */
async function pictureOf(top: string, g: Gate, version: string): Promise<string | null> {
  if (!g.preview) return null;
  const p = at(top, fill(g.preview, { version, home: home() }));
  const s = await stat(p).catch(() => null);
  if (!s) return null;
  if (!s.isDirectory()) return PICTURE.test(p) ? p : null;
  const names = (await readdir(p).catch(() => [] as string[])).filter((n) => PICTURE.test(n)).sort((a, b) => Number(/cover/i.test(b)) - Number(/cover/i.test(a)) || a.localeCompare(b));
  return names[0] ? path.join(p, names[0]) : null;
}

function liveOf(top: string, version: string): Live {
  let l = live.get(top);
  if (!l || l.version !== version) {
    l?.current?.stop();
    l = { results: {}, queue: [], version };
    live.set(top, l);
  }
  return l;
}

/** Everything the page shows, as it stands now. */
async function look(top: string): Promise<unknown> {
  const [{ list, source, error }, kept] = await Promise.all([checklistOf(top), readKept(top)]);
  const version = await versionOf(top, list, kept);
  const l = liveOf(top, version);
  const results: Record<string, GateResult> = {};
  for (const g of list.gates) {
    const was = l.results[g.id];
    if (g.kind === "file" || g.kind === "pinned") results[g.id] = was?.state === "run" ? was : await quickCheck(top, g, version);
    else if (g.kind === "approval") {
      const ok = kept.approved[version]?.[g.id];
      const picture = await pictureOf(top, g, version);
      results[g.id] = { id: g.id, state: ok ? "pass" : "approve", ...(ok ? { at: ok, detail: "Approved" } : {}), ...(picture ? { picture } : g.preview ? { detail: `No picture yet in ${fill(g.preview, { version, home: "~" })}` } : {}) };
    } else if (g.kind === "locked") results[g.id] = was && (was.state === "run" || was.state === "pass" || was.state === "fail") ? was : { id: g.id, state: kept.said[version] ? "ready" : "locked" };
    else results[g.id] = was ?? { id: g.id, state: "wait" };
  }
  const notesPath = list.notes ? at(top, fill(list.notes, { version, home: home() })) : null;
  const notes = notesPath ? await read(notesPath) : null;
  const changelog = list.gates.find((g) => g.kind === "file");
  return {
    top,
    name: path.basename(top),
    source,
    ...(error ? { error } : {}),
    version,
    checklist: list,
    results,
    said: !!kept.said[version],
    ready: readyToPublish(list, results),
    notes: { path: list.notes ? fill(list.notes, { version, home: "~" }) : null, text: notes?.slice(0, 60_000) ?? null, title: notes ? notesTitle(notes) : null },
    places: changelog ? (results[changelog.id]?.found ?? []) : [],
    also: list.also ?? [],
    // From what this look shows as well as what is live now: a gate read as running before the checks above were awaited, and
    // done by the end, read "not running" beside a gate still shown running, and a page that stops asking then kept it so (CI).
    running: l.queue.length > 0 || [...Object.values(l.results), ...Object.values(results)].some((r) => r.state === "run"),
  };
}

/** Run one command gate (or the locked one's publish), recording its result as it goes. */
async function runCommand(top: string, g: Gate, version: string, title: string | null): Promise<GateResult> {
  const l = liveOf(top, version);
  const tmp = /\{tmp\}/.test(g.run!) ? await mkdtemp(path.join(tmpdir(), "friday-release-")) : undefined;
  const cmd = fill(g.run!, { version, home: linePath(home()), ...(tmp ? { tmp: linePath(tmp) } : {}), ...(title ? { title } : {}) });
  const t0 = Date.now();
  l.results[g.id] = { id: g.id, state: "run", detail: cmd, at: t0 };
  const r = runStep(top, cmd, { FRIDAY_NO_TELEMETRY: "1" });
  l.current = r;
  const res = await r.done;
  if (l.current === r) delete l.current;
  if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  const c = testCounts(res.out);
  const counts = c.passed !== undefined ? `${c.passed} of ${(c.passed ?? 0) + (c.failed ?? 0)} pass` : "";
  const out: GateResult = { id: g.id, state: res.code === 0 ? "pass" : "fail", detail: res.stopped ? "Stopped" : res.code === 0 ? (g.kind === "locked" ? `Published v${version}` : counts || "Passed") : `${counts ? `${counts} · ` : ""}exit ${res.code}`, out: res.out.slice(-12_000), ms: res.ms, at: Date.now() };
  if (live.get(top) === l) l.results[g.id] = out;
  return out;
}

/** Run the gates asked for, one after another, in the checklist's order. */
async function runQueue(top: string, list: Checklist, version: string): Promise<void> {
  const l = liveOf(top, version);
  if (l.draining) return;
  l.draining = true;
  try {
    while (l.queue.length) {
      const id = l.queue[0]!;
      const g = list.gates.find((x) => x.id === id);
      if (g?.kind === "command") await runCommand(top, g, version, null);
      else if (g && (g.kind === "file" || g.kind === "pinned")) l.results[g.id] = await quickCheck(top, g, version);
      if (live.get(top) !== l) return;
      l.queue.shift();
    }
  } finally {
    l.draining = false;
  }
}

/** `release.<name>` from the page (local-api.ts callHost). */
export async function releaseOp(method: string, p: Record<string, unknown>): Promise<unknown> {
  const top = await topOf(p.root);
  switch (method) {
    case "release.read":
      return look(top);
    case "release.run": {
      const { list } = await checklistOf(top);
      const kept = await readKept(top);
      const version = await versionOf(top, list, kept);
      const l = liveOf(top, version);
      const id = str(p.id, 40);
      const ids = id ? [id] : checkable(list).map((g) => g.id);
      for (const g of ids) {
        const gate = list.gates.find((x) => x.id === g);
        if (!gate || gate.kind === "approval" || gate.kind === "locked") throw new Error("That gate isn't one Friday checks.");
        if (!l.queue.includes(g)) {
          l.queue.push(g);
          if (gate.kind === "command") l.results[g] = { id: g, state: "run", detail: "Waiting its turn" };
        }
      }
      void runQueue(top, list, version);
      return look(top);
    }
    case "release.stop": {
      for (const l of [live.get(top)].filter(Boolean) as Live[]) {
        l.queue.splice(0);
        l.current?.stop();
        for (const r of Object.values(l.results)) if (r.state === "run" && r.detail === "Waiting its turn") r.state = "wait";
      }
      return look(top);
    }
    case "release.approve": {
      const { list } = await checklistOf(top);
      const kept = await readKept(top);
      const version = await versionOf(top, list, kept);
      const g = list.gates.find((x) => x.id === str(p.id, 40));
      if (!g || g.kind !== "approval") throw new Error("That gate isn't one you approve.");
      const mine = { ...(kept.approved[version] ?? {}) };
      if (p.undo === true) delete mine[g.id];
      else mine[g.id] = Date.now();
      kept.approved[version] = mine;
      // Taking an approval back locks Tag and publish again.
      if (p.undo === true) delete kept.said[version];
      await saveKept(top, kept);
      return look(top);
    }
    case "release.version": {
      const kept = await readKept(top);
      const v = str(p.version, 40).trim().replace(/^v/, "");
      if (v && !/^[0-9A-Za-z.+-]+$/.test(v)) throw new Error("A version is numbers, letters, dots and dashes.");
      if (v) kept.version = v;
      else delete kept.version;
      await saveKept(top, kept);
      return look(top);
    }
    case "release.say": {
      // "Release v… now": unlocks Tag and publish, only once every gate above it passed, and only for the version on the button.
      const now = (await look(top)) as { version: string; ready: { ok: boolean; left: string[] } };
      if (str(p.version, 40) !== now.version) throw new Error(`This is v${now.version} now, not v${str(p.version, 40)}.`);
      if (!now.ready.ok) throw new Error(`Not yet: ${now.ready.left.join(", ")}.`);
      const kept = await readKept(top);
      kept.said[now.version] = Date.now();
      await saveKept(top, kept);
      return look(top);
    }
    case "release.publish": {
      // The second yes: runs the locked gate's command, and only after "Release v… now" for this very version.
      const now = (await look(top)) as { version: string; said: boolean; ready: { ok: boolean }; checklist: Checklist; notes: { title: string | null } };
      if (p.confirm !== true) throw new Error("Publishing needs your confirm.");
      if (str(p.version, 40) !== now.version) throw new Error(`This is v${now.version} now, not v${str(p.version, 40)}.`);
      if (!now.said) throw new Error(`Say "Release v${now.version} now" first.`);
      if (!now.ready.ok) throw new Error("A gate above isn't passing any more.");
      const g = now.checklist.gates.find((x) => x.kind === "locked");
      if (!g?.run) throw new Error("This checklist has no publish command: tag and publish it yourself.");
      void runCommand(top, g, now.version, now.notes.title ?? null);
      return look(top);
    }
    case "release.picture": {
      const { list } = await checklistOf(top);
      const version = await versionOf(top, list, await readKept(top));
      const g = list.gates.find((x) => x.id === str(p.id, 40));
      const file = g ? await pictureOf(top, g, version) : null;
      if (!file) return { url: null };
      const s = await stat(file);
      if (s.size > MAX_PICTURE) return { url: null, tooBig: true };
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = ext === "jpg" ? "jpeg" : ext;
      return { url: `data:image/${type};base64,${(await readFile(file)).toString("base64")}`, name: path.basename(file) };
    }
    case "release.save": {
      // Writes the checklist the page shows into .friday/release.json, for the person to edit; never over one already there.
      const file = path.join(top, ".friday", "release.json");
      if ((await read(file)) !== null) return { path: ".friday/release.json", made: false };
      const { list } = await checklistOf(top);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, `${JSON.stringify(list, null, 2)}\n`, "utf8");
      return { path: ".friday/release.json", made: true };
    }
    default:
      throw new Error(`Unknown: ${method}`);
  }
}

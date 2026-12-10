/**
 * Release as gates (Arun, 2026-12-02, workflow boost frame 3: "Your release checklist as gates. Each is checked or done for you;
 * nothing is tagged or published until you say"). A project's checklist, read from `.friday/release.json` in its repository (or,
 * without one, Friday's default, or Arun's own process for Friday's repository), and what is pure about running it: each gate's
 * kind, the words it fills in ({version}, {home}), which gate comes next, and when Tag and publish may unlock. The runner checks the
 * gates (runner/release.ts); the page is client/ReleasePage.tsx.
 *
 * Gate kinds:
 * - command: runs in the repository's folder; passes on exit 0. `{tmp}` is a fresh empty folder, removed after.
 * - file: each file (or folder, which must hold something) is there, and holds `contains` within its first `within` characters.
 * - pinned: a package's version in package.json is exact (no ^ or ~) and the lockfile has the same one.
 * - approval: a person looks and presses Approve; `preview` shows the first picture in a folder.
 * - locked: Tag and publish. Locked until the person says "Release v… now", and even then its command runs only after a second yes.
 */

export type GateKind = "command" | "file" | "pinned" | "approval" | "locked";

export interface GateFile {
  /** Shown on the chip: "Release notes", "What's new". */
  label: string;
  /** From the repository's folder, or ~/… from the home folder. */
  path: string;
  contains?: string;
  within?: number;
}

export interface Gate {
  id: string;
  title: string;
  kind: GateKind;
  /** The quiet line under the title before it runs. */
  note?: string;
  /** command, locked: the command line. */
  run?: string;
  /** file: what must be there. */
  files?: GateFile[];
  /** pinned: the package. */
  package?: string;
  /** approval: a folder or file whose first picture is shown to approve. */
  preview?: string;
  /** A short word on the right before it runs: "dry run". */
  side?: string;
}

export interface Checklist {
  /** Shown beside the version: "open-source edition". */
  name?: string;
  /** The version being released: a literal ("0.4.11"), or read from a JSON file's key and bumped. */
  version?: string | { from: string; key?: string; bump?: "patch" | "minor" | "major" | "none" };
  /** The release notes draft to preview (markdown). */
  notes?: string;
  /** Chips shown under the notes that aren't checked, only remembered: "Manager line on publish". */
  also?: string[];
  gates: Gate[];
}

export type GateState = "wait" | "run" | "pass" | "fail" | "approve" | "locked" | "ready";

/** A gate as it stands, for the page: its state, the line it says, its output, when it last ran. */
export interface GateResult {
  id: string;
  state: GateState;
  detail?: string;
  out?: string;
  ms?: number;
  at?: number;
  /** file gates: each file, found or not. */
  found?: { label: string; ok: boolean }[];
  /** approval with a preview: the picture's path on this computer. */
  picture?: string;
}

const KINDS: GateKind[] = ["command", "file", "pinned", "approval", "locked"];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const s = (v: unknown, max = 400) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

/**
 * A checklist as written, checked: every gate with an id (made from its title when missing), a title and a known kind, the
 * fields its kind needs, and at most one locked gate, last. Throws, saying what is wrong, when it can't be used.
 */
export function parseChecklist(raw: unknown): Checklist {
  const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.gates)) throw new Error("A release checklist needs a list of gates.");
  const seen = new Set<string>();
  const gates: Gate[] = [];
  for (const [i, g0] of (o.gates as unknown[]).entries()) {
    const g = (g0 ?? {}) as Record<string, unknown>;
    const title = s(g.title, 120);
    if (!title) throw new Error(`Gate ${i + 1} has no title.`);
    const kind = (KINDS.includes(g.kind as GateKind) ? g.kind : g.run ? "command" : null) as GateKind | null;
    if (!kind) throw new Error(`"${title}" has no kind: command, file, pinned, approval or locked.`);
    let id = s(g.id, 40).toLowerCase() || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || `gate-${i + 1}`;
    if (!ID.test(id)) throw new Error(`"${title}" has an id that isn't letters, numbers and dashes.`);
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    const gate: Gate = { id, title, kind };
    if (s(g.note)) gate.note = s(g.note);
    if (s(g.side, 24)) gate.side = s(g.side, 24);
    if (kind === "command" || kind === "locked") {
      const run = s(g.run, 2000);
      if (kind === "command" && !run) throw new Error(`"${title}" is a command gate with nothing to run.`);
      if (run) gate.run = run;
    }
    if (kind === "file") {
      const files = Array.isArray(g.files) ? (g.files as Record<string, unknown>[]) : g.path ? [{ label: title, path: g.path, contains: g.contains }] : [];
      gate.files = files.flatMap((f) => (s(f?.path, 600) ? [{ label: s(f.label, 60) || s(f.path, 600).split(/[\\/]/).filter(Boolean).pop()!, path: s(f.path, 600), ...(s(f.contains) ? { contains: s(f.contains) } : {}), ...(Number(f.within) > 0 ? { within: Math.floor(Number(f.within)) } : {}) }] : []));
      if (!gate.files.length) throw new Error(`"${title}" is a file gate with no files.`);
    }
    if (kind === "pinned") {
      gate.package = s(g.package, 214);
      if (!gate.package) throw new Error(`"${title}" is a pinned gate with no package.`);
    }
    if (kind === "approval" && s(g.preview, 600)) gate.preview = s(g.preview, 600);
    gates.push(gate);
  }
  const locked = gates.filter((g) => g.kind === "locked");
  if (locked.length > 1) throw new Error("Only one gate can be locked: Tag and publish.");
  if (locked.length && gates[gates.length - 1]!.kind !== "locked") throw new Error("The locked gate goes last.");
  const out: Checklist = { gates };
  if (s(o.name, 80)) out.name = s(o.name, 80);
  if (typeof o.version === "string" && s(o.version, 40)) out.version = s(o.version, 40);
  else if (o.version && typeof o.version === "object" && s((o.version as Record<string, unknown>).from, 600)) {
    const v = o.version as Record<string, unknown>;
    out.version = { from: s(v.from, 600), ...(s(v.key, 60) ? { key: s(v.key, 60) } : {}), ...(["patch", "minor", "major", "none"].includes(v.bump as string) ? { bump: v.bump as "patch" } : {}) };
  }
  if (s(o.notes, 600)) out.notes = s(o.notes, 600);
  if (Array.isArray(o.also)) out.also = (o.also as unknown[]).map((a) => s(a, 60)).filter(Boolean).slice(0, 6);
  return out;
}

/** A version moved on: "0.4.10" patch → "0.4.11". Anything not x.y.z is left as it is. */
export function bump(version: string, how: "patch" | "minor" | "major" | "none" = "patch"): string {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m || how === "none") return version.trim().replace(/^v/, "");
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return how === "major" ? `${a + 1}.0.0` : how === "minor" ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

/** {version}, {home} and {tmp} filled in; a leading ~ is the home folder. */
export function fill(text: string, vars: { version: string; home: string; tmp?: string; title?: string }): string {
  const out = text
    .replaceAll("{version}", vars.version)
    .replaceAll("{home}", vars.home)
    .replaceAll("{title}", (vars.title ?? `v${vars.version}`).replace(/["'`$\\]/g, ""))
    .replaceAll("{tmp}", vars.tmp ?? "{tmp}");
  return out.replace(/^~(?=$|[\\/])/, vars.home);
}

/** Whether a file's text passes a file gate's entry: `contains` within its first `within` characters, when it says one. */
export function holds(text: string, f: Pick<GateFile, "contains" | "within">, version: string, home: string): boolean {
  if (!f.contains) return true;
  const want = fill(f.contains, { version, home });
  return (f.within ? text.slice(0, f.within) : text).includes(want);
}

/** A version exact enough to pin: 44.11.6, not ^44, ~44.11 or a range. */
export const exactVersion = (v: string) => /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v.trim());

/**
 * Whether a package is pinned: its version in package.json (dependencies or devDependencies) is exact and package-lock.json has
 * that same one installed. The words for the gate's line either way.
 */
export function pinnedCheck(pkg: string, packageJson: string, lockJson: string | null): { ok: boolean; detail: string } {
  let want = "";
  try {
    const p = JSON.parse(packageJson) as Record<string, Record<string, string> | undefined>;
    want = p.dependencies?.[pkg] ?? p.devDependencies?.[pkg] ?? p.optionalDependencies?.[pkg] ?? "";
  } catch {
    return { ok: false, detail: "package.json couldn't be read" };
  }
  if (!want) return { ok: false, detail: `${pkg} isn't in package.json` };
  if (!exactVersion(want)) return { ok: false, detail: `${pkg} is "${want}" in package.json: not one exact version` };
  if (lockJson === null) return { ok: false, detail: "no package-lock.json to agree with" };
  let locked = "";
  try {
    const l = JSON.parse(lockJson) as { packages?: Record<string, { version?: string }>; dependencies?: Record<string, { version?: string }> };
    locked = l.packages?.[`node_modules/${pkg}`]?.version ?? l.dependencies?.[pkg]?.version ?? "";
  } catch {
    return { ok: false, detail: "package-lock.json couldn't be read" };
  }
  if (locked !== want.trim()) return { ok: false, detail: `package.json says ${want}, the lock has ${locked || "none"}` };
  return { ok: true, detail: `held at ${want}: the package and its lock agree` };
}

/**
 * Whether Tag and publish may be unlocked: every gate before it passed or was approved. The ones still in the way otherwise, for
 * the button's line.
 */
export function readyToPublish(list: Checklist, results: Readonly<Record<string, GateResult | undefined>>): { ok: boolean; left: string[] } {
  const left = list.gates.filter((g) => g.kind !== "locked" && results[g.id]?.state !== "pass").map((g) => g.title);
  return { ok: left.length === 0, left };
}

/** The gates "Check all" runs, in order: what can be checked by itself (not approvals, not the locked one). */
export const checkable = (list: Checklist) => list.gates.filter((g) => g.kind === "command" || g.kind === "file" || g.kind === "pinned");

/** "Waiting on you", "Ready to release", "Checking", "2 failed": the header's pill. */
export function releaseState(list: Checklist, results: Readonly<Record<string, GateResult | undefined>>): { text: string; tone: "warn" | "ok" | "live" | "fail" | "none" } {
  const all = list.gates.map((g) => results[g.id]);
  if (all.some((r) => r?.state === "run")) return { text: "Checking", tone: "live" };
  const failed = all.filter((r) => r?.state === "fail").length;
  if (failed) return { text: `${failed} failed`, tone: "fail" };
  if (readyToPublish(list, results).ok) return { text: "Ready to release", tone: "ok" };
  if (list.gates.some((g) => g.kind === "approval" && results[g.id]?.state !== "pass") && checkable(list).every((g) => results[g.id]?.state === "pass")) return { text: "Waiting on you", tone: "warn" };
  return { text: "Not checked yet", tone: "none" };
}

/** Friday's checklist for a project without one of its own: its tests, and a tag it publishes only once you say. */
export const DEFAULT_CHECKLIST: Checklist = parseChecklist({
  version: { from: "package.json", key: "version", bump: "patch" },
  notes: "CHANGELOG.md",
  gates: [
    { id: "types", title: "Types check", kind: "command", run: "npx tsc --noEmit -p .", note: "npx tsc --noEmit" },
    { id: "tests", title: "Unit tests", kind: "command", run: "npm test", note: "npm test" },
    { id: "changelog", title: "Changelog written", kind: "file", files: [{ label: "CHANGELOG.md", path: "CHANGELOG.md", contains: "{version}" }] },
    { id: "look", title: "Looked over", kind: "approval", note: "Open the app and try what changed." },
    { id: "publish", title: "Tag and publish", kind: "locked", run: "git tag v{version}", note: "Unlocks when you say \"release\"" },
  ],
});

/**
 * Arun's own release of Friday's open-source edition, as his notes and scripts do it, for Friday's repository (it has
 * scripts/oss-export.mts and an oss:publish script): private parts stripped (the export's --check, offline, writing nothing), the
 * local e2e specs, Electron pinned, the changelog in its three places, the cover looked at, the Actions minutes said, then the
 * publish (oss-publish.mts --release, which tags, and its workflow builds the installers).
 */
// His folders are his alone (Arun's own build): the public edition has no seeded checklist and uses the plain default.
export let FRIDAY_CHECKLIST: Checklist | null = null;

/** Whether a repository is Friday's own, by what it holds: the export script and its oss:publish script. */
export function isFridayRepo(packageJson: string | null, hasExport: boolean): boolean {
  if (!packageJson || !hasExport) return false;
  try {
    return typeof (JSON.parse(packageJson) as { scripts?: Record<string, string> }).scripts?.["oss:publish"] === "string";
  } catch {
    return false;
  }
}

/** The release notes' title, for the publish line and the preview's head: their first "# " heading, else null. */
export function notesTitle(md: string): string | null {
  const m = /^#{1,2}\s+(.+?)\s*#*\s*$/m.exec(md);
  return m ? m[1]!.replace(/[*_`]/g, "").trim() : null;
}

/** The words of a command line split as a shell would for globbing: quoted words are kept as they are, never globbed. */
export function words(line: string): { text: string; quoted: boolean }[] {
  const out: { text: string; quoted: boolean }[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const m of line.matchAll(re)) out.push(m[3] !== undefined ? { text: m[3], quoted: false } : { text: (m[1] ?? m[2])!, quoted: true });
  return out;
}

/** A glob's last part as a test: "local-*.spec.ts" → /^local-.*\.spec\.ts$/. Only * and ?, as the checklists use. */
export function globTest(name: string): RegExp {
  return new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/\\\\]*").replace(/\?/g, ".")}$`);
}

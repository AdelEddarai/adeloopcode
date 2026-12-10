import { execFile } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { handoffBrief } from "./handoff.js";
import { laneName } from "./session/core.js";
import type { SessionState } from "./session/projection.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * A session handed to another person as one file (Arun, 2026-11-28, layer 1 of people working together: "session handoff").
 *
 * Your agents are half way through and you're out, or a teammate is better placed to finish. Friday writes the session down: its
 * title, your note, the repository it is in (address, branch, the commit it started from), what each agent was asked, read, ran,
 * concluded and changed (handoff.ts handoffBrief, the same record an agent taking over inside a session gets), the board, and the
 * changes themselves as one patch from that commit. The other person picks it up in their own clone with their own coding tool,
 * on their own plan: Friday starts a session in a fresh copy of it, the patch beside it, and the first message tells their agent to
 * bring the changes in, check where the code stands, and carry on.
 *
 * It's two people's computers, so: nothing runs on yours from theirs; a remote's password never leaves; this computer's own folder
 * names are taken out of what the agents said; secret-looking files that were never committed stay out of the patch, by name; and
 * picking up is an instruction to an agent in a copy, never a change to the folder they chose.
 */

export const HANDOFF_KIND = "handoff";
export const HANDOFF_VERSION = 1;
export const HANDOFF_FILE = "friday-handoff.json";
/** Past this, the patch is too big to send in a file; the rest is listed by name. */
export const PATCH_MAX = 2_000_000;
export const HANDOFF_MAX_BYTES = 4_000_000;

export interface HandoffAgent {
  name: string;
  tool?: string;
  /** What it was asked, read, ran, concluded and changed, in Friday's words (handoffBrief). */
  brief: string;
  files: {
    path: string;
    status: string;
    additions: number;
    deletions: number;
  }[];
}

export interface HandoffBundle {
  friday: typeof HANDOFF_KIND;
  version: number;
  title: string;
  made: string;
  from: string;
  note: string;
  repo: { remote?: string; branch?: string; base?: string };
  agents: HandoffAgent[];
  board: { title: string; status: string; who?: string; detail: string }[];
  /** The work since `repo.base` as one git patch (commits and uncommitted changes and new files), or "" when there is none. */
  patch: string;
  /** Files left out of the patch: secret-looking ones, and anything past PATCH_MAX. */
  left: { path: string; why: string }[];
}

export type Git = (cwd: string, args: string[]) => Promise<string>;
const run = promisify(execFile);
export const realGit: Git = async (cwd, args) =>
  (await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;

/** Files that are someone's keys, never sent because they were sitting in a folder. */
const SECRET =
  /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_(rsa|ed25519|ecdsa)(\.pub)?|\.npmrc|\.pypirc|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i;

/** A remote's address without whoever's login is in it. */
export function cleanRemote(url: string): string {
  return url.trim().replace(/^(https?:\/\/)[^/@]+@/i, "$1");
}

/** The repository an agent's folder is in, and its work since where it branched off what is shared. */
async function repoOf(
  git: Git,
  cwd: string,
): Promise<{
  remote?: string;
  branch?: string;
  base?: string;
  patch: string;
  left: HandoffBundle["left"];
} | null> {
  const top = (
    await git(cwd, ["rev-parse", "--show-toplevel"]).catch(() => "")
  ).trim();
  if (!top) return null;
  const remote =
    cleanRemote(
      await git(top, ["remote", "get-url", "origin"]).catch(() => ""),
    ) || undefined;
  const branch =
    (
      await git(top, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")
    ).trim() || undefined;
  // The base is the last commit the other person can have too: where this branched from its upstream (or the remote's default
  // branch), so commits made here and never pushed travel in the patch. With no remote, this commit.
  const head = (await git(top, ["rev-parse", "HEAD"]).catch(() => "")).trim();
  let base = "";
  for (const up of [
    "@{upstream}",
    "origin/HEAD",
    "origin/main",
    "origin/master",
  ]) {
    base = (await git(top, ["merge-base", "HEAD", up]).catch(() => "")).trim();
    if (base) break;
  }
  base ||= head;
  const left: HandoffBundle["left"] = [];
  let patch = base
    ? await git(top, ["diff", "--binary", base, "--"]).catch(() => "")
    : "";
  const untracked = (
    await git(top, ["ls-files", "--others", "--exclude-standard", "-z"]).catch(
      () => "",
    )
  )
    .split("\0")
    .filter(Boolean);
  for (const f of untracked) {
    if (SECRET.test(f)) {
      left.push({ path: f, why: "looks like a secret" });
      continue;
    }
    // `git diff --no-index` exits 1 when there is a difference, which is always: its output is what's wanted.
    const one = await run(
      "git",
      ["diff", "--binary", "--no-index", "--", "/dev/null", f],
      { cwd: top, maxBuffer: 16 * 1024 * 1024 },
    ).then(
      (r) => r.stdout,
      (e: { stdout?: string }) => e.stdout ?? "",
    );
    if (patch.length + one.length > PATCH_MAX)
      left.push({ path: f, why: "too big to send" });
    else patch += one;
  }
  if (patch.length > PATCH_MAX) {
    left.push({ path: "(the rest of the changes)", why: "too big to send" });
    patch = "";
  }
  return { remote, branch, base: base || undefined, patch, left };
}

/** The handoff for a session: everything its agents did, and the work since where its repository is shared. */
export async function makeHandoff(
  s: SessionState,
  events: SessionEvent[],
  o: { from: string; note?: string; git?: Git; now?: Date },
): Promise<HandoffBundle | string> {
  const git = o.git ?? realGit;
  // The main lane isn't one of `lanes` (session/core.ts): it comes first.
  const lanes = [
    MAIN_LANE,
    ...s.lanes.map((l) => l.id).filter((id) => id !== MAIN_LANE),
  ].filter((id) =>
    events.some(
      (e) => (e.lane ?? MAIN_LANE) === id && e.body.type === "agent.message",
    ),
  );
  if (!lanes.length)
    return "Nothing to hand over yet: no agent here has said anything.";
  // The repository: the first agent's on this computer. Agents on another of your computers send what the session recorded.
  let repo: Awaited<ReturnType<typeof repoOf>> = null;
  const folders = new Set<string>();
  for (const id of lanes) {
    const e = s.engines[id];
    if (!e?.cwd) continue;
    folders.add(e.cwd);
    if (e.copyOf) folders.add(e.copyOf);
    if (!repo && !e.computer) repo = await repoOf(git, e.cwd);
  }
  if (!repo) {
    // No repository on this computer: the changes as the session last recorded them.
    const d = lanes.map((id) => s.diffs[id]).find((x) => x?.files.length);
    repo = d
      ? {
          base: d.base || undefined,
          patch: d.files.map((f) => f.patch).join("\n"),
          left: d.files
            .filter((f) => f.truncated)
            .map((f) => ({ path: f.path, why: "cut short in the record" })),
        }
      : { patch: "", left: [] };
  }
  // This computer's folder names out of what the agents said: they mean nothing there and say whose computer it was.
  const mine = [...folders].sort((a, b) => b.length - a.length);
  const local = (t: string) =>
    mine.reduce((acc, f) => acc.split(f).join("."), t);
  const before = s.lastSeq + 1;
  return {
    friday: HANDOFF_KIND,
    version: HANDOFF_VERSION,
    title: s.title,
    made: (o.now ?? new Date()).toISOString(),
    from: o.from,
    note: (o.note ?? "").trim().slice(0, 4000),
    repo: {
      ...(repo.remote ? { remote: repo.remote } : {}),
      ...(repo.branch ? { branch: repo.branch } : {}),
      ...(repo.base ? { base: repo.base } : {}),
    },
    agents: lanes.map((id) => ({
      name: laneName(s, id),
      ...(s.engines[id]?.tool ? { tool: s.engines[id]!.tool } : {}),
      brief: local(handoffBrief(events, id, before)),
      files: (s.diffs[id]?.files ?? []).map((f) => ({
        path: f.path,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
      })),
    })),
    board: (s.board?.tasks ?? [])
      .filter((t) => t.status !== "cancelled")
      .map((t) => ({
        title: t.title,
        status: t.status,
        ...(t.name ? { who: t.name } : {}),
        detail: local(t.detail).slice(0, 1500),
      })),
    patch: repo.patch,
    left: repo.left,
  };
}

/** A file read as a handoff, or why it isn't one. */
export function readHandoff(raw: unknown): HandoffBundle | string {
  let v = raw;
  if (typeof v === "string") {
    if (v.length > HANDOFF_MAX_BYTES)
      return "That file is too big to be a handoff.";
    try {
      v = JSON.parse(v);
    } catch {
      return "That isn't a handoff file: it isn't JSON.";
    }
  }
  const b = v as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || b.friday !== HANDOFF_KIND)
    return "That isn't a Friday handoff file.";
  if (typeof b.version !== "number" || b.version > HANDOFF_VERSION)
    return "That handoff was made by a newer Friday. Update Friday to pick it up.";
  const s = (x: unknown, n: number) =>
    typeof x === "string" ? x.slice(0, n) : "";
  const r = (b.repo ?? {}) as Record<string, unknown>;
  const base = s(r.base, 64);
  return {
    friday: HANDOFF_KIND,
    version: b.version,
    title: s(b.title, 200) || "A handoff",
    made: s(b.made, 40),
    from: s(b.from, 80) || "Someone",
    note: s(b.note, 4000),
    repo: {
      ...(s(r.remote, 400) ? { remote: cleanRemote(s(r.remote, 400)) } : {}),
      ...(s(r.branch, 200) ? { branch: s(r.branch, 200) } : {}),
      // A commit, as git names one: anything else would be a command in the instruction below.
      ...(/^[0-9a-f]{7,64}$/i.test(base) ? { base } : {}),
    },
    agents: (Array.isArray(b.agents) ? b.agents : [])
      .slice(0, 12)
      .map((a: Record<string, unknown>) => ({
        name: s(a?.name, 60) || "Agent",
        ...(s(a?.tool, 40) ? { tool: s(a?.tool, 40) } : {}),
        brief: s(a?.brief, 40_000),
        files: (Array.isArray(a?.files) ? a.files : [])
          .slice(0, 500)
          .map((f: Record<string, unknown>) => ({
            path: s(f?.path, 400),
            status: s(f?.status, 20),
            additions: Number(f?.additions) || 0,
            deletions: Number(f?.deletions) || 0,
          })),
      })),
    board: (Array.isArray(b.board) ? b.board : [])
      .slice(0, 60)
      .map((t: Record<string, unknown>) => ({
        title: s(t?.title, 200),
        status: s(t?.status, 20),
        ...(s(t?.who, 60) ? { who: s(t?.who, 60) } : {}),
        detail: s(t?.detail, 1500),
      })),
    patch: s(b.patch, PATCH_MAX),
    left: (Array.isArray(b.left) ? b.left : [])
      .slice(0, 200)
      .map((l: Record<string, unknown>) => ({
        path: s(l?.path, 400),
        why: s(l?.why, 80),
      })),
  };
}

export interface PickUpCheck {
  /** The folder is a git repository. */
  repo: boolean;
  /** Its origin is the same repository as the handoff's (null: one of them has none to compare). */
  sameRemote: boolean | null;
  /** The commit the work started from is in it (false: it may need a git fetch first). */
  hasBase: boolean | null;
  /** The patch goes onto that commit cleanly (null: not tried). */
  applies: boolean | null;
  /** Said plainly, for the page. */
  lines: string[];
}

const sameRepo = (a: string, b: string) => {
  const key = (u: string) =>
    cleanRemote(u)
      .toLowerCase()
      .replace(/^git@([^:]+):/, "https://$1/")
      .replace(/^ssh:\/\/git@/, "https://")
      .replace(/\.git$/, "")
      .replace(/\/+$/, "");
  return key(a) === key(b);
};

/** Whether `folder` can take the handoff, worked out without changing anything in it. */
export async function checkPickUp(
  b: HandoffBundle,
  folder: string,
  git: Git = realGit,
): Promise<PickUpCheck> {
  const top = (
    await git(folder, ["rev-parse", "--show-toplevel"]).catch(() => "")
  ).trim();
  if (!top)
    return {
      repo: false,
      sameRemote: null,
      hasBase: null,
      applies: null,
      lines: [
        "That folder isn't a git repository. Pick your clone of the project.",
      ],
    };
  const lines: string[] = [];
  const origin = cleanRemote(
    await git(top, ["remote", "get-url", "origin"]).catch(() => ""),
  );
  const sameRemote =
    origin && b.repo.remote ? sameRepo(origin, b.repo.remote) : null;
  if (sameRemote === false)
    lines.push(
      `This clone is of ${origin}, but the work is in ${b.repo.remote}.`,
    );
  const hasBase = b.repo.base
    ? await git(top, ["cat-file", "-e", `${b.repo.base}^{commit}`]).then(
        () => true,
        () => false,
      )
    : null;
  if (hasBase === false)
    lines.push(
      `Commit ${b.repo.base!.slice(0, 8)} isn't in this clone yet. The agent will fetch it first.`,
    );
  let applies: boolean | null = null;
  if (b.patch && hasBase) {
    // Tried in a throwaway index on that commit: the folder and its own index stay as they are.
    const idx = path.join(top, ".git", `friday-handoff-check-${process.pid}`);
    try {
      await run("git", ["read-tree", b.repo.base!], {
        cwd: top,
        env: { ...process.env, GIT_INDEX_FILE: idx },
      });
      const tmp = `${idx}.patch`;
      await writeFile(tmp, b.patch);
      applies = await run("git", ["apply", "--cached", "--check", tmp], {
        cwd: top,
        env: { ...process.env, GIT_INDEX_FILE: idx },
      }).then(
        () => true,
        () => false,
      );
      await Promise.all([idx, tmp].map((f) => rm(f, { force: true })));
    } catch {
      applies = null;
    }
    lines.push(
      applies
        ? "Their changes go onto it cleanly."
        : applies === false
          ? "Their changes don't go on cleanly. The agent will bring them in and say what clashed."
          : "",
    );
  }
  return {
    repo: true,
    sameRemote,
    hasBase,
    applies,
    lines: lines.filter(Boolean),
  };
}

/** Where the patch waits for the agent picking it up: Friday's own data folder, never inside their repository. */
export async function keepPatch(
  home: string,
  sid: string,
  patch: string,
): Promise<string> {
  const dir = path.join(home, "handoffs");
  await mkdir(dir, { recursive: true });
  const f = path.join(dir, `${sid}.patch`);
  await writeFile(f, patch);
  return f;
}

/** What the record can't promise: their last edit may be half made and their last test run older than their last change. */
export const PICK_UP_CHECK =
  "Then, before building on it: look at the code as it is now (git status, git diff, and the files they were changing), finish or undo anything half done, and run the tests. Say in a line what you found before you go on.";

/** The first message for the agent picking it up. */
export function pickUpText(b: HandoffBundle, patchFile: string | null): string {
  const parts: string[] = [];
  parts.push(
    `You're picking up "${b.title}", handed over by ${b.from}${b.made ? ` (${b.made.slice(0, 10)})` : ""}. This folder is a fresh copy of the project, so nothing here can be lost.`,
  );
  if (b.note) parts.push(`${b.from}'s note:\n${b.note}`);
  const where = [
    b.repo.remote && `the repository ${b.repo.remote}`,
    b.repo.branch && `their branch ${b.repo.branch}`,
    b.repo.base && `commit ${b.repo.base}`,
  ]
    .filter(Boolean)
    .join(", ");
  if (patchFile && b.repo.base)
    parts.push(
      `First bring their work in. It was done on ${where}. Their changes since that commit are one patch at ${patchFile}.\n` +
        `1. If \`git cat-file -e ${b.repo.base}\` fails, run \`git fetch\`.\n` +
        `2. Run \`git switch -c handoff-${b.repo.base.slice(0, 8)} ${b.repo.base}\`.\n` +
        `3. Run \`git apply --3way ${patchFile}\`. If anything clashes, fix it the way their work intended and say what clashed.`,
    );
  else if (patchFile)
    parts.push(
      `Their changes are one patch at ${patchFile}. Bring them in with \`git apply --3way ${patchFile}\`, and say if anything clashed.`,
    );
  else if (where)
    parts.push(`It was done on ${where}. There were no changes to bring in.`);
  if (b.left.length)
    parts.push(
      `Not in the patch (ask ${b.from} if you need them): ${b.left.map((l) => `${l.path} (${l.why})`).join(", ")}.`,
    );
  // As a cut-off agent's taker is told (handoff.ts CUT_OFF_CHECK): the record says what was done, not that the code is whole.
  parts.push(PICK_UP_CHECK);
  for (const a of b.agents)
    if (a.brief)
      parts.push(
        `What ${a.name}${a.tool ? ` (${a.tool})` : ""} did:\n${a.brief}`,
      );
  if (b.board.length)
    parts.push(
      `Their board:\n${b.board.map((t) => `- [${t.status}] ${t.title}${t.who ? ` (${t.who})` : ""}`).join("\n")}`,
    );
  parts.push(
    "Then carry on from where they stopped. Build on what they found rather than redoing it.",
  );
  return parts.join("\n\n");
}

/** Whether a path is a folder on this computer. */
export const isDir = (p: string) =>
  stat(p).then(
    (s) => s.isDirectory(),
    () => false,
  );

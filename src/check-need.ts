import { RISKS } from "./code-review.js";
import { isUiFile } from "./preview-check.js";
import { trivialChange } from "./proof-offer.js";
import { TEST_FILE } from "./receipt.js";
import type { ClaimKind } from "./claims.js";

/**
 * What a finished turn needs checked (spec 22; Arun, 2026-12-08: "we activate proofs in general but we want to be smart with this
 * ... we don't want to spam the entire chat do it after every run when it is not necessary"). One answer per turn, from what its
 * own run wrote and what it said and ran:
 *  - none: nothing runs and nothing is posted (docs, comments, config, churn, a tree already checked);
 *  - quiet: the checks run; a pass is one folded line, a failure is loud as ever;
 *  - full: as quiet, and a page that changed is walked (and offered for a recording).
 * Pure, so every row of the spec is a test (test/check-need.test.ts).
 */

export type Need = "none" | "quiet" | "full";
export type NeedWhy = "nothing written" | "docs only" | "comments or whitespace only" | "config only" | "already checked" | "no tests here" | "tests" | "code" | "manifest" | "page" | "risky" | "claimed";

export interface TurnFile {
  truncated?: boolean;
  path: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

/** Docs: prose a person reads, never run. (.mdx draws a page, so it is UI, not docs.) */
const DOCS = /\.(md|markdown|txt|rst|adoc)$|(^|\/)docs?\/|(^|\/)(LICEN[CS]E|CHANGELOG|AUTHORS|CODEOWNERS)(\.[^/]*)?$/i;
/** Config nothing here runs: CI, containers, editor and repo settings, examples of environment. A manifest is not this (MANIFEST). */
const CONFIG = /^\.github\/|^\.gitlab-ci\.yml$|^\.circleci\/|(^|\/)(Dockerfile|\.dockerignore|docker-compose[^/]*\.ya?ml|\.gitignore|\.gitattributes|\.editorconfig|\.nvmrc|\.node-version|\.tool-versions|\.env\.[^/]*example|\.env\.sample|render\.yaml|vercel\.json|netlify\.toml|fly\.toml|\.prettierrc[^/]*|\.vscode\/[^/]*|\.idea\/.*)$|\.(ya?ml|toml|ini)$/i;
/** What says how the project builds or what it depends on: a change here can break anything, so the build runs too. */
const MANIFEST = /(^|\/)(package\.json|tsconfig[^/]*\.json|go\.mod|Cargo\.toml|pyproject\.toml|requirements[^/]*\.txt|Gemfile|composer\.json|build\.gradle(\.kts)?|pom\.xml|vite\.config\.[cm]?[jt]s|webpack\.config\.[cm]?[jt]s|next\.config\.[cm]?[jt]s)$/i;
/** Over this much, a change is big: worth the review when review is on Auto. */
const BIG_LINES = 400;
const BIG_FILES = 10;

const isDocs = (p: string) => DOCS.test(p);
const isConfig = (p: string) => CONFIG.test(p) && !MANIFEST.test(p);
const isTest = (p: string) => TEST_FILE.test(p);

export interface NeedIn {
  /** The files this run wrote (run-scope.ts's own: churn and earlier changes already taken out). */
  files: readonly TurnFile[];
  /** The kinds the agent's last message claimed (claims.ts). */
  claims: readonly ClaimKind[];
  /** A key for the tree the check would look at, and the key of the last tree a check passed on in this lane, if any. */
  tree?: string;
  passedTree?: string;
  /** The project has a test command Friday knows (claims.ts commandFor), or the agent ran tests in its turn. */
  hasTests: boolean;
}

export interface NeedOut {
  need: Need;
  why: NeedWhy;
  /** The kinds to check: the tests, the build when a manifest moved, and whatever it claimed. */
  kinds: ClaimKind[];
  /** Walk the page (and offer the recording): a page-drawing file changed. */
  walk: boolean;
  /** Worth a second agent's review when review is on Auto: risky paths, or big. */
  review: boolean;
}

const none = (why: NeedWhy): NeedOut => ({ need: "none", why, kinds: [], walk: false, review: false });

export function checkNeed(t: NeedIn): NeedOut {
  const files = t.files.filter((f) => f.path);
  const claimed = [...new Set(t.claims)];
  // A claim stands to be checked whatever the files: "the build passes" said of a docs change is still a claim.
  if (!files.length) return claimed.length ? { need: "quiet", why: "claimed", kinds: claimed, walk: false, review: false } : none("nothing written");
  if (t.tree && t.passedTree && t.tree === t.passedTree) return none("already checked");
  const paths = files.map((f) => f.path.replace(/\\/g, "/"));
  const claimsOnly = (why: NeedWhy): NeedOut => (claimed.length ? { need: "quiet", why: "claimed", kinds: claimed, walk: false, review: false } : none(why));
  if (paths.every(isDocs)) return claimsOnly("docs only");
  // Only a patch that shows its lines can say it moved nothing but whitespace (a cut-short or empty one says nothing).
  const shown = files.every((f) => !!f.patch && /^[+-](?![+-]{2} )/m.test(f.patch) && !f.truncated);
  if (shown && trivialChange(files.map((f) => ({ path: f.path, ...(f.patch ? { patch: f.patch } : {}) })))) return claimsOnly("comments or whitespace only");
  if (paths.every((p) => isDocs(p) || isConfig(p))) return claimsOnly("config only");

  const manifest = paths.some((p) => MANIFEST.test(p));
  const page = paths.some((p) => isUiFile(p) && !isTest(p));
  const lines = files.reduce((n, f) => n + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  const risky = RISKS.some(([label, re]) => label !== "CI config" && label !== "Infra" && label !== "Dependencies" && paths.some((p) => re.test(p)));
  const review = risky || files.length > BIG_FILES || lines > BIG_LINES;
  const kinds: ClaimKind[] = [...new Set<ClaimKind>([...(t.hasTests ? (["tests"] as const) : []), ...(manifest ? (["build"] as const) : []), ...claimed])];
  // Code, and nothing here can prove it: no tests, no build that moved, nothing claimed. A card would only say "Not proven" again.
  if (!kinds.length && !page) return none("no tests here");
  const why: NeedWhy = page ? "page" : risky ? "risky" : manifest ? "manifest" : paths.every(isTest) ? "tests" : "code";
  return { need: page ? "full" : "quiet", why, kinds, walk: page, review };
}

/**
 * Whether the agent changed files after it last ran a check of this kind in its turn: then what it ran is not of the tree it left,
 * and Friday runs it again. `calls` is the turn's tool calls in order, each an edit or a check of some kind.
 */
export function editedAfter(calls: readonly { seq: number; edit?: boolean; kind?: ClaimKind | null }[], kind: ClaimKind): boolean {
  let lastCheck = -1;
  let lastEdit = -1;
  for (const c of calls) {
    if (c.kind === kind) lastCheck = Math.max(lastCheck, c.seq);
    if (c.edit) lastEdit = Math.max(lastEdit, c.seq);
  }
  return lastCheck >= 0 && lastEdit > lastCheck;
}

/** A tool call that writes files: the coding tools' edit and write tools (shell writes are read by the change set, not here). */
export const EDIT_TOOL = /^(edit|multiedit|write|str_replace[a-z_]*|apply_patch|create_file|write_file|edit_file|replace|insert|notebookedit|patch)$/i;

/** A key for a change set's content: the files, their sizes and their patches. Two checks of the same key would say the same. */
export function treeKey(files: readonly TurnFile[]): string {
  let h = 2166136261;
  const parts = files.map((f) => `${f.path}\u0000${f.additions ?? 0}\u0000${f.deletions ?? 0}\u0000${f.patch ?? ""}`).sort();
  for (const ch of parts.join("\u0001")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${files.length}-${h.toString(36)}`;
}

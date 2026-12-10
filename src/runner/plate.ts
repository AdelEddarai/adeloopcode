/**
 * What's on my plate, the runner's half (src/plate.ts; spec 26 item 2). Read-only, with this computer's own GitHub login: your PRs
 * and the ones waiting on your review (workspace.ts pullRequests), the issues assigned to you (issues), and CI on the main branch of
 * the repos you've been working in, through your `gh` (`gh run list`). Each row's repo is found on this computer when it is here.
 * Kept two minutes, so opening Home again is instant; a second ask while one is out waits for it.
 */
import { ciFindings, type CiRun, type FoundItem } from "../found-work.js";
import { plateRows, type PlateRow } from "../plate.js";
import { gh } from "./git.js";
import { localRepo } from "./pr-actions.js";
import { issues, parseRepo, pullRequests, recentRepos } from "./workspace.js";

const KEEP_MS = 2 * 60_000;
/** How many of your most recent repos have their main branch's CI looked at. */
const REPOS = 4;
let kept: { at: number; v: Promise<Plate> } | null = null;

export interface Plate {
  available: boolean;
  reason?: string;
  rows: PlateRow[];
}

async function brokenMains(): Promise<FoundItem[]> {
  // A scan of its own (1.5 s at most, and the plate is kept two minutes): the shared cache can be from before a repo was cloned.
  const repos = (await recentRepos(24).catch(() => [])).filter((r) => r.remote && parseRepo(r.remote)?.slug).slice(0, REPOS);
  const each = await Promise.all(
    repos.map(async (r) => {
      const slug = parseRepo(r.remote!)!.slug!;
      const branch = (await gh(r.path, ["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]).catch(() => "")).trim() || "main";
      const out = await gh(r.path, ["run", "list", "--branch", branch, "--limit", "20", "--json", "workflowName,conclusion,createdAt,url"]).catch(() => "[]");
      let runs: CiRun[] = [];
      try {
        runs = JSON.parse(out) as CiRun[];
      } catch {}
      return ciFindings(Array.isArray(runs) ? runs : [], { repo: slug, folder: r.path, branch }).filter((f) => f.kind === "broken");
    }),
  );
  return each.flat();
}

async function look(away: string[]): Promise<Plate> {
  const [prs, iss, found] = await Promise.all([pullRequests(), issues(), brokenMains().catch(() => [] as FoundItem[])]);
  if (!prs.available && !iss.available && !found.length) return { available: false, reason: prs.reason ?? iss.reason ?? "", rows: [] };
  const rows = plateRows({ mine: prs.mine, review: prs.review, assigned: iss.assigned, found, away });
  // The repo on this computer, for each repo the rows name (one look each).
  const folders = new Map<string, string | null>();
  for (const f of found) folders.set(f.repo, f.folder);
  for (const repo of new Set(rows.map((r) => r.repo).filter(Boolean)))
    if (!folders.has(repo)) folders.set(repo, (await localRepo({ repo }).catch(() => ({ folder: null }))).folder?.path ?? null);
  return { available: true, rows: rows.map((r) => ({ ...r, folder: folders.get(r.repo) ?? null })) };
}

/** The plate now (or as it was a moment ago); `fresh` looks again. Rows put away (`away`) are left out. */
export function plate(o: { away?: string[]; fresh?: boolean } = {}): Promise<Plate> {
  const away = o.away ?? [];
  if (!kept || o.fresh || Date.now() - kept.at > KEEP_MS) {
    const v = look([]);
    kept = { at: Date.now(), v };
    v.catch(() => (kept = null));
  }
  return kept.v.then((p) => ({ ...p, rows: p.rows.filter((r) => !away.includes(r.id)) }));
}

import { homedir } from "node:os";
import { failedChecks } from "../pr-checks.js";
import { checksFrom, rollup } from "./ci-checks.js";
import { gh } from "./git.js";

/**
 * The GitHub side of Ticket → PR and the CI fixer (tickets.ts, ci-fixer.ts), through the gh this computer is signed in with: an issue
 * with its labels and comments, a comment on it, a pull request's state and checks, a failing job's log, a re-run of the failed jobs,
 * the person's open pull requests, and Merge, which only the person's press reaches (ship-loop.ts). Each answer is plain data;
 * nothing here decides anything.
 */

export type ShipGh =
  | { do: "issue"; repo: string; number: number }
  | { do: "comment"; repo: string; number: number; body: string }
  | { do: "pr"; repo: string; number: number }
  | { do: "checks"; repo: string; number: number }
  | { do: "log"; repo: string; run: string; job?: string }
  | { do: "rerun"; repo: string; run: string }
  | { do: "merge"; repo: string; number: number }
  | { do: "mine"; repo: string }
  | { do: "default"; repo: string };

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const ID = /^\d{1,20}$/;

const rows = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
const who = (u: unknown) => String((u as { login?: unknown } | null)?.login ?? "");

export async function shipGh(a: ShipGh): Promise<Record<string, unknown>> {
  if (!REPO.test(a.repo) || a.repo.includes("..")) throw new Error("That isn't a repository (owner/name).");
  const home = homedir();
  switch (a.do) {
    case "issue": {
      const v = JSON.parse(await gh(home, ["issue", "view", String(a.number), "--repo", a.repo, "--json", "number,title,body,labels,comments,state,url"])) as Record<string, unknown>;
      return {
        number: Number(v.number),
        title: String(v.title ?? "").slice(0, 300),
        body: String(v.body ?? "").slice(0, 12000),
        labels: rows(v.labels).map((l) => String(l.name ?? "")).filter(Boolean).slice(0, 20),
        comments: rows(v.comments).slice(-20).map((c) => ({ author: who(c.author), body: String(c.body ?? "").slice(0, 4000) })),
        state: String(v.state ?? "").toLowerCase() === "closed" ? "closed" : "open",
        url: String(v.url ?? ""),
      };
    }
    case "comment": {
      const r = JSON.parse(await gh(home, ["api", "-X", "POST", `repos/${a.repo}/issues/${Math.floor(a.number)}/comments`, "-f", `body=${a.body.slice(0, 60000)}`])) as { html_url?: unknown };
      return { url: String(r.html_url ?? "") };
    }
    case "pr": {
      const v = JSON.parse(await gh(home, ["pr", "view", String(a.number), "--repo", a.repo, "--json", "number,title,url,state,headRefName,headRefOid,baseRefName,isCrossRepository,author"])) as Record<string, unknown>;
      const state = String(v.state ?? "").toUpperCase();
      return {
        number: Number(v.number),
        title: String(v.title ?? "").slice(0, 300),
        url: String(v.url ?? ""),
        state: state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : "open",
        branch: String(v.headRefName ?? ""),
        head: String(v.headRefOid ?? ""),
        base: String(v.baseRefName ?? ""),
        fork: v.isCrossRepository === true,
        author: who(v.author),
      };
    }
    case "checks": {
      // gh exits 8 when a check failed, with the JSON still on stdout.
      const out = await gh(home, ["pr", "checks", String(a.number), "--repo", a.repo, "--json", "name,workflow,link,bucket,state"]).catch((e: Error & { stdout?: string }) => {
        if (e.stdout?.trim().startsWith("[")) return e.stdout;
        if (/no checks reported/i.test(e.message)) return "[]";
        throw e;
      });
      const json = JSON.parse(out || "[]") as unknown;
      const checks = checksFrom(json);
      return { state: rollup(checks).state, failing: failedChecks(json), total: checks.length };
    }
    case "log": {
      if (!ID.test(a.run) || (a.job && !ID.test(a.job))) throw new Error("That isn't a run.");
      const log = await gh(home, ["run", "view", a.run, "--repo", a.repo, ...(a.job ? ["--job", a.job] : []), "--log-failed"]).catch((e: Error & { stdout?: string }) => e.stdout ?? "");
      return { log: log.slice(-200_000) };
    }
    case "rerun": {
      if (!ID.test(a.run)) throw new Error("That isn't a run.");
      await gh(home, ["run", "rerun", a.run, "--repo", a.repo, "--failed"]);
      return { ok: true };
    }
    case "merge": {
      // Only ever from the person's press (ship-loop.ts merge): a squash, as Code Review's Merge does.
      await gh(home, ["pr", "merge", String(a.number), "--repo", a.repo, "--squash"]);
      return { ok: true };
    }
    case "mine": {
      const v = JSON.parse(await gh(home, ["pr", "list", "--repo", a.repo, "--author", "@me", "--state", "open", "--json", "number,title,url,headRefName,baseRefName,isCrossRepository,author", "--limit", "30"])) as unknown;
      return { prs: rows(v).map((p) => ({ number: Number(p.number), title: String(p.title ?? "").slice(0, 300), url: String(p.url ?? ""), branch: String(p.headRefName ?? ""), base: String(p.baseRefName ?? ""), fork: p.isCrossRepository === true, author: who(p.author) })) };
    }
    case "default": {
      const b = (await gh(home, ["repo", "view", a.repo, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]).catch(() => "")).trim();
      return { branch: b };
    }
  }
}

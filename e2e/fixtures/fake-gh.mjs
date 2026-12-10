// Two stand-ins for the GitHub CLI in one file, picked by what the test sets:
// - FAKE_GH_DIR (CI in the IDE, Arun, 2026-11-19, wave 3): answers from files in that folder, so a spec can turn a check from running
//   to failed, or take the pull request away, while it runs: pr.json (gh pr view), checks.json (gh pr checks, exit 8 on a failure;
//   checks-<n>.json for one pull request), log-<job>.txt (gh run view --job <job> --log-failed); and Ticket → PR's and the CI fixer's
//   calls (issue view, pr create, pr merge, run rerun, pr list), below.
// - FAKE_GH_STATE (stacked pull requests): keeps its pull requests and every call it was given in that JSON file, and answers the
//   few calls Friday makes: auth status, pr create, pr edit, pr view.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

if (process.env.FAKE_GH_DIR) {
  const dir = process.env.FAKE_GH_DIR || "";
  const args = process.argv.slice(2);
  if (dir) appendFileSync(path.join(dir, "calls.log"), `${args.join(" ")}\n`);
  const read = (name) => (dir && existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), "utf8") : null);

  // A crew mate's GitHub wake (spec 24 wave 3, mate-wakes.ts githubGate): a conditional read of a repository's events in events.json,
  // answered 304 while its ETag (a hash of the file) is the one sent, as GitHub does; each answer's status kept in conditional.log.
  if (args[0] === "api" && args[1] === "-i") {
    const route = args[args.length - 1];
    const sent = args.includes("-H") ? (args[args.indexOf("-H") + 1] ?? "").replace(/^If-None-Match:\s*/i, "") : "";
    const body = /\/events\b/.test(route) ? (read("events.json") ?? "[]") : /\/actions\/runs\b/.test(route) ? JSON.stringify({ workflow_runs: JSON.parse(read("runs.json") ?? "[]") }) : "[]";
    let h = 0;
    for (const c of body) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const etag = `W/"${h.toString(16)}"`;
    if (sent && sent === etag) {
      appendFileSync(path.join(dir, "conditional.log"), "304\n");
      process.stdout.write(`HTTP/2.0 304 Not Modified\nEtag: ${etag}\nX-Poll-Interval: 60\n\n`);
      process.stderr.write("gh: HTTP 304\n");
      process.exit(1);
    }
    appendFileSync(path.join(dir, "conditional.log"), "200\n");
    process.stdout.write(`HTTP/2.0 200 OK\nEtag: ${etag}\nX-Poll-Interval: 60\n\n${body}`);
  }
  // An automation watching a repository (automations.ts gh.watch): who's signed in, and the open issues in issues.json.
  else if (args[0] === "api" && args[1] === "user") process.stdout.write("ada\n");
  else if (args[0] === "issue" && args[1] === "list") process.stdout.write(read("issues.json") ?? "[]");
  // Watching for failing checks (gh.watch "ci"): the default branch, and the workflow runs on it in runs.json, newest first.
  else if (args[0] === "repo" && args[1] === "view") process.stdout.write("main\n");
  else if (args[0] === "run" && args[1] === "list") process.stdout.write(read("runs.json") ?? "[]");
  // /friday in pull request comments (pr-commands.ts): the comments in pr-comments.json, permissions in perm-<login>.txt, and the
  // reactions and replies Friday posts, kept in posted.json for the spec to read.
  else if (args[0] === "api" && /\/issues\/comments\?/.test(args[1] ?? "")) process.stdout.write(read("pr-comments.json") ?? "[]");
  else if (args[0] === "api" && /\/pulls\/comments\?/.test(args[1] ?? "")) process.stdout.write("[]");
  else if (args[0] === "api" && /\/collaborators\/[^/]+\/permission$/.test(args[1] ?? "")) process.stdout.write(`${(read(`perm-${args[1].split("/").at(-2)}.txt`) ?? "read").trim()}\n`);
  // Spec 26 (runner/eng.ts): a pull request's inline comments, conversation, reviews and commits in pr-<n>-inline.json,
  // pr-<n>-convo.json, pr-<n>-reviews.json and pr-<n>-commits.json; a commit's files in commit-<sha>.json; a diff in pr-<n>.diff;
  // the person's pull requests for the standup in search-prs.json.
  else if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments\?/.test(args[1] ?? "")) process.stdout.write(read(`pr-${args[1].split("/")[4]}-inline.json`) ?? "[]");
  else if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/\d+\/comments\?/.test(args[1] ?? "")) process.stdout.write(read(`pr-${args[1].split("/")[4]}-convo.json`) ?? "[]");
  else if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/reviews\?/.test(args[1] ?? "")) process.stdout.write(read(`pr-${args[1].split("/")[4]}-reviews.json`) ?? "[]");
  else if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/pulls\/\d+\/commits\?/.test(args[1] ?? "")) process.stdout.write(read(`pr-${args[1].split("/")[4]}-commits.json`) ?? "[]");
  else if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/commits\/\w+$/.test(args[1] ?? "")) process.stdout.write(read(`commit-${args[1].split("/")[4]}.json`) ?? "{}");
  else if (args[0] === "pr" && args[1] === "diff") process.stdout.write(read(`pr-${args[2]}.diff`) ?? "");
  else if (args[0] === "search" && args[1] === "prs") process.stdout.write(read("search-prs.json") ?? "[]");
  else if (args[0] === "api" && args[1] === "-X") {
    const [method, route] = [args[2], args[3]];
    const input = args.indexOf("--input") >= 0 ? args[args.indexOf("--input") + 1] : "";
    const field = input && existsSync(input) ? readFileSync(input, "utf8") : (args[args.indexOf("-f") + 1] ?? "").replace(/^(content|body)=/, "");
    const posted = JSON.parse(read("posted.json") ?? "[]");
    const id = posted.length + 1;
    posted.push({ id, method, route, field });
    writeFileSync(path.join(dir, "posted.json"), JSON.stringify(posted, null, 2));
    process.stdout.write(method === "DELETE" ? "" : JSON.stringify({ id, html_url: `https://github.com/${route}#${id}` }));
  }
  // Ticket → PR and the CI fixer (ship-loop.ts): an issue in issue-<n>.json; a pull request opened from a ticket kept as pr-<n>.json
  // (the number from next-pr.txt, the repository from repo.txt) with created.json for the spec to read; a merge marks it merged; a
  // re-run of failed jobs logged in reruns.log, after-rerun.json (if there) becoming checks.json; the person's own in prs-mine.json.
  else if (args[0] === "issue" && args[1] === "view") {
    const issue = read(`issue-${args[2]}.json`);
    if (issue === null) {
      process.stderr.write(`GraphQL: Could not resolve to an issue with the number of ${args[2]}.\n`);
      process.exit(1);
    }
    process.stdout.write(issue);
  } else if (args[0] === "pr" && args[1] === "create") {
    const flag = (n) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : undefined);
    const number = Number((read("next-pr.txt") ?? "501").trim());
    writeFileSync(path.join(dir, "next-pr.txt"), String(number + 1));
    const repo = (read("repo.txt") ?? "acme/site").trim();
    const url = `https://github.com/${repo}/pull/${number}`;
    const body = flag("--body-file") && existsSync(flag("--body-file")) ? readFileSync(flag("--body-file"), "utf8") : "";
    writeFileSync(path.join(dir, `pr-${number}.json`), JSON.stringify({ number, title: flag("--title"), url, headRefName: flag("--head"), headRefOid: `head${number}`, baseRefName: flag("--base"), body, isCrossRepository: false, state: "OPEN", author: { login: "ada" } }));
    const created = JSON.parse(read("created.json") ?? "[]");
    created.push({ number, url, head: flag("--head"), base: flag("--base"), title: flag("--title"), body });
    writeFileSync(path.join(dir, "created.json"), JSON.stringify(created, null, 2));
    process.stdout.write(`${url}\n`);
  } else if (args[0] === "pr" && args[1] === "merge") {
    const pr = JSON.parse(read(`pr-${args[2]}.json`) ?? "null");
    if (!pr) {
      process.stderr.write("no pull request found\n");
      process.exit(1);
    }
    writeFileSync(path.join(dir, `pr-${args[2]}.json`), JSON.stringify({ ...pr, state: "MERGED" }));
    appendFileSync(path.join(dir, "merges.log"), `${args[2]}\n`);
  } else if (args[0] === "run" && args[1] === "rerun") {
    appendFileSync(path.join(dir, "reruns.log"), `${args[2]}\n`);
    if (existsSync(path.join(dir, "after-rerun.json"))) renameSync(path.join(dir, "after-rerun.json"), path.join(dir, "checks.json"));
  } else if (args[0] === "pr" && args[1] === "list") process.stdout.write(read("prs-mine.json") ?? "[]");
  else if (args[0] === "pr" && args[1] === "view" && read(`pr-${args[2]}.json`) !== null) process.stdout.write(read(`pr-${args[2]}.json`));
  else if (args[0] === "pr" && args[1] === "view") {
    const pr = read("pr.json");
    if (pr === null) {
      process.stderr.write('no pull requests found for branch "refunds"\n');
      process.exit(1);
    }
    process.stdout.write(pr);
  } else if (args[0] === "pr" && args[1] === "checks") {
    const checks = read(`checks-${args[2]}.json`) ?? read("checks.json") ?? "[]";
    process.stdout.write(checks);
    process.exit(JSON.parse(checks).some((c) => c.bucket === "fail") ? 8 : 0);
  } else if (args[0] === "run" && args[1] === "view") {
    const job = args[args.indexOf("--job") + 1];
    const log = read(`log-${job}.txt`);
    if (log === null) {
      process.stderr.write("no log\n");
      process.exit(1);
    }
    process.stdout.write(log);
  } else {
    process.stderr.write(`fake gh: not handled: ${args.join(" ")}\n`);
    process.exit(1);
  }
} else {
  const file = process.env.FAKE_GH_STATE;
  const args = process.argv.slice(2);
  // The Stack view asks about every part at once: a read can land beside another call's write, so a write is a rename and a torn read is tried again.
  const load = () => {
    for (let i = 0; i < 20; i++) {
      try {
        return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { prs: [], calls: [] };
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
    return { prs: [], calls: [] };
  };
  const state = load();
  // One line per call, with the body's text (a file when the call ends), so a test can read what was said.
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const body = flag("--body-file") && existsSync(flag("--body-file")) ? readFileSync(flag("--body-file"), "utf8") : undefined;
  state.calls.push({ args, ...(body !== undefined ? { body } : {}) });
  const save = () => {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, file);
  };
  const find = (x) => state.prs.find((p) => p.url === x || String(p.number) === String(x) || p.head === x);
  const fail = (msg) => {
    save();
    process.stderr.write(msg + "\n");
    process.exit(1);
  };

  if (args[0] === "auth") {
    if (process.env.FAKE_GH_AUTH === "no") fail("You are not logged into any GitHub hosts.");
    save();
  } else if (args[0] === "pr" && args[1] === "create") {
    const number = state.prs.length + 1;
    const url = `https://github.com/acme/widgets/pull/${number}`;
    state.prs.push({ number, url, head: flag("--head"), base: flag("--base"), title: flag("--title"), body, state: "OPEN", checks: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
    save();
    console.log(url);
  } else if (args[0] === "pr" && args[1] === "edit") {
    const pr = find(args[2]);
    if (!pr) fail("no pull request found");
    if (flag("--base")) pr.base = flag("--base");
    if (body !== undefined) pr.body = body;
    save();
  } else if (args[0] === "pr" && args[1] === "view") {
    const pr = find(args[2]);
    if (!pr) fail("no pull requests found for branch");
    save();
    console.log(JSON.stringify({ number: pr.number, state: pr.state, url: pr.url, statusCheckRollup: pr.checks, baseRefName: pr.base }));
  } else {
    fail(`fake gh: unknown call ${args.join(" ")}`);
  }
}

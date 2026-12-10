import type { GithubEvent } from "./automations.js";
import type { EngineMode, EngineTool } from "./types.js";

/**
 * The coding tools' automation templates, each with a preflight so it only starts a session, and uses the person's plan, when
 * there is something to do (Arun, 2026-12-06: "There's also a gallery of six templates… i think this needs to be done for the
 * coding tools automation!"). Plain data: one more is one more entry here. A script preflight comes in two spellings, sh for macOS
 * and Linux and PowerShell for Windows, and the page picks the one for the computer it runs on. Every one uses the person's own
 * plans and never merges: a fix opens a pull request for them to look at.
 */

export type TemplateWhen =
  | { kind: "github"; event: GithubEvent; label: string }
  | { kind: "schedule"; every: "daily" | "weekly"; at: string; days: number[] };

export type TemplatePreflight = { kind: "words"; text: string } | { kind: "script"; posix: string; windows: string };

export interface CodingTemplate {
  id: string;
  title: string;
  /** Which icon the gallery draws (the page maps these to its icon set). */
  icon: "ci" | "triage" | "deps" | "flaky" | "review" | "docs";
  /** The card's three lines. */
  lines: { when: string; preflight: string; does: string };
  /** About how often it would start a session, after its preflight. */
  cadence: string;
  name: string;
  when: TemplateWhen;
  who: { tool: EngineTool; mode: EngineMode };
  does: string;
  then: { pr: boolean; notify: boolean };
  limits: { perDay: number; offline: "wait" | "skip" };
  preflight: TemplatePreflight;
}

const FLAKY_SH = `# Start only when a check failed and then passed on the same commit, one not seen before.
flipped=$(gh run list --limit 50 --json headSha,conclusion --jq 'group_by(.headSha)[] | select((map(.conclusion) | unique | length) > 1) | .[0].headSha') || { echo "gh couldn't list the runs"; exit 1; }
seen=$(cat "$FRIDAY_STATE" 2>/dev/null)
printf '%s\\n' "$flipped" > "$FRIDAY_STATE"
for s in $flipped; do
  case "$seen" in *"$s"*) ;; *) echo "A check flipped on $(printf %.7s "$s")"; exit 0 ;; esac
done
echo "Nothing flipped since the last look"
exit 1`;

const FLAKY_PS = `# Start only when a check failed and then passed on the same commit, one not seen before.
$flipped = @(gh run list --limit 50 --json headSha,conclusion --jq 'group_by(.headSha)[] | select((map(.conclusion) | unique | length) > 1) | .[0].headSha')
if ($LASTEXITCODE -ne 0) { "gh couldn't list the runs"; exit 1 }
$seen = if (Test-Path $env:FRIDAY_STATE) { @(Get-Content $env:FRIDAY_STATE) } else { @() }
Set-Content -Path $env:FRIDAY_STATE -Value ($flipped -join "\`n")
foreach ($s in $flipped) { if ($s -and $seen -notcontains $s) { "A check flipped on $($s.Substring(0, 7))"; exit 0 } }
'Nothing flipped since the last look'
exit 1`;

const DEPS_SH = `# Start only when an update is out (npm, for a Node project).
[ -f package.json ] || { echo "No package.json here"; exit 1; }
n=$(npm outdated --parseable 2>/dev/null | grep -c .)
[ "$n" -gt 0 ] || { echo "Everything is up to date"; exit 1; }
echo "$n packages have updates"`;

const DEPS_PS = `# Start only when an update is out (npm, for a Node project).
if (-not (Test-Path package.json)) { 'No package.json here'; exit 1 }
$n = @(npm outdated --parseable 2>$null | Where-Object { $_ }).Count
if ($n -eq 0) { 'Everything is up to date'; exit 1 }
"$n packages have updates"
exit 0`;

const DOCS_SH = `# Start only when code changed since the last run and the docs didn't keep up.
last=$(cat "$FRIDAY_STATE" 2>/dev/null)
git fetch -q 2>/dev/null
now=$(git rev-parse '@{u}' 2>/dev/null || git rev-parse HEAD 2>/dev/null) || { echo "Not a git repository"; exit 1; }
echo "$now" > "$FRIDAY_STATE"
[ -n "$last" ] || { echo "First look: noted $(printf %.7s "$now")"; exit 1; }
[ "$last" != "$now" ] || { echo "No new commits"; exit 1; }
code=$(git diff --name-only "$last" "$now" -- . ':!*.md' ':!docs' | grep -c .)
[ "$code" -gt 0 ] || { echo "Only docs changed"; exit 1; }
echo "$code code files changed since $(printf %.7s "$last")"`;

const DOCS_PS = `# Start only when code changed since the last run and the docs didn't keep up.
$last = if (Test-Path $env:FRIDAY_STATE) { "$(Get-Content $env:FRIDAY_STATE -Raw)".Trim() } else { '' }
git fetch -q 2>$null
$now = git rev-parse '@{u}' 2>$null
if ($LASTEXITCODE -ne 0) { $now = git rev-parse HEAD 2>$null }
if ($LASTEXITCODE -ne 0) { 'Not a git repository'; exit 1 }
Set-Content -Path $env:FRIDAY_STATE -Value $now
if (-not $last) { "First look: noted $($now.Substring(0, 7))"; exit 1 }
if ($last -eq $now) { 'No new commits'; exit 1 }
$code = @(git diff --name-only $last $now -- . ':!*.md' ':!docs' | Where-Object { $_ }).Count
if ($code -eq 0) { 'Only docs changed'; exit 1 }
"$code code files changed since $($last.Substring(0, 7))"
exit 0`;

export const CODING_TEMPLATES: CodingTemplate[] = [
  {
    id: "fix-ci-main",
    title: "Fix failing CI on main",
    icon: "ci",
    lines: { when: "A check fails on main", preflight: "Only new failures, not known flaky", does: "Finds the cause, fixes it, opens a PR" },
    cadence: "About 1 run a week",
    name: "Fix failing CI on main",
    when: { kind: "github", event: "ci", label: "" },
    who: { tool: "claude", mode: "full" },
    does: "A check failed on the main branch. Read its log, find the cause, fix it, and run the tests again until they pass. Keep the fix small.\n\n{{event}}",
    then: { pr: true, notify: true },
    limits: { perDay: 3, offline: "wait" },
    preflight: { kind: "words", text: "This is a new failure: not a test that is known to be flaky, and not the same failure a run is already working on." },
  },
  {
    id: "triage-issues",
    title: "Triage new issues",
    icon: "triage",
    lines: { when: "An issue is opened", preflight: "Skip ones that already have a label", does: "Suggests labels and a summary, changes nothing" },
    cadence: "A few a day, small",
    name: "Triage new issues",
    when: { kind: "github", event: "issue", label: "" },
    who: { tool: "claude", mode: "plan" },
    does: "A new issue came in. Read it, find where in the code it lives, and reply with: the labels it should have, a two-line summary, how big the fix is, and any duplicate you found. Don't change anything.\n\n{{event}}",
    then: { pr: false, notify: true },
    limits: { perDay: 20, offline: "wait" },
    preflight: { kind: "words", text: "The issue has no labels yet, and it is a real report or request, not spam or an empty template." },
  },
  {
    id: "weekly-deps",
    title: "Weekly dependency bumps",
    icon: "deps",
    lines: { when: "Mondays at 9:00", preflight: "Script: only if an update is out", does: "Bumps what's safe, runs the tests, opens a PR" },
    cadence: "1 run a week at most",
    name: "Weekly dependency bumps",
    when: { kind: "schedule", every: "weekly", at: "09:00", days: [1] },
    who: { tool: "claude", mode: "full" },
    does: "Update the project's dependencies that are safe to update (patch and minor), run the tests after each group, and keep only the updates the tests pass with. List the major updates you left alone and what each would take.",
    then: { pr: true, notify: true },
    limits: { perDay: 1, offline: "wait" },
    preflight: { kind: "script", posix: DEPS_SH, windows: DEPS_PS },
  },
  {
    id: "flaky-hunt",
    title: "Nightly flaky-test hunt",
    icon: "flaky",
    lines: { when: "Every night at 3:00", preflight: "Script: a check flipped on one commit", does: "Finds the cause, fixes or quarantines it" },
    cadence: "About 2 runs a week",
    name: "Nightly flaky-test hunt",
    when: { kind: "schedule", every: "daily", at: "03:00", days: [] },
    who: { tool: "claude", mode: "full" },
    does: "A check failed and then passed on the same commit: a flaky test. Find which test it is from the runs (gh run list, gh run view --log-failed), find why it flips, and fix it. If it can't be fixed safely, mark it skipped with a comment that says why.",
    then: { pr: true, notify: true },
    limits: { perDay: 1, offline: "skip" },
    preflight: { kind: "script", posix: FLAKY_SH, windows: FLAKY_PS },
  },
  {
    id: "review-prs",
    title: "Review every new PR with another tool",
    icon: "review",
    lines: { when: "Someone opens a pull request", preflight: "Skip drafts, docs-only and bot bumps", does: "Codex reads it and drafts a review for you" },
    cadence: "About 1 a day",
    name: "Review every new PR",
    when: { kind: "github", event: "pr", label: "" },
    who: { tool: "codex", mode: "plan" },
    does: "Review this pull request with fresh eyes: read the change against what it says it does, run the tests if you can, and give a short review with anything that must change before it merges, each with its file and line.\n\n{{event}}",
    then: { pr: false, notify: true },
    limits: { perDay: 10, offline: "wait" },
    preflight: { kind: "words", text: "The pull request changes code, not only docs or a lockfile, and it isn't a bot's dependency bump." },
  },
  {
    id: "docs-sync",
    title: "Keep docs in sync with code changes",
    icon: "docs",
    lines: { when: "Every day at 18:00", preflight: "Script: code changed and the docs didn't", does: "Updates the docs the change touched, opens a PR" },
    cadence: "A few runs a week",
    name: "Keep docs in sync",
    when: { kind: "schedule", every: "daily", at: "18:00", days: [] },
    who: { tool: "claude", mode: "full" },
    does: "Code changed since the last run and the docs didn't. Read what changed (git log and git diff since the commit the preflight named), find the README, docs and comments that now say something untrue, and update them in plain words. Change no code.",
    then: { pr: true, notify: true },
    limits: { perDay: 1, offline: "skip" },
    preflight: { kind: "script", posix: DOCS_SH, windows: DOCS_PS },
  },
];

/** A template's preflight as it is saved, for this computer: its PowerShell spelling on Windows, sh elsewhere. */
export const templatePreflight = (p: TemplatePreflight, windows: boolean): { kind: "words"; text: string } | { kind: "script"; script: string } =>
  p.kind === "words" ? { kind: "words", text: p.text } : { kind: "script", script: windows ? p.windows : p.posix };

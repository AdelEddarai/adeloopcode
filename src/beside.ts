/**
 * Friday beside you (spec 23; Arun, 2026-12-08: "i want friday to be able to live within the users machine… basically live and
 * help with building"): what you are on in another app, read the moment ⌘⇧Space is pressed, so the box already knows it; and who
 * should take what you type there: a coding tool for code, a crew mate for simple tasks ("crew mates can help with simple tasks
 * and coding for obviously coding tasks").
 *
 * Pure on purpose: the desktop side (local/beside-read.ts) gathers the raw facts from the computer, the box (QuickStart.tsx) shows
 * them and starts the work, and both read them through here so the rules are one and tested (test/beside.test.ts).
 */

import type { SessionEvent } from "./types.js";

/** What kind of app is in front: it decides what can be read from it and who is likely to help. */
export type AppKind = "terminal" | "editor" | "browser" | "mail" | "chat" | "design" | "friday" | "other";

/** The raw facts read from the app in front (beside-read.ts), before they are made into a line and a note. */
export interface SeenRaw {
  app: string;
  bundle?: string;
  /** A terminal's visible text, newest last. */
  terminal?: string;
  /** The folder the terminal's shell, the editor's window or the workspace is in. */
  folder?: string;
  /** The file open in the editor, when known. */
  file?: string;
  /** The browser tab. */
  url?: string;
  title?: string;
  /** The email in front of you. */
  mail?: { subject: string; from: string; body: string; attachments?: number };
  /** What is selected in the editor (Friday's VS Code/Cursor extension, Xcode), lines counted from 1. */
  selection?: { text: string; from: number; to: number };
  /** The editor's own errors for that file or the last build ("src/a.ts:12 Cannot find name 'x'"). */
  problems?: string[];
  /** A stack trace you copied (noticed from the clipboard, phase 4). */
  clip?: string;
}

/** What you are on, ready for the box: a short line for its context chip, and a note sent with the task. */
export interface Seen {
  app: string;
  kind: AppKind;
  /** The context line's parts after the app's name: "edge", "npm test", "3 failed". */
  parts: string[];
  /** A part said in red: what failed. */
  bad?: string;
  folder?: string;
  url?: string;
  /** Sent with the task so the helper starts from what you saw, never shown in full. */
  note: string;
}

const BUNDLES: [RegExp, AppKind][] = [
  [/^(com\.apple\.Terminal|com\.googlecode\.iterm2|dev\.warp\.Warp-Stable|com\.mitchellh\.ghostty|net\.kovidgoyal\.kitty|io\.alacritty|com\.github\.wez\.wezterm)$/i, "terminal"],
  [/^(com\.microsoft\.VSCode(Insiders)?|com\.todesktop\.230313mzl4w4u92|com\.exafunction\.windsurf|dev\.zed\.Zed|com\.apple\.dt\.Xcode|com\.jetbrains\.|com\.sublimetext\.|com\.panic\.Nova)/i, "editor"],
  [/^(com\.google\.Chrome|com\.apple\.Safari|com\.brave\.Browser|company\.thebrowser\.Browser|com\.microsoft\.edgemac|org\.mozilla\.firefox|com\.vivaldi\.Vivaldi|com\.operasoftware\.Opera)/i, "browser"],
  [/^(com\.apple\.mail|com\.microsoft\.Outlook|com\.readdle\.smartemail|com\.superhuman\.)/i, "mail"],
  [/^(com\.tinyspeck\.slackmacgap|com\.hnc\.Discord|com\.microsoft\.teams2?|ru\.keepcoder\.Telegram|net\.whatsapp\.WhatsApp)/i, "chat"],
  [/^(com\.figma\.Desktop|com\.bohemiancoding\.sketch3|com\.linear)/i, "design"],
];
const NAMES: [RegExp, AppKind][] = [
  [/^(terminal|iterm2?|warp|ghostty|kitty|alacritty|wezterm|windows ?terminal|powershell|pwsh|cmd|konsole|gnome-terminal-?(server)?|xterm|tilix)$/i, "terminal"],
  [/^(code|visual studio code|cursor|windsurf|zed|xcode|intellij idea|webstorm|pycharm|android studio|sublime text|nova)$/i, "editor"],
  [/^(google chrome|chrome|safari|brave browser|arc|microsoft edge|firefox|vivaldi|opera)$/i, "browser"],
  [/^(mail|outlook|microsoft outlook|spark|superhuman)$/i, "mail"],
  [/^(slack|discord|microsoft teams|telegram|whatsapp)$/i, "chat"],
  [/^(figma|sketch|linear)$/i, "design"],
  [/^friday( \d+)?$/i, "friday"],
];

export function appKind(app: string, bundle?: string): AppKind {
  if (bundle) for (const [re, k] of BUNDLES) if (re.test(bundle)) return k;
  for (const [re, k] of NAMES) if (re.test(app.trim())) return k;
  return "other";
}

/**
 * Apps Friday never reads, not even their window titles: password managers, banking, messages (spec 23, Privacy). The person adds
 * more in Settings › Beside you; these are always on the list.
 */
export const NEVER_READ: RegExp[] = [/1password/i, /bitwarden/i, /lastpass/i, /dashlane/i, /keychain/i, /^passwords$/i, /^messages$/i, /^signal$/i];
/** Banking and money sites in a browser, read no further than "a browser". */
export const NEVER_SITES = /(^|\.)(chase|bankofamerica|wellsfargo|citi|capitalone|americanexpress|paypal|venmo|schwab|fidelity|vanguard|robinhood|coinbase|wise|revolut|monzo|barclays|hsbc|santander)\.[a-z.]+$/i;

export function neverRead(app: string, extra: string[] = []): boolean {
  const a = app.trim();
  return NEVER_READ.some((re) => re.test(a)) || extra.some((x) => x.trim() && x.trim().toLowerCase() === a.toLowerCase());
}

/** Escape codes and the odd control character a terminal's text carries. */
const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

/** A shell prompt line and the command on it: "~/code/edge main ❯ npm test", "user@mac edge % npm test", "$ npm test". */
const PROMPT = /^(?:.*?(?:[❯➜›»$%#>]|\)\s*\$))\s+(\S.*)$/;

export interface TermRun {
  command: string;
  output: string[];
  /** How many tests or steps failed, when the output says. */
  failed?: number;
  /** Whether the output reads as a failure at all. */
  failedRun: boolean;
}

/** The last command run in a terminal and what it printed, from the terminal's text (the prompt now waiting is not a command). */
export function lastRun(text: string): TermRun | null {
  const lines = clean(text).split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  if (!lines.length) return null;
  // The newest line is usually the prompt waiting for the next command: skip it when it has no command on it.
  let end = lines.length;
  const waiting = /[❯➜›»$%#>]\s*$/.test(lines[end - 1]!);
  if (waiting) end--;
  // The waiting prompt says what a prompt looks like here ("~/code/edge main ❯"): the last line that starts with it is the command.
  // Without one, any line shaped like a prompt, but never a test runner's own line ("✖ cart › rounds", "> node --test").
  const prefix = waiting ? lines[lines.length - 1]!.trimEnd() : "";
  const promptOf = (l: string): RegExpExecArray | null => {
    if (prefix) return l.startsWith(`${prefix} `) ? (/^(.*)$/.exec(l.slice(prefix.length + 1)) as RegExpExecArray) : null;
    return /^\s*[✔✖✓✗ℹ•>*-]/.test(l) ? null : PROMPT.exec(l);
  };
  for (let i = end - 1; i >= 0; i--) {
    const m = promptOf(lines[i]!);
    if (!m || !looksLikeCommand(m[1]!)) continue;
    const output = lines.slice(i + 1, end).filter((l, j, a) => l.trim() || (a[j + 1] ?? "").trim());
    const body = output.join("\n");
    const failed = failCount(body);
    return { command: m[1]!.trim().slice(0, 200), output: output.slice(-60), ...(failed ? { failed } : {}), failedRun: !!failed || FAIL_WORDS.test(body) };
  }
  return null;
}

const looksLikeCommand = (s: string) => /^[\w./~-]/.test(s.trim()) && s.trim().length < 400 && !/^(at|error|warning|info)\b/i.test(s.trim());
const FAIL_WORDS = /(\bfail(ed|ing|ures?)?\b|\berror\b|✖|✗|\bexit (code|status) [1-9]|\bpanicked\b|Traceback \(most recent call last\)|\bBUILD FAILED\b|npm ERR!)/i;

/** "ℹ fail 3", "Tests: 3 failed", "3 failing", "FAILED (failures=3)", "error TS2322… Found 3 errors". */
export function failCount(out: string): number | undefined {
  const pats = [/ℹ\s*fail\s+(\d+)/i, /Tests?:\s*(?:.*?,\s*)?(\d+)\s+failed/i, /\b(\d+)\s+failing\b/i, /failures=(\d+)/i, /\b(\d+)\s+failed\b/i, /Found\s+(\d+)\s+errors?/i, /(\d+)\s+errors? generated/i];
  for (const re of pats) {
    const m = re.exec(out);
    if (m && +m[1]! > 0) return +m[1]!;
  }
  return undefined;
}

/** A path's last part on any computer. */
export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

const host = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const localPage = (url: string) => /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$|\.(localhost|test)$/i.test(host(url));

/** The raw facts as the box's line and the note sent with the task. Long text is cut: the note is a pointer, not a dump. */
export function seenFrom(raw: SeenRaw): Seen | null {
  const kind = appKind(raw.app, raw.bundle);
  if (kind === "friday" || !raw.app.trim()) return null;
  const app = raw.app.trim();
  const parts: string[] = [];
  const note: string[] = [];
  let bad: string | undefined;
  const where = raw.folder ? baseName(raw.folder) : "";
  if (kind === "terminal") {
    if (where) parts.push(where);
    const run = raw.terminal ? lastRun(raw.terminal) : null;
    if (run) {
      parts.push(run.command.length > 28 ? `${run.command.slice(0, 27)}…` : run.command);
      if (run.failed) bad = `${run.failed} failed`;
      else if (run.failedRun) bad = "failed";
      note.push(`I'm in ${app}${raw.folder ? ` in ${raw.folder}` : ""}. The last command was \`${run.command}\`${bad ? ` and it ${bad === "failed" ? "failed" : `had ${bad}`}` : ""}. Its output, last lines:\n\`\`\`\n${run.output.slice(-40).join("\n").slice(-4000)}\n\`\`\``);
    } else if (raw.folder) note.push(`I'm in ${app} in ${raw.folder}.`);
  } else if (kind === "editor") {
    if (raw.file) parts.push(raw.folder && raw.file.startsWith(raw.folder) ? raw.file.slice(raw.folder.length).replace(/^[\\/]/, "") : baseName(raw.file));
    else if (where) parts.push(where);
    const sel = raw.selection?.text.trim() ? raw.selection : undefined;
    if (sel) parts.push(sel.from === sel.to ? `line ${sel.from}` : `lines ${sel.from}–${sel.to}`);
    if (raw.problems?.length) bad = raw.problems.length === 1 ? "1 error" : `${raw.problems.length} errors`;
    note.push(`I'm in ${app}${raw.folder ? ` with ${raw.folder} open` : ""}${raw.file ? `, looking at ${raw.file}` : ""}.`);
    if (sel) note.push(`Selected, ${sel.from === sel.to ? `line ${sel.from}` : `lines ${sel.from}–${sel.to}`}:\n\`\`\`\n${sel.text.slice(0, 6000)}\n\`\`\``);
    if (raw.problems?.length) note.push(`Errors it shows:\n${raw.problems.slice(0, 20).map((x) => `- ${x}`).join("\n")}`);
  } else if (raw.clip) {
    const t = traceInfo(raw.clip);
    parts.push("Copied stack trace");
    if (t.error) parts.push(t.error.length > 48 ? `${t.error.slice(0, 47)}…` : t.error);
    note.push(`I copied this stack trace${raw.folder ? ` (it points into ${raw.folder})` : ""}:\n\`\`\`\n${raw.clip.slice(0, 8000)}\n\`\`\``);
  } else if (kind === "browser" && raw.url) {
    const h = host(raw.url);
    if (NEVER_SITES.test(h)) return { app, kind, parts: [], note: "" };
    if (raw.title) parts.push(raw.title.length > 40 ? `${raw.title.slice(0, 39)}…` : raw.title);
    parts.push(localPage(raw.url) ? raw.url.replace(/^https?:\/\//, "").slice(0, 40) : h.replace(/^www\./, ""));
    note.push(`I'm looking at ${raw.title ? `"${raw.title}" ` : ""}${raw.url} in ${app}.`);
  } else if (kind === "mail" && raw.mail) {
    const m = raw.mail;
    parts.push(m.subject.length > 40 ? `${m.subject.slice(0, 39)}…` : m.subject || "an email");
    if (m.attachments) parts.push(m.attachments === 1 ? "1 attachment" : `${m.attachments} attachments`);
    note.push(`I'm reading an email in ${app}.\nFrom: ${m.from}\nSubject: ${m.subject}\n\n${m.body.slice(0, 4000)}`);
  } else {
    if (raw.title) parts.push(raw.title.length > 40 ? `${raw.title.slice(0, 39)}…` : raw.title);
    note.push(`I'm in ${app}${raw.title ? `, on "${raw.title}"` : ""}.`);
  }
  if (bad) parts.push(bad);
  return { app, kind, parts, ...(bad ? { bad } : {}), ...(raw.folder ? { folder: raw.folder } : {}), ...(raw.url ? { url: raw.url } : {}), note: note.join("\n") };
}

/** The task as sent: your words, then what you were on, marked so the helper reads it as context and not as the task. */
export function withSeen(task: string, seen: Seen | null): string {
  if (!seen?.note) return task;
  const about = [seen.app, ...seen.parts].join(" · ").replace(/["<>\n]/g, " ").slice(0, 160);
  return `${task}\n\n<what-i-was-on about="${about}">\n${seen.note}\n</what-i-was-on>`;
}

/** A message sent with what you were on, read back apart: in seen-tag.ts, so the first screen needn't load these rules. */
export { splitSeen } from "./seen-tag.js";

/** Who takes a task typed in the box: a coding tool, a crew mate, or not clear from the app and the words. */
export type Helper = "code" | "mate";

const CODE_WORDS = /\b(fix|debug|test|tests|build|compile|refactor|implement|code|bug|crash|stack ?trace|deploy|commit|branch|merge|pr|pull request|lint|type ?check|function|component|endpoint|api|migration|regex|script|repo|install|npm|yarn|pnpm|cargo|pip|swift|xcode|css|html|typescript|javascript|python|rust|golang)\b|\.(ts|tsx|js|jsx|py|rs|go|swift|kt|java|rb|css|html|json|ya?ml|md|sql)\b|`[^`]+`/i;
const MATE_WORDS = /\b(reply|respond|answer (this|her|him|them)|email|e-mail|mail|send|forward|schedule|calendar|meeting|remind|reminder|summari[sz]e|summary|tl;?dr|draft|write (a|an) (note|message|post|email)|translate|look up|research|find out|book|order|add (this|it|that) to|log (this|it)|spreadsheet|sheet|expenses?|invoice|notion|doc|slack|post (this|it)|tweet|thank|thanks)\b/i;

/**
 * Who should take it: your words first when they are clear (fix, test, a file name lean coding; reply, add to, remind,
 * summarise lean mate), then the app (a terminal or editor leans coding; mail, chat or a page that isn't yours leans mate).
 * "unsure" when neither says, and the box then uses what you picked for this kind of app before (or the setting's default).
 */
export function helperFor(text: string, seen: Seen | null): Helper | "unsure" {
  const code = CODE_WORDS.test(text);
  const mate = MATE_WORDS.test(text);
  if (code && !mate) return "code";
  if (mate && !code) return "mate";
  const k = seen?.kind;
  if (k === "terminal" || k === "editor") return "code";
  if (k === "browser" && seen?.url && localPage(seen.url)) return "code";
  if (k === "mail" || k === "chat") return "mate";
  if (k === "browser") return code ? "code" : "mate";
  return code && mate ? "code" : "unsure";
}

/** The project a folder belongs to: the deepest of your projects that holds it. */
export function projectFor<T extends { path: string }>(folder: string | undefined, projects: T[]): T | undefined {
  if (!folder) return undefined;
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const f = norm(folder);
  return [...projects].sort((a, b) => b.path.length - a.path.length).find((p) => f === norm(p.path) || f.startsWith(`${norm(p.path)}/`) || f.startsWith(`${norm(p.path)}\\`));
}

/** Beside you's side card (BesideCard.tsx): how far a crew mate is with the task it was sent. */
export type CardState = "working" | "done" | "stopped";

/** From the lane's newest events after the task was sent: working or done, the step it is on, and what it said last. */
export function readCard(events: SessionEvent[], after: number): { state: CardState; step: string; answer: string; error?: string } {
  let state: CardState = "working";
  let step = "";
  let answer = "";
  let error: string | undefined;
  for (const e of events) {
    if (e.seq <= after) continue;
    const b = e.body;
    if (b.type === "instruction") state = "working";
    else if (b.type === "agent.message") {
      if (b.text.trim()) answer = b.text.trim();
      const c = b.toolCalls.at(-1);
      if (c) step = stepLine(c.name, c.arguments);
    } else if (b.type === "run.ended") {
      state = b.outcome === "error" ? "stopped" : "done";
      if (b.outcome === "error") error = b.error;
      step = "";
    }
  }
  return { state, step, answer, ...(error ? { error } : {}) };
}

/** A tool step as a few words: "Reading invoice.pdf", "Running npm test", else its name. */
function stepLine(name: string, args: string): string {
  let a: Record<string, unknown> = {};
  try {
    a = JSON.parse(args || "{}") as Record<string, unknown>;
  } catch {}
  const file = String(a.file_path ?? a.path ?? a.filePath ?? "").split(/[\\/]/).pop();
  const cmd = String(a.command ?? a.cmd ?? "").split("\n")[0]!.slice(0, 40);
  const url = String(a.url ?? "").replace(/^https?:\/\//, "").slice(0, 40);
  const n = name.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ");
  if (/^(read|view|open)/i.test(n) && file) return `Reading ${file}`;
  if (/^(write|edit|create|multiedit)/i.test(n) && file) return `Writing ${file}`;
  if (/^(bash|shell|run|exec)/i.test(n) && cmd) return `Running ${cmd}`;
  if (/fetch|browse|navigate|search/i.test(n) && url) return `Looking at ${url}`;
  if (/search/i.test(n)) return "Searching";
  return n.charAt(0).toUpperCase() + n.slice(1);
}


/**
 * Beside you adapting (spec 23, phase 3): each kind of failed command it notices is offered, done by itself, or never offered.
 * Starts at offer. Five Fix its in a row with no dismissal: it asks once whether to just do that kind from now on. Three
 * dismissals in a row: it stops offering that kind. All of it shown and changeable in Settings › Beside you.
 */
export type FailKind = "tests" | "types" | "lint" | "build" | "other" | "trace";
export type Habit = "offer" | "do" | "never";
export const FAIL_KINDS: readonly { kind: FailKind; label: string; fix: string; ask: string; /** Just do it only looks (Plan). */ look?: boolean }[] = [
  { kind: "tests", label: "Failing tests", fix: "Fix the failing tests", ask: "Fix failing tests yourself from now on?" },
  { kind: "types", label: "Type errors", fix: "Fix the type errors", ask: "Fix type errors yourself from now on?" },
  { kind: "lint", label: "Lint errors", fix: "Fix the lint errors", ask: "Fix lint errors yourself from now on?" },
  { kind: "build", label: "Build errors", fix: "Fix the build", ask: "Fix build errors yourself from now on?" },
  { kind: "other", label: "Other failed commands", fix: "Fix what failed", ask: "Fix other failed commands yourself from now on?" },
  { kind: "trace", label: "Copied stack traces", fix: "Explain this stack trace: what failed, where, and why. Don't change anything yet.", ask: "Explain copied stack traces yourself from now on?", look: true },
];

/** Which kind a failed command is, by the command alone. */
export function failKind(command: string): FailKind {
  const c = command.toLowerCase();
  if (/\b(test|tests|spec|jest|vitest|pytest|mocha|ava|rspec|phpunit|xctest)\b|\bgo test\b|\bcargo test\b|\bswift test\b/.test(c)) return "tests";
  if (/\b(tsc|typecheck|type-check|types|mypy|pyright|flow)\b/.test(c)) return "types";
  if (/\b(lint|eslint|biome|ruff|clippy|swiftlint|rubocop|stylelint|golangci-lint|flake8|pylint)\b/.test(c)) return "lint";
  if (/\b(build|webpack|rollup|esbuild|tsup|make|xcodebuild|gradle|mvn|bazel|compile)\b/.test(c)) return "build";
  return "other";
}

/** How the person has answered one kind so far: Fix its in a row, dismissals in a row, and whether it has asked to just do it. */
export interface HabitCount {
  accepts: number;
  dismisses: number;
  asked?: boolean;
}

/** After a Fix it or a dismissal: the new counts, whether to ask now, and whether to stop offering that kind. */
export function answered(c: HabitCount | undefined, how: "accept" | "dismiss"): { count: HabitCount; ask: boolean; never: boolean } {
  const was = c ?? { accepts: 0, dismisses: 0 };
  if (how === "accept") {
    const count = { ...was, accepts: was.accepts + 1, dismisses: 0 };
    const ask = !was.asked && count.accepts >= 5;
    return { count: ask ? { ...count, asked: true } : count, ask, never: false };
  }
  const count = { ...was, accepts: 0, dismisses: was.dismisses + 1 };
  return { count, ask: false, never: count.dismisses >= 3 };
}

/** "23:00" to "07:00" holds over midnight; the same time on both ends is never quiet. */
export function inQuiet(q: { from: string; to: string } | undefined, now: Date): boolean {
  if (!q) return false;
  const m = (t: string) => {
    const [h, mm] = t.split(":").map(Number);
    return (h || 0) * 60 + (mm || 0);
  };
  const at = now.getHours() * 60 + now.getMinutes();
  const from = m(q.from);
  const to = m(q.to);
  if (from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** Paused, or in quiet hours: nothing noticed or shown but what you asked for. */
export const hushed = (s: { pausedUntil?: number; quiet?: { from: string; to: string } }, now: Date): boolean => (!!s.pausedUntil && s.pausedUntil > now.getTime()) || inQuiet(s.quiet, now);

/** "For an hour" and "until tomorrow" (8 in the morning). */
export function pauseUntil(how: "hour" | "tomorrow", now: Date): number {
  if (how === "hour") return now.getTime() + 3600_000;
  const t = new Date(now);
  t.setDate(t.getDate() + 1);
  t.setHours(8, 0, 0, 0);
  return t.getTime();
}

/**
 * A copied stack trace (phase 4): whether the text reads as one, its error line, and the absolute file paths in it (for the
 * project it belongs to). Cheap and local: a few patterns over the first lines, no model.
 */
export function traceInfo(text: string): { looks: boolean; error: string; paths: string[] } {
  const t = text.length > 50_000 ? "" : text;
  const lines = t.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
  const frames = lines.filter((l) =>
    /^\s+at\s.+(\(.+:\d+(:\d+)?\)|\S+:\d+:\d+)$/.test(l) || // JS / Node
    /^\s*File ".+", line \d+/.test(l) || // Python
    /^\s+at\s[\w.$]+\(.*\.(java|kt|scala):\d+\)$/.test(l) || // JVM
    /^\s*\d+\s+\S+\s+0x[0-9a-f]+\s/.test(l) || // Swift / native crash
    /^\s+\S+\.(go|rs):\d+/.test(l) || /^\s*\d+:\s+0x[0-9a-f]+ - /.test(l) || // Go, Rust
    /^\s+from\s.+\.rb:\d+/.test(l), // Ruby
  );
  const looks = lines.length >= 3 && frames.length >= 2;
  // Python and Ruby put the error last, under "Traceback"; the others first.
  const pyLast = /^Traceback \(most recent call last\)/.test(lines[0] ?? "") ? lines[lines.length - 1] : undefined;
  const error = looks ? (pyLast ?? lines.find((l) => /(error|exception|panic|fatal|thread '.+' panicked)/i.test(l) && !frames.includes(l)) ?? lines[0] ?? "").trim().slice(0, 200) : "";
  const paths = looks ? [...new Set([...t.matchAll(/(\/(?:Users|home|private|var|opt|srv|workspace|code)\/[^\s:()'"]+|[A-Z]:\\[^\s:()'"]+)/g)].map((m) => m[1]!).filter((p) => !/node_modules|site-packages|\/usr\/lib|\.rustup|\/go\/pkg/.test(p)))].slice(0, 20) : [];
  return { looks, error, paths };
}

/** Xcode's build log (an .xcactivitylog, unzipped): its compiler errors as "File.swift:12 message", each once, in order. */
export function xcodeLogErrors(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/((?:\/[^\s"\x00-\x1f:]+)+\.(?:swift|m|mm|c|cc|cpp|h|hpp|metal|storyboard|xib|plist)):(\d+)(?::\d+)?: (?:fatal )?error: ([^\x00-\x1f]{1,300})/g)) {
    const line = `${m[1]!.split("/").pop()}:${m[2]} ${m[3]!.trim()}`;
    if (!out.includes(line)) out.push(line);
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * One Friday agent (phase 5; Arun, 2026-12-08: "only have one Friday agent and this agent will auto distribute the tasks… rather
 * than user friction"): of your crew mates, the one a simple task goes to. The one whose apps fit the words or the app you were in,
 * else the one you used last, else the lead, else the first. `why` says it in a few words ("has Gmail") when apps decided it.
 */
export type MateLike = { id: string; name: string; lane?: string; apps?: Record<string, unknown> };
const KIND_APPS: Partial<Record<AppKind, RegExp>> = { mail: /mail|gmail|outlook|email/i, chat: /slack|discord|teams|chat|messages/i, browser: /chrome|browser|web/i };
export function mateFor<T extends MateLike>(mates: T[], text: string, seen: Seen | null, last?: string, lead?: string): { mate: T; why: string } | null {
  if (!mates.length) return null;
  const words = text.toLowerCase();
  const kindRe = seen ? KIND_APPS[seen.kind] : undefined;
  let best: { mate: T; score: number; app: string } | null = null;
  for (const m of mates) {
    const ids = m.apps ? Object.keys(m.apps) : [];
    let score = 0;
    let app = "";
    for (const id of ids) {
      const name = id.replace(/[-_]+/g, " ").toLowerCase();
      if (name.length > 2 && words.includes(name)) (score += 2), (app ||= id);
      if (kindRe?.test(id)) (score += 1), (app ||= id);
    }
    if (score && (!best || score > best.score)) best = { mate: m, score, app };
  }
  const nice = (id: string) => id.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  if (best) return { mate: best.mate, why: `has ${nice(best.app)}` };
  const m = mates.find((x) => x.id === last) ?? mates.find((x) => x.lane && x.lane === lead) ?? mates[0]!;
  return { mate: m, why: m.id === last ? "you used last" : "a simple task" };
}

/** Where Friday sits (phase 5): the notch or the top centre, above the Dock or taskbar, or the corner window as before. */
export type Place = "notch" | "dock" | "corner";
export type Rect = { x: number; y: number; width: number; height: number };
/** A Mac display with a notch: the built-in one, its menu bar taller than a plain one's (37pt and up against 24/25). */
export const hasNotch = (d: { bounds: Rect; workArea: Rect; internal?: boolean }, platform = process.platform) => platform === "darwin" && !!d.internal && d.workArea.y - d.bounds.y >= 32;
/** The place when none is chosen: the notch on a Mac that has one, the corner elsewhere. */
export const defaultPlace = (notch: boolean): Place => (notch ? "notch" : "corner");

/**
 * The window's bounds for a place: at rest (a small island or pill) or open (the list), `h` its height. The notch: flush with the
 * top of the screen over the menu bar; without one, just under the menu bar or top bar. The Dock: above it, centred; Windows' taskbar:
 * above it at the right where its own panels open (or beside it, when it's on a side); Linux: the same as Windows. Corner: top right.
 */
export function placeBounds(place: Place, d: { bounds: Rect; workArea: Rect; internal?: boolean }, open: boolean, h: number, platform = process.platform): Rect {
  const { bounds: b, workArea: w } = d;
  const notch = place === "notch" && hasNotch(d, platform);
  // At rest on a Mac without a notch it is a smaller black shape in the menu bar's middle, where nothing of the menu bar sits.
  const width = place === "corner" ? 380 : open ? 440 : place === "notch" ? (notch || platform !== "darwin" ? 340 : 260) : 210;
  const cx = Math.round(w.x + (w.width - width) / 2);
  if (place === "notch") {
    // On a Mac it sits in the menu bar, flush with the top, notch or not (Arun, 2026-12-08: "placed like on the header... of the mac
    // screen"); a menu bar that hides itself leaves its usual height. Windows and Linux: just under the top of the screen.
    const bar = platform === "darwin" ? w.y - b.y || 24 : 0;
    const top = platform === "darwin" ? b.y : w.y + 6;
    return { x: Math.round(b.x + (b.width - width) / 2), y: top, width, height: open ? h : bar || 32 };
  }
  if (place === "dock") {
    if (platform === "darwin" || platform === "linux") {
      // The Dock or panel at the bottom: above it. On a side: centred at the bottom of the screen.
      return { x: cx, y: Math.round(w.y + w.height - h - 10), width, height: h };
    }
    // Windows: the taskbar's edge is where the work area stops short of the screen.
    const right = w.x + w.width;
    const bottom = w.y + w.height;
    if (w.x > b.x) return { x: w.x + 10, y: bottom - h - 10, width, height: h };
    return { x: right - width - 10, y: bottom - h - 10, width, height: h };
  }
  return { x: w.x + w.width - width - 12, y: w.y + 12, width, height: h };
}

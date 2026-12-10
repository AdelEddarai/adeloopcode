/**
 * A check's command as its steps (the Check panel v2, Arun, 2026-12-06: "make this side panel more clearer"; frames 2 and 7 of the
 * mock in Friday Work HQ/product/designs/check-panel-v2). One command line often runs several things in a row (`rsync … && npm
 * test && docker compose restart functions`), and the shell reports one exit code for the lot: a restart that timed out after the
 * tests passed read as "the tests failed". Here a command is cut into the steps the shell runs one after another (`&&`, `||`, `;`, a
 * new line; never inside quotes, brackets or `$( )`, and a pipe stays inside its step), each named in plain words.
 *
 * Friday records each step's own exit code and time only for a command it runs itself (its checks, and Run it here): `steppedScript`
 * wraps the line so every step prints a marker as it ends, and `readSteps` reads them back. A command an agent ran in its own turn
 * has one exit code, so it is shown as one step unless its output carries those markers: a step is never blamed on a guess.
 */

/** One step of a command line: what it runs, how it was joined to the one before ("" for the first), and its name in plain words. */
export interface CommandStep {
  cmd: string;
  sep: "" | "&&" | "||" | ";";
  what: string;
}

/** A step as Friday ran it: its exit code and time when it ran, and what it printed. */
export interface CheckStep {
  cmd: string;
  what: string;
  /** It ran: false when the steps before it stopped the line (`a && b` with `a` failing) or the line ended before it. */
  ran: boolean;
  exit?: number;
  ms?: number;
  /** What it printed, its end only (lastLines' size). */
  out: string;
}

/** Words that open a block the shell reads as one: a line with any of them stays one step. */
const BLOCK = /(^|[\s;&|(])(if|then|for|while|until|case|function|select)\s/;

/**
 * A command line cut into the steps the shell runs one after another. A pipe, a background `&`, quotes, `( )`, `{ }`, `$( )` and
 * backticks stay inside their step. A heredoc or a block (`if`, `for`, `while`, `case`) keeps the whole line as one step: it is
 * never cut where the shell wouldn't cut it.
 */
export function splitSteps(command: string): CommandStep[] {
  const text = (command ?? "").trim();
  if (!text) return [];
  if (/<<-?\s*['"]?\w/.test(text) || BLOCK.test(` ${text}`)) return [{ cmd: text, sep: "", what: stepName(text) }];
  const out: CommandStep[] = [];
  let cur = "";
  let sep: CommandStep["sep"] = "";
  let quote: string | null = null;
  let depth = 0;
  const cut = (next: CommandStep["sep"]) => {
    const c = cur.trim();
    if (c) out.push({ cmd: c, sep: out.length ? sep : "", what: stepName(c) });
    else if (!out.length) next = "";
    sep = next;
    cur = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote !== "'" && i + 1 < text.length) cur += text[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") {
      cur += ch + (text[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "{") depth++;
    if ((ch === ")" || ch === "}") && depth > 0) depth--;
    if (depth > 0) {
      cur += ch;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      cut(two);
      i++;
    } else if (ch === ";" || ch === "\n") cut(";");
    else cur += ch;
  }
  cut("");
  return out;
}

/** Whether a command line is more than one step. */
export const isChained = (command: string): boolean => splitSteps(command).length > 1;

/** The program a step runs, past `cd x &&`, variables set before it, `sudo`, `npx` and the like. */
function programOf(cmd: string): string[] {
  const words = cmd.replace(/^[({\s]+|[)}\s]+$/g, "").split(/\s+/).filter(Boolean);
  while (words.length && (/^[A-Za-z_]\w*=/.test(words[0]!) || /^(sudo|env|time|nice|exec|command|npx|bunx|pnpx|uv|poetry|pipenv)$/.test(words[0]!))) {
    if (/^(uv|poetry|pipenv)$/.test(words[0]!) && words[1] === "run") words.shift();
    words.shift();
  }
  return words;
}

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/**
 * A step in plain words ("Run the tests", "Copy files", "Restart functions", "Git status"): what the panel says over the command,
 * which sits under it in small grey mono. Unknown programs keep their own name ("Run deploy.sh").
 */
export function stepName(cmd: string): string {
  const t = cmd.trim();
  // Only setting variables: `T=$HOME/x`.
  if (/^([A-Za-z_]\w*=\S*\s*)+$/.test(t)) return "Set a variable";
  const w = programOf(t);
  const [p = "", a = "", b = ""] = w;
  const prog = p.replace(/^.*\//, "");
  const args = w.slice(1).join(" ");
  if (!prog) return "Run a command";
  if (prog === "cd") return "Change folder";
  if (prog === "export") return "Set a variable";
  if (/^(npm|pnpm|yarn|bun)$/.test(prog)) {
    const script = a === "run" || a === "run-script" ? b : a;
    if (/^(i|install|ci|add)$/.test(a)) return "Install packages";
    if (/^(test|t)$/.test(script) || /^test[:-]/.test(script)) return "Run the tests";
    if (/^build/.test(script)) return "Build";
    if (/^lint/.test(script)) return "Lint";
    if (/^(typecheck|types|tsc)/.test(script)) return "Check the types";
    if (/^(dev|start|serve)$/.test(script)) return "Start the dev server";
    return script ? `Run ${script}` : "Run npm";
  }
  if (/^(vitest|jest|mocha|ava|tap|pytest|rspec|phpunit|playwright|cypress)$/.test(prog) || (prog === "node" && /--test\b/.test(args)) || ((prog === "go" || prog === "cargo" || prog === "deno" || prog === "dotnet" || prog === "swift") && a === "test") || (/^python3?$/.test(prog) && /-m (pytest|unittest)/.test(args))) return "Run the tests";
  if (prog === "tsc") return /--noEmit/.test(args) ? "Check the types" : "Build";
  if ((prog === "go" || prog === "cargo" || prog === "dotnet" || prog === "swift") && a === "build") return "Build";
  if (/^(eslint|ruff|biome|flake8|pylint|golangci-lint|clippy|rubocop|stylelint)$/.test(prog)) return "Lint";
  if (/^(rsync|cp|scp|robocopy|xcopy)$/.test(prog)) return "Copy files";
  if (/^(mv|move)$/.test(prog)) return "Move files";
  if (/^(rm|del|rmdir)$/.test(prog)) return "Remove files";
  if (/^(mkdir|md)$/.test(prog)) return "Make a folder";
  if (prog === "git") return a ? `Git ${a}` : "Git";
  if (/^(docker|podman)$/.test(prog)) {
    const rest = a === "compose" ? w.slice(2) : [a];
    const sub: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const x = rest[i]!.replace(/^["']|["']$/g, "");
      if (/^(-f|--file|-p|--project-name|--env-file|--profile|--project-directory)$/.test(x)) i++;
      else if (!x.startsWith("-")) sub.push(x);
    }
    const verb = sub[0] ?? "";
    const what = sub.slice(1).join(" ");
    if (verb === "restart") return what ? `Restart ${what}` : "Restart the containers";
    if (verb === "up") return what ? `Start ${what}` : "Start the containers";
    if (verb === "down" || verb === "stop") return "Stop the containers";
    if (verb === "build") return "Build the image";
    if (verb === "logs") return "Read the logs";
    return verb ? `Docker ${verb}` : "Docker";
  }
  if (prog === "docker-compose") return stepName(`docker compose ${args}`);
  if (/^(curl|wget|http)$/.test(prog)) return "Fetch a URL";
  if (/^(echo|printf)$/.test(prog)) return "Print";
  if (/^(sleep|wait)$/.test(prog)) return "Wait";
  if (/^(cat|tail|head|less)$/.test(prog)) return "Read a file";
  if (/^(grep|rg|egrep|find|ls)$/.test(prog)) return "Look for files";
  if (/^(sh|bash|zsh)$/.test(prog) && a) return `Run ${a.replace(/^.*\//, "")}`;
  if (/\.(sh|ps1|py|js|mjs|ts)$/.test(prog)) return `Run ${prog}`;
  return cap(prog);
}

/** The marker each step prints as it ends: `@@friday-step <n> <exit> <ms since epoch>@@`, on a line of its own. */
const MARK = /^@@friday-step (\d+) (-?\d+) (\d+)@@$/;

/**
 * A command line as a POSIX script that runs the same steps in the same shell, in order, with the shell's own rules for `&&`, `||`
 * and `;`, and prints a marker with each step's exit code and the time as it ends (one before the first, for its start). Its own
 * exit code is the line's. Null for a single step: nothing to split. Runs under sh and Git Bash; under PowerShell it doesn't parse,
 * and readSteps finds no markers, so the line shows as one step, as an agent's does.
 */
export function steppedScript(command: string): string | null {
  const steps = splitSteps(command);
  if (steps.length < 2) return null;
  const lines = [
    `__ft() { perl -MTime::HiRes=time -e 'printf "%d", time*1000' 2>/dev/null || echo "$(( $(date +%s) * 1000 ))"; }`,
    `__fm() { printf '\\n@@friday-step %s %s %s@@\\n' "$1" "$2" "$(__ft)"; }`,
    `__fe=0; __fm 0 0`,
  ];
  steps.forEach((s, i) => {
    const body = `{ ${s.cmd}\n}; __fe=$?; __fm ${i + 1} $__fe`;
    lines.push(s.sep === "&&" ? `if [ "$__fe" -eq 0 ]; then ${body}; fi` : s.sep === "||" ? `if [ "$__fe" -ne 0 ]; then ${body}; fi` : body);
  });
  lines.push(`exit $__fe`);
  return lines.join("\n");
}

/** The last `n` lines of a step's output. */
const tailLines = (s: string, n = 40) => s.replace(/\s+$/, "").split(/\r?\n/).slice(-n).join("\n");

/**
 * The steps a stepped run reports (steppedScript's markers, read from its output): each step's exit code, time and what it printed.
 * Null when the output carries no markers: the line ran as one, and shows as one.
 */
export function readSteps(command: string, output: string): CheckStep[] | null {
  const steps = splitSteps(command);
  if (steps.length < 2 || !output.includes("@@friday-step ")) return null;
  const marks: { n: number; exit: number; at: number; line: number }[] = [];
  const lines = output.split(/\r?\n/);
  lines.forEach((l, i) => {
    const m = MARK.exec(l.trim());
    if (m) marks.push({ n: Number(m[1]), exit: Number(m[2]), at: Number(m[3]), line: i });
  });
  const start = marks.find((m) => m.n === 0);
  if (!start) return null;
  let prev = start;
  return steps.map((s, i) => {
    const m = marks.find((x) => x.n === i + 1);
    if (!m) return { cmd: s.cmd, what: s.what, ran: false, out: "" };
    const out = tailLines(lines.slice(prev.line + 1, m.line).join("\n"));
    const step: CheckStep = { cmd: s.cmd, what: s.what, ran: true, exit: m.exit, ms: Math.max(0, m.at - prev.at), out };
    prev = m;
    return step;
  });
}

/** The output with the step markers taken out, as a person reads it. */
export const withoutMarks = (output: string): string =>
  output
    .split(/\r?\n/)
    .filter((l) => !MARK.test(l.trim()))
    .join("\n");

/** The first step that exited non-zero, as the step to blame: only from recorded steps, never from a guess. */
export const failedStepOf = (steps: readonly CheckStep[] | undefined): CheckStep | undefined => steps?.find((s) => s.ran && s.exit !== undefined && s.exit !== 0);

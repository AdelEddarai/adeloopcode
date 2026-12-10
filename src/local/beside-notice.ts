import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { lastRun, neverRead, xcodeLogErrors, type SeenRaw, type TermRun } from "../beside.js";

/**
 * Friday beside you, noticing (spec 23, phase 2): a command you ran in Terminal or iTerm ends in a failure, and the pill offers to
 * fix it. Cheap and local: every few seconds, and only while it is turned on and the app is running, it asks each window's
 * front tab whether it is busy; a tab that was busy and is now at its prompt is read once, and its last run looked at with the
 * same rules as the box (beside.ts lastRun). No model is called. An app that refuses (Automation off for Friday) is left alone
 * until Friday starts again.
 */

export interface Noticed {
  id: string;
  app: string;
  tty: string;
  run: TermRun;
  raw: SeenRaw;
}

const run = (cmd: string, args: string[], ms = 2000): Promise<{ out: string; err: boolean; denied: boolean }> =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: ms, maxBuffer: 8 * 1024 * 1024 }, (err, out, stderr) =>
      resolve({ out: String(out ?? ""), err: !!err, denied: /-1743|not authori[sz]ed|not allowed/i.test(String(stderr ?? "")) }),
    );
  });

const APPS = {
  Terminal: {
    proc: "Terminal",
    // tty, busy, one tab a line: the front tab of each window.
    list: `set out to ""
tell application "Terminal"
repeat with w in windows
set t to selected tab of w
set out to out & (tty of t) & (ASCII character 9) & (busy of t) & linefeed
end repeat
end tell
return out`,
    read: (tty: string) => `tell application "Terminal"
repeat with w in windows
repeat with t in tabs of w
if (tty of t) is "${tty}" then return (contents of t) as text
end repeat
end repeat
end tell
return ""`,
  },
  iTerm2: {
    proc: "iTerm2",
    list: `set out to ""
tell application "iTerm2"
repeat with w in windows
set s to current session of w
set out to out & (tty of s) & (ASCII character 9) & (is processing of s) & linefeed
end repeat
end tell
return out`,
    read: (tty: string) => `tell application "iTerm2"
repeat with w in windows
repeat with t in tabs of w
repeat with s in sessions of t
if (tty of s) is "${tty}" then return (contents of s) as text
end repeat
end repeat
end repeat
end tell
return ""`,
  },
} as const;

/** A tab's shell folder, from its tty (as beside-read.ts finds it for the box). */
async function folderOf(tty: string): Promise<string | undefined> {
  const t = tty.replace(/^\/dev\//, "");
  if (!/^ttys?\d+$/.test(t)) return undefined;
  const ps = (await run("ps", ["-t", t, "-o", "pid=,comm="], 800)).out
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => r.length >= 2);
  const sh = ps.filter((r) => /(zsh|bash|fish|sh)$/.test(r[1]!)).pop();
  if (!sh) return undefined;
  const dir = /^n(.+)$/m.exec((await run("lsof", ["-a", "-p", sh[0]!, "-d", "cwd", "-Fn"], 800)).out)?.[1];
  return dir && dir !== "/" ? dir : undefined;
}

/** "3 failed" from a run that said how many, else the first line that reads as a failure, for the pill's second line. */
export function failLine(r: TermRun): string {
  const marked = r.output.find((l) => /^\s*(✖|✗|×|FAIL\b|not ok\b|error\b|Error:)/i.test(l));
  return (marked ?? r.output.find((l) => /fail|error/i.test(l)) ?? r.output[0] ?? "").replace(/^\s*(✖|✗|×)\s*/, "").trim().slice(0, 120);
}

/** The corner window's title for a failed run: "3 tests failed in shop", "2 errors in shop", "npm run build failed in shop". */
export function noticedTitle(r: TermRun, where: string): string {
  const n = r.failed ?? 0;
  if (n > 0) return /\b(test|tests|spec|jest|vitest|pytest|mocha)\b/i.test(r.command) ? `${n} ${n === 1 ? "test" : "tests"} failed in ${where}` : `${n} ${n === 1 ? "error" : "errors"} in ${where}`;
  const cmd = r.command.length > 32 ? `${r.command.slice(0, 31)}…` : r.command;
  return `${cmd} failed in ${where}`;
}

/**
 * Xcode's newest build log, across its DerivedData folders (phase 4): when it finished, its errors, and the project it built
 * (the folder's info.plist names the workspace). Builds started in Xcode itself land here; its AppleScript only knows scripted ones.
 */
export async function newestXcodeBuild(root = path.join(os.homedir(), "Library/Developer/Xcode/DerivedData")): Promise<{ file: string; at: number; errors: string[]; folder?: string; name: string } | null> {
  let best: { file: string; at: number; dd: string } | null = null;
  for (const d of await readdir(root).catch(() => [] as string[])) {
    const logs = path.join(root, d, "Logs", "Build");
    for (const f of await readdir(logs).catch(() => [] as string[])) {
      if (!f.endsWith(".xcactivitylog")) continue;
      const at = (await stat(path.join(logs, f)).catch(() => null))?.mtimeMs ?? 0;
      if (!best || at > best.at) best = { file: path.join(logs, f), at, dd: path.join(root, d) };
    }
  }
  if (!best) return null;
  let errors: string[] = [];
  try {
    errors = xcodeLogErrors(gunzipSync(await readFile(best.file)).toString("latin1"));
  } catch {}
  const ws = /<key>WorkspacePath<\/key>\s*<string>([^<]+)<\/string>/.exec(await readFile(path.join(best.dd, "info.plist"), "utf8").catch(() => ""))?.[1];
  return { file: best.file, at: best.at, errors, ...(ws ? { folder: path.dirname(ws) } : {}), name: ws ? path.basename(ws).replace(/\.(xcodeproj|xcworkspace)$/, "") : path.basename(best.dd).replace(/-[a-z]{20,}$/, "") };
}

export function startNoticing(o: { never: () => string[]; on: () => boolean; noticed: (n: Noticed) => void; every?: number }): () => void {
  const busy = new Map<string, boolean>();
  const seen = new Set<string>();
  const refused = new Set<string>();
  let xcodeSeen: string | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    if (o.on() && process.platform === "darwin") {
      for (const [name, a] of Object.entries(APPS)) {
        if (refused.has(name) || neverRead(name, o.never())) continue;
        // Asked only while it runs: scripting an app that isn't open would start it.
        if ((await run("pgrep", ["-x", a.proc], 600)).err) continue;
        const got = await run("osascript", ["-e", a.list]);
        if (got.denied) {
          refused.add(name);
          continue;
        }
        for (const line of got.out.split("\n")) {
          const [tty, b] = line.trim().split("\t");
          if (!tty) continue;
          const key = `${name}:${tty}`;
          const now = b === "true";
          const was = busy.get(key);
          busy.set(key, now);
          // Busy, and now back at its prompt: a command just ended.
          if (was !== true || now) continue;
          const text = (await run("osascript", ["-e", a.read(tty)], 2500)).out;
          const r = lastRun(text);
          if (!r?.failedRun) continue;
          const id = `${key}:${r.command}:${r.output.slice(-6).join("\n")}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const folder = await folderOf(tty);
          o.noticed({ id, app: name, tty, run: r, raw: { app: name, bundle: name === "Terminal" ? "com.apple.Terminal" : "com.googlecode.iterm2", terminal: text.slice(-20000), ...(folder ? { folder } : {}) } });
        }
      }
      // Xcode: a build that finished with errors since the last look (its log is new). The first look only takes note.
      if (!neverRead("Xcode", o.never()) && !(await run("pgrep", ["-x", "Xcode"], 600)).err) {
        const b = await newestXcodeBuild();
        if (b && xcodeSeen === null) xcodeSeen = b.file;
        else if (b && b.file !== xcodeSeen) {
          xcodeSeen = b.file;
          if (b.errors.length)
            o.noticed({
              id: `xcode:${b.file}`,
              app: "Xcode",
              tty: "",
              run: { command: `xcodebuild ${b.name}`, output: b.errors, failed: b.errors.length, failedRun: true },
              raw: { app: "Xcode", bundle: "com.apple.dt.Xcode", ...(b.folder ? { folder: b.folder } : {}), problems: b.errors },
            });
        }
      }
    }
    if (!stopped) timer = setTimeout(() => void tick(), o.every ?? 3000);
  };
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

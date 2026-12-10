import { spawn, execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { globTest, words } from "../release-gates.js";
import { NON_INTERACTIVE, shellLine } from "./background.js";

/**
 * One step's command for Land it and Release (runner/land.ts, runner/release.ts): a command line run in the platform's shell
 * (background.ts shellLine: sh, Git Bash or PowerShell), nothing able to stop and ask, its output kept to the last 24 KB, and a
 * way to stop it with everything it started. Globs in it (e2e/local-*.spec.ts) are expanded here first, the same on every
 * platform: PowerShell and cmd hand a * to the program as it is.
 */

const TAIL = 24 * 1024;
const MAX_MS = 45 * 60_000;

export interface StepRun {
  done: Promise<{ code: number; out: string; ms: number; stopped: boolean }>;
  stop: () => void;
  /** The output so far. */
  tail: () => string;
}

/** A word with * or ? in it, outside quotes, replaced by the files it names (sorted), or kept when it names none. */
export async function expandGlobs(cwd: string, line: string): Promise<string> {
  const ws = words(line);
  if (!ws.some((w) => !w.quoted && /[*?]/.test(w.text))) return line;
  const out: string[] = [];
  for (const w of ws) {
    if (w.quoted || !/[*?]/.test(w.text)) {
      out.push(w.quoted || /\s/.test(w.text) ? JSON.stringify(w.text) : w.text);
      continue;
    }
    const norm = w.text.replace(/\\/g, "/");
    const dir = norm.includes("/") ? norm.slice(0, norm.lastIndexOf("/")) : ".";
    if (/[*?]/.test(dir)) {
      out.push(w.text);
      continue;
    }
    const test = globTest(norm.slice(norm.lastIndexOf("/") + 1));
    const names = (await readdir(path.resolve(cwd, dir)).catch(() => [] as string[])).filter((n) => test.test(n)).sort();
    if (!names.length) out.push(w.text);
    else out.push(...names.map((n) => (dir === "." ? n : `${dir}/${n}`)));
  }
  return out.join(" ");
}

/** Stop a process and everything under it: its group on Mac and Linux, taskkill /T on Windows. */
function stopTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* Gone already. */
    }
  }
  setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* Gone. */
    }
  }, 5_000).unref();
}

/** Run one command line in `cwd`. */
export function runStep(cwd: string, line: string, env: Record<string, string> = {}): StepRun {
  let tail = "";
  let child: ReturnType<typeof spawn> | null = null;
  let stopped = false;
  const t0 = Date.now();
  const done = (async () => {
    const expanded = await expandGlobs(cwd, line);
    if (stopped) return { code: 130, out: "", ms: 0, stopped };
    const { bin, args } = shellLine(expanded);
    return await new Promise<{ code: number; out: string; ms: number; stopped: boolean }>((resolve) => {
      child = spawn(bin, args, {
        cwd,
        env: { ...process.env, ...NON_INTERACTIVE, CI: process.env.CI ?? "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });
      const take = (b: Buffer) => {
        tail += b.toString("utf8");
        if (tail.length > TAIL * 2) tail = tail.slice(-TAIL);
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      const timer = setTimeout(() => {
        tail += `\n(stopped after ${MAX_MS / 60_000} minutes)\n`;
        stopTree(child?.pid);
      }, MAX_MS);
      timer.unref();
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ code: 127, out: `${tail}\n${e.message}`.slice(-TAIL), ms: Date.now() - t0, stopped });
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve({ code: code ?? (signal ? 1 : 0), out: tail.slice(-TAIL), ms: Date.now() - t0, stopped });
      });
    });
  })();
  return {
    done,
    stop: () => {
      stopped = true;
      stopTree((child as ReturnType<typeof spawn> | null)?.pid);
    },
    tail: () => tail.slice(-TAIL),
  };
}

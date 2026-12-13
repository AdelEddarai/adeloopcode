import { acodeHome } from "../home-dir.js";
import { spawn, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { PREFLIGHT_SCRIPT_MS, scriptResult, type PreflightResult } from "../preflight.js";

/**
 * A script preflight, run on this computer in the project (preflight.ts): written to a file and run by the platform's shell (sh,
 * or PowerShell on Windows), with $ACODE_STATE (a small file kept between runs), $ACODE_TRIGGER and $ACODE_EVENT (what started
 * the run). Exit 0 goes; anything else skips; the first line it prints is the reason. Stopped after 30 seconds, its whole process
 * tree with it.
 */

/** Where an automation's preflight keeps its state between runs: ~/.acode/preflight/<id>.state (ACODE_HOME honoured). */
export const preflightStatePath = (id: string): string => path.join(process.env.ACODE_HOME || path.join(acodeHome()), "preflight", `${id.replace(/[^\w-]/g, "_").slice(0, 60) || "x"}.state`);

export interface ScriptRun {
  script: string;
  cwd: string;
  statePath: string;
  trigger: string;
  event: string;
  timeoutMs?: number;
}

const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

export async function runPreflightScript(r: ScriptRun): Promise<PreflightResult> {
  const t0 = Date.now();
  const dir = await mkdtemp(path.join(tmpdir(), "friday-preflight-"));
  const win = process.platform === "win32";
  const file = path.join(dir, win ? "preflight.ps1" : "preflight.sh");
  try {
    await mkdir(path.dirname(r.statePath), { recursive: true });
    // PowerShell reads a script as the system's code page without a BOM; with one it is UTF-8, so a reason with an accent survives.
    await writeFile(file, win ? `﻿${r.script.replace(/\r?\n/g, "\r\n")}\r\n` : `${r.script}\n`, "utf8");
    const cwd = (await isDir(r.cwd)) ? r.cwd : homedir();
    const [cmd, args] = win ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file]] : ["/bin/sh", [file]];
    const out = await new Promise<{ code: number | null; stdout: string; timedOut: boolean; error?: string }>((done) => {
      let stdout = "";
      let timedOut = false;
      let settled = false;
      const child = spawn(cmd, args, {
        cwd,
        env: { ...process.env, ACODE_STATE: r.statePath, ACODE_TRIGGER: r.trigger.slice(0, 500), ACODE_EVENT: r.event.slice(0, 8000) },
        stdio: ["ignore", "pipe", "pipe"],
        // Its own process group on macOS and Linux, so a timeout stops what it started too.
        detached: !win,
        windowsHide: true,
      });
      const finish = (v: { code: number | null; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done({ ...v, stdout, timedOut });
      };
      child.stdout?.on("data", (b: Buffer) => {
        if (stdout.length < 16_000) stdout += b.toString("utf8");
      });
      child.stderr?.resume();
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          if (win && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
          else if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
        finish({ code: null });
      }, r.timeoutMs ?? PREFLIGHT_SCRIPT_MS);
      child.on("error", (e) => finish({ code: null, error: e.message }));
      child.on("close", (code) => finish({ code }));
    });
    return scriptResult({ ...out, ms: Date.now() - t0 });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The same script over past events, for "Try it" before saving: on a copy of its state file, so trying never moves the real one on;
 * each event sees what the one before it left, as runs in a row would.
 */
export async function tryPreflightScript(r: Omit<ScriptRun, "trigger" | "event">, events: { trigger: string; event: string }[]): Promise<PreflightResult[]> {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-preflight-try-"));
  const state = path.join(dir, "state");
  try {
    await copyFile(r.statePath, state).catch(() => {});
    const out: PreflightResult[] = [];
    for (const e of events) out.push(await runPreflightScript({ ...r, statePath: state, ...e }));
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

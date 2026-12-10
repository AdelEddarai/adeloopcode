import { execFile, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appKind, NEVER_SITES, neverRead, type SeenRaw } from "../beside.js";
import { readEditorFile } from "./editor-extension.js";
import { newestXcodeBuild } from "./beside-notice.js";

/**
 * Friday beside you, the desktop side (spec 23): what the app in front shows, read the moment ⌘⇧Space is pressed. The app's
 * name is taken at once, before the box takes the focus (frontApp); its details after, while the box is already open
 * (readFront), so the box is never slower for it. macOS reads each app through its own scripting (each asks once for the
 * person's OK, Automation in System Settings); Windows and Linux know the app's name and window title only.
 *
 * Never read: apps on the never list (beside.ts NEVER_READ plus the person's own), banking sites, and anything at all while
 * "Beside you" is off (the box doesn't ask).
 */

export interface FrontApp {
  app: string;
  bundle?: string;
  pid?: number;
  /** Windows and Linux: the window's title, read with the name. */
  title?: string;
}

const run = (cmd: string, args: string[], ms = 1500): Promise<string> =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: ms, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? "" : String(out)));
  });
const osa = (script: string, ms = 1500) => run("osascript", ["-e", script], ms);

/** The app in front, right now. Quick (a few tens of milliseconds) and synchronous on purpose: it must run before the box shows. */
export function frontApp(): FrontApp | null {
  try {
    if (process.platform === "darwin") {
      const out = execFileSync("/bin/sh", ["-c", 'lsappinfo info -only name -only bundleID -only pid "$(lsappinfo front)"'], { timeout: 600, encoding: "utf8" });
      const app = /^"([^"]*)"/m.exec(out)?.[1] ?? /"LSDisplayName"="([^"]*)"/.exec(out)?.[1];
      if (!app) return null;
      const bundle = /bundleID="([^"]*)"/i.exec(out)?.[1];
      const pid = Number(/pid\s*=\s*(\d+)/.exec(out)?.[1]) || undefined;
      return { app, ...(bundle ? { bundle } : {}), ...(pid ? { pid } : {}) };
    }
    if (process.platform === "linux") {
      const id = execFileSync("xdotool", ["getactivewindow"], { timeout: 600, encoding: "utf8" }).trim();
      const title = execFileSync("xdotool", ["getwindowname", id], { timeout: 600, encoding: "utf8" }).trim();
      const pid = Number(execFileSync("xdotool", ["getwindowpid", id], { timeout: 600, encoding: "utf8" }).trim()) || undefined;
      let app = title.split(/\s[-–—]\s/).pop() || title;
      if (pid) {
        try {
          app = execFileSync("ps", ["-p", String(pid), "-o", "comm="], { timeout: 600, encoding: "utf8" }).trim() || app;
        } catch {}
      }
      return { app, title, ...(pid ? { pid } : {}) };
    }
    if (process.platform === "win32") {
      // The foreground window's process and title, through user32 (PowerShell is slow to start, so this has the longest wait).
      const ps =
        'Add-Type -Name W -Namespace F -MemberDefinition \'[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int p);\';' +
        "$h=[F.W]::GetForegroundWindow();$p=0;[void][F.W]::GetWindowThreadProcessId($h,[ref]$p);$q=Get-Process -Id $p;" +
        "Write-Output ($q.ProcessName + \"`t\" + $q.MainWindowTitle + \"`t\" + $p)";
      const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 900, encoding: "utf8", windowsHide: true }).trim();
      const [name, title, pid] = out.split("\t");
      if (!name) return null;
      return { app: name, ...(title ? { title } : {}), ...(Number(pid) ? { pid: Number(pid) } : {}) };
    }
  } catch {}
  return null;
}

/** A terminal's shell folder, from its tty: the process in the foreground there (or the shell), and that process's folder. */
async function ttyFolder(tty: string): Promise<string | undefined> {
  const t = tty.replace(/^\/dev\//, "").trim();
  if (!/^ttys?\d+$/.test(t)) return undefined;
  const ps = await run("ps", ["-t", t, "-o", "pid=,stat=,comm="], 800);
  const rows = ps
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => r.length >= 3);
  // The foreground job has "+" in its state; a shell is the fallback.
  const fg = rows.filter((r) => r[1]!.includes("+")).pop() ?? rows.filter((r) => /(zsh|bash|fish|sh)$/.test(r[2]!)).pop();
  if (!fg) return undefined;
  const lsof = await run("lsof", ["-a", "-p", fg[0]!, "-d", "cwd", "-Fn"], 800);
  const dir = /^n(.+)$/m.exec(lsof)?.[1];
  return dir && dir !== "/" ? dir : undefined;
}

/** VS Code's and Cursor's last active window's folder, from their own saved state. */
async function editorFolder(kind: "Code" | "Cursor" | "Windsurf"): Promise<string | undefined> {
  const base =
    process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support", kind)
      : process.platform === "win32"
        ? path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), kind)
        : path.join(os.homedir(), ".config", kind);
  try {
    const j = JSON.parse(await readFile(path.join(base, "User", "globalStorage", "storage.json"), "utf8")) as {
      windowsState?: { lastActiveWindow?: { folder?: string; workspace?: { configPath?: string } } };
    };
    const w = j.windowsState?.lastActiveWindow;
    const uri = w?.folder ?? w?.workspace?.configPath;
    if (!uri?.startsWith("file:")) return undefined;
    const p = fileURLToPath(uri);
    return w?.folder ? p : path.dirname(p);
  } catch {
    return undefined;
  }
}

const CHROMES: Record<string, string> = {
  "com.google.Chrome": "Google Chrome",
  "com.brave.Browser": "Brave Browser",
  "com.microsoft.edgemac": "Microsoft Edge",
  "company.thebrowser.Browser": "Arc",
  "com.vivaldi.Vivaldi": "Vivaldi",
};
const split = (s: string) => s.replace(/\n$/, "").split("\u001f");
const SEP = 'ASCII character 31';

/**
 * Xcode (phase 4): the project's folder, the file in its front window and what is selected there, and the last build's errors,
 * through Xcode's own AppleScript. The selection's lines are counted from the file as saved.
 */
export async function readXcode(title?: string): Promise<Partial<SeenRaw>> {
  // "Shop — CartView.swift": the file is the window title's last part.
  const name = (title ?? "").split(/\s+[—–-]\s+/).pop()?.trim().replace(/"/g, "") ?? "";
  const out = split(
    await osa(
      `tell application "Xcode"
set wd to active workspace document
set res to (path of wd as text)
set sp to ""
set sr to ""
try
  set sd to (first source document whose name is "${name}")
  set sp to (path of sd as text)
  set r to selected character range of sd
  set sr to ((item 1 of r) as text) & "," & ((item 2 of r) as text)
end try
set errs to ""
try
  set ar to last scheme action result of wd
  repeat with e in (build errors of ar)
    set errs to errs & (file path of e as text) & ":" & (starting line number of e as text) & " " & (message of e as text) & linefeed
  end repeat
end try
return res & (${SEP}) & sp & (${SEP}) & sr & (${SEP}) & errs
end tell`,
      2500,
    ),
  );
  const raw: Partial<SeenRaw> = {};
  if (out[0]) raw.folder = path.dirname(out[0].trim());
  if (out[1]?.trim()) raw.file = out[1].trim();
  const [a, z] = (out[2] ?? "").split(",").map(Number);
  if (raw.file && a && z && z >= a) {
    try {
      const text = await readFile(raw.file, "utf8");
      const picked = text.slice(a - 1, z);
      if (picked.trim()) {
        const from = text.slice(0, a - 1).split("\n").length;
        raw.selection = { text: picked.slice(0, 6000), from, to: from + picked.split("\n").length - 1 };
      }
    } catch {}
  }
  const errs = (out[3] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (errs.length) raw.problems = errs.slice(0, 20).map((l) => l.replace(/^.*\/([^/]+:\d+ )/, "$1").slice(0, 240));
  return raw;
}

/** What the app in front shows: its folder, its terminal's text, its tab, its email. Empty when it's on the never list. */
export async function readFront(front: FrontApp, never: string[] = []): Promise<SeenRaw | null> {
  if (!front.app || neverRead(front.app, never)) return null;
  const raw: SeenRaw = { app: front.app, ...(front.bundle ? { bundle: front.bundle } : {}), ...(front.title ? { title: front.title.slice(0, 200) } : {}) };
  if (process.platform !== "darwin") return raw;
  const kind = appKind(front.app, front.bundle);
  const b = front.bundle ?? "";
  try {
    if (b === "com.apple.Terminal") {
      const out = split(await osa(`tell application "Terminal" to tell selected tab of front window to return (contents as text) & (${SEP}) & (tty as text)`));
      if (out.length >= 2) {
        raw.terminal = out[0]!.slice(-20000);
        raw.folder = await ttyFolder(out[1]!);
      }
    } else if (b === "com.googlecode.iterm2") {
      const out = split(await osa(`tell application "iTerm2" to tell current session of current window to return (contents as text) & (${SEP}) & (tty as text)`));
      if (out.length >= 2) {
        raw.terminal = out[0]!.slice(-20000);
        raw.folder = await ttyFolder(out[1]!);
      }
    } else if (kind === "terminal" && front.pid) {
      // Ghostty, Warp, kitty and the rest have no text to script: the shell's folder, from the app's own child shell.
      const kids = await run("pgrep", ["-P", String(front.pid)], 600);
      const shell = kids.split("\n").filter(Boolean).pop();
      if (shell) raw.folder = /^n(.+)$/m.exec(await run("lsof", ["-a", "-p", shell, "-d", "cwd", "-Fn"], 800))?.[1];
    } else if (CHROMES[b]) {
      const out = split(await osa(`tell application "${CHROMES[b]}" to tell active tab of front window to return (URL as text) & (${SEP}) & (title as text)`));
      if (out[0]) raw.url = out[0];
      if (out[1]) raw.title = out[1].slice(0, 200);
    } else if (b === "com.apple.Safari") {
      const out = split(await osa(`tell application "Safari" to tell front document to return (URL as text) & (${SEP}) & (name as text)`));
      if (out[0]) raw.url = out[0];
      if (out[1]) raw.title = out[1].slice(0, 200);
    } else if (b === "com.apple.mail") {
      const out = split(
        await osa(
          `tell application "Mail"\nset s to selection\nif s is {} then return ""\nset m to item 1 of s\nreturn (subject of m as text) & (${SEP}) & (sender of m as text) & (${SEP}) & (count of mail attachments of m) & (${SEP}) & (content of m as text)\nend tell`,
          2500,
        ),
      );
      if (out.length >= 4) raw.mail = { subject: out[0]!.slice(0, 300), from: out[1]!.slice(0, 200), attachments: Number(out[2]) || 0, body: out.slice(3).join(" ").slice(0, 8000) };
    } else if (b === "com.apple.dt.Xcode") {
      Object.assign(raw, await readXcode(front.title));
      // The errors of a build started in Xcode itself, from its newest log (within the last two hours).
      if (!raw.problems?.length) {
        const last = await newestXcodeBuild();
        if (last?.errors.length && Date.now() - last.at < 2 * 3600_000) raw.problems = last.errors;
      }
    }
    else if (/^com\.microsoft\.VSCode/.test(b)) Object.assign(raw, { folder: await editorFolder("Code") }, await readEditorFile("Visual Studio Code"));
    else if (b === "com.todesktop.230313mzl4w4u92") Object.assign(raw, { folder: await editorFolder("Cursor") }, await readEditorFile("Cursor"));
    else if (b === "com.exafunction.windsurf") Object.assign(raw, { folder: await editorFolder("Windsurf") }, await readEditorFile("Windsurf"));
  } catch {}
  // A bank's page says no more than "a browser".
  if (raw.url) {
    let h = "";
    try {
      h = new URL(raw.url).hostname;
    } catch {}
    if (!/^(https?|file):$/.test(raw.url.slice(0, raw.url.indexOf(":") + 1)) || NEVER_SITES.test(h)) {
      delete raw.url;
      delete raw.title;
    }
  }
  return raw;
}

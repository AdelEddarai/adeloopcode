import { acodeHome } from "../home-dir.js";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * A step's output kept end to end (ADE redesign, frame 9; Arun, 2026-12-06). The log used to keep the first 20,000 characters of a
 * result and drop the rest (adapters.ts MAX_OUTPUT), so on a long test or e2e run the summary and the failures at the end, the part
 * worth reading, were what was lost. Now the log keeps the head and the tail with the middle marked, and the whole output (up to 5 MB)
 * is a file on the computer the tool runs on, named by the session's log and served to its chat (app.ts, /output), cleared after two
 * weeks or once the folder passes 200 MB.
 *
 * This is only what ACode keeps: the coding tool itself got its own command's output in full, as it always does. Secrets are
 * masked in both before anything is kept (redact below).
 */

/** What the log keeps of one output, in characters: the head, then the tail. */
export const LOG_MAX = 20_000;
const HEAD = 6_000;
/** The most of one output kept on disk. */
export const FULL_MAX = 5 * 1024 * 1024;
/** Kept this long, and the folder no bigger than this: the oldest go first. */
const KEEP_DAYS = 14;
const KEEP_TOTAL = 200 * 1024 * 1024;

export const outputsDir = (): string => path.join(process.env.ACODE_HOME || path.join(acodeHome()), "outputs");

/** The head and the tail of `s`, at most `max` characters, with how much of the middle was left out, in lines and characters. */
export function headTail(s: string, max = LOG_MAX, head = HEAD): string {
  if (s.length <= max) return s;
  // Room for the mark between them, so the whole stays within `max` (the hub cuts a result's text at 20,000: hub.ts MAX_TEXT).
  const tail = max - head - 120;
  // Cut at line ends where there is one close by, so neither end starts mid-line.
  let a = s.lastIndexOf("\n", head);
  if (a < head * 0.6) a = head;
  let b = s.indexOf("\n", s.length - tail);
  if (b < 0 || b > s.length - tail * 0.6) b = s.length - tail;
  const middle = s.slice(a, b);
  const lines = (middle.match(/\n/g) ?? []).length;
  return `${s.slice(0, a)}\n…[${lines.toLocaleString("en-US")} lines, ${middle.length.toLocaleString("en-US")} chars not shown here: the whole output is kept]\n${s.slice(b).replace(/^\n/, "")}`;
}

/** Tokens, keys and .env values masked: the shapes the secret scanners look for (secrets.ts), cheap enough for megabytes. */
const SECRET = [
  /\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})/g,
  /\b(xox[abposr]-[A-Za-z0-9-]{10,})/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(AIza[0-9A-Za-z_-]{30,})/g,
  /\b((?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{12,})/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
const ENV_LINE = /^(\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD|PASSWD|PWD|CREDENTIALS?)[A-Z0-9_]*\s*[=:]\s*)(\S.*)$/gm;
export function redact(s: string): string {
  let out = s;
  for (const re of SECRET) out = out.replace(re, (m) => `${m.slice(0, 4)}…[masked]`);
  return out.replace(ENV_LINE, "$1…[masked]");
}

let pruned = 0;
/** The oldest outputs cleared: past KEEP_DAYS, then the oldest until the folder is under KEEP_TOTAL. Once an hour at most. */
export function pruneOutputs(dir = outputsDir(), now = Date.now(), force = false): void {
  if (!force && now - pruned < 3600_000) return;
  pruned = now;
  try {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => {
        const p = path.join(dir, f);
        const st = statSync(p);
        return { p, at: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => a.at - b.at);
    let total = files.reduce((n, f) => n + f.size, 0);
    for (const f of files) {
      if (now - f.at > KEEP_DAYS * 86_400_000 || total > KEEP_TOTAL) {
        try {
          unlinkSync(f.p);
          total -= f.size;
        } catch {
          // Cleared next time.
        }
      }
    }
  } catch {
    // No folder yet.
  }
}

/**
 * The whole of an output too long for the log, as a file, and what the log says of it: where, how big, how many lines. Null when it
 * fits in the log, or can't be kept (nothing here ever stops the step). Over FULL_MAX, its head and tail of that size.
 */
export function keepFull(output: string, callId: string, dir = outputsDir()): { file: string; bytes: number; lines: number } | null {
  if (output.length <= LOG_MAX) return null;
  const text = redact(output.length > FULL_MAX ? headTail(output, FULL_MAX, Math.floor(FULL_MAX / 4)) : output);
  try {
    mkdirSync(dir, { recursive: true });
    pruneOutputs(dir);
    const file = path.join(dir, `out-${createHash("sha256").update(`${callId}\0${output.length}\0${output.slice(0, 256)}`).digest("hex").slice(0, 20)}.log`);
    writeFileSync(file, text);
    return { file, bytes: Buffer.byteLength(output), lines: (output.match(/\n/g) ?? []).length + 1 };
  } catch {
    return null;
  }
}

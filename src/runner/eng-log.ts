/**
 * Safe at work (spec 26, item 12; Arun, 2026-12-09): a plain log of everything that went out of this computer through ACode as the
 * person (a push, a pull request, a comment, a review, a merge) and everything held for them (a protected path an agent would have
 * pushed), with who pressed it. Kept in ~/.acode/eng-log.jsonl (ACODE_HOME honoured), newest last, the last 2,000 lines; and the
 * person's own additions to the protected paths in ~/.acode/eng.json.
 */
import { acodeHome } from "../home-dir.js";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export const engHome = (): string => process.env.ACODE_HOME || path.join(acodeHome());
const logFile = () => path.join(engHome(), "eng-log.jsonl");
const prefsFile = () => path.join(engHome(), "eng.json");

export type OutKind = "push" | "pr" | "reply" | "review" | "comment" | "merge" | "approve" | "held";

export interface OutEntry {
  at: number;
  kind: OutKind;
  what: string;
  detail?: string;
  url?: string;
  /** "you" for a press, "ACode" for what it did on its own (a push the person turned on, a held one). */
  by?: string;
}

const MAX = 2000;

export async function logOut(e: Omit<OutEntry, "at"> & { at?: number }): Promise<void> {
  try {
    await mkdir(engHome(), { recursive: true });
    await appendFile(logFile(), `${JSON.stringify({ at: Date.now(), by: "you", ...e })}\n`);
  } catch {
    /* the log never stops what it records */
  }
}

export async function readLog(limit = 300): Promise<OutEntry[]> {
  const raw = await readFile(logFile(), "utf8").catch(() => "");
  const lines = raw.split("\n").filter(Boolean);
  if (lines.length > MAX) {
    const tmp = `${logFile()}.${process.pid}.tmp`;
    await writeFile(tmp, `${lines.slice(-MAX).join("\n")}\n`).then(() => rename(tmp, logFile())).catch(() => {});
  }
  const out: OutEntry[] = [];
  for (const l of lines.slice(-limit)) {
    try {
      out.push(JSON.parse(l) as OutEntry);
    } catch {
      /* a torn line */
    }
  }
  return out.reverse();
}

export interface EngPrefs {
  protected: string[];
}

export async function readPrefs(): Promise<EngPrefs> {
  try {
    const v = JSON.parse(await readFile(prefsFile(), "utf8")) as Partial<EngPrefs>;
    return { protected: Array.isArray(v.protected) ? v.protected.filter((x): x is string => typeof x === "string").slice(0, 100) : [] };
  } catch {
    return { protected: [] };
  }
}

export async function savePrefs(p: EngPrefs): Promise<EngPrefs> {
  const clean = { protected: [...new Set(p.protected.map((x) => x.trim()).filter(Boolean))].slice(0, 100) };
  await mkdir(engHome(), { recursive: true });
  await writeFile(prefsFile(), JSON.stringify(clean, null, 2));
  return clean;
}

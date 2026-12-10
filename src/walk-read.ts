/**
 * A walk's result read for display (walk.ts): its label, why it failed, the moment's console and network lines, the facts line. Kept
 * apart from walk.ts, which masks with the secret scanner, so the session screen's check line carries only this much.
 */
import type { WalkConsoleLine, WalkNetLine, WalkResult, WalkStepResult } from "./walk.js";

/** What a walk is called on the line: "checkout" for /checkout, "the home page" for /. */
export function walkLabel(w: { start: string }): string {
  const p = (w.start || "/").split(/[?#]/)[0]!.replace(/\/+$/, "");
  if (!p) return "the home page";
  return decodeURIComponent(p.split("/").pop()!).replace(/\.html?$/, "").replace(/[-_]+/g, " ") || "the page";
}

/** The first failed step of a walk. */
export const failedStep = (w: WalkResult): WalkStepResult | undefined => w.steps.find((s) => s.state === "failed");

/** "Step 5: “Order placed” never showed": why a walk failed, in the line's words. */
export function walkWhy(w: WalkResult): string {
  if (w.ok === null) return w.why ?? "it couldn't be walked";
  const f = failedStep(w);
  if (!f) return w.why ?? "the walk failed";
  if (f.kind === "action") return `Step ${f.n}: couldn't find “${f.expected ?? f.title.replace(/^(Pressed|Typed .* into) /, "")}”`;
  if (/^No console errors$/.test(f.title)) return `Step ${f.n}: the page logged an error`;
  if (/^No failed requests$/.test(f.title)) return `Step ${f.n}: a request failed`;
  if (/^Didn't see/.test(f.title)) return `Step ${f.n}: “${f.expected ?? ""}” showed`;
  return `Step ${f.n}: “${f.expected ?? ""}” never showed`;
}

/** m:ss for a moment in a video. */
export const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** "0 console errors · 0 failed requests · was flaky once": what the walks saw besides their steps. */
export function walkFacts(ws: readonly WalkResult[]): string[] {
  const walked = ws.filter((w) => w.ok !== null);
  if (!walked.length) return [];
  const errs = new Set(walked.flatMap((w) => w.console.map((c) => c.text))).size;
  const bad = new Set(walked.flatMap((w) => w.network.map((n) => `${n.method} ${n.url} ${n.status}`))).size;
  return [`${errs} console ${errs === 1 ? "error" : "errors"}`, `${bad} failed ${bad === 1 ? "request" : "requests"}`, ...(walked.some((w) => w.flaky) ? ["was flaky once"] : [])];
}

/** The console line nearest the failure, and the failed request nearest it. */
export function nearFailure(w: WalkResult): { console?: WalkConsoleLine; network?: WalkNetLine } {
  const at = failedStep(w)?.atMs ?? w.durationMs;
  const near = <T extends { atMs: number }>(xs: readonly T[]): T | undefined => [...xs].sort((a, b) => Math.abs(a.atMs - at) - Math.abs(b.atMs - at))[0];
  const c = near(w.console);
  const n = near(w.network);
  return { ...(c ? { console: c } : {}), ...(n ? { network: n } : {}) };
}

export const consoleText = (c: WalkConsoleLine): string => `${c.text}${c.where ? ` at ${c.where}` : ""}`;

export const networkText = (n: WalkNetLine): string => `${n.method} ${n.url} → ${n.status || "failed"}${n.body ? ` ${n.body}` : ""}`;

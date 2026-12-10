/**
 * The page's side of spec 26's items 4 to 12 (runner/eng.ts): one call to this computer's Friday, and the memory of which quiet hints
 * the person put away (Arun, 2026-12-09: "it should be a subtle hint or suggestion we don't want users to be annoyed with us": a hint
 * dismissed twice for the same kind stops showing).
 */
import { hostApi } from "../local.js";
import { quietKinds, type FindingKind } from "../../prepush.js";

const ME = { id: "local", name: "You" };

export const eng = <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
  hostApi<T>(ME, `/api/runner/${method}`, { method: "POST", body: JSON.stringify(params) });

const KEY = "friday.eng.dismissed";

export function dismissed(): Partial<Record<string, number>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<Record<string, number>>;
  } catch {
    return {};
  }
}

/** One more "not now" for a kind of hint. */
export function dismiss(kind: string): void {
  const d = dismissed();
  d[kind] = (d[kind] ?? 0) + 1;
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* private mode */
  }
}

/** Kinds put away often enough to stay quiet. */
export const quiet = (): FindingKind[] => quietKinds(dismissed() as Partial<Record<FindingKind, number>>);
/** A non-push hint (the PR rows, review help) put away twice. */
export const isQuiet = (kind: string): boolean => (dismissed()[kind] ?? 0) >= 2;

/** Copy to the clipboard, saying so. */
export async function copyText(text: string, what = "Copied"): Promise<void> {
  await navigator.clipboard.writeText(text);
  dispatchEvent(new CustomEvent("friday:notice", { detail: what }));
}

/** Open one of the desk's sheets from anywhere (the palette, Today, a session). */
export const openEng = (sheet: "standup" | "oncall" | "review" | "log", ref?: string) => dispatchEvent(new CustomEvent("friday:eng", { detail: { sheet, ...(ref ? { ref } : {}) } }));

/** Start a coding session with a brief, in a folder (App's new-session box, the way Code Review's "Fix in a session" does). */
export const startWork = (brief: string, folder?: string) => dispatchEvent(new CustomEvent("friday:work", { detail: { brief, ...(folder ? { folder } : {}) } }));

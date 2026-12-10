/**
 * Settings › Beside you (spec 23), kept on this computer: the box and the app's window are one origin, so both read them here.
 * On unless turned off; the never-look list adds to beside.ts's fixed one. The helper last picked for each kind of app is
 * remembered, so a task the words don't place goes where you sent the last one from that app.
 */
import type { AppKind, FailKind, Habit, HabitCount, Helper, Place } from "../beside.js";

const KEY = "friday.beside";
export interface BesideSettings {
  on: boolean;
  /** Commands that fail in Terminal or iTerm noticed, with Fix it in the corner window (beside-notice.ts). Off until turned on. */
  notice: boolean;
  /** Stack traces you copy offered with Explain (phase 4). Off until turned on. */
  clip: boolean;
  never: string[];
  /** Who takes a task the words don't place, by app kind; "code" when never picked. */
  byKind: Partial<Record<AppKind, Helper>>;
  /** The crew mate the box offers first: the one you last gave a task to. */
  mate?: string;
  /** Per kind of failed command: offer it, fix it by itself, or never offer it (beside.ts). Offer when unset. */
  habits: Partial<Record<FailKind, Habit>>;
  /** How you've answered each kind so far, for the five-then-ask and three-then-never rule. */
  counts: Partial<Record<FailKind, HabitCount>>;
  /** Nothing noticed or shown in these hours but what you asked for. */
  quiet?: { from: string; to: string };
  /** Paused from Settings or the menu bar until this time. */
  pausedUntil?: number;
  /** Who takes a task in the ⌘⇧Space box: Friday decides (one line says who), or you pick from the chips each time (phase 5). */
  who: "friday" | "pick";
  /** Where Friday sits: at the notch (top centre), above the Dock or taskbar, or the corner. Unset: the notch on a Mac with one. */
  place?: Place;
}

export function loadBeside(): BesideSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<BesideSettings> | null;
    return {
      on: v?.on !== false,
      notice: v?.notice === true,
      clip: v?.clip === true,
      never: Array.isArray(v?.never) ? v.never.filter((x): x is string => typeof x === "string").slice(0, 100) : [],
      byKind: v?.byKind && typeof v.byKind === "object" ? v.byKind : {},
      ...(typeof v?.mate === "string" ? { mate: v.mate } : {}),
      habits: v?.habits && typeof v.habits === "object" ? v.habits : {},
      counts: v?.counts && typeof v.counts === "object" ? v.counts : {},
      ...(v?.quiet && typeof v.quiet.from === "string" && typeof v.quiet.to === "string" ? { quiet: { from: v.quiet.from, to: v.quiet.to } } : {}),
      ...(typeof v?.pausedUntil === "number" && v.pausedUntil > Date.now() ? { pausedUntil: v.pausedUntil } : {}),
      who: v?.who === "pick" ? "pick" : "friday",
      ...(v?.place === "notch" || v?.place === "dock" || v?.place === "corner" ? { place: v.place } : {}),
    };
  } catch {
    return { on: true, notice: false, clip: false, never: [], byKind: {}, habits: {}, counts: {}, who: "friday" };
  }
}

export function saveBeside(patch: Partial<BesideSettings>): BesideSettings {
  const next: BesideSettings = { ...loadBeside(), ...patch };
  // Removed by setting it to undefined: quiet hours off, a pause resumed.
  for (const k of ["quiet", "pausedUntil"] as const) if (k in patch && patch[k] === undefined) delete next[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // This window only.
  }
  return next;
}

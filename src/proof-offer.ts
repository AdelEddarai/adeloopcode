/**
 * One proof model (Arun, 2026-12-06: "THIS NEEDS TO BE DONE PROPERLY AND SMART AS WELL IDK WHAT WE HAVE CURRENTLY BUT CHECK AND
 * IMPROVE !!!"; the audit in Friday Work HQ/product/designs/check-panel-v2/audit/audit.md lists what was there and where it
 * contradicted itself). The rule:
 *
 * - Checks (scope, tests, build, types, lint, review) always run, in every kind of session (verifyRun).
 * - A walk may run as part of the check when a page changed and a dev server answers: a real browser presses, types and looks, and
 *   fails the run if the page doesn't do what it should. It is a check, not a recording: no video is kept unless recording is on
 *   "Record without asking" (walkVideo). It is held to its time budget and never holds the verdict for long.
 * - Recording (a video of the change being used) never starts by itself by default. After green checks, when the change is one a
 *   person can see, one quiet line offers "Record a test": in an IDE chat by default; in an agent session, a Crew room or Slack only
 *   when the project turned recording on. Per project: Offer (the default), Record without asking, or Never; "Never for this project"
 *   on the offer line keeps Never. Asked for in the person's own words ("show me", "record it", "prove it works"), it records.
 *
 * Pure: the server decides with these, the card and the panel say why, tests read them.
 */

/** How a project takes recordings: offered after green checks, made without asking, or never. */
export type RecordMode = "offer" | "auto" | "never";
/** Where the work happened: an IDE chat, an agent session, a Crew room, a Slack thread. */
export type ProofSurface = "ide" | "agents" | "crew" | "slack";

export const RECORD_WORDS: Record<RecordMode, string> = { offer: "Offer after green checks", auto: "Record without asking", never: "Never" };

/**
 * The person's recording mode from their saved Proof settings, older ones read into it (migration, 2026-12-06): a mode chosen under
 * this model stands; proof clips on and pre-approved (on, auto) was "record by itself", now Record without asking; anything else
 * offers. `v3` says the clips switch was turned on under the off-by-default rule of 2026-11-25 (an older "on" was the old default).
 */
export function recordModeOf(saved: { record?: unknown; on?: boolean; auto?: boolean; v?: number }): RecordMode {
  if (saved.record === "offer" || saved.record === "auto" || saved.record === "never") return saved.record;
  if ((saved.v ?? 0) >= 3 && saved.on === true && saved.auto === true) return "auto";
  return "offer";
}

/**
 * Whether the person asked to see it working, in their own words: "show me", "record it", "a video of", "prove it works",
 * "screen record". Not "show me the code" or "record the error in the log".
 */
export function askedToRecord(text: string): boolean {
  const t = (text ?? "").toLowerCase();
  if (/\b(?:record|film|capture)\s+(?:the\s+)?(?:error|errors|log|logs|metrics?|data|result|results|event|events|value|time)\b/.test(t)) return false;
  return /\bshow me (?:it|that|how it|the (?:page|flow|ui|screen|change|feature)|it working|that it works)\b|\bshow me\s*[.!]?\s*$|\b(?:record|film)\s+(?:it|this|that|a (?:video|clip|test|demo)|the (?:flow|page|ui|change|demo))\b|\b(?:a |the )?(?:video|clip|recording|screen ?recording) of (?:it|this|that|the)\b|\bscreen ?record\b|\bprove (?:it|that it|this) works\b/.test(t);
}

/** A change's patch lines, each side, with whitespace taken out: what is left when only spacing or line breaks moved. */
const sides = (patch: string) => {
  const add: string[] = [];
  const del: string[] = [];
  for (const l of (patch ?? "").split("\n")) {
    if (l.startsWith("+++") || l.startsWith("---")) continue;
    if (l.startsWith("+")) add.push(l.slice(1).replace(/\s+/g, ""));
    else if (l.startsWith("-")) del.push(l.slice(1).replace(/\s+/g, ""));
  }
  return { add: add.filter(Boolean), del: del.filter(Boolean) };
};
/** Comments in CSS and JS-like files: changing one changes nothing anyone sees. */
const COMMENT = /^(?:\/\/|\/\*|\*|\*\/|<!--|#)/;

/**
 * A change too slight to be worth a recording: its patches only moved whitespace, or only touched comments (none known: not
 * trivial). Files without a patch say nothing, so they aren't trivial.
 */
export function trivialChange(files: readonly { path: string; patch?: string }[]): boolean {
  if (!files.length || files.some((f) => !f.patch)) return false;
  return files.every((f) => {
    const { add, del } = sides(f.patch!);
    const a = add.filter((l) => !COMMENT.test(l));
    const d = del.filter((l) => !COMMENT.test(l));
    return a.join("\n") === d.join("\n");
  });
}

/** The change a recording would be of, as a key: its page-drawing files and their sizes. A later try that changes them is another. */
export function changeKey(files: readonly { path: string; add?: number; del?: number; additions?: number; deletions?: number }[]): string {
  const parts = files.map((f) => `${f.path}:${f.add ?? f.additions ?? 0}:${f.del ?? f.deletions ?? 0}`).sort();
  let h = 2166136261;
  for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h.toString(36);
}

export interface RecordAsk {
  surface: ProofSurface;
  /** The person's mode (recordModeOf), and the project's own word when it has one: the project's comes first. */
  mode: RecordMode;
  project?: RecordMode | null;
  /** The verdict the checks came to. */
  phase: "checking" | "verified" | "unproven" | "failed" | "needs";
  /** It changed files a page renders (verify-ui.ts hasUiChange). */
  ui: boolean;
  /** A dev server answered for it. */
  server: boolean;
  /** Only whitespace or comments moved (trivialChange). */
  trivial: boolean;
  /** The person asked to see it in their message (askedToRecord). */
  asked: boolean;
  /** This change was offered or recorded already (its changeKey seen before). */
  seen: boolean;
}

/**
 * What to do about a recording once a run's checks are in: record it, offer it on one quiet line, or nothing, with why (said in the
 * panel's Proof row, and in tests). Never before green checks: a recording of something broken proves nothing.
 */
export function recordDecision(o: RecordAsk): { action: "record" | "offer" | "none"; why: string } {
  const mode = o.project ?? o.mode;
  if (mode === "never") return { action: "none", why: o.project === "never" ? "Recording is off for this project" : "Recording is off in Settings" };
  if (o.phase !== "verified") return { action: "none", why: "Recorded only after the checks pass" };
  if (!o.ui) return { action: "none", why: "Nothing on screen changed" };
  if (o.trivial) return { action: "none", why: "Only spacing or comments changed" };
  if (!o.server) return { action: "none", why: "No dev server to record" };
  // Asked for in the person's own words, it is recorded even where it was offered before.
  if (o.asked) return { action: "record", why: "You asked to see it" };
  if (o.seen) return { action: "none", why: "Already offered for this change" };
  if (mode === "auto") return { action: "record", why: "Recorded without asking (Settings)" };
  // Offer, in every coding session (spec 22, 2026-12-08: proof in general, not the IDE's alone): once per change, on one quiet line.
  if (o.surface === "ide" || o.surface === "agents" || o.project === "offer") return { action: "offer", why: "The change is on screen" };
  return { action: "none", why: "Recordings are offered in coding sessions, or where the project turns them on" };
}

/**
 * Whether a check's walk keeps its video: only where recording is Record without asking (the project's word first), or the person
 * asked. Otherwise the walk is a check: its steps, what it saw, the frame it broke on, and no recording.
 */
export const walkVideo = (mode: RecordMode, project?: RecordMode | null, asked = false): boolean => asked || (project ?? mode) === "auto";

import { artifactAct, type ArtifactDraft } from "./step-words.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * Where each crew mate is in the room's artifacts right now, for its pointer in the Work panel (Arun, 2026-11-30: "agent cursors",
 * "crews can work together on this"): drawn from what is already there, never kept. A mate is in an artifact while its turn runs
 * and its latest step on an artifact was there: reading it, writing into it (its streamed call, ArtifactDraft), or just changed or
 * noted it. Its pointer sits on the passage: the one it is changing, the one it just wrote, the one its note is about.
 */
export interface ArtifactPresence {
  lane: string;
  /** The artifact, as the mate named it: its id or its title. */
  ref: string;
  act: "make" | "edit" | "note" | "read";
  /** The passage to sit on, as written in the artifact; none puts it at the top. */
  anchor?: string;
  /** What it is typing there now, while it writes the step out. */
  typing?: string;
  /** Making one: its kind, once said. */
  kind?: string;
  /** A table's cell it is on: its row (number from 1 or first cell) and column. */
  cell?: { row: string; column: string };
  /** Still writing the step out (from the stream), rather than done with it. */
  live: boolean;
  /** While live: the whole draft, to draw what it is making or changing as the thing itself (client/work-live.tsx). */
  draft?: ArtifactDraft;
  at: number;
}

const parse = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    // Stored calls are cut at 8,000 characters, so a canvas or app made whole never parses (Arun, 2026-12-07: the card for "Edge
    // work board and log" never showed). Its name comes first, so pick the short fields out of what's there.
    const out: Record<string, unknown> = {};
    for (const k of ["title", "artifact", "kind", "quote"]) {
      const m = new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.){0,400})"`).exec(s);
      if (m) {
        try {
          out[k] = JSON.parse(`"${m[1]}"`);
        } catch {}
      }
    }
    return out;
  }
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A finished call on an artifact, as a pointer: its artifact and the passage it touched. Null for any other call. */
export function presenceOfCall(call: { name: string; arguments: string }): Omit<ArtifactPresence, "lane" | "live" | "at"> | null {
  const act = artifactAct(call.name);
  if (!act || act === "list") return null;
  const a = parse(call.arguments);
  const ref = str(act === "make" ? a.title : a.artifact).trim();
  if (!ref) return null;
  if (act === "edit" && /update_table$/i.test(call.name)) {
    const sets = Array.isArray(a.set) ? (a.set as { row?: unknown; column?: unknown; value?: unknown }[]) : [];
    const last = sets.at(-1);
    const added = Array.isArray(a.add) ? (a.add as Record<string, unknown>[]).at(-1) : undefined;
    const anchor = last ? str(last.value) : added ? Object.values(added).map(str).find((x) => x.trim()) ?? "" : "";
    return { ref, act, ...(anchor.trim() ? { anchor } : {}), ...(last && str(last.row) && str(last.column) ? { cell: { row: str(last.row), column: str(last.column) } } : {}) };
  }
  if (act === "edit") {
    const edits = Array.isArray(a.edits) ? (a.edits as { replace?: unknown; find?: unknown }[]) : [];
    const last = edits.at(-1);
    const anchor = last ? str(last.replace) || str(last.find) : "";
    return { ref, act, ...(anchor.trim() ? { anchor } : {}) };
  }
  if (act === "note") return { ref, act, ...(str(a.quote).trim() ? { anchor: str(a.quote) } : {}) };
  return { ref, act };
}

/**
 * The pointers of every lane working now: `working` the lanes whose turn runs, `drafts` what each is writing out this moment (the
 * stream's ArtifactDraft). A lane whose latest step this turn wasn't on an artifact has none.
 */
export function artifactPresence(events: readonly SessionEvent[], working: readonly string[], drafts: Readonly<Record<string, ArtifactDraft | undefined>> = {}): ArtifactPresence[] {
  const out: ArtifactPresence[] = [];
  for (const lane of working) {
    const d = drafts[lane];
    if (d) {
      out.push({ lane, ref: d.ref, act: d.act, ...(d.kind ? { kind: d.kind } : {}), ...(d.find ? { anchor: d.find } : {}), ...(d.typing !== undefined ? { typing: d.typing } : {}), ...(d.cell ? { cell: d.cell } : {}), live: true, draft: d, at: Date.now() });
      continue;
    }
    // Its latest step this turn, back from the end.
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if ((e.lane ?? MAIN_LANE) !== lane) continue;
      if (e.body.type === "run.started" || e.body.type === "run.ended") break;
      if (e.body.type !== "agent.message" || !e.body.toolCalls.length) continue;
      const p = presenceOfCall(e.body.toolCalls.at(-1)!);
      if (p) out.push({ lane, ...p, live: false, at: e.ts });
      break;
    }
  }
  return out;
}

/** Whether `ref` (an id or a title, as a mate named it) is this artifact. */
export const refIs = (ref: string, a: { id: string; title: string }) => {
  const r = ref.trim().toLowerCase();
  return !!r && (r === a.id.toLowerCase() || r === a.title.toLowerCase() || (r.length > 3 && a.title.toLowerCase().includes(r)));
};

/**
 * The artifacts a reply's steps made or changed, in order, each once: for its cards in the chat. `failed` names the calls that
 * came back with an error, which made nothing.
 */
export function artifactsOfReply(calls: readonly { id: string; name: string; arguments: string }[], failed: (id: string) => boolean): { ref: string; act: "make" | "edit" | "note" }[] {
  const seen = new Map<string, { ref: string; act: "make" | "edit" | "note" }>();
  for (const c of calls) {
    const p = presenceOfCall(c);
    if (!p || p.act === "read" || failed(c.id)) continue;
    const key = p.ref.toLowerCase();
    const had = seen.get(key);
    // Made beats changed beats noted: what the card says it did.
    if (!had || (p.act === "make" && had.act !== "make") || (p.act === "edit" && had.act === "note")) seen.set(key, { ref: p.ref, act: p.act as "make" | "edit" | "note" });
  }
  return [...seen.values()];
}

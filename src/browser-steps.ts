/**
 * A crew mate's browser steps in plain words, for its screen's Steps list and the flag by its pointer (client/MateScreen.tsx;
 * Arun, 2026-11-30, the crew powers: "4 · A screen you can watch"): "Opened Releases · github.com", "Clicked v0.4.8",
 * "Typing in Search…". Drawn from the session's record of its `browser` calls and what each answered, never kept apart.
 */
import { isBrowserTool, SIGN_IN_MARK } from "./browser-mark.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

export interface ScreenStep {
  /** The call's id, for React. */
  id: string;
  /** Done, under way, stopped short, or waiting on the person (a sign-in). */
  state: "done" | "now" | "failed" | "needs";
  words: string;
  /** Under the words: the site, the page's title, what was typed. */
  detail?: string;
  at: number;
}

export { isBrowserTool };

const parse = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** "github.com" from an address, or what was given. */
export function siteOf(url: string): string {
  try {
    return new URL(/^[a-z][\w+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A page's title, from what an open, a click or back answered (“Releases · splashxmoon/friday-code”). */
const titleIn = (out: string): string => /“([^”]*)”/.exec(out)?.[1]?.trim() ?? "";
/** The address an answer says the page is on now. */
const nowOn = (out: string): string => /(?:Opened|Now on|Back on) (https?:\/\/\S+?)(?::? “|\.?\s|$)/.exec(out)?.[1] ?? "";
/** A title cut to a line: the part before " · ", " - " or " / " that names the page, not the site ("Log in to X / X"). */
const short = (t: string, n = 48): string => {
  const head = t.split(/\s+[·|–—/-]\s+/)[0]!.trim() || t.trim();
  return head.length > n ? `${head.slice(0, n - 1)}…` : head;
};
const quoted = (t: string, n = 40) => `“${t.length > n ? `${t.slice(0, n - 1)}…` : t}”`;

/**
 * What each numbered element of a page is called, from a read's answer ("[7] link "v0.4.8" → …"): a click on 7 is then "Clicked
 * v0.4.8", not "Clicked 7".
 */
export function labelsIn(readOutput: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of readOutput.split("\n")) {
    const m = /^\[(\d+)\] (\S+) ("(?:[^"\\]|\\.)*")/.exec(line);
    if (!m) continue;
    let label = "";
    try {
      label = String(JSON.parse(m[3]!));
    } catch {
      label = m[3]!.slice(1, -1);
    }
    const kind = m[2]!.replace(/^field:.*/, "field");
    out.set(Number(m[1]), label.trim() || (kind === "field" ? "a field" : kind === "link" ? "a link" : "a button"));
  }
  return out;
}

/** The words for a step under way, also the pointer's flag: "Clicking v0.4.8", "Typing in Search". */
export function liveWords(action: string, o: { label?: string; url?: string; text?: string } = {}): string {
  const label = o.label?.trim() ? short(o.label, 32) : "";
  switch (action) {
    case "open":
      return o.url ? `Opening ${siteOf(o.url)}` : "Opening a page";
    case "read":
      return "Reading the page";
    case "click":
      return label ? `Clicking ${label}` : "Clicking";
    case "type":
      return label ? `Typing in ${label}` : "Typing";
    case "press":
      return "Pressing a key";
    case "scroll":
      return "Scrolling";
    case "back":
      return "Going back";
    case "screenshot":
      return "Looking at the page";
    default:
      return "Browsing";
  }
}

/** One call as a step: its words done (from its answer) or under way (none yet). */
export function stepOf(args: Record<string, unknown>, result: { output: string; isError: boolean } | null, labels: Map<number, string> = new Map()): Omit<ScreenStep, "id" | "at"> {
  const action = str(args.action);
  const ref = Number(args.ref);
  const label = Number.isInteger(ref) ? (labels.get(ref) ?? "") : "";
  const url = str(args.url);
  if (!result) return { state: "now", words: liveWords(action, { label, url }), ...(action === "type" && str(args.text) && !/pass|secret|code/i.test(label) ? { detail: quoted(str(args.text)) } : {}) };
  const out = result.output ?? "";
  if (out.startsWith(SIGN_IN_MARK)) return { state: "needs", words: "Needs you to sign in", detail: out.slice(SIGN_IN_MARK.length).trim().split(/\s/)[0]!.replace(/\.$/, "") || siteOf(url) };
  if (result.isError) {
    // Its first clause: "There's no element 9 on the page now", not the advice after it.
    const why = out.split("\n")[0]!.replace(/\s*\(.*$/, "").split(/(?<=[.:])\s/)[0]!.replace(/[.:]$/, "");
    const verb = { open: "open that page", read: "read the page", click: label ? `click ${short(label, 32)}` : "click", type: label ? `type in ${short(label, 32)}` : "type", press: "press that key", scroll: "scroll", back: "go back", screenshot: "look at the page" }[action] ?? "do that";
    return { state: "failed", words: `Couldn't ${verb}`, ...(why ? { detail: why.length > 70 ? `${why.slice(0, 69)}…` : why } : {}) };
  }
  // Waited on the person and handed back meanwhile, or paused past its wait: the step wasn't done.
  if (/^(The person|Your browsing is paused|Still waiting for the person)/.test(out)) return { state: "failed", words: /handed it back|handed the page back/.test(out) ? "Waited while you had the page" : "Waited for you", ...(nowOn(out) || /it's on (\S+)/.exec(out)?.[1] ? { detail: siteOf(nowOn(out) || /it's on (\S+)/.exec(out)![1]!) } : {}) };
  const title = titleIn(out);
  switch (action) {
    case "open": {
      const where = nowOn(out) || url;
      return { state: "done", words: title ? `Opened ${short(title)}` : `Opened ${siteOf(where)}`, ...(title ? { detail: siteOf(where) } : {}) };
    }
    case "read": {
      const head = /<page[^>]*>\n([^\n]*)/.exec(out)?.[1]?.trim() ?? "";
      const where = /^(https?:\/\/\S+)/.exec(out)?.[1] ?? "";
      return { state: "done", words: head && head !== "(no title)" ? `Read ${short(head)}` : "Read the page", ...(where ? { detail: siteOf(where) } : {}) };
    }
    case "click": {
      const where = nowOn(out);
      return { state: "done", words: label ? `Clicked ${short(label, 40)}` : "Clicked", ...(title ? { detail: short(title) } : where ? { detail: siteOf(where) } : {}) };
    }
    case "type": {
      const text = str(args.text);
      return { state: "done", words: label ? `Typed in ${short(label, 32)}` : "Typed", ...(text && !/pass|secret|code/i.test(label) ? { detail: quoted(text) } : {}) };
    }
    case "press":
      return { state: "done", words: `Pressed ${str(args.key) || "a key"}` };
    case "scroll":
      return { state: "done", words: `Scrolled ${str(args.direction) === "up" ? "up" : "down"}` };
    case "back":
      return { state: "done", words: "Went back", ...(title ? { detail: short(title) } : {}) };
    case "screenshot":
      return { state: "done", words: "Looked at the page" };
    default:
      return { state: "done", words: "Used the browser" };
  }
}

/**
 * A mate's browser steps on `lane`, for its screen: those of its latest stretch of browsing (since the message that set it off),
 * oldest first, at most `max`. Each click and typing named from the read before it.
 */
export function browserSteps(events: readonly SessionEvent[], lane: string, max = 14): ScreenStep[] {
  const results = new Map<string, { output: string; isError: boolean; ts: number }>();
  for (const e of events) if (e.body.type === "tool.result" && (e.lane ?? MAIN_LANE) === lane) results.set(e.body.callId, { output: e.body.output, isError: e.body.isError, ts: e.ts });
  const steps: ScreenStep[] = [];
  let labels = new Map<number, string>();
  let lastAsk = -1;
  for (const e of events) {
    if ((e.lane ?? MAIN_LANE) !== lane) continue;
    // A person's message starts a new stretch: the steps before it are another ask's.
    if (e.body.type === "instruction" && !e.body.text.startsWith("[Friday] ") && !e.body.mesh) lastAsk = steps.length;
    if (e.body.type !== "agent.message") continue;
    for (const c of e.body.toolCalls ?? []) {
      if (!isBrowserTool(c.name)) continue;
      const args = parse(c.arguments);
      const r = results.get(c.id) ?? null;
      steps.push({ id: c.id, at: r?.ts ?? e.ts, ...stepOf(args, r, labels) });
      if (r && !r.isError && str(args.action) === "read") labels = labelsIn(r.output);
      // A new page has new numbers.
      if (r && !r.isError && /^(open|back)$/.test(str(args.action))) labels = new Map();
    }
  }
  const mine = lastAsk >= 0 && lastAsk < steps.length ? steps.slice(lastAsk) : steps;
  return mine.slice(-max);
}

/** Whether a mate is browsing now: a `browser` call of its still under way, or one answered in the last `ms`. */
export function browsingNow(events: readonly SessionEvent[], lane: string, now = Date.now(), ms = 45_000): boolean {
  const steps = browserSteps(events, lane, 1);
  const last = steps.at(-1);
  return !!last && (last.state === "now" || now - last.at < ms);
}

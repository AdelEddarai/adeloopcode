/**
 * A crew mate's screen (Arun, 2026-11-30, the crew powers: "4 · A screen you can watch"): the page a mate works on in Friday's
 * browser shows live beside its chat, and the person can Pause it, Take over (the page and the mouse are theirs, the mate waits)
 * and Hand back (the mate carries on, told where the page is now). A page that wants a sign-in is never signed in by the mate: it
 * asks the person, with a card in the chat.
 *
 * This is the part the agents' `browser` tool (browser-driver.ts browserCall) consults before each action, kept here where it can
 * be tested: who holds each mate's page, the actions waiting on it, and the sign-in it asked for. Held in memory: a hold outlives
 * nothing but Friday running, as the page itself does.
 *
 * Only crew mates' lanes have a screen (screenLane, set by app.ts): a Code session's agents use the Browser panel as before.
 */
import { SIGN_IN_MARK } from "./browser-mark.js";
import type { BrowserAction, BrowserAnswer } from "./browser-driver.js";

/** Who has a mate's page: the person, or nobody while it is paused. Absent: the mate drives. */
export type ScreenHold = "paused" | "person";

export interface SignInAsk {
  host: string;
  url: string;
  at: number;
  /** asked: the card is up; open: the person has the page to sign in; signed and skipped: answered. */
  state: "asked" | "open" | "signed" | "skipped";
}

/** What the screen's buttons and the chat's sign-in card read (GET /api/sessions/:sid/screen). */
export interface ScreenView {
  hold?: ScreenHold;
  signin?: SignInAsk;
  /** An action of the mate's is waiting on the hold now. */
  waiting?: boolean;
}

/** Why a waiting action went on: the page let go of (resume), or handed back changed (back, with where it is now). */
type Release = { kind: "resume" } | { kind: "back"; note: string };

interface Screen {
  hold?: { by: ScreenHold; at: number };
  /** Actions waiting on the hold, each let go with why. */
  waiters: Set<(r: Release) => void>;
  /** The mate was told a message will come once the page is back (its wait ran out, or it asked for a sign-in). */
  owes?: boolean;
  /** Where the person left the page while the mate wasn't on it: told with its next action. */
  missed?: string;
  signin?: SignInAsk;
}

const screens = new Map<string, Screen>();
const keyOf = (sid: string, lane: string) => `${sid}|${lane}`;
const screenOf = (sid: string, lane: string): Screen => {
  const k = keyOf(sid, lane);
  let s = screens.get(k);
  if (!s) screens.set(k, (s = { waiters: new Set() }));
  return s;
};

/**
 * How long a mate's action waits on a held page before it hears to wait for a message instead, as long as an ask of another agent
 * waits (agent-mesh.ts ASK_WAIT_MS): a short look at the page needs no word back, a long one doesn't hold its turn for good.
 */
export const HOLD_WAIT_MS = 4 * 60_000;

export { SIGN_IN_MARK };

// ── Whose lanes have a screen ──────────────────────────────────────────────────────────────────────────────────────────────────

let crewLane: (sid: string, lane: string) => Promise<boolean> = async () => false;
/** Set by app.ts: a crew mate's lane in the Crew room, a room or a thread (never a Code session, whose browser is as it was). */
export const setScreenLanes = (fn: ((sid: string, lane: string) => Promise<boolean>) | null): void => void (crewLane = fn ?? (async () => false));
export const screenLane = (sid: string, lane: string): Promise<boolean> => crewLane(sid, lane).catch(() => false);

// ── Before each action ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const words: Record<BrowserAction, string> = { open: "opening that page", read: "reading the page", click: "that click", type: "that typing", press: "that key", scroll: "that scroll", back: "going back", screenshot: "that picture", console: "reading the console" };

/**
 * Before a mate's action: on its way (null), or answered without it. A paused page or one the person has holds it until let go;
 * handed back meanwhile, the action isn't done (the page has moved under it) and the mate hears where the page is now. A sign-in it
 * asked for and the person hasn't answered: it hears to keep waiting. `prefix`: where the person left the page while the mate was
 * away from it, said once, before its next action's answer.
 */
export async function screenGate(sid: string, lane: string, action: BrowserAction, signal?: AbortSignal, wait = HOLD_WAIT_MS): Promise<{ answer?: BrowserAnswer; prefix?: string }> {
  const k = keyOf(sid, lane);
  const s = screens.get(k);
  if (!s) return {};
  if (s.signin && (s.signin.state === "asked" || s.signin.state === "open"))
    return { answer: { output: `Still waiting for the person to sign in to ${s.signin.host}. Friday sends you a message once they have, or if they skip it: until then do what you can without the page, or end your turn saying you're waiting.` } };
  if (s.hold) {
    const r = await new Promise<Release | "timeout" | "stopped">((resolve) => {
      const done = (x: Release | "timeout" | "stopped") => {
        clearTimeout(t);
        s.waiters.delete(done);
        signal?.removeEventListener("abort", stop);
        resolve(x);
      };
      const stop = () => done("stopped");
      const t = setTimeout(() => done("timeout"), wait);
      t.unref?.();
      s.waiters.add(done);
      if (signal?.aborted) return done("stopped");
      signal?.addEventListener("abort", stop, { once: true });
    });
    if (r === "stopped") return { answer: { output: typeof signal?.reason === "string" ? signal.reason : "Stopped.", isError: true } };
    if (r === "timeout") {
      s.owes = true;
      const who = s.hold?.by === "paused" ? "Your browsing is paused by the person" : "The person still has the page";
      return { answer: { output: `${who}, so ${words[action]} wasn't done. Friday sends you a message when you can carry on: until then do what you can without the page, or end your turn saying you're waiting.` } };
    }
    if (r.kind === "back") return { answer: { output: `${r.note} ${words[action].replace(/^./, (c) => c.toUpperCase())} wasn't done, since the page may have changed: read it again and carry on from there.` } };
    return {};
  }
  if (s.missed) {
    const prefix = s.missed;
    delete s.missed;
    return { prefix };
  }
  return {};
}

// ── The person's buttons ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Pause: the mate's next action waits, the page stays as it is. */
export function pauseScreen(sid: string, lane: string): void {
  const s = screenOf(sid, lane);
  if (s.hold?.by !== "person") s.hold = { by: "paused", at: Date.now() };
}

/** Take over: the page and the mouse are the person's; the mate's next action waits until it is handed back. */
export function takeScreen(sid: string, lane: string): void {
  screenOf(sid, lane).hold = { by: "person", at: Date.now() };
}

/** What a mate that was told to wait for a message is sent, in its lane, as a line from Friday. */
export interface ScreenTell {
  tell?: string;
}

/** Resume from Pause: the action waiting goes ahead, on the page as it was. */
export function resumeScreen(sid: string, lane: string): ScreenTell {
  const s = screens.get(keyOf(sid, lane));
  if (!s?.hold) return {};
  delete s.hold;
  const waiting = s.waiters.size;
  for (const w of [...s.waiters]) w({ kind: "resume" });
  if (waiting || !s.owes) return {};
  s.owes = false;
  return { tell: "[Friday] The person resumed your browsing: carry on with the page where you left it." };
}

/** Where the page is, said to the mate. */
const whereNow = (where: { url: string; title?: string } | null) => (where?.url ? `it's on ${where.url}${where.title ? ` (“${where.title}”)` : ""}` : "it's as they left it");

/**
 * Hand back: the mate carries on, told where the page is now. An action of its waiting hears it at once; a mate told to wait for a
 * message is sent one; otherwise it is said with its next action, so nothing posts into the chat that wasn't waited for. After a
 * sign-in it was opened for, it says so.
 */
export function handBack(sid: string, lane: string, where: { url: string; title?: string } | null): ScreenTell {
  const s = screens.get(keyOf(sid, lane));
  if (!s) return {};
  const signedIn = s.signin?.state === "open" ? s.signin.host : null;
  if (signedIn) s.signin!.state = "signed";
  const note = signedIn ? `The person signed in to ${signedIn} and handed the page back: ${whereNow(where)}.` : `The person had the page and handed it back: ${whereNow(where)}.`;
  const hadHold = !!s.hold;
  delete s.hold;
  if (s.waiters.size) {
    for (const w of [...s.waiters]) w({ kind: "back", note });
    return {};
  }
  if (s.owes || signedIn) {
    s.owes = false;
    return { tell: `[Friday] ${note} Read it and carry on${signedIn ? " with the step you needed the sign-in for" : ""}.` };
  }
  if (hadHold) s.missed = `(While you were off the page, the person used it. ${note.replace(/^The person had the page and handed it back: /, "Now ")})`;
  return {};
}

/** Open the sign-in: the person has the page to sign in on, the mate waits for Hand back. */
export function openSignIn(sid: string, lane: string): boolean {
  const s = screens.get(keyOf(sid, lane));
  if (!s?.signin || (s.signin.state !== "asked" && s.signin.state !== "open")) return false;
  s.signin.state = "open";
  s.hold = { by: "person", at: Date.now() };
  return true;
}

/** Skip this step: no sign-in, the mate carries on without that step. */
export function skipSignIn(sid: string, lane: string): ScreenTell {
  const s = screens.get(keyOf(sid, lane));
  if (!s?.signin || (s.signin.state !== "asked" && s.signin.state !== "open")) return {};
  const host = s.signin.host;
  s.signin.state = "skipped";
  delete s.hold;
  for (const w of [...s.waiters]) w({ kind: "resume" });
  s.owes = false;
  return { tell: `[Friday] The person skipped signing in to ${host}. Carry on without that step, and say in your answer what you couldn't do without it.` };
}

/** The screen of each mate in a session that has one, for its buttons and the chat's card. */
export function screensIn(sid: string): Record<string, ScreenView> {
  const out: Record<string, ScreenView> = {};
  for (const [k, s] of screens) {
    if (!k.startsWith(`${sid}|`)) continue;
    const lane = k.slice(sid.length + 1);
    const v: ScreenView = { ...(s.hold ? { hold: s.hold.by } : {}), ...(s.signin ? { signin: s.signin } : {}), ...(s.waiters.size ? { waiting: true } : {}) };
    if (Object.keys(v).length) out[lane] = v;
  }
  return out;
}

/** A mate gone from the session, or Friday's test between cases: its screen goes with it, an action waiting let go. */
export function forgetScreen(sid: string, lane?: string): void {
  for (const [k, s] of screens) {
    if (lane ? k !== keyOf(sid, lane) : !k.startsWith(`${sid}|`)) continue;
    delete s.hold;
    for (const w of [...s.waiters]) w({ kind: "resume" });
    screens.delete(k);
  }
}

// ── Sign-ins ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The host of an address, without www. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Where sites put their sign-in, by address: a path named so, or a host that is only that. */
const SIGN_IN_PATH = /(^|\/)(log-?in|sign-?in|signin|login|logon|auth(enticate|orize)?|sso|session(s\/new)?|oauth2?|account\/(login|signin)|i\/flow\/login|u\/login|identifier)(\/|$)/i;
const SIGN_IN_HOST = /^(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|login\.yahoo\.com|auth\.[\w.-]+|login\.[\w.-]+|signin\.[\w.-]+|sso\.[\w.-]+|id\.[\w.-]+)$/i;

/** A page that asks to sign in: by its address, or a password field showing on it. */
export function signInPage(url: string, password: boolean): boolean {
  if (password) return true;
  try {
    const u = new URL(url);
    return SIGN_IN_HOST.test(u.hostname) || SIGN_IN_PATH.test(u.pathname);
  } catch {
    return false;
  }
}

/** What the desktop app reads of a page before a mate types or clicks on it (desktop-browser.ts SIGNIN). */
export interface PageForSignIn {
  url: string;
  /** A password field showing anywhere on the page. */
  password: boolean;
  /** The element acted on is in a form with a password field. */
  inForm?: boolean;
  /** The element's own words. */
  label?: string;
  /** The element takes a secret itself (browser-driver.ts secretField). */
  secret?: boolean;
}

/**
 * Whether a mate's step on a page is it signing in, which only the person does: typing anything on a sign-in page, or pressing
 * what goes on with one (its form's buttons, or a button that says sign in, continue or next). Clicking away from it (a link home,
 * "continue without an account") goes ahead.
 */
export function signInStep(action: BrowserAction, page: PageForSignIn | null | undefined): boolean {
  if (!page) return false;
  if (page.secret) return true;
  if (!signInPage(page.url, page.password)) return false;
  if (action === "type") return true;
  if (action === "click" || action === "press") return !!page.inForm || /\b(sign|log)\s?-?in\b|^\s*(continue|next|submit|verify)\s*$/i.test(page.label ?? "");
  return false;
}

/** The mate's answer when a step needs the person signed in: the card in the chat asks them (SignInCard), the mate waits. */
export function askSignIn(sid: string, lane: string, url: string, now = Date.now()): BrowserAnswer {
  const s = screenOf(sid, lane);
  const host = hostOf(url);
  s.signin = { host, url, at: now, state: "asked" };
  s.owes = true;
  return {
    output: `${SIGN_IN_MARK} ${host}. This step needs the person signed in, and agents never sign in for them (never type a password or a code, nor try another way in). Friday has asked them in the chat: wait. You'll get a message once they've signed in (then carry on from the page) or skipped it (then carry on without this step). Until then do what you can without the page, or end your turn saying you're waiting on their sign-in.`,
  };
}

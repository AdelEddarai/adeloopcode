import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { AccountUsage } from "../runner/limits.js";
import type { AccountChoice } from "./AgentModelPicker.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import { Icon } from "./icons.js";
import { hostApi, type LocalTool } from "./local.js";
import { openOutside } from "./openOutside.js";
import type { Identity } from "./storage.js";
import { pickedNow } from "./gauge.js";
import { useToolLimits } from "./toolLimits.js";
import { MenuButton } from "./ui.js";
import { accountMeters, Meters } from "./tool-meters.js";

/**
 * A coding tool's accounts on the computer (Arun, 2026-10-24: "add support for multiple account support for the coding tools",
 * then "design this better"): two Claude Code logins, work and personal, or two Codex accounts.
 *
 * Under the tool, a small raised list: each account with who it is and how much of it is used, and where it stands in the
 * board's state colours (--st-*): the one a new agent starts on, one out of usage until it comes back, one waiting for its
 * sign-in. Its own actions sit on its own row, so nothing opens over the tool's name. Adding one is the list's last row: a name
 * picked from a few (or typed), one line on what happens next, and the tool's own sign-in in the browser.
 *
 * Friday never moves work to another account by itself (Arun, 2026-10-27: own-plan.ts, runner/runner.ts otherAccount): the
 * person picks which one new sessions use, here, and can pick another for any one session in the message box (Arun,
 * 2026-11-02: "we need to design the multiple account support better"). The list said a run "carries on as another by itself"
 * and offered "Most room", which opened the tool's own sign-in whatever was left on it.
 */

export const ACCOUNT_TOOLS: EngineTool[] = ["claude", "codex"];

type Row = NonNullable<LocalTool["accounts"]>[number];
type Login = { url?: string; opened?: boolean; command?: string };

/** The fullest window of an account, as a few words: "62% weekly". */
function tightest(u: AccountUsage | undefined): string {
  const w = u?.windows.filter((x) => x.usedPercent !== null).sort((a, b) => b.usedPercent! - a.usedPercent!)[0];
  return w ? `${Math.round(w.usedPercent!)}% ${(w.label ?? "").toLowerCase() || "used"}` : "";
}

const clock = (ms: number) => {
  const today = new Date(ms).toDateString() === new Date().toDateString();
  return new Date(ms).toLocaleString([], today ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
};

/**
 * Which account new sessions use, by tool: the person's pick, kept on the computer (runner/accounts.ts preferredAccount, Arun
 * 2026-11-26: "ensure it works properly"), so an automation, a Captain, a crew mate or the phone starts on it as the message box
 * does. It was kept in one browser's storage, which only that window's message box read. The tool's own sign-in until picked.
 */
const PREFER = (tool: EngineTool) => `mpa.account.default.${tool}`;
const legacyPick = (tool: EngineTool) => {
  try {
    return localStorage.getItem(PREFER(tool)) ?? "";
  } catch {
    return "";
  }
};
export function preferredAccount(tool: EngineTool, rows: Row[] | undefined): string {
  const signedIn = (id: string | undefined) => {
    const a = id ? rows?.find((x) => x.id === id) : undefined;
    return a && a.loggedIn !== false ? a.id : null;
  };
  const now = pickedNow.get(tool);
  if (now && rows?.some((x) => x.id === now)) return signedIn(now) ?? "default";
  // A runner from before kept no pick: this browser's own, as it was.
  const kept = rows?.some((x) => x.preferred) ? rows.find((x) => x.preferred)!.id : legacyPick(tool);
  return signedIn(kept) ?? "default";
}
/** Friday's other windows in this browser told of a pick at once, as the storage event used to tell them. */
// Only in a page: in Node (the unit tests import this file) an open channel kept the process from ever exiting, and the whole suite
// hung on every file that reached it (2026-11-26).
const told: BroadcastChannel | null = typeof window !== "undefined" && typeof document !== "undefined" && typeof BroadcastChannel === "function" ? new BroadcastChannel("friday-account-default") : null;
// Never what keeps a process running, where there is one (a test that sets up a window in Node).
(told as { unref?: () => void } | null)?.unref?.();
if (told)
  told.onmessage = (e: MessageEvent<{ tool?: EngineTool; id?: string }>) => {
    if (!e.data?.tool || !e.data.id) return;
    pickedNow.set(e.data.tool, e.data.id);
    dispatchEvent(new Event("friday-account-default"));
  };
async function setPreferred(identity: Identity, tool: EngineTool, id: string): Promise<void> {
  pickedNow.set(tool, id);
  dispatchEvent(new Event("friday-account-default"));
  told?.postMessage({ tool, id });
  await hostApi(identity, "/api/runner/accounts.prefer", { method: "POST", body: JSON.stringify({ tool, id }) });
  try {
    localStorage.removeItem(PREFER(tool));
  } catch {
    // Nothing kept here to clear.
  }
}
/** A pick this browser kept before the computer kept them: handed to the computer once, then forgotten here. */
function useCarryOverPick(identity: Identity, tool: EngineTool | undefined, rows: Row[] | undefined): void {
  const old = tool ? legacyPick(tool) : "";
  const there = rows?.find((x) => x.preferred)?.id;
  useEffect(() => {
    if (!tool || !old || !rows?.some((x) => x.preferred) || !rows.some((x) => x.id === old)) return;
    if (there === old) {
      try {
        localStorage.removeItem(PREFER(tool));
      } catch {
        // Nothing to clear.
      }
      return;
    }
    void setPreferred(identity, tool, old).catch(() => {});
  }, [tool, old, there]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** The preferred account, followed as it changes here or in another of the app's lists. */
export function usePreferredAccount(tool: EngineTool | null | undefined, rows: Row[] | undefined): string {
  const [n, setN] = useState(0);
  useEffect(() => {
    const again = () => setN((x) => x + 1);
    addEventListener("friday-account-default", again);
    addEventListener("storage", again);
    return () => (removeEventListener("friday-account-default", again), removeEventListener("storage", again));
  }, []);
  void n;
  return tool ? preferredAccount(tool, rows) : "default";
}


/**
 * The account new sessions start on, as the computer keeps it (or as picked here a moment ago): the truth, signed in or not, for
 * the lists that say which it is (Settings, the Usage page). preferredAccount, for the message box, goes on the tool's own sign-in
 * when the pick is signed out, and the box's pill says so; a list saying "New sessions" on Main while new sessions started on the
 * signed-out pick was the 2026-12-04 audit's B10.
 */
export function pickedAccount(tool: EngineTool, rows: Row[] | undefined): string {
  const now = pickedNow.get(tool);
  if (now && rows?.some((x) => x.id === now)) return now;
  return rows?.find((x) => x.preferred)?.id ?? (rows?.some((x) => x.id === legacyPick(tool)) ? legacyPick(tool) : "default");
}

/** Its usage for a tool, when the computer said. */
function useAccountUsage(identity: Identity, tool: EngineTool): AccountUsage[] | undefined {
  const limits = useToolLimits(identity);
  return limits && limits !== "none" ? limits.accounts?.[tool as "claude" | "codex"] : undefined;
}

/*
 * Sign-ins under way, for the whole page (the 2026-12-04 accounts audit): kept here rather than in one list's state, so a sign-in
 * started in the one-account row carries on in the account rows that replace it once there are two (B1: it vanished, and the new
 * account sat at "Signed out"), and shows the same in Settings, the Usage page and the connect dialog. Each is asked where it stands
 * (runner login.progress) every two seconds: signed in, failed with the tool's own reason, cancelled, or out of time.
 */
export type SignIn = { tool: EngineTool; id: string; login: Login | null; phase: "waiting" | "failed" | "expired"; reason?: string; at: number; identity: Identity; /** Signed in when it started (a "Sign in again"): only the tool's own answer ends it. */ wasIn: boolean };
const signIns = new Map<string, SignIn>();
const signInKey = (tool: EngineTool, id: string) => `${tool}:${id}`;
const signInListeners = new Set<() => void>();
let signInVersion = 0;
function setSignIn(tool: EngineTool, id: string, v: SignIn | null): void {
  if (v) signIns.set(signInKey(tool, id), v);
  else signIns.delete(signInKey(tool, id));
  signInVersion++;
  for (const f of signInListeners) f();
  pollSignIns();
}
/** A sign-in's whole wait, as long as the computer keeps the tool's sign-in open (terminal.ts LOGIN_TTL_MS). */
const SIGN_IN_TTL = 20 * 60_000;
let polling: ReturnType<typeof setInterval> | null = null;
/** Told when a sign-in ends signed in, so every list of accounts looks at the computer again. */
const ACCOUNTS_CHANGED = "friday-accounts-changed";
function pollSignIns(): void {
  const waiting = [...signIns.values()].filter((s) => s.phase === "waiting");
  if (!waiting.length) {
    if (polling) clearInterval(polling);
    polling = null;
    return;
  }
  if (polling || typeof window === "undefined") return;
  polling = setInterval(() => {
    for (const s of [...signIns.values()].filter((x) => x.phase === "waiting")) {
      if (Date.now() - s.at > SIGN_IN_TTL) {
        setSignIn(s.tool, s.id, { ...s, phase: "expired" });
        continue;
      }
      void hostApi<{ state: string; reason?: string }>(s.identity, "/api/runner/login.progress", { method: "POST", body: JSON.stringify({ tool: s.tool, ...(s.id === "default" ? {} : { account: s.id }) }) }).then(
        (p) => {
          if (signIns.get(signInKey(s.tool, s.id)) !== s) return;
          if (p.state === "done") (setSignIn(s.tool, s.id, null), dispatchEvent(new Event(ACCOUNTS_CHANGED)));
          else if (p.state === "failed") setSignIn(s.tool, s.id, { ...s, phase: "failed", reason: p.reason || "The sign-in didn't finish." });
          else if (p.state === "expired") setSignIn(s.tool, s.id, { ...s, phase: "expired" });
          else if (p.state === "cancelled") setSignIn(s.tool, s.id, null);
          // "none": a sign-in in a terminal window, which only the tool's own answer ends (useAccountActions); "waiting": on.
          else dispatchEvent(new Event(ACCOUNTS_CHANGED));
        },
        () => {},
      );
    }
  }, 2000);
}
/** The sign-ins under way for a tool, followed as they change. */
export function useSignIns(tool: EngineTool | undefined): Map<string, SignIn> {
  useSyncExternalStore(
    (f) => (signInListeners.add(f), () => void signInListeners.delete(f)),
    () => signInVersion,
    () => signInVersion,
  );
  return new Map([...signIns.values()].filter((s) => s.tool === tool).map((s) => [s.id, s]));
}

/**
 * Where an account stands, in a word for its badge and a line for what to do, from the most pressing down: a sign-in under way, one
 * that failed or ran out of time, signed out, a second sign-in of the same login, out of usage, ready.
 */
export type Standing = { kind: "signing" | "failed" | "expired" | "off" | "same" | "out" | "ok"; badge: string; tone: "neutral" | "info" | "success" | "warning" | "danger"; note: string };
export function standingOf(a: Row, s: SignIn | undefined, toolName: string, now = Date.now()): Standing {
  if (s?.phase === "waiting") return { kind: "signing", badge: "Signing in…", tone: "info", note: s.login?.url ? "Finish in the page that opened" : s.login?.command && !s.login.opened ? "Run the sign-in on this computer" : "Finish in the window that opened" };
  if (s?.phase === "failed") return { kind: "failed", badge: "Sign-in failed", tone: "danger", note: s.reason || "The sign-in didn't finish." };
  if (s?.phase === "expired") return { kind: "expired", badge: "Timed out", tone: "warning", note: "Not finished in time." };
  if (a.loggedIn === false) return a.email ? { kind: "off", badge: "Signed out", tone: "warning", note: "Its sign-in expired." } : { kind: "off", badge: "Not signed in", tone: "neutral", note: "Sign in to use it." };
  if (a.sameAs) return { kind: "same", badge: `Same as ${a.sameAs}`, tone: "warning", note: "One login, one limit." };
  if (a.out && !(a.outUntil && a.outUntil <= now)) return { kind: "out", badge: a.outUntil ? `Back ${clock(a.outUntil)}` : "Out of usage", tone: "warning", note: "" };
  return { kind: "ok", badge: "", tone: "success", note: "" };
}

/** How it reads in the one-line list: its state's colour and words. */
function standing(a: Row): { tone: "done" | "queued" | "blocked" | "quiet"; text: string } {
  if (a.out) return { tone: "queued", text: a.outUntil ? `Back ${clock(a.outUntil)}` : "Out of usage" };
  if (a.loggedIn === false) return { tone: "queued", text: "Signed out" };
  return { tone: "done", text: "Ready" };
}

const SUGGESTED = ["Work", "Personal", "Side project", "Team"];

/**
 * Naming a new account and signing in to it: a few names to pick from (the first free one already picked, so the button is
 * ready), a field for another, and one line on what happens next. A name another account has is refused here, before the
 * computer is asked (two called Work can't be told apart), and the computer refuses it too.
 */
export function AddAccount({ identity, tool, taken, onAdded, onCancel, row = false }: { identity: Identity; tool: EngineTool; taken: string[]; onAdded: (id: string, login: Login | null, error?: string) => void; onCancel: () => void; /** As a row of the account rows (Settings), not a card of its own. */ row?: boolean }) {
  const free = SUGGESTED.filter((s) => !taken.some((t) => t.toLowerCase() === s.toLowerCase()));
  const [label, setLabel] = useState(free[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const name = ENGINE_NAMES[tool];
  const clash = taken.find((t) => t.trim().toLowerCase() === label.trim().toLowerCase());
  const add = async () => {
    if (!label.trim() || busy || clash) return;
    setBusy(true);
    setErr("");
    try {
      const r = await hostApi<{ account: { id: string }; login: Login | null; loginError?: string }>(identity, "/api/runner/accounts.add", { method: "POST", body: JSON.stringify({ tool, label: label.trim() }) });
      onAdded(r.account.id, r.login, r.loginError);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  // One line: its name, ready typed (a suggestion, selected so typing replaces it), and Sign in; under it, in one quiet line, what
  // happens and whose it may be (Arun, 2026-11-05: the card had a title, a labelled field with a name menu and two notes).
  return (
    <form
      className={`acct-add${row ? " acct-add-row" : ""}`}
      aria-label={`Add a ${name} account`}
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <div className="acct-add-line">
        <input
          className="acct-add-name"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          value={label}
          maxLength={40}
          placeholder="Work, Personal…"
          aria-label={`Name for the new ${name} account`}
          aria-invalid={clash ? true : undefined}
          onChange={(e) => (setLabel(e.target.value), setErr(""))}
          onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), onCancel())}
        />
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary small acct-add-go" disabled={!label.trim() || busy || !!clash} aria-label={`Sign in to the new ${name} account`}>
          {busy ? <span className="spinner tiny" aria-hidden /> : null}
          {busy ? "Starting…" : "Sign in"}
        </button>
      </div>
      {/* A seat is one person's (Arun, 2026-11-02: "we should have these guardrails in place btw … for friday team"): Anthropic's
          Team seats are "assigned to one named individual, and only that person may use it", and OpenAI's business seats the same. */}
      {clash ? (
        <p role="alert" className="acct-add-note bad">
          You already have an account called {clash}.
        </p>
      ) : err ? (
        <p role="alert" className="acct-add-note bad">
          {err}
        </p>
      ) : (
        <p className="acct-add-note">Signs in through your browser. Your own accounts only.</p>
      )}
    </form>
  );
}

/**
 * A sign-in under way or over, on its account's row: where to finish it, with a way back to its page and Cancel; failed, the
 * tool's own reason and Try again; out of time, Try again. One line, its words cut short rather than wrapped.
 */
export function SignInLine({ s, name, onCancel, onRetry }: { s: SignIn; name: string; onCancel: () => void; onRetry: () => void }) {
  if (s.phase !== "waiting")
    return (
      <p className="acct-pending bad" role="alert">
        <span className="acct-pending-text" title={s.reason}>
          {s.phase === "failed" ? `Sign-in failed: ${s.reason || "it didn't finish."}` : "The sign-in page wasn't finished in time."}
        </span>
        <button type="button" className="link-btn" onClick={onRetry}>
          Try again
        </button>
      </p>
    );
  return (
    <p className="acct-pending" role="status">
      <span className="spinner tiny" aria-hidden />
      <span className="acct-pending-text">{s.login?.url ? `Finish signing in to ${name} in the page that opened.` : s.login?.command && !s.login.opened ? <>Run this on the computer: <code>{s.login.command}</code></> : `Finish signing in to ${name} in the window that opened.`}</span>
      {s.login?.url && (
        <button type="button" className="link-btn" onClick={() => openOutside(s.login!.url!)}>
          Open it again
        </button>
      )}
      <button type="button" className="link-btn" onClick={onCancel}>
        Cancel
      </button>
    </p>
  );
}

/**
 * A tool's accounts and what can be done to each, for every list of them (the computer's tool list, Settings' account rows, the
 * Usage page's accounts): which one new sessions use, adding one and signing in to it, signing in again or out, renaming and
 * removing, and the menu of all that for a row.
 */
export function useAccountActions(identity: Identity, tool: LocalTool, onChanged: () => void) {
  const rows: Row[] = tool.accounts?.length ? tool.accounts : [{ id: "default", label: "Main", loggedIn: tool.loggedIn, ...(tool.email ? { email: tool.email } : {}) }];
  useCarryOverPick(identity, tool.tool, tool.accounts);
  usePreferredAccount(tool.tool, rows);
  const pickId = pickedAccount(tool.tool, rows);
  const preferred = pickId;
  const signing = useSignIns(tool.tool);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  /** The row the error is about, said there rather than under the list (Arun, 2026-12-07); "" for one about none. */
  const [errOn, setErrOn] = useState("");
  const name = ENGINE_NAMES[tool.tool];
  const pick = rows.find((a) => a.id === pickId) ?? rows[0]!;
  const many = rows.length > 1;
  // Every list looks again when a sign-in ends (the page-wide poll), and every few seconds while one waits.
  const look = useRef(onChanged);
  look.current = onChanged;
  useEffect(() => {
    const again = () => look.current();
    addEventListener(ACCOUNTS_CHANGED, again);
    return () => removeEventListener(ACCOUNTS_CHANGED, again);
  }, []);
  // A sign-in in a terminal window (nothing for the computer to follow): over once the tool says it's signed in.
  const waitingKey = [...signing.values()].filter((s) => s.phase === "waiting").map((s) => s.id).join(",");
  useEffect(() => {
    for (const s of signing.values()) if (s.phase === "waiting" && !s.wasIn && rows.find((a) => a.id === s.id)?.loggedIn === true) setSignIn(tool.tool, s.id, null);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!waitingKey) return;
    const every = setInterval(() => look.current(), 3000);
    return () => clearInterval(every);
  }, [waitingKey]);

  const call = async <T,>(id: string, path: string, body: Record<string, unknown>, after?: (r: T) => void) => {
    setBusy(id);
    setErr("");
    try {
      const r = await hostApi<T>(identity, path, { method: "POST", body: JSON.stringify({ tool: tool.tool, ...body }) });
      setConfirm("");
      after?.(r);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
      setErrOn(id);
    } finally {
      setBusy("");
    }
  };
  /** A sign-in started, or its failure said on its row: either way the row, not a line under the list, says how it went. */
  const started = (id: string, login: Login | null, error?: string) => {
    const was = rows.find((a) => a.id === id)?.loggedIn === true;
    setSignIn(tool.tool, id, error || !login ? { tool: tool.tool, id, login: null, phase: "failed", reason: error || "The sign-in didn't start.", at: Date.now(), identity, wasIn: was } : { tool: tool.tool, id, login, phase: "waiting", at: Date.now(), identity, wasIn: was });
  };
  const signIn = async (id: string) => {
    setBusy(id);
    setErr("");
    try {
      started(id, await hostApi<Login>(identity, "/api/runner/login", { method: "POST", body: JSON.stringify({ tool: tool.tool, ...(id === "default" ? {} : { account: id }) }) }));
    } catch (e) {
      started(id, null, (e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const cancelSignIn = (id: string) => {
    setSignIn(tool.tool, id, null);
    void hostApi(identity, "/api/runner/login.cancel", { method: "POST", body: JSON.stringify({ tool: tool.tool, ...(id === "default" ? {} : { account: id }) }) }).catch(() => {});
    onChanged();
  };
  const signOut = (id: string) => call(id, "/api/runner/logout", id === "default" ? {} : { account: id });
  const remove = (id: string) =>
    call<{ preferred?: string }>(id, "/api/runner/accounts.remove", { id }, (r) => {
      setSignIn(tool.tool, id, null);
      // The one new sessions used is gone: the computer said which they use now (accounts.ts afterRemoving).
      if (pickedNow.get(tool.tool) === id || pickId === id) {
        pickedNow.set(tool.tool, r.preferred ?? "default");
        dispatchEvent(new Event("friday-account-default"));
      }
    });
  const prefer = (id: string) => {
    setErr("");
    void setPreferred(identity, tool.tool, id).then(onChanged, (e: Error) => (pickedNow.delete(tool.tool), setErr(e.message), setErrOn(id), dispatchEvent(new Event("friday-account-default"))));
  };
  const rename = (id: string, label: string) => {
    const l = label.trim();
    setRenaming(null);
    if (l && l !== rows.find((a) => a.id === id)?.label) void call(id, "/api/runner/accounts.rename", { id, label: l });
  };
  const menu = (a: Row) => () => [
    { heading: a.email ? `${a.label} · ${a.email}` : a.label },
    many && { label: "Use for new sessions", checked: a.id === pick.id, disabled: a.loggedIn === false, sub: a.loggedIn === false ? "Sign in to it first" : undefined, onSelect: () => prefer(a.id) },
    many && { label: "Rename", icon: "pencil" as const, onSelect: () => setRenaming({ id: a.id, label: a.label }) },
    !many && { label: `Add a second ${name} account`, icon: "plus" as const, onSelect: () => setAdding(true) },
    signing.get(a.id)?.phase === "waiting"
      ? { label: "Cancel the sign-in", icon: "x" as const, onSelect: () => cancelSignIn(a.id) }
      : a.loggedIn !== false && { label: "Sign in again", icon: "refresh" as const, sub: "To switch it to another login", onSelect: () => void signIn(a.id) },
    a.id === "default" ? a.loggedIn !== false && { label: `Sign out of ${name}`, icon: "logout" as const, onSelect: () => setConfirm(a.id) } : { label: "Remove", icon: "trash" as const, sub: "From this computer: its conversations stay", danger: true, onSelect: () => setConfirm(a.id) },
  ];
  const onAdded = (id: string, login: Login | null, error?: string) => {
    setAdding(false);
    started(id, login, error);
    onChanged();
  };
  return { rows, preferred, pick, many, name, adding, setAdding, signing, confirm, setConfirm, renaming, setRenaming, busy, err, errOn, signIn, cancelSignIn, signOut, remove, rename, menu, prefer, onAdded };
}

/** "Signs Work out and takes it off this computer", with Keep and the act itself: the same in every list. */
function ConfirmLine({ a, name, busy, onKeep, onGo }: { a: Row; name: string; busy: boolean; onKeep: () => void; onGo: () => void }) {
  return (
    <p className="acct-confirm" role="alert">
      <span className="acct-confirm-text">{a.id === "default" ? `Signs ${name} out on this computer, for everything that uses it, not just Friday.` : `Signs ${a.label} out and takes it off this computer. Its conversations stay.`}</span>
      <span className="acct-confirm-acts">
        <button type="button" className="btn ghost small" onClick={onKeep}>
          Keep
        </button>
        <button type="button" className="btn destructive small" disabled={busy} onClick={onGo}>
          {busy ? <span className="spinner tiny" aria-hidden /> : null}
          {a.id === "default" ? "Sign out" : "Remove"}
        </button>
      </span>
    </p>
  );
}

export function AccountList({ identity, tool, onChanged, state }: { identity: Identity; tool: LocalTool; onChanged: () => void; /** The tool's "Signed in", said after "+ Account" and before its ⋯, so it lines up with the other tools' (Arun, 2026-11-19). */ state?: ReactNode }) {
  const usage = useAccountUsage(identity, tool.tool);
  const { rows, pick, many, name, adding, setAdding, signing, confirm, setConfirm, renaming, setRenaming, busy, err, signIn, cancelSignIn, signOut, remove, rename, menu, onAdded } = useAccountActions(identity, tool, onChanged);
  if (!ACCOUNT_TOOLS.includes(tool.tool) || !tool.path) return null;
  /** Where it stands, as one quiet word on its line: Back 3 PM, Signed out, or how much of its fullest window is used. */
  const status = (a: Row) => {
    const st = standing(a);
    if (st.text !== "Ready") return <span className={`acct-st st-${st.tone}`}>{st.text}</span>;
    const t = tightest(usage?.find((x) => x.id === a.id));
    return t ? <span className="acct-st">{t}</span> : null;
  };
  const confirmLine = (a: Row) => <ConfirmLine a={a} name={name} busy={busy === a.id} onKeep={() => setConfirm("")} onGo={() => void (a.id === "default" ? signOut(a.id) : remove(a.id))} />;
  const line = (id: string) => {
    const s = signing.get(id);
    return s ? <SignInLine s={s} name={name} onCancel={() => cancelSignIn(id)} onRetry={() => void signIn(id)} /> : null;
  };
  // A sign-in for an account that isn't listed yet (just added, before the computer's next look): said under the tool all the same.
  const loose = [...signing.values()].filter((s) => !many || !rows.some((a) => a.id === s.id));

  /*
   * In the tool's row, as its other rows have their actions: "+ Account", quiet, and with one account its ⋯ (Arun, 2026-11-05:
   * "redesign this better for adding multiple accounts"). With more than one, each is a line under the tool, flat, as a session is
   * in the sidebar (Dass: state before chrome): its initial, its name, Default on the one new sessions use, and where it stands in
   * one quiet word; its ⋯ shows on pointing at it.
   */
  return (
    <>
      {(!adding || state) && (
        <span className="acct-tool-acts">
          {!adding && (
            <button type="button" className="acct-add-btn" title={`Add ${many ? "another" : "a second"} ${name} account: a sign-in of its own, kept apart`} onClick={() => setAdding(true)}>
              <Icon name="plus" size={12} />
              Account
            </button>
          )}
          {state}
          {!adding && !many && <MenuButton className="icon-btn tiny acct-menu" label={`${name}: more`} icon="more" end compact width={260} items={() => menu(rows[0]!)().filter(Boolean) as never} />}
        </span>
      )}
      {(many || adding || loose.length > 0 || confirm || err) && (
        <div className="acct">
          {many && (
            <ul className="acct-lines" aria-label={`${name} accounts`}>
              {rows.map((a, i) => {
                const u = usage?.find((x) => x.id === a.id);
                const s = signing.get(a.id);
                return (
                  <li key={a.id} className={`acct-line${a.id === pick.id ? " pick" : ""}${confirm === a.id ? " confirming" : ""}`}>
                    <span className={`acct-mark${a.loggedIn === false || a.out ? " dim" : ""}`} data-i={i % 4} aria-hidden>
                      {a.label.trim()[0]?.toUpperCase() ?? "?"}
                    </span>
                    {renaming?.id === a.id ? (
                      <input
                        className="acct-rename"
                        autoFocus
                        value={renaming.label}
                        maxLength={40}
                        aria-label={`New name for ${a.label}`}
                        onChange={(e) => setRenaming({ id: a.id, label: e.target.value })}
                        onBlur={() => rename(a.id, renaming.label)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.preventDefault(), rename(a.id, renaming.label));
                          if (e.key === "Escape") (e.preventDefault(), setRenaming(null));
                        }}
                      />
                    ) : (
                      <span className="acct-label" title={[a.email ?? u?.email, u?.plan].filter(Boolean).join(" · ") || undefined}>
                        {a.label}
                        {/* Who it is, said, not only in a tooltip (Arun, 2026-11-26: "show the email for the accounts as well"). */}
                        {(a.email ?? u?.email) && <span className="acct-mail">{a.email ?? u?.email}</span>}
                      </span>
                    )}
                    {a.id === pick.id && <span className="acct-default" title="New sessions use this account">Default</span>}
                    <span className="acct-end">
                      {s ? null : status(a)}
                      {a.loggedIn === false && !s ? (
                        <button type="button" className="btn primary small" disabled={busy === a.id} onClick={() => void signIn(a.id)}>
                          Sign in
                        </button>
                      ) : null}
                      <MenuButton className="icon-btn tiny acct-menu" label={`${a.label}: more`} icon="more" end compact width={260} items={() => menu(a)().filter(Boolean) as never} />
                    </span>
                    {line(a.id)}
                    {confirm === a.id && confirmLine(a)}
                  </li>
                );
              })}
            </ul>
          )}
          {loose.map((s) => (
            <SignInLine key={s.id} s={s} name={name} onCancel={() => cancelSignIn(s.id)} onRetry={() => void signIn(s.id)} />
          ))}
          {!many && confirm && confirmLine(rows[0]!)}
          {adding && <AddAccount identity={identity} tool={tool.tool} taken={rows.map((a) => a.label)} onCancel={() => setAdding(false)} onAdded={onAdded} />}
          {err && <p role="alert" className="error small">{err}</p>}
        </div>
      )}
    </>
  );
}

/**
 * Settings › Coding tools, a tool with several accounts (design A, Arun 2026-12-02; compact rows, 2026-12-04): each account a row with
 * who it is (its email, its name and plan beside), its limits, a badge for where it stands, one action and its menu. The one action
 * is the one the row needs: Sign in, Cancel a sign-in under way, Try again after one failed, "Use for new" on a ready one, and the
 * one new sessions use marked. "Add a … account" is the card's last row, the adding form in its place.
 */
export function AccountRows({ identity, tool, onChanged }: { identity: Identity; tool: LocalTool; onChanged: () => void }) {
  const usage = useAccountUsage(identity, tool.tool);
  const { rows, pick, name, adding, setAdding, signing, confirm, setConfirm, renaming, setRenaming, busy, err, signIn, cancelSignIn, signOut, remove, rename, menu, prefer, onAdded } = useAccountActions(identity, tool, onChanged);
  return (
    <div className="cdt-accts">
      <ul aria-label={`${name} accounts`}>
        {rows.map((a) => {
          const u = usage?.find((x) => x.id === a.id);
          const email = a.email ?? (a.loggedIn !== false ? u?.email : undefined) ?? "";
          const s = signing.get(a.id);
          const st = standingOf(a, s, name);
          const ready = st.kind === "ok" || st.kind === "out";
          const isPick = a.id === pick.id;
          return (
            <li key={a.id} className={`cdt-acct st-${st.kind}${isPick ? " pick" : ""}`} aria-label={`${a.label} account`}>
              <span className="cdt-acct-row">
                {renaming?.id === a.id ? (
                  <input
                    className="acct-rename"
                    autoFocus
                    value={renaming.label}
                    maxLength={40}
                    aria-label={`New name for ${a.label}`}
                    onChange={(e) => setRenaming({ id: a.id, label: e.target.value })}
                    onBlur={() => rename(a.id, renaming.label)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.preventDefault(), rename(a.id, renaming.label));
                      if (e.key === "Escape") (e.preventDefault(), setRenaming(null));
                    }}
                  />
                ) : (
                  <span className="cdt-who" title={[email, a.label, ready ? u?.plan : ""].filter(Boolean).join(" · ")}>
                    <b>{email || a.label}</b>
                    <span className="cdt-who-sub">{[email ? a.label : "", ready ? u?.plan : ""].filter(Boolean).join(" · ")}</span>
                    {/* The design's status pill (cdt-pill, tool-meters.css): this file is in the first load, so not affectUI's Badge. */}
                    {st.badge && (
                      <span className={`cdt-pill cdt-acct-badge t-${st.tone}`}>
                        {st.kind === "signing" && <span className="spinner tiny" aria-hidden />}
                        {st.badge}
                      </span>
                    )}
                    {isPick && !ready && (
                      <span className="cdt-pill cdt-acct-badge t-neutral" title="New sessions start on this account">
                        New sessions
                      </span>
                    )}
                  </span>
                )}
                {/* Its limits once it's ready; else what to do, in one line cut short (its whole reason on hover). */}
                {ready ? (
                  <Meters list={accountMeters(u)} none="Usage not read yet" />
                ) : (
                  <span className="cdt-acct-note" title={st.note}>
                    <span>{st.note}</span>
                    {st.kind === "signing" && s?.login?.url && (
                      <button type="button" className="link-btn" onClick={() => openOutside(s.login!.url!)}>
                        Open again
                      </button>
                    )}
                  </span>
                )}
                <span className="cdt-acct-end">
                  {st.kind === "signing" ? (
                    <button type="button" className="btn ghost small" onClick={() => cancelSignIn(a.id)}>
                      Cancel
                    </button>
                  ) : st.kind === "failed" || st.kind === "expired" ? (
                    <button type="button" className="btn small" disabled={busy === a.id} onClick={() => void signIn(a.id)}>
                      Try again
                    </button>
                  ) : st.kind === "off" || st.kind === "same" ? (
                    <button type="button" className="btn small" disabled={busy === a.id} onClick={() => void signIn(a.id)}>
                      {busy === a.id ? <span className="spinner tiny" aria-hidden /> : null}
                      {st.kind === "same" || a.email ? "Sign in again" : "Sign in"}
                    </button>
                  ) : isPick ? (
                    <span className="cdt-pill new cdt-acct-new" title="New sessions start on this account">
                      New sessions
                    </span>
                  ) : (
                    <button type="button" className="btn ghost small" onClick={() => prefer(a.id)} title="New sessions start on this account from now on. Sessions already running stay where they are.">
                      Use for new
                    </button>
                  )}
                </span>
                <MenuButton className="icon-btn tiny acct-menu" label={`${a.label}: more`} icon="more" end compact width={260} items={() => menu(a)().filter(Boolean) as never} />
              </span>
              {confirm === a.id && <ConfirmLine a={a} name={name} busy={busy === a.id} onKeep={() => setConfirm("")} onGo={() => void (a.id === "default" ? signOut(a.id) : remove(a.id))} />}
            </li>
          );
        })}
      </ul>
      {adding ? (
        <AddAccount row identity={identity} tool={tool.tool} taken={rows.map((a) => a.label)} onCancel={() => setAdding(false)} onAdded={onAdded} />
      ) : (
        <button type="button" className="cdt-add" onClick={() => setAdding(true)}>
          <Icon name="plus" size={13} />
          Add a {name} account
        </button>
      )}
      {err && (
        <p role="alert" className="error small cdt-accts-err">
          {err}
        </p>
      )}
    </div>
  );
}

/** How many of a tool's accounts need the person (signed out, a sign-in failed, the same login twice), for its folded row. */
export function accountsNeedingYou(rows: Row[] | undefined, signing: Map<string, SignIn>): number {
  return (rows ?? []).filter((a) => {
    const s = signing.get(a.id);
    return s ? s.phase !== "waiting" : a.loggedIn === false || !!a.sameAs;
  }).length;
}

/**
 * Which account an agent runs as, in the connect dialog: a chip each, with how much of it is used, the one new sessions use
 * picked until another is; and the same "Add account" as the computer's list.
 */
export function AccountPicker({ identity, tool, value, onChange, onChanged }: { identity: Identity; tool: LocalTool; value: string; onChange: (id: string) => void; onChanged: () => void }) {
  const usage = useAccountUsage(identity, tool.tool);
  const accounts = tool.accounts ?? [];
  const preferred = usePreferredAccount(tool.tool, accounts);
  const current = value || preferred;
  const a = useAccountActions(identity, tool, onChanged);
  if (!ACCOUNT_TOOLS.includes(tool.tool) || !tool.path) return null;
  return (
    <div className="acct acct-pick">
      {accounts.length > 1 && (
        <div className="acct-chips" role="radiogroup" aria-label={`${ENGINE_NAMES[tool.tool]} account`}>
          {accounts.map((x) => {
            const st = x.out ? { tone: "queued", text: x.outUntil ? `back ${clock(x.outUntil)}` : "out" } : x.loggedIn === false ? { tone: "queued", text: "signed out" } : { tone: "quiet", text: tightest(usage?.find((y) => y.id === x.id)) };
            return (
              <button
                key={x.id}
                type="button"
                role="radio"
                aria-checked={current === x.id}
                disabled={x.loggedIn === false}
                className={`acct-chip ${current === x.id ? "on" : ""}`}
                title={x.email ?? usage?.find((y) => y.id === x.id)?.email ?? x.label}
                onClick={() => onChange(x.id)}
              >
                {x.label}
                {st.text && <span className={`acct-chip-note st-${st.tone}`}>{st.text}</span>}
              </button>
            );
          })}
        </div>
      )}
      {accounts.length > 1 &&
        (() => {
          const x = accounts.find((y) => y.id === current);
          const email = x?.email ?? usage?.find((y) => y.id === current)?.email;
          return email ? <p className="acct-who">Signed in as {email}</p> : null;
        })()}
      {[...a.signing.values()].map((s) => (
        <SignInLine key={s.id} s={s} name={a.name} onCancel={() => a.cancelSignIn(s.id)} onRetry={() => void a.signIn(s.id)} />
      ))}
      {a.adding ? (
        <AddAccount
          identity={identity}
          tool={tool.tool}
          taken={accounts.length ? accounts.map((x) => x.label) : ["Main"]}
          onCancel={() => a.setAdding(false)}
          onAdded={(id, login, error) => {
            a.onAdded(id, login, error);
            if (!error) onChange(id);
          }}
        />
      ) : (
        <button type="button" className="acct-more" onClick={() => a.setAdding(true)}>
          <Icon name="plus" size={13} />
          Add {accounts.length > 1 ? "another" : "a second"} {ENGINE_NAMES[tool.tool]} account
        </button>
      )}
      {accounts.length > 1 && <p className="acct-foot">It stays on this one: Friday never switches accounts by itself.</p>}
    </div>
  );
}


/** The same choice as a pill in the composer, beside the agent and its model: the one new sessions use, until another is picked. */
/**
 * A tool's accounts as the agent picker's Account row lists them (AgentModelPicker, design D, Arun 2026-11-05): each with how much
 * of it is used, or until when it's out, the one new sessions use marked. Null for a tool with one account here.
 */
export function useAccountChoice(identity: Identity, tool: LocalTool | undefined, value: string, onChange: (id: string) => void, o: { disabled?: string; running?: boolean } = {}): AccountChoice | null {
  const usage = useAccountUsage(identity, tool?.tool ?? "claude");
  const accounts = tool?.accounts ?? [];
  const preferred = usePreferredAccount(tool?.tool, accounts);
  if (!tool || accounts.length < 2) return null;
  const current = value || preferred;
  return {
    now: current,
    set: onChange,
    ...(o.disabled ? { disabled: o.disabled } : {}),
    ...(o.running ? { note: "It carries on the same conversation there." } : {}),
    rows: accounts.map((a) => {
      const u = usage?.find((x) => x.id === a.id);
      const out = (a.out && !(a.outUntil && a.outUntil <= Date.now())) || (u?.out && !(u.outUntil && u.outUntil <= Date.now()));
      const until = a.outUntil ?? u?.outUntil;
      const w = u?.windows.filter((x) => x.usedPercent !== null).sort((x, y) => y.usedPercent! - x.usedPercent!)[0];
      return {
        id: a.id,
        label: a.label,
        ...(a.id === preferred ? { main: true } : {}),
        ...((a.email ?? u?.email) ? { email: (a.email ?? u?.email)! } : {}),
        ...(out ? { out: true, note: until ? `Out until ${clock(until)}` : "Out of usage" } : a.loggedIn === false ? { off: true, note: "Signed out" } : w ? { used: w.usedPercent! / 100, note: `${Math.round(w.usedPercent!)}% ${(w.label ?? "").toLowerCase()}`.trim(), ...(w.resetsAt ? { resets: w.resetsAt } : {}), ...(w.label ? { window: w.label.toLowerCase() } : {}) } : {}),
        ...(u?.plan ? { plan: u.plan } : {}),
      };
    }),
  };
}

export function AccountPill({ identity, tool, value, onChange, disabled, running = false }: { identity: Identity; tool: LocalTool; value: string; onChange: (id: string) => void; /** Why it can't be changed now, said on the pill. */ disabled?: string; /** On an agent already at work: picking another moves it there, its conversation with it. */ running?: boolean }) {
  const usage = useAccountUsage(identity, tool.tool);
  const accounts = tool.accounts ?? [];
  const preferred = usePreferredAccount(tool.tool, accounts);
  const current = value || preferred;
  const now = accounts.find((a) => a.id === current);
  // Not now (mid-run, or moving): the same pill, still, saying why.
  if (disabled)
    return (
      <button type="button" className={`menu-pill agent-pill account-pill${now?.out ? " out" : ""}`} aria-label={`${ENGINE_NAMES[tool.tool]} account`} title={disabled} disabled>
        <span>{now?.label ?? "Main"}</span>
        <Icon name="chevronDown" size={13} className="menu-pill-caret" />
      </button>
    );
  return (
    <MenuButton
      className={`agent-pill account-pill${now?.out ? " out" : ""}`}
      label={`${ENGINE_NAMES[tool.tool]} account`}
      text={now?.label ?? "Main"}
      width={300}
      above
      items={() => [
        { heading: running ? `Move ${ENGINE_NAMES[tool.tool]} to another account` : `${ENGINE_NAMES[tool.tool]} account for this session` },
        ...accounts.map((a) => {
          const u = usage?.find((x) => x.id === a.id);
          // Out as either reading says: the computer's look and its limits are read apart, and either can be the newer.
          const out = (a.out && !(a.outUntil && a.outUntil <= Date.now())) || (u?.out && !(u.outUntil && u.outUntil <= Date.now()));
          const until = a.outUntil ?? u?.outUntil;
          const note = out ? `Out of usage${until ? ` until ${clock(until)}` : ""}` : a.loggedIn === false ? "Signed out: sign in from your computer's tools" : tightest(u);
          return { label: a.label, hint: a.id === preferred ? "Default" : undefined, sub: [a.email ?? u?.email, note].filter(Boolean).join(" · ") || undefined, checked: current === a.id, disabled: a.loggedIn === false, onSelect: () => onChange(a.id) };
        }),
        ...(running ? [{ heading: "It carries on the same conversation there." }] : []),
      ]}
    />
  );
}

/** Out of usage now, as this computer last said: until its time, and one whose time has passed is back. */
const outNow = (a: Row, now = Date.now()) => !!a.out && !(a.outUntil && a.outUntil <= now);

/**
 * The account to offer an agent that ran out on `current`: the next one after it, in turn, that is signed in and isn't out
 * itself, as runner/accounts.ts nextAccount picks it for the run's own message. Only ever offered: the person presses it.
 */
export function nextFreeAccount(rows: Row[] | undefined, current: string, now = Date.now()): Row | null {
  if (!rows || rows.length < 2) return null;
  const at = rows.findIndex((a) => a.id === current);
  const order = [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))];
  return order.find((a) => a.id !== current && a.loggedIn !== false && !outNow(a, now)) ?? null;
}

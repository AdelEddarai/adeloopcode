import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConnectionView } from "../runner/connections.js";
import { APP_ASKED, findApp, LEVEL_LABEL, within, type AppLevel, type MateApp, type MateApps } from "../mate-apps.js";
import type { SessionEvent, ToolCall } from "../types.js";
import { MAIN_LANE } from "../types.js";
import { api } from "./api.js";
import { hostApi } from "./local.js";
import { MCP_CATALOG, type CatalogEntry } from "./mcp-catalog.js";
import { NOT_HERE_YET, OwnMark, ServiceMark } from "./mcp-directory.js";
import type { Identity } from "./storage.js";
import { mateOn, refreshTeam, toolName, useTeamNow } from "./Teammates.js";
import type { TeammateView } from "../teammates.js";
import { MenuButton, Segmented } from "./ui.js";
import "./mcp-servers.css";
import "./mate-apps.css";

/**
 * The apps a crew mate gets, at Read, Draft or Act (Arun, 2026-11-30; the crew-powers mock's frame 3, "Apps, per mate";
 * mate-apps.ts): a page of its settings panel listing every app connected on this computer, the ones it has with their level and
 * where it may use them, the rest Off; and the card a mate's request_app puts in its chat, "Give Ivy Google Calendar?".
 */

type List = { servers: ConnectionView[] };

/** The apps connected on this computer, read from its runner (runner/connections.ts), and read again on coming back to the window. */
function useConnected(identity: Identity): ConnectionView[] | null {
  const [list, setList] = useState<ConnectionView[] | null>(null);
  const load = useCallback(() => void hostApi<List>(identity, "/api/runner/connections").then((l) => setList(l.servers), () => setList((x) => x ?? [])), [identity]);
  useEffect(() => {
    load();
    const again = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);
  return list;
}

const entryOf = (c: Pick<ConnectionView, "catalog">): CatalogEntry | undefined => (c.catalog ? MCP_CATALOG.find((e) => e.id === c.catalog) : undefined);
/** What the person calls it: its directory entry's name, or the name it was added under. */
export const appName = (c: Pick<ConnectionView, "catalog" | "name">) => entryOf(c)?.name ?? c.name;
const catalogName = (id: string) => MCP_CATALOG.find((e) => e.id === id)?.name;

function Mark({ c, size = 28 }: { c: ConnectionView; size?: number }) {
  const e = entryOf(c);
  return e ? <ServiceMark entry={e} size={Math.round(size * 0.57)} tile={size} /> : <OwnMark server={c} tile={size} />;
}

/** The coding tools held to Read and Draft tool by tool (connections.ts): the rest get all of an app's tools once given it. */
const BY_TOOL = new Set(["claude", "codex", "friday"]);

const SHORT: Record<AppLevel, string> = { read: "Reads only", draft: "Reads, drafts; you send", act: "Does it all; asks before it sends" };

/** Opens the MCP servers page, where apps are connected, from wherever this is (App.tsx reads the address on popstate). */
const openServers = () => {
  history.pushState(null, "", "/?view=mcp");
  dispatchEvent(new PopStateEvent("popstate"));
};

const save = (identity: Identity, m: TeammateView, apps: MateApps | null) =>
  api(identity, `/api/teammates/${m.id}`, { method: "PATCH", body: JSON.stringify({ apps }), headers: { "Content-Type": "application/json" } }).then(() => refreshTeam(identity));

/** The settings row's words: "3 apps", "All apps", "None". */
export function appsNow(m: Pick<TeammateView, "apps">): string {
  if (!m.apps) return "All apps";
  const n = Object.keys(m.apps).length;
  return n ? `${n} ${n === 1 ? "app" : "apps"}` : "None";
}

/** The Apps page of a crew mate's settings panel. */
export function MateAppsPage({ identity, lane, onDecisions }: { identity: Identity; lane: string; onDecisions?: () => void }) {
  useTeamNow();
  const m = mateOn(lane);
  const connected = useConnected(identity);
  const [err, setErr] = useState("");
  const [scoping, setScoping] = useState<string | null>(null);
  if (!m) return null;
  const on = (connected ?? []).filter((c) => c.enabled);
  const apps = m.apps;
  const keep = (next: MateApps | null) => (setErr(""), void save(identity, m, next).catch((e: Error) => setErr(e.message || "That didn't save. Try again.")));
  const set = (id: string, a: MateApp | null) => {
    const next = { ...(apps ?? {}) };
    if (a) next[id] = a;
    else delete next[id];
    keep(next);
  };
  const given = apps ? on.filter((c) => apps[c.id]) : [];
  const rest = apps ? on.filter((c) => !apps[c.id]) : [];
  // Gone from this computer, or turned off on the MCP servers page, since it was given: said, so it can be taken away.
  const offHere = apps ? Object.keys(apps).filter((id) => !on.some((c) => c.id === id)).map((id) => (connected ?? []).find((c) => c.id === id)).filter((c): c is ConnectionView => !!c) : [];
  const tiles = MCP_CATALOG.filter((e) => !NOT_HERE_YET.has(e.id) && !(connected ?? []).some((c) => c.catalog === e.id));
  const pick = ["linear", "figma", "google-drive", "notion", "github", "slack", "sentry"].flatMap((id) => tiles.find((e) => e.id === id) ?? []).slice(0, 3);
  const row = (c: ConnectionView, a: MateApp | undefined, off?: boolean): ReactNode => {
    const fresh = a?.at && Date.now() - a.at < 10 * 60_000;
    return (
      <li key={c.id} className="mapps-row" data-off={a ? undefined : ""}>
        <Mark c={c} />
        <span className="mapps-what">
          <b>{appName(c)}</b>
          <span className="mapps-sub">{off ? "Turned off on this computer" : !a ? `Connected, not given to ${m.name}` : a.scope ? a.scope : fresh ? "Allowed just now" : SHORT[a.level]}</span>
        </span>
        {a ? (
          <>
            <Segmented<AppLevel> className="mapps-seg" value={a.level} options={[["read", "Read"], ["draft", "Draft"], ["act", "Act"]]} onChange={(level) => set(c.id, { ...a, level })} />
            <MenuButton
              label={`More for ${appName(c)}`}
              className="mapps-more"
              items={() => [
                { label: a.scope ? "Change where" : "Only some of it…", sub: "Channels, repos, a workspace: told to it, not enforced", icon: "pencil", onSelect: () => setScoping(c.id) },
                { label: `Take ${appName(c)} away`, icon: "x", danger: true, onSelect: () => set(c.id, null) },
              ]}
            />
          </>
        ) : (
          <Segmented<"off" | AppLevel> className="mapps-seg" value="off" options={[["off", "Off"], ["read", "Read"]]} onChange={(level) => level !== "off" && set(c.id, { level, at: Date.now() })} />
        )}
        {scoping === c.id && a && <ScopeField name={appName(c)} start={a.scope ?? ""} onDone={(scope) => (setScoping(null), scope !== (a.scope ?? "") && set(c.id, { ...a, ...(scope ? { scope } : { scope: undefined }) }))} />}
      </li>
    );
  };
  return (
    <div className="mapps">
      {!apps ? (
        <div className="mapps-all">
          <p>
            <b>{m.name} has every app on this computer, as before.</b> Choose which it gets, and how far it may go with each.
          </p>
          <button type="button" className="mapps-btn" disabled={!connected} onClick={() => keep(Object.fromEntries(on.map((c) => [c.id, { level: "act" as const }])))}>
            Choose
          </button>
        </div>
      ) : null}
      {connected === null ? null : apps ? (
        <section className="mapps-group" aria-label={`${m.name} can use`}>
          <h3 className="mapps-h">{m.name} can use</h3>
          {given.length + rest.length + offHere.length ? (
            <ul className="mapps-rows">
              {given.map((c) => row(c, apps[c.id]))}
              {offHere.map((c) => row(c, apps[c.id], true))}
              {rest.map((c) => row(c, undefined))}
            </ul>
          ) : (
            <p className="mapps-empty">No apps are connected on this computer yet. Connect one below, then give it to {m.name}.</p>
          )}
        </section>
      ) : (
        <ul className="mapps-rows" aria-label="Apps on this computer">
          {on.map((c) => (
            <li key={c.id} className="mapps-row">
              <Mark c={c} />
              <span className="mapps-what">
                <b>{appName(c)}</b>
                <span className="mapps-sub">All of it</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mapps-err">{err}</p>}
      <p className="mapps-note">
        <b>Read</b> only looks. <b>Draft</b> also prepares things for you to send. <b>Act</b> means it may do it itself, but speaking for you, shipping and spending still ask first unless you've trusted {m.name} with that in{" "}
        {onDecisions ? (
          <button type="button" className="mapps-link" onClick={onDecisions}>
            Decisions
          </button>
        ) : (
          <b>Decisions</b>
        )}
        .
      </p>
      {!BY_TOOL.has(m.tool) && apps && <p className="mapps-note">{toolName(m.tool)} can't be held to Read or Draft tool by tool: given an app, it sees all of that app's tools, and is told its level.</p>}
      <section className="mapps-group" aria-label="Connect more">
        <div className="mapps-h-row">
          <h3 className="mapps-h">Connect more</h3>
          <button type="button" className="mapps-link mapps-count" onClick={openServers}>
            {MCP_CATALOG.length - NOT_HERE_YET.size} in the directory
          </button>
        </div>
        <div className="mapps-tiles">
          {pick.map((e) => (
            <button key={e.id} type="button" className="mapps-tile" onClick={openServers}>
              <ServiceMark entry={e} size={14} tile={24} />
              <span>{e.name}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Where a mate may use an app, as a note to it ("#launch, #crew only"): kept on Enter or leaving the field, Escape leaves it. */
function ScopeField({ name, start, onDone }: { name: string; start: string; onDone: (scope: string) => void }) {
  const [v, setV] = useState(start);
  return (
    <label className="mapps-scope">
      <span>Only some of {name}: told to it, not enforced by the app</span>
      <input
        autoFocus
        value={v}
        maxLength={120}
        placeholder="#launch, #crew only"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onDone(v.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
          if (e.key === "Escape") onDone(start);
        }}
      />
    </label>
  );
}

// ── The card in the chat ────────────────────────────────────────────

type Asked = { id: string; app: string; level: AppLevel; why: string };

/** request_app calls in a reply that were shown to the person (the answer said so: mate-apps.ts APP_ASKED). */
export function appAsksIn(calls: readonly ToolCall[], output: (id: string) => string | undefined): Asked[] {
  return calls.flatMap((c) => {
    if (!/(^|__)request_app$/.test(c.name) || !output(c.id)?.startsWith(APP_ASKED)) return [];
    try {
      const a = JSON.parse(c.arguments || "{}") as Record<string, unknown>;
      const level = (["read", "draft", "act"] as const).find((l) => l === a.level) ?? "read";
      return [{ id: c.id, app: String(a.app ?? ""), level, why: typeof a.why === "string" ? a.why : "" }];
    } catch {
      return [];
    }
  });
}

/**
 * A mate asking for an app (agent-mesh.ts request_app): the app, a segmented Read / Draft / Act set to what it asked, what that
 * level lets it do, and Not now / Allow. Allow gives the app to this mate only and tells it; either answer is its next message,
 * and the card then says how it was answered.
 */
export function AppAskCards({ identity, events, lane, calls, output, after, send }: { identity: Identity; events: readonly SessionEvent[]; lane: string; calls: readonly ToolCall[]; output: (id: string) => string | undefined; /** The seq of the reply that asked: a word from the person after it answered. */ after: number; send: (text: string) => Promise<unknown> }) {
  const asks = appAsksIn(calls, output);
  const connected = useConnected(identity);
  useTeamNow();
  const m = mateOn(lane);
  const answered = useMemo(() => events.some((e) => e.seq > after && (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.actor.kind === "human"), [events, events.length, after, lane]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!m || !connected || !asks.length) return null;
  return (
    <div className="maa-cards">
      {asks.slice(-2).map((a) => {
        const c = findApp(
          connected.filter((x) => x.enabled),
          a.app,
          catalogName,
        );
        return c ? <AppAskCard key={a.id} identity={identity} m={m} c={c} ask={a} answered={answered} send={send} /> : null;
      })}
    </div>
  );
}

function AppAskCard({ identity, m, c, ask, answered, send }: { identity: Identity; m: TeammateView; c: ConnectionView; ask: Asked; answered: boolean; send: (text: string) => Promise<unknown> }) {
  const [level, setLevel] = useState<AppLevel>(ask.level);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const name = appName(c);
  const has = m.apps?.[c.id];
  const given = !!has && within(ask.level, has.level);
  const allow = async () => {
    setBusy(true);
    setErr("");
    try {
      await save(identity, m, { ...(m.apps ?? {}), [c.id]: { ...(has ?? {}), level, at: Date.now() } });
      await send(`Yes: you have ${name} at ${LEVEL_LABEL[level]} now, from your next turn. Carry on.`);
    } catch (e) {
      setErr((e as Error).message || "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const no = async () => {
    setBusy(true);
    await send(`Not now: no ${name} for this. Carry on without it, or tell me what you'd need it for.`).catch(() => {});
    setBusy(false);
  };
  const done = answered || given;
  return (
    <section className="maa" aria-label={`Give ${m.name} ${name}?`} data-done={done ? "" : undefined}>
      <header className="maa-head">
        <Mark c={c} size={22} />
        <b>{done ? (has ? `${m.name} has ${name}` : `${name} not given`) : `Give ${m.name} ${name}?`}</b>
        <span className="maa-where">{done && has ? LEVEL_LABEL[has.level] : "Connected on this computer"}</span>
      </header>
      {!done && (
        <>
          {ask.why && <p className="maa-why">{ask.why}</p>}
          <div className="maa-level">
            <Segmented<AppLevel> className="mapps-seg" value={level} options={[["read", "Read"], ["draft", "Draft"], ["act", "Act"]]} onChange={setLevel} />
            <span>
              {LEVEL_LABEL[level]}: {level === "read" ? `${m.name} can look things up, and changes nothing` : level === "draft" ? `${m.name} can look and prepare things, and you send them` : `${m.name} can do it all, asking you before it speaks for you, ships or spends`}
            </span>
          </div>
          <footer className="maa-foot">
            <span>Only {m.name}. Other mates keep what they have.</span>
            <button type="button" className="maa-btn" disabled={busy} onClick={() => void no()}>
              Not now
            </button>
            <button type="button" className="maa-btn primary" disabled={busy} onClick={() => void allow()}>
              Allow
            </button>
          </footer>
          {err && <p className="maa-err">{err}</p>}
        </>
      )}
    </section>
  );
}

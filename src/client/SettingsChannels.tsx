import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Note, SettingsRow } from "@/components/dass";
import { Button, Input } from "./settings-kit.js";
import { api } from "./api.js";
import { LinearMark, SlackMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import type { Identity } from "./storage.js";
import { MenuButton, Picker, SkeletonRows, Switch, relTime } from "./ui.js";
import { SetDialog, SetRow, Status } from "./settings/kit.js";

/**
 * Settings › Connections › Slack and Linear (spec 08): one row each, its mark, whether it's connected and its one action (the
 * Settings redesign, Arun 2026-12-04). Connect opens the setup in a dialog (what it does, the steps, the fields); connected, the
 * row says the workspace, Manage opens who you are there and where each channel's or team's work goes, and its menu has
 * Disconnect. Linear is one
 * button when the build has Friday's own Linear app (builtin-apps.ts), with an app of your own as the way round it. Everything
 * secret stays on this computer (channels/config.ts); the page only hears what to show.
 */

type SlackStatus = { connected: boolean; state: "off" | "connecting" | "on"; team?: string; me: { id: string; name: string } | null; dms: boolean; error?: string; channels?: { id: string; folder: string; name?: string }[]; viaFriday?: boolean; addable: boolean; adding?: boolean };
type LinearStatus = { connected: boolean; clientId?: string; org?: string; urlKey?: string; app?: string; me: { id: string; name: string } | null; error?: string; teams?: { id: string; folder: string; name?: string }[]; builtIn: boolean; usingBuiltIn?: boolean; checkedAt?: number; webhook?: { url: string; live: boolean } };
type Person = { id: string; name: string; email?: string };

const CALLBACK = "http://localhost:47841/linear/callback";
const NEW_APP = "https://linear.app/settings/api/applications/new";

const H = { "x-friday-local": "1" };
const open = (url: string) => (window.fridayDesktop?.openExternal ? void window.fridayDesktop.openExternal(url) : void window.open(url, "_blank", "noopener"));
const pickFolder = () => (window as { fridayDesktop?: { pickFolder?: () => Promise<string | null> } }).fridayDesktop?.pickFolder?.() ?? Promise.resolve(null);
const short = (folder: string) => folder.replace(/^\/(Users|home)\/[^/]+/, "~");
const base = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** A value to paste somewhere else, with a copy button. */
function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <SettingsRow label={label}>
      <div className="flex min-w-0 items-center gap-2">
        <code className="min-w-0 max-w-[300px] truncate rounded-md border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[12px]">{value}</code>
        <Button variant="ghost" size="sm" aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1400)))}>
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </Button>
      </div>
    </SettingsRow>
  );
}

/** What an integration does, three short lines with a tick each, under its head while it isn't connected. */
function Does({ items }: { items: string[] }) {
  return (
    <ul className="set-does set-card2">
      {items.map((t) => (
        <li key={t}>
          <Icon name="check" size={14} />
          {t}
        </li>
      ))}
    </ul>
  );
}

/** A POST to one of the integration routes, with its busy flag and error. */
function usePost(identity: Identity) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const post = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setErr("");
    try {
      return await api<Record<string, unknown>>(identity, path, { method: "POST", headers: H, body: JSON.stringify(body) });
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, post, setErr };
}

function usePeople(identity: Identity, path: string, on: boolean) {
  const [people, setPeople] = useState<Person[] | null>(null);
  useEffect(() => {
    if (!on) return;
    api<{ people: Person[] }>(identity, path, { headers: H })
      .then((r) => setPeople(r.people))
      .catch(() => setPeople([]));
  }, [on]);
  return people;
}

export function ChannelsSection({ identity }: { identity: Identity }) {
  const [linear, setLinear] = useState<LinearStatus | null>(null);
  const [slack, setSlack] = useState<SlackStatus | null>(null);
  const [newApp, setNewApp] = useState("");
  const [failed, setFailed] = useState("");
  const load = () =>
    api<{ linear: LinearStatus; slack: SlackStatus; slackNewApp: string }>(identity, "/api/channels", { headers: H })
      .then((r) => (setLinear(r.linear), setSlack(r.slack), setNewApp(r.slackNewApp), setFailed("")))
      .catch((e: Error) => setFailed(e.message));
  useEffect(() => {
    void load();
  }, []);
  // Slack's connection comes up a moment after connecting, and Add to Slack waits for Slack's Allow: read again meanwhile.
  useEffect(() => {
    if ((slack?.connected && slack.state !== "on") || slack?.adding) {
      const t = setTimeout(() => void load(), 1500);
      return () => clearTimeout(t);
    }
  }, [slack?.connected, slack?.state, slack?.adding, slack]);
  if (failed && !linear) return <Note ok={false}>{failed}</Note>;
  if (!linear || !slack) return <SkeletonRows rows={2} />;
  // Two rows of Connections' card, under GitHub and Chrome.
  return (
    <>
      <SlackRow identity={identity} status={slack} newApp={newApp} onChange={setSlack} />
      <LinearRow identity={identity} status={linear} onChange={setLinear} reload={load} />
    </>
  );
}

/** What both say about where they run, under each one's setup and settings. */
const BOTH = "Both work while Friday is open on this computer. Tokens stay here, and only your own asks start work straight away: anyone else's waits for you to send it on.";

// ── Linear ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

function LinearRow({ identity, status, onChange, reload }: { identity: Identity; status: LinearStatus; onChange: (s: LinearStatus) => void; reload: () => Promise<unknown> }) {
  const [clientId, setClientId] = useState(status.usingBuiltIn ? "" : (status.clientId ?? ""));
  const [secret, setSecret] = useState("");
  const [own, setOwn] = useState(!status.builtIn);
  const [waiting, setWaiting] = useState(false);
  /** The dialog: Connect's setup while not connected, Manage's settings once it is. */
  const [shown, setShown] = useState(false);
  const { busy, err, post } = usePost(identity);
  const people = usePeople(identity, "/api/channels/linear/people", status.connected);
  const got = (r: Record<string, unknown> | null) => r?.linear && onChange(r.linear as LinearStatus);

  // Waiting on Install in Linear: read again until it's connected, or for two minutes.
  useEffect(() => {
    if (!waiting) return;
    const until = Date.now() + 120_000;
    const t = setInterval(() => (Date.now() > until ? setWaiting(false) : void reload()), 2000);
    return () => clearInterval(t);
  }, [waiting]);
  useEffect(() => {
    if (status.connected) setWaiting(false);
  }, [status.connected]);

  const connect = async (body: Record<string, unknown>) => {
    const r = await post("/api/channels/linear/connect", body);
    if (r?.url) {
      open(String(r.url));
      setWaiting(true);
    }
  };
  const mark = (
    <span className="set-brand">
      <LinearMark size={18} />
    </span>
  );

  if (!status.connected) {
    return (
      <>
        <SetRow label="Linear" setting="linear" icon={mark}>
          <Status tone={waiting ? "warn" : "neutral"}>{waiting ? "Waiting for Linear" : "Not connected"}</Status>
          <Button variant="outline" size="sm" onClick={() => setShown(true)}>
            Connect
          </Button>
        </SetRow>
        <SetDialog open={shown} onOpenChange={setShown} title="Connect Linear" sub="Assign issues to Friday, or mention it. The work runs here, on your coding tools.">
        <Does items={["Friday shows up in Linear as a teammate you can assign or @mention", "Its steps, plan, questions and pull request show on the issue as it works", "The issue moves to In Progress; reply on it to steer, or stop it from Linear"]} />
        <div className="set-card2">
        {status.builtIn && !own && (
          <SettingsRow label="Friday's Linear app" hint="One button: Linear asks a workspace admin to install it.">
            <Button size="sm" disabled={busy} onClick={() => void connect({})}>
              {waiting ? "Waiting…" : "Connect Linear"}
            </Button>
          </SettingsRow>
        )}
        {waiting && <SettingsRow label="Finish in your browser" hint="Press Install on Linear's page. A workspace admin has to. This updates by itself once you have." />}
        {status.builtIn && !own && (
          <SettingsRow label="Use your own Linear app" hint="For a workspace that only allows its own apps.">
            <Button variant="ghost" size="sm" onClick={() => setOwn(true)}>
              Set it up
            </Button>
          </SettingsRow>
        )}
        {own && (
          <>
            <SettingsRow label="1. Create an app in Linear" hint={status.webhook ? "Name it Friday and paste the callback URL below. Turn on Webhooks, paste the webhook URL and tick Agent session events: Linear shows Friday's live work on an issue only then." : "Name it Friday and paste the callback URL below."}>
              <Button size="sm" variant="secondary" onClick={() => open(NEW_APP)}>
                Open Linear
              </Button>
            </SettingsRow>
            <CopyValue label="Callback URL" value={CALLBACK} />
            {status.webhook && <CopyValue label="Webhook URL" value={status.webhook.url} />}
            <SettingsRow label="2. Paste its client ID, and install" hint="From the app's page in Linear. The client secret is optional." htmlFor="linear-client-id" stack onSubmit={() => void connect({ clientId: clientId.trim(), ...(secret.trim() ? { clientSecret: secret.trim() } : {}) })}>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="linear-client-id" aria-label="Client ID" placeholder="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} className="h-8 w-[240px]" spellCheck={false} autoComplete="off" />
                <Input type="password" aria-label="Client secret (optional)" placeholder="Client secret (optional)" value={secret} onChange={(e) => setSecret(e.target.value)} className="h-8 w-[200px]" autoComplete="off" />
                <Button size="sm" type="submit" disabled={busy || clientId.trim().length < 8}>
                  {waiting ? "Waiting…" : "Install in Linear"}
                </Button>
              </div>
            </SettingsRow>
            {status.builtIn && (
              <SettingsRow label="Or use Friday's app" hint="One button, nothing to paste.">
                <Button variant="ghost" size="sm" onClick={() => setOwn(false)}>
                  Back
                </Button>
              </SettingsRow>
            )}
          </>
        )}
        {(err || status.error) && (
          <SettingsRow label="Didn't connect">
            <Note ok={false}>{err || status.error}</Note>
          </SettingsRow>
        )}
        </div>
        <p className="set-dialog-foot">{BOTH}</p>
        </SetDialog>
      </>
    );
  }

  const healthy = !status.error;
  const line = (
    <>
      In {status.org} as “{status.app}”{status.checkedAt ? <> · checked {relTime(status.checkedAt)}</> : null}
    </>
  );
  return (
    <>
      <SetRow label="Linear" setting="linear" icon={mark} meta={status.org}>
        <Status tone={healthy ? "ok" : "bad"}>{healthy ? "Connected" : "Needs attention"}</Status>
        <Button variant="outline" size="sm" onClick={() => setShown(true)}>
          Manage
        </Button>
        <MenuButton
          label="Linear: more"
          end
          compact
          items={() => [
            ...(status.urlKey ? [{ label: "Open Linear", icon: "external" as const, onSelect: () => open(`https://linear.app/${status.urlKey}`) }] : []),
            { label: "Disconnect", icon: "logout", danger: true, onSelect: () => void post("/api/channels/linear/disconnect", {}).then(got) },
          ]}
        />
      </SetRow>
      <SetDialog open={shown} onOpenChange={setShown} title="Linear" sub={line}>
      <div className="set-card2">
      {status.error && (
        <SettingsRow label="Problem" hint={status.error}>
          {/signed .* out/i.test(status.error) && (
            <Button size="sm" onClick={() => void connect(status.usingBuiltIn ? {} : { clientId: status.clientId })}>
              Connect again
            </Button>
          )}
        </SettingsRow>
      )}
      <SettingsRow label="You in Linear" hint={status.me ? "Your asks start straight away. Anyone else's wait for you to send them on from the thread." : "Pick yourself, so your asks start straight away. Until you do, every ask waits for you in Friday."}>
        <Picker
          label="You in Linear"
          className="int-pick"
          value={status.me?.id ?? ""}
          placeholder={people ? "Choose yourself" : "Loading…"}
          options={(people ?? []).map((p) => ({ value: p.id, label: p.name, ...(p.email ? { sub: p.email } : {}) }))}
          disabled={!people}
          onChange={(id) => {
            const p = people?.find((x) => x.id === id);
            if (p) void post("/api/channels/linear", { me: { id: p.id, name: p.name } }).then(got);
          }}
        />
      </SettingsRow>
      {status.webhook && (
        <SettingsRow label="Webhook" hint={status.webhook.live ? "Linear wakes Friday the moment an issue is handed to it. Your app's webhook needs this URL with Agent session events ticked." : "Friday reads Linear every few seconds. For Linear to show its live work on issues, give your app this webhook URL with Agent session events ticked."}>
          <Status tone={status.webhook.live ? "ok" : "neutral"}>{status.webhook.live ? "Listening" : "Not reached yet"}</Status>
        </SettingsRow>
      )}
      {status.webhook && <CopyValue label="Webhook URL" value={status.webhook.url} />}
      <LinearTeams identity={identity} onChange={onChange} />
      {err && (
        <SettingsRow label="Didn't save">
          <Note ok={false}>{err}</Note>
        </SettingsRow>
      )}
      </div>
      <p className="set-dialog-foot">{BOTH}</p>
      </SetDialog>
    </>
  );
}

/** Each Linear team and the project its issues are worked in, picked here up front, or asked on its first issue. */
function LinearTeams({ identity, onChange }: { identity: Identity; onChange: (s: LinearStatus) => void }) {
  const [teams, setTeams] = useState<{ id: string; key: string; name: string; folder: string | null }[] | null>(null);
  const [projects, setProjects] = useState<string[]>([]);
  const { busy, post } = usePost(identity);
  const load = () =>
    Promise.all([api<{ teams: NonNullable<typeof teams> }>(identity, "/api/channels/linear/teams", { headers: H }), api<{ projects: { folder: string }[] }>(identity, "/api/channels/linear/projects", { headers: H })])
      .then(([t, p]) => (setTeams(t.teams), setProjects(p.projects.map((x) => x.folder))))
      .catch(() => setTeams([]));
  useEffect(() => {
    void load();
  }, []);
  if (!teams) return <SettingsRow label="Projects" hint="Reading your teams…" />;
  // The desktop app's folder dialog; in a browser tab there's none, and the projects worked in lately are the choices.
  const canPick = !!(window as { fridayDesktop?: { pickFolder?: unknown } }).fridayDesktop?.pickFolder;
  if (!teams.length) return null;
  const set = async (t: { id: string; name: string }, folder: string | null) => {
    const r = await post("/api/channels/linear", { team: { id: t.id, folder, name: t.name } });
    if (r?.linear) onChange(r.linear as LinearStatus);
    await load();
  };
  return (
    <>
      {teams.map((t) => {
        // This team's folder, the other teams' and the projects worked in lately, each once.
        const choices = [...new Set([...(t.folder ? [t.folder] : []), ...teams.map((x) => x.folder).filter((f): f is string => !!f), ...projects])];
        return (
          <SettingsRow key={t.id} label={<>{t.name} <span className="font-normal text-[var(--text-muted)]">{t.key}</span></>} hint={t.folder ? `Its issues are worked in ${short(t.folder)}.` : "Its first issue asks which project it's in."}>
            <Picker
              label={`${t.name}'s project`}
              className="int-pick"
              value={t.folder ?? ""}
              placeholder="Ask on the first issue"
              disabled={busy}
              heading="Where its issues are worked"
              options={[...choices.map((f) => ({ value: f, label: base(f), sub: short(f) })), ...(canPick ? [{ value: "__pick", label: "Choose a folder…" }] : []), ...(t.folder ? [{ value: "__ask", label: "Ask on the first issue" }] : [])]}
              onChange={(v) => {
                if (v === "__ask") return void set(t, null);
                if (v === "__pick") return void pickFolder().then((f) => void (f && set(t, f)));
                void set(t, v);
              }}
            />
          </SettingsRow>
        );
      })}
    </>
  );
}

// ── Slack ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function SlackRow({ identity, status, newApp, onChange }: { identity: Identity; status: SlackStatus; newApp: string; onChange: (s: SlackStatus) => void }) {
  const [bot, setBot] = useState("");
  const [appToken, setAppToken] = useState("");
  /** The bot token, checked (spec 11): which workspace, and the app's own App-Level Tokens page. */
  const [checked, setChecked] = useState<{ team: string; tokenPage: string } | null>(null);
  const [said, setSaid] = useState("");
  /** The way round Add to Slack, a Slack app of one's own, shown. */
  const [own, setOwn] = useState(false);
  /** The dialog: Connect's setup while not connected, Manage's settings once it is. */
  const [shown, setShown] = useState(false);
  const { busy, err, post } = usePost(identity);
  const people = usePeople(identity, "/api/channels/slack/people", status.connected);
  const got = (r: Record<string, unknown> | null) => r?.slack && onChange(r.slack as SlackStatus);
  const mark = (
    <span className="set-brand">
      <SlackMark size={18} />
    </span>
  );

  if (!status.connected) {
    const ownApp = (
      <>
        <SettingsRow label="1. Create Friday in Slack" hint="Slack's form opens with everything filled in. Pick your workspace, press Create, then Install to Workspace.">
          <Button size="sm" variant="secondary" disabled={!newApp} onClick={() => open(newApp)}>
            Open Slack
          </Button>
        </SettingsRow>
        <SettingsRow
          label="2. Paste the bot token"
          hint={checked ? <>Checked: Friday is in {checked.team}.</> : "Under OAuth & Permissions on the app's page, after installing. It starts with xoxb-."}
          stack
          onSubmit={() =>
            void post("/api/channels/slack/check-bot", { bot }).then((r) => {
              if (r && typeof r.tokenPage === "string") setChecked({ team: String(r.team), tokenPage: r.tokenPage });
            })
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input type="password" aria-label="Bot token" placeholder="xoxb-…" value={bot} onChange={(e) => (setBot(e.target.value), setChecked(null))} className="h-8 w-[260px] max-sm:w-full" autoComplete="off" />
            <Button size="sm" type="submit" variant={checked ? "ghost" : "default"} disabled={busy || !bot.trim() || !!checked}>
              {checked && <CheckIcon className="size-3.5" />}
              {checked ? "Checked" : busy ? "Checking…" : "Check"}
            </Button>
          </div>
          {err && !checked && (own || !status.addable) && <Note ok={false}>{err}</Note>}
        </SettingsRow>
        <SettingsRow
          label="3. Make the app token and paste it"
          hint={checked ? <>On the page that opens: Generate Token and Scopes, add <code className="text-[12px]">connections:write</code>, Generate. It starts with xapp-.</> : "After the bot token, Friday opens the right page for this."}
          stack
          onSubmit={() => void post("/api/channels/slack/connect", { bot, app: appToken }).then(got)}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" disabled={!checked} onClick={() => checked && open(checked.tokenPage)}>
              Open the token page
            </Button>
            <Input type="password" aria-label="App-level token" placeholder="xapp-…" value={appToken} onChange={(e) => setAppToken(e.target.value)} className="h-8 w-[220px] max-sm:w-full" autoComplete="off" disabled={!checked} />
            <Button size="sm" type="submit" disabled={busy || !checked || !appToken.trim()}>
              {busy && checked ? "Connecting…" : "Connect"}
            </Button>
          </div>
          {err && checked && <Note ok={false}>{err}</Note>}
        </SettingsRow>
      </>
    );
    return (
      <>
        <SetRow label="Slack" setting="slack" icon={mark}>
          <Status tone={status.adding ? "warn" : "neutral"}>{status.adding ? "Waiting for Slack" : "Not connected"}</Status>
          <Button variant="outline" size="sm" onClick={() => setShown(true)}>
            Connect
          </Button>
        </SetRow>
        <SetDialog open={shown} onOpenChange={setShown} title="Connect Slack" sub="Mention Friday in a channel or DM it, and your coding tools and crew take it on, here.">
        <Does items={["A live card per task: every agent, its step, Stop", "Questions, approvals, proof and tests in the thread", "A result card: Open PR, Merge, Test it, Follow up"]} />
        <div className="set-card2">
        {status.addable && (
          <SettingsRow label={status.adding ? "Press Allow in Slack" : "Add to Slack"} hint={status.adding ? "Slack opened in your browser. Pick the workspace and press Allow; this page updates by itself." : "Add to Slack opens Slack, you press Allow, and that's it. Slack's messages for Friday pass through Friday's relay on their way to this computer."}>
            {err && !own ? <Note ok={false}>{err}</Note> : null}
            <Button size="sm" disabled={busy} onClick={() => void post("/api/channels/slack/add", {}).then((r) => r && typeof r.url === "string" && (open(r.url), onChange({ ...status, adding: true })))}>
              {status.adding ? "Open Slack again" : busy && !own ? "Opening Slack…" : "Add to Slack"}
            </Button>
          </SettingsRow>
        )}
        <SettingsRow label={status.addable ? "Or use a Slack app of your own" : "Use a Slack app of your own"} hint="Nothing goes through Friday: you make the app from Friday's filled-in form and paste its two tokens. About two minutes.">
          {status.addable && (
            <Button size="sm" variant="ghost" aria-expanded={own} onClick={() => setOwn(!own)}>
              {own ? "Hide" : "Set up"}
            </Button>
          )}
        </SettingsRow>
        {(own || !status.addable) && ownApp}
        </div>
        <p className="set-dialog-foot">{BOTH}</p>
        </SetDialog>
      </>
    );
  }

  const state = status.state === "on" ? ({ tone: "live", text: "Connected" } as const) : status.state === "connecting" ? ({ tone: "needs", text: "Connecting" } as const) : ({ tone: "danger", text: "Disconnected" } as const);
  return (
    <>
      <SetRow label="Slack" setting="slack" icon={mark} meta={status.state === "on" ? status.team : undefined}>
        <Status tone={state.tone === "live" ? "ok" : state.tone === "needs" ? "warn" : "bad"}>{state.text}</Status>
        <Button variant="outline" size="sm" onClick={() => setShown(true)}>
          Manage
        </Button>
        <MenuButton label="Slack: more" end compact items={() => [{ label: "Disconnect", icon: "logout", danger: true, onSelect: () => void post("/api/channels/slack/disconnect", {}).then(got) }]} />
      </SetRow>
      <SetDialog open={shown} onOpenChange={setShown} title="Slack" sub={status.state === "on" ? <>In {status.team}{status.viaFriday ? ", through Friday's app" : ""}. Invite it to a channel with <code className="text-[12px]">/invite @Friday</code>.</> : (status.error ?? "Slack's connection is on its way.")}>
      <div className="set-card2">
      {status.error && status.state === "on" && (
        <SettingsRow label="Problem" hint={status.error}>
          {status.viaFriday && status.addable && (
            <Button size="sm" onClick={() => void post("/api/channels/slack/add", {}).then((r) => r && typeof r.url === "string" && open(r.url))}>
              Add to Slack again
            </Button>
          )}
        </SettingsRow>
      )}
      <SettingsRow label="You in Slack" hint={status.me ? "Your asks start straight away. Anyone else's wait for your Start, which comes to your DMs." : "Pick yourself, or DM Friday in Slack and press Yes, that's me. Until then, every ask waits."}>
        <Picker
          label="You in Slack"
          className="int-pick"
          value={status.me?.id ?? ""}
          placeholder={people ? "Choose yourself" : "Loading…"}
          options={(people ?? []).map((p) => ({ value: p.id, label: p.name, ...(p.email ? { sub: p.email } : {}) }))}
          disabled={!people}
          onChange={(id) => {
            const p = people?.find((x) => x.id === id);
            if (p) void post("/api/channels/slack", { me: { id: p.id, name: p.name } }).then(got);
          }}
        />
      </SettingsRow>
      <SettingsRow label="Try it" hint={said || "Friday says hello in your DMs, with a few things to ask it."}>
        <Button size="sm" variant="secondary" disabled={busy || !status.me || status.state !== "on"} onClick={() => void post("/api/channels/slack/hello", {}).then((r) => r && setSaid("Sent. Look in your Slack DMs."))}>
          Send a hello
        </Button>
      </SettingsRow>
      <SettingsRow label="Needs you, in your DMs" hint="Approvals and questions from every thread, not only Slack's, as a DM with buttons.">
        <Switch on={status.dms} label="Needs you, in your DMs" disabled={busy || !status.me} onChange={(on) => void post("/api/channels/slack", { dms: on }).then(got)} />
      </SettingsRow>
      {(status.channels ?? []).map((c) => (
        <SettingsRow key={c.id} label={c.name ? `#${c.name}` : "A channel"} hint={`Its asks are worked in ${short(c.folder)}.`}>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void post("/api/channels/slack", { channel: { id: c.id, folder: null } }).then(got)}>
            Forget
          </Button>
        </SettingsRow>
      ))}
      {err && (
        <SettingsRow label="Didn't save">
          <Note ok={false}>{err}</Note>
        </SettingsRow>
      )}
      </div>
      </SetDialog>
    </>
  );
}

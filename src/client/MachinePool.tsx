import { useEffect, useState } from "react";
import { MenuButton, relTime } from "./ui.js";
import { Icon } from "./icons.js";
import { SetMore, SetRow, SetSection, Status } from "./settings/kit.js";
import { Button, Choice, Switch } from "./settings-kit.js";
import { CopyMark } from "./SettingsOutside.js";
import { call } from "./Computers.js";
import { openOutside } from "./openOutside.js";

/**
 * Settings › Devices: your machines on Tailscale, and your computers as one pool of agent slots (Arun, 2026-12-06: "tailscale multi
 * machine orchestration"; src/local/tailnet.ts, src/machine-pool.ts). Each tailnet machine says whether a Friday is there and what adding
 * it takes, never adding anything by itself: Link sends an offer its person allows with the code shown here, Set up uses your own SSH.
 * The pool says each computer's free slots, lets you keep work off one or cap it, and keeps a short record of what ran where.
 */

type Peer = {
  id: string;
  name: string;
  dns: string;
  ips: string[];
  os: string;
  online: boolean;
  mine: boolean;
  lastSeen: number | null;
  friday: "linked" | "open" | "listening" | "none" | "unknown";
  nearbyId?: string;
  action: "link" | "ssh" | "command" | null;
  why?: string;
};
/** Friday's own Tailscale (local/tailnet-builtin.ts, spec 21): shipped with this build, wanted, running. Absent where one is installed. */
type Builtin = { available: boolean; on: boolean; running: boolean; error?: string };
type Tailnet = { installed: boolean; running: boolean; state?: string; tailnet?: string; source?: "system" | "builtin"; authUrl?: string; builtin?: Builtin; self?: { name: string; dns: string }; peers: Peer[] };

/**
 * Tailscale built into Friday, as one row: on by itself where none is installed, signed in once with the person's own Tailscale
 * login in their browser, and off with its switch. Friday never sees the sign-in; Tailscale shows this computer as friday-<name>.
 */
function BuiltinRow({ t, onChange }: { t: Tailnet; onChange: () => void }) {
  const b = t.builtin!;
  const [busy, setBusy] = useState<"" | "login" | "switch" | "out">("");
  const [bad, setBad] = useState("");
  const waiting = b.on && b.running && !t.running;
  // While it waits for the sign-in in the browser, read every few seconds, so the row turns to Connected as soon as it's done.
  useEffect(() => {
    if (!waiting) return;
    const iv = setInterval(onChange, 3_000);
    return () => clearInterval(iv);
  }, [waiting]);
  const login = async () => {
    setBusy("login");
    setBad("");
    try {
      const r = await call<{ authUrl?: string; running?: boolean }>("/api/computers/tailnet/login", { method: "POST" });
      if (r.authUrl) await openOutside(r.authUrl);
    } catch (e) {
      setBad((e as Error).message);
    } finally {
      setBusy("");
      onChange();
    }
  };
  const turn = async (on: boolean) => {
    setBusy("switch");
    setBad("");
    await call("/api/computers/tailnet/builtin", { method: "POST", body: JSON.stringify({ on }) }).catch((e: Error) => setBad(e.message));
    setBusy("");
    onChange();
  };
  const out = async () => {
    setBusy("out");
    await call("/api/computers/tailnet/logout", { method: "POST" }).catch(() => {});
    setBusy("");
    onChange();
  };
  const sub = bad
    ? <span className="set-row-sub-bad">{bad}</span>
    : !b.on
      ? "Reach your computers from anywhere, no install needed"
      : b.error && !b.running
        ? <span className="set-row-sub-bad">{b.error}</span>
        : !b.running
          ? "Starting…"
          : t.running
            ? `On your tailnet as ${t.self?.dns?.split(".")[0] || t.self?.name || "this computer"}`
            : t.authUrl || t.state === "NeedsLogin"
              ? "Sign in with your Tailscale account, in your browser"
              : "Connecting…";
  return (
    <SetRow label="Tailscale, built into Friday" setting="tailnet-builtin" icon={<Icon name="server" size={16} />} sub={sub}>
      {b.on && b.running && !t.running && (
        <Button type="button" size="sm" disabled={!!busy} onClick={() => void login()}>
          {busy === "login" ? "Opening…" : "Sign in"}
        </Button>
      )}
      {b.on && t.running && <MenuButton label="Tailscale options" items={() => [{ label: busy === "out" ? "Signing out…" : "Sign out of Tailscale", icon: "logout", onSelect: () => void out() }]} />}
      <Switch checked={b.on} disabled={busy === "switch"} onCheckedChange={(on) => void turn(on)} aria-label="Tailscale, built into Friday" />
    </SetRow>
  );
}

const OS: Record<string, string> = { macos: "macOS", darwin: "macOS", linux: "Linux", windows: "Windows", ios: "iOS", android: "Android" };
const osWord = (os: string) => OS[os.toLowerCase()] ?? os;

export function TailnetSection({ onAdded }: { onAdded?: () => void }) {
  const [t, setT] = useState<Tailnet | null>(null);
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<{ id: string; text: string; bad?: boolean; code?: string; command?: string } | null>(null);
  const read = () => void call<Tailnet>("/api/computers/tailnet").then(setT, () => setT({ installed: false, running: false, peers: [] }));
  useEffect(() => {
    read();
    const iv = setInterval(read, 15_000);
    return () => clearInterval(iv);
  }, []);
  if (!t) return null;
  // No Tailscale installed, and Friday has its own: that one, on by itself (spec 21).
  if (t.builtin?.available && !t.running)
    return (
      <SetSection id="tailnet" title="Tailscale">
        <BuiltinRow t={t} onChange={read} />
      </SetSection>
    );
  // Without Tailscale: today's ways (Nearby, SSH, a command) stand, and one quiet line says what Tailscale adds.
  if (!t.installed || !t.running)
    return (
      <SetSection id="tailnet" title="Tailscale">
        <SetRow
          label={t.installed ? "Tailscale is off" : "Use Tailscale"}
          setting="tailnet"
          sub={t.installed ? `Turn it on to see your other machines here${t.state === "NeedsLogin" ? " (it needs you to sign in)" : ""}.` : "Reach your computers from anywhere, not only on this Wi-Fi. Friday finds them on it."}
        >
          {!t.installed && (
            <Button type="button" variant="outline" size="sm" onClick={() => window.open("https://tailscale.com/download", "_blank", "noopener")}>
              Get Tailscale
            </Button>
          )}
        </SetRow>
      </SetSection>
    );
  const act = async (p: Peer) => {
    setBusy(p.id);
    setSaid(null);
    try {
      if (p.action === "link" && p.nearbyId) {
        const r = await call<{ name: string; code: string }>("/api/computers/nearby/link", { method: "POST", body: JSON.stringify({ id: p.nearbyId }) });
        setSaid({ id: p.id, text: `On ${r.name}, press Allow and type this code:`, code: r.code });
      } else if (p.action === "ssh") {
        setSaid({ id: p.id, text: `Setting up ${p.name} over SSH: installing Friday there and starting it. This can take a few minutes.` });
        const r = await call<{ ok: boolean; error?: string; warn?: string; linked?: string }>("/api/computers/add", { method: "POST", body: JSON.stringify({ how: "ssh", host: p.dns || p.ips[0] }) });
        setSaid(r.ok ? { id: p.id, text: `${p.name} is set up and linked${r.linked ? ` as ${r.linked}` : ""}.${r.warn ? ` ${r.warn}` : ""}` } : { id: p.id, text: r.error ?? "It didn't finish.", bad: true });
        onAdded?.();
      } else if (p.action === "command") {
        const r = await call<{ windows?: string; unix?: string }>("/api/computers/add", { method: "POST", body: JSON.stringify({ how: "command" }) });
        setSaid({ id: p.id, text: `Paste this in a terminal on ${p.name}. It works once, for ten minutes.`, command: (/windows/i.test(p.os) ? r.windows : r.unix) ?? "" });
      }
    } catch (e) {
      setSaid({ id: p.id, text: (e as Error).message, bad: true });
    } finally {
      setBusy("");
      read();
    }
  };
  const status = (p: Peer) =>
    p.friday === "linked" ? <Status tone="info">Linked</Status> : !p.mine ? <Status tone="neutral">Not yours</Status> : !p.online ? <Status tone="neutral">Offline</Status> : p.friday === "open" ? <Status tone="info">Friday open</Status> : p.friday === "listening" ? <Status tone="info">Friday running</Status> : null;
  const button = (p: Peer) =>
    p.action && (
      <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => void act(p)}>
        {busy === p.id ? "Working…" : p.action === "link" ? "Link" : p.action === "ssh" ? "Set up" : "Get command"}
      </Button>
    );
  const mine = t.peers.filter((p) => p.mine);
  const others = t.peers.filter((p) => !p.mine);
  const row = (p: Peer) => (
    <SetRow
      key={p.id}
      icon={<Icon name="server" size={16} />}
      label={p.name}
      meta={[osWord(p.os), p.dns || p.ips[0], !p.online && p.lastSeen ? `seen ${relTime(p.lastSeen)} ago` : ""].filter(Boolean).join(" · ")}
      sub={
        said?.id === p.id ? (
          <span className={said.bad ? "set-row-sub-bad" : undefined}>
            {said.text}
            {said.code && <strong className="pool-code"> {said.code}</strong>}
            {said.command && (
              <span className="computers-link-row">
                <code className="computers-link-text">{said.command}</code>
                <CopyMark text={said.command} label="the command" />
              </span>
            )}
          </span>
        ) : p.action === "ssh" ? (
          "No Friday found there. Set it up with your own SSH."
        ) : p.why && p.why !== "Offline" ? (
          p.why
        ) : undefined
      }
    >
      {status(p)}
      {button(p)}
    </SetRow>
  );
  return (
    <SetSection id="tailnet" title="On your tailnet" badge={<Status tone="neutral">{t.tailnet ?? "Connected"}</Status>}>
      {t.source === "builtin" && t.builtin && <BuiltinRow t={t} onChange={read} />}
      {mine.length ? mine.map(row) : <SetRow label="No other machines yet" setting="tailnet" help="Install Tailscale on another computer and sign in with the same account." />}
      {others.length > 0 && (
        <SetMore label="Not yours" count={others.length}>
          {others.map(row)}
        </SetMore>
      )}
    </SetSection>
  );
}

type Slots = { cap: number; set: boolean; used: number; reserved: number; free: number };
type PoolView = {
  settings: { spread: boolean; reserve: number; offline: "wait" | "handoff"; handoffAfterMin: number };
  machines: { id: string; name: string; here: boolean; connected: boolean; policy: { allow: boolean; cap?: number }; slots: Slots; tools: string[]; cpus?: number; memGb?: number; repos?: number }[];
  runs: { at: number; machine: string; name: string; what: string; tool?: string; by: string; note?: string }[];
};

const slotWords = (m: PoolView["machines"][number]) => (!m.policy.allow && !m.here ? "Not sent work" : m.slots.cap === 0 ? "Takes no agents" : m.slots.free > 0 ? `${m.slots.free} of ${m.slots.cap} free` : `Busy, ${m.slots.used} of ${m.slots.cap}`);
const RUN_WORD: Record<string, string> = { sent: "Sent", refused: "Couldn't send", paused: "Paused", resumed: "Resumed", handed: "Handed on", stopped: "Stopped" };

export function PoolSection() {
  const [p, setP] = useState<PoolView | null>(null);
  const [error, setError] = useState("");
  const read = () => void call<PoolView>("/api/computers/pool").then(setP, (e: Error) => setError(e.message));
  useEffect(() => {
    read();
    const iv = setInterval(read, 10_000);
    return () => clearInterval(iv);
  }, []);
  if (!p) return null;
  const save = (b: Record<string, unknown>) => void call<PoolView>("/api/computers/pool", { method: "PATCH", body: JSON.stringify(b) }).then((v) => (setP(v), setError("")), (e: Error) => setError(e.message));
  const others = p.machines.filter((m) => !m.here);
  return (
    <SetSection id="agent-pool" title="Agent slots">
      <SetRow label="Spread agent work across your computers" setting="agent-pool" help="A Captain's parts and a hub's tasks start on whichever computer has room, in its own clone of the repo on your branch. What you start yourself stays where you start it." sub={others.length ? undefined : "No other computers yet"}>
        <Switch checked={p.settings.spread} onCheckedChange={(on) => save({ spread: on })} aria-label="Spread agent work across your computers" />
      </SetRow>
      <SetRow label="When a computer goes offline" setting="pool-offline" help="Its runs pause and carry on when it's back. Or hand them to another computer after a wait, with what was done so far.">
        <Choice
          label="When a computer goes offline"
          value={p.settings.offline === "wait" ? "wait" : String(p.settings.handoffAfterMin)}
          options={[["wait", "Wait for it"], ["10", "Hand on after 10 min"], ["30", "After 30 min"]]}
          onChange={(v) => save(v === "wait" ? { offline: "wait" } : { offline: "handoff", handoffAfterMin: Number(v) })}
        />
      </SetRow>
      {p.machines.map((m) => (
        <SetRow
          key={m.id || "here"}
          icon={<Icon name="server" size={16} />}
          label={/* Not the host name: Settings › Devices names it the owner's way just above. */ m.here ? "This computer" : m.name}
          meta={[slotWords(m), m.slots.set ? "" : "Auto", m.tools.slice(0, 3).join(", ")].filter(Boolean).join(" · ")}
          sub={m.here && m.slots.reserved ? `Keeps ${m.slots.reserved} free for what you start yourself.` : undefined}
        >
          <Status tone={!m.connected ? "neutral" : m.slots.free > 0 && (m.here || m.policy.allow) ? "ok" : "warn"}>{!m.connected ? "Offline" : m.slots.free > 0 && (m.here || m.policy.allow) ? "Room" : "Full"}</Status>
          <MenuButton
            label={`${m.name}: slots`}
            end
            compact
            items={() => [
              !m.here && { label: m.policy.allow ? "Don't send work here" : "Send work here", icon: m.policy.allow ? "pause" : "play", onSelect: () => save({ machine: { id: m.id, allow: !m.policy.allow } }) },
              { heading: "Agents at once" },
              { label: "Auto", checked: !m.slots.set, onSelect: () => save({ machine: { id: m.id, cap: null } }) },
              ...[1, 2, 4, 8].map((n) => ({ label: String(n), checked: m.slots.set && m.slots.cap === n, onSelect: () => save({ machine: { id: m.id, cap: n } }) })),
            ]}
          />
        </SetRow>
      ))}
      {p.runs.length > 0 && (
        <SetMore label="Remote runs" count={p.runs.length}>
          <ul className="set-plain pool-runs" aria-label="Remote runs">
            {p.runs.map((r, i) => (
              <li key={i} className="pool-run">
                <span className="pool-run-what">{RUN_WORD[r.what] ?? r.what}</span> {r.tool ? `${r.tool} ` : ""}
                {r.what === "sent" ? "to" : "on"} {r.name}
                {r.note ? <span className="muted"> · {r.note}</span> : null}
                <span className="muted pool-run-at"> · {relTime(r.at) === "now" ? "just now" : `${relTime(r.at)} ago`}</span>
              </li>
            ))}
          </ul>
        </SetMore>
      )}
      {error && <p className="phone-error small set-plain">{error}</p>}
    </SetSection>
  );
}

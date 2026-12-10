import { useEffect, useState } from "react";
import { ArrowLeftIcon, MoonIcon, ServerIcon } from "lucide-react";
import { Button, Checkbox, Dialog, TextField } from "@/components/affect";
import { api } from "./api.js";
import { Icon } from "./icons.js";
import { openHost, openHostSettings, type HostView } from "./hosts.js";
import type { Identity } from "./storage.js";
import { MenuButton, Picker } from "./ui.js";
import "./always-on.css";

/**
 * The crew, always on, in the page (spec 24, wave 1; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY
 * AGENTS"): where the crew lives on the Crew page's header, moving it to an always-on computer of yours and back, the one-time
 * "open at login" question, and Settings › Devices' rows for what the app does with the crew in hand. The app's side lives in
 * the desktop app (local/desktop-always-on.ts) and the move in Friday's server (crew-home.ts).
 */

type Link = "up" | "connecting" | "down";
export interface MoveStep {
  id: string;
  state: "waiting" | "doing" | "done" | "failed";
  text: string;
}
export interface MoveJob {
  id: string;
  kind: "move" | "back";
  host: { id: string; label: string; ssh: string };
  steps: MoveStep[];
  done: boolean;
  error?: string;
  said?: string;
}
export interface HomeView {
  where: "here" | "moving" | "host" | "back" | "gone";
  words: string;
  platform: string;
  machine: string;
  host?: { id: string; label: string; ssh: string; link: Link; offlineSince: number | null; error?: string };
  since?: number;
  came?: { from: string; at: number };
  to?: string;
  job?: MoveJob | null;
  hosts: { id: string; label: string; ssh: string; link: Link }[];
  canHost: boolean;
}
interface MovePlan {
  tools: { tool: string; name: string; mates: string[]; problem: "missing" | "signed-out"; text: string; command?: string }[];
  unsure: string[];
  folders: { path: string; mates: string[]; suggest: string }[];
  replaces: number;
  summary: { mates: { name: string }[]; rooms: number; routines: number; goals: number };
}

interface AlwaysOnState {
  login: { on: boolean; asked: boolean };
  quit: "ask" | "keep" | "quit";
  plugged: boolean;
  onBattery: boolean;
  awake: boolean;
  crew: { mates: number } | null;
  platform: string;
}
type Bridge = { get(): Promise<AlwaysOnState | null>; set(p: Partial<{ login: boolean; loginAsked: boolean; quit: AlwaysOnState["quit"]; plugged: boolean }>): Promise<AlwaysOnState | null> };
const bridge = (): Bridge | null => (typeof window !== "undefined" ? ((window as { fridayDesktop?: { alwaysOn?: Bridge } }).fridayDesktop?.alwaysOn ?? null) : null);

/** The desktop app's always-on settings, kept current; null in a browser (no app to start at login, nothing to quit). */
export function useAlwaysOn(): [AlwaysOnState | null, (p: Parameters<Bridge["set"]>[0]) => void] {
  const [s, setS] = useState<AlwaysOnState | null>(null);
  useEffect(() => {
    const b = bridge();
    if (!b) return;
    let live = true;
    const read = () => void b.get().then((x) => live && x && setS(x), () => {});
    read();
    const t = setInterval(read, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return [s, (p) => void bridge()?.set(p).then((x) => x && setS(x), () => {})];
}

/** Where the crew lives (GET /api/crew/home): every 10 s, every second while a move is under way. */
export function useCrewHome(identity: Identity): [HomeView | null, () => void] {
  const [v, setV] = useState<HomeView | null>(null);
  const [n, setN] = useState(0);
  const moving = !!v?.job && !v.job.done;
  useEffect(() => {
    let live = true;
    const read = () => void api<HomeView>(identity, "/api/crew/home").then((x) => live && setV((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x)), () => {});
    read();
    const t = setInterval(read, moving ? 1_000 : 10_000);
    const on = () => read();
    addEventListener("friday:crew-home", on);
    return () => {
      live = false;
      clearInterval(t);
      removeEventListener("friday:crew-home", on);
    };
  }, [identity, moving, n]);
  return [v, () => setN((x) => x + 1)];
}

const toneOf = (v: HomeView): "here" | "on" | "off" | "busy" => (v.where === "here" ? "here" : v.where === "moving" || v.where === "back" ? "busy" : v.where === "host" && v.host?.link === "up" ? "on" : "off");

/** A folder as it fits a row: the home folder as ~, a long one by its last two parts. */
const shortPath = (p: string) => {
  const s = p.replace(/^\/(Users|home)\/[^/]+/, "~");
  const parts = s.split("/");
  return s.length > 34 && parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : s;
};

/** Opens the move, from anywhere (the Crew page, Settings › Devices). */
export const openMove = () => dispatchEvent(new CustomEvent("friday:crew-move"));

/**
 * The Crew page's header chip: where the crew lives and whether it's reachable ("On this Mac", "On mini.local · online", "On
 * mini.local · offline since 3:10"), and its menu: move it, open it there, bring it back.
 */
export function CrewHomeChip({ identity, home: v, reload }: { identity: Identity; home: HomeView | null; reload: () => void }) {
  if (!v || (v.where === "here" && !v.canHost && !v.came)) return null;
  const back = () => void api(identity, "/api/crew/move/back", { method: "POST", body: "{}" }).then(reload, () => reload());
  return (
    <>
      <MenuButton
        className={`ao-chip ao-${toneOf(v)}`}
        label={`Where your crew runs: ${v.words}`}
        items={() => [
          v.where === "here" && v.canHost && { label: "Move to an always-on computer…", icon: "server" as const, onSelect: openMove, sub: "It keeps working with this computer shut" },
          v.where === "host" && v.host && { label: `Open the crew on ${v.host.label}`, icon: "external" as const, onSelect: () => openHost({ id: v.host!.id } as HostView) },
          v.where === "host" && { label: `Bring the crew back to this ${v.machine}`, icon: "arrowLeft" as const, onSelect: back },
          { label: "Other computers…", icon: "settings" as const, onSelect: openHostSettings },
        ]}
      >
        <span className="ao-dot" aria-hidden />
        <span className="ao-chip-words">{v.words}</span>
        <Icon name="chevronDown" size={13} className="ao-chip-caret" />
      </MenuButton>
      <MoveDialog identity={identity} home={v} reload={reload} />
    </>
  );
}

/**
 * The Crew page while the crew lives on another computer: nothing of it runs here, so the page says where it is, opens it there
 * (the host's own window, through its tunnel) and brings it back. A move or a return under way shows its steps.
 */
export function CrewAway({ identity, home: v, reload }: { identity: Identity; home: HomeView | null; reload: () => void }) {
  const [err, setErr] = useState("");
  if (!v || v.where === "here") return null;
  const job = v.job && (!v.job.done || v.job.error) ? v.job : null;
  const back = async () => {
    setErr("");
    try {
      await api(identity, "/api/crew/move/back", { method: "POST", body: "{}" });
    } catch (e) {
      setErr((e as Error).message);
    }
    reload();
  };
  const up = v.host?.link === "up";
  const line =
    v.where === "gone"
      ? `It runs on ${v.to ?? "your other computer"} now.`
      : v.where === "host"
        ? up
          ? `Working there with this ${v.machine} shut. Open it to talk to your crew.`
          : `${v.host?.label} isn't answering${v.host?.error ? `: ${v.host.error}` : "."} Your crew keeps working there if it's on.`
        : v.where === "moving"
          ? "Moving now. It's stopped here, and starts there in a moment."
          : "Coming back now. It's stopped there, and starts here in a moment.";
  return (
    <section className="ao-away" aria-label="Where your crew runs">
      <div className="ao-card">
        <div className="ao-head">
          <span className={`ao-ic ao-${toneOf(v)}`} aria-hidden>
            <ServerIcon size={16} />
          </span>
          <div className="ao-tt">
            <div className="ao-title">{v.where === "gone" ? v.words : `Your crew runs on ${v.host?.label ?? "another computer"}`}</div>
            <div className="ao-line">{line}</div>
          </div>
          {v.where === "host" && v.host && (
            <span className="ao-acts">
              <Button variant="ghost" size="sm" icon={<ArrowLeftIcon size={14} />} onClick={() => void back()} disabled={!up}>
                Bring back
              </Button>
              <Button variant="secondary" size="sm" onClick={() => openHost({ id: v.host!.id } as HostView)} disabled={!up}>
                Open
              </Button>
            </span>
          )}
        </div>
        {job && <Steps job={job} />}
        {(err || job?.error) && (
          <p role="alert" className="ao-said ao-err">
            {err || job?.error}
          </p>
        )}
      </div>
    </section>
  );
}

function Steps({ job }: { job: MoveJob }) {
  return (
    <ol className="ao-steps" aria-label={job.kind === "move" ? `Moving to ${job.host.label}` : `Bringing back from ${job.host.label}`}>
      {job.steps.map((s) => (
        <li key={s.id} className={`ao-step ${s.state}`}>
          <StepMark state={s.state} />
          <span>{s.text}</span>
        </li>
      ))}
    </ol>
  );
}

function StepMark({ state }: { state: MoveStep["state"] }) {
  if (state === "done") return <span className="ao-mark done" aria-label="Done"><Icon name="check" size={11} /></span>;
  if (state === "failed") return <span className="ao-mark failed" aria-label="Failed"><Icon name="x" size={11} /></span>;
  return <span className={`ao-mark ${state}`} aria-label={state === "doing" ? "Working on it" : "Waiting"} />;
}

/**
 * Move my crew to an always-on computer: pick a host (one added in Settings › Devices › Other computers), see what stands in the
 * way (a coding tool missing or signed out there, with the command; folders that aren't there, to map or skip), then one press
 * moves it, its steps shown as they go.
 */
export function MoveDialog({ identity, home, reload }: { identity: Identity; home: HomeView; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState("");
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState("");
  const [map, setMap] = useState<Record<string, string | null>>({});
  const [replace, setReplace] = useState(false);
  const [job, setJob] = useState<MoveJob | null>(null);
  useEffect(() => {
    const on = () => {
      setOpen(true);
      setPlan(null);
      setErr("");
      setJob(null);
      setReplace(false);
      setHost((h) => h || home.hosts.find((x) => x.link === "up")?.id || home.hosts[0]?.id || "");
    };
    addEventListener("friday:crew-move", on);
    return () => removeEventListener("friday:crew-move", on);
  }, [home.hosts]);
  // Asked of the host as it is picked.
  useEffect(() => {
    if (!open || !host || job) return;
    let live = true;
    setAsking(true);
    setErr("");
    setPlan(null);
    api<MovePlan>(identity, "/api/crew/move/plan", { method: "POST", body: JSON.stringify({ host }), timeout: 60_000 })
      .then((p) => {
        if (!live) return;
        setPlan(p);
        setMap(Object.fromEntries(p.folders.map((f) => [f.path, f.suggest])));
      })
      .catch((e: Error) => live && setErr(e.message))
      .finally(() => live && setAsking(false));
    return () => {
      live = false;
    };
  }, [open, host, identity, job]);
  // The move's steps, followed.
  useEffect(() => {
    if (!job || job.done) return;
    const t = setInterval(
      () =>
        void api<{ job: MoveJob | null }>(identity, "/api/crew/move/job").then((r) => {
          if (r.job && r.job.id === job.id) setJob(r.job);
          if (r.job?.done) reload();
        }, () => {}),
      700,
    );
    return () => clearInterval(t);
  }, [job, identity, reload]);
  const h = home.hosts.find((x) => x.id === host);
  const blocked = !plan || plan.tools.length > 0 || (plan.replaces > 0 && !replace) || plan.folders.some((f) => map[f.path] !== null && !(map[f.path] ?? "").startsWith("/"));
  const go = async () => {
    setErr("");
    try {
      const j = await api<MoveJob>(identity, "/api/crew/move", { method: "POST", body: JSON.stringify({ host, map, replace }) });
      setJob(j);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const s = plan?.summary;
  const what = s ? [`${s.mates.length} mate${s.mates.length === 1 ? "" : "s"}`, s.rooms ? `${s.rooms} room${s.rooms === 1 ? "" : "s"}` : "", s.routines ? `${s.routines} routine${s.routines === 1 ? "" : "s"}` : "", s.goals ? `${s.goals} goal${s.goals === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ") : "";
  const finished = job?.done && !job.error;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reload();
      }}
      title="Move your crew to an always-on computer"
      description={`It keeps working there with this ${home.machine} shut. Your sign-ins aren't copied.`}
      size="md"
      footer={
        job ? (
          <Button variant={finished ? "primary" : "secondary"} onClick={() => setOpen(false)} disabled={!job.done}>
            {finished ? "Done" : job.error ? "Close" : "Moving…"}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void go()} disabled={blocked || asking}>
              Move crew
            </Button>
          </>
        )
      }
    >
      <div className="ao-move">
        {!home.hosts.length ? (
          <div className="ao-empty">
            <p>Add the computer first: a Mac or Linux machine you reach over SSH, like a Mac mini at home or a cloud VM.</p>
            <Button variant="secondary" size="sm" onClick={() => (setOpen(false), openHostSettings())}>
              Add a computer
            </Button>
          </div>
        ) : job ? (
          <>
            <Steps job={job} />
            {job.error && (
              <p role="alert" className="ao-said ao-err">
                {job.error}
              </p>
            )}
            {finished && <p className="ao-said">Your crew runs on {job.host.label} now. Open it from the Crew page.</p>}
          </>
        ) : (
          <>
            <div className="ao-row">
              <span className="ao-row-label">Computer</span>
              <Picker label="The computer to move to" value={host} onChange={setHost} options={home.hosts.map((x) => ({ value: x.id, label: x.label, hint: x.link === "up" ? x.ssh : "not reachable" }))} />
            </div>
            {asking && <p className="ao-said">Asking {h?.label ?? "it"} what it has…</p>}
            {plan && (
              <>
                <p className="ao-said">Moves {what}, with their memory, knowledge, rooms and plans.</p>
                {plan.tools.map((t) => (
                  <div key={t.tool} className="ao-problem" role="alert">
                    <span className="ao-problem-text">{t.text}</span>
                    {t.command && <code className="ao-cmd">{t.command}</code>}
                  </div>
                ))}
                {plan.unsure.length > 0 && <p className="ao-said">Couldn't tell whether {plan.unsure.join(" and ")} {plan.unsure.length === 1 ? "is" : "are"} signed in there.</p>}
                {plan.folders.length > 0 && (
                  <div className="ao-folders" role="group" aria-label="Folders that aren't there">
                    <p className="ao-said">Not on {h?.label}: say where each is there, or skip it.</p>
                    {plan.folders.map((f) => (
                      <div key={f.path} className="ao-folder">
                        <div className="ao-folder-from" title={f.path}>
                          {shortPath(f.path)}
                          <span className="ao-folder-who">{f.mates.join(", ")}</span>
                        </div>
                        <div className="ao-folder-to">
                          <TextField size="sm" aria-label={`Where ${f.path} is on ${h?.label}`} value={map[f.path] ?? ""} disabled={map[f.path] === null} onChange={(e) => setMap((m) => ({ ...m, [f.path]: e.target.value }))} />
                          <Checkbox label="Skip" checked={map[f.path] === null} onChange={(e) => setMap((m) => ({ ...m, [f.path]: e.target.checked ? null : f.suggest }))} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {plan.replaces > 0 && <Checkbox variant="card" label={`Replace the crew on ${h?.label}`} description={`It has ${plan.replaces} mate${plan.replaces === 1 ? "" : "s"} of its own, which go.`} checked={replace} onChange={(e) => setReplace(e.target.checked)} />}
              </>
            )}
            {err && (
              <p role="alert" className="ao-said ao-err">
                {err}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Open at login, asked once with a clear line (spec 24: on by default once there's a crew, never silently): on the Crew page in
 * the desktop app, until answered here or in Settings.
 */
export function LoginAsk() {
  const [s, set] = useAlwaysOn();
  if (!s || s.login.asked || s.login.on || !s.crew?.mates) return null;
  return (
    <section className="ao-card ao-ask" aria-label="Open at login">
      <div className="ao-head">
        <span className="ao-ic" aria-hidden>
          <MoonIcon size={16} />
        </span>
        <div className="ao-tt">
          <div className="ao-title">Start Friday when you log in?</div>
          <div className="ao-line">So your crew is back after a restart, without opening anything.</div>
        </div>
        <span className="ao-acts">
          <Button variant="ghost" size="sm" onClick={() => set({ loginAsked: true })}>
            Not now
          </Button>
          <Button size="sm" onClick={() => set({ login: true })}>
            Turn on
          </Button>
        </span>
      </div>
    </section>
  );
}

/**
 * Settings › Devices › This computer: open at login, what quitting does with the crew in hand, keeping it running while plugged
 * in (with the plain word on a closed lid), and where the crew runs.
 */
export function AlwaysOnRows({ identity, Row, Switch }: { identity: Identity; Row: (p: { label: string; setting: string; sub?: string; help?: string; children?: React.ReactNode }) => React.ReactElement; Switch: (p: { "aria-label": string; checked: boolean; onCheckedChange: (on: boolean) => void }) => React.ReactElement }) {
  const [s, set] = useAlwaysOn();
  const [v] = useCrewHome(identity);
  const mac = (s?.platform ?? v?.platform) === "darwin";
  const word = v?.machine ?? (mac ? "Mac" : "computer");
  return (
    <>
      {s && (
        <Row label="Open Friday when you log in" setting="open-at-login" sub={s.login.on ? "It starts in the background, so your crew is back after a restart." : undefined}>
          <Switch aria-label="Open Friday when you log in" checked={s.login.on} onCheckedChange={(on) => set({ login: on })} />
        </Row>
      )}
      {s && (
        <Row label="When you quit with the crew working" setting="quit-crew" help={`Closing the window always leaves Friday in the ${mac ? "menu bar" : "tray"}. This is for quitting.`}>
          <Picker
            label="When you quit with the crew working"
            value={s.quit}
            onChange={(q) => set({ quit: q })}
            options={[
              { value: "ask" as const, label: "Ask" },
              { value: "keep" as const, label: "Keep the crew running" },
              { value: "quit" as const, label: "Quit everything" },
            ]}
          />
        </Row>
      )}
      {s && (
        <Row label="Keep the crew running while plugged in" setting="crew-plugged" sub={s.awake ? `Keeping this ${word} awake for the crew now.` : mac ? "A closed lid still sleeps a Mac unless an external display is connected." : "Closing the lid may still sleep it."}>
          <Switch aria-label="Keep the crew running while plugged in" checked={s.plugged} onCheckedChange={(on) => set({ plugged: on })} />
        </Row>
      )}
      {v && v.canHost && (
        <Row label="Where your crew runs" setting="crew-home" sub={v.where === "here" ? "Move it to a computer that stays on, and it works with this one shut." : v.words}>
          {v.where === "here" ? (
            <Button variant="secondary" size="sm" onClick={openMove}>
              Move to an always-on computer…
            </Button>
          ) : v.where === "host" && v.host ? (
            <Button variant="secondary" size="sm" onClick={() => openHost({ id: v.host!.id } as HostView)}>
              Open on {v.host.label}
            </Button>
          ) : null}
        </Row>
      )}
      {v && <MoveDialog identity={identity} home={v} reload={() => dispatchEvent(new Event("friday:crew-home"))} />}
    </>
  );
}

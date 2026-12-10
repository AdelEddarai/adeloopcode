/**
 * The sandbox's own panel on the new-thread page, under the folder row while Sandbox is on and gone when it's off (Arun,
 * 2026-11-30: "we need to be able to spin up and manage the sandboxes within friday", "keep the sandbox management in the new thread
 * page and it will disappear if the sandbox is closed", "maintain space from the input chat above it").
 *
 * Until the sandbox is ready it is four steps, one open at a time, each done by what is true now (Arun, 2026-12-01: "make it easy
 * to setup and stuff I had a confusing time making it work maybe let's do like a stepped setup", then "Build A" from Friday Work
 * HQ/product/designs/2026-12-01-sandbox-steps): 1 Docker running; 2 each coding tool signed in, the best way already picked and one
 * button for it; 3 the folder's setup, filled in from what's in it, kept with Looks right; 4 the image built, counting by step. Once
 * all are true it is one quiet line, Sandbox ready, with Manage behind it; something that stops being true opens its step again.
 * Set up (SandboxSetup.tsx) stays for changing a step. The runner's side is runner/sandbox-manage.ts.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { useNow } from "./presence.js";
import type { Identity, RecentSession } from "./storage.js";
import { Picker, useConfirm } from "./ui.js";
import { bytes, howLong } from "./SessionSandbox.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";

// Set up (SandboxSetup.tsx): loaded when it opens.
const SandboxSetup = lazy(() => import("./SandboxSetup.js"));

type Phase = "running" | "starting" | "stopping" | "off" | "missing";
type SignIn = "token" | "login" | "inside";
interface Status {
  docker: { phase: Phase; engine: string | null; engineName?: string; since?: number; error?: string; install?: { words: string; command: string } };
  image: { tag: string; built: boolean; size: number; created: string; building: boolean; since?: number; error?: string; step?: number; of?: number; what?: string; line?: string; offline?: boolean } | null;
  imageError?: string;
  tools: EngineTool[];
  /** Every tool that can go in a sandbox. */
  choices: EngineTool[];
  signIns: { tool: EngineTool; how: SignIn; ok: boolean; ways: SignIn[] }[];
  login: { tool: EngineTool; since: number; url?: string; error?: string; going: boolean } | null;
  folder?: { base: "friday" | "devcontainer" | "dockerfile"; packages: string[]; first?: string };
  folderKept?: boolean;
  found?: { devcontainer?: string; dockerfile?: string; first?: string; node: boolean };
  variables: string[];
  sandboxes: { hash: string; session: string; tool: EngineTool; cwd: string; at: number; running: boolean; size: number; startedAt?: number; cpu?: number; memory?: number; unknown?: boolean }[];
  /** Sandbox images nothing uses now: built for a setup since changed, or a folder gone. */
  old: { tags: string[]; bytes: number };
  canStop: boolean;
}

const WAY: Record<SignIn, { label: string; sub: string }> = {
  token: { label: "Its token", sub: "An API key or the tool's own token, kept where only you can read it" },
  login: { label: "This computer's login", sub: "The account it's signed in with on this computer" },
  inside: { label: "Sign in inside", sub: "Opens a terminal in the sandbox to sign in once; kept for every sandbox" },
};
const clock = (from: number, now: number) => {
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : "");
const since = (at: number, now: number) => {
  const m = Math.floor((now - at) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
};
const folderOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const names = (tools: EngineTool[]) => tools.map((t) => ENGINE_NAMES[t]).join(", ");
/** The tools offered first as Add chips, in this order; the rest are behind More. */
const FEATURED: EngineTool[] = ["claude", "codex", "cursor", "opencode", "amp", "copilot", "droid"];
const baseWords = (f: Status["folder"]) => (f?.base === "devcontainer" ? "its dev container" : f?.base === "dockerfile" ? "its Dockerfile" : "Node 22");

export default function SandboxPanel({ identity, folder, tool, recents, starting, network, onNetwork }: { identity: Identity; /** The folder picked, whose setup and image it shows. */ folder: string | null; /** The tool picked in the box. */ tool: EngineTool | null; recents: RecentSession[]; /** A sandboxed thread is being started from the box now. */ starting: boolean; network: boolean; onNetwork: () => void }) {
  const [s, setS] = useState<Status | null>(null);
  const [setup, setSetup] = useState<"tools" | "setup" | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [manage, setManage] = useState(false);
  const [ways, setWays] = useState(false);
  const [token, setToken] = useState<Partial<Record<EngineTool, string>>>({});
  const [copied, setCopied] = useState(false);
  const [confirm, confirming] = useConfirm();
  /** A done step opened again with its Change (the tools), until its Done. */
  const [peek, setPeek] = useState<number | null>(null);
  /** Started by the panel itself, once each: Docker as the steps open on it, and each image as soon as Docker is up. */
  const autoDocker = useRef(false);
  const autoBuilt = useRef(new Set<string>());
  const call = async <T,>(op: string, body: object = {}) => hostApi<T>(identity, `/api/runner/${op}`, { method: "POST", body: JSON.stringify(body) });
  const load = () => call<Status>("sandbox.status", folder ? { folder } : {}).then((x) => (setS(x), setErr("")), (e: Error) => setErr(e.message));
  const moving = !!s && (s.docker.phase === "starting" || s.docker.phase === "stopping" || !!s.image?.building || !!s.login?.going || s.sandboxes.some((x) => x.running));
  // Every second and a half while something moves (Docker coming up, the image building, a sign-in, a sandbox at work), else every ten.
  useEffect(() => {
    void load();
    // With no Docker yet, every three: installed in a terminal beside it, it's seen within moments.
    const t = setInterval(() => void load(), moving || starting ? 1500 : s?.docker.phase === "missing" ? 3000 : 10_000);
    return () => clearInterval(t);
  }, [moving, starting, folder, s?.docker.phase === "missing"]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useNow(moving ? 1000 : 30_000);
  // Quick (Arun, 2026-12-01: "make the steps thing so easy and quick"): turned on with Docker off, Docker starts by itself, once;
  // and once it's up, the image builds straight away, beside the sign-in, rather than after it.
  const phase = s?.docker.phase;
  const tag = s?.image?.tag;
  const wantsBuild = !!s && phase === "running" && !!s.image && !s.image.built && !s.image.building && !s.image.error && !s.imageError && !s.image.offline;
  const readyNow = !!s && s.tools.length > 0 && s.signIns.every((x) => x.ok) && !!s.image?.built;
  useEffect(() => {
    if (!s || autoDocker.current || readyNow || phase !== "off" || !s.docker.engine || s.docker.error) return;
    autoDocker.current = true;
    void act("docker", "sandbox.docker", { do: "start" });
  }, [phase, readyNow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wantsBuild || !tag || autoBuilt.current.has(tag)) return;
    autoBuilt.current.add(tag);
    void call("sandbox.image", folder ? { folder } : {}).then(load, (e: Error) => setErr(e.message));
  }, [wantsBuild, tag]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (key: string, op: string, body: object = {}) => {
    setBusy(key);
    try {
      await call(op, body);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  if (!s) return err ? <p className="error small sbx-panel-err">{err}</p> : null;

  const d = s.docker;
  const engine = d.engineName ?? "Docker";
  const img = s.image;
  // What's true now, step by step. A tool signed in inside a sandbox can only do that once the image is built: until then it
  // waits for step 4, and step 2 comes back for it after.
  const built = !!img?.built;
  const toolsDone = s.tools.length > 0 && s.signIns.every((x) => x.ok || (x.how === "inside" && !built));
  const ready = peek === null && s.tools.length > 0 && s.signIns.every((x) => x.ok) && built && (d.phase === "running" || d.phase === "off");
  const done = [d.phase === "running" || ready, toolsDone, built];
  const current = peek ?? done.findIndex((x) => !x);
  const title = (sid: string) => recents.find((r) => r.sid === sid)?.alias || recents.find((r) => r.sid === sid)?.title;
  const fname = folder ? folderOf(folder) : "a new folder";
  const setupSum = [baseWords(s.folder), ...(s.folder?.packages ?? []), s.folder?.first ? `${s.folder.first} first` : ""].filter(Boolean).join(" · ");
  const setTools = (tools: EngineTool[]) => void act("tools", "sandbox.setup", { save: true, tools });
  const Fname = fname.charAt(0).toUpperCase() + fname.slice(1);

  // ── Step 2's tiles: each tool, how it signs in, and the one thing to do for it. ──
  const toolTile = (x: Status["signIns"][number]) => {
    const waiting = s.login?.going && s.login.tool === x.tool;
    let action: ReactNode;
    if (x.ok)
      action = (
        <span className="chip-mini ok">
          <Icon name="check" size={11} /> Signed in
        </span>
      );
    else if (x.how === "login" && x.tool === "claude")
      action = waiting ? (
        <span className="sbx-wait">
          <span className="sbx-spin" aria-hidden="true" />
          Waiting for the browser <span className="sbx-clock">{clock(s.login!.since, now)}</span>
        </span>
      ) : (
        <button type="button" className="btn primary small" disabled={!!busy} title="Claude Code opens your browser, where you're signed in: one click there, and every sandbox uses it." onClick={() => void act(`login:${x.tool}`, "sandbox.login", { tool: x.tool })}>
          Sign in
        </button>
      );
    else if (x.how === "inside")
      action = built ? (
        <button type="button" className="btn primary small" disabled={!!busy || !folder} onClick={() => void act(`in:${x.tool}`, "sandbox.signin", { folder, tool: x.tool })}>
          <Icon name="terminal" size={12} /> Sign in
        </button>
      ) : (
        <span className="chip-mini">Once it's built</span>
      );
    else if (x.how === "login") action = <span className="chip-mini warn">Not signed in here</span>;
    return (
      <div key={x.tool} className="sbx-tool" data-ok={x.ok || undefined}>
        <div className="sbx-tool-row">
          <span className="sbx-tool-mark" aria-hidden="true">
            <EngineMark tool={x.tool} size={20} />
            {x.ok && (
              <i className="sbx-tool-ok">
                <Icon name="check" size={9} />
              </i>
            )}
          </span>
          <div className="sbx-main">
            <span className="sbx-title">{ENGINE_NAMES[x.tool]}</span>
            <div className="sbx-sub">
              {x.ok ? `Signed in · ${x.how === "login" ? (x.tool === "claude" ? "your Claude account" : "this computer's login") : x.how === "inside" ? "inside the sandbox" : "its key"}` : x.how === "login" && x.tool === "claude" ? "With your Claude account, in the browser" : x.how === "inside" ? (built || x.ok ? "Signed in once inside the sandbox" : "Signs in inside the sandbox, once it's built") : x.how === "login" ? `Sign in to ${ENGINE_NAMES[x.tool]} on this computer first, or pick another way` : x.ok ? "With its token" : x.tool === "claude" ? "Paste a token from claude setup-token" : "Paste its API key"}
            </div>
          </div>
          {s.tools.length > 1 && (
            <button type="button" className="sbx-tool-x" aria-label={`Take ${ENGINE_NAMES[x.tool]} out of the sandbox`} title="Take it out of the sandbox" disabled={!!busy} onClick={() => setTools(s.tools.filter((t) => t !== x.tool))}>
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
        {/* Its one thing to do, on a line of its own under the name, so a card in a narrow column keeps its words. */}
        {!x.ok && action && <div className="sbx-tool-act">{action}</div>}
        {!x.ok && x.how === "token" && (
          <form
            className="sbx-token"
            onSubmit={(e) => {
              e.preventDefault();
              const val = token[x.tool]?.trim();
              if (val) void act(`token:${x.tool}`, "sandbox.token", { tool: x.tool, value: val }).then(() => setToken((t) => ({ ...t, [x.tool]: "" })));
            }}
          >
            <input type="password" autoComplete="off" spellCheck={false} aria-label={`${ENGINE_NAMES[x.tool]} token`} placeholder={x.tool === "claude" ? "From claude setup-token" : "Its API key"} value={token[x.tool] ?? ""} onChange={(e) => setToken((t) => ({ ...t, [x.tool]: e.target.value }))} />
            <button type="submit" className="btn primary small" disabled={!token[x.tool]?.trim() || !!busy}>
              Save
            </button>
          </form>
        )}
        {waiting && s.login?.url && (
          <p className="sbx-sub sbx-tool-more">
            Didn't open?{" "}
            <a href={s.login.url} target="_blank" rel="noreferrer">
              Open the sign-in page
            </a>{" "}
            ·{" "}
            <button type="button" className="sbx-link" onClick={() => void act(`login:${x.tool}`, "sandbox.login", { tool: x.tool, stop: true })}>
              Cancel
            </button>
          </p>
        )}
        {s.login?.error && s.login.tool === x.tool && !s.login.going && !x.ok && <p className="error small sbx-tool-more">{s.login.error}</p>}
        {ways && x.ways.length > 1 && (
          <div className="sbx-tool-more">
            <Picker<SignIn> value={x.how} label={`How ${ENGINE_NAMES[x.tool]} signs in`} options={x.ways.map((w) => ({ value: w, label: WAY[w].label, sub: WAY[w].sub }))} stack onChange={(w) => void act("way", "sandbox.setup", { save: true, signIn: { [x.tool]: w } })} />
          </div>
        )}
      </div>
    );
  };

  // ── The three steps. ──
  const offered = FEATURED.filter((t) => s.choices.includes(t) && !s.tools.includes(t)).slice(0, 4);
  const more = s.choices.filter((t) => !s.tools.includes(t) && !offered.includes(t)).length;
  const steps: { title: string; doneTitle: string; sum: string; change?: () => void; later?: ReactNode; body: ReactNode }[] = [
    {
      title: d.phase === "missing" ? "Install Docker" : d.phase === "starting" ? `Starting ${engine}` : "Start Docker",
      doneTitle: "Docker",
      sum: d.phase === "running" ? `${engine} · running` : `${engine} · off, starts when you send`,
      body:
        d.phase === "missing" ? (
          <>
            <div className="sbx-sub">Sandboxes run in Docker, and it isn't installed here. {d.install?.words} Friday looks again by itself.</div>
            {d.install && (
              <div className="sbx-step-act">
                <code className="sbx-cmd">{d.install.command}</code>
                <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(d.install!.command).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
                  <Icon name={copied ? "check" : "copy"} size={12} /> {copied ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </>
        ) : d.phase === "starting" || d.phase === "stopping" ? (
          <div className="sbx-step-act">
            <span className="sbx-wait">
              <span className="sbx-spin" aria-hidden="true" />
              {d.phase === "starting" ? "Coming up" : "Stopping"} <span className="sbx-clock">{d.since ? clock(d.since, now) : ""}</span>
            </span>
          </div>
        ) : (
          <>
            <div className="sbx-sub">Sandboxes run in Docker. {engine} is installed here and off{autoDocker.current && !d.error ? "; starting it" : ""}.</div>
            {d.error && <div className="sbx-sub error">{d.error}</div>}
            <div className="sbx-step-act">
              <button type="button" className="btn primary small" disabled={!!busy} onClick={() => void act("docker", "sandbox.docker", { do: "start" })}>
                Start {engine}
              </button>
              <span className="sbx-sub">{d.engine === "docker-desktop" ? "about a minute" : "about 10 seconds"}</span>
            </div>
          </>
        ),
    },
    {
      title: "Sign in your coding tools",
      doneTitle: "Coding tools",
      sum: `${names(s.tools)} · signed in`,
      change: () => setPeek(1),
      body: (
        <>
          <div className="sbx-sub">Once. Every sandbox uses it.</div>
          <div className="sbx-tools">{s.signIns.map(toolTile)}</div>
          {(offered.length > 0 || more > 0) && (
            <div className="sbx-add" role="group" aria-label="Add a coding tool">
              <span className="sbx-add-label">Add</span>
              {offered.map((t) => (
                <button key={t} type="button" className="sbx-chip" disabled={!!busy} aria-label={`Add ${ENGINE_NAMES[t]}`} onClick={() => setTools([...s.tools, t])}>
                  <EngineMark tool={t} size={13} />
                  {ENGINE_NAMES[t]}
                </button>
              ))}
              {more > 0 && (
                <button type="button" className="sbx-chip sbx-chip-more" onClick={() => setSetup("tools")}>
                  {more} more
                </button>
              )}
            </div>
          )}
          <div className="sbx-step-act">
            {peek === 1 && (
              <button type="button" className="btn primary small" disabled={!toolsDone} onClick={() => setPeek(null)}>
                Done
              </button>
            )}
            {s.signIns.some((x) => x.ways.length > 1) && (
              <button type="button" className="sbx-link" aria-expanded={ways} onClick={() => setWays(!ways)}>
                {ways ? "Fewer choices" : "Other ways to sign in"}
              </button>
            )}
          </div>
        </>
      ),
    },
    {
      title: img?.building ? `Building ${fname}'s sandbox` : `Build ${fname}'s sandbox`,
      doneTitle: "The sandbox",
      sum: [setupSum, img?.offline ? "built" : `built${img?.created ? ` ${since(Date.parse(img.created), now)}` : ""}`].join(" · "),
      change: folder ? () => setSetup("setup") : undefined,
      later: img?.building ? (
          <span className="sbx-wait">
            <span className="sbx-spin" aria-hidden="true" />
            Building alongside {img.since ? <span className="sbx-clock">{clock(img.since, now)}</span> : null}
          </span>
        ) : null,
      body: (
        <>
          <div className="sbx-step-setup">
            <span className="sbx-sub">{setupSum}{s.folder?.first && s.found?.first === s.folder.first ? ", found in its lockfile" : ""}</span>
            {folder && (
              <button type="button" className="sbx-link" onClick={() => setSetup("setup")}>
                Change
              </button>
            )}
          </div>
          {s.imageError ? (
            <div className="sbx-sub error">{s.imageError}</div>
          ) : img?.building ? (
            <>
              <div className="sbx-sub">
                {img.what ?? "Starting"} · usually about 2 minutes, only this once
                {img.since && <span className="sbx-clock sbx-step-clock">{clock(img.since, now)}</span>}
              </div>
              <div className="sbx-bar" role="progressbar" aria-label="Building the sandbox" aria-valuemin={0} aria-valuemax={img.of ?? 1} aria-valuenow={img.step ?? 0}>
                <i style={{ width: `${img.of ? Math.max(4, Math.round(((img.step ?? 0) / img.of) * 100)) : 4}%` }} />
              </div>
              {img.line && (
                <div className="sbx-log" title={img.line}>
                  Step {img.step}/{img.of} · {img.line}
                </div>
              )}
            </>
          ) : img?.error ? (
            <>
              <div className="sbx-sub error">{img.error}</div>
              <div className="sbx-step-act">
                <button type="button" className="btn primary small" disabled={!!busy || d.phase !== "running"} onClick={() => void act("image", "sandbox.image", folder ? { folder } : {})}>
                  Try again
                </button>
              </div>
            </>
          ) : (
            <div className="sbx-sub">Starts by itself once Docker is up.</div>
          )}
        </>
      ),
    },
  ];

  // ── Each sandbox here: what thread it's for, running or not, what it takes; a shell, Stop, Clear; and all at once. ──
  const running = s.sandboxes.filter((x) => x.running);
  const idle = s.sandboxes.filter((x) => !x.running && !x.unknown);
  const idleBytes = idle.reduce((n, x) => n + x.size, 0);
  const openThread = (sid: string) => {
    const r = recents.find((x) => x.sid === sid);
    if (r) dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: r.sid, invite: r.invite } }));
  };
  const sandboxList = (s.sandboxes.length > 0 || s.old.tags.length > 0) && (
    <div className="sbx-list">
      {s.sandboxes.length > 0 && (
        <div className="sbx-label sbx-list-head">
          <span>
            Sandboxes · {running.length ? `${running.length} running` : s.sandboxes.length}
            {running.length > 0 && idle.length > 0 ? `, ${idle.length} idle` : ""}
          </span>
          <span className="sbx-end">
            {running.length > 1 && (
              <button
                type="button"
                className="sbx-link"
                disabled={!!busy}
                onClick={() => confirm({ title: `Stop all ${running.length} sandboxes?`, body: "Each container stops now and its turn ends there. The threads and their files stay.", action: "Stop all", icon: "stop", onConfirm: () => call("sandbox.stopall").then(load) })}
              >
                Stop all
              </button>
            )}
            {idle.length > 1 && (
              <button
                type="button"
                className="sbx-link"
                disabled={!!busy}
                onClick={() =>
                  confirm({ title: `Clear ${idle.length} idle sandboxes?`, body: `Their saved conversations and files go from this computer${idleBytes ? `, ${bytes(idleBytes)}` : ""}. The threads stay; a new turn starts each afresh.`, action: "Clear them", onConfirm: () => call("sandbox.clearidle").then(load) })
                }
              >
                Clear idle{idleBytes ? ` · ${bytes(idleBytes)}` : ""}
              </button>
            )}
          </span>
        </div>
      )}
      {s.sandboxes.map((x) => {
        const name = x.unknown ? "A sandbox Friday lost track of" : title(x.session) || folderOf(x.cwd);
        const canOpen = !x.unknown && recents.some((r) => r.sid === x.session);
        return (
          <div key={x.hash} className="sbx-row">
            <span className="sbx-dot" data-live={x.running || undefined} aria-hidden="true" />
            <div className="sbx-main">
              {canOpen ? (
                <button type="button" className="sbx-title sbx-open" title="Open its thread" onClick={() => openThread(x.session)}>
                  {name}
                </button>
              ) : (
                <span className="sbx-title">{name}</span>
              )}
              <div className="sbx-sub">
                {(x.unknown
                  ? ["its thread's note is gone", x.startedAt ? `running ${howLong(x.startedAt, now)}` : "running"]
                  : [
                      ENGINE_NAMES[x.tool],
                      folderOf(x.cwd),
                      x.running ? `running ${x.startedAt ? howLong(x.startedAt, now) : "now"}` : `used ${since(x.at, now)}`,
                      x.running && x.cpu !== undefined ? `${Math.round(x.cpu)}% CPU` : "",
                      x.running && x.memory ? `${bytes(x.memory)} memory` : "",
                      !x.running ? mb(x.size) : "",
                    ]
                ).filter(Boolean).join(" · ")}
              </div>
            </div>
            {x.running && !x.unknown && (
              <button type="button" className="btn ghost small" disabled={!!busy} title="A terminal inside it, as its tool sees it." onClick={() => void act(`sh:${x.hash}`, "sandbox.shell", { hash: x.hash })}>
                <Icon name="terminal" size={12} /> Shell
              </button>
            )}
            {x.running ? (
              <button type="button" className="btn small" disabled={!!busy} title="Stops its container now: its turn ends there." onClick={() => void act(x.hash, "sandbox.stop", { hash: x.hash })}>
                <Icon name="stop" size={11} /> Stop
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost small"
                disabled={!!busy}
                title="Deletes its saved conversation and files from this computer. Its thread stays."
                onClick={() => confirm({ title: "Clear this sandbox?", body: `Its saved conversation and files go from this computer${x.size ? `, ${mb(x.size)}` : ""}. The thread stays; its next turn starts afresh.`, action: "Clear", onConfirm: () => call("sandbox.clear", { hash: x.hash }).then(load) })}
              >
                <Icon name="trash" size={12} /> Clear
              </button>
            )}
          </div>
        );
      })}
      {s.old.tags.length > 0 && (
        <div className="sbx-row">
          <Icon name="trash" size={14} className="sbx-icon" />
          <div className="sbx-main">
            <span className="sbx-title">Old sandbox images</span>
            <div className="sbx-sub">
              {s.old.tags.length} nobody uses now{s.old.bytes ? ` · ${bytes(s.old.bytes)}` : ""}
            </div>
          </div>
          <button
            type="button"
            className="btn ghost small"
            disabled={!!busy}
            onClick={() => confirm({ title: `Remove ${s.old.tags.length} old image${s.old.tags.length === 1 ? "" : "s"}?`, body: `Built for setups since changed or folders gone${s.old.bytes ? `: ${bytes(s.old.bytes)} back` : ""}. Each folder's current image stays.`, action: "Remove", onConfirm: () => call("sandbox.prune").then(load) })}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );

  const toolNote = tool && !s.tools.includes(tool) && (
    <p className="sbx-note sbx-warn">
      {ENGINE_NAMES[tool]} isn't in the sandbox yet.{" "}
      <button type="button" className="sbx-link" onClick={() => setSetup("tools")}>
        Add it
      </button>
    </p>
  );
  const dialog = setup && folder && (
    <Suspense fallback={null}>
      <SandboxSetup identity={identity} folder={folder} open startTab={setup} onClose={() => (setSetup(null), void load())} onChanged={() => void load()} />
    </Suspense>
  );

  if (ready) {
    const updating = !!img?.building;
    return (
      <section className="sbx-panel" aria-label="Sandbox">
        <div className="sbx-ready">
          <span className="sbx-dot" data-on={d.phase === "running" || undefined} aria-hidden="true" />
          <b>Sandbox ready</b>
          <span className="sbx-muted">
            {updating && img?.since ? (
              <>
                Getting the latest tools <span className="sbx-clock">{clock(img.since, now)}</span>
              </>
            ) : (
              [running.length ? `${running.length} running` : "", names(s.tools), baseWords(s.folder), d.phase === "off" ? "Docker starts when you send" : network ? "internet on" : "internet off"].filter(Boolean).join(" · ")
            )}
          </span>
          <button type="button" className="btn ghost small sbx-end" aria-expanded={manage} onClick={() => setManage(!manage)}>
            <Icon name="settings" size={13} /> Manage
          </button>
        </div>
        {manage && (
          <div className="sbx-manage">
            <div className="sbx-row">
              <span className="sbx-dot" data-on={d.phase === "running" || undefined} aria-hidden="true" />
              <div className="sbx-main">
                <span className="sbx-title">Docker</span>
                <div className="sbx-sub">{d.phase === "running" ? `${engine} · running` : d.phase === "off" ? `${engine} · off, starts when you send` : `${engine} · ${d.phase}`}</div>
              </div>
              {d.phase === "running" && s.canStop && !s.sandboxes.some((x) => x.running) && (
                <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void act("docker", "sandbox.docker", { do: "stop" })}>
                  Stop
                </button>
              )}
              {d.phase === "off" && (
                <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void act("docker", "sandbox.docker", { do: "start" })}>
                  Start
                </button>
              )}
            </div>
            <div className="sbx-row">
              <span className="sbx-marks" aria-hidden="true">
                {s.tools.slice(0, 4).map((t) => (
                  <EngineMark key={t} tool={t} size={14} />
                ))}
              </span>
              <div className="sbx-main">
                <span className="sbx-title">Coding tools</span>
                <div className="sbx-sub">{names(s.tools)} · signed in</div>
              </div>
              <button type="button" className="btn ghost small" onClick={() => (setManage(false), setPeek(1))}>
                Change
              </button>
            </div>
            <div className="sbx-row">
              <Icon name="folder" size={14} className="sbx-icon" />
              <div className="sbx-main">
                <span className="sbx-title">{Fname}'s setup</span>
                <div className="sbx-sub">{setupSum}</div>
              </div>
              <button type="button" className="btn ghost small" onClick={() => setSetup("setup")}>
                Change
              </button>
            </div>
            <div className="sbx-row">
              <Icon name="box" size={14} className="sbx-icon" />
              <div className="sbx-main">
                <span className="sbx-title">The sandbox</span>
                <div className="sbx-sub">{updating ? `${img?.what ?? "Building"}…` : img?.error ? <span className="error">{img.error}</span> : `built${img?.created ? ` ${since(Date.parse(img.created), now)}` : ""}${img?.size ? ` · ${mb(img.size)}` : ""}`}</div>
              </div>
              {!updating && d.phase === "running" && (
                <button type="button" className="btn ghost small" disabled={!!busy} title="Builds it again with the latest of each tool. A few minutes; sandboxes keep working meanwhile." onClick={() => void act("image", "sandbox.image", { folder, fresh: true })}>
                  Get the latest tools
                </button>
              )}
            </div>
            <div className="sbx-row">
              <Icon name="globe" size={14} className="sbx-icon" />
              <div className="sbx-main">
                <span className="sbx-title">Internet access</span>
                <div className="sbx-sub">{network ? "It can install packages and call APIs" : "Cut off: only its folder, no web"}</div>
              </div>
              <button type="button" className="btn ghost small" aria-pressed={network} onClick={onNetwork}>
                {network ? "Turn off" : "Turn on"}
              </button>
            </div>
            {sandboxList}
          </div>
        )}
        {!manage && running.length > 0 && sandboxList}
        {toolNote}
        {err && <p className="sbx-note error">{err}</p>}
        {dialog}
        {confirming}
        {starting && d.phase === "starting" && <p className="sbx-foot">Your thread starts as soon as Docker is up.</p>}
      </section>
    );
  }

  return (
    <section className="sbx-panel" aria-label="Sandbox">
      <div className="sbx-head">
        <b>Set up the sandbox</b>
        <span className="sbx-muted">{current + 1} of 3</span>
        <span className="sbx-end sbx-pips" aria-hidden="true">
          {done.map((x, i) => (
            <i key={i} data-done={(x && i !== current) || undefined} data-now={i === current || undefined} />
          ))}
        </span>
      </div>
      {toolNote}
      <ol className="sbx-steps">
        {steps.map((st, i) => {
          const state = i === current ? "now" : done[i] ? "done" : "later";
          return (
            <li key={i} className="sbx-step" data-state={state} aria-current={state === "now" ? "step" : undefined}>
              <span className="sbx-step-n" aria-hidden="true">
                {state === "done" ? <Icon name="check" size={11} /> : i + 1}
              </span>
              <div className="sbx-main">
                <div className="sbx-step-t">
                  <b>{state === "done" ? st.doneTitle : st.title}</b>
                  {state === "done" && <span className="sbx-muted">{st.sum}</span>}
                  {state === "later" && st.later && <span className="sbx-later">{st.later}</span>}
                  {state === "done" && st.change && (
                    <button type="button" className="sbx-link sbx-end" onClick={st.change}>
                      Change
                    </button>
                  )}
                </div>
                {state === "now" && (
                  <div className="sbx-step-body" key={`${i}:${peek ?? ""}`}>
                    {st.body}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {running.length > 0 && sandboxList}
      {err && <p className="sbx-note error">{err}</p>}
      {dialog}
      {confirming}
      {starting && <p className="sbx-foot">{d.phase === "starting" ? "Your thread starts as soon as Docker is up." : "Sending now is fine: the thread starts as soon as the sandbox is ready."}</p>}
    </section>
  );
}

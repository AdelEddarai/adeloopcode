/**
 * Sandbox › Set up (Arun, 2026-12-01: "how am i able to setup coding tools in the sandbox and stuff as well giving the users
 * options", then "Build it" from Friday Work HQ/product/designs/2026-11-30-sessions-plus/sandbox-setup.html). Tools: which coding
 * tools the sandbox's image has, and how each signs in there (a token, this computer's login, or signed in once inside). Setup for
 * the folder: what its image starts from, what else it installs, the command run first, the variables every sandbox gets, and
 * Colima's size. The runner's side is runner/sandbox-setup.ts and sandbox-manage.ts.
 */
import { useEffect, useState } from "react";
import { EngineMark } from "./BrandMarks.js";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { useNow } from "./presence.js";
import type { Identity } from "./storage.js";
import { MoreTools, Picker, Segmented, Switch } from "./ui.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";

type SignIn = "token" | "login" | "inside";
type Base = "friday" | "devcontainer" | "dockerfile";
interface FolderSetup {
  base: Base;
  dockerfile?: string;
  packages: string[];
  first?: string;
}
interface View {
  tools: { tool: EngineTool; on: boolean; how: SignIn; ways: SignIn[]; ok: boolean }[];
  folder?: FolderSetup;
  found?: { devcontainer?: string; dockerfile?: string; first?: string; node: boolean };
  variables: string[];
  resources: { cpus: number; memory: number; disk: number } | null;
  engine: string | null;
  /** Claude Code signing in on this computer's login now, or how the last try ended (runner loginHere). */
  login: { tool: EngineTool; since: number; url?: string; error?: string; going: boolean } | null;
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
const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export default function SandboxSetup({ identity, folder, open, onClose, onChanged, startTab = "tools" }: { identity: Identity; folder: string; open: boolean; onClose: () => void; /** Something the panel shows changed: it looks again. */ onChanged: () => void; /** The tab it opens on: the panel's Change on a step opens that step's. */ startTab?: "tools" | "setup" }) {
  const [tab, setTab] = useState<"tools" | "setup">(startTab);
  const [v, setV] = useState<View | null>(null);
  const [draft, setDraft] = useState<FolderSetup | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [more, setMore] = useState(false);
  const [token, setToken] = useState<Partial<Record<EngineTool, string>>>({});
  const [pkg, setPkg] = useState("");
  const [vr, setVr] = useState({ name: "", value: "" });
  const [size, setSize] = useState<{ cpus: number; memory: number } | null>(null);
  const call = <T,>(op: string, body: object) => hostApi<T>(identity, `/api/runner/${op}`, { method: "POST", body: JSON.stringify({ folder, ...body }) });
  const load = (body: object = {}) =>
    call<View>("sandbox.setup", body).then(
      (x) => (setV(x), setErr(""), x),
      (e: Error) => (setErr(e.message), null),
    );
  useEffect(() => {
    if (!open) return;
    void load().then((x) => x?.folder && setDraft(x.folder));
  }, [open, folder]); // eslint-disable-line react-hooks/exhaustive-deps
  // While a sign-in terminal may be open, look again now and then: it shows Signed in once the tool has saved its sign-in.
  const waiting = !!v?.tools.some((t) => t.on && t.how === "inside" && !t.ok);
  // Claude Code signing in through the browser: looked at often, so Signed in shows as soon as the click there is done.
  const going = !!v?.login?.going;
  useEffect(() => {
    if (!open || (!waiting && !going)) return;
    const t = setInterval(() => void load(), going ? 1500 : 3000);
    return () => clearInterval(t);
  }, [open, waiting, going]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useNow(going ? 1000 : 60_000);
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      setErr("");
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const save = (body: object) => act("save", () => load({ save: true, ...body }));
  if (!open) return null;
  const tools = v?.tools ?? [];
  const on = tools.filter((t) => t.on);
  const off = tools.filter((t) => !t.on);
  const row = (t: View["tools"][number]) => (
    <div key={t.tool} className="sbs-row" data-top={(t.on && !t.ok) || undefined}>
      <Switch on={t.on} label={`${ENGINE_NAMES[t.tool]} in the sandbox`} disabled={!!busy} onChange={(x) => void save({ tools: x ? [...on.map((o) => o.tool), t.tool] : on.map((o) => o.tool).filter((o) => o !== t.tool) })} />
      <EngineMark tool={t.tool} size={15} />
      <div className="sbx-main">
        {ENGINE_NAMES[t.tool]}
        <div className="sbx-sub">{t.on ? (t.ok ? `Signed in · ${WAY[t.how].label.toLowerCase()}` : t.how === "inside" ? "Sign in once inside a sandbox" : t.how === "token" ? "Paste its token" : t.tool === "claude" ? "Not signed in yet" : "Not signed in on this computer") : "Not in the sandbox"}</div>
        {t.on && !t.ok && t.how === "token" && (
          <form
            className="sbx-token"
            onSubmit={(e) => {
              e.preventDefault();
              const val = token[t.tool]?.trim();
              if (val) void act(`token:${t.tool}`, () => call("sandbox.token", { tool: t.tool, value: val }).then(() => (setToken((x) => ({ ...x, [t.tool]: "" })), load())));
            }}
          >
            <input type="password" autoComplete="off" spellCheck={false} aria-label={`${ENGINE_NAMES[t.tool]} token`} placeholder={t.tool === "claude" ? "From claude setup-token" : "Its API key"} value={token[t.tool] ?? ""} onChange={(e) => setToken((x) => ({ ...x, [t.tool]: e.target.value }))} />
            <button type="submit" className="btn primary small" disabled={!token[t.tool]?.trim() || !!busy}>
              Save
            </button>
          </form>
        )}
        {t.on && !t.ok && t.how === "login" && t.tool === "claude" && (
          <div className="sbs-login">
            {v?.login?.going && v.login.tool === t.tool ? (
              <>
                <span className="sbs-login-wait">
                  <span className="sbx-spin" aria-hidden="true" />
                  Finish in your browser <span className="sbx-clock">{clock(v.login.since, now)}</span>
                </span>
                {v.login.url && (
                  <a className="btn ghost small" href={v.login.url} target="_blank" rel="noreferrer" title="Didn't open? Open the sign-in page.">
                    Open the page
                  </a>
                )}
                <button type="button" className="btn ghost small" onClick={() => void act(`login:${t.tool}`, () => call("sandbox.login", { tool: t.tool, stop: true }).then(() => load()))}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="btn primary small" disabled={!!busy} title="Claude Code opens your browser, where you're signed in: one click there, and every sandbox uses it." onClick={() => void act(`login:${t.tool}`, () => call("sandbox.login", { tool: t.tool }).then(() => load()))}>
                Sign in
              </button>
            )}
            {v?.login?.error && v.login.tool === t.tool && !v.login.going && <span className="error small">{v.login.error}</span>}
          </div>
        )}
        {t.on && !t.ok && t.how === "inside" && (
          <button type="button" className="btn small sbs-signin" disabled={!!busy} onClick={() => void act(`in:${t.tool}`, () => call("sandbox.signin", { tool: t.tool }))}>
            <Icon name="terminal" size={12} /> Open a terminal to sign in
          </button>
        )}
      </div>
      {t.on && t.ways.length > 1 ? (
        <Picker<SignIn> value={t.how} label={`How ${ENGINE_NAMES[t.tool]} signs in`} className="sbs-how" options={t.ways.map((w) => ({ value: w, label: WAY[w].label, sub: WAY[w].sub }))} stack onChange={(w) => void save({ signIn: { [t.tool]: w } })} />
      ) : t.on ? (
        <span className={`chip-mini ${t.ok ? "ok" : "warn"}`}>{t.ok ? "Signed in" : "Not yet"}</span>
      ) : null}
    </div>
  );
  const d = draft ?? v?.folder ?? { base: "friday" as Base, packages: [] };
  const addPkg = () => {
    const p = pkg.trim();
    if (p && !d.packages.includes(p)) setDraft({ ...d, packages: [...d.packages, p] });
    setPkg("");
  };
  return (
    // The app's own dialog, not a native <dialog>: that one sits in the browser's top layer, so the sign-in way's menu (drawn on the
    // page, ui.tsx floating) opened behind it (Arun, 2026-12-01: "dropdwon appearing behind").
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sbs-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Set up the sandbox</DialogTitle>
        </DialogHeader>
      <div className="sbs">
        <Segmented<"tools" | "setup"> value={tab} onChange={setTab} options={[["tools", "Tools"], ["setup", `Setup for ${folderName(folder)}`]]} className="sbs-tabs" />
        {err && <p className="error small">{err}</p>}
        {!v ? (
          <p className="muted small">Looking…</p>
        ) : tab === "tools" ? (
          <div className="sbs-list">
            {on.map(row)}
            <MoreTools open={more} count={off.length} onToggle={() => setMore(!more)} className="sbs-more" />
            {more && off.map(row)}
            <p className="sbx-sub sbs-hint">A tool turned on goes into the image the next time it's built: Update image on the panel, or by itself when a sandbox starts.</p>
          </div>
        ) : (
          <div className="sbs-list">
            <div className="sbs-label">Starts from</div>
            {(
              [
                ["friday", "Friday's image", "Node 22, git, ripgrep, and the tools you picked", true],
                ["devcontainer", "This repo's dev container", v.found?.devcontainer ? `${v.found.devcontainer}, found in ${folderName(folder)}` : `None in ${folderName(folder)}`, !!v.found?.devcontainer],
                ["dockerfile", "A Dockerfile", v.found?.dockerfile ? `${v.found.dockerfile}, found in ${folderName(folder)}` : ".friday/sandbox.Dockerfile in the folder", !!v.found?.dockerfile],
              ] as [Base, string, string, boolean][]
            ).map(([b, label, sub, can]) => (
              <label key={b} className="sbs-radio" data-off={!can || undefined}>
                <input type="radio" name="sbs-base" checked={d.base === b} disabled={!can} onChange={() => setDraft({ ...d, base: b })} />
                <span>
                  {label}
                  <span className="sbx-sub">{sub}</span>
                </span>
              </label>
            ))}
            <div className="sbs-label">Also install</div>
            <div className="sbs-chips">
              {d.packages.map((p) => (
                <span key={p} className="sbs-chip">
                  {p}
                  <button type="button" aria-label={`Remove ${p}`} onClick={() => setDraft({ ...d, packages: d.packages.filter((x) => x !== p) })}>
                    <Icon name="x" size={11} />
                  </button>
                </span>
              ))}
              <input
                className="sbs-add"
                aria-label="Add a package"
                placeholder="+ Add a package"
                value={pkg}
                onChange={(e) => setPkg(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addPkg())}
                onBlur={addPkg}
              />
            </div>
            <div className="sbs-label">First, in each new sandbox</div>
            <input className="sbs-cmd" aria-label="First command" placeholder="Nothing" value={d.first ?? ""} onChange={(e) => setDraft({ ...d, first: e.target.value })} />
            <p className="sbx-sub sbs-hint">{v.found?.first ? `Suggested from ${v.found.node ? "its lockfile" : "what's in the folder"}. ` : ""}Runs once in the sandbox; {v.found?.node ? "its node_modules stays in the sandbox, apart from this computer's." : "it runs again only when this changes."}</p>
            <div className="sbs-label">Variables, in every sandbox</div>
            <div className="sbs-chips">
              {v.variables.map((n) => (
                <span key={n} className="sbs-chip">
                  {n}
                  <button type="button" aria-label={`Remove ${n}`} onClick={() => void act(`var:${n}`, () => call("sandbox.var", { name: n, remove: true }).then(() => load()))}>
                    <Icon name="x" size={11} />
                  </button>
                </span>
              ))}
            </div>
            <form
              className="sbs-var"
              onSubmit={(e) => {
                e.preventDefault();
                if (vr.name.trim()) void act("var", () => call("sandbox.var", { name: vr.name.trim(), value: vr.value }).then(() => (setVr({ name: "", value: "" }), load())));
              }}
            >
              <input aria-label="Variable name" placeholder="NAME" value={vr.name} onChange={(e) => setVr({ ...vr, name: e.target.value })} />
              <input type="password" autoComplete="off" aria-label="Variable value" placeholder="value" value={vr.value} onChange={(e) => setVr({ ...vr, value: e.target.value })} />
              <button type="submit" className="btn small" disabled={!vr.name.trim() || !!busy}>
                Add
              </button>
            </form>
            {v.engine === "colima" && v.resources && (
              <>
                <div className="sbs-label">Docker (Colima)</div>
                <div className="sbs-size">
                  {size ? (
                    <>
                      <Picker<number> value={size.cpus} label="CPUs" options={[2, 4, 6, 8, 12].map((n) => ({ value: n, label: `${n} CPUs` }))} onChange={(n) => setSize({ ...size, cpus: n })} />
                      <Picker<number> value={size.memory} label="Memory" options={[4, 8, 12, 16, 24].map((n) => ({ value: n, label: `${n} GB memory` }))} onChange={(n) => setSize({ ...size, memory: n })} />
                      <button type="button" className="btn small" disabled={!!busy} title="Restarts Docker with it: about 10 seconds." onClick={() => void act("size", () => call("sandbox.resources", size).then(() => setSize(null)))}>
                        Apply
                      </button>
                    </>
                  ) : (
                    <>
                      <span>
                        {v.resources.cpus} CPUs · {v.resources.memory} GB memory · {v.resources.disk} GB disk
                      </span>
                      <button type="button" className="btn ghost small" onClick={() => setSize({ cpus: v.resources!.cpus, memory: v.resources!.memory })}>
                        Change
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
        <DialogFooter className="sbs-foot">
          {tab === "setup" ? (
          <>
            <span className="sbs-foot-note">Saved for {folderName(folder)}; its image is built again with it.</span>
            <button type="button" className="btn primary small" disabled={!!busy || !draft} onClick={() => void save({ setup: d }).then(() => onClose())}>
              Done
            </button>
          </>
        ) : (
          <button type="button" className="btn small" onClick={onClose}>
            Done
          </button>
        )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

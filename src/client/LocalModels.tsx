import { useEffect, useMemo, useRef, useState } from "react";
import type { Download, HfQuant, HfRepo } from "../runner/hf.js";
import type { Engines, LocalRow } from "../runner/local-launch.js";
import type { StartOptions } from "../runner/local-plan.js";
import { ownModelId } from "../own-model-id.js";
import { machineError } from "./GitHubConnect.js";
import { Icon } from "./icons.js";
import { hostApi, useMachine } from "./local.js";
import { setPendingModel } from "./localModelStore.js";
import { loadOwnModels } from "./ownModelStore.js";
import { Button, Choice, Input } from "./settings-kit.js";
import { SetDialog, SetMore, SetRow, Status } from "./settings/kit.js";
import type { Identity } from "./storage.js";
import { MenuButton, useConfirm, type MenuItem } from "./ui.js";
import "./local-models.css";

/**
 * Settings › Coding tools › Models › On this computer (Arun, 2026-12-04: "I want to basically be able to spin up local models within
 * Friday instead doing it manually in terminal"): every model file here and every model Ollama has, each a row with Start or
 * Stop, what it's doing (Starting… 42%, Running on :8081, Failed and why), its memory and context, its log, and a menu; servers
 * Friday didn't start shown running with Use it; Start options per model; Get a model from Hugging Face; and llama.cpp installed
 * with one click where it's missing. The runner does the work (runner/local-launch.ts, runner/hf.ts).
 */

type List = { rows: LocalRow[]; engines: Engines; memory: { total: number; budget: number; free: number; taken: number }; dirs: string[]; downloads: Download[] };

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const tokens = (n: number) => (n >= 1024 && n % 1024 === 0 ? `${n / 1024}k` : n.toLocaleString("en-US"));
const call = <T,>(identity: Identity, method: string, body?: unknown) => hostApi<T>(identity, `/api/runner/${method}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });

export function LocalModelsSection({ identity }: { identity: Identity }) {
  const { state: machine } = useMachine(identity);
  // Only where there's a computer to run them on: this one, or one linked to the hosted page.
  return machine.mode === "local" || machine.mode === "linked" ? <LocalModelsCard identity={identity} /> : null;
}

function LocalModelsCard({ identity }: { identity: Identity }) {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [logOpen, setLogOpen] = useState("");
  const [optsFor, setOptsFor] = useState<LocalRow | null>(null);
  const [getOpen, setGetOpen] = useState(false);
  const [ask, confirmUI] = useConfirm();

  const load = async (fresh = false) => {
    try {
      setList(await call<List>(identity, "models.local.list", { fresh }));
      setError("");
    } catch (e) {
      setError(machineError(e));
    }
  };
  // Every second and a half while something is starting, downloading or installing; every ten seconds otherwise.
  const moving = !!list && (list.rows.some((r) => r.phase === "starting") || list.downloads.some((d) => d.phase === "downloading") || list.engines.installing?.phase === "running");
  useEffect(() => {
    void load(true);
  }, [identity.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void load(), moving ? 1500 : 10_000);
    return () => clearInterval(t);
  }, [moving, identity.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (id: string, f: () => Promise<unknown>) => {
    setBusy((b) => ({ ...b, [id]: true }));
    setRowError((r) => ({ ...r, [id]: "" }));
    try {
      await f();
    } catch (e) {
      setRowError((r) => ({ ...r, [id]: machineError(e) }));
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
      await load();
      void loadOwnModels(identity, true);
    }
  };
  const start = (r: LocalRow, force = false): Promise<void> =>
    // A file another server runs: asked first here, rather than refused by the computer.
    r.outside && !force
      ? Promise.resolve(void ask({ title: `${r.name} is already running`, body: `It's already running on :${r.port}, started outside Friday. A second copy takes as much memory again.`, action: "Start a second copy", danger: false, icon: "play", onConfirm: () => void start(r, true) }))
      : act(r.id, async (): Promise<void> => {
      try {
        await call(identity, "models.local.start", { id: r.id, force });
      } catch (e) {
        // Already running outside Friday: asked whether to start a second copy.
        if (/started outside Friday/.test((e as Error).message) && !force)
          return void ask({ title: `${r.name} is already running`, body: `${(e as Error).message.replace(/ Use that one, or start a second copy\.$/, "")} A second copy takes as much memory again.`, action: "Start a second copy", danger: false, icon: "play", onConfirm: () => void start(r, true) });
        throw e;
      }
    });
  const stop = (r: LocalRow) => act(r.id, () => call(identity, "models.local.stop", { id: r.id }));
  const use = (r: LocalRow) =>
    act(r.id, async () => {
      const { ownId } = await call<{ ownId: string }>(identity, "models.local.use", { id: r.id, start: r.phase !== "running" });
      await loadOwnModels(identity, true);
      setPendingModel(ownModelId(identity.id, ownId));
      dispatchEvent(new CustomEvent("friday:use-model", { detail: { choice: ownModelId(identity.id, ownId), name: r.name } }));
    });
  const remove = (r: LocalRow) =>
    ask({
      title: `Remove ${r.name}?`,
      body: `Deletes ${r.path?.split(/[\\/]/).pop()} (${gb(r.bytes ?? 0)}) from this computer. It can't be undone; you'd download it again to use it.`,
      action: "Remove file",
      onConfirm: () => act(r.id, () => call(identity, "models.local.remove", { id: r.id })),
    });
  const setDefault = (r: LocalRow) => act(r.id, () => call(identity, "models.local.default", { id: r.isDefault ? "" : r.id }));

  const install = () =>
    ask({
      title: "Install llama.cpp?",
      body: "Friday runs `brew install llama.cpp` with Homebrew. It downloads llama.cpp from Homebrew and takes a minute or two.",
      action: "Install",
      danger: false,
      icon: "download",
      onConfirm: () => act("engine", () => call(identity, "models.local.engine.install", {})),
    });

  const rows = list?.rows ?? [];
  const eng = list?.engines;
  const running = rows.filter((r) => r.phase === "running" || r.phase === "starting").length;
  const shown = rows.slice(0, 8);
  const more = rows.slice(8);

  const menu = (r: LocalRow): MenuItem[] => [
    { label: r.phase === "running" ? "Use in a session" : "Start and use in a session", icon: "message", onSelect: () => void use(r) },
    r.kind !== "outside" && { label: r.isDefault ? "Default local model" : "Set as default local model", icon: "star", checked: !!r.isDefault, onSelect: () => void setDefault(r) },
    // A file another server runs: a copy of Friday's own beside it, asked first (start() says it runs already).
    r.kind === "file" && r.outside && { label: "Start a copy in Friday…", icon: "play", onSelect: () => void start(r) },
    r.kind === "file" && { label: "Start options…", icon: "sliders", onSelect: () => setOptsFor(r) },
    r.kind === "file" && { label: "Show in Finder", icon: "folderOpen", onSelect: () => void call(identity, "models.local.reveal", { id: r.id }).catch((e) => setRowError((x) => ({ ...x, [r.id]: machineError(e) }))) },
    r.logLines > 0 && { label: logOpen === r.id ? "Hide log" : "Log", icon: "terminal", onSelect: () => setLogOpen(logOpen === r.id ? "" : r.id) },
    r.kind === "file" && { label: "Remove file…", icon: "trash", danger: true, disabled: r.phase === "running" || r.phase === "starting", onSelect: () => remove(r) },
  ];

  const row = (r: LocalRow) => {
    const isBusy = !!busy[r.id];
    const facts = [r.quant, r.params, r.bytes ? gb(r.bytes) : ""].filter(Boolean).join(" · ");
    const status =
      r.phase === "running" ? (
        <>
          Running on :{r.port}
          {r.outside ? " · started outside Friday" : ""}
          {r.ctx ? ` · ${tokens(r.ctx)} context` : ""}
          {r.memory && !r.outside ? ` · about ${gb(r.memory)}` : ""}
        </>
      ) : r.phase === "starting" ? (
        <>Starting… {r.progress ? `${r.progress}%` : ""}</>
      ) : r.phase === "failed" ? (
        <span className="lm-bad">Didn't start: {r.note}</span>
      ) : (
        <>
          {r.ctx ? `${tokens(r.ctx)} context · about ${gb(r.memory ?? 0)}` : r.from}
          {r.ctx && r.from ? ` · ${r.from}` : ""}
        </>
      );
    return (
      <div key={r.id} className="lm-item" data-phase={r.phase}>
        <SetRow
          className="lm-row"
          icon={<Icon name={r.kind === "file" ? "box" : "server"} size={16} />}
          label={<span className="lm-name" title={r.path ?? r.name}>{r.name}</span>}
          meta={facts || undefined}
          badge={
            <>
              {r.phase === "running" && <Status tone="ok">Running</Status>}
              {r.isDefault && <Status tone="neutral">Default</Status>}
            </>
          }
          sub={
            <span className="lm-status" role="status" aria-label={`${r.name}: ${r.phase}`}>
              {status}
              {r.note && r.phase !== "failed" && <span className="lm-note"> · {r.note}</span>}
              {rowError[r.id] && <span className="lm-bad"> · {rowError[r.id]}</span>}
            </span>
          }
        >
          {r.phase === "running" && (r.outside || r.kind === "outside") ? (
            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void use(r)} aria-label={`Use ${r.name}`}>
              Use it
            </Button>
          ) : r.phase === "running" || r.phase === "starting" ? (
            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void stop(r)} aria-label={`Stop ${r.name}`}>
              <Icon name="stop" size={13} /> Stop
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={isBusy || (r.kind === "file" && !eng?.llama)} title={r.kind === "file" && !eng?.llama ? "Install llama.cpp first" : undefined} onClick={() => void start(r)} aria-label={`Start ${r.name}`}>
              <Icon name="play" size={13} /> {r.phase === "failed" ? "Try again" : "Start"}
            </Button>
          )}
          <MenuButton label={`More for ${r.name}`} items={() => menu(r)} width={250} />
        </SetRow>
        {r.phase === "starting" && (
          <div className="lm-bar" role="progressbar" aria-label={`${r.name} loading`} aria-valuenow={r.progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.max(4, r.progress ?? 0)}%` }} />
          </div>
        )}
        {logOpen === r.id && <LogView identity={identity} id={r.id} />}
      </div>
    );
  };

  return (
    <>
      {/* Under the Models heading: a quiet title of its own over its card, as Your models below has. */}
      <section className="set-sec lm-sec" id="set-local-models" aria-labelledby="set-local-models-h">
        <div className="set-sec-head">
          <h4 className="set-sec-title set-sec-quiet" id="set-local-models-h">
            On this computer
          </h4>
          {running > 0 && <Status tone="ok">{running} running</Status>}
          <div className="set-sec-action">
            <Button size="sm" variant="ghost" aria-label="Look for model files again" title="Look again" onClick={() => void load(true)}>
              <Icon name="refresh" size={14} />
            </Button>
            <Button size="sm" variant="outline" onClick={() => setGetOpen(true)}>
              <Icon name="download" size={13} /> Get a model
            </Button>
          </div>
        </div>
        <div className="set-card2" data-setting="local-models">
        {!list && !error && <div className="lm-empty muted small">Looking for model files…</div>}
        {error && <div className="lm-empty error small">{error}</div>}
        {eng && !eng.llama && (
          <SetRow
            icon={<Icon name="terminal" size={16} />}
            label="llama.cpp isn't installed"
            sub={eng.installing ? (eng.installing.phase === "running" ? "Installing with Homebrew…" : eng.installing.phase === "done" ? "Installed." : "Homebrew didn't finish: its output is below.") : eng.install.how === "brew" ? "It runs the model files here. Friday can install it with Homebrew." : eng.install.command ? <>Run <code>{eng.install.command}</code>, or get it from llama.cpp's releases.</> : undefined}
          >
            {eng.install.how === "brew" ? (
              <Button size="sm" disabled={eng.installing?.phase === "running" || !!busy.engine} onClick={install}>
                Install llama.cpp
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => window.open((eng.install as { url: string }).url, "_blank", "noopener")}>
                Releases <Icon name="external" size={12} />
              </Button>
            )}
          </SetRow>
        )}
        {eng?.installing && eng.installing.phase !== "done" && <pre className="lm-log">{eng.installing.log.slice(-12).join("\n")}</pre>}
        {list?.downloads.map((d) => <DownloadRow key={d.id} identity={identity} d={d} onChange={() => void load(true)} />)}
        {list && !rows.length && (
          <div className="lm-empty">
            <div className="small" title={`Friday looks in ~/models, the Hugging Face cache, LM Studio's folder and llama.cpp's cache${eng?.ollama ? ", and at Ollama" : ""}.`}>
              No model files yet
            </div>
          </div>
        )}
        {shown.map(row)}
        {more.length > 0 && (
          <SetMore label="More models" count={more.length}>
            {more.map(row)}
          </SetMore>
        )}
        {list && (
          <p className="set-card-note muted lm-foot">
            {gb(list.memory.budget)} of this computer's {gb(list.memory.total)} can go to models
            {list.memory.taken ? `, ${gb(list.memory.taken)} in use by the ones Friday runs` : ""}.{eng?.llama ? ` llama.cpp ${eng.llama.version.split(" ")[0]}` : ""}
            {eng?.ollama ? " · Ollama" : ""}
            {eng?.lms ? " · LM Studio" : ""}
          </p>
        )}
        </div>
      </section>
      {optsFor && <StartOptionsDialog identity={identity} row={optsFor} onClose={() => setOptsFor(null)} onStart={(r) => void start(r)} />}
      {getOpen && <GetModelDialog identity={identity} onClose={() => setGetOpen(false)} onStarted={() => void load(true)} />}
      {confirmUI}
    </>
  );
}

/** A model's log, the newest at the bottom, read as it grows. */
function LogView({ identity, id }: { identity: Identity; id: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let live = true;
    let total = 0;
    const look = async () => {
      const r = await call<{ lines: string[]; total: number }>(identity, "models.local.log", { id, after: total }).catch(() => null);
      if (!live || !r) return;
      if (r.total < total) setLines([]);
      total = r.total;
      if (r.lines.length) setLines((l) => [...l, ...r.lines].slice(-600));
    };
    void look();
    const t = setInterval(look, 1000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <pre ref={box} className="lm-log" aria-label="Log" tabIndex={0}>
      {lines.join("\n") || "Nothing logged yet."}
    </pre>
  );
}

function DownloadRow({ identity, d, onChange }: { identity: Identity; d: Download; onChange: () => void }) {
  const pct = d.total ? Math.floor((d.done / d.total) * 100) : 0;
  const go = (m: string, body: unknown) => void call(identity, m, body).then(onChange, onChange);
  return (
    <div className="lm-item lm-dl" data-phase={d.phase}>
      <SetRow
        className="lm-row"
        icon={<Icon name="download" size={16} />}
        label={<span className="lm-name">{d.name}</span>}
        meta={d.repo}
        sub={
          <span className="lm-status" role="status" aria-label={`Download of ${d.name}`}>
            {d.phase === "downloading" ? `Downloading ${pct}% · ${gb(d.done)} of ${gb(d.total)}${d.speed ? ` · ${gb(d.speed)}/s` : ""}${d.parts ? ` · part ${d.part} of ${d.parts}` : ""}` : d.phase === "paused" ? `Stopped at ${pct}% · ${gb(d.done)} of ${gb(d.total)}` : d.phase === "failed" ? <span className="lm-bad">Download failed: {d.error}</span> : `Downloaded · ${gb(d.total)}`}
          </span>
        }
      >
        {d.phase === "downloading" ? (
          <Button size="sm" variant="outline" onClick={() => go("models.local.hf.cancel", { id: d.id })}>
            Cancel
          </Button>
        ) : d.phase === "done" ? (
          <Button size="sm" variant="ghost" onClick={() => go("models.local.hf.dismiss", { id: d.id })} aria-label="Dismiss">
            <Icon name="x" size={14} />
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" onClick={() => go("models.local.hf.download", { repo: d.repo, file: d.file })}>
              Resume
            </Button>
            <Button size="sm" variant="ghost" onClick={() => go("models.local.hf.discard", { id: d.id })}>
              Discard
            </Button>
          </>
        )}
      </SetRow>
      {(d.phase === "downloading" || d.phase === "paused") && (
        <div className="lm-bar" data-paused={d.phase === "paused" || undefined} role="progressbar" aria-label={`${d.name} download`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.max(2, pct)}%` }} />
        </div>
      )}
    </div>
  );
}

type OptionsInfo = { saved: StartOptions; suggested: { ctx: number; port: number; threads: number }; memory: number; budget: number; taken: number; trained?: number; warning?: string; most: number };
const CTX_CHOICES = [4096, 8192, 16_384, 32_768, 65_536, 131_072];

/** Start options: context (suggested, with what it costs and a plain warning), GPU layers, port, threads, flash attention, flags. */
function StartOptionsDialog({ identity, row, onClose, onStart }: { identity: Identity; row: LocalRow; onClose: () => void; onStart: (r: LocalRow) => void }) {
  const [info, setInfo] = useState<OptionsInfo | null>(null);
  const [ctx, setCtx] = useState("");
  const [gpu, setGpu] = useState("");
  const [port, setPort] = useState("");
  const [threads, setThreads] = useState("");
  const [flash, setFlash] = useState<"auto" | "on" | "off">("auto");
  const [extra, setExtra] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const first = useRef(true);
  const ctxN = Number(ctx.replace(/[,\s]/g, "")) || 0;
  useEffect(() => {
    const t = setTimeout(
      () =>
        void call<OptionsInfo>(identity, "models.local.options", { id: row.id, ...(ctxN ? { ctx: ctxN } : {}) }).then((i) => {
          setInfo(i);
          if (first.current) {
            first.current = false;
            setCtx(String(i.saved.ctx ?? i.suggested.ctx));
            setGpu(i.saved.gpuLayers !== undefined ? String(i.saved.gpuLayers) : "");
            setPort(i.saved.port ? String(i.saved.port) : "");
            setThreads(i.saved.threads ? String(i.saved.threads) : "");
            setFlash(i.saved.flash ?? "auto");
            setExtra(i.saved.extra ?? "");
          }
        }, (e) => setError(machineError(e))),
      first.current ? 0 : 250,
    );
    return () => clearTimeout(t);
  }, [ctxN]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts = (): StartOptions => ({ ...(ctxN ? { ctx: ctxN } : {}), ...(gpu !== "" ? { gpuLayers: Number(gpu) } : {}), ...(port ? { port: Number(port) } : {}), ...(threads ? { threads: Number(threads) } : {}), flash, ...(extra.trim() ? { extra: extra.trim() } : {}) });
  const save = async (andStart: boolean) => {
    setSaving(true);
    setError("");
    try {
      await call(identity, "models.local.options.save", { id: row.id, opts: opts() });
      if (andStart) {
        if (row.phase === "running" || row.phase === "starting") await call(identity, "models.local.stop", { id: row.id });
        onStart(row);
      }
      onClose();
    } catch (e) {
      setError(machineError(e));
    } finally {
      setSaving(false);
    }
  };
  const running = row.phase === "running" || row.phase === "starting";
  return (
    <SetDialog open onOpenChange={(o) => !o && onClose()} title={`Start options · ${row.name}`} sub="Kept for this model. Leave a field empty for Friday's choice.">
      <div className="lm-opts">
        <label className="lm-field">
          <span className="lm-label">Context size</span>
          <span className="lm-ctl">
            <Input inputMode="numeric" value={ctx} onChange={(e) => setCtx(e.target.value)} aria-label="Context size in tokens" className="lm-num" />
            <span className="lm-chips">
              {CTX_CHOICES.filter((c) => !info?.trained || c <= info.trained).map((c) => (
                <button key={c} type="button" className="lm-chip" data-on={ctxN === c || undefined} onClick={() => setCtx(String(c))}>
                  {tokens(c)}
                </button>
              ))}
            </span>
          </span>
          <span className={`lm-hint ${info?.warning ? "lm-warn" : ""}`} role="status">
            {info ? (info.warning ?? `About ${gb(info.memory)} of the ${gb(info.budget - info.taken)} this computer has for models. Suggested: ${tokens(info.suggested.ctx)}.`) : "Working out what fits…"}
          </span>
        </label>
        <label className="lm-field">
          <span className="lm-label">GPU layers</span>
          <Input inputMode="numeric" value={gpu} placeholder="Auto (all)" onChange={(e) => setGpu(e.target.value.replace(/\D/g, ""))} className="lm-num" />
        </label>
        <label className="lm-field">
          <span className="lm-label">Port</span>
          <Input inputMode="numeric" value={port} placeholder={info ? `Auto (${info.suggested.port})` : "Auto"} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} className="lm-num" />
        </label>
        <label className="lm-field">
          <span className="lm-label">Threads</span>
          <Input inputMode="numeric" value={threads} placeholder="Auto" onChange={(e) => setThreads(e.target.value.replace(/\D/g, ""))} className="lm-num" />
        </label>
        <div className="lm-field">
          <span className="lm-label">Flash attention</span>
          <Choice value={flash} options={[["auto", "Auto"], ["on", "On"], ["off", "Off"]] as const} onChange={setFlash} label="Flash attention" />
        </div>
        <label className="lm-field lm-wide">
          <span className="lm-label">Extra flags</span>
          <Input value={extra} placeholder="--cache-type-k q8_0 --temp 0.6" onChange={(e) => setExtra(e.target.value)} className="font-mono" spellCheck={false} />
        </label>
        {error && <p className="error small">{error}</p>}
        <div className="lm-actions">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => void save(false)}>
            Save
          </Button>
          <Button disabled={saving} onClick={() => void save(true)}>
            {running ? "Save and restart" : "Save and start"}
          </Button>
        </div>
      </div>
    </SetDialog>
  );
}

type Rec = { repo: string; name: string; bytes: number; blurb: string; fit: "ok" | "tight" | "no" };
const fitWord = (f: "ok" | "tight" | "no") => (f === "ok" ? "Fits" : f === "tight" ? "Tight fit" : "Too big here");

/** Get a model: search Hugging Face's GGUF repositories, pick a quantisation (size, and whether it fits), download it. */
function GetModelDialog({ identity, onClose, onStarted }: { identity: Identity; onClose: () => void; onStarted: () => void }) {
  const [q, setQ] = useState("");
  const [repos, setRepos] = useState<HfRepo[] | null>(null);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [repo, setRepo] = useState("");
  const [quants, setQuants] = useState<HfQuant[] | null>(null);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const [started, setStarted] = useState<Set<string>>(new Set());
  useEffect(() => {
    void call<{ models: Rec[] }>(identity, "models.local.recommended", {}).then((r) => setRecs(r.models), () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const search = async (e?: { preventDefault(): void }) => {
    e?.preventDefault();
    if (!q.trim()) return setRepos(null);
    setSearching(true);
    setError("");
    try {
      setRepos((await call<{ repos: HfRepo[] }>(identity, "models.local.hf.search", { q })).repos);
    } catch (err) {
      setError(machineError(err));
    } finally {
      setSearching(false);
    }
  };
  const open = async (id: string) => {
    setRepo(id);
    setQuants(null);
    setError("");
    try {
      setQuants((await call<{ quants: HfQuant[] }>(identity, "models.local.hf.files", { repo: id })).quants);
    } catch (err) {
      setError(machineError(err));
    }
  };
  const download = async (f: HfQuant) => {
    setError("");
    try {
      await call(identity, "models.local.hf.download", { repo, file: f.file });
      setStarted((s) => new Set(s).add(f.file));
      onStarted();
    } catch (err) {
      setError(machineError(err));
    }
  };
  const best = useMemo(() => quants?.filter((x) => x.fit === "ok").map((x) => x.quant).find((qq) => qq === "Q4_K_M") ?? quants?.filter((x) => x.fit === "ok").at(-1)?.quant, [quants]);
  return (
    <SetDialog open onOpenChange={(o) => !o && onClose()} wide title="Get a model" sub="From Hugging Face's public models, into ~/models. Nothing is sent but what you search for.">
      <div className="lm-get">
        {!repo ? (
          <>
            <form className="lm-search" onSubmit={(e) => void search(e)}>
              <Input value={q} autoFocus placeholder="Search models, like qwen coder or devstral" onChange={(e) => setQ(e.target.value)} aria-label="Search Hugging Face" />
              <Button type="submit" variant="outline" disabled={searching}>
                {searching ? "Searching…" : "Search"}
              </Button>
            </form>
            {error && <p className="error small">{error}</p>}
            {repos === null ? (
              <div className="lm-list" role="list" aria-label="Recommended for coding">
                <div className="lm-list-head">Recommended for coding on this computer</div>
                {recs.map((r) => (
                  <button key={r.repo} type="button" role="listitem" className="lm-pick" onClick={() => void open(r.repo)}>
                    <span className="lm-pick-main">
                      <span className="lm-pick-name">{r.name}</span>
                      <span className="lm-pick-sub">{r.blurb}</span>
                    </span>
                    <span className="lm-pick-meta">about {gb(r.bytes)}</span>
                    <Status tone={r.fit === "ok" ? "ok" : "warn"}>{fitWord(r.fit)}</Status>
                    <Icon name="chevronRight" size={14} />
                  </button>
                ))}
                {!recs.length && <div className="muted small lm-pad">Search for a model above.</div>}
              </div>
            ) : (
              <div className="lm-list" role="list" aria-label="Search results">
                {repos.map((r) => (
                  <button key={r.id} type="button" role="listitem" className="lm-pick" onClick={() => void open(r.id)}>
                    <span className="lm-pick-main">
                      <span className="lm-pick-name">{r.id}</span>
                    </span>
                    <span className="lm-pick-meta">{r.downloads.toLocaleString("en-US")} downloads</span>
                    <Icon name="chevronRight" size={14} />
                  </button>
                ))}
                {!repos.length && <div className="muted small lm-pad">No GGUF models match “{q}”.</div>}
              </div>
            )}
          </>
        ) : (
          <>
            <button type="button" className="lm-back" onClick={() => (setRepo(""), setQuants(null))}>
              <Icon name="arrowLeft" size={13} /> {repo}
            </button>
            {error && <p className="error small">{error}</p>}
            <div className="lm-list" role="list" aria-label="Quantisations">
              <div className="lm-list-head">Pick a size. Smaller is quicker and lighter; bigger keeps more of the model's quality.</div>
              {!quants && !error && <div className="muted small lm-pad">Reading its files…</div>}
              {quants?.map((f) => (
                <div key={f.file} role="listitem" className="lm-pick lm-quant">
                  <span className="lm-pick-main">
                    <span className="lm-pick-name">
                      {f.quant ?? f.name}
                      {f.quant && f.quant === best && <span className="lm-best">Suggested</span>}
                    </span>
                    <span className="lm-pick-sub">{f.name}{f.parts.length > 1 ? ` · ${f.parts.length} parts` : ""}</span>
                  </span>
                  <span className="lm-pick-meta">{gb(f.bytes)}</span>
                  <Status tone={f.fit === "ok" ? "ok" : f.fit === "tight" ? "warn" : "bad"}>{fitWord(f.fit)}</Status>
                  {f.have ? (
                    <span className="muted small">On this computer</span>
                  ) : started.has(f.file) ? (
                    <span className="muted small">Downloading</span>
                  ) : (
                    <Button size="sm" variant={f.fit === "no" ? "ghost" : "outline"} onClick={() => void download(f)} aria-label={`Download ${f.quant ?? f.name}`}>
                      <Icon name="download" size={13} /> Download
                    </Button>
                  )}
                </div>
              ))}
              {quants && !quants.length && <div className="muted small lm-pad">No GGUF files in this repository.</div>}
            </div>
          </>
        )}
      </div>
    </SetDialog>
  );
}

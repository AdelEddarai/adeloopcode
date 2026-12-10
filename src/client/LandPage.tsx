// Land it (Arun, 2026-12-02, workflow boost frame 2, approved: "Finished branches from every session, landed as one build: merged,
// conflicts settled or asked, tested, installed, and what landed said back"; "if you are going to build these use the affectUi
// components"). The project's branches ready to land on the left, picked and ordered; the landing's live steps on the right. The
// work is the runner's (runner/land.ts); what is pure is land-plan.ts. On the kit's Button, Badge, Checkbox, Select, Dialog,
// CodeBlock and EmptyState; the step rows are Friday's own in the kit's style (step-mark.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, conflictBrief, landWords, mergeOrder, overlapLine, overlaps, shortBranch, type LandBranch, type LandJob, type LandSettings, type LandStep, type Verdict } from "../land-plan.js";
import type { EngineTool } from "../types.js";
import { api } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Badge } from "./components/affect/badge.js";
import { Button } from "./components/affect/button.js";
import { Checkbox } from "./components/affect/checkbox.js";
import { CodeBlock } from "./components/affect/code-block.js";
import { Dialog } from "./components/affect/dialog.js";
import { EmptyState } from "./components/affect/empty-state.js";
import { Select } from "./components/affect/select.js";
import { TextArea } from "./components/affect/text-area.js";
import { TextField } from "./components/affect/text-field.js";
import { knownFolders, sameFolder } from "./land-folders.js";
import { hostApi } from "./local.js";
import { useNow } from "./presence.js";
import { startSession } from "./start-session.js";
import { StepRow, type MarkState } from "./step-mark.js";
import type { Identity, RecentSession } from "./storage.js";
import "./land-release.css";

interface Listed {
  top: string;
  name: string;
  build: string;
  target: string;
  refs: string[];
  branches: LandBranch[];
  settings: LandSettings;
  offers: { types: boolean; unit: boolean; install?: string };
  job?: LandJob;
}
/** What the project's sessions say about a branch: its thread's title, its agent, whether it is still at work, its verdict. */
interface Known {
  title: string;
  agent: string;
  tool: EngineTool | null;
  working: boolean;
  verdict: Verdict;
  sid: string;
}

const same = sameFolder;
const VERDICT: Record<string, { text: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }> = { verified: { text: "Verified", tone: "success" }, unproven: { text: "Not proven", tone: "neutral" }, failed: { text: "Failed", tone: "danger" }, checking: { text: "Checking", tone: "info" }, needs: { text: "Needs you", tone: "warning" } };
const markOf = (s: LandStep["state"]): MarkState => (s === "ask" ? "ask" : s);

export default function LandPage({ identity, root: asked, recents, onPick }: { identity: Identity; root?: string; recents: readonly RecentSession[]; /** Another project folder picked: the page's address follows. */ onPick?: (root: string) => void }) {
  const folders = useMemo(() => knownFolders(recents), [recents]);
  const root = asked || folders[0] || "";
  const [data, setData] = useState<Listed | null>(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("");
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [known, setKnown] = useState<Map<string, Known>>(new Map());
  const [job, setJob] = useState<LandJob | null>(null);
  const [install, setInstall] = useState(false);
  const [busy, setBusy] = useState("");
  const [steps, setSteps] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const now = useNow(1000);

  const list = useCallback(
    (t?: string) =>
      hostApi<Listed>(identity, "/api/runner/land.list", { method: "POST", body: JSON.stringify({ root, ...(t ? { target: t } : {}) }) }).then(
        (r) => {
          setData(r);
          setTarget(r.target);
          setError("");
          if (r.job && !r.job.done) setJob(r.job);
          return r;
        },
        (e: Error) => (setError(e.message), null),
      ),
    [identity, root],
  );
  useEffect(() => {
    setData(null);
    setPicked(null);
    setJob(null);
    if (root) void list();
  }, [root, list]);

  // What the sessions know about each branch: the project's threads' agents by the branch they work on, and their last verdicts.
  const threads = useMemo(() => recents.filter((r) => r.repos?.some((u) => same(u.path, root) || same(u.cwd, root))).slice(0, 40), [recents, root]);
  useEffect(() => {
    if (!threads.length) return;
    let live = true;
    const sids = threads.map((t) => t.sid);
    void Promise.all([
      api<{ threads: { sid: string; title: string; agents: { lane: string; name: string; tool: EngineTool | null; status: string; branch: string | null }[] }[] }>(identity, "/api/overview", { method: "POST", body: JSON.stringify({ sids }) }).catch(() => ({ threads: [] })),
      api<{ rows: { sid: string; lane: string; phase: string; at: number }[] }>(identity, "/api/verify/log", { method: "POST", body: JSON.stringify({ sids }) }).catch(() => ({ rows: [] })),
    ]).then(([o, v]) => {
      if (!live) return;
      const m = new Map<string, Known>();
      for (const t of o.threads)
        for (const a of t.agents) {
          if (!a.branch) continue;
          const latest = v.rows.filter((r) => r.sid === t.sid && r.lane === a.lane).sort((x, y) => y.at - x.at)[0];
          const alias = threads.find((r) => r.sid === t.sid)?.alias;
          m.set(a.branch, { title: alias || t.title, agent: a.name, tool: a.tool, working: a.status === "working", verdict: (latest?.phase as Verdict) ?? null, sid: t.sid });
        }
      setKnown(m);
    });
    return () => void (live = false);
  }, [identity, threads]);

  const rows = useMemo(() => (data?.branches ?? []).map((b) => ({ b, k: known.get(b.name) })), [data, known]);
  const busyRow = (r: (typeof rows)[number]) => !!r.k?.working || !!r.b.dirty;
  // Picked at first: every session's branch that's finished (its thread's or one of Friday's copies), never one still at work.
  useEffect(() => {
    if (picked || !data) return;
    setPicked(new Set(rows.filter((r) => (r.k || r.b.session) && !busyRow(r)).map((r) => r.b.name)));
  }, [data, rows, picked]);
  const chosen = rows.filter((r) => picked?.has(r.b.name));
  const items = chosen.map((r) => ({ name: r.b.name, files: r.b.files, verdict: r.k?.verdict ?? null }));
  const order = mergeOrder(items);
  const shared = overlaps(items);

  // The landing, read while it runs.
  const going = !!job && !job.done;
  useEffect(() => {
    if (!job || job.done) return;
    const t = setInterval(() => {
      void hostApi<LandJob>(identity, "/api/runner/land.status", { method: "POST", body: JSON.stringify({ id: job.id }) }).then(
        (j) => {
          setJob(j);
          if (j.done) void list();
        },
        () => {},
      );
    }, 1000);
    return () => clearInterval(t);
  }, [identity, job, list]);

  const call = async <T,>(what: string, method: string, body: Record<string, unknown>): Promise<T | null> => {
    setBusy(what);
    setError("");
    try {
      return await hostApi<T>(identity, `/api/runner/${method}`, { method: "POST", body: JSON.stringify(body) });
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  };
  const begin = async (mode: "land" | "merge") => {
    const titles = Object.fromEntries(chosen.map((r) => [r.b.name, r.k?.title || r.b.subject]));
    const j = await call<LandJob>(mode, "land.start", { root, target, branches: order, mode, titles, run: { install } });
    if (j) setJob(j);
  };
  const act = async (method: string, extra: Record<string, unknown> = {}) => {
    if (!job) return;
    const j = await call<LandJob>(method, method, { id: job.id, ...extra });
    if (j) setJob(j);
  };
  const toAgent = async () => {
    if (!job?.conflict) return;
    setBusy("agent");
    try {
      const s = await startSession(identity, { path: job.dir, tool: "claude", text: conflictBrief(job.conflict, job.target), title: `Settle ${shortBranch(job.conflict.branch)}'s conflict` });
      dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: s.sid, invite: s.invite } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (!root)
    return (
      <div className="page lr-page">
        <div className="page-inner lr-inner">
          <h1 className="sr-only">Land it</h1>
          <EmptyState title="No project yet" tall />
        </div>
      </div>
    );

  const installCmd = data?.settings.install || data?.offers.install;
  const installName = installCmd === "npm run mine" ? "Friday 2" : installCmd;
  const firstShared = shared.length ? order.find((n) => n === shared[0]!.a || n === shared[0]!.b) : undefined;
  const total = job ? (job.endedAt ?? now) - job.startedAt : 0;
  // A landing's steps, less the ones this project doesn't have or that weren't asked for (no tsconfig, no install ticked).
  const planned: LandStep[] = job?.steps.filter((s) => !(s.state === "skip" && (s.key === "types" || s.key === "unit" || s.key === "install"))) ?? [
    { key: "merge", title: `Merge ${order.length} branch${order.length === 1 ? "" : "es"}`, state: "wait" },
    ...(data?.offers.types ? [{ key: "types" as const, title: "Types check", state: "wait" as const }] : []),
    ...(data?.offers.unit ? [{ key: "unit" as const, title: "Unit tests", state: "wait" as const }] : []),
    { key: "e2e", title: "End-to-end walks", state: "wait", detail: data?.settings.e2e.length ? `${data.settings.e2e.length} spec${data.settings.e2e.length === 1 ? "" : "s"}` : "None set for this project" },
    { key: "land", title: `Move ${target || "your build"}`, state: "wait" },
    ...(install && installCmd ? [{ key: "install" as const, title: `Install: ${installCmd}`, state: "wait" as const }] : []),
  ];

  return (
    <div className="page lr-page" role="region" aria-label="Land it">
      <div className="page-inner lr-inner">
        <h1 className="sr-only">Land it</h1>
        {folders.length > 1 && (
          <div className="lr-top">
            <Select size="sm" aria-label="Project folder" value={root} options={folders.map((f) => ({ value: f, label: f.split(/[\\/]/).filter(Boolean).pop() ?? f, description: f }))} onChange={(v) => onPick?.(v)} />
          </div>
        )}
        <section className="lr-card lr-split">
          <div className="lr-left">
            <header className="lr-hd">
              <h2>Ready to land</h2>
              <span className="lr-where">
                {data?.name ?? root.split(/[\\/]/).pop()} · onto {target === data?.build ? "your build" : target || "…"}
              </span>
              {data && data.refs.length > 1 && (
                <Select
                  size="sm"
                  className="lr-target"
                  aria-label="Land onto"
                  value={target}
                  disabled={going}
                  options={data.refs.slice(0, 60).map((r) => ({ value: r, label: r, ...(r === data.build ? { description: "Your build" } : {}) }))}
                  onChange={(v) => (setTarget(v), setPicked(null), void list(v))}
                />
              )}
              <span className="lr-sp" />
              {data && rows.length > 0 && (
                <span className="lr-count">
                  {chosen.length} of {rows.length} picked
                </span>
              )}
            </header>
            {!data && !error && (
              <ul className="lr-rows" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <li key={i} className="lr-row lr-skel">
                    <i />
                    <b />
                  </li>
                ))}
              </ul>
            )}
            {data && !rows.length && <EmptyState title="Nothing to land" />}
            {rows.length > 0 && (
              <ul className="lr-rows" aria-label="Branches">
                {rows.map(({ b, k }) => {
                  const on = !!picked?.has(b.name);
                  const work = !!k?.working;
                  const v = k?.verdict ? VERDICT[k.verdict] : null;
                  const facts = [b.name, `${b.ahead} commit${b.ahead === 1 ? "" : "s"}`, k?.agent, work ? "still working" : "", b.dirty ? `${b.dirty} uncommitted` : ""].filter(Boolean).join(" · ");
                  return (
                    <li key={b.name} className={`lr-row${on ? " is-on" : ""}`}>
                      <Checkbox
                        checked={on}
                        disabled={going}
                        onChange={(e) => setPicked((was) => (e.target.checked ? new Set([...(was ?? []), b.name]) : new Set([...(was ?? [])].filter((x) => x !== b.name))))}
                        label={<span className="lr-title">{k?.title || b.subject}</span>}
                        description={
                          <span className="lr-facts">
                            {k?.tool && <EngineMark tool={k.tool} size={12} />}
                            <span className="lr-facts-text" title={facts}>
                              {facts}
                            </span>
                          </span>
                        }
                      />
                      <span className="lr-row-side">
                        {work || b.dirty ? <Badge>Working</Badge> : v ? <Badge tone={v.tone}>{v.text}</Badge> : null}
                        <span className="lr-files">
                          {b.files.length} file{b.files.length === 1 ? "" : "s"}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {shared.length > 0 && (
              <p className="lr-overlap">
                <b>
                  {shared.length} overlap{shared.length === 1 ? "" : "s"}:
                </b>{" "}
                {overlapLine(shared)} {firstShared && `Friday merges ${shortBranch(firstShared)} first.`}
              </p>
            )}
            <footer className="lr-foot">
              <Button size="sm" disabled={!chosen.length || going || !!busy} loading={busy === "land"} onClick={() => void begin("land")}>
                {landWords("land", chosen.length)}
              </Button>
              <Button size="sm" variant="secondary" disabled={!chosen.length || going || !!busy} loading={busy === "merge"} onClick={() => void begin("merge")} title="Merge and check them on a branch of their own, leaving your build where it is">
                Merge only
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSteps(true)}>
                Steps
              </Button>
              <span className="lr-sp" />
              {installCmd && <Checkbox className="lr-install" checked={install} disabled={going} onChange={(e) => setInstall(e.target.checked)} label={`Then install into ${installName}`} />}
            </footer>
          </div>

          <aside className="lr-right" aria-label="Landing">
            <header className="lr-hd">
              <h2>{job ? (job.done ? (job.ok ? "Landed" : "Stopped") : "Landing") : "Landing"}</h2>
              <span className="lr-sp" />
              {job && <span className="lr-clock">{clock(total)}</span>}
            </header>
            <ol className="sm-list">
              {planned.map((s) => {
                const ran = s.startedAt ? clock((s.endedAt ?? now) - s.startedAt) : "";
                const on = s.state === "run" || s.state === "ask";
                return (
                  <StepRow key={s.key} state={markOf(s.state)} title={s.key === "e2e" && s.state === "run" && s.detail ? `${s.title} · ${s.detail}` : s.title} line={s.state === "run" ? s.detail || s.command : s.detail} side={ran} on={on}>
                    {s.diff && (s.diff.minus.length > 0 || s.diff.plus.length > 0) && (
                      <pre className="lr-diff" aria-label="What was settled">
                        {s.diff.minus.map((l, i) => (
                          <span key={`m${i}`} className="d">
                            - {l}
                            {"\n"}
                          </span>
                        ))}
                        {s.diff.plus.map((l, i) => (
                          <span key={`p${i}`} className="a">
                            + {l}
                            {"\n"}
                          </span>
                        ))}
                      </pre>
                    )}
                    {s.out && (s.state === "fail" || s.state === "ask" || shown === s.key) && <CodeBlock className="lr-out" code={s.out.split("\n").slice(-40).join("\n")} language="bash" filename={s.command ?? "Output"} maxHeight={220} wrap />}
                    {s.out && s.state === "pass" && shown !== s.key && (
                      <button type="button" className="lr-link" onClick={() => setShown(s.key)}>
                        Output
                      </button>
                    )}
                    {s.key === "unit" && s.state === "ask" && job?.budgets?.some((b) => b.file) && (
                      <div className="lr-acts">
                        <Button size="sm" loading={busy === "land.budget"} onClick={() => void act("land.budget")}>
                          Raise the budget to the measured size
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => void act("land.stop")}>
                          Leave it
                        </Button>
                      </div>
                    )}
                  </StepRow>
                );
              })}
            </ol>
            {job?.conflict && (
              <div className="lr-conflict" role="group" aria-label="Conflict">
                <p>
                  <b>{shortBranch(job.conflict.branch)}</b> conflicts with what landed before it. Pick a side, or have an agent settle it in the landing's folder.
                </p>
                {job.conflict.files.map((f) => (
                  <div key={f.path} className="lr-cf">
                    <code>{f.path}</code>
                    {f.hunks.slice(0, 2).map((h, i) => (
                      <pre key={i} className="lr-diff">
                        {h.ours.map((l, k) => (
                          <span key={`o${k}`} className="d">
                            - {l}
                            {"\n"}
                          </span>
                        ))}
                        {h.theirs.map((l, k) => (
                          <span key={`t${k}`} className="a">
                            + {l}
                            {"\n"}
                          </span>
                        ))}
                      </pre>
                    ))}
                  </div>
                ))}
                <div className="lr-acts">
                  <Button size="sm" variant="secondary" loading={busy === "land.choose"} onClick={() => void act("land.choose", { take: "theirs" })} title={`Keep ${shortBranch(job.conflict.branch)}'s side`}>
                    Take theirs
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void act("land.choose", { take: "ours" })} title="Keep what landed before it">
                    Take ours
                  </Button>
                  <Button size="sm" variant="secondary" loading={busy === "agent"} onClick={() => void toAgent()}>
                    Open in an agent
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void act("land.carry")} title="Once it's settled in the landing's folder">
                    Carry on
                  </Button>
                </div>
              </div>
            )}
            {job?.said && <p className={`lr-said${job.done && job.ok ? " is-ok" : ""}`} role="status">{job.said}</p>}
            {job && (
              <div className="lr-acts lr-job-acts">
                {going && (
                  <Button size="sm" variant="secondary" onClick={() => void act("land.stop")}>
                    Stop
                  </Button>
                )}
                {job.done && (!job.ok || job.mode === "merge") && (
                  <Button size="sm" variant="secondary" onClick={() => void call("discard", "land.discard", { id: job.id }).then((r) => r && (setJob(null), void list()))}>
                    Discard the landing
                  </Button>
                )}
                {job.done && (
                  <Button size="sm" variant="secondary" onClick={() => (setJob(null), setPicked(null), void list())}>
                    Done
                  </Button>
                )}
              </div>
            )}
            {!job && !chosen.length && <p className="lr-hint">Pick what to land.</p>}
          </aside>
        </section>
        {error && (
          <p className="lr-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {data && <StepsDialog open={steps} onClose={() => setSteps(false)} settings={data.settings} offer={data.offers.install} onSave={(s) => void call<LandSettings>("settings", "land.settings", { root, ...s }).then((r) => r && (setData({ ...data, settings: r }), setSteps(false)))} />}
    </div>
  );
}

/** What a project's landings run beyond types and tests: its e2e specs (none by default) and an install command. */
function StepsDialog({ open, onClose, settings, offer, onSave }: { open: boolean; onClose: () => void; settings: LandSettings; offer?: string; onSave: (s: { e2e: string[]; install: string }) => void }) {
  const [e2e, setE2e] = useState(settings.e2e.join("\n"));
  const [install, setInstall] = useState(settings.install ?? "");
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) {
      setE2e(settings.e2e.join("\n"));
      setInstall(settings.install ?? "");
    }
  }, [open, settings]);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="What a landing runs"
      description="Types and unit tests run when the project has them. Add its end-to-end specs, and what installs the build."
      initialFocus={first}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => onSave({ e2e: e2e.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), install: install.trim() })}>
            Save
          </Button>
        </>
      }
    >
      <div className="lr-form">
        <TextArea ref={first} label="End-to-end specs" hint="One per line, from the project's folder. Globs like e2e/local-*.spec.ts work." minRows={3} maxRows={8} value={e2e} onChange={(e) => setE2e(e.target.value)} placeholder="e2e/checkout.spec.ts" />
        <TextField label="Install command" optional hint={offer ? `This project has ${offer}. It runs only when you tick it.` : "Runs only when you tick it, once everything passed."} value={install} onChange={(e) => setInstall(e.target.value)} placeholder={offer ?? "npm run install-app"} />
      </div>
    </Dialog>
  );
}

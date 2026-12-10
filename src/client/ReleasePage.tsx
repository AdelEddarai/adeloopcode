// Release (Arun, 2026-12-02, workflow boost frame 3, approved: "Your release checklist as gates. Each is checked or done for you;
// nothing is tagged or published until you say"). The project's checklist as gates on the left, checked in order with live state,
// each run again on its own and its output a press away; the release notes and where the changelog is filled on the right. Tag and
// publish stays locked until "Release v… now", and its command runs only after a second confirm. The work is the runner's
// (runner/release.ts); what is pure is release-gates.ts. On the kit's Button, Badge, AlertDialog, Dialog, TextField and CodeBlock;
// the gate rows are Friday's own in the kit's style (step-mark.tsx).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { clock } from "../land-plan.js";
import { releaseState, type Checklist, type Gate, type GateResult } from "../release-gates.js";
import { Badge } from "./components/affect/badge.js";
import { Button } from "./components/affect/button.js";
import { CodeBlock } from "./components/affect/code-block.js";
import { AlertDialog, Dialog } from "./components/affect/dialog.js";
import { EmptyState } from "./components/affect/empty-state.js";
import { Select } from "./components/affect/select.js";
import { TextField } from "./components/affect/text-field.js";
import { knownFolders } from "./land-folders.js";
import { hostApi } from "./local.js";
import { md } from "./markdown.js";
import { StepRow, type MarkState } from "./step-mark.js";
import type { Identity, RecentSession } from "./storage.js";
import "./land-release.css";

interface Look {
  top: string;
  name: string;
  source: "repo" | "friday" | "default";
  error?: string;
  version: string;
  checklist: Checklist;
  results: Record<string, GateResult>;
  said: boolean;
  ready: { ok: boolean; left: string[] };
  notes: { path: string | null; text: string | null; title: string | null };
  places: { label: string; ok: boolean }[];
  also: string[];
  running: boolean;
}

const MARK: Record<GateResult["state"], MarkState> = { wait: "wait", run: "run", pass: "pass", fail: "fail", approve: "ask", locked: "lock", ready: "ask" };
const TONE = { warn: "warning", ok: "success", live: "info", fail: "danger", none: "neutral" } as const;
const took = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? "" : ms < 60_000 ? `${Math.round(ms / 1000)}s` : clock(ms));

export default function ReleasePage({ identity, root: asked, recents, onPick }: { identity: Identity; root?: string; recents: readonly RecentSession[]; onPick?: (root: string) => void }) {
  const folders = useMemo(() => knownFolders(recents), [recents]);
  const root = asked || folders[0] || "";
  const [look, setLook] = useState<Look | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pictures, setPictures] = useState<Record<string, string | null>>({});
  const [publish, setPublish] = useState(false);
  const [edit, setEdit] = useState(false);
  const [version, setVersion] = useState("");

  const call = useCallback(
    async (method: string, body: Record<string, unknown> = {}, what = method): Promise<Look | null> => {
      if (what) setBusy(what);
      try {
        const r = await hostApi<Look>(identity, `/api/runner/${method}`, { method: "POST", body: JSON.stringify({ root, ...body }) });
        setError("");
        if (r && "results" in r) setLook(r);
        return r;
      } catch (e) {
        setError((e as Error).message);
        return null;
      } finally {
        if (what) setBusy("");
      }
    },
    [identity, root],
  );
  useEffect(() => {
    setLook(null);
    setPictures({});
    if (root) void call("release.read", {}, "");
  }, [root, call]);
  // Read again while a gate runs, and every so often otherwise (a file written, a cover dropped in).
  const running = !!look?.running || Object.values(look?.results ?? {}).some((r) => r.state === "run");
  useEffect(() => {
    if (!root) return;
    const t = setInterval(() => document.visibilityState === "visible" && void call("release.read", {}, ""), running ? 1000 : 6000);
    return () => clearInterval(t);
  }, [root, running, call]);
  // An approval's picture, once.
  useEffect(() => {
    for (const g of look?.checklist.gates ?? [])
      if (g.kind === "approval" && look?.results[g.id]?.picture && pictures[g.id] === undefined) {
        setPictures((p) => ({ ...p, [g.id]: null }));
        void hostApi<{ url: string | null }>(identity, "/api/runner/release.picture", { method: "POST", body: JSON.stringify({ root, id: g.id }) }).then(
          (r) => setPictures((p) => ({ ...p, [g.id]: r.url })),
          () => {},
        );
      }
  }, [look, identity, root, pictures]);

  if (!root)
    return (
      <div className="page lr-page">
        <div className="page-inner lr-inner">
          <h1 className="sr-only">Release</h1>
          <EmptyState title="No project yet" text="Start a session in a folder and its release checklist shows here." tall />
        </div>
      </div>
    );

  const state = look ? releaseState(look.checklist, look.results) : null;
  const where = look ? (look.source === "repo" ? ".friday/release.json" : look.source === "friday" ? "Friday's own release steps" : "Friday's default checklist") : "";

  const gateRow = (g: Gate) => {
    const r = look!.results[g.id] ?? { id: g.id, state: "wait" as const };
    const isOpen = open.has(g.id);
    const toggle = () => setOpen((was) => (was.has(g.id) ? new Set([...was].filter((x) => x !== g.id)) : new Set([...was, g.id])));
    const line = r.state === "run" ? r.detail : r.state === "wait" || r.state === "locked" || r.state === "approve" ? (g.kind === "approval" && r.detail ? r.detail : g.note) : r.detail || g.note;
    let side: ReactNode = r.state === "wait" ? g.side : took(r.ms);
    if (g.kind === "command" && r.state !== "run")
      side = (
        <span className="rl-side">
          {side && <span>{side}</span>}
          {r.out && (
            <Button size="sm" variant="ghost" onClick={toggle} aria-expanded={isOpen}>
              {isOpen ? "Hide output" : "Output"}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void call("release.run", { id: g.id }, `run:${g.id}`)}>
            {r.state === "wait" ? "Run" : "Run again"}
          </Button>
        </span>
      );
    if (g.kind === "approval")
      side =
        r.state === "pass" ? (
          <Button size="sm" variant="ghost" onClick={() => void call("release.approve", { id: g.id, undo: true })}>
            Take back
          </Button>
        ) : (
          <Button size="sm" variant="secondary" loading={busy === "release.approve"} onClick={() => void call("release.approve", { id: g.id })}>
            Approve
          </Button>
        );
    if (g.kind === "locked") side = null;
    return (
      <StepRow key={g.id} state={MARK[r.state]} title={g.title} line={line} side={side} on={r.state === "run" || r.state === "approve" || r.state === "ready"} className={g.kind === "locked" && r.state === "locked" ? "is-locked" : undefined}>
        {g.kind === "approval" && pictures[g.id] && <img className="rl-cover" src={pictures[g.id]!} alt={`${g.title} for v${look!.version}`} />}
        {(isOpen || (r.state === "fail" && g.kind === "command")) && r.out && <CodeBlock className="rl-out" code={r.out.split("\n").slice(-60).join("\n")} language="bash" filename={g.run ?? "Output"} maxHeight={240} wrap />}
        {g.kind === "locked" && (
          <div className="lr-acts">
            {r.state === "locked" && (
              <Button size="sm" variant="secondary" disabled={!look!.ready.ok || !!busy} title={look!.ready.ok ? "Unlocks Tag and publish" : `Not yet: ${look!.ready.left.join(", ")}`} loading={busy === "release.say"} onClick={() => void call("release.say", { version: look!.version })}>
                Release v{look!.version} now
              </Button>
            )}
            {r.state === "ready" && (
              <Button size="sm" disabled={!g.run} onClick={() => setPublish(true)}>
                Tag and publish
              </Button>
            )}
            {r.state === "fail" && (
              <Button size="sm" variant="secondary" onClick={() => setPublish(true)}>
                Try publishing again
              </Button>
            )}
            {r.state === "locked" && !look!.ready.ok && <span className="rl-left">Not yet: {look!.ready.left.join(", ")}</span>}
          </div>
        )}
      </StepRow>
    );
  };

  return (
    <div className="page lr-page" role="region" aria-label="Release">
      <div className="page-inner lr-inner">
        <h1 className="sr-only">Release</h1>
        {folders.length > 1 && (
          <div className="lr-top">
            <Select size="sm" aria-label="Project folder" value={root} options={folders.map((f) => ({ value: f, label: f.split(/[\\/]/).filter(Boolean).pop() ?? f, description: f }))} onChange={(v) => onPick?.(v)} />
          </div>
        )}
        <section className="lr-card lr-split rl-split">
          <div className="lr-left">
            <header className="lr-hd">
              <h2>{look ? `Release v${look.version}` : "Release"}</h2>
              {look && <span className="lr-where">{[look.checklist.name, look.name].filter(Boolean).join(" · ")}</span>}
              <span className="lr-sp" />
              {state && (
                <Badge tone={TONE[state.tone]} live={state.tone === "live"}>
                  {state.text}
                </Badge>
              )}
            </header>
            {!look && !error && (
              <ul className="lr-rows" aria-hidden>
                {[0, 1, 2, 3].map((i) => (
                  <li key={i} className="lr-row lr-skel">
                    <i />
                    <b />
                  </li>
                ))}
              </ul>
            )}
            {look && (
              <ol className="sm-list rl-gates" aria-label="Gates">
                {look.checklist.gates.map(gateRow)}
              </ol>
            )}
            {look && (
              <footer className="lr-foot">
                <Button size="sm" variant="secondary" disabled={running || !!busy} loading={busy === "release.run"} onClick={() => void call("release.run")}>
                  Check all
                </Button>
                {running && (
                  <Button size="sm" variant="ghost" onClick={() => void call("release.stop")}>
                    Stop
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => (setVersion(look.version), setEdit(true))}>
                  Change version
                </Button>
                <span className="lr-sp" />
                <span className="rl-from">
                  {where}
                  {look.source !== "repo" && (
                    <>
                      {" · "}
                      <button type="button" className="lr-link" onClick={() => void call("release.save").then(() => call("release.read", {}, ""))}>
                        Save as .friday/release.json
                      </button>
                    </>
                  )}
                </span>
              </footer>
            )}
          </div>
          <aside className="lr-right rl-right" aria-label="Release notes">
            {look?.notes.text ? (
              <div className="rl-notes md" dangerouslySetInnerHTML={{ __html: md(look.notes.text) }} />
            ) : (
              <div className="rl-notes">
                <h4>No release notes yet</h4>
                <p className="rl-quiet">{look?.notes.path ? `Write them at ${look.notes.path}.` : "This checklist names no notes file."}</p>
              </div>
            )}
            {look && (look.places.length > 0 || look.also.length > 0) && (
              <div className="rl-chips" aria-label="Where the changelog is">
                {look.places.map((p) => (
                  <span key={p.label} className={`rl-chip${p.ok ? " is-ok" : ""}`}>
                    {p.ok ? "✓ " : ""}
                    {p.label}
                  </span>
                ))}
                {look.also.map((a) => (
                  <span key={a} className="rl-chip">
                    {a}
                  </span>
                ))}
              </div>
            )}
          </aside>
        </section>
        {(error || look?.error) && (
          <p className="lr-error" role="alert">
            {error || look?.error}
          </p>
        )}
      </div>
      {look && (
        <AlertDialog
          open={publish}
          onOpenChange={setPublish}
          title={`Publish v${look.version}?`}
          description="This runs your publish command. It can tag and push, and can't be taken back from here."
          confirmLabel={`Publish v${look.version}`}
          danger
          onConfirm={() => call("release.publish", { version: look.version, confirm: true }).then((r) => (r ? undefined : Promise.reject(new Error("refused"))))}
        >
          <code className="rl-cmd">{look.checklist.gates.find((g) => g.kind === "locked")?.run?.replaceAll("{version}", look.version)}</code>
        </AlertDialog>
      )}
      <Dialog
        open={edit}
        onOpenChange={setEdit}
        title="Version"
        description="The version these gates are for. Approvals are kept per version."
        size="sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => (setVersion(""), void call("release.version", { version: "" }).then(() => setEdit(false)))}>
              Use the checklist's
            </Button>
            <Button size="sm" onClick={() => void call("release.version", { version }).then((r) => r && setEdit(false))}>
              Save
            </Button>
          </>
        }
      >
        <TextField label="Version" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="0.4.11" />
      </Dialog>
    </div>
  );
}

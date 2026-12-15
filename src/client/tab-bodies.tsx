import { lazy, Suspense, useMemo, type ReactNode } from "react";
import type { SessionState } from "../session/projection.js";
import { driverOf } from "../session/projection.js";
import type { DiffFile, Member, SessionEvent } from "../types.js";
import { MAIN_LANE } from "../types.js";
import type { Send } from "./useSession.js";
import type { Identity } from "./storage.js";
import type { Tab, TabKind } from "./tab-layout.js";
import type { TabKit } from "./Workbench.js";
import { SkeletonLines } from "./ui.js";
import { isLocal } from "./edition.js";
import { openInCode } from "./ide/mode.js";
import { Icon } from "./icons.js";
import { useNotebookEnv } from "./notebook-env.js";
import { openTab } from "./tab-open.js";
import { panelAgents, panelProof } from "./browser/panel-agents.js";

const PrPanel = lazy(() => import("./PrPanel.js").then((m) => ({ default: m.PrPanel })));
const VerifyPane = lazy(() => import("./VerifyPane.js").then((m) => ({ default: m.VerifyPane })));
const CanvasPane = lazy(() => import("./canvas-pane.js").then((m) => ({ default: m.CanvasPane })));
const WhiteboardPanel = lazy(() => import("./Whiteboard.js").then((m) => ({ default: m.WhiteboardPanel })));
const NotebookPanel = lazy(() => import("./NotebookPanel.js").then((m) => ({ default: m.NotebookPanel })));
const SheetPanel = lazy(() => import("./SheetPanel.js").then((m) => ({ default: m.SheetPanel })));
const SchematicPanel = lazy(() => import("./SchematicPanel.js").then((m) => ({ default: m.SchematicPanel })));

/**
 * What a tab group's tab shows, for every kind but the chat (TabGroups.tsx; Arun, 2026-12-05: "reuse existing components, do not
 * rebuild them"): the Files panel's viewer, a diff as Changes draws one, the side panel's Browser, Terminal, Changes, Pull request and
 * Check. Loaded on its own, with the first such tab: most threads never open one (bundle budget, client-bundle.test.ts).
 */
export interface BodyCtx {
  /** The side panel's pieces, from the session screen (Workbench.tsx TAB_KIT). */
  kit: TabKit;
  sid: string;
  invite: string;
  identity: Identity;
  state: SessionState;
  events: SessionEvent[];
  me: Member;
  send: Send;
  /** Showing now: the browser and the terminal keep quiet while put away. */
  shown: boolean;
  close: () => void;
  /** A file to open, from the terminal's errors. */
  openFile: (path: string, line?: number) => void;
  /** The browser's page, for its tab's name and its card; `raw`, where it is as kept (none while it follows the project). */
  onPage: (p: { url: string; title: string; raw?: string }) => void;
  /** The side panel on one of its panels: Changes from the pull request's files. */
  onPanel: (t: "files") => void;
  /** Another of the side panel's views, as a tab: Tasks' rows point at the terminal, the browser, Files and Changes. */
  openView: (k: TabKind) => void;
  /** The thread's own tasks over the Tasks tab's list (TaskBoard.tsx), as the side panel had them. */
  tasksTop?: ReactNode;
}

/** The change an agent made to a file: in what the session holds now, else the newest change set it was in. */
function changeOf(state: SessionState, events: SessionEvent[], path: string): { file: DiffFile; lane: string } | null {
  for (const [lane, d] of Object.entries(state.diffs)) {
    const f = d.files.find((x) => x.path === path);
    if (f) return { file: f, lane };
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const b = events[i]!.body;
    if (b.type !== "agent.diff") continue;
    const f = b.files.find((x) => x.path === path);
    if (f) return { file: f, lane: events[i]!.lane ?? MAIN_LANE };
  }
  return null;
}

/** A file's path over what shows it, as the mock has it: the folders quiet, the name in full. */
function PathHead({ path, code, notebook }: { path: string; /** The file in Code at this line, as the Files panel's own button has it. */ code?: { line?: number | undefined }; /** A .py Marimo notebook: the same file, in the notebook tab. */ notebook?: () => void }) {
  const cut = path.lastIndexOf("/");
  return (
    <div className="tg-path" title={path}>
      <span className="tg-path-text">
        {cut > 0 && <span className="tg-path-dir">{path.slice(0, cut + 1)}</span>}
        <span className="tg-path-name">{path.slice(cut + 1)}</span>
      </span>
      {/* This file, in Code, at the line it was opened at (Tree.tsx; Arun, 2026-11-19: "ensure code and agent platform can be
          interconnected and streamlined for easy passing of work"). */}
      {code && isLocal() && (
        <button type="button" className="icon-btn tiny tg-open-code" title="Open in Code" aria-label="Open in Code" onClick={() => openInCode(path, code.line)}>
          <Icon name="code" size={14} />
        </button>
      )}
      {/* A Python file in Marimo's own editor: the same file, live beside the code (Marimo's .py notebooks). The
          views menu's Marimo item creates the starter; this is how an existing one opens. */}
      {notebook && (
        <button type="button" className="icon-btn tiny tg-open-code" title="Open in Marimo" aria-label="Open in Marimo" onClick={notebook}>
          <Icon name="marimo" size={14} />
        </button>
      )}
    </div>
  );
}

function DiffBody({ path, ctx }: { path: string; ctx: BodyCtx }) {
  const { useFullFiles, DiffView, patchLines } = ctx.kit;
  const change = useMemo(() => changeOf(ctx.state, ctx.events, path), [ctx.state.diffs, ctx.events.length, path]); // eslint-disable-line react-hooks/exhaustive-deps
  const fetched = useFullFiles(change ? [change.file] : [], !!change);
  const file = fetched.files[0] ?? change?.file;
  if (!change || !file) {
    return (
      <div className="tg-file">
        <PathHead path={path} />
        <p className="tg-none">No change to this file in this thread.</p>
      </div>
    );
  }
  // The diff's own head names the file, as in Changes: no path row over it.
  return (
    <div className="tg-file" data-lane={change.lane}>
      <div className="tg-diff">
        {!file.patch && fetched.loading ? (
          <div className="tg-wait" aria-label="Fetching the change">
            <SkeletonLines lines={6} />
          </div>
        ) : (
          <DiffView path={path} change={file.status === "added" ? "added" : file.status === "deleted" ? "deleted" : file.status === "renamed" ? "renamed" : "modified"} lines={patchLines(file.patch ?? "")} defaultOpen maxHeight={100000} copyText={file.patch ?? ""} {...(file.truncated ? { status: "cut short" } : {})} />
        )}
      </div>
    </div>
  );
}

/**
 * The side panel's Tasks as a tab (TabGroups.tsx, its pieces from Workbench.tsx TAB_KIT; Arun, 2026-12-05, "side panel as tabs"): the same list, with the dev server and
 * what the agents left running asked for only while it shows, as the panel asks; a row pointing at another view opens that tab.
 */
function TasksTab({ kit, state, events, me, send, identity, sid, shown, top, onView }: { kit: TabKit; state: SessionState; events: SessionEvent[]; me: Member; send: Send; identity: Identity; sid: string; shown: boolean; /** The thread's own tasks, over the list (TaskBoard.tsx). */ top?: ReactNode; onView: (t: "tree" | "files" | "terminal" | "preview") => void }) {
  const { usePreviewInfo, useBackgroundTasks, hostApi, api, TasksPanel } = kit;
  const e = state.engines[MAIN_LANE] ?? Object.values(state.engines)[0];
  const devCwd = e?.cwd && !state.upload ? e.cwd : null;
  const dev = usePreviewInfo(identity, shown ? devCwd : null, shown ? sid : null, 3000);
  const bgTasks = useBackgroundTasks(identity, shown ? devCwd : null);
  const stopDev = async () => {
    try {
      if (devCwd) await hostApi(identity, "/api/runner/preview.stop", { method: "POST", body: JSON.stringify({ cwd: devCwd }) });
      else await api(identity, `/api/sessions/${sid}/preview.stop`, { method: "POST", body: JSON.stringify({}) });
    } catch {
      // Still running is what the list will go on saying.
    }
    window.dispatchEvent(new Event("acode:preview"));
  };
  return (
    <TasksPanel
      state={state}
      events={events}
      top={top}
      hasTop={!!top}
      onTab={onView}
      me={me}
      send={send}
      preview={dev}
      onStopPreview={() => void stopDev()}
      background={bgTasks.tasks}
      onStopBackground={(id) => void bgTasks.stop(id)}
      onStopCommand={(lane, command) =>
        void hostApi<{ stopped: number }>(identity, "/api/runner/command.stop", { method: "POST", body: JSON.stringify({ sid: state.id, lane, command }) }).then(
          (r) => !r.stopped && dispatchEvent(new CustomEvent("acode:notice", { detail: "That command had already finished." })),
          (err: Error) => dispatchEvent(new CustomEvent("acode:notice", { detail: err.message || "Couldn't stop that command." })),
        )
      }
      onOpenCommand={() => onView("terminal")}
    />
  );
}

/** The side panel's Browser in a tab, with who its notes go to and the latest check (browser/panel-agents.ts). */
function BrowserBody({ tab, ctx, cwd, asNote }: { tab: Tab; ctx: BodyCtx; cwd: string | null; asNote: boolean }) {
  const { sid, invite, identity, state, events, send } = ctx;
  const { PreviewPanel } = ctx.kit;
  const agents = useMemo(() => panelAgents(state), [state]);
  const proof = useMemo(() => panelProof(agents, events), [agents, events]);
  return <PreviewPanel shown={ctx.shown} identity={identity} cwd={cwd} sid={sid} invite={invite} send={send} onClose={ctx.close} bare asNote={asNote} onPage={ctx.onPage} page={{ id: tab.key, ...(tab.url ? { url: tab.url } : {}), ...(tab.ask ? { ask: tab.ask } : {}) }} agents={agents} proof={proof} />;
}

export default function TabBody({ tab, ctx }: { tab: Tab; ctx: BodyCtx }) {
  const notebookEnv = useNotebookEnv();
  const { sid, invite, identity, state, events, me, send } = ctx;
  const { WithPatches, FileView, PreviewPanel, TerminalPanel, ChangesPanel, CommitBox, ConflictBar, FilesPanel, GitPanel, reviewVia, TreePanel } = ctx.kit;
  const canDrive = me.role === "owner" || driverOf(state, MAIN_LANE)?.id === me.id || !driverOf(state, MAIN_LANE);
  const engine = state.engines[MAIN_LANE] ?? Object.values(state.engines)[0];
  const cwd = engine?.cwd ?? null;
  switch (tab.kind) {
    case "file": {
      const change = changeOf(state, events, tab.key);
      return (
        <WithPatches sid={sid} invite={invite}>
          <div className="tg-file">
            <PathHead
              path={tab.key}
              code={{ line: tab.line }}
              {...(/\.py$/i.test(tab.key) && isLocal() && notebookEnv === "marimo" ? { notebook: () => openTab({ sid, spec: { kind: "notebook", key: tab.key }, where: "beside" }) } : {})}
            />
            <FileView path={tab.key} {...(change ? { change } : {})} state={state} sid={sid} invite={invite} canEdit={false} viewer={me.role === "viewer"} {...(tab.line ? { line: tab.line } : {})} onDraft={() => {}} />
          </div>
        </WithPatches>
      );
    }
    case "diff":
      return (
        <WithPatches sid={sid} invite={invite}>
          <DiffBody path={tab.key} ctx={ctx} />
        </WithPatches>
      );
    case "browser":
      return <BrowserBody tab={tab} ctx={ctx} cwd={state.upload && !engine ? null : cwd} asNote={me.role === "viewer" || !canDrive} />;
    case "terminal":
      return <TerminalPanel events={events} onClose={ctx.close} bare send={send} canRun={canDrive} {...(cwd ? { cwd } : {})} sid={sid} invite={invite} onOpenFile={ctx.openFile} />;
    case "whiteboard":
      return (
        <Suspense fallback={null}>
          <WhiteboardPanel sid={sid} invite={invite} identity={identity} send={send} shown={ctx.shown} />
        </Suspense>
      );
    case "notebook": {
      const change = changeOf(state, events, tab.key);
      return (
        <Suspense fallback={null}>
          <NotebookPanel sid={sid} invite={invite} path={tab.key} {...(change ? { lane: change.lane } : {})} {...(cwd ? { cwd } : {})} state={state} send={send} identity={identity} shown={ctx.shown} />
        </Suspense>
      );
    }
    case "sheet": {
      const change = changeOf(state, events, tab.key);
      return (
        <Suspense fallback={null}>
          <SheetPanel sid={sid} invite={invite} path={tab.key} {...(change ? { lane: change.lane } : {})} {...(cwd ? { cwd } : {})} state={state} send={send} identity={identity} shown={ctx.shown} />
        </Suspense>
      );
    }
    case "schematic":
      return (
        <Suspense fallback={null}>
          <SchematicPanel path={tab.key} {...(cwd ? { cwd } : {})} identity={identity} shown={ctx.shown} />
        </Suspense>
      );
    case "changes":
      return (
        <ChangesPanel
          sid={sid}
          count={Object.values(state.diffs).reduce((n, d) => n + d.files.length, 0)}
          agents={
            <WithPatches sid={sid} invite={invite}>
              <FilesPanel state={state} events={events} onClose={ctx.close} bare ship={{ me, sid, invite, send }} />
            </WithPatches>
          }
          git={<GitPanel state={state} sid={sid} invite={invite} send={send} me={me} />}
          top={<ConflictBar state={state} events={events} sid={sid} invite={invite} send={send} me={me} />}
          foot={<CommitBox state={state} events={events} sid={sid} invite={invite} send={send} me={me} />}
        />
      );
    case "pr":
      return (
        <Suspense fallback={null}>
          <PrPanel state={state} events={events} sid={sid} invite={invite} send={send} me={me} shown={ctx.shown} onTab={ctx.onPanel} />
        </Suspense>
      );
    case "check":
      return (
        <Suspense fallback={null}>
          <VerifyPane
            sid={sid}
            invite={invite}
            state={state}
            events={events}
            steer={(l) => ((via) => (via ? (text: string) => void send({ type: via, text, ...(l !== MAIN_LANE ? { lane: l } : {}) }) : null))(reviewVia(state, me, l))}
            pick={isLocal() && me.role === "owner" && invite ? { invite, identity } : undefined}
            onTab={(t) => t === "files" && ctx.openView("changes")}
          />
        </Suspense>
      );
    case "tree":
      return (
        <WithPatches sid={sid} invite={invite}>
          <TreePanel state={state} events={events} sid={sid} invite={invite} onClose={ctx.close} bare send={send} me={me} jump={null} />
        </WithPatches>
      );
    case "tasks":
      return <TasksTab kit={ctx.kit} state={state} events={events} me={me} send={send} identity={identity} sid={sid} shown={ctx.shown} top={ctx.tasksTop} onView={(t) => ctx.openView(t === "tree" ? "tree" : t === "files" ? "changes" : t === "preview" ? "browser" : "terminal")} />;
    case "canvas":
      return (
        <Suspense fallback={null}>
          <CanvasPane sid={sid} invite={invite} state={state} events={events} send={send} />
        </Suspense>
      );
    default:
      return null;
  }
}

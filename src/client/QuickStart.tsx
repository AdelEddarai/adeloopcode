import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import type { Need } from "../needs-rank.js";
import { useAttention } from "./Attention.js";
import { api, uploadFile } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { useMachine } from "./local.js";
import { guessBranch, quickProjects, type QuickProject } from "./quick-guess.js";
import { ProjectHintLine, rememberStart, useProjectHint } from "./ProjectHint.js";
import { hostApi } from "./local.js";
import { parkedOf, resumed } from "../park.js";
import { titleFrom } from "./quick-send.js";
import { startSession } from "./start-session.js";
import { loadRecentFolders, loadRecents, saveRecents, type Identity, type RecentSession } from "./storage.js";
import { folderName } from "./Workspace.js";
import { helperFor, mateFor, projectFor, seenFrom, withSeen, type Seen, type SeenRaw } from "../beside.js";
import { loadBeside, saveBeside } from "./beside-settings.js";
import { Face, refreshTeam, useTeam, type Team } from "./Teammates.js";
import "./quick-start.css";

/**
 * The quick start's box (desktop-quick.ts; Arun, 2026-12-08, of the mock: "I like 5"). A line for the task; under it the guesses,
 * each a chip to change: the project you were last in, a new branch named from the words, the coding tool you use. Enter starts
 * it and leaves you where you were, ⌘↵ starts it and opens it, Esc puts the box away. Under the chips, the threads that need you
 * or are working, to carry on instead (↑↓ and Enter). Its own small page (?view=quickstart), not the app.
 */

type QuickApi = {
  size: (height: number) => void;
  hide: () => void;
  open: (sid: string, invite?: string) => void;
  started: (what: { sid: string; invite?: string; title: string; where: string }) => void;
  menu: (items: { id: string; label: string; sub?: string; checked?: boolean }[], at: { x: number; y: number }) => Promise<string | null>;
  onShown: (fn: (front: Shown | null) => void) => () => void;
  read?: (never: string[]) => Promise<SeenRaw | null>;
  unplaced?: () => void;
  shot?: () => Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string; settings?: boolean }>;
  screenSettings?: () => void;
  card?: (what: { sid: string; invite: string; lane: string; mate: string; task: string; kind?: string; after?: string }) => void;
};
const quickApi = (): QuickApi | undefined => (window as unknown as { fridayDesktop?: { quickStart?: QuickApi } }).fridayDesktop?.quickStart;

/** What the box was opened on: the app in front, and from Beside you's corner window (a failed command's Fix it or Why?) words
 *  to start with, whether to start them at once, and Plan for a look that changes nothing. */
type Shown = { app: string; text?: string; go?: boolean; mode?: "plan"; quiet?: boolean };

/** A chip's choices, in groups: the coding tools as tiles, crew mates and projects as rows. */
type PickItem = { id: string; label: string; sub?: string; icon?: ReactNode; checked?: boolean };
type PickGroup = { label?: string; grid?: boolean; items: PickItem[] };

/** Where a branch goes: a new one named from the words, or the folder as it is. */
type Where = { kind: "new" } | { kind: "folder" };

export function QuickStartRoot() {
  const [identity, setIdentity] = useState<Identity>({ id: "", name: "" });
  useEffect(() => {
    document.documentElement.classList.add("quick-view");
    void fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { user?: { id: string; name: string } } | null) => b?.user && setIdentity({ id: b.user.id, name: b.user.name }))
      .catch(() => {});
  }, []);
  return identity.id ? <QuickStart identity={identity} /> : null;
}

function QuickStart({ identity }: { identity: Identity }) {
  const q = quickApi();
  const [recents, setRecents] = useState<RecentSession[]>(loadRecents);
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === "mpa.sessions" && setRecents(loadRecents());
    addEventListener("storage", on);
    return () => removeEventListener("storage", on);
  }, []);
  const a = useAttention(identity, recents);
  const { state: machine } = useMachine(identity);

  // What you were on in the app in front when the box opened (beside-read.ts), unless Beside you is off or you dropped it.
  const [seen, setSeen] = useState<Seen | null>(null);
  // The app behind the box, and a picture of its window when you ask for one (beside-shot.ts): sent with the task, kept nowhere else.
  const [frontName, setFrontName] = useState("");
  const [shot, setShot] = useState<{ url: string; app: string } | null>(null);
  const [shooting, setShooting] = useState(false);
  const [shotSaid, setShotSaid] = useState<{ text: string; settings?: boolean } | null>(null);
  const takeShot = async () => {
    if (!q?.shot || shooting) return;
    setShooting(true);
    setShotSaid(null);
    const r = await q.shot().catch(() => ({ ok: false, error: "That didn't work." }) as const);
    setShooting(false);
    if (r.ok && r.url) setShot({ url: r.url, app: frontName });
    else setShotSaid({ text: r.error || "That didn't work.", settings: "settings" in r ? r.settings : false });
    box.current?.focus();
  };
  const shotFile = () => (shot ? [{ url: shot.url, mediaType: "image/png", filename: `${shot.app || "Screen"}.png` }] : undefined);
  const readSeen = useCallback(async (front: { app: string } | null) => {
    setSeen(null);
    const set = loadBeside();
    if (!front || !set.on || !q?.read) return;
    const raw = await q.read(set.never).catch(() => null);
    const s = raw ? seenFrom(raw) : null;
    setSeen(s?.note ? s : null);
  }, [q]);
  // A project a suggestion brought in that isn't among the recent ones (a clone just made, a folder a trace points into).
  const [extra, setExtra] = useState<QuickProject[]>([]);
  const projects = useMemo(() => {
    const got = quickProjects(recents, loadRecentFolders(), folderName);
    return [...got, ...extra.filter((x) => !got.some((p) => p.path === x.path))];
  }, [recents, extra]);
  const [projectPath, setProjectPath] = useState("");
  // The project of the folder you were in, when it's one of yours; else the one you were last in.
  const project = projects.find((p) => p.path === projectPath) ?? projectFor(seen?.folder, projects) ?? projects[0];
  const tools = ENGINE_TOOLS.filter((t) => machine.tools.some((x) => x.tool === t && x.path));
  const [tool, setTool] = useState<EngineTool | "">("");
  // The tool you started your last thread with, else the first one signed in.
  const lastTool = recents.map((r) => a.crews.get(r.sid)?.agents[0]?.tool).find((t): t is EngineTool => !!t && tools.includes(t as EngineTool));
  const toolNow: EngineTool | "" = tool && tools.includes(tool) ? tool : (lastTool ?? tools.find((t) => machine.tools.some((x) => x.tool === t && x.loggedIn === true)) ?? tools[0] ?? "");

  // The crew: a simple task goes to a crew mate, code to a coding tool (Arun, 2026-12-08).
  const team = useTeam(identity);
  const mates = team?.teammates ?? [];
  const [who, setWho] = useState<{ kind: "code" } | { kind: "mate"; id: string } | null>(null);
  const [text, setText] = useState("");
  const [where, setWhere] = useState<Where>({ kind: "new" });
  const branch = guessBranch(text);
  // Who takes it: your pick, else the words and the app (beside.ts), else what you picked last from this kind of app.
  const guessed = helperFor(text, seen);
  const helper = who?.kind ?? (guessed === "unsure" ? (seen ? loadBeside().byKind[seen.kind] : undefined) ?? "code" : guessed);
  // Which mate: the one you moved it to, else the one whose apps fit the words or the app, else your last, else the lead.
  const fit = helper === "mate" && who?.kind !== "mate" ? mateFor(mates, text, seen, loadBeside().mate, team?.lead ?? undefined) : null;
  const mate = helper === "mate" ? (who?.kind === "mate" ? mates.find((m) => m.id === who.id) : fit?.mate) : undefined;
  const toMate = !!mate;
  // A quiet suggestion of another project, from what was typed (spec 26 item 1, ProjectHint.tsx): never applied by itself.
  const hint = useProjectHint(identity, { text, projects, current: project?.path, front: seen?.folder, on: !toMate && !!projects.length });
  const [cloning, setCloning] = useState(false);
  const applyHint = (h: NonNullable<typeof hint.hint>) => {
    if ("path" in h) {
      if (!projects.some((p) => p.path === h.path)) setExtra((x) => [...x, { name: h.name, path: h.path }]);
      setProjectPath(h.path);
      return void box.current?.focus();
    }
    setCloning(true);
    hostApi<{ folder: { name: string; path: string } }>(identity, "/api/runner/clone", { method: "POST", body: JSON.stringify({ repo: h.clone }) })
      .then((r) => (setExtra((x) => [...x, { name: r.folder.name, path: r.folder.path }]), setProjectPath(r.folder.path)))
      .catch((e: Error) => setSaid(e.message))
      .finally(() => (setCloning(false), box.current?.focus()));
  };
  // One Friday agent (phase 5): one line says who takes it and where; Change (or ⇥) brings the chips.
  const decides = loadBeside().who === "friday";
  const [showChips, setShowChips] = useState(false);
  const openChips = () => {
    setShowChips(true);
    requestAnimationFrame(() => chips.current?.querySelector<HTMLButtonElement>("button")?.focus());
  };

  // Said only when the guesses really are your last thread's.
  const why = toMate
    ? "a simple task, so a crew mate takes it"
    : seen?.note && helper === "code"
      ? seen.kind === "terminal" && seen.bad ? "the failures go with it" : "what you were on goes with it"
      : !projectPath && !tool && !seen && recents[0]?.repos?.[0]?.path === project?.path ? "from your last thread" : "";

  // What needs you, then what is working: to carry on instead of starting.
  const sids = recents.map((r) => r.sid).join(",");
  const [needs, setNeeds] = useState<Need[]>([]);
  const loadNeeds = useCallback(async () => {
    const got = await api<{ items: Need[] }>(identity, "/api/needs-you", { method: "POST", body: JSON.stringify({ sids: sids ? sids.split(",") : [] }) }).catch(() => null);
    if (got) setNeeds(got.items.filter((n) => !n.putOff && n.kind !== "review" && n.where.sid));
  }, [identity, sids]);
  useEffect(() => void loadNeeds(), [loadNeeds]);
  const titleOf = (sid: string) => ((r) => (r ? r.alias || r.title : "A thread"))(recents.find((r) => r.sid === sid));
  const carry = useMemo(() => {
    const seen = new Set<string>();
    const out: { sid: string; title: string; state: "needs" | "working" | "parked"; said: string }[] = [];
    for (const n of needs) if (n.where.sid && !seen.has(n.where.sid)) (seen.add(n.where.sid), out.push({ sid: n.where.sid, title: titleOf(n.where.sid), state: "needs", said: "needs you" }));
    for (const w of a.working.values()) if (!seen.has(w.sid) && !a.needSids.has(w.sid)) (seen.add(w.sid), out.push({ sid: w.sid, title: titleOf(w.sid), state: "working", said: "working" }));
    // Parked chats (park.ts, spec 26 item 9), after what needs you and what is working: Enter resumes one.
    for (const r of parkedOf(recents)) if (!seen.has(r.sid)) (seen.add(r.sid), out.push({ sid: r.sid, title: r.alias || r.title, state: "parked", said: "parked" }));
    return out.slice(0, 3);
  }, [needs, a.working, a.needSids, recents]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState(-1);
  useEffect(() => setSel((s) => (s >= carry.length ? -1 : s)), [carry.length]);

  // Opened again: last time's words gone, the box focused, the lists read now.
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    return q?.onShown((front) => {
      void readSeen(front);
      setFrontName(front?.app ?? "");
      setShowChips(false);
      setShot(null);
      setShotSaid(null);
      setWho(front?.text ? { kind: "code" } : null);
      void refreshTeam(identity);
      setText(front?.text ?? "");
      going.current = front?.text && front.go ? { mode: front.mode, quiet: front.quiet } : null;
      setSaid("");
      setSel(-1);
      setWhere({ kind: "new" });
      setProjectPath("");
      setTool("");
      setRecents(loadRecents());
      dispatchEvent(new Event("friday:attention"));
      void loadNeeds();
      requestAnimationFrame(() => box.current?.focus());
    });
  }, [loadNeeds, readSeen]); // eslint-disable-line react-hooks/exhaustive-deps

  // As tall as what it shows: the window follows.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || !q) return;
    const ro = new ResizeObserver(() => q.size(Math.ceil(el.getBoundingClientRect().height) + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, [q]);

  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [started, setStarted] = useState<{ sid: string; invite: string; title: string } | null>(null);
  const openThread = (sid: string, invite?: string) => {
    // A parked chat opened from here is resumed: off Home's Parked, its back line set (the main window hears the list change).
    const kept = loadRecents();
    if (kept.some((r) => r.sid === sid && r.park)) saveRecents(kept.map((r) => (r.sid === sid ? resumed(r) : r)));
    if (q) return q.open(sid, invite);
    location.assign(`/?session=${encodeURIComponent(sid)}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`);
  };
  // A crew mate takes it: a thread of its own with the mate, the task sent there, and the card at the corner follows it.
  const startMate = async (andOpen: boolean) => {
    const task = text.trim();
    if (!task || !mate || busy) return;
    setBusy(true);
    setSaid("");
    try {
      const got = await api<Team & { room?: string }>(identity, "/api/teammates/rooms", { method: "POST", body: JSON.stringify({ thread: mate.id, name: titleFrom(task, 48) }), headers: { "Content-Type": "application/json" } });
      const room = got.rooms?.find((x) => x.id === got.room);
      const lane = room?.lanes[mate.id];
      if (!room || !lane) throw new Error(`Couldn't start a thread with ${mate.name}.`);
      const files = shotFile();
      const attachments = files ? await Promise.all(files.map((f) => uploadFile(room.sid, room.invite, identity.id, f))) : [];
      const sent = await api<{ seq: number }>(identity, `/api/sessions/${encodeURIComponent(room.sid)}/instruct?invite=${encodeURIComponent(room.invite)}`, { method: "POST", body: JSON.stringify({ text: withSeen(task, seen), lane, ...(attachments.length ? { attachments } : {}) }), headers: { "Content-Type": "application/json" } });
      const kept = loadBeside();
      saveBeside({ mate: mate.id, ...(seen ? { byKind: { ...kept.byKind, [seen.kind]: "mate" } } : {}) });
      setText("");
      setShot(null);
      void refreshTeam(identity);
      if (andOpen) {
        if (q) return q.open(room.sid, room.invite);
        return location.assign(`/?session=${encodeURIComponent(room.sid)}&invite=${encodeURIComponent(room.invite)}&agent=${encodeURIComponent(lane)}`);
      }
      if (q?.card) q.card({ sid: room.sid, invite: room.invite, lane, mate: mate.id, task, after: String(sent.seq) });
      else setStarted({ sid: room.sid, invite: room.invite, title: `${mate.name}: ${task.slice(0, 60)}` });
    } catch (e) {
      setSaid((e as Error).message || "That didn't start.");
    } finally {
      setBusy(false);
    }
  };
  const start = async (andOpen: boolean, mode?: "plan") => {
    if (toMate) return startMate(andOpen);
    const task = text.trim();
    if (!task || !project || !toolNow || busy) return;
    setBusy(true);
    setSaid("");
    try {
      const aside = where.kind === "new" && branch ? { branch, base: project.branch || "HEAD" } : undefined;
      if (seen) saveBeside({ byKind: { ...loadBeside().byKind, [seen.kind]: "code" } });
      rememberStart(task, project.path);
      const s = await startSession(identity, { path: project.path, tool: toolNow, text: withSeen(task, seen), worktree: where.kind === "new", ...(aside ? { aside } : {}), ...(mode ? { mode } : {}), ...(shot ? { files: shotFile() } : {}) });
      // On the main window's list now (it hears the change), so it is a sidebar row before it is opened.
      const kept = loadRecents();
      setShot(null);
      saveRecents([{ sid: s.sid, title: s.title, invite: s.invite, role: "owner", openedAt: Date.now(), repos: [{ name: project.name, path: project.path, live: true, ...(where.kind === "new" ? { worktree: true, ...(aside ? { branch: aside.branch } : {}) } : {}) }] }, ...kept.filter((r) => r.sid !== s.sid)]);
      setText("");
      const whereSaid = [project.name, where.kind === "new" ? aside?.branch : "in the folder", ENGINE_NAMES[toolNow]].filter(Boolean).join(" · ");
      if (andOpen) openThread(s.sid, s.invite);
      else if (q) q.started({ sid: s.sid, invite: s.invite, title: s.title, where: whereSaid });
      else setStarted({ sid: s.sid, invite: s.invite, title: s.title });
    } catch (e) {
      setSaid((e as Error).message || "That didn't start.");
    } finally {
      setBusy(false);
    }
  };

  // Opened from the corner window with Fix it or Why?: started as soon as what you were on is read and it's in one of your projects
  // (a command in a folder Friday doesn't know waits for you to pick one).
  const going = useRef<{ mode?: "plan"; quiet?: boolean } | null>(null);
  useEffect(() => {
    const g = going.current;
    if (!g || !seen || busy || !text.trim() || !toolNow) return;
    if (!projectFor(seen.folder, projects)) {
      // Out of sight, it can't ask which project: the corner window offers it instead.
      if (g.quiet) q?.unplaced?.();
      return void (going.current = null);
    }
    going.current = null;
    void start(false, g.mode);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // A chip's choices: Friday's own panel inside the box, under the chips (Arun, 2026-12-08: "get rid of native control and design
  // this nicer too"). The box grows to hold it; arrows move, Enter picks, Esc goes back to the chip.
  const [picker, setPicker] = useState<{ title: string; groups: PickGroup[]; onPick: (id: string) => void; from: HTMLElement } | null>(null);
  const pick = (el: HTMLElement, title: string, groups: PickGroup[], onPick: (id: string) => void) => {
    if (!groups.some((g) => g.items.length)) return;
    setPicker((p) => (p?.from === el ? null : { title, groups: groups.filter((g) => g.items.length), onPick, from: el }));
  };
  const closePicker = (back = true) => {
    const from = picker?.from;
    setPicker(null);
    if (back) requestAnimationFrame(() => (from?.isConnected ? from.focus() : box.current?.focus()));
  };
  const chips = useRef<HTMLDivElement>(null);

  // Who takes it: the coding tools, then the crew mates.
  const whoGroups: PickGroup[] = [
    { label: "Coding tools", grid: true, items: tools.map((t) => ({ id: `tool:${t}`, label: ENGINE_NAMES[t], icon: <EngineMark tool={t} size={15} />, checked: !toMate && t === toolNow })) },
    { label: "Crew mates", items: mates.map((m) => ({ id: `mate:${m.id}`, label: m.name, sub: m.role ? m.role.split("\n")[0]!.slice(0, 90) : undefined, icon: <Face seed={m.look ?? m.name} size={20} />, checked: toMate && m.id === mate?.id })) },
  ];
  const onWho = (id: string) => {
    if (id.startsWith("tool:")) return (setTool(id.slice(5) as EngineTool), setWho({ kind: "code" }));
    if (id.startsWith("mate:")) setWho({ kind: "mate", id: id.slice(5) });
  };
  const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  // While the computer is still being looked at, the box takes typing; only a look that found no tool says so.
  const nothing = toMate ? "" : !projects.length ? "Open a project in Friday first" : !tools.length && machine.mode !== "checking" ? "Install a coding tool in Friday first" : "";
  useEffect(() => {
    if (!nothing) box.current?.focus();
  }, [nothing]);
  return (
    <div ref={root} className="qs" role="dialog" aria-label="Start a task">
      {(seen || shot || (frontName && q?.shot)) && (
        <div className="qs-seen-row">
          {seen && (<span className="qs-seen" title={seen.folder ?? seen.url ?? ""}>
            <b>{seen.app}</b>
            {seen.parts.map((p, i) => (
              <span key={i} className={p === seen.bad ? "bad" : ""}>
                {p}
              </span>
            ))}
            <button type="button" className="qs-seen-x" aria-label={`Don't send what's in ${seen.app}`} onClick={() => (setSeen(null), box.current?.focus())}>
              <Icon name="x" size={11} />
            </button>
          </span>)}
          {shot ? (
            <span className="qs-seen qs-shot">
              <img src={shot.url} alt="" />
              <b>Picture of {shot.app || "the window"}</b>
              <button type="button" className="qs-seen-x" aria-label="Don't send the picture" onClick={() => (setShot(null), box.current?.focus())}>
                <Icon name="x" size={11} />
              </button>
            </span>
          ) : (
            frontName && q?.shot && (
              <button type="button" className="qs-shot-add" disabled={shooting} onClick={() => void takeShot()} title={`Send a picture of ${frontName}'s window with the task`}>
                <Icon name="image" size={13} />
                {shooting ? "Taking…" : seen ? "Picture" : `Add a picture of ${frontName}`}
              </button>
            )
          )}
        </div>
      )}
      {shotSaid && (
        <div className="qs-shot-said" role="status">
          {shotSaid.text}
          {shotSaid.settings && q?.screenSettings && (
            <button type="button" onClick={() => q.screenSettings!()}>
              Open Screen Recording settings
            </button>
          )}
        </div>
      )}
      <div className="qs-in">
        <span className="qs-mark" aria-hidden="true">
          <Icon name="plus" size={14} />
        </span>
        <textarea
          ref={box}
          className="qs-text"
          value={text}
          rows={1}
          placeholder={nothing || "What should an agent do?"}
          aria-label="Your task"
          maxLength={8000}
          disabled={!!nothing}
          onChange={(e) => {
            setText(e.target.value);
            setStarted(null);
            setSel(-1);
          }}
          onKeyDown={(e) => {
            // Mid-word in Chinese, Japanese or Korean, Enter picks the word and Escape drops it: neither is for the box.
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") return void (q ? q.hide() : setText(""));
            if (e.key === "Backspace" && !text && seen) return (e.preventDefault(), setSeen(null));
            if (e.key === "ArrowDown" && carry.length && !text.includes("\n")) return (e.preventDefault(), setSel((s) => Math.min(carry.length - 1, s + 1)));
            if (e.key === "ArrowUp" && sel >= 0) return (e.preventDefault(), setSel((s) => s - 1));
            // A suggestion showing: Tab takes it (one press), as its ⇥ says. Otherwise Tab changes the guesses.
            if (e.key === "Tab" && !e.shiftKey && hint.hint && !picker) return (e.preventDefault(), applyHint(hint.hint), hint.applied());
            if (e.key === "Tab" && !e.shiftKey) return (e.preventDefault(), decides && !showChips ? openChips() : chips.current?.querySelector<HTMLButtonElement>("button")?.focus());
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (sel >= 0 && carry[sel]) {
                const r = recents.find((x) => x.sid === carry[sel]!.sid);
                return openThread(carry[sel]!.sid, r?.invite);
              }
              void start(e.metaKey || e.ctrlKey);
            }
          }}
          style={{ height: "auto" }}
          onInput={(e) => {
            const t = e.currentTarget;
            t.style.height = "auto";
            t.style.height = `${Math.min(t.scrollHeight, 96)}px`;
          }}
        />
      </div>
      {!nothing && decides && !showChips && text.trim() && (
        <div className="qs-route" aria-live="polite">
          <span className="qs-route-t">
            Friday gives it to{" "}
            {mate ? (
              <>
                <b>
                  <Face seed={mate.look ?? mate.name} size={15} />
                  {mate.name}
                </b>
                <span className="qs-route-sep">·</span>
                {who?.kind === "mate" ? "your pick" : (fit?.why ?? "a simple task")}
              </>
            ) : toolNow ? (
              <>
                <b>
                  <EngineMark tool={toolNow} size={13} />
                  {ENGINE_NAMES[toolNow]}
                </b>
                <span className="qs-route-sep">·</span>
                {project?.name}
                {where.kind === "new" ? ", on a new branch" : ", in the folder"}
              </>
            ) : null}
          </span>
          <button type="button" className="qs-route-change" onClick={openChips}>
            <kbd aria-hidden="true">⇥</kbd>
            Change
          </button>
        </div>
      )}
      {!nothing && (!decides || showChips) && (
        <div ref={chips} className="qs-chips" onKeyDown={(e) => e.key === "Escape" && box.current?.focus()}>
          {mate && (
            <button type="button" className="qs-chip" aria-label={`Crew mate: ${mate.name}. Change who takes it`} aria-expanded={picker?.title === "Who takes it"} onClick={(e) => pick(e.currentTarget, "Who takes it", whoGroups, onWho)}>
              <Face seed={mate.look ?? mate.name} size={15} />
              <b>{mate.name}</b>
            </button>
          )}
          {!mate && (<>
          <button type="button" className="qs-chip" aria-label={`Project: ${project?.name ?? ""}. Change it`} aria-expanded={picker?.title === "Project"} onClick={(e) => pick(e.currentTarget, "Project", [{ items: projects.map((p) => ({ id: p.path, label: p.name, sub: p.path.replace(/^\/Users\/[^/]+/, "~"), icon: <Icon name="folder" size={14} />, checked: p.path === project?.path })) }], setProjectPath)}>
            <Icon name="folder" size={13} />
            <b>{project?.name}</b>
          </button>
          <button
            type="button"
            className={`qs-chip${where.kind === "new" ? " new" : ""}`}
            aria-label={`Branch: ${where.kind === "new" ? branch || "a new branch" : "the folder as it is"}. Change it`}
            aria-expanded={picker?.title === "Where it works"}
            onClick={(e) => pick(e.currentTarget, "Where it works", [{ items: [{ id: "new", label: branch ? `New branch: ${branch}` : "A new branch", sub: "A copy of its own, merged when you say", icon: <Icon name="gitBranch" size={14} />, checked: where.kind === "new" }, { id: "folder", label: "In the folder as it is", sub: "No branch of its own", icon: <Icon name="folder" size={14} />, checked: where.kind === "folder" }] }], (id) => setWhere(id === "folder" ? { kind: "folder" } : { kind: "new" }))}
          >
            <Icon name="gitBranch" size={13} />
            {where.kind === "new" ? branch ? <b className="mono">{branch}</b> : <b>New branch</b> : <b>In the folder</b>}
          </button>
          {toolNow && (
            <button type="button" className="qs-chip" aria-label={`Coding tool: ${ENGINE_NAMES[toolNow]}. Change who takes it`} aria-expanded={picker?.title === "Who takes it"} onClick={(e) => pick(e.currentTarget, "Who takes it", whoGroups, onWho)}>
              <EngineMark tool={toolNow} size={13} />
              <b>{ENGINE_NAMES[toolNow]}</b>
            </button>
          )}
          </>)}
          {why && <span className="qs-why">{why}</span>}
        </div>
      )}
      {!picker && !nothing && <ProjectHintLine state={hint} onApply={applyHint} tab busy={cloning} className="qs-hint" />}
      {picker && (
        <PickPanel
          title={picker.title}
          groups={picker.groups}
          onPick={(id) => {
            picker.onPick(id);
            closePicker(false);
            requestAnimationFrame(() => box.current?.focus());
          }}
          onClose={() => closePicker()}
        />
      )}
      {!picker && carry.length > 0 && !started && (
        <div className="qs-carry" role="listbox" aria-label="Or carry on">
          <div className="qs-carry-h">Or carry on</div>
          {carry.map((c, i) => (
            <button
              key={c.sid}
              type="button"
              role="option"
              aria-selected={i === sel}
              className={`qs-row${i === sel ? " sel" : ""}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => openThread(c.sid, recents.find((x) => x.sid === c.sid)?.invite)}
            >
              <i className={`qs-ring ${c.state}`} aria-hidden="true" />
              <span className="qs-row-t">{c.title}</span>
              <em>{c.said}</em>
            </button>
          ))}
        </div>
      )}
      {started && (
        <div className="qs-started" role="status">
          <Icon name="check" size={13} />
          <span>
            Started: <b>{started.title}</b>
          </span>
          <button type="button" className="btn ghost small" onClick={() => openThread(started.sid, started.invite)}>
            Open
          </button>
        </div>
      )}
      <div className="qs-foot">
        {said ? (
          <span className="qs-err" role="alert">
            {said}
          </span>
        ) : (
          <>
            {!(decides && !showChips) && (
              <span>
                <kbd>⇥</kbd>change a guess
              </span>
            )}
            <span>
              <kbd>{mac ? "⌘" : "Ctrl"}</kbd>
              <kbd>↵</kbd>start and open
            </span>
          </>
        )}
        <button type="button" className="qs-go" disabled={busy || !text.trim() || !!nothing} onClick={() => void start(false)}>
          <kbd>↵</kbd>
          {busy ? "Starting…" : "Start"}
        </button>
      </div>
    </div>
  );
}

/** The chip's panel: the chosen one marked, the keyboard on it from the start. */
function PickPanel({ title, groups, onPick, onClose }: { title: string; groups: PickGroup[]; onPick: (id: string) => void; onClose: () => void }) {
  const all = groups.flatMap((g) => g.items);
  const [at, setAt] = useState(() => Math.max(0, all.findIndex((x) => x.checked)));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus();
  }, []);
  useEffect(() => {
    root.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  let i = -1;
  return (
    <div
      ref={root}
      className="qs-pick"
      role="listbox"
      aria-label={title}
      tabIndex={-1}
      aria-activedescendant={`qs-pick-${at}`}
      onKeyDown={(e) => {
        const grid = groups.find((g) => g.items.includes(all[at]!))?.grid;
        const step = (n: number) => (e.preventDefault(), setAt((x) => Math.min(all.length - 1, Math.max(0, x + n))));
        if (e.key === "ArrowDown") return step(grid ? 2 : 1);
        if (e.key === "ArrowUp") return step(grid ? -2 : -1);
        if (e.key === "ArrowRight" && grid) return step(1);
        if (e.key === "ArrowLeft" && grid) return step(-1);
        if (e.key === "Enter" || e.key === " ") return (e.preventDefault(), all[at] && onPick(all[at]!.id));
        if (e.key === "Escape" || e.key === "Tab") return (e.preventDefault(), e.stopPropagation(), onClose());
      }}
    >
      <div className="qs-pick-h">
        <span>{title}</span>
        <kbd>esc</kbd>
      </div>
      {groups.map((g, gi) => (
        <div key={gi} className="qs-pick-g">
          {g.label && groups.length > 1 && <div className="qs-pick-gl">{g.label}</div>}
          <div className={g.grid ? "qs-pick-grid" : "qs-pick-list"}>
            {g.items.map((it) => {
              i += 1;
              const n = i;
              return (
                <div
                  key={it.id}
                  id={`qs-pick-${n}`}
                  data-i={n}
                  role="option"
                  aria-selected={it.checked ? true : false}
                  className={`qs-pick-o${n === at ? " at" : ""}${it.checked ? " on" : ""}`}
                  onMouseMove={() => n !== at && setAt(n)}
                  onClick={() => onPick(it.id)}
                >
                  {it.icon && <span className="qs-pick-i">{it.icon}</span>}
                  <span className="qs-pick-t">
                    <b>{it.label}</b>
                    {it.sub && <small>{it.sub}</small>}
                  </span>
                  {it.checked && <Icon name="check" size={13} className="qs-pick-c" />}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

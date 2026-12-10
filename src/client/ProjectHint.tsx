import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { quickProjects } from "./quick-guess.js";
import { folderName } from "./Workspace.js";
import { hintFor, learnAnswer, learnStart, NO_LEARNED, signalsOf, type CloneHint, type Hint, type HintProject, type Learned, type Where } from "../project-hint.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { loadRecentFolders, type Identity, type RecentSession } from "./storage.js";
import "./project-hint.css";

/**
 * The quiet project suggestion in the new-session box and the ⌘⇧Space box (spec 26 item 1; project-hint.ts decides it). Arun,
 * 2026-12-09: "Starting work should not be controlling like it should be a subtle hint or suggestion we don't want users to be annoyed
 * with us say for example picking the wrong thing". One muted line beside the folder: "payments-api? from the stack trace". A press (or
 * Tab, where the box sends it) applies it; × or simply ignoring it leaves the person's pick as it is. What it learned is kept on this
 * computer (both boxes are the same origin, so they share it).
 */

const KEY = "friday.projectHint";
export function loadLearned(): Learned {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? "") as Learned;
    return { keys: j.keys ?? {}, dismissed: j.dismissed ?? {} };
  } catch {
    return NO_LEARNED;
  }
}
const saveLearned = (l: Learned) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {}
};
/** A task started in a project: its tracker links now point there (the person's own choice is the correction). */
export const rememberStart = (text: string, project: string | null | undefined) => project && saveLearned(learnStart(loadLearned(), text, project));

export interface HintState {
  hint: Hint | CloneHint | null;
  /** Use it: the box sets the folder (or clones the repo) itself, from `hint`. */
  applied: () => void;
  dismiss: () => void;
}

/**
 * The suggestion for what is typed, asked a moment after typing stops. The computer is asked only when the text names a repo or a
 * path from a root (runner `hint.where`); everything else is read here.
 */
export function useProjectHint(identity: Identity, o: { text: string; projects: HintProject[]; current?: string | null; front?: string | null; on?: boolean }): HintState {
  const [where, setWhere] = useState<Where>({});
  const [gone, setGone] = useState("");
  const [learned, setLearned] = useState(loadLearned);
  // Read again at the start of each task: a start in this window or the other box (they share it) has taught it since.
  const fresh = !o.text.trim();
  useEffect(() => void (fresh && setLearned(loadLearned())), [fresh]);
  const asked = useRef("");
  const s = o.on === false ? null : signalsOf(o.text);
  const need = s && (s.repos.length || s.rel.length) ? JSON.stringify([s.repos, s.rel, o.projects.map((p) => p.path)]) : "";
  useEffect(() => {
    if (!need || asked.current === need) return;
    const t = setTimeout(() => {
      asked.current = need;
      const [repos, files, folders] = JSON.parse(need) as [string[], string[], string[]];
      void hostApi<Where>(identity, "/api/runner/hint.where", { method: "POST", body: JSON.stringify({ repos, files, folders }) }).then(
        (w) => setWhere(w),
        () => {},
      );
    }, 350);
    return () => clearTimeout(t);
  }, [need]); // eslint-disable-line react-hooks/exhaustive-deps
  const hint = o.on === false || !o.text.trim() ? null : hintFor({ text: o.text, projects: o.projects, current: o.current, front: o.front, where, learned });
  const id = hint ? ("path" in hint ? hint.path : `clone:${hint.clone}`) : "";
  // Dismissed: gone for this suggestion until it changes; and a new task starts with nothing dismissed.
  useEffect(() => void (!o.text.trim() && setGone("")), [o.text]);
  // Nothing to suggest for a moment (the words changed), or the folder changed: a later suggestion is a new one.
  useEffect(() => void (!id && setGone("")), [id]);
  useEffect(() => setGone(""), [o.current]);
  const shown = hint && id !== gone ? hint : null;
  return {
    hint: shown,
    applied: () => {
      if (!shown) return;
      const l = learnAnswer(learned, shown.kind, "applied");
      saveLearned(l);
      setLearned(l);
      setGone(id);
    },
    dismiss: () => {
      if (!shown) return;
      const l = learnAnswer(learned, shown.kind, "dismissed");
      saveLearned(l);
      setLearned(l);
      setGone(id);
    },
  };
}

/** The line itself: "payments-api? from the stack trace", the name a button, × beside it. `tab` says Tab applies it. */
export function ProjectHintLine({ state, onApply, tab, busy, className = "" }: { state: HintState; onApply: (h: Hint | CloneHint) => void; tab?: boolean; busy?: boolean; className?: string }) {
  const h = state.hint;
  if (!h) return null;
  const label = "path" in h ? h.name : h.clone;
  return (
    <span className={`p-hint ${className}`} role="status" aria-live="polite">
      <button type="button" className="p-hint-use" disabled={busy} title={"path" in h ? `Work in ${h.path}` : `Clone ${h.clone} to this computer`} onClick={() => (onApply(h), state.applied())}>
        <Icon name={"path" in h ? "folder" : "gitFork"} size={12} />
        {/* One piece of text, so the flex gap doesn't come between the name and its question mark. */}
        <span className="p-hint-name">
          {"path" in h ? null : busy ? "Cloning " : "Clone "}
          <b>{label}</b>?
        </span>
      </button>
      <span className="p-hint-why">{h.why}</span>
      {tab && <kbd aria-hidden="true">⇥</kbd>}
      <button type="button" className="p-hint-x" aria-label="Dismiss the suggestion" onClick={state.dismiss}>
        <Icon name="x" size={10} />
      </button>
    </span>
  );
}

/**
 * The hook and its line in one, for a box that loads it after the first screen (Code.tsx: test/client-bundle.test.ts budget). `tab`
 * is set to a function the box's Tab calls: true when it took a suggestion.
 */
export default function ProjectHintBox({ identity, text, recents, current, on, tab, onApply, busy }: { identity: Identity; text: string; /** The box's projects are read from these and the recent folders, as the ⌘⇧Space box's are. */ recents: RecentSession[]; current?: string | null; on?: boolean; tab: MutableRefObject<(() => boolean) | null>; onApply: (h: Hint | CloneHint) => void; busy?: boolean }) {
  const projects = useMemo(() => quickProjects(recents, loadRecentFolders(), folderName), [recents]);
  const state = useProjectHint(identity, { text, projects, current, on });
  tab.current = () => {
    if (!state.hint) return false;
    onApply(state.hint);
    state.applied();
    return true;
  };
  useEffect(() => () => void (tab.current = null), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <ProjectHintLine state={state} onApply={onApply} tab busy={busy} />;
}

import type { RecentSession } from "./storage.js";

/**
 * Threads dragged in the Code sidebar (Arun, 2026-12-06: "be able to drag threads into projects or around as well please like i want
 * to move the 'i want to make a new software app' thread into open work folder").
 *
 * What moving means. A project you made holds threads by a label on each (RecentSession.projectId), not by folder: moving a thread
 * into one, by a drag or by its menu's Move to project, sets that label and nothing else. Its folder, worktrees and changes stay
 * where they are, so nothing a thread has done can be lost by filing it; the project's rows already say each thread's own folder.
 * A folder's card (a repo's) is the folder its agents work in, so it takes no drop: putting a thread there would mean moving its
 * work, which a drag shouldn't do without a word. Recent takes a thread out of its project; one that works in a repo then goes
 * back to that repo's card, as it was before it was filed.
 *
 * A pinned thread shows only in Pinned, so moved into a project it is unpinned, or it would seem not to have moved. Pinned is the
 * one group with an order of its own (when each was pinned): pinned rows can be dragged into another order there. Every other
 * group is ordered by what needs you, what works and how recently, so there is no order to drag into.
 *
 * Smooth: the dragged thread and the lit target live here and on the elements themselves, never in React state, so a drag
 * redraws no part of the list as it moves (a redraw in dragstart can also cancel the drag in Chromium: sidebar-drag.ts).
 */

/** What a thread dropped somewhere becomes: the patch to its sidebar entry, or null when it would change nothing. */
export function movePatch(r: Pick<RecentSession, "projectId" | "pinnedAt">, to: string | undefined, projectIds: ReadonlySet<string>): Partial<RecentSession> | null {
  const filed = r.projectId && projectIds.has(r.projectId) ? r.projectId : undefined;
  if (to !== undefined && !projectIds.has(to)) return null;
  if (to === filed && !r.pinnedAt) return null;
  // Into a project: shown there, so out of Pinned. Out to Recent: out of its project and of Pinned too, where it would stay hidden.
  return { projectId: to, ...(r.pinnedAt ? { pinnedAt: undefined } : {}) };
}

/**
 * Where a pinned thread dragged onto another pinned row lands: a pinnedAt between that row and its neighbour on the side dropped
 * on, keeping every other pin as it is. Null when it would land where it is.
 */
export function pinnedAtFor(pinned: readonly Pick<RecentSession, "sid" | "pinnedAt">[], sid: string, onto: string, after: boolean): number | null {
  const list = [...pinned].sort((a, b) => a.pinnedAt! - b.pinnedAt!);
  const rest = list.filter((r) => r.sid !== sid);
  const at = rest.findIndex((r) => r.sid === onto);
  if (at < 0 || sid === onto || !list.some((r) => r.sid === sid)) return null;
  const i = after ? at + 1 : at;
  const order = [...rest.slice(0, i).map((r) => r.sid), sid, ...rest.slice(i).map((r) => r.sid)];
  if (order.every((s, k) => s === list[k]!.sid)) return null;
  const before = rest[i - 1]?.pinnedAt;
  const next = rest[i]?.pinnedAt;
  if (before === undefined) return next! - 1;
  if (next === undefined) return before + 1;
  return (before + next) / 2;
}

/** The thread being dragged now, from the sidebar, and where it was. */
let carried: { sid: string; pinned: boolean } | null = null;
export const carriedThread = () => carried;

/** The target lit now: one element at a time, marked by an attribute the stylesheet reads. */
let lit: Element | null = null;
export const litTarget = () => lit;
export function lightTarget(el: Element | null, how = "") {
  if (lit === el && (!el || el.getAttribute("data-drop-on") === how)) return;
  lit?.removeAttribute("data-drop-on");
  lit = el;
  el?.setAttribute("data-drop-on", how);
}

/**
 * A thread picked up: remembered here, the page marked (so Recent and New project show as targets, by the stylesheet), a small
 * drag image of its name instead of the whole row, and everything let go when the drag ends however it ends (Escape included).
 */
export function startThreadDrag(dt: DataTransfer, r: Pick<RecentSession, "sid" | "pinnedAt">, name: string) {
  carried = { sid: r.sid, pinned: !!r.pinnedAt };
  const ghost = document.createElement("div");
  ghost.className = "sb-drag-ghost";
  ghost.textContent = name;
  document.body.append(ghost);
  try {
    dt.setDragImage(ghost, 14, 14);
  } catch {
    /* the row as its own image */
  }
  setTimeout(() => ghost.remove(), 0);
  // After dragstart, never in it: a change to the page there can cancel the drag.
  setTimeout(() => carried && document.documentElement.setAttribute("data-thread-drag", ""), 0);
  const done = () => {
    carried = null;
    lightTarget(null);
    document.documentElement.removeAttribute("data-thread-drag");
    removeEventListener("dragend", done, true);
    removeEventListener("drop", dropped, true);
  };
  // A drop is heard here first (capture), before the target's own handler reads `carried`: let go a moment after.
  const dropped = () => setTimeout(done, 0);
  addEventListener("dragend", done, true);
  addEventListener("drop", dropped, true);
}

/** What the server says moving a thread to a folder would do (folder-move.ts), as the dialog says it. */
type FolderPlan = { kind: "clean" | "work"; title: string; body: string; action: string } | { kind: "refused"; title: string; body: string };

/**
 * A thread dropped on a folder's card, or picked from its menu's Move to folder: asked first, in the app's own confirm, with what
 * the server says will happen (folder-move.ts); refused, the reason is said in the app's notice. Moved, `done` gets the folders
 * its agents now work in, for the sidebar to file it under its new card.
 */
export async function askFolderMove(o: {
  get: (path: string, init?: RequestInit) => Promise<unknown>;
  sid: string;
  invite: string;
  title: string;
  to: string;
  ask: (c: { title: string; body?: string; action: string; danger?: boolean; icon?: "folder"; onConfirm: () => void }) => void;
  say: (text: string) => void;
  done: (repos: RecentSession["repos"]) => void;
}): Promise<void> {
  const base = `/api/sessions/${encodeURIComponent(o.sid)}/move-folder?invite=${encodeURIComponent(o.invite)}`;
  let plan: FolderPlan;
  try {
    plan = (await o.get(`${base}&to=${encodeURIComponent(o.to)}&title=${encodeURIComponent(o.title)}`)) as FolderPlan;
  } catch (e) {
    return o.say(`Couldn't move it: ${(e as Error).message}`);
  }
  if (plan.kind === "refused") return o.say(`${plan.title}. ${plan.body}`);
  o.ask({
    title: plan.title,
    body: plan.body,
    action: plan.action,
    danger: false,
    icon: "folder",
    onConfirm: () =>
      void (o.get(base, { method: "POST", body: JSON.stringify({ to: o.to, title: o.title }), timeout: 120_000 } as RequestInit) as Promise<{ repos?: RecentSession["repos"] }>).then(
        (r) => o.done(r.repos),
        (e: Error) => o.say(`Couldn't move it: ${e.message}`),
      ),
  });
}

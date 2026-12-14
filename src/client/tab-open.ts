import type { TabKind, TabSpec } from "./tab-layout.js";

/**
 * The side panel's views as tabs (Arun, 2026-12-05: "Side panel as tabs", Orca's centre): each panel of Workbench.tsx, by its name
 * there, and the tab kind that shows it. Git is a view of Changes; Preview is the Browser; Verify is the Check. Here, not in
 * tab-layout.ts, so the session screen's band menu has them without the tab groups' chunk.
 */
export const VIEW_KIND: Readonly<Record<string, TabKind>> = { overview: "tasks", files: "changes", git: "changes", tree: "tree", pr: "pr", terminal: "terminal", preview: "browser", whiteboard: "whiteboard", notebook: "notebook", sheet: "sheet", schematic: "schematic", verify: "check", canvas: "canvas" };

/**
 * Opening something as a tab in a session's tab groups (TabGroups.tsx; Arun, 2026-12-05, Orca's tabs): a file named in the chat,
 * a change in the reply's card, the browser on a page an agent started. Asked by event, so whatever asks needs nothing of the
 * session screen; answered only by a session showing tab groups, and false when none took it, so the caller does what it did
 * before (the side panel), as it does in a crew room, a Work session or the hosted edition.
 */
export const OPEN_TAB = "acode:open-tab";

/** The terminal tab's menu asking its terminal to split inside itself (Terminal.tsx): `{ place: the session, dir: "row" | "col" }`. */
export const TERM_SPLIT = "acode:term-split";

export interface OpenTabAsk {
  sid: string;
  spec: TabSpec;
  /** Beside the chat (split off to the right when the chat is alone), or in the group with the keyboard. */
  where?: "beside" | "focus";
  /** Opened by a single click: in italics, and replaced by the next one opened that way. */
  preview?: boolean;
  /** Opened by itself (a turn's Changes, a check, a page an agent serves): shown in its group, the keyboard left with the chat. */
  quiet?: boolean;
  /** And not by a person: behind the Thread tab where that is in front of its group (tab-layout.ts open). */
  behind?: boolean;
  /** Kept for the thread's groups when none has drawn yet (their chunk still loading): a side panel view asked for as the page opens. */
  queue?: boolean;
}

const waiting = new Map<string, OpenTabAsk[]>();

export function openTab(ask: OpenTabAsk): boolean {
  const ev = new CustomEvent<OpenTabAsk>(OPEN_TAB, { detail: ask, cancelable: true });
  dispatchEvent(ev);
  if (!ev.defaultPrevented && ask.queue) waiting.set(ask.sid, [...(waiting.get(ask.sid) ?? []), ask]);
  return ev.defaultPrevented || !!ask.queue;
}

/** What was asked of a thread's groups before they drew, taken once by them as they do. */
export function takeWaiting(sid: string): OpenTabAsk[] {
  const all = waiting.get(sid) ?? [];
  waiting.delete(sid);
  return all;
}

/**
 * A thread picked up to drop on a coding thread's tab groups (mock o3: two threads side by side): from its sidebar row or its tab in
 * the thread strip. Carries `{ sid, invite }` as JSON; the groups open its chat as a tab where it is let go.
 */
export const THREAD_DRAG = "application/x-acode-thread";
export const threadDrag = (dt: DataTransfer, sid: string, invite: string): void => dt.setData(THREAD_DRAG, JSON.stringify({ sid, invite }));

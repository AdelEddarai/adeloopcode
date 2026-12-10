import { call, type State } from "./Computers.js";
import type { MenuItem } from "./ui.js";
import { focusAgent } from "./agentFocus.js";

/**
 * Continue on… in a session's menus (spec 21): each of your computers, this one included, to move the session's coding agent to.
 * The list is the one Settings › Devices reads, kept here and read again each time a menu opens, so the submenu is there at once.
 */

let known: State | null = null;
let asking: Promise<void> | null = null;
export const refreshComputers = (): Promise<void> =>
  (asking ??= call<State>("/api/computers")
    .then((s) => void (known = s))
    .catch(() => {})
    .finally(() => (asking = null)));

/** One of your computers by the name it has here (what the lane and the move say), when the list has been read. */
export const computerName = (id: string): string | undefined => known?.computers.find((c) => c.id === id)?.name;

/** Whether there's anywhere else to go: another computer linked to this one. */
export const hasOtherComputers = (): boolean => (void refreshComputers(), !!known?.computers.length);

const said = (text: string) => void window.dispatchEvent(new CustomEvent("friday:notice", { detail: text }));

export async function continueOn(sid: string, to: string, toName: string, lane?: string): Promise<boolean> {
  said(`Moving this session to ${toName}…`);
  try {
    const r = await call<{ lane: string; toName: string; branch: string; changed: number; unpushed: number; resumed?: boolean; cloned?: boolean }>("/api/computers/continue", { method: "POST", body: JSON.stringify({ sid, to, ...(lane ? { lane } : {}) }) });
    // The box speaks to the agent there now, not to the copy it left (which would start again on the old computer).
    focusAgent(sid, r.lane);
    // Where it went, in a line (Arun, 2026-12-07: "Reduce secondary text"): what came with it shows in the chat and the side panel,
    // and only a fresh start there is worth saying, since it's the exception.
    said(`${r.cloned ? `Cloned and moved to ${r.toName}` : `Moved to ${r.toName}`}${r.branch ? ` on ${r.branch}` : ""}${r.resumed ? "" : ". Its coding tool starts fresh there"}`);
    return true;
  } catch (e) {
    said((e as Error).message);
    return false;
  }
}

/** The submenu: this computer and each linked one, offline ones greyed with why. */
export function continueOnItems(sid: string, lane?: string): MenuItem[] {
  void refreshComputers();
  if (!known) return [{ label: "Looking for your computers…", icon: "monitor", disabled: true, onSelect: () => {} }];
  const here = known.here ? [{ id: "", name: `${known.here.name} (this computer)`, connected: true, tools: known.here.tools }] : [];
  const rows: { id: string; name: string; connected: boolean; detail?: string }[] = [...here, ...known.computers.map((c) => ({ id: c.id, name: c.name, connected: c.connected, ...(c.detail ? { detail: c.detail } : {}) }))];
  // Two of yours with one name: the line under it tells them apart (its system, its host or address).
  const same = (n: string) => rows.filter((r) => r.name.replace(/ \(this computer\)$/, "") === n.replace(/ \(this computer\)$/, "")).length > 1;
  return [
    { heading: "Move its work to" },
    ...rows.map((c): MenuItem => ({
      label: c.name,
      icon: "monitor",
      title: "Its changes, unpushed commits and Claude Code or Codex conversation go with it.",
      ...(c.connected ? (c.detail && same(c.name) ? { sub: c.detail } : {}) : { disabled: true, sub: "Not connected" }),
      onSelect: () => void continueOn(sid, c.id, c.name.replace(/ \(this computer\)$/, ""), lane),
    })),
  ];
}

// Read once as the page loads (the open-source edition's own page asks its own Friday), so the first menu opened already knows.
if (typeof window !== "undefined" && typeof fetch === "function") void refreshComputers();

import { useEffect, useState } from "react";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

/**
 * Local models Friday starts itself (runner/local-launch.ts), as the message box's picker sees them: which are running or starting
 * now, read cheaply while a picker is open, and starting one picked while it's stopped ("Start and use").
 */

export type LocalPhase = "stopped" | "starting" | "running" | "failed";
export interface LocalRunning {
  id: string;
  phase: LocalPhase;
  progress: number;
  port: number | null;
  note?: string;
}

/** What's running, asked every second and a half while `on` (a picker open), else not at all. */
export function useLocalRunning(identity: Identity | undefined, on: boolean): Map<string, LocalRunning> {
  const [now, setNow] = useState<Map<string, LocalRunning>>(new Map());
  useEffect(() => {
    if (!on || !identity?.id) return;
    let live = true;
    const look = () =>
      hostApi<{ models: LocalRunning[] }>(identity, "/api/runner/models.local.running").then(
        (r) => live && setNow(new Map(r.models.map((m) => [m.id, m]))),
        () => {},
      );
    void look();
    const t = setInterval(look, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [on, identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return now;
}

/** The word a picker row says for a local model Friday runs: nothing when it's running, else what picking it does. */
export function localWord(r: LocalRunning | undefined): string {
  if (!r || r.phase === "stopped") return "Start and use";
  if (r.phase === "starting") return r.progress ? `Starting… ${r.progress}%` : "Starting…";
  if (r.phase === "failed") return "Didn't start · try again";
  return "";
}

/**
 * A stopped local model picked: started now, said in a notice, and said again when it's ready (or why it isn't). A message sent
 * before then waits for it on this computer (own-models.ts ownComplete), so nothing has to wait here.
 */
export function startForUse(identity: Identity, launch: string, name: string): void {
  const notice = (detail: string) => dispatchEvent(new CustomEvent("friday:notice", { detail }));
  notice(`Starting ${name}… messages wait for it.`);
  void hostApi(identity, "/api/runner/models.local.start", { method: "POST", body: JSON.stringify({ id: launch, force: true, wait: true }) }).then(
    () => notice(`${name} is ready.`),
    (e: Error) => notice(`${name} didn't start: ${e.message}`),
  );
}

/** A model chosen in Settings for the next new session (Use in a session), taken once by the new-session box. */
let pending = "";
export const setPendingModel = (choice: string) => void (pending = choice);
export const takePendingModel = () => {
  const p = pending;
  pending = "";
  return p;
};

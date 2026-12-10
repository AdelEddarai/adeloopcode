/**
 * Freehand (experimental; ../freehand.ts; Arun, 2026-12-06: "no benchmark but make it a mode or something (experimental)"): the
 * person's default, kept by Friday (GET/PUT /api/freehand) since every lane's turn reads it, and the words and tag every place that
 * shows it uses: Settings › Agents › Experimental (settings/freehand-row.tsx), the model menu's Access (AgentMenu.tsx) and the
 * hosted edition's access pill (Activity.tsx ReachPill). Light: the session screen loads it.
 */
import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import "./freehand.css";

export const FREEHAND_HELP = "Your coding tool works on its own: Friday adds no instructions, tools or nudges inside its turn.";

let current: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();
let asking: Promise<void> | null = null;

/** The default, read once and shared by every place that shows it; null while the first read is out. */
export function useFreehandDefault(identity: Identity): boolean | null {
  const [on, setOn] = useState<boolean | null>(current);
  useEffect(() => {
    listeners.add(setOn);
    if (current === null && identity.id && !asking)
      asking = api<{ on: boolean }>(identity, "/api/freehand")
        .then(
          (r) => ((current = r.on === true), listeners.forEach((l) => l(current!))),
          () => {},
        )
        .finally(() => (asking = null));
    return () => void listeners.delete(setOn);
  }, [identity.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return on;
}

/** Change it: shown at once, kept by Friday behind it (put back as it was if Friday refuses). */
export async function setFreehandDefault(identity: Identity, on: boolean): Promise<void> {
  const was = current ?? false;
  current = on;
  listeners.forEach((l) => l(on));
  try {
    current = (await api<{ on: boolean }>(identity, "/api/freehand", { method: "PUT", body: JSON.stringify({ on }) })).on === true;
  } catch (e) {
    current = was;
    throw e;
  } finally {
    listeners.forEach((l) => l(current!));
  }
}

/** The quiet tag beside its name: it is an experiment. */
export function ExperimentalTag() {
  return <span className="freehand-tag">Experimental</span>;
}

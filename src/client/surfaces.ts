/**
 * Which engineering surfaces are connected, for the views menus (TabGroups.tsx): the Spreadsheet item beside Board
 * appears only while the Excel connection answers, the Schematic item only while KiCad's does — the same rule as
 * Jupyter's item (jupyter-state.ts), read here from the one connections list every connector on the Plugins page
 * writes. Refreshed on the `acode:engtools` event the connectors dispatch after connect/disconnect.
 */
import { useEffect, useState } from "react";
import type { ConnectionView } from "../runner/connections.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

export interface SurfaceTools {
  excel: boolean;
  kicad: boolean;
  spice: boolean;
  arduino: boolean;
}

export const ENGTOOLS_EVENT = "acode:engtools";

/** Say an engineering connection changed (a Plugins connector): every listener re-reads the list. */
export function engtoolsChanged(): void {
  dispatchEvent(new Event(ENGTOOLS_EVENT));
}

let cache: SurfaceTools = { excel: false, kicad: false, spice: false, arduino: false };
let loadedFor: string | null = null;
const listeners = new Set<(t: SurfaceTools) => void>();

function setCache(t: SurfaceTools): SurfaceTools {
  cache = t;
  for (const fn of listeners) fn(t);
  return t;
}

const ofList = (servers: ConnectionView[]): SurfaceTools => {
  const ok = (id: string) => servers.some((s) => s.catalog === id && s.status?.ok);
  return { excel: ok("excel"), kicad: ok("kicad"), spice: ok("spice"), arduino: ok("arduino") };
};

/** Connected engineering surfaces now, without asking again. */
export function surfaceToolsNow(): SurfaceTools {
  return cache;
}

/** Re-read the connections list and derive which surfaces answer. */
export async function surfaceToolsRefresh(identity: Identity): Promise<SurfaceTools> {
  try {
    const l = await hostApi<{ servers: ConnectionView[] }>(identity, "/api/runner/connections");
    loadedFor = identity.id;
    return setCache(ofList(l?.servers ?? []));
  } catch {
    return setCache({ excel: false, kicad: false, spice: false, arduino: false });
  }
}

/** This computer's connected surfaces, kept current for whoever asks (menus). */
export function useSurfaceTools(identity: Identity | null | undefined): SurfaceTools {
  const [tools, setTools] = useState<SurfaceTools>(cache);
  useEffect(() => {
    const fn = (t: SurfaceTools) => setTools(t);
    listeners.add(fn);
    if (identity && loadedFor !== identity.id) void surfaceToolsRefresh(identity);
    const again = () => identity && void surfaceToolsRefresh(identity);
    addEventListener(ENGTOOLS_EVENT, again);
    return () => {
      listeners.delete(fn);
      removeEventListener(ENGTOOLS_EVENT, again);
    };
  }, [identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return tools;
}

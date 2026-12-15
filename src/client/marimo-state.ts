/**
 * Whether Marimo is connected on this computer, shared by the notebook panel, the views menus (its item beside
 * Board appears only when connected) and the Plugins connector. One cached reading, refreshed on the `acode:marimo`
 * event the connector dispatches after it starts, connects or stops a server. Local edition only.
 */
import { useEffect, useState } from "react";
import { isLocal } from "./edition.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

export interface MarimoConn {
  connected: boolean;
  url?: string;
  token?: string;
  managed?: boolean;
  rootDir?: string;
}

export const MARIMO_EVENT = "acode:marimo";

/** Say the Marimo connection changed (the Plugins connector, after start/connect/stop): every listener re-reads it. */
export function marimoChanged(): void {
  dispatchEvent(new Event(MARIMO_EVENT));
}

let cache: MarimoConn = { connected: false };
let loadedFor: string | null = null;
const listeners = new Set<(c: MarimoConn) => void>();

function setCache(c: MarimoConn): MarimoConn {
  cache = c;
  for (const fn of listeners) fn(c);
  return c;
}

/** The saved Marimo connection now, without asking again. */
export function marimoNow(): MarimoConn {
  return cache;
}

/** Apply a connection the runner just handed back (a start's own answer), so nobody re-probes for it. */
export function marimoSetCached(identity: Identity, c: MarimoConn): MarimoConn {
  loadedFor = identity.id;
  return setCache(c);
}

let inflight: { id: string; p: Promise<MarimoConn> } | null = null;

/** Ask the runner for the connection again (its server may have been started or stopped since). */
export async function marimoRefresh(identity: Identity): Promise<MarimoConn> {
  if (!isLocal()) return setCache({ connected: false });
  // Both hooks mounted in one tick used to fire the same probe twice; join the one already running.
  if (inflight?.id === identity.id) return inflight.p;
  const p = (async (): Promise<MarimoConn> => {
    try {
      const c = await hostApi<MarimoConn>(identity, "/api/runner/marimo.info");
      loadedFor = identity.id;
      return setCache(c && typeof c.connected === "boolean" ? c : { connected: false });
    } catch {
      return setCache({ connected: false });
    }
  })();
  inflight = { id: identity.id, p };
  try {
    return await p;
  } finally {
    if (inflight?.p === p) inflight = null;
  }
}

/** This computer's Marimo connection, kept current for whoever asks (menus, the panel). */
export function useMarimo(identity: Identity | null | undefined): MarimoConn {
  const [conn, setConn] = useState<MarimoConn>(cache);
  useEffect(() => {
    const fn = (c: MarimoConn) => setConn(c);
    listeners.add(fn);
    if (identity && isLocal() && loadedFor !== identity.id) void marimoRefresh(identity);
    const again = () => identity && void marimoRefresh(identity);
    addEventListener(MARIMO_EVENT, again);
    return () => {
      listeners.delete(fn);
      removeEventListener(MARIMO_EVENT, again);
    };
  }, [identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return conn;
}

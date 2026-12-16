/**
 * Whether Jupyter is connected on this computer, shared by the notebook panel, the views menus (the Jupyter item
 * beside Board appears only when connected) and the Plugins connector. One cached reading, refreshed on the
 * `acode:jupyter` event the connector dispatches after it starts, connects or stops a server. Local edition only:
 * a hosted browser has no Jupyter of its own to talk to.
 */
import { useEffect, useState } from "react";
import { isLocal } from "./edition.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

export interface JupyterConn {
  connected: boolean;
  url?: string;
  token?: string;
  managed?: boolean;
  rootDir?: string;
  /** Which kernel runtime the local JupyterLab is wired to. */
  runtime?: "local" | "colab" | "kaggle";
  /** Non-secret summary of a saved remote runtime (kind + host). */
  remote?: { kind: "colab" | "kaggle"; host: string };
  /** Why a saved remote runtime isn't answering right now. */
  error?: string;
}

export const JUPYTER_EVENT = "acode:jupyter";

/** Say the Jupyter connection changed (the Plugins connector, after start/connect/stop): every listener re-reads it. */
export function jupyterChanged(): void {
  dispatchEvent(new Event(JUPYTER_EVENT));
}

let cache: JupyterConn = { connected: false };
let loadedFor: string | null = null;
const listeners = new Set<(c: JupyterConn) => void>();

function setCache(c: JupyterConn): void {
  cache = c;
  for (const fn of listeners) fn(c);
}

/** The saved Jupyter connection now, without asking again. */
export function jupyterNow(): JupyterConn {
  return cache;
}

/** Apply a connection the runner just handed back (a start's own answer), so nobody re-probes for it. */
export function jupyterSetCached(identity: Identity, c: JupyterConn): JupyterConn {
  loadedFor = identity.id;
  return setCacheReturn(c);
}

let inflight: { id: string; p: Promise<JupyterConn> } | null = null;

/** Ask the runner for the connection again (its server may have been started or stopped since). */
export async function jupyterRefresh(identity: Identity): Promise<JupyterConn> {
  if (!isLocal()) return setCacheReturn({ connected: false });
  // Both hooks mounted in one tick used to fire the same probe twice; join the one already running.
  if (inflight?.id === identity.id) return inflight.p;
  const p = (async (): Promise<JupyterConn> => {
    try {
      const c = await hostApi<JupyterConn>(identity, "/api/runner/jupyter.info");
      loadedFor = identity.id;
      return setCacheReturn(c && typeof c.connected === "boolean" ? c : { connected: false });
    } catch {
      return setCacheReturn({ connected: false });
    }
  })();
  inflight = { id: identity.id, p };
  try {
    return await p;
  } finally {
    if (inflight?.p === p) inflight = null;
  }
}

function setCacheReturn(c: JupyterConn): JupyterConn {
  setCache(c);
  return c;
}

/** This computer's Jupyter connection, kept current for whoever asks (menus, the panel). */
export function useJupyter(identity: Identity | null | undefined): JupyterConn {
  const [conn, setConn] = useState<JupyterConn>(cache);
  useEffect(() => {
    const fn = (c: JupyterConn) => setConn(c);
    listeners.add(fn);
    if (identity && isLocal() && loadedFor !== identity.id) void jupyterRefresh(identity);
    const again = () => identity && void jupyterRefresh(identity);
    addEventListener(JUPYTER_EVENT, again);
    return () => {
      listeners.delete(fn);
      removeEventListener(JUPYTER_EVENT, again);
    };
  }, [identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return conn;
}

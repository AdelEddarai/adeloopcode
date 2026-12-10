import { useEffect, useSyncExternalStore } from "react";
import type { Identity } from "./storage.js";

/**
 * Which gated models (EngineModelInfo.gate) this person's account has, for the pickers: a gated model is listed only once its
 * gate is open. A gate's own module registers how it is read from the computer (`registerGate`), and the first picker to show
 * with someone signed in reads each once. Reading never runs a check of its own: that is the gate's setting's to do.
 */

const open = new Set<string>();
const loaders = new Map<string, (identity: Identity) => void>();
const subs = new Set<() => void>();
let version = 0;
let loadedFor = "";

export function setGateOpen(gate: string, on: boolean): void {
  if (open.has(gate) === on) return;
  if (on) open.add(gate);
  else open.delete(gate);
  version++;
  for (const s of subs) s();
}

export const gateOpen = (gate: string): boolean => open.has(gate);

export function registerGate(gate: string, load: (identity: Identity) => void): void {
  loaders.set(gate, load);
}

/** Whether each gate is open, kept current; given who is asking, each gate is read for them once. */
export function useGates(identity?: Identity): (gate: string) => boolean {
  useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => version);
  useEffect(() => {
    if (!identity?.id || loadedFor === identity.id) return;
    loadedFor = identity.id;
    for (const load of loaders.values()) load(identity);
  }, [identity?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return gateOpen;
}

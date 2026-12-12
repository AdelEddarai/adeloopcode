import { useCallback, useEffect, useState } from "react";
import { CloudIcon } from "lucide-react";
import { api } from "./api.js";
import { CloudConnect } from "./CloudConnect.js";
import { isLocal } from "./edition.js";
import type { Identity } from "./storage.js";

/**
 * The sign-in strip under the chat box on a new thread, above the phone QR
 * card (Code.tsx): one tap to link this computer to ACode Cloud. The words
 * say why it matters — synced sessions stay reachable from the phone even
 * with this laptop off, and ready models join the picker. Expanded, it is
 * the full CloudConnect card (server + token + disconnect).
 */

interface SyncState {
  configured: boolean;
  server: string | null;
  connected: boolean;
  connecting: boolean;
  owner: { name: string } | null;
  models: { id: string; label: string; free: boolean }[];
  error: string | null;
}

const tile = (tone: string) =>
  `flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`;

export function CloudSyncCard({ identity }: { identity: Identity }) {
  const [state, setState] = useState<SyncState | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await api<SyncState>(identity, "/api/local/cloud-link"));
    } catch {
      setState(null);
    }
  }, [identity]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  if (!isLocal() || !state) return null;

  const manage = (
    <button type="button" className="shrink-0 text-sm font-medium underline underline-offset-4" onClick={() => setOpen((v) => !v)}>
      {open ? "Hide" : "Manage"}
    </button>
  );

  const modelChips = state.models?.length ? (
    <div className="mt-2 flex flex-wrap gap-1 pl-12">
      {state.models.slice(0, 3).map((m) => (
        <span key={m.id} className="rounded-full bg-emerald-600/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          {m.label}
        </span>
      ))}
      {state.models.length > 3 && (
        <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] text-zinc-500 dark:bg-white/10">+{state.models.length - 3} more</span>
      )}
    </div>
  ) : null;

  return (
    <div className="mt-3">
      {state.connected ? (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 dark:border-emerald-400/20">
          <div className="flex items-center gap-3">
            <span className={tile("bg-emerald-600/15 text-emerald-700 dark:text-emerald-300")}>
              <CloudIcon className="size-[18px]" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium">Synced to ACode Cloud</span>
              {state.owner?.name ? <span className="text-zinc-500 dark:text-zinc-400"> · {state.owner.name}</span> : null}
              {state.models?.length ? (
                <span className="text-zinc-500 dark:text-zinc-400">
                  {" "}
                  · {state.models.length} ready model{state.models.length === 1 ? "" : "s"} in the picker
                </span>
              ) : null}
            </span>
            {manage}
          </div>
          {modelChips}
        </div>
      ) : state.configured ? (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
          <span className={tile("bg-amber-500/15 text-amber-600 dark:text-amber-400")}>
            <CloudIcon className="size-[18px] animate-pulse" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate">
            ACode Cloud: {state.connecting ? "connecting…" : "retrying…"}
            {state.error ? ` (${state.error})` : ""}
          </span>
          {manage}
        </div>
      ) : (
        <div className="rounded-2xl border border-black/10 px-4 py-3 dark:border-white/15">
          <div className="flex items-start gap-3">
            <span className={tile("bg-emerald-600/15 text-emerald-700 dark:text-emerald-300")}>
              <CloudIcon className="size-[18px]" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Sign in to ACode Cloud</p>
              <p className="mt-1 text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
                Link this computer once: your sessions sync to the cloud, so you can continue on your phone even when
                this laptop is off. Ready models (ERNIE, DeepSeek, Gemini) unlock in the model picker — no installs.
              </p>
              {!open && (
                <button
                  type="button"
                  className="mt-3 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background"
                  onClick={() => setOpen(true)}
                >
                  Sign in / link this computer
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {open && (
        <div className="mt-2">
          <CloudConnect identity={identity} />
        </div>
      )}
    </div>
  );
}

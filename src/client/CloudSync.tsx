import { useCallback, useEffect, useState } from "react";
import { CloudIcon } from "lucide-react";
import { api } from "./api.js";
import { CloudConnect } from "./CloudConnect.js";
import { isLocal } from "./edition.js";
import { Button } from "@/components/ui/button";
import type { Identity } from "./storage.js";
import "./phone.css";

/**
 * The sign-in strip under the chat box on a new thread, above the phone QR
 * card (Code.tsx), drawn in the phone card's own language (phone.css
 * pa-card/pa-ic/pa-body/pa-acts) so the two stack as one family: one tap to
 * link this computer to ACode Cloud, the words saying why — synced sessions
 * stay reachable from the phone even with this laptop off, and ready models
 * join the picker. Expanded, it is the full CloudConnect card.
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
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen((v) => !v)}>
      {open ? "Hide" : "Manage"}
    </Button>
  );

  return (
    <div className="mt-3">
      {state.connected ? (
        <section className="pa-card" data-step="synced" aria-label="ACode Cloud">
          <span className="pa-ic" data-tone="ok" aria-hidden="true">
            <CloudIcon className="size-4" />
          </span>
          <div className="pa-body">
            <h4>Synced to ACode Cloud</h4>
            <p>
              {state.owner?.name ? `${state.owner.name} · ` : ""}Sessions stay reachable from your phone, even with this
              laptop off.
              {state.models?.length
                ? ` ${state.models.length} ready model${state.models.length === 1 ? "" : "s"} in the picker.`
                : ""}
            </p>
            <div className="pa-acts">{manage}</div>
          </div>
        </section>
      ) : state.configured ? (
        <section className="pa-card" data-step="retrying" aria-label="ACode Cloud">
          <span className="pa-ic" aria-hidden="true">
            <CloudIcon className="size-4 animate-pulse" />
          </span>
          <div className="pa-body">
            <h4>ACode Cloud: {state.connecting ? "connecting…" : "retrying…"}</h4>
            <p>{state.error || "Keeping this computer linked on its own."}</p>
            <div className="pa-acts">{manage}</div>
          </div>
        </section>
      ) : (
        <section className="pa-card" data-step="signin" aria-label="Sign in to ACode Cloud">
          <span className="pa-ic" aria-hidden="true">
            <CloudIcon className="size-4" />
          </span>
          <div className="pa-body">
            <h4>Sign in to ACode Cloud</h4>
            <p>
              Link this computer once: sessions sync to the cloud, so you can continue on your phone even when this
              laptop is off. Ready models unlock in the picker too.
            </p>
            {!open && (
              <div className="pa-acts">
                <Button type="button" size="sm" onClick={() => setOpen(true)}>
                  Sign in / link this computer
                </Button>
              </div>
            )}
          </div>
        </section>
      )}
      {open && (
        <div className="mt-2">
          <CloudConnect identity={identity} />
        </div>
      )}
    </div>
  );
}

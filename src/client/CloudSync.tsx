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
 * pa-card/pa-mini/pa-body/pa-qr) with the same footprint: mini phone left,
 * QR-sized figure right. One tap links this computer to ACode Cloud; the
 * words say why — synced sessions stay reachable from the phone even with
 * this laptop off, and ready models join the picker. Expanded, it is the
 * full CloudConnect card (server + token + disconnect).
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

/** The brand tile at QR size, for the figure slot: Adeloop black tile, white mark inset (like the app icon). */
function BrandTile() {
  return (
    <svg viewBox="0 0 100 100" width={78} height={78} aria-hidden="true" style={{ borderRadius: 14 }}>
      <rect width="100" height="100" rx="22" fill="#000" />
      <g transform="translate(10,10) scale(0.8)" fill="#fff">
        <path d="M46 27 L51 27 L30 72 L18 72 Z M46 46 L50 46 L38 72 L30 72 Z M54 27 L49 27 L70 72 L82 72 Z M54 46 L50 46 L62 72 L70 72 Z" />
      </g>
    </svg>
  );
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
    <>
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
        <section className="pa-card" data-step="card" aria-label="Sign in to ACode Cloud">
          <span className="pa-mini" aria-hidden="true">
            <span className="r" />
            <span className="l" />
            <span className="l s" />
            <span className="c" />
            <span className="c g" />
          </span>
          <div className="pa-body">
            <div className="pa-kicker">
              <i aria-hidden="true" />
              New · syncs everywhere
            </div>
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
          <figure className="pa-qr">
            <BrandTile />
            <figcaption>Everywhere</figcaption>
          </figure>
        </section>
      )}
      {open && (
        <div className="mt-2">
          <CloudConnect identity={identity} />
        </div>
      )}
    </>
  );
}

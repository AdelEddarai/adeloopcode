import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { Button } from "@/components/ui/button";

/**
 * Settings › Devices › This computer: linking this computer to ACode Cloud
 * (local/cloud-link.ts). Paste the connect token from the dashboard once;
 * this computer then dials the cloud brain itself and stays linked, so
 * sessions started from the web or phone run this computer's tools.
 */

interface CloudLinkState {
  configured: boolean;
  server: string | null;
  connected: boolean;
  connecting: boolean;
  owner: { id: string; name: string } | null;
  machine: { name?: string } | null;
  tools: { tool: string }[];
  models: { id: string; label: string; free: boolean }[];
  error: string | null;
}

const DEFAULT_SERVER = "https://acode-proxy.acodesync.workers.dev";

const inputClass =
  "w-full rounded-xl border border-black/10 bg-transparent px-4 py-3 text-base outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40";

export function CloudConnect({ identity }: { identity: Identity }) {
  const [state, setState] = useState<CloudLinkState | null>(null);
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await api<CloudLinkState>(identity, "/api/local/cloud-link");
      setState(s);
      if (s.server) setServer(s.server);
    } catch {
      // The local server not answering yet: the card simply stays out.
      setState(null);
    }
  }, [identity]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5_000);
    return () => clearInterval(t);
  }, [load]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const s = await api<CloudLinkState>(identity, "/api/local/cloud-link", {
        method: "POST",
        body: JSON.stringify({ server, token }),
      });
      setState(s);
      setToken("");
      if (s.error && !s.connected) setError(s.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    try {
      const s = await api<CloudLinkState>(identity, "/api/local/cloud-link/disconnect", { method: "POST", body: "{}" });
      setState(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't disconnect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;

  const statusLine = !state.configured
    ? "Not linked. Create a connect token in your ACode dashboard (Connect a computer), then paste it here — this computer then answers sessions started from the web or your phone."
    : state.connected
      ? `Connected to ${state.server} as ${state.owner?.name ?? "your account"}${state.machine?.name ? ` · ${state.machine.name}` : ""} · ${state.tools.length} tool${state.tools.length === 1 ? "" : "s"} found here${state.models?.length ? ` · ${state.models.length} ready model${state.models.length === 1 ? "" : "s"} in the picker` : ""}`
      : state.connecting
        ? `Connecting to ${state.server}…`
        : `Saved (${state.server}) — retrying on its own. ${state.error ?? ""}`.trim();

  return (
    <div className="set-card2 flex flex-col gap-3" data-setting="cloud-link">
      <div>
        <p className="font-medium">ACode Cloud</p>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{statusLine}</p>
      </div>
      {state.configured && state.models.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {state.models.slice(0, 6).map((m) => (
            <span key={m.id} className="rounded-full bg-emerald-600/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {m.label}
            </span>
          ))}
          {state.models.length > 6 && (
            <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] text-zinc-500 dark:bg-white/10">+{state.models.length - 6} more</span>
          )}
        </div>
      )}

      {!state.configured && (
        <>
          <input
            aria-label="ACode Cloud address"
            className={inputClass}
            value={server}
            onChange={(e) => setServer(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <input
            aria-label="Connect token"
            className={inputClass}
            type="password"
            placeholder="Paste the connect token from your dashboard"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <div>
            <Button type="button" size="sm" disabled={busy || !token.trim()} onClick={() => void connect()}>
              {busy ? "Connecting…" : "Connect to ACode Cloud"}
            </Button>
          </div>
        </>
      )}

      {state.configured && (
        <div>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

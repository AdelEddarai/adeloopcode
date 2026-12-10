import { useState } from "react";
import { Icon } from "../icons.js";
import { openOutside } from "../openOutside.js";
import { Switch } from "../settings-kit.js";
import type { Identity } from "../storage.js";
import { useAutoUpdate } from "../tool-updates.js";
import { saveUsageSharing, useUsageSharing, WHAT } from "../UsageSharing.js";
import { useKeepAwake } from "../KeepAwake.js";
import { isLocal } from "../edition.js";
import { SetRow } from "./kit.js";

/**
 * Rows whose state lives in a file the first screen loads (the sidebar's machine card, its usage notice): drawn here, so Settings'
 * kit comes only with Settings.
 */

/** Coding tools › Keep them up to date: Friday updates a tool the way it was installed, never while it's working. */
export function AutoUpdateRow({ identity }: { identity: Identity }) {
  const u = useAutoUpdate(identity);
  if (!u) return null;
  return (
    <SetRow label="Keep them up to date" setting="tool-updates" meta={u.behind ? `${u.behind} behind` : undefined} help="Friday updates a coding tool when a newer version is out, the way it was installed, and never while it's working.">
      <AutoUpdateControl identity={identity} />
    </SetRow>
  );
}

export function AutoUpdateControl({ identity }: { identity: Identity }) {
  const u = useAutoUpdate(identity);
  return <Switch aria-label="Keep coding tools up to date" checked={!!u?.auto} disabled={!u} onCheckedChange={(on) => void u?.set(on)} />;
}

/** Storage & data › Privacy: the open-source edition's anonymous counts (../usage.ts says what is sent and what never is). */
export function UsageSharingRow() {
  const s = useUsageSharing();
  const [error, setError] = useState("");
  return (
    <SetRow
      label="Share anonymous usage"
      setting="share-usage"
      help="How often Friday is opened, sessions started, and which coding tools it finds, with a random id for this install. Never your code, prompts, files, paths or accounts."
      sub={s?.offBy ? `Off: ${s.offBy} is set where Friday runs.` : error ? <span className="set-row-sub-bad">{error}</span> : undefined}
    >
      <button type="button" className="usage-what" onClick={() => void openOutside(WHAT)}>
        What's sent <Icon name="external" size={12} />
      </button>
      <UsageSharingControl onError={setError} />
    </SetRow>
  );
}

export function UsageSharingControl({ onError }: { onError?: (e: string) => void }) {
  const s = useUsageSharing();
  return (
    <Switch
      aria-label="Share anonymous usage"
      checked={!!s && s.on && !s.offBy}
      disabled={!s || !!s.offBy}
      onCheckedChange={(on) => {
        onError?.("");
        void saveUsageSharing(on).then((ok) => ok || onError?.("Couldn't save that. Try again."));
      }}
    />
  );
}

/** Devices › This computer › Keep awake while agents run (the desktop app only): idle sleep only, the lid still sleeps it. */
export function KeepAwakeSetRow() {
  const k = useKeepAwake();
  if (!k) return null;
  return (
    <SetRow
      label="Keep awake while agents run"
      setting="keep-awake"
      sub={k.on && k.running ? "An agent is running, so it won't sleep when idle." : undefined}
      help={`It won't sleep when idle while an agent runs here. ${isLocal() ? "Closing the lid still sleeps it." : "Closing the lid still does: for that, add an always-on machine."}`}
    >
      <Switch aria-label="Keep this computer awake while agents run" checked={k.on} onCheckedChange={k.set} />
    </SetRow>
  );
}

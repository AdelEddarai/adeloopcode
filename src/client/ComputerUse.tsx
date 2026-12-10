import { useEffect, useState } from "react";
import { SetRow } from "./settings/kit.js";
import { Switch as Toggle } from "./settings-kit.js";
import type { ComputerStatus } from "../runner/computer.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

/**
 * Computer use on this computer (src/runner/computer.ts; Arun, 2026-11-05: "allowing computer use for the agents and crew too …
 * mac, windows and linux"): one row of Settings › Computer's "This computer" group, off until turned on. Under it, while on, what
 * the system still needs (macOS's Screen Recording and Accessibility, Linux's xdotool), with the one press that asks for it.
 */
export function ComputerUseRow({ identity, flush = false }: { identity: Identity; /** Its own group (Settings › Permissions), not under This computer's row: no indent. */ flush?: boolean }) {
  const [s, setS] = useState<ComputerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ask = (method: string, body?: Record<string, unknown>) =>
    hostApi<ComputerStatus>(identity, `/api/runner/${method}`, body ? { method: "POST", body: JSON.stringify(body) } : {}).then(setS, (e: Error) => setErr(e.message));
  useEffect(() => {
    void ask("computerUse");
    // Looked at again while something is still to allow: a permission given in System Settings shows here by itself.
    const t = setInterval(() => void hostApi<ComputerStatus>(identity, "/api/runner/computerUse").then(setS, () => {}), 4000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const set = async (on: boolean) => {
    setBusy(true);
    setErr("");
    await ask("computerUse.set", { on });
    // Turned on: the system's own prompts straight away, rather than at an agent's first try.
    if (on) await ask("computerUse.allow", {});
    setBusy(false);
  };
  return (
    // Agents › Permissions (the Settings redesign, 2026-12-04): what it allows behind the "?", and only what the system still
    // needs under it.
    <SetRow
      className={flush ? undefined : "pl-11"}
      label="Let agents use the screen"
      setting="computer-use"
      help={`Agents and your crew see the screen and use the mouse and keyboard on ${s.os}, for apps nothing else reaches. Each session asks you first, and a bar shows while one does, with Stop. Only your own agents, never a teammate's. Otherwise agents work only in the folders you give them.`}
      sub={
        (s.on && s.needs.length > 0) || err ? (
          <>
            {/* What the system still needs, as one notice with its button (Arun, 2026-11-16: "design better tooo"). */}
            {s.on && s.needs.length > 0 && (
              <span className="cu-needs" role="status">
                <Icon name="shield" size={14} className="cu-needs-mark" />
                <span className="cu-needs-text">
                  {s.needs.map((n) => (
                    <span key={n} className="cu-need">
                      {n}
                    </span>
                  ))}
                </span>
                {s.canAllow && (
                  <button type="button" className="btn small cu-allow" disabled={busy} onClick={() => void ask("computerUse.allow", {})}>
                    Allow…
                  </button>
                )}
              </span>
            )}
            {err && <span className="cu-need error">{err}</span>}
          </>
        ) : undefined
      }
    >
      <Toggle aria-label="Let agents use this computer" checked={s.on} disabled={busy} onCheckedChange={(on) => void set(on)} />
    </SetRow>
  );
}

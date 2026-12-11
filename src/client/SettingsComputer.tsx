import { GitHubConnect } from "./GitHubConnect.js";
import { CloudConnect } from "./CloudConnect.js";
import { MachineBadge } from "./MachineBadge.js";
import { pickedMachine, useMachine } from "./local.js";
import { ComputerUseRow } from "./ComputerUse.js";
import { isLocal } from "./edition.js";
import type { Identity } from "./storage.js";
import { AutoUpdateRow, KeepAwakeSetRow } from "./settings/rows.js";
import { SetRow, SetSection, Status } from "./settings/kit.js";
import { toolsReady } from "./tool-meters.js";
import { Switch } from "./settings-kit.js";
import { AlwaysOnRows } from "./always-on.js";

// ── Coding tools, Devices › This computer, Connections › GitHub, Agents › Permissions ──
// The pieces of Settings that read the computer Friday's agents run on (useMachine), placed on their pages since the redesign
// (Arun, 2026-12-04: "your mockups of settings ... is good").

/**
 * Coding tools › On this computer: keeping them up to date, then the tools themselves (MachineBadge's design A, Arun 2026-12-02:
 * each tool with its accounts and limits, the rest to install). The same list the new-session page shows, here so somebody can
 * sign in to Codex or change account without starting a session to find it.
 */
export function CodingToolsSection({ identity }: { identity: Identity }) {
  const { state: machine, refresh } = useMachine(identity);
  const here = machine.mode === "local" || machine.mode === "linked";
  return (
    <section className="set-sec set-sec-loose" id="set-on-this-computer" data-setting="tools" aria-labelledby="set-on-this-computer-h">
      <div className="set-sec-head">
        <h3 className="set-sec-title" id="set-on-this-computer-h">
          On this computer
        </h3>
      </div>
      {here && (
        <div className="set-card2">
          <AutoUpdateRow identity={identity} />
        </div>
      )}
      {/* Its own cards (design A), so no card around them; one card while there's no computer to list. */}
      <div className={here ? "set-computer cdt-page set-tools-list" : "set-card set-computer"}>
        <MachineBadge identity={identity} machine={machine} refresh={refresh} inline part="tools" />
      </div>
    </section>
  );
}

/** Coding tools' title badge: how many are ready, or how many need you (signed out), said in full on hover. */
export function ToolsReadyBadge({ identity }: { identity: Identity }) {
  const { state: machine } = useMachine(identity);
  if (machine.mode !== "local" && machine.mode !== "linked") return null;
  const r = toolsReady(machine.tools, null);
  if (r.needs.length) return <Status tone="warn" title={r.needs.join("\n")}>{`${r.needs.length} need${r.needs.length === 1 ? "s" : ""} you`}</Status>;
  return r.ready ? <Status tone="ok">{`${r.ready} ready`}</Status> : null;
}

/** Devices › This computer: its name, system and whether it's connected, then keeping it awake (desktop app only). */
export function ThisComputerSection({ identity }: { identity: Identity }) {
  const { state: machine, refresh } = useMachine(identity);
  return (
    <>
      <SetSection id="this-computer" title="This computer">
        <MachineBadge identity={identity} machine={machine} refresh={refresh} inline part="computer" />
        <KeepAwakeSetRow />
        {/* Linked to ACode Cloud (CloudConnect.tsx): this computer dials the brain and answers its sessions. */}
        {isLocal() && <CloudConnect identity={identity} />}
        {/* The crew, always on (spec 24): open at login, quitting with the crew working, plugged in, and where the crew runs. */}
        {isLocal() && <AlwaysOnRows identity={identity} Row={(p) => <SetRow {...p} />} Switch={(p) => <Switch {...p} />} />}
      </SetSection>
      {/* Where new sessions start: this computer, or a machine of yours that stays on, so agents keep running when this one shuts. */}
    </>
  );
}

/** Connections › GitHub: the login your agents clone, push and open pull requests with, through the computer they run on. */
export function GitHubRow({ identity }: { identity: Identity }) {
  const { state: machine } = useMachine(identity);
  if (machine.mode === "local" || machine.mode === "linked")
    return (
      <div className="set-gh2" data-setting="github">
        <GitHubConnect identity={identity} compact row />
      </div>
    );
  return <SetRow label="GitHub" setting="github" sub="Connect this computer first: GitHub signs in through the computer your agents run on." />;
}

/** Agents › Permissions: what agents may do on this computer beyond the folders you give them. */
export function PermissionsRows({ identity }: { identity: Identity }) {
  const { state: machine } = useMachine(identity);
  if (machine.mode === "local") return <ComputerUseRow identity={identity} flush />;
  return (
    <SetRow
      label="Let agents use the screen"
      setting="computer-use"
      sub={isLocal() ? "Friday's runner isn't answering yet." : "Open Friday on the computer agents run on to choose what they may do there."}
      help="Agents work in the folders you give them. What each session may do without asking is chosen in the box you start it from."
    />
  );
}

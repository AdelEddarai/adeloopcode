import { SafeRows } from "../eng/SafeRows.js";
import { useEffect, useState, type ReactNode } from "react";
import { SettingsGroup } from "@/components/dass";
import { Icon } from "../icons.js";
import { isLocal } from "../edition.js";
import type { Identity } from "../storage.js";
import type { WorkspaceUsage } from "../workspace-types.js";
import { Button } from "../settings-kit.js";
import {
  AccentControl,
  AwayRow,
  BackupRow,
  ChimeControl,
  ColourThemesRow,
  ContrastControl,
  DiagnosticsRow,
  DoneSoundControl,
  FontRow,
  HealthRow,
  HelpRows,
  LayoutControl,
  LimitAlertsControl,
  PhoneDoneControl,
  BriefSlackControl,
  ReduceMotionControl,
  ResetRow,
  ShortcutsControl,
  TextSizeControl,
  ThemeControl,
  themeSub,
  VersionRow,
} from "../SettingsPrefs.js";
import { LanguageControl, SendWhenStopControl, SpeechModelRow, SpeechRow, StartTalkingControl } from "../VoiceSettings.js";
import { CodingToolsSection, GitHubRow, PermissionsRows, ThisComputerSection } from "../SettingsComputer.js";
import { FreehandRow } from "./freehand-row.js";
import { BesideRows } from "./beside-row.js";
import { CoauthorRow } from "./coauthor-row.js";
import { OwnModelsSection } from "../OwnModels.js";
import { LocalModelsSection } from "../LocalModels.js";
import { EditorSettings } from "../ide/VsCodeSettings.js";
import { ChromeSettings } from "../ChromeSettings.js";
import { ComputersSettings } from "../ComputersSettings.js";
import { PoolSection, TailnetSection } from "../MachinePool.js";
import { StorageSection } from "../SettingsStorage.js";
import { ChannelsSection } from "../SettingsChannels.js";
import { PhoneSettings } from "../PhoneSettings.js";
import { BackdropMoreRows, BackdropRow } from "../SettingsBackdrop.js";
import { ProjectMemory } from "../ProjectMemory.js";
import { ChecksSettings } from "./ChecksSettings.js";
import { PrCommandsSettings } from "../PrCommandsSettings.js";
import { ShipSettings } from "../Tickets.js";
import { UsageSharingRow } from "./rows.js";
import { SetDialog, SetMore, SetRow, SetSection, Status } from "./kit.js";

/**
 * Settings' eight pages (Arun, 2026-12-04, approving the redesign mock), each cards of rows under plain headings. Every setting of
 * the 21 old sections is on one of them (Friday Work HQ/product/designs/settings-redesign/audit.md, "Where every current control
 * lands"); what each stores and does is as it was.
 */

/** A heading over a part that draws its own cards (the coding tools, your computers, storage): an anchor and a title, no card. */
export function SetHeading({ id, title, badge, children }: { id: string; title: ReactNode; badge?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-sec set-sec-loose" id={`set-${id}`} aria-labelledby={`set-${id}-h`}>
      <div className="set-sec-head">
        <h3 className="set-sec-title" id={`set-${id}-h`}>
          {title}
        </h3>
        {badge}
      </div>
      {children}
    </section>
  );
}

// How many rows Appearance's More holds: the backdrop's four are the open-source edition's (the hosted one has no backdrops).
const BACKDROP_MORE = 4;

export function GeneralPage({ identity }: { identity: Identity }) {
  return (
    <>
      <SetSection id="appearance" title="Appearance">
        <SetRow label="Theme" setting="theme" sub={themeSub()}>
          <ThemeControl />
        </SetRow>
        <SetRow label="Accent" setting="accent">
          <AccentControl />
        </SetRow>
        <SetRow label="Text size" setting="text-size">
          <TextSizeControl />
        </SetRow>
        <BackdropRow identity={identity} />
        <SetMore count={6 + BACKDROP_MORE}>
          <SetRow label="Contrast" setting="contrast" help="Firmer lines and greys.">
            <ContrastControl />
          </SetRow>
          <FontRow which="ui" />
          <FontRow which="code" />
          <SetRow label="Session layout" setting="layout" help="Focus gives the chat more room.">
            <LayoutControl />
          </SetRow>
          <SetRow label="Reduce motion" setting="reduce-motion" help="Less sliding and fading.">
            <ReduceMotionControl />
          </SetRow>
          <ColourThemesRow />
          <BackdropMoreRows />
        </SetMore>
      </SetSection>

      <SetSection id="notifications" title="Notifications">
        <AwayRow />
        <SetRow label="Chime when something needs me" setting="chime" help="One short sound, window open or not.">
          <ChimeControl />
        </SetRow>
        <SetRow label="Sound when an agent finishes" setting="done-sound" help="When it finishes somewhere you aren't looking. Never for the session on screen.">
          <DoneSoundControl />
        </SetRow>
        <SetRow label="A 5-hour limit passes 80%" setting="limit-alerts" help="Once a window, for any coding tool, with when it resets.">
          <LimitAlertsControl />
        </SetRow>
        {isLocal() && (
          <SetRow label="Finished work on your phone" setting="phone-done" help="One push for everything that finished, at most this often. Needs the phone app paired.">
            <PhoneDoneControl identity={identity} />
          </SetRow>
        )}
        {isLocal() && (
          <SetRow label="Morning brief in Slack" setting="brief-slack" help="Also as a direct message from Friday's Slack app, when Slack is connected.">
            <BriefSlackControl identity={identity} />
          </SetRow>
        )}
      </SetSection>

      {/* Voice input (VoiceSettings.tsx): this computer's Friday only. */}
      {isLocal() && (
        <SetSection id="voice" title="Voice">
          <SpeechRow />
          <SpeechModelRow identity={identity} />
          <SetRow label="Start talking" setting="start-talking" help="The mic in the box always works too.">
            <StartTalkingControl />
          </SetRow>
          <SetMore count={2}>
            <SetRow label="Language" setting="language">
              <LanguageControl />
            </SetRow>
            <SetRow label="Send when you stop" setting="send-when-stop" help="On: three words or more are sent as you stop; fewer wait in the box. Off: the words wait in the box for you to read first.">
              <SendWhenStopControl />
            </SetRow>
          </SetMore>
        </SetSection>
      )}

      {/* Beside you (spec 23): what ⌘⇧Space reads of the app you were in; the desktop app only. */}
      {isLocal() && typeof window !== "undefined" && !!(window as unknown as { fridayDesktop?: unknown }).fridayDesktop && (
        <SetSection id="beside" title="Beside you">
          <BesideRows />
        </SetSection>
      )}

      <SetSection id="keyboard" title="Keyboard">
        <SetRow label="Shortcuts" setting="shortcuts">
          <ShortcutsControl />
        </SetRow>
      </SetSection>
    </>
  );
}

export function ToolsPage({ identity, workspace, models }: { identity: Identity; workspace: WorkspaceUsage | null; /** Friday's own models, on a plan with Friday's agent (the hosted edition). */ models?: ReactNode }) {
  return (
    <>
      <CodingToolsSection identity={identity} />
      {models}
      <SetHeading id="models" title="Models">
        {/* Models on this computer that Friday starts itself (Arun, 2026-12-04: "spin up local models within Friday"). */}
        <LocalModelsSection identity={identity} />
        <div data-setting="own-models">
          <SettingsGroup className="set-own-models">
            <OwnModelsSection identity={identity} workspace={workspace} />
          </SettingsGroup>
        </div>
        {/* No Claude Mythos card here (Arun, 2026-12-06: "get rid of this"): Mythos still shows in the model menu when it's there. */}
      </SetHeading>
      {isLocal() && (
        <div data-setting="editor">
          <EditorSettings identity={identity} />
        </div>
      )}
    </>
  );
}

export function AgentsPage({ identity, solo, onUsage }: { identity: Identity; solo: boolean; onUsage: () => void }) {
  return (
    <>
      {/* Permissions and Usage first, the long Memory list after (Arun, 2026-12-04: "move this to the top in the agents tab page"). */}
      <SetSection id="permissions" title="Permissions">
        <PermissionsRows identity={identity} />
      </SetSection>
      {/* Usage is a page of its own: this says it leaves Settings (it sat in the list as if it were a section). */}
      <SetSection id="usage" title="Usage">
        <SetRow label="Limits, costs and tokens" setting="usage">
          <Button variant="outline" size="sm" onClick={onUsage}>
            Open Usage <Icon name="chevronRight" size={14} />
          </Button>
        </SetRow>
      </SetSection>
      {isLocal() && (
        <SetSection id="git" title="Git">
          <CoauthorRow />
        </SetSection>
      )}
      {/* Spec 26, item 12 (Arun, 2026-12-09): own accounts, protected paths, and the log of what went out as you. */}
      {isLocal() && (
        <SetSection id="safe" title="Safe at work">
          <SafeRows />
        </SetSection>
      )}
      {/* Experiments, off until turned on: Freehand (freehand.tsx; Arun, 2026-12-06). */}
      <SetSection id="experimental" title="Experimental">
        <FreehandRow identity={identity} />
      </SetSection>
      <SetHeading id="memory" title="Memory">
        <ProjectMemory identity={identity} />
      </SetHeading>
    </>
  );
}

export function ChecksPage({ identity }: { identity: Identity }) {
  return <ChecksSettings identity={identity} />;
}

interface ChromeState {
  browsers: { id: string; name: string; connected: boolean }[];
}

/** Friday for Chrome as one row: whether a Chrome is paired and connected, and Set up or Manage for the steps and pairing. */
function ChromeRow() {
  const [state, setState] = useState<ChromeState | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () =>
      void fetch("/api/chrome", { credentials: "same-origin" })
        .then((r) => (r.ok ? (r.json() as Promise<ChromeState>) : null))
        .then((s) => live && s && setState(s))
        .catch(() => {});
    read();
    const t = setInterval(read, open ? 4_000 : 15_000);
    return () => ((live = false), clearInterval(t));
  }, [open]);
  const on = state?.browsers.some((b) => b.connected);
  const paired = !!state?.browsers.length;
  return (
    <SetRow
      label="Chrome"
      setting="chrome"
      icon={<Icon name="globe" size={16} />}
      meta={paired ? state!.browsers.map((b) => b.name).join(", ") : undefined}
      help="Your crew mates in your own Chrome: ask about a page, share a tab for them to work in, take it back any time."
    >
      {state && <Status tone={on ? "ok" : paired ? "neutral" : "neutral"}>{on ? "Connected" : paired ? "Paired" : "Not set up"}</Status>}
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {paired ? "Manage" : "Set up"}
      </Button>
      <SetDialog open={open} onOpenChange={setOpen} title="Friday for Chrome" wide>
        <ChromeSettings />
      </SetDialog>
    </SetRow>
  );
}

export function ConnectionsPage({ identity }: { identity: Identity }) {
  return (
    <>
      <SetSection id="connections">
        <GitHubRow identity={identity} />
        {isLocal() && <ChromeRow />}
        <ChannelsSection identity={identity} />
      </SetSection>
      {/* /friday in pull request comments, under GitHub (pr-commands.ts): on your own computer, where its gh looks. */}
      {isLocal() && <PrCommandsSettings identity={identity} />}
      {isLocal() && <ShipSettings identity={identity} />}
    </>
  );
}

export function DevicesPage({ identity }: { identity: Identity }) {
  return (
    <>
      <ThisComputerSection identity={identity} />
      {/* Your phone: get the iPhone app, pair it, its notifications (PhoneSettings.tsx); in both builds since v0.4.15 (Arun, 2026-12-09). */}
      {isLocal() && <PhoneSettings />}
      {isLocal() && (
        <SetHeading id="other-computers" title="Other computers">
          <ComputersSettings />
        </SetHeading>
      )}
      {/* Your machines on Tailscale, and your computers as one pool of agent slots (MachinePool.tsx). */}
      {isLocal() && <TailnetSection />}
      {isLocal() && <PoolSection />}
    </>
  );
}

export function DataPage({ identity }: { identity: Identity }) {
  return (
    <>
      {isLocal() && (
        <SetHeading id="storage" title="Storage">
          <StorageSection identity={identity} />
        </SetHeading>
      )}
      <SetSection id="privacy" title="Privacy">
        {isLocal() ? <UsageSharingRow /> : null}
      </SetSection>
      <SetSection id="backup" title="Backup">
        <BackupRow />
      </SetSection>
      <SetSection id="reset" tone="danger">
        <ResetRow />
      </SetSection>
    </>
  );
}

export function AboutPage({ onReplayTour }: { onReplayTour?: () => void }) {
  return (
    <>
      <SetSection id="about">
        <VersionRow />
        {isLocal() && <HealthRow />}
        {isLocal() && <DiagnosticsRow />}
      </SetSection>
      <SetSection id="help" title="Help">
        <HelpRows {...(onReplayTour ? { onReplayTour } : {})} />
      </SetSection>
    </>
  );
}

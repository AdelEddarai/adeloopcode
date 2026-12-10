import type { ReactNode } from "react";
import { isLocal } from "../edition.js";
import type { Identity } from "../storage.js";
import {
  AccentControl,
  ChimeControl,
  ContrastControl,
  DoneSoundControl,
  LayoutControl,
  LimitAlertsControl,
  ReduceMotionControl,
  ShortcutsControl,
  TextSizeControl,
  ThemeControl,
  AwayControl,
} from "../SettingsPrefs.js";
import { LanguageControl, SendWhenStopControl, SpeechControl, StartTalkingControl } from "../VoiceSettings.js";
import { RecordClipsControl, ReviewControl, WalkControl, VerifyControl } from "./ChecksSettings.js";
import { AutoUpdateControl, UsageSharingControl } from "./rows.js";
import { FreehandControl } from "./freehand-row.js";

/**
 * Every setting, by the words someone might look for it by (Arun, 2026-12-04, the Settings redesign: "search that finds
 * individual settings"). A search lists the ones it finds under their page and card, each with its own control where it has a
 * simple one (a switch, a choice), so it changes from the results; the rest open their page at that row (`data-setting` there).
 */
export interface SettingDef {
  id: string;
  page: string;
  /** The card it is in, said under it in the results. */
  card: string;
  label: string;
  /** Other words it is found by. */
  words?: string;
  control?: (p: { identity: Identity }) => ReactNode;
  /** Only where this holds (this computer's Friday, say). */
  when?: () => boolean;
}

const local = () => isLocal();

export const SETTINGS: SettingDef[] = [
  // General › Appearance
  { id: "theme", page: "general", card: "Appearance", label: "Theme", words: "dark light mode system frosted glass look", control: () => <ThemeControl /> },
  { id: "accent", page: "general", card: "Appearance", label: "Accent", words: "colour color tint violet indigo teal rose", control: () => <AccentControl /> },
  { id: "text-size", page: "general", card: "Appearance", label: "Text size", words: "interface zoom scale bigger smaller compact large", control: () => <TextSizeControl /> },
  { id: "backdrop", page: "general", card: "Appearance", label: "Backdrop", words: "background wallpaper image picture video animated make", when: local },
  { id: "contrast", page: "general", card: "Appearance › More", label: "Contrast", words: "firmer lines greys", control: () => <ContrastControl /> },
  { id: "font-ui", page: "general", card: "Appearance › More", label: "Interface font", words: "typeface geist" },
  { id: "font-code", page: "general", card: "Appearance › More", label: "Code font", words: "typeface mono monospace" },
  { id: "layout", page: "general", card: "Appearance › More", label: "Session layout", words: "focus classic", control: () => <LayoutControl /> },
  { id: "reduce-motion", page: "general", card: "Appearance › More", label: "Reduce motion", words: "animation sliding fading", control: () => <ReduceMotionControl /> },
  { id: "colour-themes", page: "general", card: "Appearance › More", label: "Colour themes", words: "color theme dracula tokyo night catppuccin nord vs code vscode make your own import" },
  { id: "backdrop-dim", page: "general", card: "Appearance › More", label: "Backdrop dim", words: "background darker", when: local },
  { id: "backdrop-blur", page: "general", card: "Appearance › More", label: "Backdrop blur", words: "background soften", when: local },
  { id: "backdrop-motion", page: "general", card: "Appearance › More", label: "Backdrop motion", words: "background still animated", when: local },
  { id: "backdrop-folder", page: "general", card: "Appearance › More", label: "Backdrops folder", words: "background files", when: local },
  // General › Notifications
  { id: "away", page: "general", card: "Notifications", label: "Alert me when I'm away", words: "notifications banner alerts permission blocked allow macos test", control: () => <AwayControl /> },
  { id: "chime", page: "general", card: "Notifications", label: "Chime when something needs me", words: "sound audio notifications ping", control: () => <ChimeControl /> },
  { id: "done-sound", page: "general", card: "Notifications", label: "Sound when an agent finishes", words: "chime audio notifications done finished", control: () => <DoneSoundControl /> },
  { id: "limit-alerts", page: "general", card: "Notifications", label: "A 5-hour limit passes 80%", words: "usage limit alert notifications five hour", control: () => <LimitAlertsControl /> },
  { id: "phone-done", page: "general", card: "Notifications", label: "Finished work on your phone", words: "push phone done finished batched notifications", when: local },
  { id: "brief-slack", page: "general", card: "Notifications", label: "Morning brief in Slack", words: "slack dm brief morning", when: local },
  // General › Voice
  { id: "speech", page: "general", card: "Voice", label: "Speech to text", words: "voice microphone mic dictate dictation transcribe whisper offline own key", control: () => <SpeechControl />, when: local },
  { id: "speech-model", page: "general", card: "Voice", label: "Speech model", words: "voice transcribe whisper key server", when: local },
  { id: "start-talking", page: "general", card: "Voice", label: "Start talking", words: "voice hold tap option alt space shortcut microphone", control: () => <StartTalkingControl />, when: local },
  { id: "language", page: "general", card: "Voice › More", label: "Language", words: "voice speak", control: () => <LanguageControl />, when: local },
  { id: "send-when-stop", page: "general", card: "Voice › More", label: "Send when you stop", words: "voice dictation auto send", control: () => <SendWhenStopControl />, when: local },
  // General › Beside you
  { id: "beside", page: "general", card: "Beside you", label: "See what you're on", words: "beside you context terminal browser mail email front app quick start shortcut privacy read" , when: local },
  { id: "beside-who", page: "general", card: "Beside you", label: "Who takes a task", words: "beside you friday decides pick crew mate coding tool route agent who box", when: local },
  { id: "beside-place", page: "general", card: "Beside you", label: "Where Friday sits", words: "beside you notch dock taskbar corner island top place position menu bar", when: local },
  { id: "beside-notice", page: "general", card: "Beside you", label: "Notice failed commands", words: "beside you terminal iterm failed command tests error fix notice corner", when: local },
  { id: "beside-clip", page: "general", card: "Beside you", label: "Notice copied stack traces", words: "beside you clipboard copy stack trace exception error explain corner", when: local },
  { id: "beside-editors", page: "general", card: "Beside you", label: "Editor selections", words: "beside you vs code cursor windsurf editor extension selection errors problems", when: local },
  { id: "beside-habits", page: "general", card: "Beside you", label: "When a command fails", words: "beside you offer just do it never fix automatically habits learn tests build lint types", when: local },
  { id: "beside-quiet", page: "general", card: "Beside you", label: "Quiet hours", words: "beside you quiet hours night do not disturb focus", when: local },
  { id: "beside-pause", page: "general", card: "Beside you", label: "Pause", words: "beside you pause snooze resume hour tomorrow", when: local },
  { id: "beside-never", page: "general", card: "Beside you", label: "Never look at", words: "beside you privacy apps exclude ignore password bank", when: local },
  // General › Keyboard
  { id: "shortcuts", page: "general", card: "Keyboard", label: "Shortcuts", words: "keyboard keys hotkeys command", control: () => <ShortcutsControl /> },

  // Coding tools
  { id: "tool-updates", page: "tools", card: "On this computer", label: "Keep coding tools up to date", words: "update upgrade version auto", control: ({ identity }) => <AutoUpdateControl identity={identity} />, when: local },
  { id: "tools", page: "tools", card: "On this computer", label: "Coding tools and accounts", words: "claude code codex cursor copilot opencode antigravity sign in sign out account accounts login use for new" },
  { id: "add-tool", page: "tools", card: "On this computer", label: "Add a coding tool", words: "install download acp other agent junie kiro amp droid pi" },
  { id: "local-models", page: "tools", card: "Models", label: "Local models on this computer", words: "llama.cpp llama-server gguf start stop run spin up local model hugging face download get a model ollama lm studio context gpu layers port", when: local },
  { id: "own-models", page: "tools", card: "Models", label: "Your own models", words: "api key byok bring your own ollama lm studio local openai anthropic gemini groq deepseek mistral" },
  { id: "editor", page: "tools", card: "Editor", label: "Friday IDE", words: "editor vs code vscode install code", when: local },

  // Agents
  { id: "memory", page: "agents", card: "Memory", label: "Learn from every run", words: "memory lessons learned remember forget project brain" },
  { id: "computer-use", page: "agents", card: "Permissions", label: "Let agents use the screen", words: "computer use permission mouse keyboard control screen recording accessibility" },
  { id: "usage", page: "agents", card: "Usage", label: "Limits, costs and tokens", words: "usage budget spend cost plan tokens credits weekly" },
  { id: "freehand", page: "agents", card: "Experimental", label: "Freehand", words: "experimental shell only no instructions nudges system prompt harness bare", control: ({ identity }) => <FreehandControl identity={identity} /> },

  // Checks & review
  { id: "verify", page: "checks", card: "After each run", label: "Check finished work", words: "verify verified checks tests done proven", control: ({ identity }) => <VerifyControl identity={identity} />, when: local },
  { id: "review", page: "checks", card: "After each run", label: "Second review by", words: "review another agent cross codex reviewer", control: ({ identity }) => <ReviewControl identity={identity} />, when: local },
  { id: "walks", page: "checks", card: "Proof", label: "Walk the change in a browser", words: "walk browser page playwright e2e proof check", control: ({ identity }) => <WalkControl identity={identity} />, when: local },
  { id: "walk-phone", page: "checks", card: "Proof", label: "Walk at a phone's width too", words: "walk phone mobile 390", when: local },
  { id: "proof-clips", page: "checks", card: "Proof", label: "Recordings", words: "proof clip video recording record offer never ide", control: ({ identity }) => <RecordClipsControl identity={identity} />, when: local },
  { id: "proof-record", page: "checks", card: "Proof", label: "Recordings: offer, without asking, never", words: "proof pre-approved ask record offer", when: local },
  { id: "proof-before", page: "checks", card: "Proof clips", label: "Before and after", words: "proof clip", when: local },
  { id: "proof-pr", page: "checks", card: "Proof clips", label: "Add to pull requests", words: "proof clip gif pr", when: local },
  { id: "proof-phone", page: "checks", card: "Proof clips", label: "Also at phone width", words: "proof clip mobile 390", when: local },

  // Connections
  { id: "github", page: "connections", card: "Connections", label: "GitHub", words: "git login sign in pull request repos clone push token gh" },
  { id: "chrome", page: "connections", card: "Connections", label: "Chrome", words: "browser extension side panel tab share pair code", when: local },
  { id: "slack", page: "connections", card: "Connections", label: "Slack", words: "mention dm socket thread integration" },
  { id: "linear", page: "connections", card: "Connections", label: "Linear", words: "issue issues agent delegate assign integration" },

  // Devices
  { id: "this-computer", page: "devices", card: "This computer", label: "This computer", words: "machine connect connected runner" },
  { id: "keep-awake", page: "devices", card: "This computer", label: "Keep awake while agents run", words: "sleep idle caffeinate" },
  { id: "phone", page: "devices", card: "Phone", label: "Phone", words: "iphone ios mobile app testflight pair qr code let my phone connect", when: local },
  { id: "other-computers", page: "devices", card: "Other computers", label: "Other computers", words: "remote ssh host vm server linux mac mini always on add a computer paste link tunnel", when: local },
  { id: "tailnet", page: "devices", card: "On your tailnet", label: "Your machines on Tailscale", words: "tailscale tailnet magicdns vpn find machines link set up", when: local },
  { id: "agent-pool", page: "devices", card: "Agent slots", label: "Spread agent work across your computers", words: "pool slots scheduler machines concurrency cap parallel offline hand off", when: local },

  // Storage & data
  { id: "storage", page: "data", card: "Storage", label: "Storage", words: "disk space size clean up free delete copies worktrees trash cache", when: local },
  { id: "share-usage", page: "data", card: "Privacy", label: "Share anonymous usage", words: "privacy analytics telemetry tracking what's sent", control: () => <UsageSharingControl />, when: local },
  { id: "backup", page: "data", card: "Backup", label: "Settings file", words: "export import backup restore" },
  { id: "reset", page: "data", card: "Reset", label: "Reset settings", words: "defaults start over" },

  // About
  { id: "version", page: "about", card: "About", label: "Version", words: "friday update updates release notes what's new changelog restart" },
  { id: "health", page: "about", card: "About", label: "Health", words: "saving disk errors log size data folder", when: local },
  { id: "diagnostics", page: "about", card: "About", label: "Diagnostics", words: "copy log file bug report crash", when: local },
  { id: "setup", page: "about", card: "Help", label: "Set up again", words: "setup onboarding welcome intro tour" },
  { id: "feedback", page: "about", card: "Help", label: "Send feedback", words: "bug report issue github help" },
  { id: "star", page: "about", card: "Help", label: "Star Friday on GitHub", words: "github star", when: local },
];

/**
 * The settings a search finds: every word must start a word of the setting's label, its card, its page or its other words
 * ("mic" finds microphone, "phone" doesn't find Voice); failing that, those with the most of the words.
 */
export function settingsMatching(query: string, pages: { id: string; label: string }[]): SettingDef[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const shown = new Set(pages.map((p) => p.id));
  const label = (id: string) => pages.find((p) => p.id === id)?.label ?? "";
  const starts = (text: string, w: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text);
  const scored = SETTINGS.filter((s) => shown.has(s.page) && (!s.when || s.when())).map((s) => {
    const text = `${s.label} ${s.card} ${label(s.page)} ${s.words ?? ""}`.toLowerCase();
    // A word in the label counts for more: "sound" lists the two sounds before anything that only mentions one.
    const n = words.filter((w) => starts(text, w)).length;
    const inLabel = words.filter((w) => starts(s.label.toLowerCase(), w)).length;
    return { s, n, inLabel };
  });
  const best = Math.max(0, ...scored.map((x) => x.n));
  if (!best) return [];
  return scored
    .filter((x) => x.n === best)
    .sort((a, b) => b.inLabel - a.inLabel)
    .map((x) => x.s);
}

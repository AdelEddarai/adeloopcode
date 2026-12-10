import type { Icon } from "./icons.js";

/**
 * Settings' pages, by name, and how an old link finds one: what the app's start needs of Settings (App's routes, the command
 * palette), kept apart from the page itself so that loads only when Settings opens (Settings.tsx, lazy in App).
 *
 * Eight pages where there were 21 (Arun, 2026-12-04, approving the redesign mock: "your mockups of settings ... is good"): what
 * Friday looks like and tells you (General), the coding tools and models (Coding tools), what agents remember and may do
 * (Agents), what happens after a run (Checks & review), the services Friday talks to (Connections), this computer, your phone and
 * your other computers (Devices), what is kept and what leaves (Storage & data), and About, set apart. The hosted edition adds
 * its team pages under Workspace. Search finds single settings (settings/registry.tsx), not pages.
 */
export type Group = "Settings" | "Workspace" | "About";

export interface SectionDef {
  id: string;
  label: string;
  group: Group;
  icon: Parameters<typeof Icon>[0]["name"];
  /** What is on it, for the command palette and an old-style page search. */
  keywords: string;
}

export const SECTIONS: SectionDef[] = [
  { id: "general", label: "General", group: "Settings", icon: "sliders", keywords: "appearance theme dark light accent size font contrast motion layout backdrop notifications alerts chime sound voice microphone shortcuts keyboard" },
  { id: "tools", label: "Coding tools", group: "Settings", icon: "code", keywords: "coding tools claude code codex cursor accounts install update models own api key ollama editor ide" },
  { id: "agents", label: "Agents", group: "Settings", icon: "agent", keywords: "memory lessons learned permissions screen computer use usage limits tokens git commit co-author coauthor contributor" },
  { id: "checks", label: "Checks & review", group: "Settings", icon: "check", keywords: "checks verify review second proof clips record pull request" },
  { id: "connections", label: "Connections", group: "Settings", icon: "plug", keywords: "github chrome browser extension slack linear integration" },
  { id: "devices", label: "Devices", group: "Settings", icon: "server", keywords: "this computer keep awake sleep phone iphone pair other computers remote ssh host" },
  { id: "data", label: "Storage & data", group: "Settings", icon: "folder", keywords: "storage disk clean up trash privacy anonymous usage backup export import reset" },
  { id: "about", label: "About", group: "About", icon: "help", keywords: "version update release notes what's new health diagnostics log help feedback setup star github" },
];
export const GROUPS: Group[] = ["Settings", "Workspace", "About"];

/**
 * The pages a search finds by their own words: those holding the most of its words. Settings' own search finds single settings
 * (settings/registry.tsx); this is for the palette and tests.
 */
export function sectionsMatching<T extends { label: string; group: string; keywords: string }>(list: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const starts = (text: string, w: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text);
  const scored = list.map((s) => {
    const text = `${s.label} ${s.group} ${s.keywords}`.toLowerCase();
    return { s, n: words.filter((w) => starts(text, w)).length };
  });
  const best = Math.max(...scored.map((x) => x.n));
  return best ? scored.filter((x) => x.n === best).map((x) => x.s) : [];
}

/**
 * Every name a page has had, to the page it is on now: the 21 old sections (and the older tab names before them) keep working
 * in links, the palette and openSettings("voice"). ANCHORS says which card on that page the old name was, to scroll to.
 */
const ALIASES: Record<string, string> = {
  account: "general",
  appearance: "general",
  backdrop: "general",
  notifications: "general",
  voice: "general",
  shortcuts: "general",
  "coding-tools": "tools",
  "own-models": "tools",
  models: "tools",
  editor: "tools",
  memory: "agents",
  permissions: "agents",
  proof: "checks",
  "proof-clips": "checks",
  review: "checks",
  computer: "devices",
  machine: "devices",
  phone: "devices",
  "other-computers": "devices",
  computers: "devices",
  hosts: "devices",
  chrome: "connections",
  github: "connections",
  channels: "connections",
  slack: "connections",
  linear: "connections",
  privacy: "data",
  analytics: "data",
  storage: "data",
  backup: "data",
  updates: "about",
  help: "about",
  feedback: "about",
  integrations: "connections",
};

/** The card on its page an old section name was: its heading carries id `set-<anchor>`. */
export const ANCHORS: Record<string, string> = {
  appearance: "appearance",
  backdrop: "appearance",
  notifications: "notifications",
  voice: "voice",
  shortcuts: "keyboard",
  "coding-tools": "on-this-computer",
  "own-models": "models",
  models: "models",
  editor: "editor",
  memory: "memory",
  permissions: "permissions",
  proof: "proof-clips",
  "proof-clips": "proof-clips",
  computer: "this-computer",
  machine: "this-computer",
  phone: "phone",
  "other-computers": "other-computers",
  computers: "other-computers",
  hosts: "other-computers",
  chrome: "connections",
  github: "connections",
  channels: "connections",
  slack: "connections",
  linear: "connections",
  privacy: "privacy",
  analytics: "privacy",
  storage: "storage",
  backup: "backup",
  updates: "about",
  help: "help",
  feedback: "help",
};

/** A page by any name it has had. */
export function settingsSection(id: string | null | undefined): string {
  const s = ALIASES[id ?? ""] ?? id ?? "";
  return SECTIONS.some((x) => x.id === s) ? s : "general";
}

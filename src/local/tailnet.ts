import { execFile } from "node:child_process";
import net from "node:net";
import { builtinName, builtinTailnet } from "./tailnet-builtin.js";

/**
 * Your computers on Tailscale, found (Arun, 2026-12-06: "Also look into tailscale multi machine orchestration idk if we have it
 * already but check and build if needed").
 *
 * Friday already linked computers over Tailscale (its 100.x addresses and MagicDNS names are in every pairing link, and plain HTTP is
 * allowed only on them, join.ts), but it never looked at the tailnet itself: adding a computer meant knowing its name. Here the
 * tailnet is read with Tailscale's own CLI (`tailscale status --json`, the same JSON its LocalAPI serves), so Settings › Devices can
 * list each machine on it with its system and whether it is online, and say whether a Friday is there already.
 *
 * What it never does: link or reach anything by itself. A machine found here is added only by the ways that already ask the other
 * machine: a nearby offer (its person types the code, nearby.ts) or SSH with this person's own key (add-computer.ts). And only the
 * person's own machines are offered: one shared into the tailnet by someone else, or another person's in a company tailnet, is listed
 * as not theirs and can't be added.
 */

export interface TailnetPeer {
  /** Tailscale's stable node id. */
  id: string;
  /** Its host name, as Tailscale shows it. */
  name: string;
  /** Its MagicDNS name, without the trailing dot ("mac-mini.tail1234.ts.net"); "" with MagicDNS off. */
  dns: string;
  /** Its tailnet addresses, IPv4 first. */
  ips: string[];
  /** Its system as Tailscale says it: "macOS", "linux", "windows", "iOS", "android"... */
  os: string;
  online: boolean;
  /** This person's own: theirs in the tailnet (same user), or a tagged machine of the tailnet, and not shared in from outside. */
  mine: boolean;
  /** Tagged (owned by the tailnet, a server say) rather than by a person. */
  tagged: boolean;
  /** Shared into this tailnet from someone else's. */
  shared: boolean;
  /** When it was last seen, ms; null when Tailscale doesn't say (online now, or never). */
  lastSeen: number | null;
  /** Whose it is, as Tailscale names them, when it isn't this person's. */
  owner?: string;
}

export interface Tailnet {
  /** A tailscale CLI was found and answered. */
  installed: boolean;
  /** Connected to its tailnet now (BackendState Running). */
  running: boolean;
  /** Tailscale's own word for its state when it isn't running: "Stopped", "NeedsLogin"... */
  state?: string;
  /** The tailnet's name ("tail1234.ts.net"), when it says. */
  tailnet?: string;
  self?: TailnetPeer;
  peers: TailnetPeer[];
  /** Whose Tailscale it is: the one installed on this computer, or Friday's own (tailnet-builtin.ts) where none is. */
  source?: "system" | "builtin";
  /** Tailscale's own sign-in link, while it waits for one (NeedsLogin): opened in the person's browser, never read by Friday. */
  authUrl?: string;
}

const NONE: Tailnet = { installed: false, running: false, peers: [] };

type RawNode = {
  ID?: unknown;
  HostName?: unknown;
  DNSName?: unknown;
  OS?: unknown;
  UserID?: unknown;
  TailscaleIPs?: unknown;
  Online?: unknown;
  LastSeen?: unknown;
  Tags?: unknown;
  ShareeNode?: unknown;
};

const text = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

/** Tailscale's `status --json` as Friday uses it. Anything that isn't that JSON is no tailnet (installed, nothing more said). */
export function parseStatus(raw: string | object): Tailnet {
  let j: { BackendState?: unknown; AuthURL?: unknown; Self?: RawNode; Peer?: Record<string, RawNode>; User?: Record<string, { LoginName?: unknown; DisplayName?: unknown }>; CurrentTailnet?: { Name?: unknown; MagicDNSSuffix?: unknown } };
  try {
    j = typeof raw === "string" ? JSON.parse(raw) : (raw as typeof j);
  } catch {
    return { ...NONE, installed: true };
  }
  if (!j || typeof j !== "object") return { ...NONE, installed: true };
  const state = text(j.BackendState, 30);
  const selfUser = j.Self?.UserID;
  const users = j.User && typeof j.User === "object" ? j.User : {};
  const node = (n: RawNode, self = false): TailnetPeer | null => {
    if (!n || typeof n !== "object") return null;
    const ips = (Array.isArray(n.TailscaleIPs) ? n.TailscaleIPs : []).filter((a): a is string => typeof a === "string" && /^[\d.:a-f]{3,45}$/i.test(a));
    ips.sort((a, b) => Number(a.includes(":")) - Number(b.includes(":")));
    const tagged = Array.isArray(n.Tags) && n.Tags.length > 0;
    const shared = n.ShareeNode === true;
    const sameUser = selfUser !== undefined && n.UserID === selfUser;
    const mine = self || (!shared && (sameUser || tagged));
    // "0001-01-01T00:00:00Z" is Tailscale's "never".
    const seen = typeof n.LastSeen === "string" ? Date.parse(n.LastSeen) : NaN;
    const who = !mine && n.UserID !== undefined ? users[String(n.UserID)] : undefined;
    const owner = who ? text(who.DisplayName, 60) || text(who.LoginName, 80) : "";
    return {
      id: text(n.ID, 40) || ips[0] || text(n.HostName, 60),
      name: text(n.HostName, 60).replace(/[^\p{L}\p{N} '’._-]/gu, "") || text(n.DNSName, 60).split(".")[0] || "A machine",
      dns: text(n.DNSName, 120).replace(/\.$/, "").toLowerCase(),
      ips,
      os: text(n.OS, 20),
      online: self ? state === "Running" : n.Online === true,
      mine,
      tagged,
      shared,
      lastSeen: Number.isFinite(seen) && seen > 0 ? seen : null,
      ...(owner ? { owner } : {}),
    };
  };
  const self = j.Self ? node(j.Self, true) : null;
  const peers = Object.values(j.Peer && typeof j.Peer === "object" ? j.Peer : {})
    .map((n) => node(n))
    .filter((p): p is TailnetPeer => !!p && p.id !== self?.id)
    // Online first, then yours, then by name.
    .sort((a, b) => Number(b.online) - Number(a.online) || Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name))
    .slice(0, 200);
  const suffix = text(j.CurrentTailnet?.MagicDNSSuffix, 120) || text(j.CurrentTailnet?.Name, 120);
  // Only Tailscale's own login page: anything else in that field is never offered to open.
  const auth = text(j.AuthURL, 300);
  const authUrl = /^https:\/\/login\.tailscale\.com\/[\w/?=&.-]+$/.test(auth) && state !== "Running" ? auth : "";
  return { installed: true, ...(authUrl ? { authUrl } : {}), running: state === "Running", ...(state && state !== "Running" ? { state } : {}), ...(suffix ? { tailnet: suffix } : {}), ...(self ? { self } : {}), peers };
}

/** A tailnet system as a person says it. */
export function osName(os: string): string {
  const k = os.toLowerCase();
  return k === "macos" || k === "darwin" ? "macOS" : k === "linux" ? "Linux" : k === "windows" ? "Windows" : k === "ios" ? "iOS" : k === "android" ? "Android" : k === "freebsd" ? "FreeBSD" : os || "";
}

/** Whether Friday can run on a machine of this system (a phone or a tablet can't be one of your computers). */
export const runsFriday = (os: string): boolean => ["macos", "darwin", "linux", "windows"].includes(os.toLowerCase());

/** Whether Friday can set it up over SSH (macOS and Linux; on Windows, the command is pasted there). */
export const sshable = (os: string): boolean => ["macos", "darwin", "linux"].includes(os.toLowerCase());

/** Where the tailscale CLI may be: FRIDAY_TAILSCALE_BIN (a stand-in, for tests) first, the PATH, then each system's app. */
export function tailscaleBins(env = process.env, platform = process.platform): string[] {
  if (env.FRIDAY_TAILSCALE_BIN) return [env.FRIDAY_TAILSCALE_BIN];
  if (platform === "darwin") return ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"];
  if (platform === "win32") return ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe"];
  return ["tailscale", "/usr/bin/tailscale", "/usr/local/bin/tailscale"];
}

export type Run = (bin: string, args: string[]) => Promise<{ ok: boolean; out: string; missing: boolean }>;

const realRun: Run = (bin, args) =>
  new Promise((resolve) =>
    execFile(bin, args, { timeout: 4000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (e, out) =>
      // A status that exits non-zero still prints its JSON (stopped, logged out): what it printed is read either way.
      resolve({ ok: !e || !!String(out).trim(), out: String(out ?? ""), missing: (e as NodeJS.ErrnoException | null)?.code === "ENOENT" }),
    ),
  );

/** The tailnet as this computer's Tailscale sees it now; not installed when no CLI answers. A few seconds at most. */
export async function readTailnet(run: Run = realRun, bins = tailscaleBins(), builtin: { running: boolean; status(): Promise<object> } | null = builtinTailnet()): Promise<Tailnet> {
  for (const bin of bins) {
    const r = await run(bin, ["status", "--json"]);
    if (r.missing) continue;
    if (!r.out.trim()) return { ...NONE, installed: true, state: "NoState", source: "system" };
    return { ...parseStatus(r.out), source: "system" };
  }
  // None installed: Friday's own, when it runs (tailnet-builtin.ts).
  if (builtin?.running) {
    const st = await builtin.status().catch(() => null);
    if (st) return { ...parseStatus(st), source: "builtin" };
  }
  return NONE;
}

/** Whether Tailscale is installed on this computer (its CLI answers), whatever its state: Friday's own then never starts. */
export async function systemTailscale(run: Run = realRun, bins = tailscaleBins()): Promise<boolean> {
  for (const bin of bins) if (!(await run(bin, ["version"])).missing) return true;
  return false;
}

/** Whether something answers on a TCP port there: a Friday letting other computers in (its device listener), or SSH. */
export function answers(host: string, port: number, ms = 900): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: ms });
    const done = (ok: boolean) => (s.destroy(), resolve(ok));
    s.once("connect", () => done(true));
    s.once("timeout", () => done(false));
    s.once("error", () => done(false));
  });
}

/** What a tailnet machine is to this Friday, for its row and its one action. */
export type PeerFriday = "this" | "linked" | "open" | "listening" | "none" | "unknown";

export interface PeerView extends TailnetPeer {
  /** Friday there: linked to this one (with the computer's id), its page open (found by nearby), a listener answering, none, or not looked. */
  friday: PeerFriday;
  computer?: string;
  /** The nearby id to send a link offer to, when its page is open. */
  nearbyId?: string;
  /** What can be done from here: link it (a code typed there), set it up over SSH, or nothing (and why). */
  action: "link" | "ssh" | "command" | null;
  why?: string;
}

/**
 * Each tailnet machine with what Friday knows of it: one of your computers already linked (by its tailnet address or name), one whose
 * Friday page is open (nearby answered at its tailnet address), one where something listens on Friday's port, or none; and what to do.
 */
export function viewPeers(
  t: Tailnet,
  known: { linked: { id: string; address?: string; host?: string; name?: string }[]; nearby: { id: string; address: string }[]; listening: Set<string> },
): PeerView[] {
  return t.peers.map((p): PeerView => {
    const addrs = new Set(p.ips);
    const short = p.name.toLowerCase();
    // By its address, its host name, or the name Friday's own Tailscale gives it there (friday-<host>): linked through that, its address
    // here is the helper's 127.0.0.1.
    const c = known.linked.find((k) => (k.address && addrs.has(k.address)) || (!!k.host && (k.host.toLowerCase().replace(/\.local$/, "") === short || builtinName(k.host) === short)));
    const near = known.nearby.find((n) => addrs.has(n.address));
    const friday: PeerFriday = c ? "linked" : near ? "open" : p.ips.some((a) => known.listening.has(a)) ? "listening" : p.online ? "none" : "unknown";
    const base = { ...p, friday, ...(c ? { computer: c.id } : {}), ...(near ? { nearbyId: near.id } : {}) };
    if (!p.mine) return { ...base, action: null, why: p.shared ? `Shared with you${p.owner ? ` by ${p.owner}` : ""}` : `${p.owner ? `${p.owner}'s` : "Someone else's"}` };
    if (!runsFriday(p.os)) return { ...base, action: null, why: `${osName(p.os) || "It"} can't run Friday` };
    if (c) return { ...base, action: null };
    if (!p.online) return { ...base, action: null, why: "Offline" };
    if (near) return { ...base, action: "link" };
    return { ...base, action: sshable(p.os) ? "ssh" : "command" };
  });
}

/** Your online machines' tailnet IPv4 addresses, as last read: nearby asks them one by one when it looks (nearby.ts targets). */
let seen: string[] = [];
export const tailnetTargets = (): string[] => seen;
export function rememberTargets(t: Tailnet): void {
  seen = t.peers.filter((p) => p.mine && p.online && runsFriday(p.os)).flatMap((p) => p.ips.filter((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a))).slice(0, 100);
}

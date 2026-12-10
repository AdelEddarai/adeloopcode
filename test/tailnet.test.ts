// Your machines on Tailscale (src/local/tailnet.ts): what `tailscale status --json` says, read as Friday uses it; whose each machine
// is; what Friday knows of it; and what adding it takes. Nothing here is reached: the CLI is a stand-in function.
import assert from "node:assert/strict";
import test from "node:test";
import { osName, parseStatus, readTailnet, rememberTargets, runsFriday, tailnetTargets, tailscaleBins, viewPeers, type Run } from "../src/local/tailnet.js";

const STATUS = {
  BackendState: "Running",
  CurrentTailnet: { Name: "maya@example.com", MagicDNSSuffix: "tail1234.ts.net" },
  Self: { ID: "n1", HostName: "Maya's MacBook Pro", DNSName: "mayas-macbook-pro.tail1234.ts.net.", OS: "macOS", UserID: 7, TailscaleIPs: ["fd7a:115c:a1e0::1", "100.101.1.1"], Online: true },
  User: { "7": { LoginName: "maya@example.com", DisplayName: "Maya" }, "9": { LoginName: "sam@example.com", DisplayName: "Sam" } },
  Peer: {
    "nodekey:a": { ID: "n2", HostName: "mac-mini", DNSName: "mac-mini.tail1234.ts.net.", OS: "macOS", UserID: 7, TailscaleIPs: ["100.101.1.2", "fd7a:115c:a1e0::2"], Online: true, LastSeen: "0001-01-01T00:00:00Z" },
    "nodekey:b": { ID: "n3", HostName: "build-box", DNSName: "build-box.tail1234.ts.net.", OS: "linux", UserID: 1, Tags: ["tag:server"], TailscaleIPs: ["100.101.1.3"], Online: true },
    "nodekey:c": { ID: "n4", HostName: "sams-laptop", DNSName: "sams-laptop.tail1234.ts.net.", OS: "windows", UserID: 9, TailscaleIPs: ["100.101.1.4"], Online: true },
    "nodekey:d": { ID: "n5", HostName: "friend-nas", DNSName: "friend-nas.other.ts.net.", OS: "linux", UserID: 7, ShareeNode: true, TailscaleIPs: ["100.101.1.5"], Online: true },
    "nodekey:e": { ID: "n6", HostName: "iphone", DNSName: "iphone.tail1234.ts.net.", OS: "iOS", UserID: 7, TailscaleIPs: ["100.101.1.6"], Online: true },
    "nodekey:f": { ID: "n7", HostName: "old-pc", DNSName: "old-pc.tail1234.ts.net.", OS: "windows", UserID: 7, TailscaleIPs: ["100.101.1.7"], Online: false, LastSeen: "2026-12-01T10:00:00Z" },
  },
};

test("a tailnet's status is read with each machine's system, addresses (IPv4 first), state and owner", () => {
  const t = parseStatus(JSON.stringify(STATUS));
  assert.equal(t.installed, true);
  assert.equal(t.running, true);
  assert.equal(t.tailnet, "tail1234.ts.net");
  assert.equal(t.self?.name, "Maya's MacBook Pro");
  assert.deepEqual(t.self?.ips, ["100.101.1.1", "fd7a:115c:a1e0::1"]);
  const by = Object.fromEntries(t.peers.map((p) => [p.name, p]));
  assert.equal(by["mac-mini"]!.dns, "mac-mini.tail1234.ts.net", "the trailing dot goes");
  assert.deepEqual(by["mac-mini"]!.ips, ["100.101.1.2", "fd7a:115c:a1e0::2"]);
  assert.equal(by["mac-mini"]!.lastSeen, null, "Tailscale's year-one is never");
  assert.equal(by["old-pc"]!.lastSeen, Date.parse("2026-12-01T10:00:00Z"));
  // Whose: yours, a tagged server of the tailnet, someone else's, one shared in.
  assert.equal(by["mac-mini"]!.mine, true);
  assert.equal(by["build-box"]!.mine, true);
  assert.equal(by["build-box"]!.tagged, true);
  assert.equal(by["sams-laptop"]!.mine, false);
  assert.equal(by["sams-laptop"]!.owner, "Sam");
  assert.equal(by["friend-nas"]!.mine, false, "shared in from someone else's tailnet, even under your own user id");
  assert.equal(by["friend-nas"]!.shared, true);
  // Online first.
  assert.equal(t.peers.at(-1)!.name, "old-pc");
});

test("Tailscale stopped, logged out, or answering nothing useful", () => {
  assert.deepEqual(parseStatus({ BackendState: "Stopped", Peer: {} }), { installed: true, running: false, state: "Stopped", peers: [] });
  assert.equal(parseStatus({ BackendState: "NeedsLogin" }).state, "NeedsLogin");
  assert.deepEqual(parseStatus("not json"), { installed: true, running: false, peers: [] });
});

test("the CLI is found where each system keeps it, a stand-in first; none answering is no Tailscale", async () => {
  assert.deepEqual(tailscaleBins({ FRIDAY_TAILSCALE_BIN: "/tmp/fake" } as NodeJS.ProcessEnv, "darwin"), ["/tmp/fake"]);
  assert.ok(tailscaleBins({} as NodeJS.ProcessEnv, "darwin").includes("/Applications/Tailscale.app/Contents/MacOS/Tailscale"));
  assert.ok(tailscaleBins({} as NodeJS.ProcessEnv, "win32").some((b) => /tailscale\.exe$/.test(b)));
  const tried: string[] = [];
  const missing: Run = async (bin) => (tried.push(bin), { ok: false, out: "", missing: true });
  assert.deepEqual(await readTailnet(missing, ["a", "b"]), { installed: false, running: false, peers: [] });
  assert.deepEqual(tried, ["a", "b"]);
  // A status that exits non-zero still prints its JSON (stopped): read either way.
  const stopped: Run = async () => ({ ok: true, out: JSON.stringify({ BackendState: "Stopped" }), missing: false });
  assert.equal((await readTailnet(stopped, ["x"])).state, "Stopped");
  const running: Run = async () => ({ ok: true, out: JSON.stringify(STATUS), missing: false });
  assert.equal((await readTailnet(running, ["x"])).peers.length, 6);
});

test("each machine says what Friday knows of it and the one thing that can be done", () => {
  const t = parseStatus(STATUS);
  const v = Object.fromEntries(
    viewPeers(t, { linked: [{ id: "0123456789abcdef", address: "100.101.1.3", name: "Build box" }], nearby: [{ id: "abcdabcdabcdabcd", address: "100.101.1.2" }], listening: new Set() }).map((p) => [p.name, p]),
  );
  assert.equal(v["build-box"]!.friday, "linked");
  assert.equal(v["build-box"]!.computer, "0123456789abcdef");
  assert.equal(v["build-box"]!.action, null);
  assert.equal(v["mac-mini"]!.friday, "open", "its page answered nearby at its tailnet address");
  assert.equal(v["mac-mini"]!.action, "link");
  assert.equal(v["mac-mini"]!.nearbyId, "abcdabcdabcdabcd");
  assert.equal(v["sams-laptop"]!.action, null, "never someone else's");
  assert.match(v["sams-laptop"]!.why!, /Sam's/);
  assert.equal(v["friend-nas"]!.action, null);
  assert.match(v["friend-nas"]!.why!, /Shared with you/);
  assert.equal(v["iphone"]!.action, null);
  assert.match(v["iphone"]!.why!, /iOS can't run Friday/);
  assert.equal(v["old-pc"]!.action, null);
  assert.equal(v["old-pc"]!.why, "Offline");
  // No Friday found on a Linux or Mac: set up over SSH; on Windows: the command to paste.
  const none = Object.fromEntries(viewPeers(t, { linked: [], nearby: [], listening: new Set(["100.101.1.3"]) }).map((p) => [p.name, p]));
  assert.equal(none["mac-mini"]!.action, "ssh");
  assert.equal(none["build-box"]!.friday, "listening");
  const win = parseStatus({ ...STATUS, Peer: { x: { ...STATUS.Peer["nodekey:f"], Online: true } } });
  assert.equal(viewPeers(win, { linked: [], nearby: [], listening: new Set() })[0]!.action, "command");
  // Linked by its host name when its address isn't the tailnet one (it linked over the Wi-Fi).
  assert.equal(viewPeers(t, { linked: [{ id: "fedcba9876543210", address: "192.168.1.9", host: "mac-mini.local" }], nearby: [], listening: new Set() }).find((p) => p.name === "mac-mini")!.friday, "linked");
});

test("nearby asks only your online machines that can run Friday, by IPv4", () => {
  rememberTargets(parseStatus(STATUS));
  assert.deepEqual(tailnetTargets().sort(), ["100.101.1.2", "100.101.1.3"]);
  assert.equal(osName("linux"), "Linux");
  assert.equal(runsFriday("android"), false);
});

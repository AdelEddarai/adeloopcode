// The crew, always on (crew-always-on.ts, spec 24; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY
// AGENTS"): what ⌘Q does with the crew in hand, how Friday starts at login on each system, what's said after a sleep, when the
// computer is kept awake, and how the Crew page says where the crew lives.
import assert from "node:assert/strict";
import test from "node:test";
import { crewBusySoon, crewInHand, crewLine, durationWords, homeWords, hostDownPush, loginItemPlan, quitDecision, quitDetail, sleepNote, sleepPush, startedHidden, wantsPluggedAwake, HIDDEN_ARG, HOUR, type CrewNow } from "../src/crew-always-on.js";

const NOW = Date.UTC(2026, 11, 8, 15, 0);
const crew = (over: Partial<CrewNow> = {}): CrewNow => ({ mates: 2, working: 0, needs: 0, nextAt: null, active: false, paused: false, ...over });

test("⌘Q quits with nothing in hand, asks with the crew working, waking soon or set to keep going, unless chosen for good", () => {
  assert.equal(quitDecision(null, undefined, NOW), "quit", "no crew read: quits as before");
  assert.equal(quitDecision(crew({ mates: 0, working: 3 }), undefined, NOW), "quit", "no mates");
  assert.equal(quitDecision(crew(), undefined, NOW), "quit", "mates with nothing set");
  assert.equal(quitDecision(crew({ nextAt: NOW + 2 * HOUR }), undefined, NOW), "quit", "next thing more than an hour off, nothing else set");
  assert.equal(quitDecision(crew({ working: 1 }), undefined, NOW), "ask");
  assert.equal(quitDecision(crew({ nextAt: NOW + 20 * 60_000 }), undefined, NOW), "ask", "waking within the hour");
  assert.equal(quitDecision(crew({ active: true }), "ask", NOW), "ask", "routines or goals set");
  assert.equal(quitDecision(crew({ working: 1 }), "keep", NOW), "keep");
  assert.equal(quitDecision(crew({ working: 1 }), "quit", NOW), "quit");
  assert.equal(quitDecision(crew({ working: 1, paused: true }), undefined, NOW), "quit", "a paused crew has nothing in hand");
  assert.equal(quitDecision(crew({ working: 1, elsewhere: "mini" }), undefined, NOW), "quit", "a crew moved to another computer runs there");
  assert.equal(quitDetail(crew({ working: 2 }), "Mac", NOW), "2 crew mates are working. Keep Friday running in the background and they carry on while this Mac is awake.");
  assert.match(quitDetail(crew({ working: 1 }), "PC", NOW), /^A crew mate is working\..+this PC is awake\.$/);
  assert.match(quitDetail(crew({ nextAt: NOW + 25 * 60_000 }), "Mac", NOW), /^Something is due in 25m\./);
  assert.match(quitDetail(crew({ active: true }), "Mac", NOW), /^Your crew has routines and goals set\./);
});

test("launch at login per system: a hidden login item on macOS, --hidden on Windows, an autostart file on Linux", () => {
  assert.deepEqual(loginItemPlan({ platform: "darwin", on: true, exe: "/Applications/Friday.app/Contents/MacOS/Friday", home: "/Users/m" }), { kind: "login-item", settings: { openAtLogin: true, openAsHidden: true } });
  assert.deepEqual(loginItemPlan({ platform: "darwin", on: false, exe: "x", home: "/Users/m" }), { kind: "login-item", settings: { openAtLogin: false, openAsHidden: false } });
  const win = loginItemPlan({ platform: "win32", on: true, exe: "C:\\Users\\m\\AppData\\Local\\Programs\\Friday\\Friday.exe", home: "C:\\Users\\m" });
  assert.deepEqual(win, { kind: "login-item", settings: { openAtLogin: true, path: "C:\\Users\\m\\AppData\\Local\\Programs\\Friday\\Friday.exe", args: [HIDDEN_ARG] } });
  assert.deepEqual(loginItemPlan({ platform: "win32", on: false, exe: "F.exe", home: "C:\\" }), { kind: "login-item", settings: { openAtLogin: false, path: "F.exe", args: [] } });
  const lin = loginItemPlan({ platform: "linux", on: true, exe: "/tmp/.mount_Friday/friday", appImage: "/home/m/Apps/Friday 0.4.13.AppImage", home: "/home/m" });
  assert.equal(lin.kind, "autostart");
  if (lin.kind !== "autostart") return;
  assert.equal(lin.file, "/home/m/.config/autostart/friday.desktop");
  assert.match(lin.text!, /^\[Desktop Entry\]\nType=Application\nName=Friday\n/);
  assert.match(lin.text!, /\nExec="\/home\/m\/Apps\/Friday 0\.4\.13\.AppImage" --hidden\n/, "the AppImage itself, quoted, not its temporary mount");
  const xdg = loginItemPlan({ platform: "linux", on: true, exe: "/usr/bin/friday", home: "/home/m", configHome: "/home/m/.cfg/" });
  assert.ok(xdg.kind === "autostart" && xdg.file === "/home/m/.cfg/autostart/friday.desktop" && /\nExec=\/usr\/bin\/friday --hidden\n/.test(xdg.text!));
  const off = loginItemPlan({ platform: "linux", on: false, exe: "/usr/bin/friday", home: "/home/m" });
  assert.ok(off.kind === "autostart" && off.text === null, "off removes the file");
  assert.equal(startedHidden(["/x/Friday", "--hidden"], false), true);
  assert.equal(startedHidden(["/x/Friday"], true), true, "macOS: opened at login");
  assert.equal(startedHidden(["/x/Friday"], false), false);
});

test("after a sleep with work in hand: one quiet line saying how long, and the phone's word as it goes", () => {
  assert.equal(durationWords(20_000), "under a minute");
  assert.equal(durationWords(12 * 60_000), "12m");
  assert.equal(durationWords(80 * 60_000), "1h 20m");
  assert.equal(durationWords(2 * HOUR), "2h");
  assert.equal(durationWords(51 * HOUR), "2 days 3h");
  assert.equal(sleepNote(80 * 60_000, "darwin"), "Paused while your Mac slept, 1h 20m");
  assert.equal(sleepNote(5 * 60_000, "win32"), "Paused while your PC slept, 5m");
  assert.equal(sleepNote(5 * 60_000, "linux"), "Paused while your computer slept, 5m");
  assert.deepEqual(sleepPush("darwin"), { title: "Crew paused", body: "Your Mac went to sleep, so the crew stopped until it wakes." });
});

test("kept awake while plugged in, with crew work running or due within the hour; never on battery or with the setting off", () => {
  const busy = crew({ working: 1 });
  assert.equal(wantsPluggedAwake({ setting: true, onBattery: false, crew: busy, now: NOW }), true);
  assert.equal(wantsPluggedAwake({ setting: true, onBattery: true, crew: busy, now: NOW }), false);
  assert.equal(wantsPluggedAwake({ setting: false, onBattery: false, crew: busy, now: NOW }), false);
  assert.equal(wantsPluggedAwake({ setting: true, onBattery: false, crew: crew({ nextAt: NOW + 30 * 60_000 }), now: NOW }), true, "due within the hour");
  assert.equal(wantsPluggedAwake({ setting: true, onBattery: false, crew: crew({ nextAt: NOW + 3 * HOUR }), now: NOW }), false);
  assert.equal(wantsPluggedAwake({ setting: true, onBattery: false, crew: crew({ active: true }), now: NOW }), false, "routines set, nothing due soon: it may sleep");
  assert.equal(crewBusySoon(crew({ working: 1, elsewhere: "mini" }), NOW), false);
  assert.equal(crewInHand(crew({ active: true }), NOW), true);
});

test("the Crew page says where the crew lives; the menu bar says what it has in hand", () => {
  assert.equal(homeWords({ where: "here", platform: "darwin" }), "On this Mac");
  assert.equal(homeWords({ where: "host", label: "mini.local", link: "up" }), "On mini.local · online");
  const at = new Date(2026, 11, 8, 15, 10).getTime();
  assert.match(homeWords({ where: "host", label: "mini.local", link: "down", offlineSince: at }, at + 20 * 60_000), /^On mini\.local · offline since 3:10/);
  assert.equal(homeWords({ where: "moving", label: "mini.local" }), "Moving to mini.local…");
  assert.equal(homeWords({ where: "back", label: "mini.local" }), "Coming back from mini.local…");
  assert.equal(homeWords({ where: "gone", to: "Arun's MacBook Pro" }), "Moved back to Arun's MacBook Pro");
  assert.equal(crewLine(null), null);
  assert.equal(crewLine(crew({ mates: 0 })), null);
  assert.equal(crewLine(crew({ working: 2 })), "Crew: 2 working");
  assert.equal(crewLine(crew({ needs: 1, working: 1 })), "Crew: 1 needs you");
  assert.equal(crewLine(crew({ elsewhere: "mini" })), "Crew runs on mini");
  assert.equal(crewLine(crew({ nextAt: NOW + 40 * 60_000 }), NOW), "Crew: next in 40m");
  assert.equal(crewLine(crew()), "Crew: ready");
});

test("the phone hears the crew's computer is out of reach after ten minutes with work due there, once per outage", () => {
  const due = crew({ active: true });
  const down = NOW - 11 * 60_000;
  assert.equal(hostDownPush({ link: "down", downSince: down, crew: due, said: null, now: NOW }), true);
  assert.equal(hostDownPush({ link: "down", downSince: down, crew: due, said: down, now: NOW }), false, "said already");
  assert.equal(hostDownPush({ link: "down", downSince: NOW - 5 * 60_000, crew: due, said: null, now: NOW }), false, "not ten minutes yet");
  assert.equal(hostDownPush({ link: "up", downSince: down, crew: due, said: null, now: NOW }), false);
  assert.equal(hostDownPush({ link: "connecting", downSince: down, crew: crew(), said: null, now: NOW }), false, "nothing due there");
  assert.equal(hostDownPush({ link: "down", downSince: down, crew: null, said: null, now: NOW }), true, "never heard of its crew: taken as due");
});

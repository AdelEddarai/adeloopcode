// Friday for Chrome's service worker: the socket to the Friday on this computer, down which a crew mate's actions come, and the
// one place they are checked against what the person allowed (src/chrome-link.ts has the server's half).
//
// Every crew mate can use Chrome without the person handing it a tab first (Arun, 2026-12-01: "any crew/crew mate to be able to
// connect to it and work with the chrome browser ... without having it to send to them directly"): what it opens or searches goes
// in its own tab group, named after it. A mate working in a room works in the room's group instead, shared by everyone in it, so a
// room's mates use the same tabs together ("even entire rooms can work with it as well if needed to collabrate too"). The person
// can share a tab of theirs into a group from the side panel, and Take back (or dragging a tab out of the group) takes it away at
// once, ending whatever was being done in it. Never on Chrome's own pages, the Web Store or Friday's own page (safety.js), and the
// content script never types into a password or card field, nor clicks a button that sends, posts, buys or deletes without the
// person's go-ahead.
importScripts("safety.js", "link.js");
const S = globalThis.FridaySafety;
const L = globalThis.FridayLink;
const VERSION = chrome.runtime.getManifest().version;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// ── State kept while Chrome runs (the worker itself comes and goes) ─────────────────────────────────────────────────────────
// A space is where tabs are kept: a mate's own (its id) or a room's ("room:<id>"), with a name and colour for its tab group.
// groups: space → its tab group; opened: tab → the space that opened it; last: mate id → the tab it used last; spaces: space → its
// name, colour and (for a room) room id; live: mate id → what it is doing now, for the side panel; friday: Friday's own address.
const state = async () => {
  const s = await chrome.storage.session.get(["groups", "opened", "last", "spaces", "friday", "live"]);
  return { groups: s.groups || {}, opened: s.opened || {}, last: s.last || {}, spaces: s.spaces || {}, friday: s.friday || "", live: s.live || {} };
};
const save = (patch) => chrome.storage.session.set(patch);
const setStatus = (status, why = "") => save({ status, statusWhy: why });

/** Where a mate's tabs go: its room's group when it works in a room, else its own. */
const spaceOf = (mate) => (mate.room ? { key: `room:${mate.room.id}`, name: mate.room.name, tint: mate.room.tint || mate.tint, room: mate.room.id } : { key: mate.id, name: mate.name, tint: mate.tint });

// ── The socket ────────────────────────────────────────────────────────────────────────────────────────────────────────────
let ws = null;
let retry = 1000;
let retryTimer = null;
/** Each action under way: its tab and mate, so Take back can end it, and how to answer it once. */
const running = new Map();

/** One connect at a time: Chrome's start, the alarm and the panel all ask, and two at once paired twice and kicked each other off. */
let connecting = null;
function connect() {
  connecting ??= dial().finally(() => (connecting = null));
  return connecting;
}
async function dial() {
  if (ws && ws.readyState <= 1) return;
  let link = await L.get();
  // Not paired yet: by itself, with the key Friday left in this extension's folder, unless the person said Forget.
  if (!link && !(await chrome.storage.local.get("noAuto")).noAuto) link = await L.autoPair().catch(() => null);
  if (!link) return setStatus("unpaired");
  const sock = new WebSocket(`${link.base.replace(/^http/, "ws")}/chrome/ws`);
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ t: "hello", token: link.token, version: VERSION }));
  sock.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m.t === "ok") {
      retry = 1000;
      void save({ friday: m.friday || "" });
      void setStatus("connected");
    } else if (m.t === "cmd") void run(m);
    else if (m.t === "cancel") end(m.id, { ok: false, output: "Stopped." });
  };
  sock.onclose = (e) => {
    if (ws === sock) ws = null;
    for (const id of [...running.keys()]) end(id, { ok: false, output: "Chrome lost its link to Friday." }, false);
    if (e.code === 4001) {
      // Forgotten in Friday's Settings, or a token Friday doesn't know: not paired again by itself, so a Forget there holds.
      void chrome.storage.local.remove("link");
      void chrome.storage.local.set({ noAuto: true });
      return void setStatus("unpaired", "Friday forgot this Chrome. Connect it again.");
    }
    void setStatus("offline");
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, retry);
    retry = Math.min(retry * 2, 30_000);
  };
  sock.onerror = () => {};
}
// A word every 20 seconds keeps the worker and the socket alive (Chrome 116+); the alarm brings both back if Chrome put them away.
setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ t: "ping" })), 20_000);
chrome.alarms.create("friday-link", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => void fresh().then(connect));

/**
 * An update in place: Friday rewrites this folder when it updates, and Chrome opens the side panel from the new files while this
 * worker goes on running the old ones until the extension is reloaded (Arun, 2026-12-01: "not working fully cannt share", the new
 * panel asking an old worker). So when the folder's version isn't this worker's, the whole extension reloads itself.
 */
async function fresh() {
  try {
    const on = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
    if (on?.version && on.version !== VERSION && !running.size) chrome.runtime.reload();
  } catch {
    // Not readable now: next time.
  }
}
chrome.runtime.onStartup.addListener(() => void connect());
chrome.runtime.onInstalled.addListener(() => void connect());
void connect();

function send(m) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(m));
}

/** Answers an action, once. */
function end(id, r, toFriday = true) {
  const w = running.get(id);
  if (!w) return;
  running.delete(id);
  w.ac.abort();
  if (toFriday) send({ t: "res", id, ...r });
  void quiet(w.mate);
}

// ── What each mate is doing now, for the side panel ──────────────────────────────────────────────────────────────────────
const host = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return "";
  }
};
const clipWords = (s, n) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** The line the panel shows for an action, as the person would say it. */
const lineOf = (ask) =>
  ({
    list_tabs: "Looking over its tabs",
    read: "Reading the page",
    screenshot: "Looking at the page",
    find: `Finding “${clipWords(ask.query, 40)}”`,
    tables: "Reading the tables",
    console: "Checking the console",
    click: "Clicking",
    type: "Typing",
    select: "Picking from a menu",
    hover: "Pointing",
    press: `Pressing ${ask.key || "a key"}`,
    scroll: "Scrolling",
    search: `Searching for “${clipWords(ask.query, 40)}”`,
    open: "Opening a page",
    navigate: "Going to a page",
    back: "Going back",
    forward: "Going forward",
    reload: "Reloading",
    wait: ask.query ? `Waiting for “${clipWords(ask.query, 30)}”` : "Waiting for the page",
    close: "Closing a tab",
  })[ask.action] || "Using Chrome";

async function busy(mate, ask, tab) {
  if (ask.action === "list_tabs") return;
  const st = await state();
  const t = tab !== undefined ? await chrome.tabs.get(tab).catch(() => null) : null;
  st.live[mate.id] = { id: mate.id, name: mate.name, tint: mate.tint, room: mate.room?.name || "", line: lineOf(ask), where: host(ask.url || t?.url || ""), tab: t?.id ?? null, at: Date.now() };
  await save({ live: st.live });
}
const quietTimers = {};
/** A mate's line stays a moment after its action, so a quick one is still seen, then goes. */
async function quiet(mate) {
  if (!mate?.id) return;
  clearTimeout(quietTimers[mate.id]);
  quietTimers[mate.id] = setTimeout(async () => {
    if ([...running.values()].some((w) => w.mate?.id === mate.id)) return;
    const st = await state();
    delete st.live[mate.id];
    await save({ live: st.live });
  }, 2500);
}

// ── A mate's actions ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function run(m) {
  const ac = new AbortController();
  running.set(m.id, { tab: null, mate: m.mate, ac });
  try {
    const r = await act(m.id, m.mate, m.ask || {}, m.approved, ac.signal);
    end(m.id, r);
  } catch (e) {
    end(m.id, { ok: false, output: e?.message || String(e) });
  }
}

/**
 * The tabs in a space's group, with which it opened. Its group found again by its name when the one kept here is gone (Chrome
 * restarted and gave its groups new numbers, or the worker lost what it kept), so a mate's tabs stay its tabs.
 */
async function tabsOf(space) {
  const st = await state();
  let g = st.groups[space.key];
  if (g !== undefined && !(await chrome.tabGroups.get(g).catch(() => null))) g = undefined;
  if (g === undefined) {
    const found = (await chrome.tabGroups.query({ title: space.name }).catch(() => []))[0];
    if (!found) return [];
    g = found.id;
    st.groups[space.key] = g;
    st.spaces[space.key] = { name: space.name, tint: space.tint, ...(space.room ? { room: space.room } : {}) };
    await save({ groups: st.groups, spaces: st.spaces });
  }
  const tabs = await chrome.tabs.query({ groupId: g }).catch(() => []);
  return tabs.map((t) => ({ ...t, own: st.opened[t.id] === space.key }));
}

/** A tab put in a space's group, which is made (named after it, in its colour) when it has none. */
async function intoGroup(space, tabId) {
  const st = await state();
  st.spaces[space.key] = { name: space.name, tint: space.tint, ...(space.room ? { room: space.room } : {}) };
  let g = st.groups[space.key];
  if (g !== undefined) {
    try {
      await chrome.tabGroups.get(g);
      await chrome.tabs.group({ groupId: g, tabIds: [tabId] });
    } catch {
      g = undefined;
    }
  }
  if (g === undefined) {
    g = await chrome.tabs.group({ tabIds: [tabId] });
    st.groups[space.key] = g;
  }
  await chrome.tabGroups.update(g, { title: space.name, color: S.groupColour(space.tint) }).catch(() => {});
  await save({ groups: st.groups, spaces: st.spaces });
  return g;
}

/** Waits for a tab's page to finish loading, or a while. */
function loaded(tabId, ms = 15_000) {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(on);
      clearTimeout(t);
      resolve();
    };
    const on = (id, info) => id === tabId && info.status === "complete" && fin();
    chrome.tabs.onUpdated.addListener(on);
    const t = setTimeout(fin, ms);
    chrome.tabs.get(tabId).then((x) => x.status === "complete" && fin(), fin);
  });
}
const pause = (ms) => new Promise((res) => setTimeout(res, ms));

/** A tab Chrome put to sleep to save memory: loaded again before anything is asked of its page. */
async function awake(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t && (t.discarded || t.status === "unloaded")) {
    await chrome.tabs.reload(tabId).catch(() => {});
    await pause(250);
    await loaded(tabId);
  }
}

/**
 * The console recorder (recorder.js) in a crew tab's own page world: what the page says went wrong, for the console action. Only
 * ever in a tab in one of the crew's groups; as early as Chrome lets it in on each new page (listen), and now if it isn't yet.
 */
async function recorder(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["recorder.js"], world: "MAIN", injectImmediately: true }).catch(() => {});
}
/**
 * The recorder at the very start of every page on the sites the crew works on (the last 30), set before a mate goes there: errors
 * a page throws while it loads are caught too, which putting it in afterwards always missed. On those sites it only keeps what
 * goes wrong, in the page itself; nothing leaves a page but to a crew mate asking in its own tab group.
 */
async function watch(url) {
  let host;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return;
    host = `${u.protocol}//${u.hostname}/*`;
  } catch {
    return;
  }
  const list = (await chrome.storage.local.get("watched")).watched || [];
  if (list[0] === host) return;
  const next = [host, ...list.filter((h) => h !== host)].slice(0, 30);
  await chrome.storage.local.set({ watched: next });
  const def = { id: "friday-recorder", matches: next, js: ["recorder.js"], runAt: "document_start", world: "MAIN", allFrames: false, persistAcrossSessions: true };
  const have = await chrome.scripting.getRegisteredContentScripts({ ids: ["friday-recorder"] }).catch(() => []);
  await (have.length ? chrome.scripting.updateContentScripts([def]) : chrome.scripting.registerContentScripts([def])).catch(() => {});
}

async function crewTab(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!t || t.groupId === -1) return false;
  return Object.values((await state()).groups).includes(t.groupId);
}
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== "loading") return;
  void crewTab(tabId).then((yes) => yes && recorder(tabId));
});

/** The content script in a tab, this version of it: there already, or put there now (once more if the page was still loading). */
async function content(tabId) {
  await awake(tabId);
  await recorder(tabId);
  const ok = await ask(tabId, { t: "ping" }, 2000).catch(() => null);
  if (ok?.pong === VERSION) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["safety.js", "content.js"] });
  } catch {
    await loaded(tabId);
    await chrome.scripting.executeScript({ target: { tabId }, files: ["safety.js", "content.js"] });
  }
}

/**
 * A message to the page, with a deadline: a page showing a dialog (alert, confirm, print) answers nothing, and the mate hears why
 * rather than waiting until Friday gives up on it.
 */
function ask(tabId, m, ms = 20_000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("STUCK")), ms);
    chrome.tabs.sendMessage(tabId, m).then(
      (r) => (clearTimeout(t), resolve(r)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

/**
 * One thing at a time in a tab: two mates of a room, or a mate and itself, never act in the same page at once. Each waits its
 * turn, and then reads what the one before it left (Arun, 2026-12-01: "allow for agents to work in the same tab").
 */
const queues = new Map();
function inTab(tabId, fn) {
  const run = (queues.get(tabId) || Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  queues.set(tabId, tail);
  void tail.then(() => queues.get(tabId) === tail && queues.delete(tabId));
  return run;
}

const said = (t) => `${(t.title || "Untitled").slice(0, 120)} — ${t.url}`;
const whose = (space) => (space.room ? `the ${space.name} room's group, shared with the others in it` : "your group");
const sameUrl = (a, b) => String(a || "").replace(/#.*$/, "").replace(/\/$/, "") === String(b || "").replace(/#.*$/, "").replace(/\/$/, "");

/** A new tab for a space, beside its others or in the window the person is using; never brought in front of theirs. */
async function newTab(mate, space, mine, url) {
  const near = mine[0];
  const win = near ? near.windowId : (await chrome.windows.getLastFocused().catch(() => null))?.id;
  // Blank first, put in the group, then sent to the page: so the console recorder is there from the page's first line (listen).
  const tab = await chrome.tabs.create({ url: "about:blank", active: false, ...(win !== undefined ? { windowId: win } : {}) });
  await intoGroup(space, tab.id);
  await watch(url);
  await chrome.tabs.update(tab.id, { url });
  // The blank page is "complete" already: wait for the real one to start before waiting for it to load.
  for (let i = 0; i < 30; i++) {
    const t = await chrome.tabs.get(tab.id).catch(() => null);
    if (!t || (t.url && t.url !== "about:blank") || t.status === "loading") break;
    await pause(100);
  }
  const s2 = await state();
  s2.opened[tab.id] = space.key;
  await save({ opened: s2.opened });
  await used(mate, space, tab.id);
  await loaded(tab.id);
  return chrome.tabs.get(tab.id);
}

/** Who used a tab last: the mate's own last tab, and its space's (a room's mates meet in the tab used last there). */
async function used(mate, space, tabId) {
  const st = await state();
  st.last[mate.id] = tabId;
  const spaceLast = (await chrome.storage.session.get("spaceLast")).spaceLast || {};
  spaceLast[space.key] = tabId;
  const by = (await chrome.storage.session.get("by")).by || {};
  by[tabId] = mate.name;
  await save({ last: st.last, spaceLast, by });
}

/**
 * The tab a mate works in when it names none: the one it used last, else the one its room used last, else the one showing in the
 * group, else its first. So a mate keeps to one tab, and a room's mates to the same one, rather than opening tab after tab.
 */
async function tabFor(mate, space, mine) {
  const st = await state();
  const spaceLast = (await chrome.storage.session.get("spaceLast")).spaceLast || {};
  const has = (id) => id !== undefined && mine.some((t) => t.id === id);
  if (has(st.last[mate.id])) return st.last[mate.id];
  if (has(spaceLast[space.key])) return spaceLast[space.key];
  return mine.find((t) => t.active)?.id ?? mine[0]?.id;
}

/** After something that may load a page: said with where the tab is now. */
async function settled(tabId, before, r = {}) {
  await pause(400);
  const t2 = await chrome.tabs.get(tabId).catch(() => null);
  if (t2 && (t2.status === "loading" || t2.url !== before)) {
    await loaded(tabId);
    const t3 = await chrome.tabs.get(tabId).catch(() => t2);
    return { ok: r.ok !== false, tab: tabId, output: `${r.output ? `${r.output} ` : ""}The page is now ${said(t3)}. Read it to see what is there.` };
  }
  return { ok: r.ok !== false, tab: tabId, output: r.output || "Done." };
}

const NOT_WEB = "That page isn't one a crew mate may open: only web pages, never Chrome's own pages, the Web Store or Friday itself.";

async function act(id, mate, a, approved, signal) {
  if (!mate?.id) return { ok: false, output: "No crew mate named." };
  const space = spaceOf(mate);
  const mine = await tabsOf(space);
  const st = await state();

  if (a.action === "list_tabs") {
    // And the tab the person is looking at, so a mate can ask for it by name: never its page, only where it is.
    const theirs = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []))[0];
    const looking = theirs && !mine.some((t) => t.id === theirs.id) && S.pageAllowed(theirs.url || "", st.friday) ? `\nThe person is looking at: ${said(theirs)} (not shared with you: ask them to share it if you need it).` : "";
    if (!mine.length) return { ok: true, output: `You have no tabs yet. search or open a page and it opens in ${whose(space)}.${looking}` };
    const by = (await chrome.storage.session.get("by")).by || {};
    const now = await tabFor(mate, space, mine);
    return {
      ok: true,
      output: `${mine.map((t) => `Tab ${t.id}${t.id === now ? " · the one you're in" : ""} · ${t.own ? (space.room ? "the room's" : "yours") : "shared by the person"}${by[t.id] && by[t.id] !== mate.name ? ` · ${by[t.id]} used it last` : ""}${t.active ? " · showing" : ""} · ${said(t)}`).join("\n")}${looking}`,
    };
  }

  await busy(mate, a);

  // open and search: in the tab it is in (or the room's), a new one only when asked or when it has none; a page it already has open
  // is gone back to, not opened twice.
  if (a.action === "open" || a.action === "search") {
    if (!S.pageAllowed(a.url, st.friday)) return { ok: false, output: NOT_WEB };
    const there = a.action === "open" && !a.newTab ? mine.find((t) => sameUrl(t.url, a.url)) : null;
    if (there) {
      await used(mate, space, there.id);
      await busy(mate, a, there.id);
      return { ok: true, tab: there.id, output: `Tab ${there.id} in ${whose(space)} already shows that: ${said(there)}. Read it.` };
    }
    if (a.newTab || !mine.length) {
      const now = await newTab(mate, space, mine, a.url);
      await busy(mate, a, now.id);
      return { ok: true, tab: now.id, output: `${a.action === "search" ? `Searched for “${a.query}” in` : "Opened"} tab ${now.id}, in ${whose(space)}: ${said(now)}. Read it to see what is there.` };
    }
  }

  const tabId = a.tab ?? (await tabFor(mate, space, mine));
  if (tabId === undefined) return { ok: false, output: `You have no tabs yet: search or open a page and it opens in ${whose(space)}.` };
  const tab = mine.find((t) => t.id === tabId);
  if (!tab) return { ok: false, output: `Tab ${tabId} isn't one of yours: the person hasn't shared it, or took it back. list_tabs shows yours.` };
  if (!S.pageAllowed(tab.url || "", st.friday) && !["open", "navigate", "search", "close"].includes(a.action)) return { ok: false, output: "That tab shows a page a crew mate never touches (Chrome's own pages, the Web Store, Friday itself)." };
  const w = running.get(id);
  if (w) w.tab = tabId;
  // Waits its turn in that tab: another mate acting there finishes first.
  const busyBy = queues.has(tabId);
  return inTab(tabId, async () => {
    if (signal.aborted) return { ok: false, output: "Stopped." };
    await used(mate, space, tabId);
    await busy(mate, a, tabId);
    const r = await inTabNow(mate, a, approved, signal, tabId);
    return busyBy && r.output && !/^Waited/.test(r.output) ? { ...r, output: `(Waited for another crew mate in this tab first.) ${r.output}` } : r;
  });
}

/** One action in a tab, its turn there come. */
async function inTabNow(mate, a, approved, signal, tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return { ok: false, output: `Tab ${tabId} was closed.` };
  const st = await state();
  void watch(tab.url);

  if (a.action === "close") {
    if (st.opened[tabId] !== spaceOf(mate).key) return { ok: false, output: "That tab is the person's, shared with you: only they close it. You close the ones you opened." };
    await chrome.tabs.remove(tabId);
    return { ok: true, output: `Closed tab ${tabId}.` };
  }

  if (a.action === "open" || a.action === "navigate" || a.action === "search") {
    if (!S.pageAllowed(a.url, st.friday)) return { ok: false, output: NOT_WEB };
    await watch(a.url);
    await chrome.tabs.update(tabId, { url: a.url });
    await pause(250);
    await loaded(tabId);
    const now = await chrome.tabs.get(tabId);
    return { ok: true, tab: tabId, output: `${a.action === "search" ? `Searched for “${a.query}”` : "Went there"} in tab ${tabId} (the one you were in): ${said(now)}. Read it to see what is there.` };
  }
  if (a.action === "back" || a.action === "forward" || a.action === "reload") {
    const before = tab.url;
    try {
      if (a.action === "back") await chrome.tabs.goBack(tabId);
      else if (a.action === "forward") await chrome.tabs.goForward(tabId);
      else await chrome.tabs.reload(tabId);
    } catch {
      return { ok: false, tab: tabId, output: `There's no page to go ${a.action} to in tab ${tabId}.` };
    }
    if (a.action === "reload") {
      await pause(250);
      await loaded(tabId);
      return { ok: true, tab: tabId, output: `Reloaded tab ${tabId}. Read it again.` };
    }
    return settled(tabId, before, { output: a.action === "back" ? "Went back." : "Went forward." });
  }

  if (a.action === "screenshot") {
    if (!tab.active) return { ok: false, tab: tabId, output: `Tab ${tabId} isn't the one showing in its window, and Chrome only pictures that one. Read it instead.` };
    await content(tabId).catch(() => {});
    await ask(tabId, { t: "show", mate, line: "Looking at the page" }, 3000).catch(() => {});
    const data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 70 });
    return { ok: true, tab: tabId, image: { data: data.replace(/^data:image\/jpeg;base64,/, ""), mime: "image/jpeg" }, output: `Tab ${tabId}: ${said(tab)}` };
  }

  if (a.action === "wait") {
    const until = Date.now() + a.seconds * 1000;
    if (!a.query) {
      await pause(a.seconds * 1000);
      return { ok: true, tab: tabId, output: `Waited ${a.seconds} seconds.` };
    }
    while (Date.now() < until && !signal.aborted) {
      await content(tabId).catch(() => {});
      const r = await ask(tabId, { t: "find", query: a.query, quiet: true, mate }, 3000).catch(() => null);
      if (r?.found) return { ok: true, tab: tabId, output: `“${a.query}” is on the page now.` };
      await pause(500);
    }
    return { ok: false, tab: tabId, output: `“${a.query}” didn't show within ${a.seconds} seconds.` };
  }

  if (!["read", "find", "tables", "console", "click", "type", "select", "hover", "press", "scroll"].includes(a.action)) return { ok: false, output: "Chrome can't do that." };
  try {
    await content(tabId);
  } catch (e) {
    return { ok: false, tab: tabId, output: `Friday couldn't reach that page (${e?.message || e}). It may still be loading: wait, then read it again.` };
  }
  if (signal.aborted) return { ok: false, output: "Stopped." };
  const before = tab.url;
  const r = await ask(tabId, { t: a.action, ...a, mate, approved }).catch((e) =>
    e?.message === "STUCK"
      ? { ok: false, stuck: true, output: "The page stopped answering: it is probably showing a dialog (an alert, a confirm, a print window) that the person has to close. Tell them, then read it again." }
      : { ok: true, gone: true, output: /closed|receiving end/i.test(String(e?.message)) ? "" : String(e?.message || e) },
  );
  if (signal.aborted) return { ok: false, output: "The person took the tab back." };
  if (r?.needs) return { ok: false, tab: tabId, needs: r.needs, output: "" };
  if (r?.stuck) return { ok: false, tab: tabId, output: r.output };
  // A click, a pick or Enter that loads another page: said with where it went.
  if (!["read", "find", "tables", "console", "hover"].includes(a.action)) return settled(tabId, before, r || {});
  return { ok: r?.ok !== false, tab: tabId, output: r?.output || "Done." };
}

// ── Sharing and taking back, from the side panel ──────────────────────────────────────────────────────────────────────────
/** The space whose group a tab is in, if any: its key, name, colour and room. */
async function spaceOfTab(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!t || t.groupId === -1) return null;
  const { groups, spaces } = await state();
  const key = Object.keys(groups).find((k) => groups[k] === t.groupId);
  return key ? { key, ...(spaces[key] || { name: "" }) } : null;
}

async function share(tabId, space) {
  const t = await chrome.tabs.get(tabId);
  const { friday } = await state();
  if (!S.pageAllowed(t.url || "", friday)) throw new Error("Crew mates can't use Chrome's own pages, the Web Store or Friday itself.");
  await intoGroup(space, tabId);
  await watch(t.url);
  await content(tabId).catch(() => {});
}

// ── Chrome's own reach: the toolbar badge, the right-click menu ──────────────────────────────────────────────────────────
/** What waits on the person, on the toolbar button: a count, in Friday's amber; nothing when nothing does. */
function badge(n) {
  void chrome.action.setBadgeText({ text: n > 0 ? String(Math.min(n, 99)) : "" });
  void chrome.action.setBadgeBackgroundColor({ color: "#b8730f" });
  void chrome.action.setTitle({ title: n > 0 ? `Friday · ${n} waiting on you` : "Friday" });
}
async function needsNow() {
  if (!(await L.get())) return badge(0);
  const c = await crew().catch(() => null);
  const n = await L.api("/api/needs-you").catch(() => null);
  if (!c || !n) return;
  const sids = new Set([c.sid, ...(c.rooms || []).map((r) => r.sid)]);
  badge((n.items || []).filter((x) => x.where?.sid && sids.has(x.where.sid) && !x.putOff).length);
}
chrome.alarms.onAlarm.addListener(() => void needsNow());

/** Who the right-click menu asks: the one picked in the panel (a mate or a room), else the first mate. */
async function menuTarget() {
  const c = await crew().catch(() => null);
  if (!c) return null;
  const t = (await chrome.storage.local.get("target")).target;
  const room = t?.kind === "room" ? (c.rooms || []).find((r) => r.id === t.id && !r.thread) : null;
  if (room) return { name: `the ${room.name} room`, sid: room.sid, invite: room.invite, lane: room.lead || null, space: { key: `room:${room.id}`, name: room.name, tint: room.tint, room: room.id } };
  const m = c.mates.find((x) => x.id === t?.id) || c.mates[0];
  return m ? { name: m.name, sid: c.sid, invite: c.invite, lane: m.lane, space: { key: m.id, name: m.name, tint: m.tint } } : null;
}
async function menus() {
  const t = await menuTarget();
  await chrome.contextMenus.removeAll();
  if (!t) return;
  const add = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts, documentUrlPatterns: ["http://*/*", "https://*/*"] }, () => void chrome.runtime.lastError);
  add("page", `Ask ${t.name} about this page`, ["page"]);
  add("sel", `Ask ${t.name} about “%s”`, ["selection"]);
  add("link", `Ask ${t.name} about this link`, ["link"]);
  add("share", `Let ${t.name} use this tab`, ["page"]);
}
chrome.runtime.onInstalled.addListener(() => void menus());
chrome.runtime.onStartup.addListener(() => void menus());
chrome.storage.onChanged.addListener((ch, area) => area === "local" && (ch.target || ch.link) && void menus());
chrome.contextMenus.onClicked.addListener((info, tab) => {
  // The panel opened first, while Chrome still counts the click as the person's.
  if (tab?.id !== undefined && info.menuItemId !== "share") chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  void (async () => {
    const t = await menuTarget();
    if (!t || !tab) return;
    if (info.menuItemId === "share") return void (await share(tab.id, t.space).catch(() => {}));
    const where = `${tab.title || "a page"} (${tab.url})`;
    const text =
      info.menuItemId === "sel"
        ? `What do you make of this?\n\n> ${String(info.selectionText || "").replace(/\s+/g, " ").slice(0, 1500)}\n— ${where}`
        : info.menuItemId === "link"
          ? `Look at this link for me, and tell me what's there: ${info.linkUrl}\n(It's on ${where}.)`
          : `Look at this page for me: ${where}. Open it in your own tab, and tell me what matters on it.`;
    await L.api(`/api/sessions/${t.sid}/instruct?invite=${encodeURIComponent(t.invite)}`, { method: "POST", body: { text, ...(t.lane ? { lane: t.lane } : {}) } }).catch(() => {});
  })();
});

async function takeBack(tabId) {
  const space = await spaceOfTab(tabId);
  // Whatever is being done in that tab ends now, said to the mate as the person's; and its turn stops, as Stop does in Friday.
  const stopped = new Set();
  for (const [id, w] of running)
    if (w.tab === tabId) {
      if (w.mate?.id) stopped.add(w.mate.id);
      end(id, { ok: false, output: "The person took the tab back, so that was stopped. Don't use that tab again unless they share it." });
    }
  await chrome.tabs.ungroup(tabId).catch(() => {});
  const st = await state();
  delete st.opened[tabId];
  for (const k of Object.keys(st.last)) if (st.last[k] === tabId) delete st.last[k];
  await save({ opened: st.opened, last: st.last });
  await chrome.tabs.sendMessage(tabId, { t: "hide" }).catch(() => {});
  if (space && !space.room) stopped.add(space.key);
  for (const m of stopped) await L.api(`/api/teammates/${encodeURIComponent(m)}/stop`, { method: "POST" }).catch(() => {});
  return space;
}

/** A mate stopped from the panel's live line: what it does in Chrome ends now, and its turn too. */
async function stopMate(mateId) {
  for (const [id, w] of running) if (w.mate?.id === mateId) end(id, { ok: false, output: "The person stopped you." });
  await L.api(`/api/teammates/${encodeURIComponent(mateId)}/stop`, { method: "POST" }).catch(() => {});
  const st = await state();
  delete st.live[mateId];
  await save({ live: st.live });
}

// A tab dragged out of a group is taken back the same way: what is done there ends.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.groupId === undefined) return;
  for (const [id, w] of running) if (w.tab === tabId) void state().then(({ groups }) => !Object.values(groups).includes(info.groupId) && end(id, { ok: false, output: "The person took the tab back, so that was stopped." }));
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  for (const [id, w] of running) if (w.tab === tabId) end(id, { ok: false, output: "The tab was closed." });
  const st = await state();
  delete st.opened[tabId];
  await save({ opened: st.opened });
});
chrome.tabGroups.onRemoved.addListener(async (g) => {
  const st = await state();
  for (const k of Object.keys(st.groups)) if (st.groups[k] === g.id) delete st.groups[k];
  await save({ groups: st.groups });
});

// ── The crew, for the right-click menu ──────────────────────────────────────────────────────────────────────────────────
async function crew(fresh = false) {
  const c = (await chrome.storage.session.get("crew")).crew;
  if (c && !fresh && Date.now() - c.at < 30_000) return c;
  const j = await L.api("/api/chrome/crew");
  const next = { ...j, at: Date.now() };
  await chrome.storage.session.set({ crew: next });
  return next;
}

/** A message to a mate, in its chat in the Crew room. */
async function tell(mate, text) {
  const c = await crew();
  await L.api(`/api/sessions/${c.sid}/instruct?invite=${encodeURIComponent(c.invite)}`, { method: "POST", body: { text, lane: mate.lane } });
}

const quoted = (m) => `> ${m.text.replace(/\s+/g, " ").trim().slice(0, 1500)}\n— ${m.title || "a page"} (${m.url})`;

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const go = async () => {
    switch (m.t) {
      case "connect":
        retry = 1000;
        if (m.auto) await chrome.storage.local.remove("noAuto");
        ws?.close();
        ws = null;
        await connect();
        return { ok: true, link: !!(await L.get()) };
      case "forget":
        await chrome.storage.local.set({ noAuto: true });
        await L.forget();
        ws?.close();
        ws = null;
        await setStatus("unpaired");
        return { ok: true };
      case "status":
        return { ...(await chrome.storage.session.get(["status", "statusWhy"])), link: !!(await L.get()), version: VERSION };
      case "share":
        await share(m.tab, m.space);
        return { ok: true };
      case "takeBack":
        return { ok: true, space: await takeBack(m.tab) };
      case "whose":
        return { space: await spaceOfTab(m.tab) };
      case "stop":
        await stopMate(m.mate);
        return { ok: true };
      case "stopAll":
        for (const id of Object.keys((await state()).live)) await stopMate(id);
        return { ok: true };
      case "focus": {
        // Watch: the tab a mate is in brought in front of the person, in its window.
        const t = await chrome.tabs.update(m.tab, { active: true }).catch(() => null);
        if (t) await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
        return { ok: !!t };
      }
      case "tabsOf": {
        const space = m.space;
        const by = (await chrome.storage.session.get("by")).by || {};
        return { tabs: (await tabsOf(space)).map((t) => ({ id: t.id, title: t.title, url: t.url, favIconUrl: t.favIconUrl, active: t.active, by: by[t.id] || "" })) };
      }
      case "needs":
        badge(m.n);
        return { ok: true };
      case "crew": {
        if (!(await L.get())) return { crew: null };
        const c = await crew().catch(() => null);
        const pick = (await chrome.storage.local.get("mate")).mate;
        return { crew: c, mate: pick };
      }
    }
    return { ok: false };
  };
  go().then(reply, (e) => reply({ ok: false, error: e?.message || String(e) }));
  return true;
});

// Friday for Chrome's side panel (Arun, 2026-12-01: "way better design ... a chat interface that is easily usable and nicely designed
// along with easy connecting for the crew mates"). Who to talk to: each crew mate, and each room, whose mates share one tab group
// and work in it together. Who is in Chrome now and what each is doing, with Stop. The picked one's chat, with what it did in
// Chrome folded to a line, and what waits on the person, answered here. And the tab line: whether the tab in front of the person
// is shared, with Share and Take back. Connecting needs nothing typed: Friday leaves a key in this extension's folder (link.js
// autoPair); a code from Settings › Chrome is the fallback. Talks to Friday with this Chrome's token (link.js); sharing, taking
// back and stopping are the service worker's (background.js).
(() => {
  const L = globalThis.FridayLink;
  const S = globalThis.FridaySafety;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  /** For a check of the panel opened as a page: the tab it is about. */
  const PINNED = params.get("tab") ? Number(params.get("tab")) : null;
  const sw = (m) => chrome.runtime.sendMessage(m);

  const st = { crew: null, target: null, tab: null, whose: null, events: [], needs: [], allNeeds: [], pending: [], sig: "", friday: "", live: {} };

  // ── Who to talk to ──────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The rooms the panel offers: several mates working together, never a mate's own thread. */
  const rooms = () => (st.crew?.rooms || []).filter((r) => !r.thread && (r.members || []).length > 1);
  const mateById = (id) => st.crew?.mates.find((m) => m.id === id) || null;
  const target = () => {
    const t = st.target;
    if (t?.kind === "room") {
      const r = rooms().find((x) => x.id === t.id);
      if (r) return { kind: "room", id: r.id, name: r.name, tint: r.tint, room: r, members: r.members.map(mateById).filter(Boolean) };
    }
    const m = (t?.kind === "mate" && mateById(t.id)) || st.crew?.mates[0];
    return m ? { kind: "mate", id: m.id, name: m.name, tint: m.tint, mate: m, members: [m] } : null;
  };
  /** Where the picked one's tabs are: a mate's own group, or the room's shared one (background.js spaceOf). */
  const spaceOf = (t) => (t.kind === "room" ? { key: `room:${t.id}`, name: t.name, tint: t.tint, room: t.id } : { key: t.id, name: t.name, tint: t.tint });
  /** Where the chat is: a mate's lane in the Crew room, or the whole room (read across its lanes, sent to its lead). */
  const chatOf = (t) => (t.kind === "room" ? { sid: t.room.sid, invite: t.room.invite, lane: null, to: t.room.lead || null } : { sid: st.crew.sid, invite: st.crew.invite, lane: t.mate.lane, to: t.mate.lane });
  /** Who said an agent message: in a room, the mate whose lane it is. */
  const speaker = (t, ev) => {
    if (t.kind === "mate") return t.mate;
    const id = Object.keys(t.room.lanes || {}).find((k) => t.room.lanes[k] === ev.lane);
    return mateById(id) || { name: "A crew mate", tint: "#9a9893" };
  };

  // ── Small DOM helpers ───────────────────────────────────────────────────────────────────────────────────────────────────
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const face = (m, size = 20, busy = false) => {
    const f = el("span", `face s${size}${busy ? " busy" : ""}`);
    f.style.setProperty("--fc", m?.tint || "#9a7cf0");
    f.setAttribute("aria-hidden", "true");
    return f;
  };
  const stack = (ms, size = 16) => {
    const s = el("span", "stack");
    s.setAttribute("aria-hidden", "true");
    for (const m of ms.slice(0, 3)) s.append(face(m, size));
    return s;
  };
  const svg = (d, size = 14, sw2 = 1.5) => {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 16 16");
    s.setAttribute("width", size);
    s.setAttribute("height", size);
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", sw2);
    s.setAttribute("stroke-linecap", "round");
    s.setAttribute("stroke-linejoin", "round");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    s.append(p);
    return s;
  };
  const ICON = {
    globe: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM2 8h12M8 2c1.6 1.7 2.4 3.7 2.4 6S9.6 12.3 8 14M8 2C6.4 3.7 5.6 5.7 5.6 8s.8 4.3 2.4 6",
    chev: "M6 4l4 4-4 4",
    x: "M4.5 4.5l7 7M11.5 4.5l-7 7",
    doc: "M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 9h4M6 11.5h4",
    search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.6 10.6 14 14",
    find: "M2.5 4h11M2.5 8h6M2.5 12h4M12 13.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM13.5 13 15 14.5",
    split: "M3 3h4v4H3zM9 9h4v4H9zM9 3h4v4H9zM3 9h4v4H3z",
  };
  const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hostOf = (u) => {
    try {
      return new URL(u).host.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const hostPath = (u) => {
    try {
      const x = new URL(u);
      return `${x.host.replace(/^www\./, "")}${x.pathname === "/" ? "" : x.pathname}`;
    } catch {
      return u;
    }
  };
  const clip = (s, n) => {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };

  /**
   * A mate's words: paragraphs, headings, lists (plain and numbered), quotes, code blocks, tables, and bold, code and links in a
   * line. Built as nodes, never as HTML.
   */
  function words(text) {
    const out = document.createDocumentFragment();
    const inline = (line, into) => {
      const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g;
      let at = 0;
      for (const m of line.matchAll(re)) {
        if (m.index > at) into.append(line.slice(at, m.index));
        const s = m[0];
        if (s.startsWith("**")) into.append(el("b", "", s.slice(2, -2)));
        else if (s.startsWith("`")) into.append(el("code", "", s.slice(1, -1)));
        else {
          const md = /^\[([^\]]+)\]\((.+)\)$/.exec(s);
          const a = el("a", "", md ? md[1] : s);
          a.href = md ? md[2] : s;
          a.target = "_blank";
          a.rel = "noreferrer";
          into.append(a);
        }
        at = m.index + s.length;
      }
      if (at < line.length) into.append(line.slice(at));
    };
    const lines = String(text || "").trim().split("\n");
    let i = 0;
    const para = [];
    const flush = () => {
      if (!para.length) return;
      const p = el("p");
      para.forEach((l, j) => {
        if (j) p.append(el("br"));
        inline(l, p);
      });
      out.append(p);
      para.length = 0;
    };
    while (i < lines.length) {
      const l = lines[i];
      if (/^```/.test(l)) {
        flush();
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        i++;
        const pre = el("pre");
        pre.append(el("code", "", code.join("\n")));
        out.append(pre);
        continue;
      }
      const h = /^(#{1,4})\s+(.*)$/.exec(l);
      if (h) {
        flush();
        const e = el(h[1].length <= 2 ? "h3" : "h4");
        inline(h[2], e);
        out.append(e);
        i++;
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
        flush();
        const row = (x) => x.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const t = el("table");
        const head = el("tr");
        for (const c of row(l)) inline(c, head.appendChild(el("th")));
        t.append(head);
        for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
          const tr = el("tr");
          for (const c of row(lines[i])) inline(c, tr.appendChild(el("td")));
          t.append(tr);
        }
        const w = el("div", "tbl");
        w.append(t);
        out.append(w);
        continue;
      }
      const ul = /^\s*[-*•]\s+/.test(l);
      const ol = /^\s*\d+[.)]\s+/.test(l);
      if (ul || ol) {
        flush();
        const list = el(ol ? "ol" : "ul");
        for (; i < lines.length && (ol ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(lines[i]); i++) inline(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ""), list.appendChild(el("li")));
        out.append(list);
        continue;
      }
      if (/^>\s?/.test(l)) {
        flush();
        const q = el("blockquote");
        const ql = [];
        for (; i < lines.length && /^>\s?/.test(lines[i]); i++) ql.push(lines[i].replace(/^>\s?/, ""));
        ql.forEach((x, j) => (j && q.append(el("br")), inline(x, q)));
        out.append(q);
        continue;
      }
      if (!l.trim()) flush();
      else para.push(l);
      i++;
    }
    flush();
    return out;
  }

  // ── Connecting ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  let pairTimer = null;
  function showPair(say = "", err = "") {
    $("pair").hidden = false;
    $("app").hidden = true;
    $("more").hidden = true;
    $("openFriday").hidden = true;
    $("link").hidden = true;
    $("pairSay").textContent = say || "Open Friday on this computer, and this connects by itself.";
    $("pairErr").textContent = err;
    // Keeps looking while the panel is open: Friday opened later connects without a click.
    clearInterval(pairTimer);
    pairTimer = setInterval(async () => {
      if ($("pair").hidden || document.visibilityState !== "visible") return;
      const r = await sw({ t: "connect" }).catch(() => null);
      if (r?.link) void start();
    }, 3000);
  }
  function showApp() {
    clearInterval(pairTimer);
    $("pair").hidden = true;
    $("app").hidden = false;
    $("more").hidden = false;
    $("openFriday").hidden = false;
    $("link").hidden = false;
  }

  $("retry").addEventListener("click", async () => {
    $("retry").disabled = true;
    $("pairErr").textContent = "";
    $("pairSay").textContent = "Looking for Friday on this computer…";
    try {
      const r = await sw({ t: "connect", auto: true });
      if (r?.link) return void (await start());
      $("pairSay").textContent = "Friday isn't answering. Open it on this computer, and this connects by itself.";
      $("codeBox").open = true;
    } finally {
      $("retry").disabled = false;
    }
  });

  $("pairForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("pairErr").textContent = "";
    $("pairBtn").disabled = true;
    try {
      await L.pair($("addr").value, $("code").value);
      await sw({ t: "connect", auto: true });
      $("code").value = "";
      await start();
    } catch (err) {
      $("pairErr").textContent = err.message;
    } finally {
      $("pairBtn").disabled = false;
    }
  });

  $("more").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("menu").hidden;
    $("menu").hidden = !open;
    $("more").setAttribute("aria-expanded", String(open));
    if (open) $("forget").focus();
  });
  document.addEventListener("click", () => {
    $("menu").hidden = true;
    $("more").setAttribute("aria-expanded", "false");
  });
  $("forget").addEventListener("click", async () => {
    await sw({ t: "forget" });
    st.crew = null;
    showPair("Disconnected. Your crew can't use this Chrome until you connect it again.");
  });
  $("stopAll").addEventListener("click", async () => {
    $("stopAll").disabled = true;
    await sw({ t: "stopAll" }).catch(() => {});
    $("stopAll").disabled = false;
  });
  $("openFriday").addEventListener("click", async () => {
    const link = await L.get();
    const url = st.friday || link?.base;
    if (url) void chrome.tabs.create({ url });
  });

  function renderLink(status) {
    const b = $("link");
    b.className = `link ${status === "connected" ? "on" : "off"}`;
    $("linkText").textContent = status === "connected" ? "Connected" : "Reconnecting…";
  }

  // ── Who to talk to ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const needsOf = (t) => st.allNeeds.filter((n) => (t.kind === "room" ? n.where?.sid === t.room.sid : n.who === t.name && n.where?.sid !== undefined && !rooms().some((r) => r.sid === n.where.sid)));

  /**
   * Who to talk to, for a crew of any size (Arun, 2026-12-02: "the row of the crew agents can get crowded/hidden if there is
   * alot"): the one picked, named; then faces only, as many as fit, whoever waits on the person or is in Chrome first, then the ones
   * picked lately; and "+N" for the rest, which opens the switcher (search, rooms and mates, each one's state).
   */
  const everyone = () => [
    ...(st.crew?.mates || []).map((m) => ({ kind: "mate", id: m.id, name: m.name, mate: m, members: [m] })),
    ...rooms().map((r) => ({ kind: "room", id: r.id, name: r.name, room: r, members: r.members.map(mateById).filter(Boolean) })),
  ];
  const liveOf = (id) => (st.live[id] && liveNow().includes(st.live[id]) ? st.live[id] : null);
  const liveIn = (o) => o.members.some((m) => liveOf(m.id));
  const busyIn = (o) => o.members.some((m) => m.status === "working");
  const lead = (o, size) => (o.kind === "room" ? stack(o.members, size === 24 ? 16 : 14) : face(o.mate, size, o.mate.status === "working"));
  const labelOf = (o) => {
    const n = needsOf(o).length;
    return `${o.name}${liveIn(o) ? ", in Chrome now" : ""}${n ? `, ${n} waiting on you` : ""}`;
  };
  /** What one is doing now, in a few words: what waits, what it does in Chrome, or its role. */
  const stateOf = (o) => {
    const n = needsOf(o).length;
    if (n) return { text: `${n} waiting on you`, cls: "wait" };
    const l = o.members.map((m) => liveOf(m.id)).find(Boolean);
    if (l) return { text: `${o.kind === "room" ? `${l.name} · ` : ""}${l.line}${l.where ? ` · ${l.where}` : ""}`, cls: "live" };
    if (busyIn(o)) return { text: "Working", cls: "" };
    return { text: o.kind === "room" ? o.members.map((m) => m.name).join(", ") : o.mate.role || "Crew mate", cls: "" };
  };
  let recent = [];
  void chrome.storage.local.get("recent").then((r) => (recent = r.recent || []));
  const keyOf = (o) => `${o.kind}:${o.id}`;
  /** Most wanted first: what waits on the person, then who is in Chrome, then working, then picked lately, then as listed. */
  const ranked = (list) =>
    list
      .map((o, i) => ({ o, w: needsOf(o).length * 1000 + (liveIn(o) ? 100 : 0) + (busyIn(o) ? 10 : 0) - (recent.includes(keyOf(o)) ? recent.indexOf(keyOf(o)) * 0.01 - 1 : 0), i }))
      .sort((a, b) => b.w - a.w || a.i - b.i)
      .map((x) => x.o);

  function renderTargets() {
    const nav = $("targets");
    nav.replaceChildren();
    const now = target();
    const all = everyone();
    if (!all.length) return;
    const cur = all.find((o) => now && o.kind === now.kind && o.id === now.id) || all[0];
    const isCur = (o) => o === cur;
    // The one picked: its face and name, and the switcher a click away.
    const c = el("button", `tg cur${cur.kind === "room" ? " room" : ""}`);
    c.type = "button";
    c.setAttribute("role", "tab");
    c.setAttribute("aria-selected", "true");
    c.setAttribute("aria-label", labelOf(cur));
    c.title = "Switch who you talk to";
    c.append(lead(cur, 20), el("span", "nm", cur.name));
    if (liveIn(cur)) c.append(el("i", "ld"));
    if (needsOf(cur).length) c.append(el("span", "n", String(needsOf(cur).length)));
    c.append(svg("M4.5 6.5 8 10l3.5-3.5", 12, 1.6));
    c.addEventListener("click", () => openPicker());
    nav.append(c);
    // The others as faces, as many as the row holds, and +N.
    const rest = ranked(all.filter((o) => !isCur(o)));
    const strip = el("div", "quick");
    nav.append(strip);
    const roomW = 38;
    const faceW = 32;
    const width = nav.clientWidth - c.offsetWidth - 20;
    let used = 0;
    let shown = 0;
    for (const o of rest) {
      const w = o.kind === "room" ? roomW : faceW;
      const leftAfter = rest.length - shown - 1;
      if (used + w + (leftAfter > 0 ? 40 : 0) > width) break;
      const b = el("button", `qf${o.kind === "room" ? " room" : ""}`);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", "false");
      b.setAttribute("aria-label", labelOf(o));
      b.title = `${o.name} · ${stateOf(o).text}`;
      b.append(lead(o, 24));
      if (liveIn(o)) b.append(el("i", "ld"));
      const n = needsOf(o).length;
      if (n) b.append(el("span", "n", String(n)));
      b.addEventListener("click", () => pick({ kind: o.kind, id: o.id }));
      strip.append(b);
      used += w;
      shown++;
    }
    const hidden = rest.length - shown;
    if (hidden > 0) {
      const waiting = rest.slice(shown).reduce((k, o) => k + needsOf(o).length, 0);
      const m = el("button", `more${waiting ? " wait" : ""}`, `+${hidden}`);
      m.type = "button";
      m.setAttribute("aria-label", `${hidden} more${waiting ? `, ${waiting} waiting on you` : ""}`);
      m.title = "Everyone";
      m.addEventListener("click", () => openPicker());
      strip.append(m);
    }
  }
  // Fitted again as the panel is resized.
  new ResizeObserver(() => !$("app").hidden && renderTargets()).observe($("targets"));

  /** The switcher: everyone, searchable, rooms and mates apart, each with what it is doing; arrows and Enter to pick. */
  function openPicker() {
    closePicker();
    const box = el("div", "picker");
    box.id = "picker";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Who to talk to");
    const q = el("input", "pq");
    q.placeholder = "Find a crew mate or room…";
    q.setAttribute("aria-label", "Find a crew mate or room");
    const list = el("div", "pl");
    list.setAttribute("role", "listbox");
    box.append(q, list);
    let rows = [];
    let at = 0;
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      const all = everyone().filter((o) => !term || o.name.toLowerCase().includes(term) || (o.kind === "room" && o.members.some((m) => m.name.toLowerCase().includes(term))) || (o.mate?.role || "").toLowerCase().includes(term));
      const now = target();
      list.replaceChildren();
      rows = [];
      const section = (title, items) => {
        if (!items.length) return;
        list.append(el("div", "ph", title));
        for (const o of items) {
          const r = el("button", "pr");
          r.type = "button";
          r.setAttribute("role", "option");
          const sel = now && o.kind === now.kind && o.id === now.id;
          r.setAttribute("aria-selected", String(!!sel));
          const s = stateOf(o);
          const t = el("span", "pt");
          t.append(el("b", "", o.name), el("small", s.cls, s.text));
          r.append(lead(o, 24), t);
          if (liveIn(o)) r.append(el("i", "ld"));
          if (sel) r.append(svg("M3.5 8.5 6.5 11.5 12.5 4.5", 13, 1.7));
          r.addEventListener("click", () => (closePicker(), pick({ kind: o.kind, id: o.id })));
          r.addEventListener("mousemove", () => focusRow(rows.indexOf(r)));
          list.append(r);
          rows.push(r);
        }
      };
      const ord = ranked(all);
      section("Rooms", ord.filter((o) => o.kind === "room"));
      section("Crew", ord.filter((o) => o.kind === "mate"));
      if (!rows.length) list.append(el("div", "pe", "Nobody by that name"));
      focusRow(0);
    };
    const focusRow = (i) => {
      at = Math.max(0, Math.min(rows.length - 1, i));
      rows.forEach((r, j) => r.classList.toggle("hi", j === at));
      rows[at]?.scrollIntoView({ block: "nearest" });
    };
    q.addEventListener("input", draw);
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") (e.preventDefault(), focusRow(at + 1));
      else if (e.key === "ArrowUp") (e.preventDefault(), focusRow(at - 1));
      else if (e.key === "Enter") (e.preventDefault(), rows[at]?.click());
      else if (e.key === "Escape") (e.preventDefault(), closePicker(), $("targets").querySelector(".cur")?.focus());
    });
    $("app").append(box);
    draw();
    q.focus();
    setTimeout(() => document.addEventListener("mousedown", outside), 0);
  }
  const outside = (e) => !$("picker")?.contains(e.target) && !e.target.closest?.(".cur, .more") && closePicker();
  function closePicker() {
    $("picker")?.remove();
    document.removeEventListener("mousedown", outside);
  }

  async function pick(t) {
    st.target = t;
    recent = [`${t.kind}:${t.id}`, ...recent.filter((k) => k !== `${t.kind}:${t.id}`)].slice(0, 12);
    void chrome.storage.local.set({ recent });
    st.events = [];
    st.pending = [];
    st.sig = "";
    await chrome.storage.local.set({ target: { kind: t.kind, id: t.id, name: target()?.name || "" } });
    renderTargets();
    renderTab();
    render();
    tabsSig = "";
    void renderTabs();
    void refreshChat();
    $("msg").focus();
  }

  // ── Who is in Chrome now ────────────────────────────────────────────────────────────────────────────────────────────────
  // A line outlives its mate's turn when the worker's clear-it-in-a-moment timer is lost (Chrome put the worker to sleep), and for
  // that moment anyway: it said "Rex Picking from a menu" with Stop under Rex's finished answer. Gone once Friday says the mate
  // isn't working, or once the chat holds its answer (words, no more steps) from after the line was set.
  const answeredSince = (l) =>
    st.events.some((ev) => {
      const b = ev.body;
      if (b?.type !== "agent.message" || (b.toolCalls || []).length || !(b.text || "").trim()) return false;
      if (!(new Date(ev.ts).getTime() > l.at)) return false;
      const t = target();
      return !!t && speaker(t, ev)?.id === l.id;
    });
  const liveNow = () => Object.values(st.live).filter((l) => {
    const m = mateById(l.id);
    // Friday's word only once it was asked after the line was set: the crew is read every 8 s, so a mate just started can still read idle.
    const idle = !!m && !!m.status && m.status !== "working" && (st.crewAt || 0) > l.at;
    return !idle && !answeredSince(l);
  });
  function renderLive() {
    const box = $("live");
    box.replaceChildren();
    const now = liveNow();
    for (const l of now.sort((a, b) => a.at - b.at)) {
      const row = el("div", "lv");
      row.style.setProperty("--fc", l.tint || "#9a7cf0");
      const t = el("div", "t");
      const b = el("b", "", `${l.name} `);
      b.append(el("span", "", l.line));
      t.append(b, el("small", "", [l.where, l.room ? `with the ${l.room} room` : ""].filter(Boolean).join(" · ") || "In Chrome"));
      const stop = el("button", "go", "Stop");
      stop.type = "button";
      stop.setAttribute("aria-label", `Stop ${l.name}`);
      stop.addEventListener("click", async () => {
        stop.disabled = true;
        await sw({ t: "stop", mate: l.id }).catch(() => {});
      });
      stop.addEventListener("click", (e) => e.stopPropagation(), true);
      row.append(face(l, 24, true), t, stop);
      // Watch: its tab brought in front of the person.
      if (l.tab) {
        row.title = `Watch ${l.name} in its tab`;
        row.setAttribute("role", "button");
        row.tabIndex = 0;
        const go = () => void sw({ t: "focus", tab: l.tab });
        row.addEventListener("click", go);
        row.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
      }
      box.append(row);
    }
    $("stopAll").hidden = now.length < 2;
    renderTargets();
  }

  // ── The picked one's tabs ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Where its work is in Chrome: each tab in its group (a room's, shared), who used it last, one click to bring it in front. */
  let tabsSig = "";
  async function renderTabs() {
    const t = target();
    const box = $("tabs");
    if (!t) return box.replaceChildren();
    const r = await sw({ t: "tabsOf", space: spaceOf(t) }).catch(() => null);
    const tabs = r?.tabs || [];
    const sig = JSON.stringify([t.id, tabs.map((x) => [x.id, x.title, x.favIconUrl, x.by])]);
    if (sig === tabsSig) return;
    tabsSig = sig;
    box.replaceChildren();
    if (!tabs.length) return;
    box.append(el("span", "lbl", t.kind === "room" ? "Their tabs" : `${t.name}'s tabs`));
    for (const x of tabs) {
      const b = el("button", "tb");
      b.type = "button";
      b.title = `${x.title || x.url}${x.by ? ` · ${x.by} used it last` : ""}`;
      b.setAttribute("aria-label", `Go to ${x.title || hostOf(x.url)}`);
      if (x.favIconUrl && /^https?:|^data:/.test(x.favIconUrl)) {
        const i = el("img");
        i.src = x.favIconUrl;
        i.alt = "";
        i.addEventListener("error", () => i.replaceWith(svg(ICON.globe, 14)));
        b.append(i);
      } else b.append(svg(ICON.globe, 14));
      b.append(el("span", "", clip(x.title || hostOf(x.url), 40)));
      const who = t.kind === "room" && x.by ? t.members.find((m) => m.name === x.by) : null;
      if (who) b.append(face(who, 16));
      b.addEventListener("click", () => void sw({ t: "focus", tab: x.id }));
      box.append(b);
    }
  }

  // ── The tab line ────────────────────────────────────────────────────────────────────────────────────────────────────────
  function renderTab() {
    const t = target();
    const line = $("tabLine");
    line.replaceChildren();
    const tab = st.tab;
    const usable = tab && S.pageAllowed(tab.url || tab.pendingUrl || "", st.friday);
    const fav = () => {
      if (tab?.favIconUrl && /^https?:|^data:/.test(tab.favIconUrl)) {
        const i = el("img");
        i.src = tab.favIconUrl;
        i.alt = "";
        i.addEventListener("error", () => i.replaceWith(Object.assign(svg(ICON.globe, 14), { classList: "glob" })));
        return i;
      }
      const g = svg(ICON.globe, 14);
      g.classList.add("glob");
      return g;
    };
    if (st.whose) {
      const mine = t && st.whose.key === spaceOf(t).key;
      document.documentElement.style.setProperty("--c", st.whose.tint || "#9a7cf0");
      const p = el("span", "pill with");
      p.append(el("i"), el("span", "", mine ? `${t.name} can use this tab` : `In ${st.whose.name}'s tabs`));
      const x = el("button", "x");
      x.type = "button";
      x.title = "Take back";
      x.setAttribute("aria-label", "Take back");
      x.append(svg(ICON.x, 12, 1.6));
      x.addEventListener("click", () => void tabAction("back"));
      p.append(x);
      line.append(p);
    } else if (tab && usable && t) {
      const b = el("button", "pill");
      b.type = "button";
      b.title = `Put this tab in ${t.name}'s group, so ${t.kind === "room" ? "they" : t.name} can read it and work in it`;
      b.setAttribute("aria-label", `Share this tab with ${t.name}`);
      b.append(fav(), el("span", "", `Share ${hostOf(tab.url) || "this tab"}`));
      b.addEventListener("click", () => void tabAction("share"));
      line.append(b);
    } else if (tab) {
      const p = el("span", "pill");
      p.append(fav(), el("span", "", "Crew can't use this page"));
      line.append(p);
    }
    $("msg").placeholder = !t ? "Message your crew…" : t.kind === "room" ? `Message the ${t.name} room…` : `Ask ${t.name} anything…`;
  }

  async function tabAction(what) {
    const tab = st.tab;
    if (!tab) return;
    try {
      if (what === "back") await sw({ t: "takeBack", tab: tab.id });
      else {
        const r = await sw({ t: "share", tab: tab.id, space: spaceOf(target()) });
        if (r?.error) banner(r.error);
      }
    } finally {
      await refreshTab();
    }
  }

  function banner(text) {
    const b = $("banner");
    b.textContent = text || "";
    b.hidden = !text;
  }

  // ── The chat ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** One chrome step as a short line: what it did, and where. Null for looking over its tabs. */
  function stepLine(a) {
    const where = (u) => hostPath(u || "");
    switch (a.action) {
      case "list_tabs":
        return null;
      case "search":
        return ["Searched", `“${clip(a.query, 50)}”`];
      case "open":
        return ["Opened", where(a.url)];
      case "navigate":
        return ["Went to", where(a.url)];
      case "read":
        return ["Read", "the page"];
      case "screenshot":
        return ["Looked at", "the page"];
      case "find":
        return ["Looked for", `“${clip(a.query, 40)}”`];
      case "click":
        return ["Clicked", "on the page"];
      case "type":
        return ["Typed", `“${clip(a.text, 40)}”`];
      case "select":
        return ["Picked", `“${clip(a.option, 40)}”`];
      case "hover":
        return ["Pointed at", "something"];
      case "press":
        return ["Pressed", a.key || "a key"];
      case "scroll":
        return ["Scrolled", a.direction || "down"];
      case "back":
        return ["Went", "back"];
      case "forward":
        return ["Went", "forward"];
      case "reload":
        return ["Reloaded", "the page"];
      case "wait":
        return ["Waited", a.query ? `for “${clip(a.query, 30)}”` : `${a.seconds || 2}s`];
      case "close":
        return ["Closed", "a tab"];
    }
    return ["Used", "Chrome"];
  }
  const argsOf = (call) => {
    try {
      return JSON.parse(call.arguments || "{}");
    } catch {
      return {};
    }
  };
  const nameOfCall = (call) => String(call.name || "").replace(/^mcp__friday__|^friday[._]/, "");

  /** A message's Chrome steps, as [verb, what] pairs. */
  const stepsOf = (calls) => calls.filter((c) => nameOfCall(c) === "chrome").map((c) => stepLine(argsOf(c))).filter(Boolean);

  /** A turn's steps in Chrome, folded to one line (the latest step) that opens to each of them. */
  function trail(steps) {
    const d = el("details", "trail");
    const s = el("summary");
    const last = steps.at(-1);
    s.append(svg(ICON.globe, 13), el("span", "", steps.length === 1 ? "In Chrome ·" : `${steps.length} steps in Chrome ·`), el("b", "", `${last[0]} ${last[1]}`));
    if (steps.length > 1) s.append(Object.assign(svg(ICON.chev, 11, 1.7), { classList: "chev" }));
    d.append(s);
    if (steps.length > 1) {
      const ol = el("ol");
      for (const [verb, what] of steps) {
        const li = el("li", "", `${verb} `);
        li.append(el("b", "", what));
        ol.append(li);
      }
      d.append(ol);
    }
    return d;
  }

  /** Work a message made or changed (a doc, a table), as a card. */
  function madeOf(calls) {
    const out = [];
    for (const c of calls) {
      const name = nameOfCall(c);
      if (!/^(make_artifact|edit_artifact|update_table)$/.test(name)) continue;
      const a = argsOf(c);
      const r = el("div", "result");
      const kind = name === "update_table" ? "Table" : a.kind ? String(a.kind).replace(/^\w/, (x) => x.toUpperCase()) : "Work";
      r.append(el("b", "", a.title || a.artifact || a.name || "Untitled"), el("span", "", `${kind} · ${name === "make_artifact" ? "made" : "changed"}`));
      out.push(r);
    }
    return out;
  }

  const SHARED_NOTE = /\n\n\(On the tab I shared with you: [^\n]*\)$/;

  function render() {
    const feed = $("feed");
    const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.replaceChildren();
    if (!st.crew) return;
    const t = target();
    if (!t) {
      const e = el("div", "empty");
      e.append(face({ tint: "#c9c7c1" }, 44), el("h2", "", "No crew mates yet"), el("p", "", "Make one in Friday, and it can work in Chrome with you from here."));
      feed.append(e);
      return;
    }
    // One row per speaker's run of messages; its steps in Chrome, which come a message each, folded into one line until it says
    // something, then a new line for the next steps.
    let cur = null;
    let shown = 0;
    const close = () => {
      if (cur?.steps.length) cur.slot.replaceWith(trail(cur.steps));
      if (cur) cur.steps = [];
    };
    for (const ev of st.events) {
      const b = ev.body;
      if (b.type === "instruction") {
        if (b.mesh || b.peer || b.keepGoing || b.approval || b.card || ev.actor?.kind !== "human") continue;
        close();
        cur = null;
        feed.append(meBubble(b.text.replace(SHARED_NOTE, "")));
        shown++;
      } else if (b.type === "agent.message") {
        const calls = b.toolCalls || [];
        const steps = stepsOf(calls);
        const made = madeOf(calls);
        const text = (b.text || "").trim();
        if (!text && !steps.length && !made.length) continue;
        const who = speaker(t, ev);
        if (cur?.who !== who) {
          close();
          const row = el("div", "msg");
          const body = el("div", "t");
          const n = el("div", "who", who.name);
          if (ev.ts) n.append(el("time", "", time(ev.ts)));
          body.append(n);
          row.append(face(who, 24), body);
          feed.append(row);
          cur = { who, body, steps: [], slot: null };
          shown++;
        }
        if (text) {
          close();
          cur.body.append(words(text));
        }
        if (steps.length) {
          if (!cur.steps.length) {
            cur.slot = el("span");
            cur.body.append(cur.slot);
          }
          cur.steps.push(...steps);
        }
        cur.body.append(...made);
      }
    }
    close();
    for (const p of st.pending) feed.append(meBubble(p, true));
    for (const m of t.members.filter((x) => x.status === "working")) {
      const d = el("div", "typing");
      const dots = el("span", "dots");
      dots.append(el("i"), el("i"), el("i"));
      d.append(face(m, 24, true), el("span", "", liveOf(m.id) ? `${m.name} is ${liveOf(m.id).line.replace(/^\w/, (x) => x.toLowerCase())}` : `${m.name} is working`), dots);
      feed.append(d);
    }
    for (const n of st.needs) feed.append(needCard(n));
    if (!shown && !st.pending.length && !st.needs.length) feed.append(empty(t));
    if (near) feed.scrollTop = feed.scrollHeight;
  }

  /** Who this is, what it can do in Chrome, and a few things to ask. */
  function empty(t) {
    const e = el("div", "empty");
    const usable = st.tab && S.pageAllowed(st.tab.url || "", st.friday);
    if (t.kind === "room") {
      e.append(stack(t.members, 36), el("h2", "", t.name), el("p", "", `${t.members.map((m) => m.name).join(", ")} work in one tab group here, together. Each opens what it needs; share a tab and all of them can use it.`));
    } else {
      e.append(face(t.mate, 44), el("h2", "", `${t.name} can use Chrome with you`), el("p", "", `It searches, reads and clicks in its own tabs, signed in as you. Share a tab when you want it on yours.`));
    }
    const ideas = el("div", "ideas");
    const idea = (icon, label, go) => {
      const b = el("button", "idea");
      b.type = "button";
      b.append(svg(icon, 14), el("span", "", label));
      b.addEventListener("click", go);
      ideas.append(b);
    };
    const fill = (text) => {
      const box = $("msg");
      box.value = text;
      grow();
      box.focus();
      box.setSelectionRange(text.length, text.length);
    };
    if (usable)
      idea(ICON.doc, `Sum up ${hostOf(st.tab.url) || "this page"}`, async () => {
        if (!st.whose) await tabAction("share");
        await sendText("Sum up this page for me: what it is, and what matters on it.");
      });
    idea(ICON.search, "Search the web for…", () => fill("Search the web for "));
    if (t.kind === "room") idea(ICON.split, "Split a job between you…", () => fill("Split this up between you, each in your own tabs: "));
    else if (usable) idea(ICON.find, "Find something on this page…", () => fill("On this page, find "));
    e.append(ideas);
    return e;
  }

  function meBubble(text, pending = false) {
    const d = el("div", `me${pending ? " pending" : ""}`);
    const lines = String(text).split("\n");
    const q = lines.filter((l) => l.startsWith("> ") || l.startsWith("— "));
    d.append(lines.filter((l) => !l.startsWith("> ") && !l.startsWith("— ")).join("\n").trim());
    if (q.length) d.append(el("blockquote", "", q.map((l) => l.replace(/^> /, "")).join("\n")));
    return d;
  }

  /** What waits on the person from the crew: a go-ahead, a question; answered here. */
  function needCard(n) {
    const card = el("div", "ask");
    const h = el("div", "h");
    // A go-ahead for one thing reads as that thing ("Click “Post it” on x.com in Chrome"), not as "Ivy is asking before it goes on".
    const one = n.kind === "approval" && n.detail && !n.detail.includes("\n");
    const q = one ? `${n.detail}?` : n.text;
    h.append(el("span", "q", q.length > 160 ? `${q.slice(0, 159)}…` : q), el("span", "badge", "Needs you"));
    const body = el("div", "b");
    const who = st.crew?.mates.find((x) => x.name === n.who);
    const w = el("div", "whom");
    if (who) w.append(face(who, 16));
    w.append(`${n.who}${n.where?.room ? ` · ${n.where.room}` : ""}`);
    body.append(w);
    if (n.detail && !one) body.append(el("div", "", n.detail.length > 400 ? `${n.detail.slice(0, 399)}…` : n.detail));
    const acts = el("div", "acts");
    const answer = async (value, edited = false) => {
      for (const x of acts.querySelectorAll("button")) x.disabled = true;
      try {
        await L.api("/api/needs-you/answer", { method: "POST", body: { id: n.id, answer: value, edited } });
        st.allNeeds = st.allNeeds.filter((x) => x.id !== n.id);
        st.needs = st.needs.filter((x) => x.id !== n.id);
        render();
        renderTargets();
        void refreshChat();
      } catch (e) {
        banner(e.message);
        for (const x of acts.querySelectorAll("button")) x.disabled = false;
      }
    };
    if (n.free) {
      const ed = el("button", "btn gh", "Edit");
      ed.type = "button";
      ed.addEventListener("click", () => {
        const ta = el("textarea");
        ta.value = n.suggestion?.answer && !n.choices.some((c) => c.value === n.suggestion.answer) ? n.suggestion.answer : "";
        ta.placeholder = "Your answer…";
        body.insertBefore(ta, acts);
        ta.focus();
        acts.replaceChildren();
        const sendB = el("button", "btn pri", "Send");
        sendB.type = "button";
        sendB.addEventListener("click", () => ta.value.trim() && answer(ta.value.trim(), true));
        acts.append(sendB);
      });
      acts.append(ed);
    }
    const yes = (c) => c.value === "yes" || /^(yes|allow|go ahead|approve|ok|let it)/i.test(c.label);
    const choices = [...n.choices].sort((a, b) => Number(yes(a)) - Number(yes(b)));
    for (const c of choices) {
      const pri = n.suggestion ? c.value === n.suggestion.answer : yes(c);
      const b = el("button", `btn${pri ? " pri" : ""}`, c.label);
      b.type = "button";
      b.addEventListener("click", () => answer(c.value));
      acts.append(b);
    }
    body.append(acts);
    card.append(h, body);
    return card;
  }

  // ── Sending ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const box = $("msg");
  const grow = () => {
    box.style.height = "auto";
    box.style.height = `${Math.min(160, box.scrollHeight)}px`;
    $("send").disabled = !box.value.trim();
  };
  box.addEventListener("input", grow);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void sendNow();
    }
  });
  $("send").addEventListener("click", () => void sendNow());

  async function sendNow() {
    const text = box.value.trim();
    if (!text) return;
    box.value = "";
    grow();
    await sendText(text, () => {
      box.value = text;
      grow();
    });
  }

  async function sendText(text, undo) {
    const t = target();
    if (!t || !st.crew) return;
    st.pending.push(text);
    render();
    // Said with the tab it is about when that tab is in this one's group: it knows which of its tabs "this page" is.
    const tab = st.tab;
    const note = tab && st.whose?.key === spaceOf(t).key ? `\n\n(On the tab I shared with you: tab ${tab.id}, ${tab.title || "Untitled"} — ${tab.url})` : "";
    const c = chatOf(t);
    try {
      await L.api(`/api/sessions/${c.sid}/instruct?invite=${encodeURIComponent(c.invite)}`, { method: "POST", body: { text: text + note, ...(c.to ? { lane: c.to } : {}) } });
      await refreshChat();
    } catch (e) {
      banner(e.message);
      undo?.();
    } finally {
      st.pending = st.pending.filter((p) => p !== text);
      render();
    }
  }

  // ── Keeping up ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  async function refreshCrew() {
    const c = await L.api("/api/chrome/crew");
    st.crew = c;
    st.crewAt = Date.now();
    st.friday = c.friday || "";
    if (!st.target) {
      const saved = (await chrome.storage.local.get(["target", "mate"])) || {};
      st.target = saved.target || (saved.mate ? { kind: "mate", id: saved.mate } : null);
    }
    renderLive();
  }
  async function refreshChat() {
    const t = target();
    if (!t || !st.crew) return;
    const c = chatOf(t);
    // A room's chat is every mate's lane in it, read side by side and put back in order.
    const lanes = c.lane ? [c.lane] : [...new Set(Object.values(t.room.lanes || {}))];
    const page = (lane) => L.api(`/api/sessions/${c.sid}/history?invite=${encodeURIComponent(c.invite)}&lane=${encodeURIComponent(lane)}&limit=60`).catch(() => ({ events: [] }));
    const [pages, n] = await Promise.all([Promise.all(lanes.map(page)), L.api("/api/needs-you").catch(() => ({ items: [] }))]);
    const seen = new Set();
    const h = { events: pages.flatMap((p) => p.events || []).filter((e) => !seen.has(e.seq) && seen.add(e.seq)).sort((a, b) => a.seq - b.seq) };
    const sids = new Set([st.crew.sid, ...st.crew.rooms.map((r) => r.sid)]);
    st.allNeeds = (n.items || []).filter((x) => x.where?.sid && sids.has(x.where.sid) && !x.putOff);
    st.needs = t.kind === "room" ? st.allNeeds.filter((x) => x.where.sid === t.room.sid) : st.allNeeds.filter((x) => x.who === t.name && x.where.sid === st.crew.sid);
    const events = h.events || [];
    const sig = `${t.kind}:${t.id}|${events.at(-1)?.seq ?? 0}|${events.length}|${st.needs.map((x) => x.id).join(",")}|${st.allNeeds.length}|${t.members.map((m) => m.status).join(",")}`;
    void renderTabs();
    void sw({ t: "needs", n: st.allNeeds.length }).catch(() => {});
    if (sig === st.sig) return;
    st.sig = sig;
    st.events = events;
    renderLive();
    render();
  }
  async function refreshTab() {
    let t = null;
    if (PINNED) t = await chrome.tabs.get(PINNED).catch(() => null);
    else {
      const w = await chrome.windows.getCurrent().catch(() => null);
      t = w ? (await chrome.tabs.query({ active: true, windowId: w.id }))[0] || null : null;
    }
    st.tab = t;
    st.whose = t ? (await sw({ t: "whose", tab: t.id }).catch(() => null))?.space || null : null;
    renderTab();
    render();
  }
  async function refreshStatus() {
    const s = await sw({ t: "status" }).catch(() => null);
    if (!s?.link) return showPair(s?.statusWhy || "");
    renderLink(s.status);
    // Said once, in the header's pill: "Reconnecting…" until Friday answers again.
  }
  async function refreshLive() {
    st.live = (await chrome.storage.session.get("live")).live || {};
    renderLive();
  }

  chrome.tabs.onActivated.addListener(() => void refreshTab());
  chrome.tabs.onUpdated.addListener((id, info) => (id === st.tab?.id && (info.url || info.status === "complete" || info.groupId !== undefined || info.favIconUrl) ? void refreshTab() : undefined));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "session" && (ch.groups || ch.status)) void refreshTab().then(refreshStatus);
    if (area === "session" && ch.live) {
      st.live = ch.live.newValue || {};
      renderLive();
      render();
    }
    if (area === "local" && ch.link && !ch.link.newValue && !$("app").hidden) showPair();
  });

  let timers = [];
  function poll() {
    for (const t of timers) clearInterval(t);
    const live = (fn, ms) => setInterval(() => document.visibilityState === "visible" && !$("app").hidden && fn().catch(onError), ms);
    timers = [live(refreshChat, 2000), live(refreshCrew, 8000)];
  }
  function onError(e) {
    if (e instanceof L.Unpaired) return showPair("", e.message);
    banner(e.message);
  }

  /**
   * The panel is drawn from the folder's newest files, and the worker may still be running an older copy (it runs until the
   * extension reloads): then the extension reloads itself, and this panel with it, before anything is asked of that worker.
   */
  async function sameWorker() {
    // The folder's manifest as it is on disk now (getManifest is the one loaded at the start, the same as the worker's).
    const disk = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    const s = await sw({ t: "status" }).catch(() => null);
    if (s && disk?.version && s.version !== disk.version) {
      chrome.runtime.reload();
      return false;
    }
    return true;
  }

  async function start() {
    if (!(await sameWorker())) return;
    if (!(await L.get())) {
      // Not paired: by itself first (the key Friday left in this folder), then the connect screen.
      showPair("Looking for Friday on this computer…");
      const r = await sw({ t: "connect" }).catch(() => null);
      if (!r?.link) return showPair();
    }
    showApp();
    try {
      await refreshCrew();
      await refreshTab();
      await refreshLive();
      await refreshChat();
      banner("");
      await refreshStatus();
    } catch (e) {
      onError(e);
    }
    poll();
  }
  void start();
})();

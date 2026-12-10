// Friday for Chrome, in the page: reading it for a crew mate, its clicks and typing, the mate's cursor and reading ring drawn over
// the page (after affectUI's agent cursors, as Friday's Work draws them). No bubble on text the person selects (Arun, 2026-12-02:
// "get rid of this"): the right-click menu asks about a selection. It only acts when the service worker asks, which it does only for a tab in that mate's group.
(() => {
  // Once per version: an updated extension puts its own copy in beside an orphaned older one, which no longer hears anything.
  const V = chrome.runtime.getManifest().version;
  if (globalThis.__fridayChrome === V) return;
  globalThis.__fridayChrome = V;
  const S = globalThis.FridaySafety;

  // ── Elements and what they say ──────────────────────────────────────────────────────────────────────────────────────────
  const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [role=combobox], [role=textbox], [contenteditable=""], [contenteditable=true]';
  /**
   * Every match in the page, into the open shadow roots of web components and the frames from the page's own site, which a plain
   * querySelectorAll never sees: their buttons and fields were out of a mate's reach.
   */
  const roots = () => {
    const out = [document];
    const walk = (r) => {
      for (const el of r.querySelectorAll("*")) {
        if (el.shadowRoot) (out.push(el.shadowRoot), walk(el.shadowRoot));
        if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
          let d = null;
          try {
            d = el.contentDocument;
          } catch {}
          if (d?.body) (out.push(d), walk(d));
        }
      }
    };
    walk(document);
    return out;
  };
  const deepAll = (sel) => roots().flatMap((r) => [...r.querySelectorAll(sel)]);
  /** Where an element is on the page's own screen: inside a frame, that frame's place added. */
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    let x = r.left;
    let y = r.top;
    for (let w = el.ownerDocument?.defaultView; w && w !== window && w.frameElement; w = w.parent) {
      const f = w.frameElement.getBoundingClientRect();
      x += f.left;
      y += f.top;
    }
    return { left: x, top: y, width: r.width, height: r.height, right: x + r.width, bottom: y + r.height };
  };
  let next = Math.max(0, ...deepAll("[data-friday-ref]").map((e) => Number(e.getAttribute("data-friday-ref")) || 0));
  const refOf = (el) => {
    let r = el.getAttribute("data-friday-ref");
    if (!r) el.setAttribute("data-friday-ref", (r = String(++next)));
    return Number(r);
  };
  const byRef = (ref) => deepAll(`[data-friday-ref="${Number(ref)}"]`)[0] || null;
  const clip = (s, n) => {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = (el.ownerDocument?.defaultView || window).getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
  };
  const fieldOf = (el) => ({ type: el.getAttribute("type") || "", autocomplete: el.getAttribute("autocomplete") || "", name: el.getAttribute("name") || "", id: el.id || "", label: labelText(el) });
  const secret = (el) => (el.matches("input, textarea") ? S.secretField(fieldOf(el)) : false);
  function labelText(el) {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ");
      if (t.trim()) return t;
    }
    if (el.labels?.length) return [...el.labels].map((l) => l.innerText).join(" ");
    return "";
  }
  /** What a person would call it: its label, its words, what it hints. Never what is typed in a secret field. */
  const nameOf = (el) => {
    const l = labelText(el);
    if (l.trim()) return clip(l, 80);
    if (el.matches("input[type=submit], input[type=button], input[type=reset]")) return clip(el.value, 80);
    const words = el.matches("input, textarea, select") ? "" : el.innerText || el.textContent || "";
    if (words.trim()) return clip(words, 80);
    return clip(el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.querySelector("img[alt]")?.getAttribute("alt") || el.getAttribute("name") || "", 80);
  };
  const kindOf = (el) => {
    const role = el.getAttribute("role");
    if (role) return role === "textbox" ? "text field" : role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "select") return "menu";
    if (tag === "textarea") return "text box";
    if (tag === "summary") return "toggle";
    if (el.isContentEditable) return "text box";
    if (tag === "input") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      if (["submit", "button", "reset", "image"].includes(t)) return "button";
      if (t === "checkbox" || t === "radio") return t;
      return secret(el) ? (t === "password" ? "password field" : "secret field") : `${t === "text" ? "text" : t} field`;
    }
    return tag;
  };
  const describe = (el) => {
    const ref = refOf(el);
    const k = kindOf(el);
    const n = nameOf(el);
    let line = `[${ref}] ${k}${n ? ` “${n}”` : ""}`;
    if (secret(el)) return `${line} (the person fills this in; never typed by you)`;
    if (el.matches("input[type=checkbox], input[type=radio]")) line += el.checked ? " (checked)" : "";
    else if (el.matches("input, textarea") && el.value) line += ` = “${clip(el.value, 80)}”`;
    else if (el.matches("select")) line += ` = “${clip(el.selectedOptions[0]?.text, 60)}”`;
    if (el.disabled) line += " (disabled)";
    return line;
  };

  /** The page's readable text: its words, without scripts and styles, in reading order. */
  /** The page's readable text from `from` on, 14,000 characters at a time: a long page is read in parts (read with offset). */
  const PART = 14000;
  /** The words of the page and of what plain innerText leaves out: its frames from the same site and its web components. */
  const allText = () => {
    const extra = roots()
      .slice(1)
      .map((r) => (r.body ? r.body.innerText : [...r.children].map((c) => c.innerText || "").join("\n")) || "")
      .map((t) => t.trim())
      .filter((t) => t.length > 1);
    return [document.body?.innerText || "", ...extra].join("\n\n");
  };
  const pageText = (root = document.body, from = 0) => {
    const t = (root === document.body ? allText() : root.innerText || "").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ").trim();
    const part = t.slice(from, from + PART);
    const head = from > 0 ? `(from character ${from} of ${t.length})\n` : "";
    return from + PART < t.length ? `${head}${part}\n…(more: read with offset ${from + PART} for the next part, of ${t.length} characters)` : `${head}${part}`;
  };

  function read(ref, offset = 0) {
    if (ref !== undefined) {
      const el = byRef(ref);
      if (!el) return { ok: false, output: `There's no [${ref}] on the page now: read the page again.` };
      ring(el, "reading");
      flag(el, `Reading “${clip(nameOf(el) || el.innerText, 40)}”`);
      const inner = [...el.querySelectorAll(INTERACTIVE)].filter(visible).slice(0, 80).map(describe);
      return { ok: true, output: `${describe(el)}\n${secret(el) ? "" : pageText(el)}${inner.length ? `\n\nIn it:\n${inner.join("\n")}` : ""}` };
    }
    const main = document.querySelector("main, [role=main], article") || document.body;
    ring(main === document.body ? null : main, "reading");
    flag(main === document.body ? null : main, "Reading the page");
    const els = deepAll(INTERACTIVE).filter(visible);
    // The ones on screen first, then the rest of the page, 250 at most.
    const inView = (el) => {
      const r = rectOf(el);
      return r.bottom > 0 && r.top < innerHeight;
    };
    const order = [...els.filter(inView), ...els.filter((e) => !inView(e))].slice(0, 250);
    const listed = new Set(order);
    const lines = els.filter((e) => listed.has(e)).map(describe);
    const where = Math.round((scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * 100);
    return { ok: true, output: `${document.title} — ${location.href}\n(scrolled ${isFinite(where) ? Math.max(0, Math.min(100, where)) : 0}% down)\n\n${pageText(document.body, offset)}\n\nLinks, buttons and fields:\n${lines.join("\n") || "(none)"}${els.length > 250 ? `\n…and ${els.length - 250} more` : ""}` };
  }

  /** The button a form's Enter presses: its default one. */
  const defaultButton = (form) => form?.querySelector('button[type=submit], button:not([type]), input[type=submit]') || null;

  /** Whether this press waits for the person: a button whose words send, post, buy or delete, unless they already said yes to just that. */
  function goAhead(label, approved) {
    if (!S.submitKind(label)) return null;
    if (approved === label) return null;
    if (approved) return { ok: false, output: "The page changed since the person said yes: that button isn't the one they agreed to. Read the page again." };
    return { needs: { label: clip(label, 120), url: location.href } };
  }

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  async function click(m) {
    const el = byRef(m.ref);
    if (!el) return { ok: false, output: `There's no [${m.ref}] on the page now: read the page again.` };
    const label = nameOf(el);
    // Clicking into a text field only puts the cursor there, whatever it is called ("Post body text field" asked for a go-ahead,
    // Arun's crew, 2026-12-01): what sends is the button, asked about when it is clicked.
    const field = el.matches('textarea, input:not([type=submit]):not([type=button]):not([type=image]):not([type=reset]):not([type=checkbox]):not([type=radio]), [role=textbox], [role=searchbox], [role=combobox]') || el.isContentEditable;
    const stop = field ? null : goAhead(label, m.approved);
    if (stop) return stop;
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    flag(el, `Clicking “${clip(label, 40)}”`, true);
    ring(el, "acting");
    await pause(380);
    el.focus?.({ preventScroll: true });
    el.click();
    return { ok: true, output: `Clicked ${kindOf(el)} “${clip(label, 80)}”.` };
  }

  function setValue(el, text) {
    if (el.isContentEditable) {
      el.focus();
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, text);
      return;
    }
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    el.focus();
    if (set) set.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /** Enter in a field: a form's submit (asked first when its button sends, posts, buys or deletes), or the key itself. */
  function enter(el, approved) {
    const form = el?.form || el?.closest?.("form");
    if (form) {
      const btn = defaultButton(form);
      const stop = goAhead(btn ? nameOf(btn) : form.getAttribute("aria-label") || "", approved);
      if (stop) return stop;
      if (typeof form.requestSubmit === "function") form.requestSubmit(btn || undefined);
      else form.submit();
      return null;
    }
    keys(el || document.activeElement || document.body, "Enter");
    return null;
  }

  /** A key, or a shortcut (Control+k, Shift+Tab), sent to the page as its key events. */
  function keys(target, combo) {
    const parts = String(combo).split("+");
    const key = parts.pop();
    const mods = new Set(parts);
    const k = key === "Space" ? " " : key;
    const code = key === "Space" ? "Space" : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
    const o = { key: k, code, bubbles: true, cancelable: true, ctrlKey: mods.has("Control"), metaKey: mods.has("Meta"), altKey: mods.has("Alt"), shiftKey: mods.has("Shift") };
    for (const type of mods.size ? ["keydown", "keyup"] : ["keydown", "keypress", "keyup"]) target.dispatchEvent(new KeyboardEvent(type, o));
  }

  async function type(m) {
    const el = byRef(m.ref);
    if (!el) return { ok: false, output: `There's no [${m.ref}] on the page now: read the page again.` };
    if (secret(el)) return { ok: false, output: "That's a password, card or code field: crew mates never type into those. Ask the person to fill it in." };
    if (!el.matches("input, textarea, select") && !el.isContentEditable) return { ok: false, output: `[${m.ref}] isn't a field you can type into.` };
    el.scrollIntoView({ block: "center", behavior: "instant" });
    flag(el, `Typing in “${clip(nameOf(el), 36)}”`, true);
    ring(el, "acting");
    await pause(300);
    setValue(el, m.text);
    if (m.submit) {
      const stop = enter(el, m.approved);
      if (stop) return stop;
      return { ok: true, output: `Typed into “${clip(nameOf(el), 60)}” and pressed Enter.` };
    }
    return { ok: true, output: `Typed into “${clip(nameOf(el), 60)}”.` };
  }

  async function press(m) {
    const el = m.ref !== undefined ? byRef(m.ref) : document.activeElement;
    if (m.ref !== undefined && !el) return { ok: false, output: `There's no [${m.ref}] on the page now: read the page again.` };
    if (el && el !== document.body) flag(el, `Pressing ${m.key}`, true);
    if (m.key === "Enter") {
      if (el?.matches?.("button, a[href], [role=button], input[type=submit]")) return click({ ref: refOf(el), approved: m.approved });
      const stop = enter(el, m.approved);
      if (stop) return stop;
      return { ok: true, output: "Pressed Enter." };
    }
    if (m.key === "Tab" || m.key === "Shift+Tab") {
      const all = deepAll(INTERACTIVE).filter((e) => visible(e) && !e.disabled && e.tabIndex >= 0);
      const at = all.indexOf(document.activeElement);
      all[(at + (m.key === "Tab" ? 1 : all.length - 1)) % all.length]?.focus();
      return { ok: true, output: `Pressed ${m.key}: now on ${document.activeElement && document.activeElement !== document.body ? describe(document.activeElement) : "the page"}.` };
    }
    if (["PageUp", "PageDown", "Home", "End"].includes(m.key) && (!el || el === document.body)) {
      const by = { PageUp: -innerHeight * 0.85, PageDown: innerHeight * 0.85, Home: -1e9, End: 1e9 }[m.key];
      scrollBy({ top: by, behavior: "instant" });
      return { ok: true, output: `Pressed ${m.key}.` };
    }
    keys(el || document.body, m.key);
    return { ok: true, output: `Pressed ${m.key}.` };
  }

  function scroll(m) {
    const el = m.ref !== undefined ? byRef(m.ref) : null;
    if (el) el.scrollIntoView({ block: "center", behavior: "instant" });
    else scrollBy({ top: (m.direction === "up" ? -1 : 1) * innerHeight * 0.8, behavior: "instant" });
    flag(el, m.direction === "up" ? "Scrolling up" : "Scrolling down");
    const where = Math.round((scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * 100);
    return { ok: true, output: `Scrolled ${el ? `to [${m.ref}]` : m.direction || "down"}: now ${Math.max(0, Math.min(100, where))}% down the page.` };
  }

  /** Where words are on the page: each place with the words round it and the nearest thing to click or type in. */
  function find(m) {
    const q = String(m.query || "").toLowerCase();
    if (!q) return { ok: false, output: "Say what to find." };
    const hits = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && !n.parentElement.closest("script, style, noscript, friday-overlay") && n.nodeValue.toLowerCase().includes(q) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    for (let n = walk.nextNode(); n && hits.length < 12; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!visible(el)) continue;
      const near = el.closest(INTERACTIVE) || el.querySelector?.(INTERACTIVE) || el.parentElement?.querySelector?.(INTERACTIVE);
      hits.push({ el, text: clip(el.innerText || n.nodeValue, 160), near: near && visible(near) ? describe(near) : "" });
    }
    if (m.quiet) return { ok: true, found: hits.length > 0 };
    if (!hits.length) return { ok: true, found: false, output: `“${m.query}” isn't on the page.` };
    hits[0].el.scrollIntoView({ block: "center", behavior: "instant" });
    ring(hits[0].el, "reading");
    flag(hits[0].el, `Found “${clip(m.query, 30)}”`);
    return { ok: true, found: true, output: `“${m.query}” is on the page ${hits.length === 12 ? "12 times or more" : hits.length === 1 ? "once" : `${hits.length} times`}:\n${hits.map((h, i) => `${i + 1}. ${h.text}${h.near ? `\n   near ${h.near}` : ""}`).join("\n")}` };
  }

  /** A choice picked from a menu: a select's option by its words or value, or a listbox option clicked. */
  async function select(m) {
    const el = byRef(m.ref);
    if (!el) return { ok: false, output: `There's no [${m.ref}] on the page now: read the page again.` };
    const want = String(m.option || "").toLowerCase().trim();
    el.scrollIntoView({ block: "center", behavior: "instant" });
    flag(el, `Picking “${clip(m.option, 36)}”`, true);
    ring(el, "acting");
    await pause(300);
    if (el instanceof HTMLSelectElement) {
      const opts = [...el.options];
      const o = opts.find((x) => x.text.trim().toLowerCase() === want || x.value.toLowerCase() === want) || opts.find((x) => x.text.toLowerCase().includes(want));
      if (!o) return { ok: false, output: `“${m.option}” isn't one of its choices: ${opts.slice(0, 30).map((x) => `“${clip(x.text, 40)}”`).join(", ")}.` };
      setValue(el, o.value);
      return { ok: true, output: `Picked “${clip(o.text, 60)}” in “${clip(nameOf(el), 60)}”.` };
    }
    // A menu drawn by the page: opened, then its option clicked by its words.
    el.click();
    await pause(350);
    const opts = deepAll("[role=option], [role=menuitem], [role=menuitemradio], li").filter((x) => visible(x) && (x.innerText || "").trim());
    const o = opts.find((x) => x.innerText.trim().toLowerCase() === want) || opts.find((x) => x.innerText.toLowerCase().includes(want));
    if (!o) return { ok: false, output: `Opened “${clip(nameOf(el), 60)}”, but “${m.option}” isn't in it. Read the page to see its choices.` };
    const stop = goAhead(nameOf(o), m.approved);
    if (stop) return stop;
    flag(o, `Picking “${clip(o.innerText, 36)}”`, true);
    await pause(200);
    o.click();
    return { ok: true, output: `Picked “${clip(o.innerText, 60)}”.` };
  }

  /** The page's tables, each as rows and columns (a markdown table), its own rows first: data kept as data, not run-on text. */
  function tables(m) {
    const all = m.ref !== undefined ? [byRef(m.ref)].filter(Boolean) : deepAll("table, [role=grid], [role=table]").filter(visible);
    if (!all.length) return { ok: true, output: m.ref !== undefined ? `There's no [${m.ref}] on the page now: read the page again.` : "There are no tables on this page." };
    const cell = (c) => clip(c.innerText, 80).replace(/\|/g, "/");
    const out = all.slice(0, 8).map((t, i) => {
      const rows = [...t.querySelectorAll("tr, [role=row]")].filter((r) => r.closest("table, [role=grid], [role=table]") === t);
      const grid = rows.map((r) => [...r.querySelectorAll("th, td, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]")].slice(0, 12).map(cell));
      const w = Math.max(1, ...grid.map((r) => r.length));
      const line = (r) => `| ${[...r, ...Array(w - r.length).fill("")].join(" | ")} |`;
      const shown = grid.slice(0, 40);
      const cap = t.querySelector("caption")?.innerText || t.getAttribute("aria-label") || "";
      return `Table ${i + 1} [${refOf(t)}]${cap ? ` “${clip(cap, 60)}”` : ""}, ${grid.length} rows:\n${shown.length ? [line(shown[0]), line(Array(w).fill("---")), ...shown.slice(1).map(line)].join("\n") : "(empty)"}${grid.length > 40 ? `\n…and ${grid.length - 40} more rows` : ""}`;
    });
    if (all[0]) (ring(all[0], "reading"), flag(all[0], "Reading the table"));
    return { ok: true, output: `${out.join("\n\n")}${all.length > 8 ? `\n\n…and ${all.length - 8} more tables` : ""}` };
  }

  /** What the page said went wrong, kept by recorder.js in the page's own world since this tab was the crew's. */
  function consoleOf() {
    return new Promise((resolve) => {
      const on = (e) => {
        document.removeEventListener("friday-console", on);
        clearTimeout(t);
        resolve(String(e.detail || "[]"));
      };
      const t = setTimeout(() => (document.removeEventListener("friday-console", on), resolve(null)), 800);
      document.addEventListener("friday-console", on);
      document.dispatchEvent(new CustomEvent("friday-console-ask"));
    }).then((raw) => {
      if (raw === null) return { ok: true, output: "Friday wasn't listening on this page yet: reload it (reload), then ask again; from now on it listens from the first line of every page on this site." };
      let list = [];
      try {
        list = JSON.parse(raw);
      } catch {}
      flag(null, "Checking the console");
      if (!list.length) return { ok: true, output: `No errors, warnings or failed requests on ${location.href} since this page opened.` };
      return { ok: true, output: `${list.length} from ${location.href} (oldest first):\n${list.map((x) => `${x.kind}${x.n > 1 ? ` ×${x.n}` : ""}: ${clip(x.text, 400)}${x.where ? ` (${x.where})` : ""}`).join("\n")}` };
    });
  }

  /** Pointing at something, for a menu or tip that shows on hover. */
  async function hover(m) {
    const el = byRef(m.ref);
    if (!el) return { ok: false, output: `There's no [${m.ref}] on the page now: read the page again.` };
    el.scrollIntoView({ block: "center", behavior: "instant" });
    flag(el, `Pointing at “${clip(nameOf(el), 36)}”`, true);
    const r = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) el.dispatchEvent(t.startsWith("pointer") ? new PointerEvent(t, at) : new MouseEvent(t, at));
    await pause(400);
    return { ok: true, output: `Pointing at ${kindOf(el)} “${clip(nameOf(el), 60)}”. Read the page to see what showed.` };
  }

  // ── The overlay: the mate's cursor and its reading ring ─────────────────────────────────────────────────────────────────
  let mate = null;
  let host = null;
  let root = null;
  const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
  function overlay() {
    if (root) return root;
    host = document.createElement("friday-overlay");
    host.style.cssText = "all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483646;";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      :host { --c: #9a7cf0; --flag: #161616; --on-flag: #fff; --card: #fff; --ink: #161616; --ink-2: #3f3f3f; --muted: #6b6a66; --chip: #f1f0ec; --line: rgb(0 0 0 / .13); --pop: 0 0 0 1px rgb(0 0 0 / .13), 0 12px 32px rgb(0 0 0 / .12); font: 13px/1.4 "Geist", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      /* The host is reset to nothing (all: initial) so no page style reaches in: the type is set here, on what is drawn. */
      .ring, .ptr { font: 13px/1.4 "Geist", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; letter-spacing: normal; text-transform: none; }
      :host(.dark) { --flag: #f1f0ec; --on-flag: #161616; --card: #1c1c1d; --ink: #efeeeb; --ink-2: #cfcdc8; --muted: #92908b; --chip: #262627; --line: rgb(255 255 255 / .14); --pop: 0 0 0 1px rgb(255 255 255 / .14), 0 12px 32px rgb(0 0 0 / .5); }
      .ring { position: fixed; border-radius: 12px; box-shadow: 0 0 0 2px var(--c); opacity: 0; transition: opacity .2s, left .25s, top .25s, width .25s, height .25s; }
      .ring.on { opacity: 1; }
      .tag { position: absolute; top: -12px; left: 12px; height: 22px; padding: 0 8px; border-radius: 6px; background: var(--c); color: #fff; font-size: 11.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
      .tag i { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid rgb(255 255 255 / .85); border-right-color: transparent; animation: spin 1s linear infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .tag i { animation: none; } .ptr, .ring { transition: none; } }
      .ptr { position: fixed; display: flex; align-items: flex-start; opacity: 0; transition: opacity .2s, left .32s cubic-bezier(.2,.7,.2,1), top .32s cubic-bezier(.2,.7,.2,1); }
      .ptr.on { opacity: 1; }
      .ptr svg { width: 14px; height: 16px; flex: none; filter: drop-shadow(0 1px 1px rgb(0 0 0 / .25)); }
      .flag { margin: 12px 0 0 -2px; padding: 4px 8px 5px; border-radius: 3px 8px 8px 8px; background: var(--flag); color: var(--on-flag); font-size: 11.5px; line-height: 1.3; box-shadow: 0 4px 12px rgb(0 0 0 / .2); white-space: nowrap; max-width: 280px; }
      .r1 { display: flex; align-items: center; gap: 6px; font-weight: 500; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
      .r2 { opacity: .72; font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
      .face { width: 16px; height: 16px; border-radius: 50%; position: relative; flex: none; background: var(--fc, #9a7cf0); }
      .face::before, .face::after { content: ""; position: absolute; top: 38%; width: 13%; height: 22%; border-radius: 50%; background: #fff; }
      .face::before { left: 30%; } .face::after { right: 30%; }
    </style>
`;
    (document.documentElement || document.body).appendChild(host);
    host.classList.toggle("dark", dark());
    matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => host.classList.toggle("dark", dark()));
    return root;
  }
  /**
   * Each mate's own cursor and ring, in its own colour: in a room, several mates work in the same tab, and each is seen as itself
   * (Arun, 2026-12-01: "allow for agents to work in the same tab").
   */
  const marks = new Map();
  function marksOf(m) {
    overlay();
    const id = m?.id || "mate";
    let k = marks.get(id);
    if (!k) {
      const ring = document.createElement("div");
      ring.className = "ring";
      ring.innerHTML = '<span class="tag"><i></i><span class="tt"></span></span>';
      const ptr = document.createElement("div");
      ptr.className = "ptr";
      ptr.innerHTML = '<svg viewBox="0 0 13 15"><path d="M1 1l10.5 6.2-4.7 1.1L4.6 13z" fill="var(--c)" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg><div class="flag"><div class="r1"><span class="dot"></span><span class="nm"></span></div><div class="r2"></div></div>';
      root.append(ring, ptr);
      k = { ring, ptr, target: null, ringTarget: null, fade: null, ringFade: null };
      marks.set(id, k);
    }
    for (const e of [k.ring, k.ptr]) e.style.setProperty("--c", m?.tint || "#9a7cf0");
    k.ptr.querySelector(".nm").textContent = m?.name || "Crew mate";
    return k;
  }
  /** Keeps each cursor and ring on what it points at as the page scrolls. */
  function place() {
    if (!root) return;
    for (const k of marks.values()) {
      if (k.target?.isConnected) {
        const r = rectOf(k.target);
        k.ptr.style.left = `${Math.max(4, Math.min(innerWidth - 40, r.left + Math.min(r.width * 0.6, 160)))}px`;
        k.ptr.style.top = `${Math.max(4, Math.min(innerHeight - 40, r.top + Math.min(r.height * 0.55, 40)))}px`;
      }
      const el = k.ringTarget?.isConnected ? k.ringTarget : null;
      if (el) {
        const r = rectOf(el);
        Object.assign(k.ring.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
      }
    }
  }
  addEventListener("scroll", () => requestAnimationFrame(place), { passive: true, capture: true });
  addEventListener("resize", () => requestAnimationFrame(place), { passive: true });

  /** The mate's cursor on `el` (or near the top of the page), with what it is doing. */
  function flag(el, line, keep = false) {
    const k = marksOf(mate);
    k.ptr.querySelector(".r2").textContent = line;
    k.target = el || null;
    if (!el) {
      // Several on the page at once: each a little apart, not on top of the others.
      const n = [...marks.keys()].indexOf(mate?.id || "mate");
      k.ptr.style.left = `${Math.round(innerWidth * 0.5) + n * 26}px`;
      k.ptr.style.top = `${96 + n * 44}px`;
    }
    place();
    k.ptr.classList.add("on");
    clearTimeout(k.fade);
    k.fade = setTimeout(() => k.ptr.classList.remove("on"), keep ? 6000 : 4500);
  }
  /** The ring round what the mate reads or works on, with its name on it. */
  function ring(el, how) {
    const k = marksOf(mate);
    k.ringTarget = el || document.querySelector("main, [role=main], article") || document.body;
    if (k.ringTarget === document.body) {
      // The whole page: the ring sits just inside the window.
      const n = [...marks.keys()].indexOf(mate?.id || "mate");
      Object.assign(k.ring.style, { left: `${6 + n * 4}px`, top: `${18 + n * 4}px`, width: `${innerWidth - 12 - n * 8}px`, height: `${innerHeight - 24 - n * 8}px` });
      k.ringTarget = null;
    }
    k.ring.querySelector(".tt").textContent = `${mate?.name || "Crew mate"} ${how === "reading" ? "is reading" : "is working here"}`;
    place();
    k.ring.classList.add("on");
    clearTimeout(k.ringFade);
    k.ringFade = setTimeout(() => k.ring.classList.remove("on"), 3500);
  }
  function hide() {
    for (const k of marks.values()) (k.ptr.classList.remove("on"), k.ring.classList.remove("on"));
  }

  // ── Asked by the service worker ─────────────────────────────────────────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m.mate) mate = m.mate;
    const run = async () => {
      switch (m.t) {
        case "ping":
          return { pong: V };
        case "find":
          return find(m);
        case "tables":
          return tables(m);
        case "console":
          return consoleOf();
        case "select":
          return select(m);
        case "hover":
          return hover(m);
        case "read":
          return read(m.ref, m.offset || 0);
        case "click":
          return click(m);
        case "type":
          return type(m);
        case "press":
          return press(m);
        case "scroll":
          return scroll(m);
        case "show":
          flag(null, m.line || "Looking");
          return { ok: true };
        case "hide":
          hide();
          return { ok: true };
      }
      return { ok: false, output: "Unknown." };
    };
    run().then(reply, (e) => reply({ ok: false, output: `The page wouldn't do that: ${e?.message || e}` }));
    return true;
  });
})();

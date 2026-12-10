// Friday for Chrome: the link to the Friday on this computer, shared by the service worker and the side panel. Where Friday is
// (127.0.0.1 and its port) and the token it gave this Chrome when it was paired are kept in the extension's own storage; nothing
// else is. Every request carries the token (src/chrome-link.ts chromeRequest checks it).
(() => {
  const DEFAULT = "http://127.0.0.1:4321";

  /** Where Friday is and this Chrome's token, or null before it is paired. */
  const get = async () => (await chrome.storage.local.get("link")).link || null;

  /** Friday's address as the person typed it: a port, host:port, or a whole address, on this computer only. */
  const base = (typed) => {
    const t = String(typed || "").trim() || DEFAULT;
    const full = /^\d{2,5}$/.test(t) ? `http://127.0.0.1:${t}` : /^https?:\/\//.test(t) ? t : `http://${t}`;
    const u = new URL(full);
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) throw new Error("Friday for Chrome only talks to Friday on this computer (127.0.0.1).");
    return u.origin;
  };

  /** Pairs with the code Friday's Settings › Chrome shows, or (auto) the key Friday left in this extension's own folder. */
  const pair = async (typed, code, auto) => {
    const at = base(typed);
    let r;
    try {
      r = await fetch(`${at}/api/chrome/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...(auto ? { auto } : { code }), name: browserName() }) });
    } catch {
      throw new Error(`Friday isn't answering at ${at.replace(/^https?:\/\//, "")}. Is it open? Its address is in Settings › Chrome.`);
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Pairing didn't work. Try a new code.");
    const link = { base: at, token: j.token, id: j.id };
    await chrome.storage.local.set({ link });
    return link;
  };

  const browserName = () => {
    const ua = navigator.userAgent;
    const os = /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
    const brand = /Edg\//.test(ua) ? "Edge" : /Brave/.test(ua) ? "Brave" : "Chrome";
    return os ? `${brand} on ${os}` : brand;
  };

  /**
   * Paired by itself: Friday leaves pair.json (where it is, and a key) in the folder Chrome loads this extension from, so loading
   * it is all it takes (Arun, 2026-12-01: "easy connecting"). Null when there is no such file or Friday isn't answering.
   */
  const autoPair = async () => {
    let f;
    try {
      f = await (await fetch(chrome.runtime.getURL("pair.json"), { cache: "no-store" })).json();
    } catch {
      return null;
    }
    if (!f?.base || !f?.key) return null;
    return pair(f.base, null, f.key);
  };

  class Unpaired extends Error {}

  /** One of Friday's routes, with the token: its JSON, or an error saying why not. */
  const api = async (path, o = {}) => {
    const link = await get();
    if (!link) throw new Unpaired("Not paired with Friday.");
    let r;
    try {
      r = await fetch(link.base + path, {
        method: o.method || "GET",
        headers: { "x-friday-chrome": link.token, ...(o.body ? { "content-type": "application/json" } : {}) },
        ...(o.body ? { body: JSON.stringify(o.body) } : {}),
      });
    } catch {
      throw new Error("Friday isn't answering. Is it open?");
    }
    if (r.status === 401) throw new Unpaired("This Chrome isn't paired with Friday now.");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Friday said ${r.status}.`);
    return j;
  };

  /** Forgets the pairing here (and in Friday, when it answers). */
  const forget = async () => {
    await api("/api/chrome/forget", { method: "POST" }).catch(() => {});
    await chrome.storage.local.remove("link");
  };

  globalThis.FridayLink = { DEFAULT, get, base, pair, autoPair, api, forget, Unpaired };
})();

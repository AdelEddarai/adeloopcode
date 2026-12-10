// Friday for Chrome: what a crew mate may never do in the person's browser, kept here where the page is and the same as Friday's
// own copy (src/chrome-safety.ts; test/chrome-safety.test.ts checks the two agree). Loaded by the service worker (importScripts)
// and the content script, before either's own code.
(() => {
  /** Words on a button that make its click wait for the person's go-ahead, by kind. */
  const SUBMIT_WORDS = {
    money: /\b(buy|pay|purchase|checkout|check out|place order|order now|donate|transfer|upgrade|confirm payment)\b/i,
    delete: /\b(delete|remove|erase|deactivate|close account|cancel subscription)\b/i,
    outside: /\b(submit|send|post|publish|tweet|comment|invite|subscribe|sign up|register)\b/i,
  };
  const submitKind = (label) => {
    const l = String(label || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!l) return null;
    for (const k of ["money", "delete", "outside"]) if (SUBMIT_WORDS[k].test(l)) return k;
    return null;
  };

  /** A password, card or one-time-code field: never typed into, never read. */
  const SECRET_AUTOCOMPLETE = /^(cc-|current-password|new-password|one-time-code)/i;
  const SECRET_NAME = /(pass(word|wd|code)?\b|pwd|cvc|cvv|csc|card.?num|cc.?num|security.?code|\bssn\b|\bpin\b|otp)/i;
  const secretField = (f) => {
    if (String(f.type || "").toLowerCase() === "password") return true;
    const ac = String(f.autocomplete || "").trim().split(/\s+/).pop() || "";
    if (SECRET_AUTOCOMPLETE.test(ac)) return true;
    return [f.name, f.id, f.label].some((s) => !!s && SECRET_NAME.test(s));
  };

  /** Pages a mate never acts on. */
  const BLOCKED_HOSTS = ["chromewebstore.google.com", "chrome.google.com"];
  const pageAllowed = (url, friday) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (BLOCKED_HOSTS.includes(host) && (host !== "chrome.google.com" || u.pathname.startsWith("/webstore"))) return false;
    if (friday) {
      try {
        const f = new URL(friday);
        const local = (h) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i.test(h);
        if (local(u.hostname) && local(f.hostname) && (u.port || "80") === (f.port || "80")) return false;
      } catch {}
    }
    return true;
  };

  /** Chrome's tab group colours by hue, and the nearest to a mate's own: by hue, so a soft colour finds its family. Grey for a grey. */
  const GROUP_HUES = { red: 4, orange: 26, yellow: 44, green: 136, cyan: 186, blue: 214, purple: 268, pink: 323 };
  const groupColour = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return "purple";
    const n = parseInt(m[1], 16);
    const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (d < 0.18) return "grey";
    const h = (max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    const hue = (h + 360) % 360;
    let best = "purple";
    let gap = Infinity;
    for (const [name, at] of Object.entries(GROUP_HUES)) {
      const e = Math.min(Math.abs(hue - at), 360 - Math.abs(hue - at));
      if (e < gap) (gap = e), (best = name);
    }
    return best;
  };

  globalThis.FridaySafety = { SUBMIT_WORDS, submitKind, SECRET_AUTOCOMPLETE, SECRET_NAME, secretField, BLOCKED_HOSTS, pageAllowed, groupColour };
})();

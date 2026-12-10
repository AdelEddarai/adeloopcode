// Friday for Chrome, in the page's own world: what the page says went wrong (its console errors and warnings, uncaught errors,
// rejected promises, and requests that failed), kept so a crew mate building a web app can ask for them (the chrome tool's
// console). Put only into tabs in a crew mate's or a room's group (background.js listen), never into the person's own tabs, and
// read only by the content script there when a mate asks. The last 100, the same line counted rather than kept twice.
(() => {
  if (window.__fridayRecorder) return;
  window.__fridayRecorder = true;
  const list = [];
  const keep = (kind, text, where = "") => {
    const t = String(text).slice(0, 1200);
    const same = list.find((x) => x.kind === kind && x.text === t);
    if (same) return void same.n++;
    list.push({ kind, text: t, where, n: 1, at: Date.now() });
    if (list.length > 100) list.shift();
  };
  const say = (args) =>
    args
      .map((a) => {
        if (a instanceof Error) return `${a.name}: ${a.message}`;
        if (typeof a === "object") {
          try {
            return JSON.stringify(a).slice(0, 400);
          } catch {
            return String(a);
          }
        }
        return String(a);
      })
      .join(" ");
  for (const level of ["error", "warn"]) {
    const was = console[level];
    console[level] = function (...args) {
      keep(level === "error" ? "Console error" : "Console warning", say(args));
      return was.apply(this, args);
    };
  }
  addEventListener("error", (e) => {
    if (e.target && e.target !== window && e.target.tagName) return void keep("Didn't load", `${e.target.tagName.toLowerCase()} ${e.target.src || e.target.href || ""}`);
    keep("Uncaught error", e.message || String(e.error), e.filename ? `${e.filename}:${e.lineno}` : "");
  }, true);
  addEventListener("unhandledrejection", (e) => keep("Unhandled rejection", say([e.reason])));
  const was = window.fetch;
  if (was)
    window.fetch = async function (...args) {
      const url = String(args[0]?.url || args[0] || "");
      try {
        const r = await was.apply(this, args);
        if (r.status >= 400) keep("Request failed", `${r.status} ${(args[1]?.method || args[0]?.method || "GET").toUpperCase()} ${url}`);
        return r;
      } catch (e) {
        keep("Request failed", `${e?.message || e} ${url}`);
        throw e;
      }
    };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.addEventListener("loadend", () => this.status >= 400 || this.status === 0 ? keep("Request failed", `${this.status || "no answer"} ${String(method).toUpperCase()} ${url}`) : undefined);
    return open.call(this, method, url, ...rest);
  };
  document.addEventListener("friday-console-ask", () => document.dispatchEvent(new CustomEvent("friday-console", { detail: JSON.stringify(list) })));
})();

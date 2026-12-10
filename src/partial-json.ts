/**
 * JSON as far as it has come: what a model is still writing out (a canvas's items, a call's arguments), read as a value now, so
 * what it is making can be drawn while it streams (Arun, 2026-11-30: "show the agents actually working and components appearing
 * real time instead of just code being written").
 *
 * Tolerant, never throwing: a string cut off is kept as far as it has come (its words appear as they are typed), but a number or a
 * `true`/`false`/`null` cut off is left out (12 may yet be 120: an item would jump), and so is a key with no value yet. Anything
 * that isn't JSON from some point on ends the reading there, with what came before it. Objects and arrays left open are marked
 * (`isCut`), so a reader can hold back the last item of a list until it is whole.
 */

const cut = /* @__PURE__ */ new WeakSet<object>();

/** Whether this object or array was still open where the text ended. */
export const isCut = (v: unknown): boolean => !!v && typeof v === "object" && cut.has(v);

/** Not a value: the text ended (or went wrong) before one began, or in the middle of one that can't be kept half-written. */
const NONE = /* @__PURE__ */ Symbol("none");
type Read = { v: unknown; ok: boolean };

/**
 * The value starting at `from` (after any spaces), as far as the text goes. `done` is true when the value was whole; `end` is
 * where reading stopped.
 */
export function partialJson(text: string, from = 0): { value: unknown; done: boolean; end: number } {
  let i = from;
  let stopped = false;
  const ws = () => {
    while (i < text.length && (text[i] === " " || text[i] === "\n" || text[i] === "\r" || text[i] === "\t")) i++;
  };
  const stop = (): Read => ((stopped = true), { v: NONE, ok: false });

  const str = (): Read => {
    // At the opening quote.
    i++;
    let raw = "";
    while (i < text.length) {
      const c = text[i]!;
      if (c === "\\") {
        if (i + 1 >= text.length) break;
        raw += c + text[i + 1];
        i += 2;
        continue;
      }
      if (c === '"') {
        i++;
        try {
          return { v: JSON.parse(`"${raw}"`) as string, ok: true };
        } catch {
          return stop();
        }
      }
      if (c < " ") return stop();
      raw += c;
      i++;
    }
    // Cut off: an escape cut in half is dropped, the rest kept as it is.
    stopped = true;
    const safe = raw.replace(/\\u[0-9a-fA-F]{0,3}$/, "").replace(/\\$/, "");
    try {
      return { v: JSON.parse(`"${safe}"`) as string, ok: false };
    } catch {
      return { v: NONE, ok: false };
    }
  };

  const num = (): Read => {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 40));
    if (!m) return stop();
    const j = i + m[0].length;
    // At the very end it may not be whole yet (12 of 120, 1. of 1.5): left out.
    if (j >= text.length || /[\d.eE+-]/.test(text[j]!)) return ((i = text.length), stop());
    i = j;
    return { v: Number(m[0]), ok: true };
  };

  const word = (w: string, v: unknown): Read => {
    if (text.startsWith(w, i)) return ((i += w.length), { v, ok: true });
    // A word still coming, or not JSON.
    return stop();
  };

  const value = (): Read => {
    ws();
    if (i >= text.length) return stop();
    const c = text[i]!;
    if (c === "{") return obj();
    if (c === "[") return arr();
    if (c === '"') return str();
    if (c === "-" || (c >= "0" && c <= "9")) return num();
    if (c === "t") return word("true", true);
    if (c === "f") return word("false", false);
    if (c === "n") return word("null", null);
    return stop();
  };

  const obj = (): Read => {
    i++;
    const o: Record<string, unknown> = {};
    const open = (): Read => (cut.add(o), { v: o, ok: false });
    ws();
    if (text[i] === "}") return ((i++), { v: o, ok: true });
    for (;;) {
      ws();
      if (i >= text.length || text[i] !== '"') return ((stopped = true), open());
      const k = str();
      if (!k.ok || typeof k.v !== "string") return ((stopped = true), open());
      ws();
      if (text[i] !== ":") return ((stopped = true), open());
      i++;
      const v = value();
      if (v.v !== NONE) o[k.v] = v.v;
      if (!v.ok || stopped) return open();
      ws();
      if (text[i] === ",") {
        i++;
        continue;
      }
      if (text[i] === "}") return ((i++), { v: o, ok: true });
      return ((stopped = true), open());
    }
  };

  const arr = (): Read => {
    i++;
    const a: unknown[] = [];
    const open = (): Read => (cut.add(a), { v: a, ok: false });
    ws();
    if (text[i] === "]") return ((i++), { v: a, ok: true });
    for (;;) {
      const v = value();
      if (v.v !== NONE) a.push(v.v);
      if (!v.ok || stopped) return open();
      ws();
      if (text[i] === ",") {
        i++;
        continue;
      }
      if (text[i] === "]") return ((i++), { v: a, ok: true });
      return ((stopped = true), open());
    }
  };

  const r = value();
  return { value: r.v === NONE ? undefined : r.v, done: r.ok, end: i };
}

/**
 * A web walk, driven (spec 19, phase 1): the step language (walk.ts) run against a page in a real browser, whoever records it. The
 * desktop app's offscreen window (desktop-capture.ts recordWalk) and Chrome through playwright-core from a runner run from source
 * (runner/walk.ts) each hand this a driver: a way to open an address, run a script in the page, press at a point, type, press a key,
 * and the console errors and failed requests seen so far. What comes back is each step's result and the beats the video's cursor,
 * rings and captions are drawn from (clip-walk.ts encodeScript), so both recorders make the same video.
 *
 * Targets are found the way a person reads the screen: a button or link by its words, a field by its label or placeholder, then a
 * test id, then (last) CSS written as `css=…`. No coordinates are kept, so a walk survives a restyle. Presses and typing are real
 * input events at the element's middle, not scripted clicks, so a page reacts as it would to a person.
 */
import type { ClipBeat } from "./clip-walk.js";
import { maskLine, PRIVATE_CSS, SEE_MS, stepKind, stepTitle, type FieldInfo, type WalkConsoleLine, type WalkNetLine, type WalkRect, type WalkSpec, type WalkStep, type WalkStepResult } from "./walk.js";

/** The kit the walk keeps in the page between steps (re-installed after each navigation), with the private-field blur and the motion stop. */
export const WALK_KIT = `(() => {
  if (!document.getElementById("__friday_walk_css") && document.head) { const st = document.createElement("style"); st.id = "__friday_walk_css"; st.textContent = ${JSON.stringify(PRIVATE_CSS)}; document.head.appendChild(st); }
  if (window.__fw) return true;
  const norm = (s) => String(s || "").replace(/[\\u2018\\u2019]/g, "'").replace(/[\\u201C\\u201D]/g, '"').replace(/[\\u2212\\u2013\\u2014]/g, "-").replace(/\\u00a0/g, " ").replace(/\\s+/g, " ").trim().toLowerCase();
  const visible = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const cs = getComputedStyle(el); return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05; };
  const byId = (id) => { const el = id && document.getElementById(id); return el ? el.textContent : ""; };
  const nameOf = (el) => el.getAttribute("aria-label") || byId(el.getAttribute("aria-labelledby")) || (el.tagName === "INPUT" ? el.value : "") || el.innerText || el.textContent || el.getAttribute("title") || el.getAttribute("alt") || "";
  const labelOf = (el) => {
    const parts = [];
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) parts.push(l.textContent); }
    const wrap = el.closest("label"); if (wrap) parts.push(wrap.textContent);
    parts.push(el.getAttribute("aria-label") || "", byId(el.getAttribute("aria-labelledby")), el.getAttribute("placeholder") || "", el.getAttribute("name") || "", el.id || "");
    return parts.filter(Boolean).map(norm);
  };
  const PRESS = "button,a[href],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],input[type=submit],input[type=button],input[type=checkbox],input[type=radio],summary,label";
  const FIELD = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true],[role=textbox],[role=combobox]";
  const rank = (have, want) => (have === want ? 3 : have.startsWith(want) ? 2 : have.includes(want) ? 1 : 0);
  const find = (text, mode) => {
    const raw = String(text || "");
    if (/^css=/.test(raw)) { try { const el = document.querySelector(raw.slice(4)); return el && visible(el) ? el : null; } catch (e) { return null; } }
    const want = norm(raw);
    if (!want) return null;
    let best = null, score = 0;
    const consider = (el, s) => { if (s > score && visible(el)) { best = el; score = s; } };
    if (mode === "field") for (const el of document.querySelectorAll(FIELD)) consider(el, Math.max(0, ...labelOf(el).map((l) => rank(l, want))));
    else for (const el of document.querySelectorAll(PRESS)) consider(el, rank(norm(nameOf(el)), want));
    if (best) return best;
    for (const el of document.querySelectorAll("[data-testid],[data-test],[data-cy]")) { const id = norm(el.getAttribute("data-testid") || el.getAttribute("data-test") || el.getAttribute("data-cy")); if (id === want || id === want.replace(/ /g, "-")) consider(el, 1); }
    if (best || mode === "field") return best;
    // Words on anything a person might press: the smallest element that says them.
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (p && norm(n.nodeValue) === want && visible(p)) return p.closest(PRESS) || p; }
    return null;
  };
  const box = (el) => { el.scrollIntoView({ block: "center", inline: "nearest" }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const lines = () => (document.body ? document.body.innerText : "").split("\\n").map((l) => l.replace(/\\s+/g, " ").trim()).filter(Boolean);
  const seen = (text) => {
    const want = norm(text);
    if (!want || !document.body) return null;
    if (!norm(document.body.innerText).includes(want)) {
      for (const el of document.querySelectorAll("input,textarea,select")) if (norm(el.value).includes(want) && visible(el)) return box(el);
      return null;
    }
    let hit = null;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (!p || !visible(p)) continue; let el = p; for (let up = 0; up < 4 && el && el !== document.body; up++, el = el.parentElement) { if (norm(el.innerText).includes(want)) { hit = el; break; } } if (hit) break; }
    return hit ? box(hit) : { x: 0, y: 0, w: 0, h: 0 };
  };
  window.__fw = { norm, find, box, lines, seen, labelOf, prev: new Set(), cur: null };
  return true;
})()`;

/** Finds a target (to press, or a field to type in), scrolls it to the middle and says where it is, with what the field is. */
export const findJs = (text: string, mode: "press" | "field"): string => `(() => {
  const k = window.__fw; if (!k) return null;
  const el = k.find(${JSON.stringify(text)}, ${JSON.stringify(mode)});
  if (!el) return null;
  k.cur = el;
  const b = k.box(el);
  return { ...b, info: { type: el.getAttribute("type") || "", name: el.getAttribute("name") || "", autocomplete: el.getAttribute("autocomplete") || "", label: (k.labelOf(el)[0] || "") } };
})()`;
/** The field found last, focused and its text selected, so what is typed replaces it. */
export const selectJs = `(() => { const el = window.__fw && window.__fw.cur; if (!el) return false; el.focus(); if (el.select) el.select(); else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } return true; })()`;
/** Where the words are on the page now, or null. */
export const seeJs = (text: string): string => `(() => window.__fw ? window.__fw.seen(${JSON.stringify(text)}) : null)()`;
/** The page's lines kept, to tell later what is new. */
export const snapJs = `(() => { if (window.__fw) window.__fw.prev = new Set(window.__fw.lines()); return true; })()`;
/** What showed instead: an alert's words, else the first line new since the last action, else the page's heading. */
export const sawJs = `(() => {
  const k = window.__fw; if (!k) return "";
  const alert = Array.from(document.querySelectorAll("[role=alert],[role=status],[aria-live=assertive],[aria-live=polite]")).map((e) => e.innerText.trim()).find(Boolean);
  if (alert) return alert.slice(0, 160);
  const fresh = k.lines().filter((l) => !k.prev.has(l));
  if (fresh.length) return fresh[0].slice(0, 160);
  const h = document.querySelector("h1,h2,[role=heading]");
  return h ? h.innerText.trim().slice(0, 160) : "";
})()`;

/** How a recorder lets the walk act. Times are in the driver's clock (`now`). */
export interface WalkDriver {
  /** Opens an address; the error in words when it couldn't. */
  goto(url: string): Promise<string | null>;
  run<T = unknown>(js: string): Promise<T>;
  click(x: number, y: number): Promise<void>;
  insertText(text: string): Promise<void>;
  key(name: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** What the page logged as errors and the requests that failed, so far. */
  logs(): { console: { text: string; where?: string; t: number }[]; network: { method: string; url: string; status: number; body?: string; t: number }[] };
}

export interface WalkRun {
  steps: WalkStepResult[];
  beats: ClipBeat[];
  durationMs: number;
  ok: boolean | null;
  why?: string;
  /** When the failing step's caption showed: the still is taken there. */
  failAt?: number;
  console: WalkConsoleLine[];
  network: WalkNetLine[];
}

/** The walk's beats, in ms. */
export const PACE = { holdStart: 900, glide: 450, look: 650, afterPress: 700, typeSettle: 450, seeHold: 900, failHold: 1800, holdEnd: 700, poll: 150, findWait: 3000 } as const;

/** Requests nobody cares about failing: the icon a browser asks for by itself, and a dev server's hot-reload socket. */
const NOISE = /\/favicon\.ico$|__vite_ping|\/_next\/webpack-hmr|sockjs-node|\.hot-update\./;

/**
 * Walks the steps from `base` (the dev server's address): the first page opened before recording starts (`begin` starts it and says
 * its first moment), then each step in turn, at most until `deadline`. Never throws: a page that won't do a step fails that step.
 */
export async function runWalk(d: WalkDriver, spec: WalkSpec, o: { base: string; width: number; height: number; deadline: number; begin: () => number }): Promise<WalkRun> {
  const run = async <T,>(js: string): Promise<T | null> => {
    try {
      return await d.run<T>(js);
    } catch {
      return null;
    }
  };
  const prep = () => run(WALK_KIT);
  // A press may navigate: the page is read again once it settles, up to a few seconds.
  const settle = async () => {
    for (let i = 0; i < 25; i++) {
      const state = await run<string>("document.readyState");
      if (state === "complete" && (await prep())) return;
      await d.sleep(200);
    }
  };
  const url = (p: string) => new URL(p, o.base.replace(/\/?$/, "/")).toString();
  const total = spec.steps.length;
  const steps: WalkStepResult[] = [];
  const beats: ClipBeat[] = [];
  const first = spec.steps[0]!;
  const openErr = "open" in first ? await d.goto(url(first.open)) : null;
  await settle();
  const t0 = o.begin();
  const at = () => d.now() - t0;
  let cursor = { x: Math.round(o.width * 0.62), y: Math.round(o.height * 0.8) };
  let lastBox: WalkRect | undefined;
  let failed: WalkStepResult | undefined;
  let outOfTime = false;
  let failAt: number | undefined;
  const caption = (n: number, text: string, from: number, until: number, bad = false) => beats.push({ kind: "caption", at: from, until, text: `${n}/${total}  ${text}`, ...(bad ? { bad: true } : {}) });
  const glide = async (r: WalkRect) => {
    const to = { x: Math.round(r.x + Math.min(r.w / 2, 80)), y: Math.round(r.y + r.h / 2) };
    beats.push({ kind: "move", at: at(), ms: PACE.glide, ...to });
    cursor = to;
    await d.sleep(PACE.glide);
    return to;
  };
  const findWithin = async (text: string, mode: "press" | "field") => {
    const until = d.now() + PACE.findWait;
    for (;;) {
      const r = await run<WalkRect & { info: FieldInfo }>(findJs(text, mode));
      if (r || d.now() > until) return r;
      await d.sleep(PACE.poll * 2);
      await prep();
    }
  };
  if (openErr) {
    return { steps: spec.steps.map((s, i) => ({ n: i + 1, title: stepTitle(s), kind: stepKind(s), state: "skipped", atMs: 0 })), beats, durationMs: 0, ok: null, why: openErr, console: [], network: [] };
  }
  await d.sleep(PACE.holdStart / 2);
  for (let i = 0; i < total; i++) {
    const s = spec.steps[i]!;
    const n = i + 1;
    const from = at();
    const res: WalkStepResult = { n, title: stepTitle(s), kind: stepKind(s), state: "ok", atMs: from };
    if (failed || outOfTime) {
      steps.push({ ...res, state: "skipped" });
      continue;
    }
    if (d.now() > o.deadline) {
      outOfTime = true;
      steps.push({ ...res, state: "skipped" });
      continue;
    }
    await prep();
    const fail = async (expected: string, box?: WalkRect) => {
      const saw = (await run<string>(sawJs)) ?? "";
      res.state = "failed";
      res.expected = expected;
      if (saw) res.saw = saw;
      const ring = box ?? (res.kind === "expect" ? lastBox : undefined);
      if (ring && ring.w > 0) {
        res.box = ring;
        beats.push({ kind: "spot", at: at(), until: at() + PACE.failHold, rect: ring, bad: true });
      }
      failAt = at() + 250;
      const words = res.kind === "action" ? `Couldn't find “${expected}”` : /^No console errors$|^No failed requests$/.test(res.title) ? `${res.title.replace(/^No /, "")}: ${saw || expected}` : `Expected “${expected}”${saw ? `, saw “${saw}”` : ""}`;
      caption(n, words, at(), at() + PACE.failHold, true);
      await d.sleep(PACE.failHold);
      failed = res;
    };
    if ("open" in s) {
      if (i > 0) {
        const err = await d.goto(url(s.open));
        await settle();
        if (err) await fail(`the page ${s.open} to open`);
      }
      if (!failed) {
        await d.sleep(PACE.holdStart / 2);
        caption(n, res.title, from, at() + 200);
      }
    } else if ("press" in s || "type" in s) {
      const text = "press" in s ? s.press : s.type.field;
      await run(snapJs);
      const r = await findWithin(text, "press" in s ? "press" : "field");
      if (!r) await fail(text);
      else {
        const rect = { x: r.x, y: r.y, w: r.w, h: r.h };
        lastBox = rect;
        const to = await glide(rect);
        beats.push({ kind: "click", at: at(), ...to });
        await d.click(to.x, to.y);
        if ("type" in s) {
          res.title = stepTitle(s, r.info);
          await run(selectJs);
          await d.insertText(s.type.text);
          await d.sleep(PACE.typeSettle);
        } else {
          await d.sleep(PACE.afterPress / 2);
          await settle();
          await d.sleep(PACE.afterPress / 2);
        }
        beats.push({ kind: "spot", at: from, until: at(), rect });
        caption(n, res.title, from, at() + 150);
      }
    } else if ("key" in s) {
      await run(snapJs);
      await d.key(s.key);
      await d.sleep(PACE.afterPress / 2);
      await settle();
      caption(n, res.title, from, at() + 150);
    } else if ("see" in s) {
      const until = d.now() + SEE_MS;
      let r: WalkRect | null = null;
      for (;;) {
        r = await run<WalkRect>(seeJs(s.see));
        if (r || d.now() > until) break;
        await d.sleep(PACE.poll);
        await prep();
      }
      if (!r) await fail(s.see);
      else {
        if (r.w > 0) {
          beats.push({ kind: "spot", at: at(), until: at() + PACE.seeHold, rect: r });
          res.box = r;
        }
        await d.sleep(PACE.seeHold);
        caption(n, res.title, from, at());
      }
    } else if ("no" in s) {
      const logs = d.logs();
      if (s.no === "console-errors") {
        const errs = logs.console;
        if (errs.length) await fail(maskLine(errs[0]!.text, 160));
        else caption(n, res.title, from, at() + 700);
      } else if (s.no === "failed-requests") {
        const bad = logs.network.filter((x) => !NOISE.test(x.url));
        if (bad.length) await fail(`${bad[0]!.method} ${bad[0]!.url} → ${bad[0]!.status || "failed"}`);
        else caption(n, res.title, from, at() + 700);
      } else {
        await d.sleep(600);
        const r = await run<WalkRect>(seeJs(s.no));
        if (r) await fail(s.no, r.w ? r : undefined);
        else caption(n, res.title, from, at() + 600);
      }
      if (!failed) await d.sleep(700);
    } else {
      res.state = "skipped";
    }
    res.ms = at() - from;
    steps.push(res);
  }
  await d.sleep(PACE.holdEnd);
  const logs = d.logs();
  const consoleLines = dedupe(logs.console.map((c) => ({ text: maskLine(c.text, 240), ...(c.where ? { where: c.where } : {}), atMs: Math.max(0, c.t - t0) })), (c) => c.text);
  const network = dedupe(
    logs.network.filter((x) => !NOISE.test(x.url)).map((x) => ({ method: x.method, url: shortUrl(x.url, o.base), status: x.status, ...(x.body ? { body: maskLine(x.body, 240) } : {}), atMs: Math.max(0, x.t - t0) })),
    (x) => `${x.method} ${x.url} ${x.status}`,
  );
  const ok = failed ? false : outOfTime ? null : true;
  return { steps, beats, durationMs: at(), ok, ...(outOfTime && !failed ? { why: "it ran out of time" } : {}), ...(failAt !== undefined ? { failAt } : {}), console: consoleLines, network };
}

const dedupe = <T,>(xs: T[], key: (x: T) => string, max = 12): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true))).slice(0, max);
};

/** A request's address as the trace shows it: the path on the dev server, the whole address elsewhere, with its query's values hidden. */
export function shortUrl(u: string, base: string): string {
  try {
    const x = new URL(u);
    const b = new URL(base);
    const q = [...x.searchParams.keys()].map((k) => `${k}=…`).join("&");
    return (x.origin === b.origin ? x.pathname : `${x.origin}${x.pathname}`) + (q ? `?${q}` : "");
  } catch {
    return maskLine(u, 200);
  }
}

/** A console message's place, short: "Checkout.tsx:88" from a URL and line. */
export function whereOf(url: string | undefined, line: number | undefined): string | undefined {
  if (!url) return undefined;
  const file = url.split(/[?#]/)[0]!.split("/").pop();
  return file ? `${file}${line ? `:${line}` : ""}` : undefined;
}

/** The first frame of a stack that names a file: "Checkout.tsx:88". */
export function whereInStack(stack: string | undefined): string | undefined {
  const t = stack ?? "";
  const m = /((?:https?|file):\/\/[^\s)]+):(\d+):\d+(?=\)|\s|$)/.exec(t) ?? /((?:https?|file):\/\/[^\s)]+):(\d+)(?=\)|\s|$)/.exec(t);
  return m ? whereOf(m[1], Number(m[2])) : undefined;
}

export type { WalkStep };

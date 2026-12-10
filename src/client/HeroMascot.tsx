/**
 * The new session's mascot and its turning line (Arun, 2026-12-04, mockup D "Peeks over the box"). The robot's head stays over
 * the box's top edge ("the mascot should just be there and look at the phrase when it changes"): on each new line it turns its
 * eyes and head up to the line for about a second, then settles back. A click and it waves.
 * The line turns every few seconds while the page is in view and the box is empty: never while hidden or while someone is writing.
 * Under reduced motion the robot's head stays over the box, still, and the words still change.
 */
import { useEffect, useRef, useState } from "react";
import "./hero-mascot.css";

/** Grow this list. Short, sentence case, no em dashes. Shown in a random order (Arun, 2026-12-04: "the phrases need to be random"). */
export const HERO_PHRASES = [
  "What should we build?",
  "What are we shipping today?",
  "Got a bug for me?",
  "Point me at a repo",
  "What's on the list today?",
  "Where did we leave off?",
  "Which test is failing?",
  "Let's fix something",
  "What's bugging you?",
  "Show me the stack trace",
  "Small change or big one?",
  "What should we try first?",
  "Got a ticket for me?",
  "Let's clean something up",
  "What's blocking the release?",
  "Want a second pair of eyes?",
  "What needs a refactor?",
  "Tell me what broke",
  "Where do we start?",
  "Got a half-finished branch?",
  "Let's write some tests",
  "What's the plan?",
  "Need a quick prototype?",
  "What would make today easier?",
  "Hand me the hard part",
  "Ready when you are",
  "Which file are we in?",
  "What should the crew pick up?",
  "One more thing to ship?",
  "Let's make it faster",
];

const SWAP_MS = 5000;
/** How long it looks up at a new line before it settles back. */
const SHOW_MS = 1200;
/** It comes up as the new line fades in (HeroLine's 160ms fade), not before. */
const POP_MS = 120;
/** On a new page, a beat after the page shows. */
const FIRST_POP_MS = 400;

/* ── The turning line: one clock for the title and the mascot, running only while someone is looking and the box is empty.
   The mascot rests out of sight behind the box. Each turn: the line changes, the mascot pops up and looks at it for about a
   second, then ducks out of sight again. A wave (a click on it) holds the clock until it is done. ── */
let idx = 0;
/** Lines still to come, in a random order: every line shows once before any comes back. */
let deck: number[] = [];
/** This page's opening line is drawn (cleared when the last page using the clock goes). */
let opened = false;
/** The next line at random, never the one just shown. */
function draw() {
  if (!deck.length) {
    deck = HERO_PHRASES.map((_, i) => i);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    if (deck[0] === idx && deck.length > 1) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
  }
  return deck.shift()!;
}
/** The line a new page opens on, a random one; the same for everything on that page. */
export function heroOpening() {
  if (!opened) (idx = draw()), (opened = true);
  return idx;
}
let timers: number[] = [];
let up = false;
let held = false;
const subs = new Set<(i: number) => void>();
const upSubs = new Set<(up: boolean) => void>();
const boxes = () => Array.from(document.querySelectorAll<HTMLTextAreaElement>(".home .composer-card textarea"));
/** Hidden window, or words in the box: hold still, out of sight, with no timer left running. */
export const heroQuiet = () => document.hidden || boxes().some((t) => t.value.trim() !== "");
const setUp = (v: boolean) => {
  if (up === v) return;
  up = v;
  upSubs.forEach((f) => f(v));
};
const at = (ms: number, f: () => void) => void timers.push(window.setTimeout(f, ms));
const clear = () => (timers.forEach((t) => window.clearTimeout(t)), (timers = []));
function stop() {
  clear();
  held = false;
  setUp(false);
}
/** The next line in SWAP_MS. `pop`: up now for a moment first (a new line, or the page's first). */
function run(pop: boolean, delay = POP_MS) {
  clear();
  if (!subs.size || heroQuiet()) return stop();
  if (pop) {
    at(delay, () => setUp(true));
    at(delay + SHOW_MS, () => setUp(false));
  }
  at(SWAP_MS, () => {
    if (heroQuiet()) return stop();
    idx = draw();
    subs.forEach((f) => f(idx));
    run(true);
  });
}
/** Shown again or the box emptied: start counting, staying out of sight until the next line; written in or hidden: stop. */
const wake = () => (heroQuiet() ? stop() : !timers.length && !held && run(false));
/** While it waves: up, with the clock held; then out of sight and on to the next line. */
function holdHero(on: boolean) {
  if (on) return (clear(), (held = true), setUp(true));
  if (!held) return;
  held = false;
  if (heroQuiet()) return stop();
  run(false);
  at(250, () => setUp(false));
}
function join(f: (i: number) => void) {
  const first = !subs.size;
  if (first) {
    heroOpening();
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("input", wake, true);
  }
  subs.add(f);
  f(idx);
  if (first) run(true, FIRST_POP_MS);
  return () => {
    subs.delete(f);
    if (subs.size) return;
    stop();
    opened = false;
    document.removeEventListener("visibilitychange", wake);
    document.removeEventListener("input", wake, true);
  };
}
/** Whether the mascot is up over the box. */
function useUp() {
  const [on, setOn] = useState(up);
  useEffect(() => {
    upSubs.add(setOn);
    setOn(up);
    return () => void upSubs.delete(setOn);
  }, []);
  return on;
}
/** Which line is up now (an index into HERO_PHRASES). */
export function useHeroPhrase() {
  const [i, setI] = useState(heroOpening);
  useEffect(() => join(setI), []);
  return i;
}

/** Less motion asked for: the computer's own setting, or Settings › Appearance's (html.reduce-motion), as backdrop.tsx reads it. */
const calm = () => (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) || document.documentElement.classList.contains("reduce-motion");
export function useReducedMotion() {
  const [on, setOn] = useState(calm);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => setOn(calm());
    mq.addEventListener("change", f);
    const mo = new MutationObserver(f);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => (mq.removeEventListener("change", f), mo.disconnect());
  }, []);
  return on;
}

/** The line itself, for HeroTitle: it fades out, changes, and fades back in. Read once as the first line (the h1's label). */
export function HeroLine() {
  const i = useHeroPhrase();
  const still = useReducedMotion();
  const [shown, setShown] = useState(i);
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (i === shown) return;
    if (still) return setShown(i);
    setOut(true);
    const t = window.setTimeout(() => (setShown(i), setOut(false)), 160);
    return () => window.clearTimeout(t);
  }, [i, shown, still]);
  return (
    <span className="hero-line" data-out={out || undefined} aria-hidden="true">
      {HERO_PHRASES[shown]}
    </span>
  );
}

/* ── The robot: Arun's idle art (friday mascot.png), one cell per art pixel. Only the head shows over the box, and the raised arm when it waves. ── */
const MAP = `
____________########___________
__________##wwwwwwww###________
________##mwwllwwwwwww###______
_______#mmwlllwwwwwwwwww#______
______#lwwwwwwwwwwwwwwwww#_____
_____#mmwwwwllllllllllwwww#____
____#mlwwwmm##########mmwww#___
____#mlwwmdd##########ddmww#___
__##mmwwl###############mww##__
_####wwmd################mww#__
_#mww#w###################ww##_
#mmww#w###################ww#w#
#mmlw#w###################ww#l#
#mmml#w###################lw#m#
#mmmp#w###################ll#m#
#mmpp#l###################ll###
_#mpp#lwm################wll##_
__###mmwlm##############mll#___
___##mmmwwmd##########dmwl#____
____##pmmwwwwwwwwwwwwwwwm#_____
______###mllllllllllllm##______
_________###ddddddd####________
________#mw#mmmmmmm#ww##_______
______#lwwwmmwwwwwwwmwwm#______
_____#pwwww#wwwwwwww#wwwl#_____
_____#wwww#mwwwwwwww#wwwwm#____
____#wwwww#mwwwwwwwww#mwww#____
____#mwwwm#mwwwwwwwww#mwww#____
____#mmwm#pmmwwwwwwww#pmmm#____
_____#mmm#pmmmwwwwwwwm#mm#_____
______###pmmmmmmmmmwwm###______
________#pmwwwm##mwwwwm#_______
________#mwwwwm##mwwwwm#_______
________#mlwwwm##mwwwwm#_______
________#mllww#_#mwwlll#_______
_______#mlllww#_#mllwwww#______
_______#lwwwww#_#mmmwwww#______
_______#######__#########______`
  .trim()
  .split("\n");
const PAL: Record<string, string> = { "#": "#1d1529", w: "#fbf8ff", l: "#ece2fa", m: "#d4c1f4", p: "#a884ef", d: "#8f7bb8" };
type Px = { x: number; y: number; w: number; h: number; fill: string; op?: number };
const runs: Px[] = MAP.flatMap((row, y) => {
  const out: Px[] = [];
  for (let x = 0; x < row.length; ) {
    const ch = row[x]!;
    let e = x + 1;
    while (e < row.length && row[e] === ch) e++;
    if (ch !== "_") out.push({ x, y, w: e - x, h: 1, fill: PAL[ch]! });
    x = e;
  }
  return out;
});
// Eyes: rounded white bars with a purple glow on the visor, as in the art; a blink is one line.
const EX = [12.5, 20];
const round = (x: number, y: number, w: number, h: number, n: number, fill: string, op?: number): Px[] => [
  { x, y: y + n, w, h: h - 2 * n, fill, op },
  { x: x + n, y, w: w - 2 * n, h, fill, op },
];
const eyesOpen = EX.flatMap((x) => [...round(x - 1, 9.5, 4.5, 7, 1, "#5b33c9", 0.45), ...round(x - 0.5, 10, 3.5, 6, 0.5, "#8b5cf6", 0.8), ...round(x, 10.5, 2.5, 5, 0.5, "#ffffff")]);
const eyesShut = EX.flatMap((x): Px[] => [
  { x: x - 0.5, y: 12, w: 3.5, h: 2, fill: "#8b5cf6", op: 0.6 },
  { x, y: 12.5, w: 2.5, h: 1, fill: "#ffffff" },
]);
const happy = EX.flatMap((x): Px[] => [
  { x: x + 0.5, y: 12, w: 2, h: 1, fill: "#ffffff" },
  { x: x - 0.5, y: 13, w: 1, h: 1, fill: "#ffffff" },
  { x: x + 2.5, y: 13, w: 1, h: 1, fill: "#ffffff" },
]);
// The wave: the right arm raised, from friday mascot wave.png, laid over rows 11+ from column 19 ("." keeps, "x" clears); its
// second frame tips the hand out by one.
const UP = `
.............####..
............#wwwl#.
............#wwwww#
............#wwwwm#
...........#lwwwm#x
..........#wwwwmm#x
.........#wwwwmm#xx
........#wwwwmm#xxx
.......#wwwwmm#xxxx
....##wwwwwmm#xxxxx
#wwwwwwwwwmm#xxxxxx
.mwwwwwmmm#xxxxxxxx
.#wwwmm###xxxxxxxxx
.#mmm#xxxxxxxxxxxxx
.#mm#xxxxxxxxxxxxxx
..#xxxxxxxxxxxxxxxx
..#xxxxxxxxxxxxxxxx
..#xxxxxxxxxxxxxxxx
...#xxxxxxxxxxxxxxx
...###xxxxxxxxxxxxx`
  .trim()
  .split("\n");
const lay = (over: string[]) => {
  const g = MAP.map((r) => r.padEnd(42, "_").split(""));
  over.forEach((row, j) => [...row].forEach((ch, i) => ch !== "." && (g[11 + j]![19 + i] = ch === "x" ? "_" : ch)));
  return g.map((r) => r.join(""));
};
const runsOf = (map: string[]): Px[] =>
  map.flatMap((row, y) => {
    const out: Px[] = [];
    for (let x = 0; x < row.length; ) {
      const ch = row[x]!;
      let e = x + 1;
      while (e < row.length && row[e] === ch) e++;
      if (ch !== "_") out.push({ x, y, w: e - x, h: 1, fill: PAL[ch]! });
      x = e;
    }
    return out;
  });
const TICK = "#9b5cf5";
const ticks: Px[] = [
  [32, 7, 1, 3], [33, 5, 1, 3], [36, 10, 2, 1], [37, 9, 2, 1], [38, 8, 2, 1], [38, 13, 3, 1], [38, 14, 2, 1],
].map(([x, y, w, h]) => ({ x: x!, y: y!, w: w!, h: h!, fill: TICK }));
const rects = (list: Px[]) => list.map((r, k) => <rect key={k} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} opacity={r.op} />);
const BODY = rects(runs);
const WAVE1 = rects(runsOf(lay(UP)));
const WAVE2 = rects(runsOf(lay(UP.map((r, i) => (i < 4 ? "." + r : r)))));
const OPEN = rects(eyesOpen);
const SHUT = rects(eyesShut);
const HAPPY = rects(happy);
const TICKS = rects(ticks);
const WAVE_FRAME_MS = 170;
const WAVE_FRAMES = 7;

/** The caret's left edge on screen, from a copy of the box laid out off screen with the text up to the caret. */
const COPY = ["boxSizing", "width", "paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "textIndent", "wordSpacing"] as const;
function caretX(t: HTMLTextAreaElement) {
  const cs = getComputedStyle(t);
  const m = document.createElement("div");
  for (const k of COPY) m.style[k] = cs[k];
  Object.assign(m.style, { position: "fixed", left: "-9999px", top: "0", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", borderStyle: "solid" });
  m.textContent = t.value.slice(0, t.selectionEnd ?? t.value.length);
  const mark = m.appendChild(document.createElement("span"));
  mark.textContent = "\u200b";
  document.body.appendChild(m);
  const x = mark.offsetLeft - t.scrollLeft;
  m.remove();
  return t.getBoundingClientRect().left + x;
}

export function HeroMascot() {
  useHeroPhrase(); // keeps the clock running while it shows
  const still = useReducedMotion();
  const isUp = useUp();
  // Always there over the box; `isUp` is it looking at a new line. Under reduced motion it stays still: no glance, no wave.
  const looking = isUp && !still;
  const [blink, setBlink] = useState(false);
  const [wave, setWave] = useState<0 | 1 | 2>(0);
  const waveTimers = useRef<number[]>([]);

  // Up for a new line: now and then a blink while it looks.
  useEffect(() => {
    if (!looking || Math.random() < 0.5) return;
    const ts = [window.setTimeout(() => setBlink(true), 520), window.setTimeout(() => setBlink(false), 640)];
    return () => (ts.forEach((t) => window.clearTimeout(t)), setBlink(false));
  }, [looking]);
  useEffect(() => () => waveTimers.current.forEach((t) => window.clearTimeout(t)), []);

  // Writing in the box: its eyes follow the caret along the line, it perks up while the words come, a happy look on the first
  // letter, a small hop on a quick run of keys, then it settles (Arun, 2026-12-05: "have the mascot look at the text as you type
  // like tracking it and getting excited or something subtle too").
  const root = useRef<HTMLDivElement>(null);
  const [eye, setEye] = useState<[number, number] | null>(null);
  const [typing, setTyping] = useState(false);
  const [hop, setHop] = useState(false);
  const [glee, setGlee] = useState(false);
  useEffect(() => {
    if (still) return;
    let frame = 0;
    let settle = 0;
    let fx: number[] = [];
    let keys: number[] = [];
    let lastHop = 0;
    let typing0 = false;
    const later = (ms: number, f: () => void) => void fx.push(window.setTimeout(f, ms));
    const box = (t: EventTarget | null) => (t instanceof HTMLTextAreaElement && t.closest(".home .composer-card") === root.current?.parentElement ? t : null);
    const aim = (t: HTMLTextAreaElement) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const me = root.current?.getBoundingClientRect();
        if (!me) return;
        const card = t.getBoundingClientRect();
        // Where the caret is across the box, from the mascot's middle: eyes as far as the visor lets them, in half-pixel steps.
        const dx = (caretX(t) - (me.left + 42)) / Math.max(200, card.width * 0.7);
        setEye([Math.round(Math.max(-2.5, Math.min(1.5, dx * 2.5)) * 2) / 2, 1]);
      });
    };
    const rest = () => (window.clearTimeout(settle), setTyping(false), setEye(null));
    const onInput = (e: Event) => {
      const t = box(e.target);
      if (!t) return;
      if (!t.value.trim()) return rest();
      const now = Date.now();
      const first = !typing0;
      typing0 = true;
      setTyping(true);
      aim(t);
      keys = keys.filter((k) => now - k < 900).concat(now);
      // The happy look only for the first letter in an empty box; picking up again after a pause is a hop.
      if (first && t.value.trim().length === 1) (setGlee(true), later(520, () => setGlee(false)));
      if (first || (keys.length >= 6 && now - lastHop > 1600)) {
        lastHop = now;
        setHop(true);
        later(190, () => setHop(false));
      }
      window.clearTimeout(settle);
      settle = window.setTimeout(() => ((typing0 = false), setTyping(false), setEye(null)), 1400);
    };
    // Arrows and clicks move the caret too: the eyes follow while it is still perked up.
    const onSel = () => typing0 && box(document.activeElement) && aim(document.activeElement as HTMLTextAreaElement);
    const onBlur = (e: FocusEvent) => box(e.target) && ((typing0 = false), rest());
    document.addEventListener("input", onInput, true);
    document.addEventListener("selectionchange", onSel);
    document.addEventListener("focusout", onBlur, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("selectionchange", onSel);
      document.removeEventListener("focusout", onBlur, true);
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      fx.forEach((t) => window.clearTimeout(t));
      fx = [];
      setTyping(false), setHop(false), setGlee(false), setEye(null);
    };
  }, [still]);

  // A click while it is up: it rises a little more and waves (Arun, 2026-12-04: "if you click on it, waves at you").
  const waveAt = () => {
    if (still || wave) return;
    holdHero(true);
    const ts: number[] = (waveTimers.current = []);
    for (let k = 0; k < WAVE_FRAMES; k++) ts.push(window.setTimeout(() => setWave(k % 2 ? 2 : 1), k * WAVE_FRAME_MS));
    ts.push(window.setTimeout(() => (setWave(0), holdHero(false)), WAVE_FRAMES * WAVE_FRAME_MS + 60));
  };

  // Looking at the line: eyes up and to the left, where the line is.
  // Writing: eyes on the caret, down at the line.
  const look = wave ? undefined : looking ? { transform: "translate(-1.5px,-1.5px)" } : eye ? { transform: `translate(${eye[0]}px,${eye[1]}px)` } : undefined;
  return (
    <div ref={root} className="hero-mascot" data-look={looking || undefined} data-wave={wave || undefined} data-typing={(typing && !wave) || undefined} data-hop={(hop && !wave) || undefined} aria-hidden="true">
      {/* A bit of fun, not a control: no stop on the keyboard's way to the box. */}
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={waveAt}>
        <svg viewBox="0 -1 42 40" width="84" height="80" shapeRendering="crispEdges">
          {wave === 1 ? WAVE1 : wave === 2 ? WAVE2 : BODY}
          <g style={look}>{wave || glee ? HAPPY : blink ? SHUT : OPEN}</g>
          {wave === 1 && TICKS}
        </svg>
      </button>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EngineTool } from "../types.js";
import { EngineMark } from "./BrandMarks.js";
import { BlobFace } from "./teammate-face.js";
import { ORDER, SPOTS, useFaces } from "./WhatsNew.js";
import "./first-launch.css";
import { markSeen } from "./FirstLaunch.js";

/** Each face's coding tool, left to right as they stand. */
const TOOLS: EngineTool[] = ["cursor", "codex", "claude", "gemini", "amp"];
/** Larger on the empty screen than in the sheet; they shrink to the sheet's sizes as they settle into it. */
const BIG = 1.7;
const GAP = 14;
const SPRING = "cubic-bezier(.34,1.56,.64,1)";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Left to right, as the welcome's hero stands them (WhatsNew.tsx): where each one's middle is, its size, how much lower. */
function line(): { x: number; size: number; dy: number; i: number }[] {
  const spots = ORDER.map((i) => ({ i, size: SPOTS[i]!.size, dy: SPOTS[i]!.y }));
  const width = spots.reduce((a, s) => a + s.size, 0) + GAP * (spots.length - 1);
  let at = -width / 2;
  return spots.map((s) => {
    const x = at + s.size / 2;
    at += s.size + GAP;
    return { ...s, x };
  });
}

export function FirstLaunchPlay({ onHandOff, onDone }: { /** The sheet may show now: the crew are on their way into it. */ onHandOff: () => void; onDone: () => void }) {
  const faces = useFaces();
  const root = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  const stop = useRef(false);
  const spots = line();

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    stop.current = false;
    const $ = (s: string) => el.querySelector<HTMLElement | SVGElement>(s)!;
    const all = <T extends Element>(s: string) => [...el.querySelectorAll<T>(s)];
    const anim = (n: Element, frames: Keyframe[], o: KeyframeAnimationOptions) => n.animate(frames, { fill: "forwards", easing: "cubic-bezier(.2,.8,.2,1)", ...o }).finished.catch(() => {});
    let text = "";
    const show = () => setSaid(text);
    // A person's rhythm: quicker mid-word, a breath after a comma.
    const type = async (s: string, speed: number) => {
      for (const ch of s) {
        if (stop.current) return;
        text += ch;
        show();
        await sleep(ch === "," ? speed * 5 : ch === " " ? speed * 1.4 : speed * (0.7 + Math.random() * 0.6));
      }
    };
    const erase = async () => {
      while (text && !stop.current) {
        text = text.slice(0, -1);
        show();
        await sleep(14);
      }
    };
    const mates = all<HTMLElement>(".fl-mate").map((m, k) => ({ el: m, open: m.querySelector(".fl-open")!, shut: m.querySelector(".fl-shut")!, tool: m.querySelector(".fl-tool")!, shadow: m.querySelector(".fl-shadow")!, x: spots[k]!.x * BIG, y: spots[k]!.dy * BIG + 40, s: spots[k]! }));
    const at = (m: (typeof mates)[number], dy = 0) => `translate(${m.x}px, ${m.y + dy}px)`;

    void (async () => {
      await sleep(120);
      // The mark's four petals (top left, top right, bottom left, bottom right; each theme's set), from where they point, turning,
      // and meeting.
      const from = ["translate(-46px,-40px) rotate(-38deg) scale(.6)", "translate(46px,-40px) rotate(38deg) scale(.6)", "translate(-46px,40px) rotate(38deg) scale(.6)", "translate(46px,40px) rotate(-38deg) scale(.6)"];
      await Promise.all(all<SVGPathElement>(".fl-logo path").map((p, k) => anim(p, [{ transform: from[k % 4]!, opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1 }], { duration: 760, delay: (k % 4) * 90, easing: SPRING })));
      if (stop.current) return;
      void anim($(".fl-logo"), [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], { duration: 420, easing: "ease-out" });
      await sleep(260);
      await type("Hi, I'm Friday.", 50);
      await sleep(520);
      if (stop.current) return;

      // The mark parts like a door and rises; the crew tumble out of it, asleep, onto a line under it.
      const part = ["translate(-6px,-6px)", "translate(6px,-6px)", "translate(-6px,6px)", "translate(6px,6px)"];
      all<SVGPathElement>(".fl-logo path").forEach((p, k) => {
        void anim(p, [{ transform: "none" }, { transform: part[k % 4]! }], { duration: 260, easing: "ease-out" });
        void anim(p, [{ transform: part[k % 4]! }, { transform: "none" }], { duration: 360, delay: 380, easing: SPRING });
      });
      await sleep(140);
      void anim($(".fl-logo"), [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-196px) scale(.62)" }], { duration: 700, delay: 120, easing: "cubic-bezier(.65,0,.35,1)" });
      void anim($(".fl-say"), [{ transform: "translateY(0)" }, { transform: "translateY(64px)" }], { duration: 700, delay: 120, easing: "cubic-bezier(.65,0,.35,1)" });
      const out = [2, 1, 3, 0, 4];
      await Promise.all(
        out.map((k, n) => {
          const m = mates[k]!;
          return anim(
            m.el,
            [
              { opacity: 0, transform: `translate(0px, -20px) scale(.2) rotate(${(k - 2) * 30}deg)` },
              { opacity: 1, transform: `translate(${m.x * 0.55}px, ${-170 - Math.abs(m.x) * 0.2}px) scale(.9) rotate(${(k - 2) * 12}deg)`, offset: 0.45 },
              { transform: `${at(m)} scaleX(1.18) scaleY(.82)`, offset: 0.82 },
              { opacity: 1, transform: `${at(m)} scale(1)` },
            ],
            { duration: 820, delay: 160 + n * 110, easing: "cubic-bezier(.3,.7,.4,1)" },
          ).then(() => anim(m.shadow, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 }));
        }),
      );
      await sleep(250);

      // They wake, one after another: a squint, eyes open, a little hop.
      for (const k of [2, 0, 3, 1, 4]) {
        if (stop.current) return;
        const m = mates[k]!;
        void anim(m.open, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, delay: 80 });
        void anim(m.shut, [{ opacity: 1 }, { opacity: 0 }], { duration: 90, delay: 80 });
        void anim(m.el, [{ transform: `${at(m)} scale(1)` }, { transform: `${at(m)} scaleX(1.08) scaleY(.9)`, offset: 0.25 }, { transform: `${at(m, -14)} scaleX(.95) scaleY(1.06)`, offset: 0.6 }, { transform: `${at(m)} scale(1)` }], { duration: 420, easing: "ease-out" });
        await sleep(120);
      }
      await sleep(240);
      await erase();
      await sleep(160);
      await type("Your coding agents,", 38);
      await type(" working together.", 38);
      await sleep(420);
      await erase();
      if (stop.current) return;

      // Each catches its coding tool, flung in from above.
      void type("On the plans you already pay for.", 34);
      const fling = [[-560, -260], [-300, -420], [0, -480], [320, -420], [580, -260]];
      await Promise.all(
        mates.map((m, k) =>
          anim(m.tool, [{ opacity: 0, transform: `translate(${fling[k]![0]}px, ${fling[k]![1]}px) rotate(-90deg) scale(.6)` }, { opacity: 1, offset: 0.3 }, { opacity: 1, transform: "none" }], { duration: 640, delay: k * 120, easing: "cubic-bezier(.2,.9,.3,1.25)" }).then(() =>
            anim(m.el, [{ transform: `${at(m)} scale(1)` }, { transform: `${at(m)} scaleX(1.1) scaleY(.88)` }, { transform: `${at(m)} scale(1)` }], { duration: 260, easing: "ease-out" }),
          ),
        ),
      );
      await sleep(900);
      await erase();
      if (stop.current) return;

      // A wave down the line, for fun.
      void type("Let's get you set up.", 36);
      for (const m of mates) {
        void anim(m.el, [{ transform: at(m) }, { transform: at(m, -16), offset: 0.45 }, { transform: at(m) }], { duration: 380, easing: "cubic-bezier(.3,.7,.4,1)" });
        void anim(m.shadow, [{ transform: "scale(1)" }, { transform: "scale(.6)", opacity: 0.5, offset: 0.45 }, { transform: "scale(1)", opacity: 1 }], { duration: 380 });
        await sleep(80);
      }
      await sleep(900);
      if (stop.current) return;
      await handOff();
    })();

    // Into the welcome: the sheet comes up under the crew, who fly to its faces and become them; the mark and the words go.
    async function handOff() {
      onHandOff();
      void anim($(".fl-say"), [{ opacity: 1 }, { opacity: 0, transform: "translateY(100px)" }], { duration: 300, easing: "ease-in" });
      void anim($(".fl-logo"), [{ opacity: 1, transform: "translateY(-196px) scale(.62)" }, { opacity: 0, transform: "translateY(-240px) scale(.5)" }], { duration: 360, easing: "ease-in" });
      // The sheet's own faces, once it has drawn: where each of ours goes.
      let targets: DOMRect[] = [];
      for (let n = 0; n < 40 && targets.length < 5; n++) {
        await sleep(n ? 50 : 0);
        targets = [...document.querySelectorAll<HTMLElement>(".setup-overlay .wn-faces > span")].map((s) => s.getBoundingClientRect());
      }
      const box = el!.getBoundingClientRect();
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      // The stage's own scale in a small window (first-launch.css): a move inside it is that much shorter on screen.
      const k = new DOMMatrixReadOnly(getComputedStyle($(".fl-stage")).transform).a || 1;
      void anim(el!, [{ backgroundColor: getComputedStyle(el!).backgroundColor }, { backgroundColor: "transparent" }], { duration: 520, delay: 120 });
      await Promise.all(
        mates.map((m, k) => {
          void anim(m.tool, [{ opacity: 1 }, { opacity: 0, transform: "scale(.6)" }], { duration: 240, delay: 120 });
          void anim(m.shadow, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 });
          const t = targets[k];
          if (!t) return anim(m.el, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 });
          // Its feet to the middle of the bottom of its place in the sheet, at the sheet's size.
          return anim(m.el, [{ transform: `${at(m)} scale(1)` }, { transform: `translate(${(t.left + t.width / 2 - cx) / k}px, ${(t.bottom - cy) / k}px) scale(${1 / BIG / k})` }], { duration: 640, easing: "cubic-bezier(.65,0,.35,1)" });
        }),
      );
      finish();
    }
    function finish() {
      if (stop.current) return;
      stop.current = true;
      markSeen();
      onDone();
    }
    // Skip, or Escape: straight to the welcome. First, before the sheet's own Escape (which would close it).
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      skipNow();
    };
    function skipNow() {
      if (stop.current) return;
      onHandOff();
      el!.getAnimations({ subtree: true }).forEach((a) => a.cancel());
      void anim(el!, [{ opacity: 1 }, { opacity: 0 }], { duration: 220 }).then(finish);
    }
    (el as HTMLDivElement & { skip?: () => void }).skip = skipNow;
    window.addEventListener("keydown", key, true);
    return () => {
      stop.current = true;
      window.removeEventListener("keydown", key, true);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div className="fl" ref={root} aria-label="Friday is starting" role="dialog" aria-modal="true">
      <div className="fl-drag" aria-hidden />
      <p className="fl-sr" aria-live="polite">
        {said.length > 3 ? said : ""}
      </p>
      <div className="fl-stage" aria-hidden>
        {/* The four petals of the mark, each theme its own (friday-mark.ts). */}
        <svg className="fl-logo friday-mark" viewBox="0 0 100 100">
          <path className="fm-light" d="M38.68 1.24 C36.65 1.88 35.24 3.07 32.04 6.8 C24.56 15.54 14.7 25.77 8.88 30.84 C4.19 34.91 3.18 36.23 2.55 39.11 C1.04 45.91 7.91 48.8 18.85 45.96 C31.99 42.54 42.92 31.29 46.23 17.75 C47.12 14.13 47.35 8.54 46.72 6.2 C45.54 1.85 42.54 0 38.68 1.24" />
          <path className="fm-light" d="M55.99 1.22 C53.19 2.32 51.84 5.43 51.86 10.74 C51.95 28.14 66.72 44.5 84.45 46.82 C94.18 48.1 98.96 43.76 95.57 36.73 C94.8 35.13 93.98 34.22 90.41 31.04 C84.55 25.82 78.89 20.13 73.02 13.57 C71.89 12.3 70.16 10.38 69.17 9.29 C68.19 8.2 66.71 6.54 65.88 5.6 C64.32 3.82 63 2.59 61.99 1.98 C60.27 0.93 57.59 0.6 55.99 1.22" />
          <path className="fm-light" d="M8.62 53.67 C4.37 54.42 2.36 56.4 2.39 59.83 C2.42 63.02 3.63 65.06 7.49 68.41 C9.81 70.43 17.12 77.35 18.97 79.28 C24.13 84.65 28.11 88.95 31.75 93.1 C35.39 97.26 36.39 98.09 38.53 98.75 C42.57 100 45.71 97.96 46.69 93.44 C48.34 85.85 45.35 75.8 39.14 68.04 C37.71 66.25 34.25 62.83 32.38 61.34 C25.5 55.9 15.1 52.54 8.62 53.67" />
          <path className="fm-light" d="M84.74 53.59 C75.34 54.89 65.7 60.44 59.7 68 C55.8 72.92 52.97 79.05 52.12 84.41 C51.71 87 51.71 91.83 52.12 93.48 C53.04 97.2 55 99.09 57.93 99.09 C61.1 99.08 63.18 97.69 67.3 92.85 C72.31 86.94 83.74 75.14 88.5 70.94 C89.67 69.91 91.32 68.45 92.17 67.69 C98.34 62.2 97.93 55.65 91.32 53.85 C90.1 53.52 86.32 53.37 84.74 53.59" />
          <path className="fm-dark" d="M36.77 1.18 C33.58 1.95 32.7 2.69 20.38 15.03 C2.97 32.46 2.91 32.52 1.58 35.86 C0.85 37.71 0.77 40.87 1.42 42.58 C2.83 46.3 6.89 47.86 12.38 46.8 C22.08 44.92 31.35 39.15 37.74 31.03 C43.75 23.38 47.59 11.98 46.04 6.4 C44.93 2.42 40.94 0.17 36.77 1.18" />
          <path className="fm-dark" d="M57.34 1.17 C53.65 2.16 51.56 5.2 51.58 9.56 C51.59 15.74 55.06 24.58 59.92 30.83 C66.77 39.64 77.86 46.15 87.71 47.15 C96.34 48.02 100 40.24 94.57 32.57 C93.51 31.07 91.32 28.79 80.24 17.67 C73.05 10.44 66.56 4.05 65.82 3.47 C63.05 1.3 59.96 0.46 57.34 1.17" />
          <path className="fm-dark" d="M7.51 51.78 C5.42 52.1 4.14 52.75 2.8 54.16 C-0 57.12 0.27 61.75 3.5 66.04 C4.66 67.58 30.65 93.72 32.42 95.12 C38.35 99.83 45.21 98.16 46.32 91.74 C47.12 87.2 44.88 78.99 41.05 72.38 C38.28 67.62 33.39 62.27 28.78 58.98 C22.17 54.27 12.56 51.01 7.51 51.78" />
          <path className="fm-dark" d="M86.37 51.79 C80.47 52.58 73.02 55.78 67.95 59.7 C58.86 66.73 52.14 78.62 51.54 88.75 C51.22 94.19 53.81 97.55 58.48 97.77 C60.94 97.88 62.84 97.22 65.34 95.36 C66.72 94.33 92.99 67.94 94.19 66.37 C97.46 62.1 98.01 57.76 95.68 54.7 C93.79 52.21 90.61 51.22 86.37 51.79" />
        </svg>
        {spots.map((s, k) => {
          const size = s.size * BIG;
          return (
            <div key={s.i} className="fl-mate" style={{ left: -size / 2, top: -size, width: size, height: size }}>
              <span className="fl-shadow" />
              <span className="fl-shut">
                <BlobFace seed={faces[s.i]!} size={size} eyes="closed" />
              </span>
              <span className="fl-open">
                <BlobFace seed={faces[s.i]!} size={size} />
              </span>
              <span className="fl-tool">
                <EngineMark tool={TOOLS[k]!} size={20} />
              </span>
            </div>
          );
        })}
        <div className="fl-say">
          {said}
          <span className="fl-caret" />
        </div>
      </div>
      <button type="button" className="fl-skip" onClick={() => (root.current as (HTMLDivElement & { skip?: () => void }) | null)?.skip?.()}>
        Skip <kbd>esc</kbd>
      </button>
    </div>,
    document.body,
  );
}

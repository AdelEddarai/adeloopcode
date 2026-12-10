import { useEffect } from "react";

/**
 * The sidebar opening and closing without the session reflowing every frame (Arun, 2026-12-06: "openning and closing the side bar
 * in a coding sessions is so laggy and slow as well").
 *
 * The window's columns still slide (style.css, the Dass motion), and the page's card with them, but what is in the session is laid
 * out once, at the width it ends at, and held against the card's right edge (in the flow, by its left margin) while the card's
 * left edge moves: on opening, the list
 * slides over the room the page is giving up; on closing, the page's left edge uncovers what is already drawn there. Before, the
 * chat, its code, the tabs and every pane were laid out again each frame of the slide, and each ResizeObserver (the feed staying
 * pinned to its end, the tab bar measuring its tabs) answered every frame too.
 *
 * Whatever starts the slide (the list folding to its rail, html.rail-only; the sidebar put away, .shell.with-panel; its width
 * reset), it starts as a transition of the shell's columns: on that, the columns are laid out at their end once (the transition
 * off) to measure the session there, then put back where the slide was and let go, so the stylesheet's own transition runs on.
 */
export function useShellSlide(): void {
  useEffect(() => {
    // Listened for on the document: the shell is drawn after sign-in, and drawn again after a crash's Reload.
    // The session held, and what its own style said before.
    let holding: { view: HTMLElement; was: string } | null = null;
    let end = 0;
    // Where the columns stand, read as a press starts, while the page is still laid out: read in the slide's own first moment
    // instead, it had Chrome lay the whole session out once more at the old width just to say so (Arun's window, 2026-12-07:
    // 30 ms of a 110 ms first frame). A slide started by nothing pressed (a page folding the list) still reads it there.
    let pressed: { cols: string; at: number } | null = null;
    // Only a press that could fold the list: a button, or a shortcut. Typing reads nothing.
    const press = (e: Event) => {
      if (e instanceof KeyboardEvent ? !(e.metaKey || e.ctrlKey) : !(e.target as Element | null)?.closest?.("button, [role='button']")) return;
      const shell = document.querySelector<HTMLElement>(".shell");
      if (shell && !holding) pressed = { cols: getComputedStyle(shell).gridTemplateColumns, at: performance.now() };
    };
    const done = () => {
      clearTimeout(end);
      if (!holding) return;
      holding.view.style.cssText = holding.was;
      holding = null;
    };
    const run = (e: TransitionEvent) => {
      const shell = e.target;
      if (!(shell instanceof HTMLElement) || !shell.classList.contains("shell") || e.propertyName !== "grid-template-columns" || holding) return;
      const main = shell.querySelector<HTMLElement>("#main");
      const view = main?.querySelector<HTMLElement>(":scope > .session-view");
      if (!main || !view) return;
      const from = pressed && performance.now() - pressed.at < 1000 ? pressed.cols : getComputedStyle(shell).gridTemplateColumns;
      pressed = null;
      // The slide may be a frame in already (Arun's window, 2026-12-07: the session held at 1189px of the 1340 it ends at, then
      // snapping there as the slide ended). A running transition outranks every style, `transition: none` included, so it is
      // cancelled outright to lay the columns out at their end; the stylesheet's own transition starts again from `from` below.
      for (const a of shell.getAnimations()) if ((a as CSSTransition).transitionProperty === "grid-template-columns") a.cancel();
      shell.style.transition = "none";
      // The session where the slide ends, held there by its own style: a class or a custom property on the page instead had every
      // element in it restyled, three times a slide. It stays in the flow, at its end width with its left margin taking up the
      // rest of #main (negative while #main is narrower), so its right edge stays put: taken out of the flow (position: absolute,
      // until 2026-12-07) Chrome rebuilt the style of all 1,747 elements in it on the slide's first frame, 15 ms of Arun's 37.
      const at = view.getBoundingClientRect();
      holding = { view, was: view.style.cssText };
      const hold: [string, string][] = [
        ["width", `${at.width}px`],
        ["max-width", "none"],
        ["min-width", "0"],
        ["margin-left", `calc(100% - ${at.width}px)`],
        ["margin-right", "0"],
      ];
      for (const [k, v] of hold) view.style.setProperty(k, v, "important");
      // Back where the slide was, then let go: the transition runs on from there.
      shell.style.gridTemplateColumns = from;
      // Its style only, which is all a transition starts from: reading the columns back would lay the page out again.
      void getComputedStyle(shell).opacity;
      shell.style.transition = "";
      shell.style.gridTemplateColumns = "";
      const cs = getComputedStyle(shell);
      const ms = Math.max(0, ...cs.transitionDuration.split(",").map((d, i) => (parseFloat(d) + parseFloat(cs.transitionDelay.split(",")[i] ?? "0")) * 1000));
      clearTimeout(end);
      // If the end is never said (the page hidden mid-slide), let go after the longest it could take.
      end = window.setTimeout(done, ms + 120);
    };
    const ended = (e: TransitionEvent) => {
      if (holding && e.target instanceof HTMLElement && e.target.classList.contains("shell") && e.propertyName === "grid-template-columns") done();
    };
    document.addEventListener("transitionrun", run);
    document.addEventListener("transitionend", ended);
    document.addEventListener("pointerdown", press, { capture: true, passive: true });
    document.addEventListener("keydown", press, { capture: true, passive: true });
    return () => {
      document.removeEventListener("pointerdown", press, { capture: true });
      document.removeEventListener("keydown", press, { capture: true });
      document.removeEventListener("transitionrun", run);
      document.removeEventListener("transitionend", ended);
      done();
    };
  }, []);
}

import { useLayoutEffect } from "react";

/**
 * What the page holds, said once as a class on the page (`html.with-<name>`), for the few rules styled by something drawn far from
 * them: the corner's toasts over a session's box, the pill beside a workflow's inspector.
 *
 * They were `html:has(…)` and `body:has(…)` rules, and those made the page itself a subject of `:has()`: Chrome then re-checked
 * every such rule for any change anywhere in the window and restyled what all of the page's `:has()` rules name to their right
 * (a long session's message rows, copy buttons and menus), some 500 elements each time the sidebar opened or closed (Arun,
 * 2026-12-06: "the whole app is laggy when i close and open the side bar"). test/css-has.test.ts keeps them out.
 */
const held = new Map<string, number>();

function hold(name: string): () => void {
  const n = (held.get(name) ?? 0) + 1;
  held.set(name, n);
  if (n === 1) document.documentElement.classList.add(`with-${name}`); // a no-op if a let-go is still pending
  return () => {
    const m = (held.get(name) ?? 1) - 1;
    held.set(name, m);
    // Let go a moment later, once nothing holds it: drawn again in the same commit (a pane laid out anew), the page's class never
    // flickers, which would restyle what keys off it and wake everything watching the page's classes (Terminal.tsx's theme).
    if (m <= 0)
      queueMicrotask(() => {
        if ((held.get(name) ?? 0) > 0) return;
        held.delete(name);
        document.documentElement.classList.remove(`with-${name}`);
      });
  };
}

/** Holds `html.with-<name>` while `on`, before paint, so nothing is drawn a frame without it. Counted: two panes holding it, one leaving. */
export function useRootFlag(name: string, on: boolean): void {
  useLayoutEffect(() => (on ? hold(name) : undefined), [name, on]);
}

/** The same as a ref, held while its element is drawn and `when` says so. Made once, at module level, so it stays the same ref. */
export function rootFlagRef(name: string, when: (el: HTMLElement) => boolean = () => true): (el: HTMLElement | null) => (() => void) | undefined {
  return (el) => (el && when(el) ? hold(name) : undefined);
}

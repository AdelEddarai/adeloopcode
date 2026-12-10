import { useState } from "react";
import { HERO_PHRASES, HeroLine, heroOpening } from "./HeroMascot.js";

/**
 * The line at the top of a new session. It turns through HERO_PHRASES with the mascot peeking over the box (Arun, 2026-12-04,
 * mockup D), opening on a random line and going on in a random order; screen readers get the opening line as the heading's name, not every turn.
 * (UX audit F25, 2026-11-07, had made it one fixed line.) A page that asks something else passes its own lines and stays fixed.
 */
export function HeroTitle({ lines }: { /** A page that asks something else: its first line. */ lines?: string[] }) {
  const [first] = useState(() => (lines ? 0 : heroOpening()));
  if (lines) return <h1 className="hero-title">{lines[0]}</h1>;
  return (
    <h1 className="hero-title" aria-label={HERO_PHRASES[first]}>
      <HeroLine />
    </h1>
  );
}

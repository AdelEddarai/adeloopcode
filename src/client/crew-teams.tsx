import { TEAM_COLORS, type CrewFolders, type TeamColor } from "../crew-folders.js";

/**
 * Crew teams (Arun, 2026-11-28: "pinning lead crew mates and stuff proper visuals and stuff for organizing different like crew
 * teams", then of the mockup's two, "I like A layout", the org tree, "but i dont want that spinning ring"): a group of the crew
 * with a colour and a lead. Teams are the crew's groups (crew-folders.ts), so what was grouped stays where it was.
 */

/** The next colour no team has yet, or the first again once all are taken. */
export function nextColor(f: CrewFolders): TeamColor {
  const used = new Set(f.folders.map((x) => x.color));
  return TEAM_COLORS.find((c) => !used.has(c)) ?? TEAM_COLORS[f.folders.length % TEAM_COLORS.length]!;
}

/** A team's colour as drawn: its own, or one picked from its place in the list for a group made before teams had colours. */
export const colorOf = (f: CrewFolders, id: string): TeamColor => f.folders.find((x) => x.id === id)?.color ?? TEAM_COLORS[Math.max(0, f.folders.findIndex((x) => x.id === id)) % TEAM_COLORS.length]!;

/** The team's mark: a small rounded square in its colour with its first letter. */
export function TeamMark({ name, color, size = 20 }: { name: string; color: TeamColor; size?: number }) {
  return (
    <span className="crew-team-mark" data-color={color} style={{ width: size, height: size, fontSize: Math.round(size * 0.55) }} aria-hidden="true">
      {(name.trim()[0] ?? "·").toUpperCase()}
    </span>
  );
}


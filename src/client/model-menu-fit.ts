/**
 * The model menu's arithmetic, kept apart from React so it can be tested on its own (test/model-menu.test.ts): how tall it may be
 * and how much of that its model list gets, where it sits over its chip, and what a key does in it.
 *
 * Height (Arun, 2026-12-06: "looks good but try to cap the height...."): never over 420px, never more than the room above the box
 * less 16px. The header, the settings and the footer keep their size; only the list gives way, and it scrolls by itself (with a
 * fade), never inside another scroll.
 */

/** The grid the refined design is drawn on. */
/**
 * The grid the refined design is drawn on, made to fit 420 whole: 32px rows, 36px setting rows, 4px above and below the list and the
 * settings (8px at their sides, so content still starts 16px in). Default, five main models, More models and three setting rows come
 * to 416px.
 */
export const MENU = { width: 360, maxHeight: 420, head: 32, row: 32, setting: 36, foot: 32, pad: 4, gap: 8, edge: 8, room: 16 } as const;

/** Main models shown before "More models": five, so with Default the list is six rows. */
export const MAIN_ROWS = 5;

export interface Fit {
  /** The whole menu's ceiling. */
  max: number;
  /** The most the model list may take. */
  list: number;
  /** The list is taller than that and scrolls (with a fade); nothing else does. */
  scrolls: boolean;
}

/**
 * How tall the menu may be and its list's share. `room`: from the window's top to the box's top. `rows`: rows in the list (models,
 * group labels counted as rows, More and Back). `settings`: setting rows shown (0 while searching). `search`: the search line is up.
 */
export function fitMenu(o: { room: number; rows: number; settings: number; search?: boolean; groups?: number }): Fit {
  const max = Math.max(MENU.head + MENU.row * 2 + MENU.foot, Math.min(MENU.maxHeight, o.room - MENU.room));
  // 2 borders, the header, the search line, the settings block (its padding and its rule), the footer and its rule. The list's own
  // padding is inside what it is given (border-box).
  const fixed = 2 + MENU.head + (o.search ? MENU.row : 0) + (o.settings ? o.settings * MENU.setting + MENU.pad * 2 + 1 : 0) + MENU.foot + 1;
  const need = o.rows * MENU.row + (o.groups ?? 0) * 24 + MENU.pad * 2;
  const list = Math.max(MENU.row * 2 + MENU.pad * 2, max - fixed);
  return { max, list, scrolls: need > list };
}

/**
 * Where the menu goes: its left edge on its chip's, 8px above the box, kept 8px inside the window. `chip` and `box` in the window's
 * pixels; the result in the same.
 */
export function placeMenu(chip: { left: number }, box: { top: number }, view: { width: number; height: number }, width: number = MENU.width): { left: number; bottom: number; width: number } {
  const w = Math.min(width, view.width - 2 * MENU.edge);
  const left = Math.max(MENU.edge, Math.min(chip.left, view.width - MENU.edge - w));
  return { left, bottom: Math.round(view.height - box.top + MENU.gap), width: w };
}

export type MenuKey =
  | { do: "move"; by: 1 | -1 }
  | { do: "pick" }
  | { do: "close" }
  | { do: "clear" }
  | { do: "back" }
  | { do: "open-more" }
  | { do: "type"; text: string }
  | { do: "erase" }
  | { do: "effort"; at: number }
  | { do: "access"; at: number }
  | null;

/**
 * What a key does in the model menu. Digits pick the effort only while nothing is typed (0 is Auto); once typing, they go to the
 * search ("5.5" filters). ⌥1–3 pick the access, read from the key's code: on a Mac ⌥1 types "¡". Esc clears the search first, then
 * goes back out of More models, then closes.
 */
export function menuKey(e: { key: string; code?: string; altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }, at: { query: string; sub: boolean; efforts: number; access: number; onMore?: boolean }): MenuKey {
  const digit = /^Digit(\d)$/.exec(e.code ?? "")?.[1] ?? (/^\d$/.test(e.key) ? e.key : undefined);
  if (e.altKey && !e.metaKey && !e.ctrlKey && digit) {
    const n = Number(digit);
    return n >= 1 && n <= at.access ? { do: "access", at: n - 1 } : null;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case "ArrowDown":
      return { do: "move", by: 1 };
    case "ArrowUp":
      return { do: "move", by: -1 };
    case "Enter":
      return { do: "pick" };
    case "Escape":
      return at.query ? { do: "clear" } : at.sub ? { do: "back" } : { do: "close" };
    case "ArrowRight":
      return at.onMore && !at.query ? { do: "open-more" } : null;
    case "ArrowLeft":
      return at.sub && !at.query ? { do: "back" } : null;
    case "Backspace":
      return at.query ? { do: "erase" } : at.sub ? { do: "back" } : null;
  }
  if (!at.query && digit !== undefined && e.key === digit) {
    const n = Number(digit);
    return n < at.efforts ? { do: "effort", at: n } : null;
  }
  if (e.key.length === 1 && (e.key !== " " || at.query)) return { do: "type", text: e.key };
  return null;
}

/** Rows a search keeps: by name or by the tool's own id, each word of the query somewhere in either. */
export function matches(q: string, row: { label: string; id: string }): boolean {
  const hay = `${row.label} ${row.id}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** The keys as this computer writes them before another key: ⌘ and ⌥ on a Mac ("⌘J", "⌥1–3"), Ctrl+ and Alt+ elsewhere. */
export function keyWords(mac: boolean): { mod: string; alt: string } {
  return mac ? { mod: "⌘", alt: "⌥" } : { mod: "Ctrl+", alt: "Alt+" };
}

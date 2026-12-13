/**
 * What the desktop app's window shows while ACode starts (desktop.ts): the app's own ground and its mark, in the theme the page
 * last had, nothing else for the first moments. The window waited for the whole server before it opened, half a second with a long
 * history, and the Dock icon bounced over nothing meanwhile (spec 13, Arun 2026-11-24: "Go all out and fix these problems"). The
 * app's page replaces it the moment the server answers. A start that is slow for once (a first start after an update reading every
 * log, a slow disk) says "Starting ACode…" under the mark after two seconds, so a still window isn't taken for a stuck one.
 *
 * Its own page, as the crash page is (crash-recovery.ts): no script, nothing loaded from anywhere, the whole of it draggable, so the
 * window can be moved while it shows (on Windows and Linux the window's own buttons are drawn over its top right).
 */

/**
 * ACode's mark (public/favicon.svg), in the ink of the theme: one path per stroke
 * (outer-left, outer-right, inner-left, inner-right) so the page can draw each in
 * turn (the draw keyframes below) and then let it settle into its fill.
 */
const MARK = [
  "M6.1 74.6L45 25.4L44.4 36.6L14.9 74.9Z",
  "M55.6 35.4L56.3 24.9L94 74.9L85.7 74.9Z",
  "M24.3 74.9L44.4 48.6L45 48.6L44.7 59.1L32.3 74.9Z",
  "M55.6 58.2L56.3 48.6L76.4 74.9L68.4 74.9Z",
];

/** The page's own ground and ink (style.css --bg, the window's WINDOW_BG, and the mark's colours in favicon.svg). */
const LOOK = {
  light: { bg: "#fafaf9", ink: "#17171a", muted: "#71717a" },
  dark: { bg: "#1c1c1c", ink: "#f1f1f3", muted: "#a1a1aa" },
} as const;

/**
 * `theme`: the page's last (desktop.ts lastTheme, the system's until one was chosen). `glass`: the window shows the desktop through
 * the system's own blur (Frosted, on macOS and Windows), so the page lets it through rather than painting over it.
 */
export function bootPage(o: { theme: "dark" | "light"; glass?: boolean }): string {
  const c = LOOK[o.theme];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>ACode</title>
<style>
  :root { color-scheme: ${o.theme}; }
  html, body { height: 100%; margin: 0; }
  body { background: ${o.glass ? "transparent" : c.bg}; color: ${c.muted}; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; display: grid; place-items: center; -webkit-app-region: drag; user-select: none; cursor: default; }
  main { display: grid; justify-items: center; gap: 14px; }
  svg { width: 52px; height: 52px; opacity: 0.9; animation: breathe 2.4s ease-in-out 1.5s infinite; }
  path { fill: ${c.ink}; }
  path { stroke: ${c.ink}; stroke-width: 1.3; stroke-dasharray: 100; stroke-dashoffset: 100; fill-opacity: 0; animation: draw .85s cubic-bezier(.65,0,.3,1) forwards; }
  path:nth-of-type(2) { animation-delay: .15s; }
  path:nth-of-type(3) { animation-delay: .3s; }
  path:nth-of-type(4) { animation-delay: .45s; }
  p { margin: 0; opacity: 0; animation: show 0.4s ease-out 2s forwards; }
  @keyframes breathe { 0%, 100% { opacity: 0.9; } 50% { opacity: 0.55; } }
  @keyframes draw { 60% { fill-opacity: 0; } 100% { stroke-dashoffset: 0; fill-opacity: 1; } }
  @keyframes show { to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { svg { animation: none; } path { animation: none; stroke-dashoffset: 0; fill-opacity: 1; } p { animation-duration: 0s; } }
</style></head>
<body><main aria-busy="true">
  <svg viewBox="0 0 100 100" role="img" aria-label="ACode">${MARK.map((d) => `<path pathLength="100" d="${d}"/>`).join("")}</svg>
  <p role="status">Starting ACode…</p>
</main></body></html>`;
}

/** The page as the window's address. */
export const bootPageUrl = (html: string): string => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

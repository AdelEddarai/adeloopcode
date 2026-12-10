/**
 * What the desktop app's window shows while Friday starts (desktop.ts): the app's own ground and its mark, in the theme the page
 * last had, nothing else for the first moments. The window waited for the whole server before it opened, half a second with a long
 * history, and the Dock icon bounced over nothing meanwhile (spec 13, Arun 2026-11-24: "Go all out and fix these problems"). The
 * app's page replaces it the moment the server answers. A start that is slow for once (a first start after an update reading every
 * log, a slow disk) says "Starting Friday…" under the mark after two seconds, so a still window isn't taken for a stuck one.
 *
 * Its own page, as the crash page is (crash-recovery.ts): no script, nothing loaded from anywhere, the whole of it draggable, so the
 * window can be moved while it shows (on Windows and Linux the window's own buttons are drawn over its top right).
 */

/** Friday's mark (public/favicon.svg), in the ink of the theme. */
const MARK = [
  "M 38.68 1.24 C36.65 1.88 35.24 3.07 32.04 6.8 C24.56 15.54 14.7 25.77 8.88 30.84 C4.19 34.91 3.18 36.23 2.55 39.11 C1.04 45.91 7.91 48.8 18.85 45.96 C31.99 42.54 42.92 31.29 46.23 17.75 C47.12 14.13 47.35 8.54 46.72 6.2 C45.54 1.85 42.54 0 38.68 1.24M55.99 1.22 C53.19 2.32 51.84 5.43 51.86 10.74 C51.95 28.14 66.72 44.5 84.45 46.82 C94.18 48.1 98.96 43.76 95.57 36.73 C94.8 35.13 93.98 34.22 90.41 31.04 C84.55 25.82 78.89 20.13 73.02 13.57 C71.89 12.3 70.16 10.38 69.17 9.29 C68.19 8.2 66.71 6.54 65.88 5.6 C64.32 3.82 63 2.59 61.99 1.98 C60.27 0.93 57.59 0.6 55.99 1.22M8.62 53.67 C4.37 54.42 2.36 56.4 2.39 59.83 C2.42 63.02 3.63 65.06 7.49 68.41 C9.81 70.43 17.12 77.35 18.97 79.28 C24.13 84.65 28.11 88.95 31.75 93.1 C35.39 97.26 36.39 98.09 38.53 98.75 C42.57 100 45.71 97.96 46.69 93.44 C48.34 85.85 45.35 75.8 39.14 68.04 C37.71 66.25 34.25 62.83 32.38 61.34 C25.5 55.9 15.1 52.54 8.62 53.67M84.74 53.59 C75.34 54.89 65.7 60.44 59.7 68 C55.8 72.92 52.97 79.05 52.12 84.41 C51.71 87 51.71 91.83 52.12 93.48 C53.04 97.2 55 99.09 57.93 99.09 C61.1 99.08 63.18 97.69 67.3 92.85 C72.31 86.94 83.74 75.14 88.5 70.94 C89.67 69.91 91.32 68.45 92.17 67.69 C98.34 62.2 97.93 55.65 91.32 53.85 C90.1 53.52 86.32 53.37 84.74 53.59",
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
<title>Friday</title>
<style>
  :root { color-scheme: ${o.theme}; }
  html, body { height: 100%; margin: 0; }
  body { background: ${o.glass ? "transparent" : c.bg}; color: ${c.muted}; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; display: grid; place-items: center; -webkit-app-region: drag; user-select: none; cursor: default; }
  main { display: grid; justify-items: center; gap: 14px; }
  svg { width: 44px; height: 44px; opacity: 0.9; animation: breathe 2.4s ease-in-out infinite; }
  path { fill: ${c.ink}; }
  p { margin: 0; opacity: 0; animation: show 0.4s ease-out 2s forwards; }
  @keyframes breathe { 0%, 100% { opacity: 0.9; } 50% { opacity: 0.55; } }
  @keyframes show { to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { svg { animation: none; } p { animation-duration: 0s; } }
</style></head>
<body><main aria-busy="true">
  <svg viewBox="0 0 100 100" role="img" aria-label="Friday">${MARK.map((d) => `<path d="${d}"/>`).join("")}</svg>
  <p role="status">Starting Friday…</p>
</main></body></html>`;
}

/** The page as the window's address. */
export const bootPageUrl = (html: string): string => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

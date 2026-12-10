/**
 * A session in a window of its own (Arun, 2026-11-30, mock 2 in Friday Work HQ/product/designs/2026-11-30-sessions-plus): any thread,
 * from its row's menu or ⌘⇧N, opens alone, its chat and panels and no sidebar. The desktop app makes the window (desktop.ts
 * sessionWindowOr), dressed as its main one; a browser opens a tab. One window per session: asking again brings it forward. Two
 * windows of one session stay in step, each with its own connection.
 */

/** This page is a session's own window. */
export const soloWindow = (): boolean => typeof location !== "undefined" && new URLSearchParams(location.search).get("window") === "solo";

/** Open a session in its own window, or bring the one it has forward. */
export function openSessionWindow(sid: string, invite: string): void {
  const url = `/?session=${encodeURIComponent(sid)}&invite=${encodeURIComponent(invite)}&window=solo`;
  const w = window.open(url, `friday-session-${sid}`, "popup,width=1040,height=820");
  w?.focus();
}

/** From a session's own window, back to the main one: the desktop app brings it forward; in a browser, the tab that opened it. */
export function focusMainWindow(): void {
  const desk = (window as { fridayDesktop?: { focusMain?: () => void } }).fridayDesktop;
  if (desk?.focusMain) return desk.focusMain();
  window.opener?.focus();
}

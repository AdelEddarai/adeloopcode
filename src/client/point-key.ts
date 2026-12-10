/**
 * Point at it's key (Arun, 2026-12-02, the workflow-boost mock: "Hold ⌥⇧ and click anything"): ⌥ and ⇧ held together, nothing
 * else, for a moment, starts pointing (point-it.tsx, loaded only then); so does ⌘K's "Point at it" (friday:point-at-it). Alt+Shift
 * on Windows and Linux. A key pressed while they are down (⌥⇧K, a shortcut or a character) is not a point: it goes as it would.
 */
const HOLD_MS = 350;

/** Whether a key event leaves exactly ⌥ and ⇧ down, the key itself one of the two. */
export const isPointChord = (e: Pick<KeyboardEvent, "altKey" | "shiftKey" | "metaKey" | "ctrlKey" | "key">): boolean => e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && (e.key === "Alt" || e.key === "Shift");

let installed = false;
export function installPointKey(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => (clearTimeout(timer), (timer = undefined));
  const start = () => void import("./point-it.js").then((m) => m.startPointing()).catch(() => {});
  addEventListener(
    "keydown",
    (e) => {
      if (e.repeat) return;
      if (isPointChord(e)) {
        cancel();
        timer = setTimeout(() => ((timer = undefined), start()), HOLD_MS);
      } else cancel();
    },
    true,
  );
  addEventListener("keyup", cancel, true);
  addEventListener("blur", cancel);
  addEventListener("friday:point-at-it", start);
}

import { useEffect, useState } from "react";

/**
 * Phone web shell gate (ACode M4): the lightweight mobile UI replaces the
 * desktop IDE only in a phone *browser* — narrow viewport AND no desktop
 * bridge. The Electron app (window.fridayDesktop) always gets the full app,
 * whatever its window size; a narrow desktop browser window is a desktop.
 */
export const MOBILE_SHELL_MAX = 767;

export interface ShellWindowLike {
  innerWidth: number;
  fridayDesktop?: unknown;
}

export function isMobileWebShell(w: ShellWindowLike): boolean {
  return !w.fridayDesktop && w.innerWidth <= MOBILE_SHELL_MAX;
}

export function useMobileWebShell(): boolean {
  const [mobile, setMobile] = useState<boolean>(() =>
    typeof window === "undefined" ? false : isMobileWebShell(window),
  );
  useEffect(() => {
    const on = () => setMobile(isMobileWebShell(window));
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return mobile;
}

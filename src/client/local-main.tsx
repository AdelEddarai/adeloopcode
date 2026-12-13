// The open-source edition's page: everything runs on this computer, with your own coding tools, and no account (edition.ts).
// Nothing paid is plugged in, so none of it is in this build; scripts/oss-export.mts checks that it stays that way.
// First, so every page loads already knowing it is the local edition (local-edition.ts).
import "./local-edition.js";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { freeScrollInPopups } from "./scroll-free.js";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntryShell } from "./mobile/MobileShell.js";
import { tellDesktopTheme } from "./storage.js";
import { applyPrefs } from "./prefs.js";
import { applyFonts, applyTheme, readFonts, readTheme } from "./theme.js";
import { reloadForChunk, watchChunkErrors } from "./BuildWatch.js";
import { CrashForTests, showCrash } from "./crash.js";
import { Guard } from "./guard.js";
import { keepPage, takeKeptPage } from "./page-keep.js";
import { installPointKey } from "./point-key.js";

// On an address that has kept nothing yet (another app had ACode's usual port), the settings kept beside the data first (page-keep.ts).
// Browser storage kept under friday.* before the rename moves to acode.* once, first of all.
try {
  const moved: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith("friday.")) moved.push(k);
  }
  for (const k of moved) {
    const v = localStorage.getItem(k);
    if (v !== null && localStorage.getItem("acode." + k.slice("friday.".length)) === null) localStorage.setItem("acode." + k.slice("friday.".length), v);
    localStorage.removeItem(k);
  }
} catch {}
if (await takeKeptPage()) await new Promise(() => {});
keepPage();

// The desktop app's window buttons follow the theme the boot script settled on.
tellDesktopTheme();
applyPrefs();
// Your own colours and fonts (theme.ts), before the first draw.
applyTheme(readTheme(), false);
applyFonts(readFonts(), false);

// A new build of the page while it is open: load it instead of going white.
watchChunkErrors();

// Pickers and menus over a dialog scroll (scroll-free.ts).
freeScrollInPopups();

// The quick start's box (desktop-quick.ts): its own small page, never the whole app a second time.
const QuickStartRoot = lazy(() => import("./QuickStart.js").then((m) => ({ default: m.QuickStartRoot })));
const quickStart = new URLSearchParams(location.search).get("view") === "quickstart";
// Beside you's corner window (desktop-beside.ts, BesidePill.tsx): a crew mate's work, a thread done or waiting, a failed command.
const BesidePillRoot = lazy(() => import("./BesidePill.js").then((m) => ({ default: m.BesidePillRoot })));
const besidePill = new URLSearchParams(location.search).get("view") === "beside";
// A small page of its own: no backdrop, keys or banner of the app's.
let bare = quickStart || besidePill;
// The backdrop behind the app (backdrop.tsx), never a small page of its own: loaded on its own, so the first draw doesn't wait on it.
// A backdrop decides light or dark: the one it last had, from the first draw, not the theme's for a moment first.
try { const t = localStorage.getItem("acode.backdrop.tone"); if (!bare && localStorage.getItem("acode.mode") !== "code" && (t === "dark" || t === "light")) document.documentElement.classList.toggle("dark", t === "dark"); } catch {}
if (!bare) void import("./backdrop.js").then((m) => m.mountBackdrop());
// Point at it (point-key.ts): ⌥⇧ held, or ⌘K's Point at it, in the app's window.
if (!bare) installPointKey();
// Saving failing, or the saved state found unreadable at the start, said on screen (SaveBanner.tsx): its own root, beside the app.
if (!bare) void import("./SaveBanner.js").then((m) => m.mountSaveBanner());

// What the window draws when it isn't a small page of its own: the phone web
// shell on a phone browser, the full app everywhere else (EntryShell decides).
let page = <EntryShell />;

createRoot(document.getElementById("root")!, {
  onUncaughtError: (error, info) => {
    if (reloadForChunk(error)) return;
    console.error(error, info.componentStack);
    // Said on screen, not left blank (crash.ts).
    showCrash(error);
  },
  // A piece a guard caught (guard.tsx) has been said in the console by the guard, tagged; React's own line would say it twice.
  onCaughtError: (error, info) => {
    if (info.errorBoundary instanceof Guard) return;
    console.error(error, info.componentStack);
  },
}).render(
  <TooltipProvider delayDuration={300}>
    {besidePill ? (
      <Suspense fallback={null}>
        <BesidePillRoot />
      </Suspense>
    ) : quickStart ? (
      <Suspense fallback={null}>
        <QuickStartRoot />
      </Suspense>
    ) : (
      page
    )}
    <CrashForTests />
  </TooltipProvider>,
);

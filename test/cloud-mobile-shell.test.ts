// Phone web shell gate (src/client/mobile/shell-guard.ts, M4): a phone
// browser gets the mobile shell; the desktop app (Electron bridge present)
// and wide windows always get the full app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMobileWebShell, MOBILE_SHELL_MAX } from "../src/client/mobile/shell-guard.js";

test("phone browser (narrow, no desktop bridge) gets the mobile shell", () => {
  assert.equal(isMobileWebShell({ innerWidth: 390 }), true);
  assert.equal(isMobileWebShell({ innerWidth: MOBILE_SHELL_MAX }), true);
});

test("wide windows and the desktop app always get the full app", () => {
  assert.equal(isMobileWebShell({ innerWidth: 1024 }), false);
  assert.equal(isMobileWebShell({ innerWidth: MOBILE_SHELL_MAX + 1 }), false);
  assert.equal(isMobileWebShell({ innerWidth: 390, fridayDesktop: {} }), false, "Electron bridge wins at any width");
  assert.equal(isMobileWebShell({ innerWidth: 1440, fridayDesktop: {} }), false);
});

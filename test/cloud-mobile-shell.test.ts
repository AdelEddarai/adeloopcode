// Phone web shell gate (src/client/mobile/shell-guard.ts, M4): a phone
// browser gets the mobile shell; the desktop app (Electron bridge present)
// and wide windows always get the full app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMobileWebShell, MOBILE_SHELL_MAX } from "../src/client/mobile/shell-guard.js";
import { answerBody } from "../src/client/mobile/attention-answer.js";
import { wantedSid } from "../src/client/mobile/deep-link.js";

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

test("a Needs You row answers through the session's answer route", () => {
  // A permission request: the body the route takes (lane only when one agent asked).
  assert.deepEqual(answerBody({ approval: "appr-1", lane: "main" }, true), {
    lane: "main",
    id: "appr-1",
    approve: true,
  });
  assert.deepEqual(answerBody({ approval: "appr-1" }, false), { id: "appr-1", approve: false });
  // Questions, decisions, mentions and stopped runs have no approval id: they open the session.
  assert.equal(answerBody({}, true), null);
  assert.equal(answerBody({ approval: "   " }, true), null);
});

test("a dashboard link opens its session on the phone", () => {
  assert.equal(wantedSid("?sid=s_abc123"), "s_abc123");
  assert.equal(wantedSid("?sid=%20s_abc123%20"), "s_abc123", "spaces trimmed");
  assert.equal(wantedSid("?other=1"), null);
  assert.equal(wantedSid(""), null);
  assert.equal(wantedSid("?sid="), null);
});

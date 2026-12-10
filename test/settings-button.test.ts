import assert from "node:assert/strict";
import test from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "../src/client/settings-kit.js";

// A button whose content starts with a Fragment (Settings › Slack's "Checked", <><CheckIcon /> Checked</>): the kit took the
// Fragment for its icon and keyed a WeakMap with its type, a registered symbol, which threw "Invalid value used as weak map key"
// and took the whole of Settings down mid-setup (2026-12-09 Slack and Linear pass, found by e2e/local-slack.spec.ts).
test("a button that starts with a Fragment draws", () => {
  (globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
  const svg = createElement("svg", { "data-icon": "check" });
  const html = renderToStaticMarkup(createElement(Button, { size: "sm" }, createElement(Fragment, null, svg, " Checked")));
  assert.match(html, /Checked/);
  // Its words are the button's label, not squeezed into the icon's square (where they were cut to "Ch").
  assert.doesNotMatch(html, /ui-buttonc__icon[^>]*>[^<]*<svg[^>]*data-icon="check"[^>]*><\/svg> Checked/);
});

// Regression: src/cloud/main.ts boots at import time, so its top-level boot
// log may only reference what startCloud() returns. (A past deploy crash-looped
// on `push is not defined` because the log named startCloud-local variables.)
// The module can't be imported in tests (it starts the brain), so this pins
// the wiring by source shape instead.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const src = readFileSync(new URL("../src/cloud/main.ts", import.meta.url), "utf8");

test("boot log only names what startCloud returns", () => {
  assert.match(src, /return \{ app, links, poolEnd, push: !!push, model: !!hostedModel \};/);
  assert.match(src, /const \{ app, links, poolEnd, push, model \} = await startCloud\(\);/);
  const boot = src.slice(src.indexOf("const { app, links, poolEnd, push, model }"));
  assert.ok(!boot.includes("hostedModel"), "the boot log must not reference startCloud-local hostedModel");
  assert.match(boot, /push \$\{push \? "on" : "off"\}/);
  assert.match(boot, /model \$\{model \? "on" : "off"\}/);
});

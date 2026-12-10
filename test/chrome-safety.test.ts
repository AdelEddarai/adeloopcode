// Friday for Chrome's rules (src/chrome-safety.ts and its copy in the extension, extension/safety.js): which clicks wait for the
// person's go-ahead, which fields a crew mate never types into, which pages it never touches, and the tool's arguments checked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { BLOCKED_HOSTS, chromeAsk, goAheadItem, pageAllowed, SECRET_AUTOCOMPLETE, SECRET_NAME, secretField, SUBMIT_WORDS, submitKind } from "../src/chrome-safety.js";
import { guardTool } from "../src/guardrails.js";

/** The extension's copy, run as Chrome runs it: a script that leaves FridaySafety on the global object. */
const ext = (() => {
  const box: { FridaySafety?: Record<string, unknown> } = {};
  vm.runInNewContext(readFileSync(path.join(import.meta.dirname, "..", "extension", "safety.js"), "utf8"), { globalThis: box, URL });
  return box.FridaySafety as unknown as {
    SUBMIT_WORDS: Record<string, RegExp>;
    submitKind: (l: string) => string | null;
    SECRET_AUTOCOMPLETE: RegExp;
    SECRET_NAME: RegExp;
    secretField: typeof secretField;
    BLOCKED_HOSTS: string[];
    pageAllowed: typeof pageAllowed;
    groupColour: (hex: string) => string;
  };
})();

test("a click waits for the person when its button sends, posts, buys or deletes, by whole words", () => {
  const cases: [string, ReturnType<typeof submitKind>][] = [
    ["Post it", "outside"],
    ["Send", "outside"],
    ["Submit application", "outside"],
    ["Publish", "outside"],
    ["Buy now", "money"],
    ["Place order", "money"],
    ["Pay $15", "money"],
    ["Checkout", "money"],
    ["Delete repository", "delete"],
    ["Remove member", "delete"],
    ["Choose Pro", null],
    ["Postpone", null],
    ["Ordering guide", null],
    ["Comments", null],
    ["Read more", null],
    ["", null],
  ];
  for (const [label, want] of cases) {
    assert.equal(submitKind(label), want, label);
    assert.equal(ext.submitKind(label), want, `extension: ${label}`);
  }
});

test("password, card and one-time-code fields are never a mate's, by type, autocomplete or name", () => {
  const yes = [{ type: "password" }, { type: "text", autocomplete: "cc-number" }, { autocomplete: "section-pay cc-csc" }, { autocomplete: "current-password" }, { autocomplete: "one-time-code" }, { name: "user_password" }, { id: "cvv" }, { label: "Card number" }, { label: "PIN" }];
  const no = [{ type: "email", name: "email" }, { type: "text", name: "q" }, { type: "search", label: "Search" }, { label: "Company" }, { name: "spinner" }];
  for (const f of yes) (assert.ok(secretField(f), JSON.stringify(f)), assert.ok(ext.secretField(f), `extension: ${JSON.stringify(f)}`));
  for (const f of no) (assert.ok(!secretField(f), JSON.stringify(f)), assert.ok(!ext.secretField(f), `extension: ${JSON.stringify(f)}`));
});

test("a mate never acts on Chrome's own pages, the Web Store, a file, or Friday's own page", () => {
  const friday = "http://127.0.0.1:4321";
  const no = ["chrome://extensions", "chrome-extension://abc/panel.html", "file:///Users/x/secret.txt", "about:blank", "https://chromewebstore.google.com/detail/x", "https://chrome.google.com/webstore/detail/x", "http://127.0.0.1:4321/", "http://localhost:4321/settings", "view-source:https://a.com", "not a url"];
  const yes = ["https://linework.app/pricing", "http://127.0.0.1:5173/", "http://localhost:3000/", "https://chrome.google.com/intl/en/chrome/"];
  for (const u of no) (assert.ok(!pageAllowed(u, friday), u), assert.ok(!ext.pageAllowed(u, friday), `extension: ${u}`));
  for (const u of yes) (assert.ok(pageAllowed(u, friday), u), assert.ok(ext.pageAllowed(u, friday), `extension: ${u}`));
});

test("the extension keeps the same lists as Friday", () => {
  for (const k of ["money", "delete", "outside"] as const) assert.equal(ext.SUBMIT_WORDS[k]!.source, SUBMIT_WORDS[k].source, k);
  assert.equal(ext.SECRET_AUTOCOMPLETE.source, SECRET_AUTOCOMPLETE.source);
  assert.equal(ext.SECRET_NAME.source, SECRET_NAME.source);
  assert.deepEqual([...ext.BLOCKED_HOSTS], BLOCKED_HOSTS);
});

test("a mate's tab group takes the nearest of Chrome's colours to its own", () => {
  assert.equal(ext.groupColour("#9a7cf0"), "purple");
  assert.equal(ext.groupColour("#5b8def"), "blue");
  assert.equal(ext.groupColour("#4fb07f"), "green");
  assert.equal(ext.groupColour("#e3a33c"), "yellow");
  assert.equal(ext.groupColour("#e6735f"), "red");
  assert.equal(ext.groupColour("#3eaeae"), "cyan");
  assert.equal(ext.groupColour("#d680b2"), "pink");
  assert.equal(ext.groupColour("#7f8ea6"), "grey");
  assert.equal(ext.groupColour("nonsense"), "purple");
});

test("the tool's arguments are checked before anything reaches Chrome", () => {
  assert.match(String(chromeAsk({ action: "drive" })), /one of/);
  assert.match(String(chromeAsk({ action: "click" })), /ref/);
  assert.match(String(chromeAsk({ action: "type", ref: 3 })), /text/);
  assert.match(String(chromeAsk({ action: "press", key: "rm -rf" })), /press takes key/);
  assert.match(String(chromeAsk({ action: "open", url: "chrome://settings" })), /web page/);
  assert.match(String(chromeAsk({ action: "open", url: "file:///etc/passwd" })), /web page/);
  assert.match(String(chromeAsk({ action: "close" })), /tab/);
  assert.deepEqual(chromeAsk({ action: "open", url: "linework.app/pricing" }), { action: "open", url: "https://linework.app/pricing" });
  assert.deepEqual(chromeAsk({ action: "click", tab: 12, ref: "7" }), { action: "click", tab: 12, ref: 7 });
  assert.deepEqual(chromeAsk({ action: "type", tab: 3, ref: 2, text: "hi", submit: true, extra: "x" }), { action: "type", tab: 3, ref: 2, text: "hi", submit: true });
  assert.deepEqual(chromeAsk({ action: "scroll", direction: "sideways" }), { action: "scroll", direction: "down" });
  assert.equal((chromeAsk({ action: "type", ref: 1, text: "x".repeat(9000) }) as { text: string }).text.length, 4000);
});

test("search, go to, find, pick, point and wait: each checked before it reaches Chrome", () => {
  assert.deepEqual(chromeAsk({ action: "search", query: "linework pricing" }), { action: "search", query: "linework pricing", url: "https://www.google.com/search?q=linework%20pricing" });
  assert.equal((chromeAsk({ action: "search", query: "x", new_tab: true }) as { newTab?: boolean }).newTab, true);
  assert.match(String(chromeAsk({ action: "search" })), /query/);
  assert.deepEqual(chromeAsk({ action: "navigate", tab: 4, url: "linework.app/docs" }), { action: "navigate", tab: 4, url: "https://linework.app/docs" });
  assert.match(String(chromeAsk({ action: "navigate", url: "chrome://settings" })), /web page/);
  assert.deepEqual(chromeAsk({ action: "find", query: "  Pro  " }), { action: "find", query: "Pro" });
  assert.match(String(chromeAsk({ action: "find" })), /query/);
  assert.deepEqual(chromeAsk({ action: "select", ref: 5, option: "Yearly" }), { action: "select", ref: 5, option: "Yearly" });
  assert.match(String(chromeAsk({ action: "select", option: "Yearly" })), /ref/);
  assert.match(String(chromeAsk({ action: "select", ref: 5 })), /option/);
  assert.match(String(chromeAsk({ action: "hover" })), /ref/);
  assert.deepEqual(chromeAsk({ action: "wait", seconds: 60, query: "Saved" }), { action: "wait", seconds: 10, query: "Saved" });
  assert.deepEqual(chromeAsk({ action: "wait" }), { action: "wait", seconds: 2 });
  for (const a of ["back", "forward", "reload"]) assert.deepEqual(chromeAsk({ action: a, tab: 2 }), { action: a, tab: 2 });
  assert.equal((chromeAsk({ action: "open", url: "a.com", new_tab: true }) as { newTab?: boolean }).newTab, true);
  assert.equal((chromeAsk({ action: "read", offset: 14000 }) as { offset?: number }).offset, 14000);
  for (const k of ["Shift+Tab", "Control+k", "Meta+Enter", "a", "Control+Shift+p"]) assert.equal((chromeAsk({ action: "press", key: k }) as { key?: string }).key, k);
  for (const k of ["Control+", "Hyper+k", "rm -rf", "Control+ab"]) assert.match(String(chromeAsk({ action: "press", key: k })), /press takes key/);
});

test("the go-ahead card says what the click does and where", () => {
  assert.deepEqual(goAheadItem("outside", "Post  it", "https://x.com/compose"), { item: "Click “Post it” on x.com in Chrome", why: "It sends something as you: “Post it” on x.com." });
  assert.match(goAheadItem("money", "Buy", "https://shop.test/").why, /spends money/);
});

test("Friday's own tools still run unasked by the guard: the chrome tool's go-ahead is asked by the runner instead", () => {
  assert.deepEqual(guardTool("mcp__friday__chrome", { action: "click", ref: 3 }, { own: ["/x"], given: [], home: "/h" }), { kind: "run" });
});

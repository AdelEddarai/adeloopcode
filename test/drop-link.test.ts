// Share links (drop-link.ts in Friday, share-drop.ts on the relay; Arun, 2026-11-28): encrypted on the computer, only ciphertext
// on the relay, the key in the link's # part, gone after a few days or once opened.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { makeLink, openLink, parseLink } from "../src/drop-link.js";
import { PushRelay, relayServer } from "../src/push-relay.js";
import { ShareDrops } from "../src/share-drop.js";

async function relay(t: { after: (f: () => Promise<void>) => void }, now = () => Date.now()) {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-drops-"));
  const drops = new ShareDrops({ dir, now, sweepMs: 0 });
  const server = relayServer(new PushRelay(null), { drops });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => (drops.close(), await new Promise<void>((r) => server.close(() => r())), await rm(dir, { recursive: true, force: true })));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, dir, drops };
}

const CREW = JSON.stringify({ friday: "crew", version: 1, name: "Ship crew", teammates: [{ ref: "m1", name: "Reviewer", role: "Reviews pull requests carefully.", tool: "claude" }] });

test("a link opens to what was shared, and the relay only ever held ciphertext", async (t) => {
  const { base, dir } = await relay(t);
  const made = await makeLink(CREW, "crew", { base });
  assert.equal(typeof made, "object", made as string);
  const { url } = made as { url: string };
  assert.ok(parseLink(url), url);
  const key = url.split("#")[1]!;
  for (const f of await readdir(dir)) {
    const kept = await readFile(path.join(dir, f), "latin1");
    assert.ok(!kept.includes("Reviewer") && !kept.includes(key), `${f} holds something readable`);
  }
  assert.deepEqual(await openLink(url, { base }), { kind: "crew", text: CREW });
  const page = await (await fetch(url.split("#")[0]!)).text();
  assert.match(page, /shared a Friday crew/);
  assert.ok(!page.includes(key));
});

test("once means once; a wrong key, another host or a bad link says so plainly", async (t) => {
  const { base } = await relay(t);
  const { url } = (await makeLink(CREW, "crew", { base, once: true })) as { url: string };
  const wrong = url.replace(/#.*/, `#${Buffer.alloc(32, 7).toString("base64url")}`);
  assert.match((await openLink(wrong, { base })) as string, /key doesn't open it/);
  // The wrong key spent its one opening.
  assert.match((await openLink(url, { base })) as string, /expired or was already opened/);
  const { url: kept } = (await makeLink(CREW, "crew", { base })) as { url: string };
  assert.match((await openLink(kept, { base: "https://share.example.com" })) as string, /not the share service this Friday uses/);
  assert.match((await openLink("https://share.tryfridaywork.com/s/nope", { base })) as string, /isn't a Friday share link/);
});

test("it goes after its days, and the relay refuses what isn't a crew or a handoff, or is too big", async (t) => {
  let now = Date.now();
  const { base, drops } = await relay(t, () => now);
  const { url } = (await makeLink(CREW, "crew", { base, days: 1 })) as { url: string };
  now += 2 * 86_400_000;
  assert.match((await openLink(url, { base })) as string, /expired/);
  assert.match(await (await fetch(url.split("#")[0]!)).text(), /This link has expired/);
  assert.equal(await drops.sweep(), 0);
  const put = (headers: Record<string, string>, body: Uint8Array<ArrayBuffer>) => fetch(`${base}/api/drop`, { method: "POST", headers, body });
  assert.equal((await put({ "x-friday-kind": "other" }, new Uint8Array(10))).status, 400);
  assert.equal((await put({ "x-friday-kind": "crew" }, new Uint8Array(5_000_001)).catch(() => ({ status: 413 }))).status, 413);
});

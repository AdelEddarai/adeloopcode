// ACode Cloud session import (src/cloud/import-sessions.ts): a linked
// computer hands over its whole session logs; identity-shaped fields are
// re-pointed at the cloud account, message text is never touched.
import assert from "node:assert/strict";
import { test } from "node:test";
import { remapImportedRaws } from "../src/cloud/import-sessions.js";

const raw = (v: unknown) => JSON.stringify(v);

test("re-points ids and owner names, leaves words alone", () => {
  const raws = [
    raw({
      seq: 1,
      ts: 10,
      actor: { id: "local", name: "Local Name", kind: "human" },
      body: { type: "session.created", title: "Fix it", ownerId: "local", ownerName: "Local Name" },
    }),
    raw({
      seq: 2,
      ts: 11,
      actor: { id: "agent-1", name: "Codex", kind: "agent" },
      body: { type: "instruction", text: "run the local tests for the local package" },
    }),
    raw({
      seq: 3,
      ts: 12,
      actor: { id: "local", name: "Local Name", kind: "human" },
      body: { type: "member.joined", member: { id: "local", name: "Local Name", role: "owner" } },
    }),
  ];

  const out = remapImportedRaws(raws, "local", "user-9", "Sara Adel").map((r) => JSON.parse(r) as Record<string, unknown>);

  const created = out[0] as { actor: { id: string; name: string }; body: { ownerId: string; ownerName: string; title: string } };
  assert.equal(created.actor.id, "user-9");
  assert.equal(created.actor.name, "Sara Adel");
  assert.equal(created.body.ownerId, "user-9");
  assert.equal(created.body.ownerName, "Sara Adel");
  assert.equal(created.body.title, "Fix it");

  const instruct = out[1] as { actor: { id: string }; body: { text: string } };
  assert.equal(instruct.actor.id, "agent-1", "other actors stay");
  assert.equal(instruct.body.text, "run the local tests for the local package", "message text is never rewritten");

  const joined = out[2] as { actor: { id: string }; body: { member: { id: string } } };
  assert.equal(joined.actor.id, "user-9");
  assert.equal(joined.body.member.id, "user-9");
});

test("junk raws pass through untouched; seq order preserved", () => {
  const out = remapImportedRaws(["{oops", raw({ seq: 2, actor: { id: "x" }, body: {} }), "42"], "local", "user-9", "Sara");
  assert.equal(out[0], "{oops");
  assert.equal(JSON.parse(out[1]!).seq, 2);
  assert.equal(out[2], "42");
  assert.deepEqual(remapImportedRaws([], "local", "user-9", "Sara"), []);
});

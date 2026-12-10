// ACode Cloud DB token verification (src/cloud/db-token-verifier.ts, M2+):
// a dashboard-issued token (same SHA-256 as cloud/src/lib/tokens.ts) verifies
// against api_tokens, mints its machines row on first connect, resolves to
// its owner + machine, touches last_used_at/last_seen_at, and revoked or
// unknown tokens never verify. Fake DB mirrors the SQL shapes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dbTokenVerifier } from "../src/cloud/db-token-verifier.js";
import { hashMachineToken } from "../src/cloud/token-verifier.js";
import type { ArchiveDb } from "../src/cloud/archive.js";

interface Row {
  tokenId: string;
  tokenHash: string;
  tokenName: string;
  userId: string;
  userName: string;
  machineId: string | null;
  machineName: string | null;
  revoked: boolean;
}

class FakeDb implements ArchiveDb {
  touched: string[] = [];
  touchedMachines: string[] = [];
  insertedMachines: { id: string; userId: string; apiTokenId: string; name: string }[] = [];
  private machinesByToken = new Map<string, string>();

  constructor(private rows: Row[]) {
    for (const r of rows) if (r.machineId) this.machinesByToken.set(r.tokenId, r.machineId);
  }

  async query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const q = sql.replace(/\s+/g, " ");
    if (q.startsWith("update api_tokens set last_used_at")) {
      this.touched.push(String(params[0]));
      return { rows: [] };
    }
    if (q.startsWith("update machines set last_seen_at")) {
      this.touchedMachines.push(String(params[0]));
      return { rows: [] };
    }
    if (q.startsWith("insert into machines")) {
      const [id, userId, apiTokenId, name] = params as [string, string, string, string];
      this.insertedMachines.push({ id, userId, apiTokenId, name });
      this.machinesByToken.set(apiTokenId, id);
      return { rows: [] };
    }
    if (q.includes("from api_tokens t")) {
      const [hash] = params as [string];
      const r = this.rows.find((x) => x.tokenHash === hash && !x.revoked);
      if (!r) return { rows: [] };
      const existing = this.machinesByToken.get(r.tokenId) ?? null;
      return {
        rows: [
          {
            token_id: r.tokenId,
            existing_machine_id: existing,
            machine_id: existing ?? r.tokenId,
            machine_name: existing ? (r.machineName ?? r.tokenName) : r.tokenName,
            user_id: r.userId,
            user_name: r.userName,
          },
        ],
      };
    }
    throw new Error(`unexpected SQL in fake: ${q.slice(0, 80)}`);
  }
}

const rows: Row[] = [
  {
    tokenId: "tok-1",
    tokenHash: hashMachineToken("acode_live_sara-laptop"),
    tokenName: "Sara's laptop",
    userId: "user-1",
    userName: "Sara",
    machineId: null,
    machineName: null,
    revoked: false,
  },
  {
    tokenId: "tok-3",
    tokenHash: hashMachineToken("acode_live_sara-desktop"),
    tokenName: "Sara's laptop",
    userId: "user-1",
    userName: "Sara",
    machineId: "machine-9",
    machineName: "Sara's MBP",
    revoked: false,
  },
  {
    tokenId: "tok-2",
    tokenHash: hashMachineToken("acode_live_revoked-one"),
    tokenName: "Old laptop",
    userId: "user-1",
    userName: "Sara",
    machineId: null,
    machineName: null,
    revoked: true,
  },
];

test("first DB connect mints the machines row (id = token id) and touches both timestamps", async () => {
  const db = new FakeDb(rows);
  const verify = dbTokenVerifier(db);

  const first = await verify("acode_live_sara-laptop");
  assert.deepEqual(first, {
    userId: "user-1",
    userName: "Sara",
    machineId: "tok-1",
    machineName: "Sara's laptop",
  });
  assert.deepEqual(db.insertedMachines, [
    { id: "tok-1", userId: "user-1", apiTokenId: "tok-1", name: "Sara's laptop" },
  ]);
  assert.deepEqual(db.touched, ["tok-1"]);
  assert.deepEqual(db.touchedMachines, ["tok-1"]);

  const second = await verify("acode_live_sara-laptop");
  assert.equal(second?.machineId, "tok-1", "identity is stable after the mint");
  assert.equal(db.insertedMachines.length, 1, "no duplicate machine row on reconnect");
});

test("an existing machines row is used as-is, without inserting", async () => {
  const db = new FakeDb(rows);
  const verify = dbTokenVerifier(db);

  const machine = await verify("acode_live_sara-desktop");
  assert.deepEqual(machine, {
    userId: "user-1",
    userName: "Sara",
    machineId: "machine-9",
    machineName: "Sara's MBP",
  });
  assert.deepEqual(db.insertedMachines, []);
  assert.deepEqual(db.touchedMachines, ["machine-9"]);
});

test("revoked and unknown tokens never verify (and never touch)", async () => {
  const db = new FakeDb(rows);
  const verify = dbTokenVerifier(db);
  assert.equal(await verify("acode_live_revoked-one"), null);
  assert.equal(await verify("acode_live_never-issued"), null);
  assert.deepEqual(db.touched, []);
  assert.deepEqual(db.touchedMachines, []);
  assert.deepEqual(db.insertedMachines, []);
});

// ACode Cloud DB token verification (src/cloud/db-token-verifier.ts, M2+):
// a dashboard-issued token (same SHA-256 as cloud/src/lib/tokens.ts) verifies
// against api_tokens, resolves to its owner + machine, touches last_used_at,
// and revoked/unknown tokens never verify. Fake DB mirrors the SQL shapes.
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
  constructor(private rows: Row[]) {}

  async query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const q = sql.replace(/\s+/g, " ");
    if (q.startsWith("update api_tokens set last_used_at")) {
      this.touched.push(String(params[0]));
      return { rows: [] };
    }
    if (q.includes("from api_tokens t")) {
      const [hash] = params as [string];
      const r = this.rows.find((x) => x.tokenHash === hash && !x.revoked);
      if (!r) return { rows: [] };
      return {
        rows: [
          {
            token_id: r.tokenId,
            machine_id: r.machineId ?? r.tokenId,
            machine_name: r.machineName ?? r.tokenName,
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

test("a DB token verifies to its owner and machine, and touches last_used_at", async () => {
  const db = new FakeDb(rows);
  const verify = dbTokenVerifier(db);

  const machine = await verify("acode_live_sara-laptop");
  assert.deepEqual(machine, {
    userId: "user-1",
    userName: "Sara",
    machineId: "machine-9",
    machineName: "Sara's MBP",
  });
  assert.deepEqual(db.touched, ["tok-1"], "last_used_at updated for the token row");
});

test("revoked and unknown tokens never verify (and never touch)", async () => {
  const db = new FakeDb(rows);
  const verify = dbTokenVerifier(db);
  assert.equal(await verify("acode_live_revoked-one"), null);
  assert.equal(await verify("acode_live_never-issued"), null);
  assert.deepEqual(db.touched, []);
});

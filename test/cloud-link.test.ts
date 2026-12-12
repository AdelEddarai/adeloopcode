// ACode Cloud desktop link (src/local/cloud-link.ts, M3): this computer
// dials the cloud brain with the dashboard token, stays linked (reconnecting
// after drops), and never hands the token to any status reader.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CloudLink, cloudProxyLLM, validateCloudLink, type LinkHostLike } from "../src/local/cloud-link.js";
import type { MachineInfo, MachineTool } from "../src/types.js";

const TOOLS = [{ tool: "codex", name: "Codex", path: "/usr/bin/codex", loggedIn: true, source: "cli" }] as unknown as MachineTool[];
const MACHINE = { name: "MBP", platform: "darwin" } as unknown as MachineInfo;

class FakeHost implements LinkHostLike {
  static made: FakeHost[] = [];
  static failNext: Error | null = null;
  static modelsToGive: { id: string; label: string; free: boolean }[] = [];
  cloudModels = FakeHost.modelsToGive;
  static lastOpts: { server: string; token: string; log: (l: string) => void; importSessions?: unknown } | null = null;
  closed: Promise<{ code: number; reason: string }>;
  disconnected = false;
  private resolveClosed!: (v: { code: number; reason: string }) => void;

  constructor(opts: { server: string; token: string; log: (l: string) => void; importSessions?: unknown }) {
    FakeHost.lastOpts = opts;
    FakeHost.made.push(this);
    this.closed = new Promise((r) => {
      this.resolveClosed = r;
    });
  }

  async connect() {
    if (FakeHost.failNext) {
      const e = FakeHost.failNext;
      FakeHost.failNext = null;
      throw e;
    }
    return { owner: { id: "u1", name: "Sara" }, machine: MACHINE, tools: TOOLS, checked: Promise.resolve(TOOLS) };
  }

  disconnect(): void {
    this.disconnected = true;
    this.resolveClosed({ code: 1000, reason: "Unlinked by its owner" });
  }

  drop(reason = "connection lost"): void {
    this.resolveClosed({ code: 1006, reason });
  }
}

const tick = async (n = 30) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

async function until(fn: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function fresh() {
  FakeHost.made = [];
  FakeHost.failNext = null;
  FakeHost.modelsToGive = [];
  const dir = mkdtempSync(path.join(os.tmpdir(), "acode-link-"));
  const file = path.join(dir, "cloud-link.json");
  const link = new CloudLink(file, (o) => new FakeHost(o), () => {}, 10);
  return { dir, file, link };
}

test("validate: a cloud address and a token, said plainly when either is missing", () => {
  assert.deepEqual(validateCloudLink(" https://brain.example/ ", " tok "), { server: "https://brain.example", token: "tok" });
  assert.throws(() => validateCloudLink("", "tok"), /address/);
  assert.throws(() => validateCloudLink("brain.example", "tok"), /address|https/);
  assert.throws(() => validateCloudLink("https://brain.example", "  "), /token/);
});

test("no saved config: idle, and the token never rides along in state", async () => {
  const { dir, link } = fresh();
  try {
    const s = link.state();
    assert.equal(s.configured, false);
    assert.equal(s.server, null);
    assert.equal(s.connected, false);
    assert.equal(existsSync(path.join(dir, "cloud-link.json")), false);

    await link.connect("https://brain.example", "acode_live_secret-token");
    const after = link.state();
    assert.equal(after.configured, true);
    assert.equal(after.connected, true);
    assert.equal(after.owner?.name, "Sara");
    assert.equal(after.tools[0]?.tool, "codex");
    assert.ok(!JSON.stringify(after).includes("acode_live_secret-token"), "state never carries the token");
    assert.ok(
      readFileSync(path.join(dir, "cloud-link.json"), "utf8").includes("acode_live_secret-token"),
      "the token lives only in the saved file",
    );
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a refused connect says why, and the link retries by itself after a drop", async () => {
  const { dir, link } = fresh();
  try {
    FakeHost.failNext = new Error("token refused by the cloud");
    const refused = await link.connect("https://brain.example", "bad-token");
    assert.equal(refused.connected, false);
    assert.match(refused.error ?? "", /token refused/);
    assert.equal(refused.configured, true, "the config is kept for the retry");

    await until(() => link.state().connected, 5_000);
    assert.equal(FakeHost.made.length, 2, "the retry dialed again");

    FakeHost.made[1]!.drop("cloud restarted");
    await until(() => FakeHost.made.length >= 3 && link.state().connected);
    assert.equal(link.state().error, null);
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("disconnect forgets the server and token, and stops dialing", async () => {
  const { dir, file, link } = fresh();
  try {
    await link.connect("https://brain.example", "acode_live_secret-token");
    const madeBefore = FakeHost.made.length;
    const s = link.disconnect();
    assert.equal(s.configured, false);
    assert.equal(s.connected, false);
    assert.equal(existsSync(file), false, "the saved file is gone");
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(FakeHost.made.length, madeBefore, "no reconnect after disconnect");
    assert.equal(FakeHost.made.at(-1)?.disconnected, true);
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a saved config links again on the next start", async () => {
  const { dir, file, link } = fresh();
  try {
    await link.connect("https://brain.example", "acode_live_secret-token");
    link.stop();

    const again = new CloudLink(file, (o) => new FakeHost(o), () => {}, 10);
    try {
      assert.equal(again.state().configured, true);
      assert.equal(again.state().server, "https://brain.example");
      again.start();
      await until(() => again.state().connected);
      assert.equal(again.state().owner?.name, "Sara");
    } finally {
      again.stop();
    }
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the session-import provider reaches the link host (sessions.import answers)", async () => {
  const { dir, link } = fresh();
  try {
    const provide = async () => ({ fromId: "local", sessions: [{ sid: "s1", title: "T", at: 5, raws: ["{}"] }] });
    const withImport = new CloudLink(
      path.join(dir, "cloud-link.json"),
      (o) => new FakeHost(o),
      () => {},
      10,
      provide,
    );
    await withImport.connect("https://brain.example", "acode_live_secret-token");
    assert.equal(FakeHost.lastOpts?.importSessions, provide, "provider handed to the host at dial time");
    const data = await (FakeHost.lastOpts!.importSessions as () => Promise<{ fromId: string; sessions: { sid: string }[] }>)();
    assert.equal(data.fromId, "local");
    assert.equal(data.sessions[0]?.sid, "s1");
    withImport.stop();
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ready models from the linked frame land in state (and clear on disconnect)", async () => {
  const { dir, link } = fresh();
  try {
    FakeHost.modelsToGive = [
      { id: "ernie", label: "ERNIE 5.5 Flash (free)", free: true },
      { id: "deepseek", label: "DeepSeek Chat", free: false },
    ];
    await link.connect("https://brain.example", "acode_live_secret-token");
    assert.deepEqual(link.state().models, FakeHost.modelsToGive);
    link.disconnect();
    assert.deepEqual(link.state().models, [], "disconnect forgets the catalogue too");
  } finally {
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cloud proxy LLM: completions ride the machine token to the brain; unlinked says sign in", async () => {
  const { dir, link } = fresh();
  const originalFetch = globalThis.fetch;
  try {
    const unlinked = cloudProxyLLM(link);
    await assert.rejects(
      () => unlinked.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(1_000) }),
      /Sign in to ACode Cloud/,
    );

    await link.connect("https://brain.example", "acode_live_secret-token");
    let seenUrl = "";
    let seenHeaders: Record<string, string> = {};
    let seenBody: Record<string, unknown> = {};
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input instanceof Request ? input.url : input);
      seenHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      seenBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          text: "hi",
          toolCalls: [{ id: "c1", name: "read_file", arguments: "{}" }],
          finishReason: "tool_calls",
          usage: { prompt: 1, completion: 2, total: 3 },
          model: "baidu/ernie-5.5-flash-preview:free",
        }),
      } as Response;
    }) as typeof fetch;

    const out = await cloudProxyLLM(link).complete({
      system: "S",
      messages: [{ role: "user", content: "hello" }],
      tools: [{ type: "function", function: { name: "read_file", description: "d", parameters: { type: "object" } } }],
      signal: AbortSignal.timeout(5_000),
      model: "ernie",
    });
    assert.equal(seenUrl, "https://brain.example/api/cloud/model-complete");
    assert.equal(seenHeaders["x-acode-machine-token"], "acode_live_secret-token");
    assert.equal(seenBody.model, "ernie");
    assert.equal(out.text, "hi");
    assert.deepEqual(out.toolCalls, [{ id: "c1", name: "read_file", arguments: "{}" }]);
    assert.deepEqual(out.usage, { prompt: 1, completion: 2, total: 3 });
  } finally {
    globalThis.fetch = originalFetch;
    link.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

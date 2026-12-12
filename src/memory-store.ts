import type { Redis } from "ioredis";
import { hideSecrets } from "./secrets.js";

/**
 * Cross-session memory (M7): what agents remember about the person and the
 * workspace, kept as lines in Redis beside the data — the same store as the
 * project brain, in both editions (local Redis on the desktop, Upstash in
 * the cloud, so it survives brain-host moves and follows the account across
 * phone/web/desktop). The runtime reads it back at the start of every run
 * through its recall seam, capped like Claude Code's memory index (200
 * lines / 25KB, whichever first; oldest drop out of the read). Secrets are
 * refused, as in the project brain: memory never keeps a key or password.
 */
export type MemoryScope = "personal" | "workspace";

export interface MemoryStore {
  /** The lines to read back into a run: this person's, then the workspace's, newest kept under the cap. */
  recall(workspaceId: string, userId: string): Promise<string>;
  /** Keep a line for later runs. Refused (with the reason said) when it holds a secret or is empty. */
  save(workspaceId: string, userId: string, text: string, scope: MemoryScope): Promise<{ ok: true } | { ok: false; reason: string }>;
}

const MAX_LINES = 200;
const MAX_CHARS = 25_000;
const SECRET_REASON =
  "That looks like a key or password. Memory never keeps secrets: keep it in the project's .env and note its variable name instead.";

export class RedisMemoryStore implements MemoryStore {
  constructor(
    private redis: Redis,
    private prefix: string,
  ) {}

  private key(scope: MemoryScope, id: string): string {
    return `${this.prefix}memory:${scope}:${id}`;
  }

  async recall(workspaceId: string, userId: string): Promise<string> {
    const [personal, workspace] = await Promise.all([
      this.redis.lrange(this.key("personal", userId), 0, -1).catch(() => [] as string[]),
      this.redis.lrange(this.key("workspace", workspaceId), 0, -1).catch(() => [] as string[]),
    ]);
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const line of [...personal, ...workspace]) {
      if (!seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
    // Newest kept under the cap (the rest is dropped from the read, not deleted).
    const kept: string[] = [];
    let chars = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (kept.length >= MAX_LINES || chars + line.length + 1 > MAX_CHARS) break;
      kept.push(line);
      chars += line.length + 1;
    }
    return kept.reverse().join("\n");
  }

  async save(workspaceId: string, userId: string, text: string, scope: MemoryScope): Promise<{ ok: true } | { ok: false; reason: string }> {
    const line = text.replace(/\s+/g, " ").trim().slice(0, 500);
    if (!line) return { ok: false, reason: "Nothing to remember yet — say what should be kept." };
    if (hideSecrets(line).hidden > 0) return { ok: false, reason: SECRET_REASON };
    const key = this.key(scope, scope === "personal" ? userId : workspaceId);
    const existing = await this.redis.lrange(key, 0, -1).catch(() => [] as string[]);
    if (existing.includes(line)) return { ok: true };
    await this.redis.rpush(key, line);
    await this.redis.ltrim(key, -MAX_LINES, -1).catch(() => {});
    return { ok: true };
  }
}

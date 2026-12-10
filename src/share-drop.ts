import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import type http from "node:http";
import path from "node:path";

/**
 * Share links, on the relay (Arun, 2026-11-28: "utilize my domain ... local builds send their work to each other easily with a
 * link"; on a subdomain of its own, apart from the hosted Friday Team). A Friday on someone's computer encrypts a crew or a
 * handoff (drop-link.ts) and leaves the ciphertext here; the link carries the key after a #, which a browser never sends, so
 * what is kept here can't be read here. The other person's Friday fetches it and opens it.
 *
 * What it keeps per drop: the ciphertext, what kind it says it is (crew or handoff, so its page can say), its size, when it goes,
 * and whether it goes once opened. No account, no names. Gone after 7 days at most, sooner when asked.
 *
 *   POST /api/drop        body: the ciphertext. Headers: x-friday-kind (crew|handoff), x-friday-days (1 to 7), x-friday-once (1).
 *                         → { id, expires }
 *   GET  /api/drop/<id>   → the ciphertext (and gone, if once)
 *   GET  /s/<id>          → a page for a person who clicked it: what it is, and how to open it in Friday
 */

export const DROP_MAX_BYTES = 5_000_000;
export const DROP_MAX_DAYS = 7;
const ID = /^[A-Za-z0-9_-]{22}$/;
const KINDS = ["crew", "handoff"] as const;
type Kind = (typeof KINDS)[number];

interface Meta {
  kind: Kind;
  size: number;
  expires: number;
  once: boolean;
}

/** Per address, per hour: enough for a person sharing, too few to use it as storage. */
const LIMITS = { put: 30, get: 300 };

export class ShareDrops {
  private readonly dir: string;
  private readonly now: () => number;
  private readonly hits = new Map<
    string,
    { put: number; get: number; at: number }
  >();
  private sweeper: NodeJS.Timeout | null = null;

  constructor(o: { dir: string; now?: () => number; sweepMs?: number }) {
    this.dir = o.dir;
    this.now = o.now ?? Date.now;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (o.sweepMs !== 0) {
      this.sweeper = setInterval(
        () => void this.sweep(),
        o.sweepMs ?? 10 * 60_000,
      );
      this.sweeper.unref();
    }
  }

  close(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  private file = (id: string, ext: "bin" | "json") =>
    path.join(this.dir, `${id}.${ext}`);

  private allowed(from: string, what: "put" | "get"): boolean {
    const hour = Math.floor(this.now() / 3_600_000);
    let h = this.hits.get(from);
    if (!h || h.at !== hour)
      this.hits.set(from, (h = { put: 0, get: 0, at: hour }));
    if (this.hits.size > 50_000) this.hits.clear();
    return ++h[what] <= LIMITS[what];
  }

  async put(
    body: Buffer,
    o: { kind: string; days?: number; once?: boolean; from: string },
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    if (!this.allowed(o.from, "put"))
      return {
        status: 429,
        body: { error: "Too many links from here this hour. Try again later." },
      };
    if (!(KINDS as readonly string[]).includes(o.kind))
      return {
        status: 400,
        body: { error: "Say what it is: crew or handoff." },
      };
    if (!body.length)
      return { status: 400, body: { error: "Nothing to keep." } };
    if (body.length > DROP_MAX_BYTES)
      return {
        status: 413,
        body: {
          error: "That's too big for a link. Save it as a file instead.",
        },
      };
    const days = Math.min(
      DROP_MAX_DAYS,
      Math.max(1, Math.round(o.days ?? DROP_MAX_DAYS)),
    );
    const id = randomBytes(16).toString("base64url");
    const meta: Meta = {
      kind: o.kind as Kind,
      size: body.length,
      expires: this.now() + days * 86_400_000,
      once: !!o.once,
    };
    await writeFile(this.file(id, "bin"), body, { mode: 0o600 });
    await writeFile(this.file(id, "json"), JSON.stringify(meta), {
      mode: 0o600,
    });
    return { status: 201, body: { id, expires: meta.expires } };
  }

  private async meta(id: string): Promise<Meta | null> {
    if (!ID.test(id)) return null;
    const m = (await readFile(this.file(id, "json"), "utf8").then(
      JSON.parse,
      () => null,
    )) as Meta | null;
    if (!m) return null;
    if (m.expires <= this.now()) return (void (await this.remove(id)), null);
    return m;
  }

  private remove = (id: string) =>
    Promise.all([
      rm(this.file(id, "bin"), { force: true }),
      rm(this.file(id, "json"), { force: true }),
    ]);

  async get(
    id: string,
    from: string,
  ): Promise<{
    status: number;
    body: Buffer | Record<string, unknown>;
    kind?: Kind;
  }> {
    if (!this.allowed(from, "get"))
      return {
        status: 429,
        body: { error: "Too many from here this hour. Try again later." },
      };
    const m = await this.meta(id);
    if (!m)
      return {
        status: 404,
        body: { error: "That link has expired or was already opened." },
      };
    const data = await readFile(this.file(id, "bin")).catch(() => null);
    if (!data)
      return {
        status: 404,
        body: { error: "That link has expired or was already opened." },
      };
    if (m.once) await this.remove(id);
    return { status: 200, body: data, kind: m.kind };
  }

  /** What a page may say about a drop: its kind and when it goes, nothing else. */
  async peek(id: string): Promise<Meta | null> {
    return this.meta(id);
  }

  async sweep(): Promise<number> {
    let gone = 0;
    for (const f of await readdir(this.dir).catch(() => [] as string[])) {
      if (!f.endsWith(".json")) continue;
      const id = f.slice(0, -5);
      const m = (await readFile(this.file(id, "json"), "utf8").then(
        JSON.parse,
        () => null,
      )) as Meta | null;
      if (!m || m.expires <= this.now()) (await this.remove(id), gone++);
    }
    return gone;
  }

  /** Whether this request is one of the drop's; answered if so. */
  handles(req: http.IncomingMessage): boolean {
    const p = new URL(req.url ?? "/", "http://drop").pathname;
    return (
      (req.method === "POST" && p === "/api/drop") ||
      (req.method === "GET" &&
        (/^\/api\/drop\/[^/]+$/.test(p) || /^\/s\/[^/]+$/.test(p))) ||
      (req.method === "OPTIONS" && p.startsWith("/api/drop"))
    );
  }

  answer(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    from: string,
  ): void {
    const p = new URL(req.url ?? "/", "http://drop").pathname;
    const json = (status: number, body: object) => (
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      }),
      res.end(JSON.stringify(body))
    );
    if (req.method === "OPTIONS") return void (res.writeHead(204), res.end());
    if (req.method === "POST") {
      let size = 0;
      const chunks: Buffer[] = [];
      let over = false;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > DROP_MAX_BYTES) {
          over = true;
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => {
        if (over)
          return json(413, {
            error: "That's too big for a link. Save it as a file instead.",
          });
        const h = (k: string) => String(req.headers[k] ?? "");
        void this.put(Buffer.concat(chunks), {
          kind: h("x-friday-kind"),
          days: Number(h("x-friday-days")) || undefined,
          once: h("x-friday-once") === "1",
          from,
        }).then(
          (a) => json(a.status, a.body),
          () => json(500, { error: "Couldn't keep it." }),
        );
      });
      req.on(
        "error",
        () =>
          over &&
          json(413, {
            error: "That's too big for a link. Save it as a file instead.",
          }),
      );
      return;
    }
    const id = p.split("/").pop()!;
    if (p.startsWith("/api/drop/")) {
      void this.get(id, from).then(
        (a) => {
          if (!Buffer.isBuffer(a.body)) return json(a.status, a.body);
          res.writeHead(200, {
            "content-type": "application/octet-stream",
            "cache-control": "no-store",
            "x-friday-kind": a.kind ?? "",
          });
          res.end(a.body);
        },
        () => json(500, { error: "Couldn't read it." }),
      );
      return;
    }
    void this.peek(id).then((m) => {
      res.writeHead(m ? 200 : 404, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:",
      });
      res.end(linkPage(m));
    });
  }
}

const WHAT: Record<Kind, { title: string; how: string }> = {
  crew: {
    title: "Someone shared a Friday crew with you",
    how: "Agents › + › Add a crew, and paste the link.",
  },
  handoff: {
    title: "Someone handed you a Friday session",
    how: "⌘K › Pick up a handoff, and paste the link.",
  },
};

/** The page a person lands on: what it is, and the link to paste into Friday. The key stays in the address bar's # part. */
export function linkPage(m: Meta | null): string {
  const w = m ? WHAT[m.kind] : null;
  const days = m
    ? Math.max(1, Math.ceil((m.expires - Date.now()) / 86_400_000))
    : 0;
  const body = w
    ? `<h1>${w.title}</h1>
<p>Open it in Friday on your computer: ${w.how}</p>
<div class="row"><input id="u" readonly aria-label="The link"><button id="c" type="button">Copy link</button></div>
<p class="fine">It's encrypted. The key is in the part of this link after the #, which never reaches our server. ${m!.once ? "It can be opened once." : `It expires in ${days} day${days === 1 ? "" : "s"}.`}</p>
<p class="fine">No Friday yet? <a href="https://tryfridaywork.com" rel="noopener">Get Friday</a>.</p>`
    : `<h1>This link has expired</h1><p>Or it was already opened. Ask for a new one.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Friday</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--muted:#57534e;--line:#d6d3d1;--btn:#1c1917;--btnfg:#fafaf9}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1c;--fg:#f5f5f4;--muted:#a8a29e;--line:#44403c;--btn:#f5f5f4;--btnfg:#1c1917}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
main{max-width:520px;width:100%}h1{font-size:20px;font-weight:600;margin:0 0 8px}p{margin:0 0 12px}.fine{font-size:13px;color:var(--muted)}a{color:inherit}
.row{display:flex;gap:8px;margin:0 0 12px}input{flex:1;min-width:0;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px}
button{padding:8px 14px;border:0;border-radius:8px;background:var(--btn);color:var(--btnfg);font:inherit;font-size:14px;cursor:pointer}
</style></head><body><main>${body}</main>
<script>const u=document.getElementById("u"),c=document.getElementById("c");if(u){u.value=location.href;c.onclick=()=>navigator.clipboard.writeText(location.href).then(()=>{c.textContent="Copied"},()=>{u.select()})}</script></body></html>`;
}

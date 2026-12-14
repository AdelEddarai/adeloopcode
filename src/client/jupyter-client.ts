/**
 * A minimal Jupyter server client (NotebookPanel.tsx): kernelspecs, sessions and the kernel WebSocket the panel runs
 * cells on. Hand-rolled on purpose — the server's REST + channels protocol is stable and append-only, and ACode takes
 * no new dependency for a panel most sessions never open (the official @jupyterlab/services and Datalayer's React
 * wrapper were weighed and are 1.4 MB / 28 MB unpacked; this file is the few hundred lines the panel actually uses).
 *
 * Auth is the server's token: an Authorization header on REST, `?token=` on the socket (browsers cannot set WS headers).
 * One execution at a time per connection, as a kernel itself runs one cell at a time.
 */
import type { NbOutput } from "../notebook.js";

export interface KernelSpecInfo {
  name: string;
  displayName: string;
  language?: string;
}

export interface KernelMessage {
  channel: string;
  header: { msg_id?: string; msg_type?: string; username?: string; session?: string; date?: string };
  parent_header?: { msg_id?: string };
  metadata?: Record<string, unknown>;
  content: Record<string, unknown>;
  buffers?: unknown[];
}

const uid = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const asText = (v: unknown): string => (Array.isArray(v) ? v.map((x) => String(x)).join("") : typeof v === "string" ? v : "");

/**
 * One execution's iopub messages (those whose parent is this request) folded into notebook outputs, and whether the
 * kernel has gone idle for it — the end of a run. Pure, so the folding is tested without a server.
 */
export function reduceExecution(messages: KernelMessage[], parentId: string): { outputs: NbOutput[]; done: boolean; count?: number } {
  const outputs: NbOutput[] = [];
  let done = false;
  let count: number | undefined;
  for (const m of messages) {
    if (m.parent_header?.msg_id !== parentId) continue;
    const type = m.header.msg_type ?? "";
    const c = m.content ?? {};
    if (m.channel === "iopub" && type === "status" && (c.execution_state === "idle" || c.status === "idle")) done = true;
    else if (m.channel === "iopub" && type === "stream") {
      const name = typeof c.name === "string" ? c.name : "stdout";
      const text = asText(c.text);
      const last = outputs[outputs.length - 1];
      if (last?.output_type === "stream" && last.name === name) last.text = `${asText(last.text)}${text}`;
      else outputs.push({ output_type: "stream", name, text });
    } else if (m.channel === "iopub" && (type === "execute_result" || type === "display_data")) {
      outputs.push({
        output_type: type === "execute_result" ? "execute_result" : "display_data",
        data: (c.data && typeof c.data === "object" ? c.data : {}) as Record<string, unknown>,
        ...(c.metadata && typeof c.metadata === "object" ? { metadata: c.metadata as Record<string, unknown> } : {}),
        ...(type === "execute_result" && typeof c.execution_count === "number" ? { execution_count: c.execution_count } : {}),
      });
      if (typeof c.execution_count === "number") count = c.execution_count;
    } else if (m.channel === "iopub" && type === "error") {
      outputs.push({ output_type: "error", ename: String(c.ename ?? "Error"), evalue: String(c.evalue ?? ""), traceback: Array.isArray(c.traceback) ? c.traceback.map(String) : [] });
    } else if (m.channel === "iopub" && type === "clear_output") {
      if (!c.wait) outputs.length = 0;
    } else if (m.channel === "shell" && type === "execute_reply" && typeof c.execution_count === "number") {
      count = c.execution_count;
    }
  }
  return { outputs, done, ...(count !== undefined ? { count } : {}) };
}

export interface ExecResult {
  outputs: NbOutput[];
  count?: number;
}

export class JupyterClient {
  readonly base: string;
  constructor(
    url: string,
    private token: string,
  ) {
    this.base = url.replace(/\/+$/, "");
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(`${this.base}${path}`, {
      ...init,
      headers: { accept: "application/json", ...(this.token ? { authorization: `token ${this.token}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) },
    });
    if (!r.ok) {
      const text = (await r.text().catch(() => "")).slice(0, 300);
      throw new Error(`Jupyter answered ${r.status}${text ? `: ${text}` : ""}`);
    }
    return r.json() as Promise<T>;
  }

  /** Whether a Jupyter server answers here at all. */
  async ping(): Promise<boolean> {
    try {
      await this.json("/api/status");
      return true;
    } catch {
      return false;
    }
  }

  async kernelspecs(): Promise<{ default: string; specs: KernelSpecInfo[] }> {
    const r = await this.json<{ default?: string; kernelspecs?: Record<string, { spec?: { display_name?: string; language?: string }; name?: string }> }>("/api/kernelspecs");
    const specs = Object.entries(r.kernelspecs ?? {}).map(([name, k]) => ({
      name,
      displayName: k.spec?.display_name ?? k.name ?? name,
      ...(k.spec?.language ? { language: k.spec.language } : {}),
    }));
    return { default: r.default ?? specs[0]?.name ?? "python3", specs };
  }

  async createSession(path: string, name: string, kernelName: string): Promise<{ sessionId: string; kernelId: string; kernelName: string }> {
    const s = await this.json<{ id: string; kernel: { id: string; name?: string } }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ path, name, type: "notebook", kernel: { name: kernelName } }),
    });
    return { sessionId: s.id, kernelId: s.kernel.id, kernelName: s.kernel.name ?? kernelName };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.json(`/api/sessions/${sessionId}`, { method: "DELETE" }).catch(() => undefined);
  }

  async restartKernel(kernelId: string): Promise<void> {
    await this.json(`/api/kernels/${kernelId}/restart`, { method: "POST", body: "{}" });
  }

  async interruptKernel(kernelId: string): Promise<void> {
    await this.json(`/api/kernels/${kernelId}/interrupt`, { method: "POST", body: "{}" }).catch(() => undefined);
  }

  connect(kernelId: string): KernelConnection {
    const wsBase = this.base.replace(/^http/, "ws");
    const ws = new WebSocket(`${wsBase}/api/kernels/${kernelId}/channels${this.token ? `?token=${encodeURIComponent(this.token)}` : ""}`);
    return new KernelConnection(ws);
  }
}

export class KernelConnection {
  /** Resolves once the kernel answers its first info request (or a few seconds pass: an idle kernel may already be). */
  readonly ready: Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(m: KernelMessage) => void>();
  private closed = false;

  constructor(private ws: WebSocket) {
    let resolveReady: () => void = () => {};
    this.ready = new Promise<void>((r) => (resolveReady = r));
    const timer = setTimeout(resolveReady, 8_000);
    ws.onmessage = (ev) => {
      let m: KernelMessage;
      try {
        m = JSON.parse(String(ev.data)) as KernelMessage;
      } catch {
        return;
      }
      for (const fn of this.listeners) fn(m);
      if (m.channel === "iopub" && m.header.msg_type === "status" && (m.content?.execution_state === "idle" || m.content?.status === "idle")) {
        clearTimeout(timer);
        resolveReady();
      }
    };
    ws.onopen = () => {
      this.send("kernel_info_request", {});
    };
    ws.onerror = () => {
      clearTimeout(timer);
      resolveReady();
    };
  }

  private send(msgType: string, content: Record<string, unknown>, parentId = ""): string {
    const msgId = uid();
    const msg: KernelMessage = {
      channel: msgType === "execute_request" ? "shell" : "shell",
      header: { msg_id: msgId, msg_type: msgType, username: "acode", session: uid(), date: new Date().toISOString() },
      parent_header: parentId ? { msg_id: parentId } : {},
      metadata: {},
      content,
    };
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    return msgId;
  }

  /** Run one cell's code; resolves with its outputs and execution count when the kernel goes idle for it. */
  execute(code: string): Promise<ExecResult> {
    const run = this.chain.then(async () => {
      await this.ready;
      const messages: KernelMessage[] = [];
      const parentId = uid();
      const done = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.listeners.delete(onMsg);
          resolve();
        }, 10 * 60_000);
        const onMsg = (m: KernelMessage) => {
          messages.push(m);
          if (reduceExecution(messages, parentId).done) {
            clearTimeout(timer);
            this.listeners.delete(onMsg);
            resolve();
          }
        };
        this.listeners.add(onMsg);
      });
      const msg: KernelMessage = {
        channel: "shell",
        header: { msg_id: parentId, msg_type: "execute_request", username: "acode", session: uid(), date: new Date().toISOString() },
        parent_header: {},
        metadata: {},
        content: { code, silent: false, store_history: true, user_expressions: {}, allow_stdin: false, stop_on_error: true },
      };
      if (this.ws.readyState !== WebSocket.OPEN) throw new Error("The kernel connection is closed.");
      this.ws.send(JSON.stringify(msg));
      await done;
      const { outputs, count } = reduceExecution(messages, parentId);
      return { outputs, ...(count !== undefined ? { count } : {}) };
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      /* already gone */
    }
    this.listeners.clear();
  }
}

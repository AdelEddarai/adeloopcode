import { useCallback, useEffect, useState } from "react";
import type { PreviewInfo } from "../runner/preview.js";
import { api } from "./api.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";

/**
 * The Preview's hooks and the server list, apart from its drawing (Preview.tsx, loaded with the first browser shown): the
 * session screen, Tasks and the Environment read these without the browser panel's code (bundle budget, client-bundle.test.ts).
 */

/** A server on this machine, as the Local servers menu lists it. */
export interface LocalServer {
  url: string;
  /** What runs it: "npm run dev". */
  command: string;
  ready: boolean;
  /** The project's own preview, as opposed to something the agent left running. */
  preview: boolean;
  /** Running on this computer but not in this project. */
  elsewhere?: boolean;
  /** How it is stopped: the preview's own stop, the background task Friday started, or whatever listens on the port. */
  stop?: { task: string } | { port: number };
}

/**
 * The servers Friday can see running for this folder: the preview's own, and each command the agent left running in the
 * background that printed a local address. One per port, the preview's first.
 * ponytail: only servers Friday started or saw start; one started in a terminal outside Friday needs the runner to list ports.
 */
export function localServers(info: PreviewInfo | null, tasks: { id?: string; command: string; running: boolean; log: string[] }[], found: FoundServer[] = []): LocalServer[] {
  const out: LocalServer[] = [];
  const seen = new Set<string>();
  const add = (s: LocalServer) => {
    const port = new URL(s.url).port || "80";
    if (seen.has(port)) return;
    seen.add(port);
    out.push(s);
  };
  if (info) add({ url: info.url, command: info.command, ready: info.ready, preview: true });
  for (const t of tasks) {
    if (!t.running) continue;
    const said = t.log.join("\n").match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?\/?/gi)?.at(-1);
    if (said) add({ url: said.replace("0.0.0.0", "localhost").replace(/\/$/, ""), command: t.command, ready: true, preview: false, ...(t.id ? { stop: { task: t.id } } : {}) });
  }
  // Then what the computer says is listening, whoever started it: an agent's own shell, a terminal, an agent's copy of the folder.
  for (const f of found) add({ url: f.url, command: f.command, ready: true, preview: false, stop: { port: f.port }, ...(f.here ? {} : { elsewhere: true }) });
  return out;
}

/** A web server the runner found listening on this computer (runner/ports.ts). */
export interface FoundServer {
  port: number;
  url: string;
  pid: number;
  command: string;
  cwd: string | null;
  /** In this project: its folder, a folder inside it, or an agent's copy of it. Otherwise another dev server on the computer. */
  here: boolean;
}

/**
 * Every web server running for `cwd`'s project, found by the runner from the computer's open ports, polled while shown. An
 * older Friday app doesn't know how to look, and says nothing: the list then has what Friday started, as before.
 */
export function useLocalServers(identity: Identity, cwd: string | null, every = 5000): FoundServer[] {
  const [servers, setServers] = useState<FoundServer[]>([]);
  useEffect(() => {
    if (!cwd) return setServers([]);
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const round = async () => {
      if (!document.hidden) {
        try {
          const r = await hostApi<{ servers?: FoundServer[] }>(identity, `/api/runner/servers.list?cwd=${encodeURIComponent(cwd)}`);
          if (live) setServers(same(r.servers ?? []));
        } catch {
          // Too old to know, or away: what Friday started still lists.
        }
      }
      if (live) t = setTimeout(() => void round(), every);
    };
    void round();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [identity, cwd, every]);
  return servers;
}

/** A poll's answer is usually the last one again: keep the old object then, so nothing that depends on it draws again for nothing. */
export const same =
  <T,>(next: T) =>
  (prev: T): T =>
    JSON.stringify(prev) === JSON.stringify(next) ? prev : next;


/**
 * The dev server for this session's folder, kept up to date.
 *
 * For the Tasks list, which shows it beside everything else that is running.
 * Quiet when there is no folder to ask about, and when nothing has been
 * started: the answer is then null and nothing is drawn.
 */
/** How often a quiet machine is asked about its dev server and background tasks: nothing starting, nothing running. */
const IDLE_POLL_MS = 15_000;

export function usePreviewInfo(identity: Identity, cwd: string | null, sid: string | null | undefined, every = 2000): PreviewInfo | null {
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  useEffect(() => {
    const here = !cwd && !!sid;
    if (!cwd && !here) return;
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(t);
      let busy = true;
      try {
        const r = here
          ? await api<{ preview: PreviewInfo | null }>(identity, `/api/sessions/${sid}/preview.status`)
          : await hostApi<{ preview: PreviewInfo | null }>(identity, `/api/runner/preview.status?cwd=${encodeURIComponent(cwd ?? "")}`);
        if (live) setInfo(same(r.preview));
        busy = !!r.preview && !r.preview.ready;
      } catch {
        // Asking again in a moment is the whole plan.
      }
      // Often while a server is coming up; once it is up, or there is none, now and then: each look is a round trip through
      // the hosted server to this computer, and an open session asked every few seconds all day. Not while the window is
      // hidden; it asks again when it is shown (below).
      if (live) t = setTimeout(() => !document.hidden && void look(), busy ? every : IDLE_POLL_MS);
    };
    void look();
    // Asked at once when the window is shown again, or when something here started or stopped a server.
    const now = () => !document.hidden && void look();
    document.addEventListener("visibilitychange", now);
    window.addEventListener("friday:preview", now);
    window.addEventListener("friday:preview-started", now);
    return () => {
      live = false;
      clearTimeout(t);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("friday:preview", now);
      window.removeEventListener("friday:preview-started", now);
    };
  }, [identity, cwd, sid, every]);
  return info;
}

/** What the agent has left running on the machine, polled the way the dev server is. Empty where there is no machine to ask. */
export interface BackgroundTask {
  id: string;
  command: string;
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  running: boolean;
  stopped?: boolean;
  log: string[];
}

export function useBackgroundTasks(identity: Identity, cwd: string | null, every = 3000): { tasks: BackgroundTask[]; stop: (id: string) => Promise<void> } {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const look = useCallback(async () => {
    if (!cwd) return;
    try {
      const r = await hostApi<{ tasks: BackgroundTask[] }>(identity, `/api/runner/background.list?cwd=${encodeURIComponent(cwd)}`);
      setTasks(same(r.tasks ?? []));
      return (r.tasks ?? []).some((x) => x.running);
    } catch {
      // A machine that is too old to know, or away: nothing to show, and the next look tries again.
      return false;
    }
  }, [identity, cwd]);
  useEffect(() => {
    if (!cwd) return setTasks([]);
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    // Often while one is running, now and then when none is (see usePreviewInfo); a hidden window only waits.
    const round = async () => {
      const running = document.hidden ? false : await look();
      if (live) t = setTimeout(() => void round(), running ? every : IDLE_POLL_MS);
    };
    void round();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [cwd, every, look]);
  const stop = useCallback(
    async (id: string) => {
      if (!cwd) return;
      try {
        await hostApi(identity, "/api/runner/background.stop", { method: "POST", body: JSON.stringify({ cwd, id }) });
      } finally {
        await look();
      }
    },
    [identity, cwd, look],
  );
  return { tasks, stop };
}


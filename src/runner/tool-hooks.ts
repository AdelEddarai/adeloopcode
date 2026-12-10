/**
 * A coding tool's own hooks, telling Friday what it is doing while it runs in its own screen (the terminal view, terminal-line.ts):
 * working, and on which step; waiting on the person; or ready for the next message. In that screen nothing goes through Friday's
 * stream, so the lane read as idle while the tool worked, and as working while it waited for an answer. After Orca, which reads
 * every agent's state from its hooks (stablyai/orca src/main/agent-hooks; Arun, 2026-11-30: "build the hooks").
 *
 * Claude Code takes them as settings (`--settings`, merged with the person's own, so their hooks still run); Codex as its notify
 * program, told when a turn ends. Each runs friday-hook.mjs (friday-mcp.ts HOOK_SHIM), which posts the event to this runner and
 * exits at once: it never answers for the tool, blocks it or changes what it does.
 */

/** What the lane is doing in its own screen, as its hooks say. */
export type LiveState = "working" | "waiting" | "ready";

export interface HookTarget {
  /** The Node that runs the hook script: a real one only (see hookNode). */
  node: string;
  /** friday-hook.mjs. */
  script: string;
  /** The file holding this runner's address, readable only by this person (friday-mcp.ts urlFile). */
  urlFile: string;
  /** Claude Code's settings (claudeHookSettings), written beside it: the line typed into the terminal stays one a person can read. */
  settingsFile?: string;
}

/** A word to the shell a hook runs in: double-quoted, which bash, zsh and cmd all read as one word. */
const word = (s: string) => JSON.stringify(s);

/** The Claude Code events listened to, and the word each is posted as. */
const CLAUDE_EVENTS: [event: string, as: string, matcher?: string][] = [
  ["UserPromptSubmit", "prompt"],
  ["PreToolUse", "tool", "*"],
  ["Notification", "notify"],
  ["Stop", "stop"],
];

/** Claude Code's `--settings` value: hooks only, each a command that posts the event and exits. */
export function claudeHookSettings(t: HookTarget): string {
  const hooks: Record<string, unknown[]> = {};
  for (const [event, as, matcher] of CLAUDE_EVENTS) {
    hooks[event] = [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: `${word(t.node)} ${word(t.script)} ${word(t.urlFile)} ${as}`, timeout: 5 }] }];
  }
  return JSON.stringify({ hooks });
}

/** Codex's notify program, as a `-c` setting: it is run with the event's JSON as its last argument when a turn ends. */
export function codexNotify(t: HookTarget): string[] {
  return ["-c", `notify=${JSON.stringify([t.node, t.script, t.urlFile, "codex"])}`];
}

/** The arguments that give `tool`'s own screen Friday's hooks, or none for a tool that has no such hooks. */
export function hookArgs(tool: string, t: HookTarget | null): string[] {
  if (!t) return [];
  if (tool === "claude") return ["--settings", t.settingsFile ?? claudeHookSettings(t)];
  if (tool === "codex") return codexNotify(t);
  return [];
}

/**
 * The Node for hooks: a real `node`, never the desktop app's own binary, which runs a script as Node only with ELECTRON_RUN_AS_NODE
 * set, and a hook's command line can't set that on Windows. Without one there are no hooks, and the view says nothing it doesn't know.
 */
export const hookNode = (node: string, appBinary: string, electron: boolean): string | null => (electron && node === appBinary ? null : node);

/** What one hook event says about the lane, or null when it says nothing new. */
export function liveFrom(e: Record<string, unknown>): { state: LiveState; step?: string } | null {
  const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string) : "");
  switch (str("event")) {
    case "prompt":
      return { state: "working" };
    case "tool":
      return { state: "working", ...(str("tool_name") ? { step: str("tool_name").replace(/^mcp__([^_]+)__/, "$1: ").slice(0, 60) } : {}) };
    case "notify": {
      const kind = str("notification_type");
      const text = str("message").toLowerCase();
      if (kind === "permission_prompt" || /permission|approve|allow/.test(text)) return { state: "waiting" };
      if (kind === "idle_prompt" || /waiting for your input/.test(text)) return { state: "ready" };
      return null;
    }
    case "stop":
      return { state: "ready" };
    case "codex":
      return str("type") === "agent-turn-complete" ? { state: "ready" } : null;
    default:
      return null;
  }
}

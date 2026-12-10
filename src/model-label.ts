import { ENGINE_MODEL_INFO, type EngineTool } from "./types.js";

/**
 * A model's name as the model chip writes it (AgentChip.tsx), small enough to load with the session screen; the rest of what the
 * model menu says of a model is in model-meta.ts, which loads with the menu.
 */

/**
 * What a tool's Default runs when it hasn't said (the model menu writes it: "Default → Opus 5.5"): Claude Code's newest Opus on a
 * subscription, Codex's own default. Other tools pick per account, so their Default stays unnamed. What the tool last said it ran
 * (its usage) is used over this where there is one.
 */
const DEFAULT_OF: Partial<Record<EngineTool, string>> = { claude: "opus", codex: "gpt-6.2-sol" };

/** A model id as its label: the tool's own list's, or a name the tool reported ("claude-opus-5-5" → "Opus 5.5"). */
export function modelLabel(tool: EngineTool, id: string): string {
  const hit = (ENGINE_MODEL_INFO[tool] ?? []).find((m) => m.id === id);
  if (hit) return hit.label;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-\d{8})?$/.exec(id);
  if (claude) return `${claude[1]![0]!.toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  return id;
}

/** What Default resolves to for a tool, as a label: what it last said it ran, else its usual default; "" when not known. */
export function defaultLabel(tool: EngineTool | undefined, observed?: string): string {
  if (!tool) return "";
  if (observed) return modelLabel(tool, observed);
  const id = DEFAULT_OF[tool];
  return id ? modelLabel(tool, id) : "";
}

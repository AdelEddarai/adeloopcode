import { modelWords } from "./cost-fall.js";

/**
 * A subagent's model in words for its card (Arun, 2026-12-02: "also show the model that is running as a subagent as well"):
 * "claude-haiku-5-5" -> "Haiku 5.5", an alias as sent off ("haiku") -> "Haiku"; "" for none, a default, or "inherit".
 */
export function subModelWords(m?: string | null): string {
  const id = (m ?? "").trim();
  if (!id || /^(default|auto|inherit)$/i.test(id)) return "";
  if (/^(opus|sonnet|haiku|fable)$/i.test(id)) return id[0]!.toUpperCase() + id.slice(1).toLowerCase();
  return modelWords(id);
}

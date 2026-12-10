/**
 * The crew workflows a reply built or changed with manage_workflow (workflow-tool.ts), by name, in the order first touched: each gets
 * a card under the reply that opens its canvas, where the person watches it land (Arun, 2026-11-30: "show the agents actually working
 * and components appearing real time instead of just code being written"). Read while the turn goes, so the card is there as it
 * builds. Kept tiny: it is in the session screen's bundle; the card itself loads on its own (workflow-embed.tsx).
 */
export function workflowsOfReply(calls: readonly { id: string; name: string; arguments: string }[], failed: (id: string) => boolean): string[] {
  const out: string[] = [];
  for (const c of calls) {
    if (!/(^|__)manage_workflow$/.test(c.name) || failed(c.id)) continue;
    let a: Record<string, unknown> = {};
    try {
      a = JSON.parse(c.arguments || "{}") as Record<string, unknown>;
    } catch {
      continue;
    }
    const act = a.action;
    const name = act === "create" ? a.name : act === "add_step" || act === "update_step" || act === "remove_step" || act === "update" || act === "run" ? a.workflow : undefined;
    if (typeof name === "string" && name.trim() && !out.some((x) => x.toLowerCase() === name.trim().toLowerCase())) out.push(name.trim());
  }
  return out;
}

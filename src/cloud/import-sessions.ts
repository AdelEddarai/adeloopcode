/**
 * Rewriting a linked computer's own session log for the cloud brain
 * (pre-link import): events were written under the desktop's local identity,
 * so id-shaped fields pointing at that identity are re-pointed at the cloud
 * account. Message text is never touched — only id fields (and the display
 * name sitting beside a replaced owner id).
 */
const ID_KEYS = new Set(["id", "ownerId", "hostId", "userId", "memberId", "driverId", "by", "to"]);

export function remapImportedRaws(raws: readonly string[], fromId: string, toId: string, toName: string): string[] {
  return raws.map((raw) => {
    try {
      const ev = JSON.parse(raw) as unknown;
      walk(ev);
      return JSON.stringify(ev);
    } catch {
      return raw;
    }
  });

  function walk(v: unknown): void {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      const val = o[k];
      if (typeof val === "string" && val === fromId && ID_KEYS.has(k)) o[k] = toId;
      else walk(val);
    }
    // The display name beside a just-repointed owner id follows the account's name.
    if (o.ownerId === toId && typeof o.ownerName === "string") o.ownerName = toName;
    // An actor's name follows when its id was repointed (kind marks an actor ref).
    if (o.id === toId && typeof o.kind === "string" && typeof o.name === "string") o.name = toName;
  }
}

/**
 * Filtering the phone's session list by what the person types: title,
 * project and tool names, case-insensitive. Pure and structural so it works
 * on the shell's session rows without importing the component.
 */
export interface SessionChoice {
  title: string;
  project?: string;
  tools?: string[];
}

export function filterSessions<T extends SessionChoice>(list: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...list];
  return list.filter((s) => [s.title, s.project ?? "", ...(s.tools ?? [])].join(" ").toLowerCase().includes(needle));
}

import type { DiveSurvey } from "./deep-dive.js";

/**
 * The repo map (M7 phase 2): the deterministic structure brief an agent gets
 * before it has read a single file — folder shape ranked by recent churn
 * (Aider's repo-map idea, from the dive survey Friday already collects),
 * entry points, and the repo's own docs. No model call, always fresh from
 * the working tree, capped like every other brief section.
 */
export function formatRepoMap(s: DiveSurvey): string {
  const folders = [...s.folders]
    .filter((f) => f.files > 0)
    .sort((a, b) => b.changes - a.changes || b.lines - a.lines)
    .slice(0, 24);
  const lines: string[] = [
    `[Repo map] ${s.files.length}${s.more ? "+" : ""} files · ${s.lines.toLocaleString()} lines · ${s.branch || "detached"} @ ${s.head.slice(0, 7)}${s.remote.github ? ` · ${s.remote.github}` : ""}`,
  ];
  if (folders.length) {
    lines.push("Folders by recent activity (files · lines · commits lately):");
    for (const f of folders) lines.push(`- ${f.path} — ${f.files} files, ${f.lines} lines, ${f.changes} commits`);
  }
  const entryish = s.files
    .filter((f) => /(^|\/)(index|main|app|server|mod)\.[a-z]+$|package\.json$|pyproject\.toml$|Cargo\.toml$|go\.mod$/.test(f))
    .slice(0, 10);
  if (entryish.length) lines.push(`Entry points: ${entryish.join(", ")}`);
  const docs = s.docs.map((d) => d.name).slice(0, 8);
  if (docs.length) lines.push(`Docs in repo: ${docs.join(", ")}`);
  const text = lines.join("\n");
  return text.length > 4000 ? `${text.slice(0, 3999).trimEnd()}…` : text;
}

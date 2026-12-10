/**
 * What a coding tool in Freehand (../freehand.ts) still needs from outside its own folder, and nothing else: the repo's rules as the
 * people wrote them (.friday/rules.md is theirs, not Friday's nudge), and the folders beside its own it may work in when it has no
 * flag for them (Adapter.dirs). Plain facts, no instructions about how to work. It goes the way each tool takes standing
 * instructions of its own: Claude Code's --append-system-prompt, Codex's developer_instructions, and, for a tool with neither
 * (Cursor, Amp, Aider, Pi and the ACP tools), ahead of the first message of a conversation, as its own note always went (notedPrompt).
 * Empty when there is neither, which is the usual case: then the tool is handed nothing but the person's words.
 */
export function freehandNote(rules: readonly string[], dirs: readonly string[], ways = ""): string {
  const parts: string[] = [];
  // How the repo works (repo-ways.ts): its own commands and conventions, read from the repo, plain facts like its rules.
  if (ways) parts.push(ways);
  if (rules.length) parts.push(`.friday/rules.md:\n${rules.map((r) => `- ${r}`).join("\n")}`);
  if (dirs.length) parts.push(`Other folders in this workspace:\n${dirs.map((d) => `- ${d}`).join("\n")}`);
  return parts.join("\n\n");
}

/** The attached files, by where they were saved on this machine: a tool that takes pictures or files as input has them that way too. */
export function freehandFiles(files: readonly string[]): string {
  return files.length ? `\n\nAttached:\n${files.map((f) => `- ${f}`).join("\n")}` : "";
}

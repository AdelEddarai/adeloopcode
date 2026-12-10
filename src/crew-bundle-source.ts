import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { BUNDLE_FILE, BUNDLE_MAX_BYTES } from "./crew-bundle.js";
import { parseRepo, type Fetcher } from "./skill-import.js";
import { openLink, parseLink } from "./drop-link.js";

/**
 * Where a crew file comes from, besides a file picked or text pasted (crew-bundle.ts): a project that keeps its crew in
 * `.friday/friday-crew.json`, on this computer or on GitHub. A team commits its crew once and everyone adds it from the repo.
 *
 * Only reads, and only that one file name (or a .json address given in full), never more than a crew could be. Nothing is added
 * here: the text goes back to Add a crew, which shows it in full first, as any other.
 */

/** Where in a project a crew is looked for, in order. */
export const BUNDLE_PLACES = [`.friday/${BUNDLE_FILE}`, BUNDLE_FILE];

export async function bundleTextFrom(
  where: string,
  fetcher: Fetcher = fetch as never,
): Promise<{ text: string; from: string } | string> {
  const w = where.trim();
  if (!w) return "Paste a share link, a GitHub address or a project folder.";
  // A Friday share link (drop-link.ts): fetched and opened here, its key never leaving this computer.
  if (parseLink(w)) {
    const got = await openLink(w);
    if (typeof got === "string") return got;
    if (got.kind !== "crew")
      return "That link is a handoff, not a crew. Open it with Pick up a handoff (⌘K).";
    return { text: got.text, from: new URL(w).host };
  }
  if (path.isAbsolute(w) || w.startsWith("~"))
    return fromFolder(
      w.startsWith("~") ? path.join(process.env.HOME ?? "", w.slice(1)) : w,
    );
  let r;
  try {
    r = parseRepo(w);
  } catch (e) {
    return (e as Error).message;
  }
  const tries = /\.json$/i.test(r.path)
    ? [r.path]
    : BUNDLE_PLACES.map((p) => (r.path ? `${r.path}/${p}` : p));
  for (const p of tries) {
    const url = `https://raw.githubusercontent.com/${r.owner}/${r.repo}/${encodeURIComponent(r.ref)}/${p.split("/").map(encodeURIComponent).join("/")}`;
    let res;
    try {
      res = await fetcher(url, { signal: AbortSignal.timeout(15_000) });
    } catch {
      return "Couldn't reach GitHub. Check the connection and try again.";
    }
    if (res.status === 404) continue;
    if (!res.ok)
      return `GitHub answered ${res.status}. A private repository can't be read from here; save the file and add it instead.`;
    const text = await res.text();
    if (text.length > BUNDLE_MAX_BYTES)
      return "That file is too big to be a crew.";
    return { text, from: `${r.owner}/${r.repo}/${p}` };
  }
  return `There's no ${BUNDLE_FILE} in ${r.owner}/${r.repo}${r.path ? `/${r.path}` : ""} (looked in ${tries.join(" and ")}).`;
}

async function fromFolder(
  dir: string,
): Promise<{ text: string; from: string } | string> {
  const tries = /\.json$/i.test(dir)
    ? [dir]
    : BUNDLE_PLACES.map((p) => path.join(dir, p));
  for (const f of tries) {
    const s = await stat(f).catch(() => null);
    if (!s?.isFile()) continue;
    if (s.size > BUNDLE_MAX_BYTES) return "That file is too big to be a crew.";
    return { text: await readFile(f, "utf8"), from: f };
  }
  return `There's no ${BUNDLE_FILE} in ${dir} (looked in .friday and the folder itself).`;
}

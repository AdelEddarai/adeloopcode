import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sameFile } from "./focusDiff.js";
import { TreeView, type TreeNode } from "@/components/affect/tree-view";
import type { DiffFile } from "../types.js";
import { Icon } from "./icons.js";

/**
 * The Changes panel's files as a folder tree over one diff (Arun, 2026-12-05: "rework the side panels too to use the affectUI
 * components", mock Q3gqzArAzw9fwjF6SjZtQ8, board Changes). Each changed file sits under its folder with its lines added and taken
 * out and a letter for what happened to it; the one picked shows its diff under the tree, where it is read, commented on and ticked
 * off as before. Everyone's changes in several folders are grouped by folder first, with who changed files there.
 */

const LETTER: Record<DiffFile["status"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };
const keyOf = (f: DiffFile) => `${f.repo ?? ""}\0${f.path}`;
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const repoName = (r: string) => r.replace(/\/+$/, "").split("/").pop() || r;

function meta(f: DiffFile): ReactNode {
  return (
    <span className="chx-meta">
      <span className="diff-add">+{f.additions}</span>
      <span className="diff-del">−{f.deletions}</span>
      <span className={`chx-st ${LETTER[f.status].toLowerCase()}`} title={f.status}>
        {LETTER[f.status]}
      </span>
    </span>
  );
}

const folder = <Icon name="folder" size={14} />;
const folderOpen = <Icon name="folderOpen" size={14} />;

/** A folder's files under it, the folder named by its whole path ("src/backtest"), files at the top first. */
function byFolder(files: DiffFile[], prefix: string): TreeNode[] {
  const dirs = new Map<string, DiffFile[]>();
  for (const f of files) {
    const d = dirOf(f.path);
    dirs.set(d, [...(dirs.get(d) ?? []), f]);
  }
  const leaf = (f: DiffFile): TreeNode => ({ id: keyOf(f), label: base(f.path), meta: meta(f) });
  const top = dirs.get("") ?? [];
  return [
    ...[...dirs.keys()]
      .filter((d) => d)
      .sort()
      .map((d) => ({ id: `${prefix}\0dir\0${d}`, label: d, icon: folder, openIcon: folderOpen, children: dirs.get(d)!.map(leaf) })),
    ...top.map(leaf),
  ];
}

// One agent's changes in several repositories: each its own Commit beside its name, which opens the Git view on that one
// (Arun, 2026-11-30, mock 3; GitPanel.tsx and Workbench.tsx listen for it). Everyone's changes name who changed files there instead.
const commit = (r: string): ReactNode => (
  <button type="button" className="ch-who-name diff-repo-commit" title={`Commit the changes in ${repoName(r) || "this folder"}`} onClick={(ev) => (ev.stopPropagation(), dispatchEvent(new CustomEvent("friday:commit-in", { detail: { dir: r } })))}>
    Commit
  </button>
);

export function ChangedFiles({ files, repoNote, diff }: { files: DiffFile[]; /** Who changed files in each folder, beside its name (Everyone). */ repoNote?: ((repo: string) => ReactNode) | undefined; /** The picked file's diff. */ diff: (f: DiffFile) => ReactNode }) {
  const repos = useMemo(() => [...new Set(files.map((f) => f.repo ?? ""))], [files]);
  const grouped = !!repoNote || repos.length > 1;
  const items = useMemo<TreeNode[]>(
    () =>
      grouped
        ? repos.map((r) => ({ id: `repo\0${r}`, label: repoName(r) || "This folder", icon: folder, openIcon: folderOpen, meta: repoNote ? repoNote(r) : commit(r), children: byFolder(files.filter((f) => (f.repo ?? "") === r), r) }))
        : byFolder(files, ""),
    [files, grouped, repos, repoNote],
  );
  const branches = useMemo(() => {
    const out: string[] = [];
    const walk = (l: TreeNode[]) => l.forEach((n) => n.children && (out.push(n.id), walk(n.children)));
    walk(items);
    return out;
  }, [items]);
  const [open, setOpen] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const byKey = useMemo(() => new Map(files.map((f) => [keyOf(f), f])), [files]);
  const shown = (picked && byKey.get(picked)) || files[0];
  // "Show me that file's diff" (focusDiff.ts) for a file that isn't the one open: it is picked here, and its diff, drawn open,
  // is brought into view. The one already open answers for itself (DiffView).
  const root = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const want = (e as CustomEvent<{ path: string }>).detail?.path;
      if (e.defaultPrevented || !want || !root.current?.closest(".bench-body")) return;
      if (shown && sameFile(want, shown.path)) return;
      const f = files.find((x) => sameFile(want, x.path));
      if (!f) return;
      e.preventDefault();
      setPicked(keyOf(f));
      setReveal(Date.now());
    };
    addEventListener("friday:show-diff", on);
    return () => removeEventListener("friday:show-diff", on);
  }, [files, shown]);
  useEffect(() => {
    if (reveal) root.current?.querySelector(".chx-diff")?.scrollIntoView({ block: "start" });
  }, [reveal]);
  return (
    <div ref={root} className="chx">
      <div className="chx-tree">
        <TreeView
          items={items}
          aria-label="Changed files"
          expanded={open ?? branches}
          onExpandedChange={setOpen}
          selected={shown ? keyOf(shown) : null}
          onSelect={(id) => byKey.has(id) && setPicked(id)}
          guides={false}
        />
      </div>
      {shown && (
        <div className="chx-diff" key={keyOf(shown)}>
          {diff(shown)}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import type { RepoWays, WayKind } from "../repo-ways.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import "./project-hint.css";

/** repo-ways.ts's order and words for the commands a person reads here. */
const SHOWN: [WayKind, string][] = [["test", "Tests"], ["lint", "Lint"], ["types", "Types"], ["build", "Build"], ["run", "Run"]];

/**
 * How the repo works, in the folder menu (FolderMenu.tsx; spec 26 item 3, repo-ways.ts): the commands, commit style, PR template and
 * CODEOWNERS every agent here is told, read from the repo itself. Nothing when nothing was found.
 */
export default function FolderWays({ identity, folder }: { identity: Identity; folder: string }) {
  const [ways, setWays] = useState<RepoWays | null>(null);
  useEffect(() => {
    let live = true;
    void hostApi<{ ways: RepoWays | null }>(identity, `/api/runner/repo.ways?cwd=${encodeURIComponent(folder)}`).then((r) => live && setWays(r.ways), () => {});
    return () => void (live = false);
  }, [folder]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ways) return null;
  const rows = [
    ...SHOWN.filter(([k]) => ways.commands[k]).map(([k, word]) => ({ k: word, v: ways.commands[k]!.command, mono: true })),
    ...(ways.commit.from >= 3 ? [{ k: "Commits", v: ways.commit.conventional ? "Conventional" : ways.commit.prefixed ? "Area prefixes" : ways.commit.ticket ? "Ticket ids" : "Plain", mono: false }] : []),
    ...(ways.template ? [{ k: "PRs", v: "Its template", mono: false }] : []),
    ...(ways.codeowners ? [{ k: "Owners", v: "CODEOWNERS", mono: false }] : []),
  ];
  if (!rows.length) return null;
  return (
    <>
      <p className="fmenu-head" title="Read from the repo itself; every agent here follows it">
        How it works here
      </p>
      {rows.map((w) => (
        <div key={w.k} className="fmenu-way">
          <span>{w.k}</span>
          <span className={w.mono ? "mono" : ""} title={w.v}>
            {w.v}
          </span>
        </div>
      ))}
    </>
  );
}

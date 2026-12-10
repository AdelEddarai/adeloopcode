import { useCallback, useEffect, useState } from "react";
import { PLATE_ICON, PLATE_SHOWN, type PlateRow } from "../plate.js";
import type { EngineMode, EngineTool } from "../types.js";
import type { RepoWays } from "../repo-ways.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { startSession } from "./start-session.js";
import type { Identity } from "./storage.js";
import "./plate.css";

/**
 * What's on my plate, on Home under the box (spec 26 item 2; src/plate.ts decides the rows). Arun, 2026-12-09: "a subtle hint or
 * suggestion we don't want users to be annoyed with us", and Home stays left alone: no feed, no badge, no count to clear. So it is a
 * few quiet rows in the quick start, most pressing first: each a 32px mark, the title over one muted line, one small button that hands
 * it to an agent with the box's coding tool, and × on hover to put it away until it changes. Nothing on the plate: nothing drawn.
 */

const AWAY = "friday.plate.away";
const loadAway = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(AWAY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-300) : [];
  } catch {
    return [];
  }
};
const repoName = (r: string) => r.split("/").pop() || r;
const openSession = (sid: string, invite: string) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid, invite } }));

export function Plate({ identity, tool, mode, onRows }: { identity: Identity; tool: EngineTool | ""; mode: EngineMode; onRows?: (urls: string[]) => void }) {
  const [rows, setRows] = useState<PlateRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<{ id: string; text: string } | null>(null);
  const read = useCallback(
    async (fresh = false) => {
      const got = await hostApi<{ available: boolean; rows: PlateRow[] }>(identity, "/api/runner/plate", { method: "POST", body: JSON.stringify({ away: loadAway(), fresh }) }).catch(() => null);
      setRows(got?.available ? got.rows : []);
    },
    [identity],
  );
  useEffect(() => {
    void read();
    // Looked at again when Friday comes back to the front, never on a timer that redraws Home under the person.
    const back = () => document.visibilityState === "visible" && void read();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [read]);
  useEffect(() => onRows?.((rows ?? []).map((r) => r.url).filter(Boolean)), [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const putAway = (r: PlateRow) => {
    try {
      localStorage.setItem(AWAY, JSON.stringify([...loadAway(), r.id].slice(-300)));
    } catch {}
    setRows((x) => x && x.filter((y) => y.id !== r.id));
  };

  /** One press: the repo here (cloned when it isn't), a copy of its own on the PR's branch or a new one, the task sent, the chat opened. */
  const take = async (r: PlateRow) => {
    if (busy || !tool) return;
    setBusy(r.id);
    setSaid(null);
    try {
      let folder = r.folder ?? "";
      if (!folder) {
        setSaid({ id: r.id, text: `Cloning ${r.repo}…` });
        folder = (await hostApi<{ folder: { path: string } }>(identity, "/api/runner/clone", { method: "POST", body: JSON.stringify({ repo: r.repo }) })).folder.path;
      }
      setSaid({ id: r.id, text: "Starting…" });
      // A copy of its own, so whatever is in the folder now stays as it is: the PR's own branch, or a new one from the main branch.
      let aside: { branch: string; base?: string; fetch?: boolean };
      if ("on" in r.branch) aside = { branch: r.branch.on, fetch: true };
      else {
        const ways = await hostApi<{ ways: RepoWays | null }>(identity, `/api/runner/repo.ways?cwd=${encodeURIComponent(folder)}`).catch(() => null);
        const main = ways?.ways?.defaultBranch;
        aside = main ? { branch: r.branch.new, base: `origin/${main}`, fetch: true } : { branch: r.branch.new, base: "HEAD" };
      }
      const title = r.kind === "review" ? `Review #${r.url.split("/").pop()} ${r.title}` : r.title;
      const s = await startSession(identity, { path: folder, tool, text: r.ask, aside, title, mode: r.mode ?? mode });
      setSaid(null);
      putAway(r);
      openSession(s.sid, s.invite);
    } catch (e) {
      setSaid({ id: r.id, text: (e as Error).message || "It didn't start." });
    } finally {
      setBusy("");
    }
  };

  if (!rows?.length) return null;
  const shown = more ? rows : rows.slice(0, PLATE_SHOWN);
  const left = rows.length - shown.length;
  return (
    <section className="plate" aria-label="On your plate">
      <div className="plate-h">On your plate</div>
      <ul className="plate-list">
        {shown.map((r) => (
          <li key={r.id} className="plate-row" data-kind={r.kind}>
            <span className="plate-ic" aria-hidden="true">
              <Icon name={PLATE_ICON[r.kind]} size={15} />
            </span>
            <span className="plate-tt">
              <a className="plate-title" href={r.url} target="_blank" rel="noreferrer" title={r.title}>
                {r.title}
              </a>
              <span className="plate-line">{said?.id === r.id ? said.text : [repoName(r.repo), r.sub].filter(Boolean).join(" · ")}</span>
            </span>
            <button type="button" className="plate-go" disabled={!!busy || !tool} title={!tool ? "Pick a coding tool in the box first" : r.mode === "plan" ? "An agent reads it and drafts comments for you; nothing is posted" : "An agent takes it, in a copy of its own"} onClick={() => void take(r)}>
              {busy === r.id ? "Starting…" : r.action}
            </button>
            <button type="button" className="plate-x" aria-label={`Put away: ${r.title}`} title="Put away" onClick={() => putAway(r)}>
              <Icon name="x" size={11} />
            </button>
          </li>
        ))}
      </ul>
      {left > 0 && (
        <button type="button" className="plate-more" onClick={() => setMore(true)}>
          {left} more
        </button>
      )}
    </section>
  );
}

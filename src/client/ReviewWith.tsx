/**
 * Pick who reviews (Arun, 2026-12-02: "also be able to select the tool for review and not just codex...."), right where the review is:
 * on the evidence card's review row and in the check panel. Lists every coding tool installed and signed in here but the one that did
 * the work, each with its mark. Before the run's review has begun, the one picked reviews it; once it is done, picking one reviews the
 * run again with that tool (the review stage alone, read only as ever, real issues going back to the agent). Not offered while a
 * review is under way. ReviewerSetting is Settings' "Who reviews", at the top of the panel.
 */
import { useEffect, useState } from "react";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import type { VerdictBody } from "../verdict.js";
import { EngineMark } from "./BrandMarks.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { PROOF_CLIPS_DEFAULT, reviewersHere, reviewWith, setProofClips, useProofClips } from "./proof-clips.js";
import type { Identity } from "./storage.js";

/** The list, asked for once a minute per lane however many cards show it. */
const lists = new Map<string, { at: number; p: Promise<EngineTool[]> }>();
function useReviewers(sid: string, invite: string, lane: string): EngineTool[] | null {
  const key = `${sid}:${lane}`;
  const [tools, setTools] = useState<EngineTool[] | null>(null);
  useEffect(() => {
    let on = true;
    const had = lists.get(key);
    const p = had && Date.now() - had.at < 60_000 ? had.p : reviewersHere(sid, invite, lane).then((r) => r.tools, () => []);
    if (p !== had?.p) lists.set(key, { at: Date.now(), p });
    void p.then((t) => on && setTools(t));
    return () => void (on = false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return tools;
}

export function ReviewWith({ sid, invite, lane, v, onError }: { sid: string; invite: string; lane: string; v: VerdictBody; onError?: (msg: string) => void }) {
  const tools = useReviewers(sid, invite, lane);
  const [picked, setPicked] = useState<EngineTool | null>(null);
  const stage = v.stages.find((s) => s.key === "review");
  // Under way: nothing to pick until it is done. Checked with its review already in: the next pick is for the review again.
  if (stage?.state === "running" || (v.phase === "checking" && stage)) return null;
  // No other tool here: nothing to pick, so nothing shown (an empty menu read as broken).
  if (tools !== null && !tools.length) return null;
  const before = v.phase === "checking";
  const current = before ? picked : (v.review?.tool ?? null);
  const go = (t: EngineTool) =>
    void reviewWith(sid, invite, lane, v.run, t).then(
      () => setPicked(t),
      (e: Error) => onError?.(e.message),
    );
  return (
    <span className="rvw" onClick={(e) => e.stopPropagation()}>
      <MenuButton
        label={before ? "Who reviews this run" : "Review with another tool"}
        text={before ? (picked ? `Reviewer: ${ENGINE_NAMES[picked]}` : "Pick a reviewer") : v.review?.verdict ? "Review with" : "Get a review"}
        {...(before && picked ? { mark: <EngineMark tool={picked} size={13} /> } : {})}
        className="rvw-pill"
        compact
        maxHeight={320}
        items={(): MenuItem[] =>
          tools === null
            ? [{ label: "Finding the tools here…", disabled: true, onSelect: () => {} }]
            : tools.length
              ? [{ heading: before ? "Review this run with" : "Review it again with" }, ...tools.map((t) => ({ label: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={14} />, checked: t === current, onSelect: () => go(t) }))]
              : [{ label: "No other coding tool to review here", sub: "Install or sign in to another one", disabled: true, onSelect: () => {} }]
        }
      />
    </span>
  );
}

/** The card's "Who reviews it" row while a run is still being checked: only when there is another tool to pick. */
export function ReviewWithRow({ sid, invite, lane, v, onError, mark }: { sid: string; invite: string; lane: string; v: VerdictBody; onError?: (msg: string) => void; mark: React.ReactNode }) {
  const tools = useReviewers(sid, invite, lane);
  if (!tools?.length) return null;
  return (
    <li className="vf-row dim">
      {mark}
      <span className="vf-what vf-pickrow">
        {v.phase === "checking" ? "Who reviews it" : "Not reviewed"} <ReviewWith sid={sid} invite={invite} lane={lane} v={v} {...(onError ? { onError } : {})} />
      </span>
    </li>
  );
}

/** Settings' "Who reviews", as a quick picker: Auto, Off, or always one tool. */
export function ReviewerSetting({ identity, sid, invite, lane, onError }: { identity: Identity; sid: string; invite: string; lane: string; onError?: (msg: string) => void }) {
  const p = useProofClips(identity) ?? PROOF_CLIPS_DEFAULT;
  const tools = useReviewers(sid, invite, lane);
  const choice = p.review;
  const put = (review: string) => void setProofClips(identity, { review }).catch((e: Error) => onError?.(e.message || "That didn't save."));
  const named = choice !== "auto" && choice !== "off" ? (choice as EngineTool) : null;
  const list = [...new Set([...(tools ?? []), ...(named ? [named] : [])])];
  return (
    <span className="rvw rvw-set">
      <span className="rvw-k">Reviewer</span>
      <MenuButton
        label="Who reviews"
        text={choice === "auto" ? "Auto" : choice === "off" ? "Off" : (ENGINE_NAMES[choice as EngineTool] ?? choice)}
        {...(named ? { mark: <EngineMark tool={named} size={13} /> } : {})}
        className="rvw-pill"
        compact
        maxHeight={340}
        items={(): MenuItem[] => [
          { label: "Auto", sub: "Another tool than the author's", checked: choice === "auto", onSelect: () => put("auto") },
          { label: "Off", checked: choice === "off", onSelect: () => put("off") },
          list.length > 0 && { heading: "Always this tool" },
          ...list.map((t) => ({ label: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={14} />, checked: choice === t, onSelect: () => put(t) })),
        ]}
      />
    </span>
  );
}

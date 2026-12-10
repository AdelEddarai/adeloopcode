/**
 * The Check panel (verdict.ts; the check-panel v2 mocks, Arun, 2026-12-06: "Yes, build it"): one run's check (CheckPanel.tsx), or the
 * session's Checks list (CheckList.tsx). Opened from a run's check line, it shows that check with All checks to go back; opened from
 * the panel menu's Checks, the list. A run checked after the panel was opened on its lane (the try a send-back made) is followed and
 * shown in its place as it lands (followRun), live.
 */
import { useMemo } from "react";
import type { SessionEvent } from "../types.js";
import type { SessionState } from "../session/projection.js";
import { followRun, verdictOf, type VerdictBody, type VerifyCheck } from "../verdict.js";
import { placeOf } from "../check-list.js";
import { failuresOfCheck, verdictLine } from "./EvidenceCard.js";
import { pickVerify, useVerify } from "./verify-open.js";
import { useMinuteTick } from "./check-out.js";
import { CheckBody, type Pick, type Steer } from "./CheckPanel.js";
import { CheckList, useSessionChecks } from "./CheckList.js";
import "./check-panel.css";

export type { Pick, Steer };

/** The card's own line (EvidenceCard verdictLine), the stage under way picked as the card picks it: the two never disagree. */
export const panelVerdict = (v: VerdictBody) => verdictLine(v, v.stages.find((s) => s.state === "running" && s.key !== "claims" && s.key !== "scope"));

/** "24 pass, 2 fail", "passes", "couldn't run": a check's counts in short. */
export function rowCounts(c: VerifyCheck): string {
  if (!c.ran) return c.unsure ? "not proven" : "couldn't run";
  if (c.kind !== "tests") return c.ok ? "passes" : "fails";
  const failed = c.ok ? 0 : c.failed || failuresOfCheck(c).length || c.failing?.length || 0;
  const parts = [c.passed !== undefined && `${c.passed} pass`, failed > 0 && `${failed} fail`].filter(Boolean);
  return parts.length ? parts.join(", ") : c.ok ? "pass" : "fail";
}

export function VerifyPane({ sid, state, events, steer, pick, invite, onTab }: { sid: string; state: SessionState; events: readonly SessionEvent[]; steer?: Steer | undefined; pick?: Pick | undefined; invite?: string | undefined; onTab?: ((tab: string) => void) | undefined }) {
  const open = useVerify(sid);
  const rows = useSessionChecks(state, events);
  const mark = useMemo(() => events.at(-1)?.seq ?? 0, [open?.lane, open?.run, open?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = open && open.view !== "list" ? followRun(events, open.lane, open.run, mark) : 0;
  const live = useMemo(() => (open && open.view !== "list" ? verdictOf(events, open.lane, run) : null), [events, open?.lane, run, open?.view]); // eslint-disable-line react-hooks/exhaustive-deps
  // A check under way is read again each minute too: one cut short (Friday restarted mid-check) turns to stopped, not Checking for good.
  const tick = useMinuteTick(live?.phase === "checking");
  const v = useMemo(() => (tick && live?.phase === "checking" && open && open.view !== "list" ? verdictOf(events, open.lane, run) : live), [tick, live]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open || !v) return <CheckList state={state} events={events} onOpen={(r) => pickVerify(sid, { lane: r.lane, run: r.run })} />;
  const place = placeOf(rows, open.lane, run);
  return (
    <CheckBody
      key={`${open.lane}:${run}:${open.stage ?? ""}:${open.at ?? 0}`}
      v={v}
      lane={open.lane}
      first={run === open.run ? (open.stage ?? null) : null}
      sid={sid}
      state={state}
      events={events}
      steer={steer}
      pick={pick}
      invite={invite ?? pick?.invite}
      onTab={onTab}
      onOpenRun={(r) => pickVerify(sid, { lane: open.lane, run: r })}
      back={{ count: rows.length, place: place && place.of > 1 ? `${place.n} of ${place.of}` : null, go: () => pickVerify(sid, { lane: open.lane, run: 0, view: "list" }) }}
    />
  );
}

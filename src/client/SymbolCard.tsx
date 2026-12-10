/** The card SymbolPop.tsx opens: where a name is defined and used, its rows opening the file at that line (loaded when first asked). */
import { useEffect, useRef, useState } from "react";
import { MAIN_LANE } from "../types.js";
import type { SymbolHit, SymbolHits } from "../symbols.js";
import type { Asked } from "./SymbolPop.js";
import { useDismiss } from "./ui.js";

export default function SymbolPop({ sid, invite, lane, asked, onClose }: { sid: string; invite: string; lane?: string | undefined; asked: Asked; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  const [hits, setHits] = useState<SymbolHits | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<"defs" | "uses">("defs");
  useEffect(() => {
    let gone = false;
    const q = new URLSearchParams({ op: "symbol", name: asked.name, path: asked.from, invite, ...(lane && lane !== MAIN_LANE ? { lane } : {}) });
    void fetch(`/api/sessions/${encodeURIComponent(sid)}/repo?${q}`, { credentials: "same-origin" })
      .then((r) => r.json() as Promise<{ output?: string; error?: string }>)
      .then((r) => {
        if (gone) return;
        const out = JSON.parse(r.output ?? "{}") as SymbolHits & { error?: string };
        if (r.error || out.error) return setErr(r.error ?? out.error ?? "");
        setHits(out);
        // Straight to the uses when there's no definition to show (a name from a package, say).
        if (!out.defs?.length && out.uses?.length) setTab("uses");
      })
      .catch(() => !gone && setErr("Couldn't search the folder. Try again."));
    return () => void (gone = true);
  }, [sid, invite, lane, asked.name, asked.from]);
  const open = (h: SymbolHit) => {
    window.dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: h.path, line: h.line, ...(lane && lane !== MAIN_LANE ? { lane } : {}) }, cancelable: true }));
    onClose();
  };
  const list = hits ? (tab === "defs" ? hits.defs : hits.uses) : [];
  // Kept on screen: below the name, or above it near the bottom, and never past the right edge.
  const left = Math.max(8, Math.min(asked.x - 24, innerWidth - 436));
  const below = asked.y + 12 + 320 < innerHeight;
  return (
    <div ref={ref} className="sym-pop" role="dialog" aria-label={`Where ${asked.name} is defined and used`} style={{ left, ...(below ? { top: asked.y + 12 } : { bottom: innerHeight - asked.y + 12 }) }}>
      <div className="sym-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "defs"} className={tab === "defs" ? "on" : ""} onClick={() => setTab("defs")}>
          Definition{hits && hits.defs.length > 1 ? ` · ${hits.defs.length}` : ""}
        </button>
        <button type="button" role="tab" aria-selected={tab === "uses"} className={tab === "uses" ? "on" : ""} onClick={() => setTab("uses")}>
          Uses{hits ? ` · ${hits.uses.length}${hits.more ? "+" : ""}` : ""}
        </button>
        <span className="sym-name">{asked.name}</span>
      </div>
      <div className="sym-list">
        {err ? (
          <p className="sym-empty">{err}</p>
        ) : !hits ? (
          <p className="sym-empty">Looking…</p>
        ) : !list.length ? (
          <p className="sym-empty">{tab === "defs" ? `No definition of ${asked.name} in this folder.` : `No other uses of ${asked.name}.`}</p>
        ) : (
          list.map((h) => (
            <button type="button" key={`${h.path}:${h.line}`} className="sym-hit" onClick={() => open(h)}>
              <span className="sym-where">
                {h.path}:{h.line}
              </span>
              <span className="sym-snip">{h.text.trim()}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

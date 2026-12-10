import { useEffect, useMemo, useState } from "react";
import { CodeIcon, MessageSquareIcon, NetworkIcon } from "lucide-react";
import { layoutGraph, parseGraph, type GraphSpec } from "../../ade.js";
import { pictureSession } from "../picture-url.js";
import { prefillComposer } from "../prefill.js";
import "./ade.css";

/**
 * A code diagram (ADE frame 4; Arun, 2026-12-06): a ```friday-graph fence, or one drawn from a folder's imports (`from: src/checkout`),
 * laid out by Friday rather than Mermaid so each node opens its file. Paths are checked against the session's folder first (a node
 * whose file isn't there says so and opens nothing); a file changed in this session carries a dot.
 */
export function GraphCard({ code, sid = pictureSession.sid, invite = pictureSession.invite, big = false }: { code: string; sid?: string; invite?: string; big?: boolean }) {
  const spec0 = useMemo(() => parseGraph(code), [code]);
  const [spec, setSpec] = useState<GraphSpec | null>(spec0);
  const [facts, setFacts] = useState<{ exists: Set<string>; changed: Set<string> } | null>(null);
  const [view, setView] = useState<"diagram" | "code">("diagram");
  useEffect(() => {
    if (!spec0 || !sid) return;
    let live = true;
    const files = spec0.nodes.map((n) => n.file).filter((f): f is string => !!f);
    void fetch(`/api/sessions/${encodeURIComponent(sid)}/graph?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files, ...(spec0.from ? { from: spec0.from } : {}) }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { exists?: string[]; changed?: string[]; graph?: GraphSpec } | null) => {
        if (!live || !j) return;
        setFacts({ exists: new Set(j.exists ?? []), changed: new Set(j.changed ?? []) });
        if (spec0.from && j.graph && !spec0.nodes.length) setSpec({ ...j.graph, ...(spec0.title ? { title: spec0.title } : {}) });
        else if (spec0.from && j.graph) setSpec({ ...spec0, nodes: [...spec0.nodes, ...j.graph.nodes.filter((n) => !spec0.nodes.some((m) => m.file === n.file))].slice(0, 40), edges: [...spec0.edges, ...j.graph.edges] });
      })
      .catch(() => {});
    return () => void (live = false);
  }, [code, sid, invite]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spec) return <pre className="qsrc">{code}</pre>;
  const lay = layoutGraph(spec, big ? 190 : 168, 54, 54, 18);
  const at = new Map(lay.nodes.map((n) => [n.id, n]));
  const open = (file: string, line?: number) => dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: file, line: line ?? 1 }, cancelable: true }));
  const changedN = facts ? spec.nodes.filter((n) => n.file && facts.changed.has(n.file)).length : 0;
  return (
    <section className="ade cd" aria-label={`Diagram: ${spec.title ?? "the code"}`} data-ade="graph">
      <div className="cd-h">
        <span className="cd-ic"><NetworkIcon className="ai" /></span>
        <span className="cd-t">{spec.title ?? "How it connects"}</span>
        <span className="cd-f drop-narrow">{spec.nodes.length} part{spec.nodes.length === 1 ? "" : "s"}{changedN ? <><i>·</i>{changedN} changed</> : null}</span>
        <span className="cd-a">
          <div className="seg" role="tablist">
            <button type="button" role="tab" aria-checked={view === "diagram"} onClick={() => setView("diagram")}>Diagram</button>
            <button type="button" role="tab" aria-checked={view === "code"} onClick={() => setView("code")}>Code</button>
          </div>
        </span>
      </div>
      {view === "code" ? (
        <pre className="qsrc">{code}</pre>
      ) : (
        <div className="dg" style={{ maxHeight: big ? undefined : 380 }}>
          <div className="dg-in" style={{ width: lay.width, height: lay.height }}>
            <svg className="links" width={lay.width} height={lay.height} aria-hidden="true">
              {spec.edges.map((e, k) => {
                const a = at.get(e.from);
                const b = at.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + a.w;
                const y1 = a.y + a.h / 2;
                const x2 = b.x;
                const y2 = b.y + b.h / 2;
                const back = x2 <= x1;
                const d = back ? `M${a.x + a.w / 2},${a.y + a.h} C${a.x + a.w / 2},${a.y + a.h + 30} ${b.x + b.w / 2},${b.y + b.h + 30} ${b.x + b.w / 2},${b.y + b.h}` : `M${x1},${y1} C${x1 + 28},${y1} ${x2 - 28},${y2} ${x2},${y2}`;
                return (
                  <g key={k}>
                    <path d={d} />
                    {e.label && !back && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 4} textAnchor="middle">{e.label}</text>}
                  </g>
                );
              })}
            </svg>
            {lay.nodes.map((nd) => {
              const missing = !!nd.file && !!facts && !facts.exists.has(nd.file) && !nd.outside;
              const ch = !!nd.file && !!facts?.changed.has(nd.file);
              return (
                <button
                  key={nd.id}
                  type="button"
                  className={`nd${nd.outside ? " ext" : ""}${ch ? " ch" : ""}${missing ? " gone" : ""}`}
                  style={{ left: nd.x, top: nd.y, width: nd.w, height: nd.h }}
                  title={nd.file ? (missing ? `${nd.file} isn't in this folder` : `Open ${nd.file}${nd.symbol ? ` at ${nd.symbol}` : ""}`) : nd.label}
                  onClick={() => nd.file && !missing && !nd.outside && open(nd.file)}
                  onContextMenu={(e) => nd.file && (e.preventDefault(), prefillComposer(`About \`${nd.file}\`${nd.symbol ? ` (${nd.symbol})` : ""} in the diagram: `))}
                >
                  <b>{nd.label}</b>
                  {nd.file ? <span>{nd.file}{nd.symbol ? `#${nd.symbol}` : ""}</span> : nd.outside ? <span>outside the code</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="cd-foot">
        <span className="dg-legend"><span><i />changed this session</span><span>dashed: outside the code</span></span>
        <span className="sp" />
        <span className="mu">Press a part to open its file</span>
        <span hidden><CodeIcon /><MessageSquareIcon /></span>
      </div>
    </section>
  );
}

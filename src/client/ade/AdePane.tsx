import { useEffect, useMemo, useRef, useState } from "react";
import { FileIcon, FlagIcon, GlobeIcon, NetworkIcon, PinIcon, RotateCcwIcon, SearchIcon, SendIcon, SquareTerminalIcon, TableIcon } from "lucide-react";
import {
  callsOf,
  commandOf,
  devServerOf,
  fencesMade,
  isDataCommand,
  isLong,
  isTestCommand,
  logSummary,
  rerunPolicy,
  sendBackText,
  tableIn,
  testCardOf,
  versioned,
  type AdeCall,
  type MadeItem,
} from "../../ade.js";
import type { SessionState } from "../../session/projection.js";
import { MAIN_LANE, type SessionEvent } from "../../types.js";
import { agentNameFor } from "../agent-name.js";
import { showCanvas, type AdeView } from "../canvas-open.js";
import type { Send } from "../useSession.js";
import { DataTableView, LineChart, useWhole } from "./AdeCards.js";
import { madeIn } from "./made.js";
import { GraphCard } from "./GraphCard.js";
import { onPins, pinned, setPinned, shelfPins, toggleShelfPin, type DataPin } from "./ade-pins.js";
import "./ade.css";

/**
 * An ADE card open in the side panel (Arun, 2026-12-06: the panel opens only when a card's Open is pressed): a long output in full with
 * its errors and warnings apart, search and the agent's own read of the cause (frame 9); the pinned data cards, run again on a save
 * when they only read and took under ten seconds, else "Out of date · Re-run" (frame 3); a code diagram large (frame 4); and the
 * session's shelf, everything the agents made, pinned and versioned, a page or diagram editable and sent back (frame 7).
 */
export function AdePane({ sid, invite, view, state, events, send }: { sid: string; invite: string; view: AdeView; state: SessionState; events: SessionEvent[]; send: Send }) {
  if (view.type === "log" || view.type === "test") return <LogView sid={sid} invite={invite} view={view} events={events} />;
  if (view.type === "data") return <PinBoard sid={sid} invite={invite} events={events} state={state} />;
  if (view.type === "graph") {
    const e = events.find((x) => x.seq === view.seq);
    const code = e?.body.type === "agent.message" ? [...e.body.text.matchAll(/```friday-graph\s*\n([\s\S]*?)```/g)][view.at]?.[1] : undefined;
    return <div className="adep"><div className="adep-b" style={{ padding: 12 }}>{code ? <GraphCard code={code} sid={sid} invite={invite} big /> : <div className="adep-empty">That diagram isn't in this session any more.</div>}</div></div>;
  }
  return <Shelf sid={sid} invite={invite} pick={view.pick} state={state} events={events} send={send} />;
}

const n = (x: number) => x.toLocaleString("en-US");
const level = (s: string): "bad" | "warn" | "" => (/✗|✖|\b[A-Z]\w*(?:Error|Exception)\b|\bFAIL\b|\b(error|failed|panic|fatal)\b/i.test(s) && !/\b0 (errors?|failed)\b/i.test(s) ? "bad" : /\bwarn(ing)?\b|deprecat/i.test(s) ? "warn" : "");

function callIn(events: readonly SessionEvent[], lane: string, id: string): { call: AdeCall | null; after: string } {
  const made = events.find((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.toolCalls.some((c) => c.id === id));
  if (!made) return { call: null, after: "" };
  const call = callsOf(events, lane, made.seq, Infinity).find((c) => c.id === id) ?? null;
  // The agent's own read of what it saw: its next words in the lane after the output came back.
  const back = events.find((e) => e.body.type === "tool.result" && e.body.callId === id);
  const said = back ? events.find((e) => e.seq > back.seq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.text.trim()) : undefined;
  const after = said?.body.type === "agent.message" ? said.body.text.replace(/```[\s\S]*?```/g, " ").trim().split(/\n\s*\n/)[0]!.slice(0, 320) : "";
  return { call, after };
}

function LogView({ sid, invite, view, events }: { sid: string; invite: string; view: Extract<AdeView, { type: "log" | "test" }>; events: SessionEvent[] }) {
  const { call, after } = useMemo(() => callIn(events, view.lane, view.call), [events.length, view.call, view.lane]); // eslint-disable-line react-hooks/exhaustive-deps
  const whole = useWhole(sid, invite, call ?? { id: view.call }, !!call);
  const lines = useMemo(() => whole.replace(/\r\n?/g, "\n").split("\n"), [whole]);
  const sum = useMemo(() => logSummary(whole, whole === call?.output ? call?.full : undefined), [whole, call]);
  const [filter, setFilter] = useState<"bad" | "warn" | "all">(view.type === "log" && view.jump === "error" ? "bad" : sum.errorCount ? "bad" : "all");
  const [q, setQ] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const out: { n: number; s: string; lv: string }[] = [];
    let gap = false;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i]!;
      const lv = level(s);
      const keep = filter === "all" ? !ql || s.toLowerCase().includes(ql) : (filter === "bad" ? lv === "bad" : lv === "warn") && (!ql || s.toLowerCase().includes(ql));
      // Each error with the few lines after it (its message and where), so it reads as itself.
      const ctx = filter === "bad" && !ql && i > 0 && [1, 2, 3].some((d) => level(lines[i - d] ?? "") === "bad") && lv !== "bad";
      if (keep || ctx) {
        if (gap && out.length) out.push({ n: -i, s: "", lv: "gap" });
        out.push({ n: i + 1, s, lv });
        gap = false;
      } else gap = true;
      if (out.length > 3000) break;
    }
    return out;
  }, [lines, filter, q]);
  const title = view.type === "log" ? view.title : "Test log";
  return (
    <div className="adep ade">
      <div className="adep-h">
        <SquareTerminalIcon size={14} />
        <b title={call ? commandOf(call) : title}>{title}</b>
        <span className="mu">{n(sum.lines)} lines</span>
        <span className="sp" />
        <div className="seg" role="tablist" aria-label="Which lines">
          <button type="button" role="tab" aria-checked={filter === "bad"} onClick={() => setFilter("bad")}>Errors {n(sum.errorCount)}</button>
          <button type="button" role="tab" aria-checked={filter === "warn"} onClick={() => setFilter("warn")}>Warnings {n(sum.warnCount)}</button>
          <button type="button" role="tab" aria-checked={filter === "all"} onClick={() => setFilter("all")}>All</button>
        </div>
        <label className="srch" style={{ margin: 0, width: 200 }}>
          <SearchIcon />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search the log" />
        </label>
      </div>
      <div className="adep-b" ref={body}>
        {!call ? (
          <div className="adep-empty">That step isn't in this session any more.</div>
        ) : (
          <div className="lgv" role="log" aria-label={`${title}: lines`}>
            {shown.length ? shown.map((r) => (r.lv === "gap" ? <div key={r.n} className="lgl gap"><span className="n">—</span><span className="c" /></div> : <div key={r.n} className={`lgl ${r.lv}`}><span className="n">{n(r.n)}</span><span className="c">{r.s}</span></div>)) : <div className="adep-empty">No lines like that.</div>}
          </div>
        )}
        {after && <div className="cause">{after}</div>}
      </div>
    </div>
  );
}

// ── Pinned data (frame 3) ──────────────────────────────────────────────────────────────────────

function PinBoard({ sid, invite, events, state }: { sid: string; invite: string; events: SessionEvent[]; state: SessionState }) {
  const [pins, setPins] = useState<DataPin[]>(() => pinned(sid));
  useEffect(() => onPins(() => setPins(pinned(sid))), [sid]);
  const [busy, setBusy] = useState<string | null>(null);
  // The latest save: a change set reported after a pin last ran makes it out of date.
  const lastSave = useMemo(() => events.findLast((e) => e.body.type === "agent.diff")?.ts ?? 0, [events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rerun = async (p: DataPin) => {
    setBusy(p.call);
    const r = (await fetch(`/api/sessions/${encodeURIComponent(sid)}/ade?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "rerun", lane: p.lane, call: p.call }) }).then((x) => x.json()).catch(() => null)) as { ok?: boolean; output?: string; ms?: number; error?: string } | null;
    setBusy(null);
    // A run that didn't give a table back (the database moved, the command failed) keeps the last table, and says so.
    const got = r?.ok && tableIn(r.output ?? "") ? r.output! : null;
    const next = pinned(sid).map((x) => (x.call === p.call ? { ...x, ...(got ? { output: got, ms: r!.ms ?? x.ms, failed: undefined } : { failed: (r?.error ?? r?.output ?? "It didn't run.").split("\n").find((l) => l.trim() && !l.startsWith("$")) ?? "It didn't run." }), at: Date.now() } : x));
    setPinned(sid, next);
  };
  // Run again by itself on a save: only a read-only query whose last run took under ten seconds (rerunPolicy).
  useEffect(() => {
    for (const p of pins) if (rerunPolicy(p.command, p.ms) === "auto" && (p.at ?? 0) < lastSave && busy !== p.call) void rerun(p);
  }, [lastSave]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pins.length) return <div className="adep"><div className="adep-empty">Pin a data card in the chat and it's kept here, run again when the code changes.</div></div>;
  return (
    <div className="adep ade">
      <div className="adep-h"><TableIcon size={14} /><b>Pinned data</b><span className="mu">{pins.length} card{pins.length === 1 ? "" : "s"}</span></div>
      <div className="adep-b">
        <div className="stats">
          <div className="stat"><span className="l">Cards</span><span className="v">{pins.length}</span></div>
          <div className="stat"><span className="l">Run again on save</span><span className="v">{pins.filter((p) => rerunPolicy(p.command, p.ms) === "auto").length}</span></div>
          <div className="stat"><span className="l">Out of date</span><span className="v">{pins.filter((p) => (p.at ?? 0) < lastSave && rerunPolicy(p.command, p.ms) !== "auto").length}</span></div>
        </div>
        {pins.map((p) => {
          const { call } = callIn(events, p.lane, p.call);
          const t = tableIn(p.output ?? call?.output ?? "");
          const auto = rerunPolicy(p.command, p.ms) === "auto";
          const stale = (p.at ?? (call?.at ?? 0)) < lastSave;
          return (
            <section key={p.call} className="cd" style={{ margin: "0 12px 12px" }} data-ade="pin">
              <div className="cd-h">
                <span className="cd-ic"><TableIcon className="ai" /></span>
                <span className="cd-t" title={p.command}>{p.title}</span>
                <span className="cd-f">{p.failed ? <span className="rd" title={p.failed}>Didn't run again</span> : auto ? (busy === p.call ? "Running again…" : "Runs again on save") : stale ? "Out of date" : "Up to date"}<i>·</i>{(p.ms / 1000).toFixed(1)}s</span>
                <span className="cd-a">
                  {(!auto || p.failed) && <button type="button" className="ab line" disabled={busy === p.call} onClick={() => void rerun(p)}><RotateCcwIcon />Re-run</button>}
                  <button type="button" className="ib" aria-label="Unpin" title="Unpin" onClick={() => setPinned(sid, pins.filter((x) => x.call !== p.call))}><PinIcon style={{ fill: "currentColor" }} /></button>
                </span>
              </div>
              {t ? <><LineChart t={t} /><DataTableView t={t} /></> : <div className="adep-empty">No table in its last output.</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
  void state;
}

// ── The shelf (frame 7) ────────────────────────────────────────────────────────────────────────

const GROUPS: [string, MadeItem["kind"][]][] = [
  ["Pages", ["page", "preview"]],
  ["Diagrams", ["diagram"]],
  ["Data", ["data"]],
  ["Tests and logs", ["test", "log"]],
  ["Files", ["file", "doc"]],
];
const iconOf = (k: MadeItem["kind"]) => (k === "page" || k === "preview" ? <GlobeIcon size={12} /> : k === "diagram" ? <NetworkIcon size={12} /> : k === "data" ? <TableIcon size={12} /> : k === "test" ? <FlagIcon size={12} /> : k === "log" ? <SquareTerminalIcon size={12} /> : <FileIcon size={12} />);

/** A page an agent wrote, drawn sandboxed: no network but the CDNs fences may use, never Friday's own origin. */
const PAGE_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh; style-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com; img-src data: blob:; font-src data:; connect-src 'none'">`;

function Shelf({ sid, invite, pick, state, events, send }: { sid: string; invite: string; pick?: string | undefined; state: SessionState; events: SessionEvent[]; send: Send }) {
  const items = useMemo(() => madeIn(events), [events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pins, setPins] = useState(() => shelfPins(sid));
  const [sel, setSel] = useState<string | null>(pick ?? items.at(-1)?.id ?? null);
  const item = items.find((x) => x.id === sel || x.versions?.includes(sel ?? "")) ?? items.at(-1) ?? null;
  const [ver, setVer] = useState<string | null>(null);
  const vid = ver && item?.versions?.includes(ver) ? ver : item?.id;
  const src = useMemo(() => {
    if (!item || !vid) return "";
    const [seq, k] = vid.split(":");
    const e = events.find((x) => x.seq === Number(seq));
    return e?.body.type === "agent.message" ? (fencesMade(e.body.text, item.lane, e.seq)[Number(k)]?.source ?? item.source ?? "") : (item.source ?? "");
  }, [item, vid, events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [vid]);
  const [sending, setSending] = useState(false);
  if (!items.length) return <div className="adep"><div className="adep-empty">Nothing made in this session yet. Pages, diagrams, data, test runs and long logs the agents make show up here.</div></div>;
  const sorted = [...items].sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)));
  const editable = !!item && (item.kind === "page" || item.kind === "diagram") && !!src;
  const sendBack = async () => {
    if (!item || draft === null || draft === src) return;
    setSending(true);
    const r = await send({ type: "instruct", text: sendBackText(item, src, draft), ...(item.lane !== MAIN_LANE ? { lane: item.lane } : {}) });
    setSending(false);
    if (r.ok) setDraft(null);
  };
  const jump = (seq: number) => document.querySelector(`[data-seq="${seq}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  return (
    <div className="adep ade">
      <div className="shelf">
        <nav className="sh-l" aria-label="Made in this session">
          {pins.length > 0 && <div className="sh-g">Pinned</div>}
          {GROUPS.map(([g, kinds]) => {
            const list = sorted.filter((x) => kinds.includes(x.kind));
            if (!list.length) return null;
            return (
              <div key={g}>
                <div className="sh-g">{g}</div>
                {list.map((x) => (
                  <button key={x.id} type="button" className="sh-i" aria-current={item?.id === x.id} onClick={() => (setSel(x.id), setVer(null))}>
                    <span className="th">{iconOf(x.kind)}</span>
                    <span className="nm"><b>{x.title}</b><span>{x.versions ? `v${x.versions.length} · ` : ""}{x.facts}</span></span>
                    {pins.includes(x.id) && <span className="pn"><PinIcon size={11} /></span>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        {item && (
          <div className="doc">
            <div className="adep-h">
              <span className="cd-ic">{iconOf(item.kind)}</span>
              <b>{item.title}</b>
              <span className="mu">{agentNameFor(state, item.lane)}</span>
              <span className="sp" />
              {item.versions && (
                <span className="vh" aria-label="Versions">
                  {item.versions.map((v, k) => <button key={v} type="button" aria-current={v === vid} onClick={() => setVer(v)} title={`Version ${k + 1}`}>{k + 1}</button>)}
                </span>
              )}
              <button type="button" className="ib" aria-pressed={pins.includes(item.id)} aria-label={pins.includes(item.id) ? "Unpin" : "Pin"} title={pins.includes(item.id) ? "Unpin" : "Pin"} onClick={() => setPins(toggleShelfPin(sid, item.id))}><PinIcon style={pins.includes(item.id) ? { fill: "currentColor" } : undefined} /></button>
            </div>
            <div className="doc-b">
              {item.kind === "page" && draft === null && <iframe title={item.title} sandbox="allow-scripts" srcDoc={`${PAGE_CSP}${src}`} />}
              {item.kind === "diagram" && item.lang === "friday-graph" && draft === null && <GraphCard code={src} sid={sid} invite={invite} big />}
              {item.kind === "diagram" && item.lang === "svg" && draft === null && <img alt={item.title} style={{ maxWidth: "100%" }} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`} />}
              {editable && (draft !== null || item.lang === "mermaid") && <textarea aria-label={`Edit ${item.title}`} value={draft ?? src} onChange={(e) => setDraft(e.target.value)} />}
              {item.kind === "test" || item.kind === "log" ? (
                <button type="button" className="ab line" onClick={() => showCanvas(sid, { kind: "ade", id: item.id, label: item.kind === "test" ? "Test log" : "Log", view: { type: "log", call: item.id.split(":")[1]!, lane: item.lane, title: item.source ?? item.title } })}><SquareTerminalIcon />Open its output</button>
              ) : null}
              {item.kind === "data" && ((t) => (t ? <><LineChart t={t} /><DataTableView t={t} /></> : null))(tableIn(callIn(events, item.lane, item.id.split(":")[1]!).call?.output ?? ""))}
              {item.kind === "preview" && <iframe title={item.title} src={item.source} sandbox="allow-scripts allow-forms allow-same-origin" />}
              {item.kind === "file" && <button type="button" className="ab line" onClick={() => dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: item.facts }, cancelable: true }))}><FileIcon />Open {item.title}</button>}
            </div>
            <div className="doc-f">
              {editable ? (
                draft !== null && draft !== src ? (
                  <>
                    <span>Not sent yet</span>
                    <span className="sp" />
                    <button type="button" className="ab" onClick={() => setDraft(null)}>Discard</button>
                    <button type="button" className="ab pri" disabled={sending} onClick={() => void sendBack()}><SendIcon />Send to {agentNameFor(state, item.lane)}</button>
                  </>
                ) : (
                  <>
                    <span>Edit it and send it back: the agent takes your version</span>
                    <span className="sp" />
                    {draft === null && <button type="button" className="ab line" onClick={() => setDraft(src)}>Edit</button>}
                  </>
                )
              ) : (
                <>
                  <span>From {agentNameFor(state, item.lane)}'s turn</span>
                  <span className="sp" />
                  <button type="button" className="ab" onClick={() => jump(item.seq)}>Show in the chat</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

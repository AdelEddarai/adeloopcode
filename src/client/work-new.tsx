import { useMemo, useRef, useState } from "react";
import type { SessionState } from "../session/projection.js";
import type { AskLane } from "./Activity.js";
import { makeArtifact } from "./artifacts-client.js";
import { Icon } from "./icons.js";
import { colourOf, nameOf, Who } from "./work-kit.js";

/**
 * New in Work, as a gallery (Arun, 2026-11-30, from the mocks: "i like this and get rid of the templates please"): tabs by kind (All,
 * Docs, Tables, Canvases, Apps) over tiles for each way to start, each drawn as what it makes (a page, an email, slides, a grid, a
 * board, a calendar, a chart, a form, a whiteboard, a flow, an app), blank and ready to type in; a mate asked to make it, below;
 * and a file dropped anywhere on it brought in as the kind it fits.
 */

type Made = { kind: string; title: string; body: string; meta?: Record<string, unknown> };
type Tab = "all" | "doc" | "table" | "canvas" | "app";
/** What a tile's picture draws (.art-start-look.is-…): the kind as it will look, not a template's content. */
type Look = "page" | "mail" | "slides" | "grid" | "board" | "calendar" | "chart" | "board-sketch" | "flow" | "app" | "dash";

const KIND_WORD: Record<Exclude<Tab, "all">, string> = { doc: "Doc", table: "Table", canvas: "Canvas", app: "App" };
const today = () => new Date().toISOString().slice(0, 10);

/** Every way to start, blank: a kind in one of its looks, with just enough in it to type into. */
const STARTS: { id: string; word: string; kind: Exclude<Tab, "all">; look: Look; make: () => Made }[] = [
  { id: "page", word: "Page", kind: "doc", look: "page", make: () => ({ kind: "doc", title: "Untitled doc", body: "# Untitled\n\n" }) },
  { id: "email", word: "Email or post", kind: "doc", look: "mail", make: () => ({ kind: "doc", title: "Untitled email", body: "Hi,\n\n\n\nThanks,\n", meta: { format: "email", email: { channel: "mail" } } }) },
  { id: "slides", word: "Slides", kind: "doc", look: "slides", make: () => ({ kind: "doc", title: "Untitled slides", body: "# Title\n\n---\n\n## \n", meta: { format: "slides" } }) },
  { id: "grid", word: "Grid", kind: "table", look: "grid", make: () => ({ kind: "table", title: "Untitled table", body: "Name,Notes\n,\n" }) },
  { id: "board", word: "Board", kind: "table", look: "board", make: () => ({ kind: "table", title: "Untitled board", body: "Task,Status\n,To do\n", meta: { view: "board", groupBy: "Status" } }) },
  { id: "calendar", word: "Calendar", kind: "table", look: "calendar", make: () => ({ kind: "table", title: "Untitled calendar", body: `What,Date\n,${today()}\n`, meta: { view: "calendar", dateCol: "Date" } }) },
  { id: "chart", word: "Chart", kind: "table", look: "chart", make: () => ({ kind: "table", title: "Untitled chart", body: "Label,Value\n,\n", meta: { view: "chart", chart: { x: "Label", y: ["Value"], type: "bar" } } }) },
  { id: "whiteboard", word: "Whiteboard", kind: "canvas", look: "board-sketch", make: () => ({ kind: "canvas", title: "Untitled canvas", body: '{"items":[],"links":[]}' }) },
  { id: "flow", word: "Flow", kind: "canvas", look: "flow", make: () => ({ kind: "canvas", title: "Untitled flow", body: JSON.stringify({ items: [{ id: "a", type: "step", x: 0, y: 0, text: "Start" }], links: [] }) }) },
  { id: "app", word: "Page or tool", kind: "app", look: "app", make: () => ({ kind: "app", title: "Untitled app", body: APP_BLANK }) },
  { id: "dash", word: "Dashboard", kind: "app", look: "dash", make: () => ({ kind: "app", title: "Untitled dashboard", body: APP_BLANK.replace("<h1>Hello</h1>", "<h1>Dashboard</h1><div class=g><div class=c><small>One</small><b>0</b></div><div class=c><small>Two</small><b>0</b></div><div class=c><small>Three</small><b>0</b></div></div>") }) },
];
const TABS: [Tab, string][] = [["all", "All"], ["doc", "Docs"], ["table", "Tables"], ["canvas", "Canvases"], ["app", "Apps"]];

/** A tile's picture: the kind drawn small, in Work's own surfaces. */
function StartLook({ look }: { look: Look }) {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => <i key={i} />);
  return (
    <span className={`art-start-look is-${look}`} aria-hidden="true">
      {look === "page" || look === "mail" ? (
        <span className="al-sheet">
          {look === "mail" && (
            <span className="al-mail-head">
              <i />
              <i />
            </span>
          )}
          <b />
          {lines(look === "mail" ? 3 : 4)}
        </span>
      ) : look === "slides" ? (
        <span className="al-slide">
          <b />
          <i />
        </span>
      ) : look === "grid" ? (
        <span className="al-sheet al-tight">{lines(6)}</span>
      ) : look === "board" ? (
        <span className="al-cols">
          <span>{lines(3)}</span>
          <span>{lines(2)}</span>
          <span>{lines(1)}</span>
        </span>
      ) : look === "calendar" ? (
        <span className="al-sheet al-cal">{lines(21)}</span>
      ) : look === "chart" ? (
        <span className="al-sheet al-bars">{lines(6)}</span>
      ) : look === "board-sketch" ? (
        <span className="al-notes">{lines(3)}</span>
      ) : look === "flow" ? (
        <span className="al-nodes">
          {lines(3)}
          <svg viewBox="0 0 100 75" preserveAspectRatio="none">
            <path d="M34 24 C44 24 44 38 54 38 M34 52 C44 52 44 38 54 38" />
          </svg>
        </span>
      ) : (
        <span className="al-window">
          <span className="al-bar" />
          <b />
          {look === "dash" ? <span className="al-tiles">{lines(3)}</span> : <em />}
        </span>
      )}
    </span>
  );
}

const APP_BLANK = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:16px/1.5 -apple-system,system-ui,sans-serif;margin:0;padding:40px;color:#111;background:#fafaf9}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.c{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:16px}.c small{display:block;color:#78716c}.c b{font-size:24px}
input{font:inherit;width:80px;padding:4px 8px}
</style>
</head>
<body>
<h1>Hello</h1>
</body>
</html>
`;

export function NewInWork({ sid, invite, state, onBack, onMade }: { sid: string; invite: string; state: SessionState; onBack: () => void; onMade: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>("all");
  const [said, setSaid] = useState("");
  const [over, setOver] = useState(false);
  const [askText, setAskText] = useState("");
  const [who, setWho] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const mates = useMemo(() => state.lanes.map((l) => l.id).filter((l) => l !== "main" && !!nameOf(l, "")), [state.lanes]);
  const target = who ?? mates[0] ?? null;
  // One at a time: a double click makes one, not two.
  const busy = useRef(false);
  const make = async (m: Made) => {
    if (busy.current) return;
    busy.current = true;
    const r = await makeArtifact(sid, invite, m).finally(() => (busy.current = false));
    if (!r.ok) return setSaid(r.error);
    onMade(r.artifact.id);
  };
  const bring = async (f: File) => {
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    const title = f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Imported";
    if (f.size > 380_000) return setSaid("That file is too big to bring in (380 KB at most).");
    const text = await f.text();
    if (ext === "csv") return make({ kind: "table", title, body: text });
    if (ext === "tsv") return make({ kind: "table", title, body: text.split("\n").map((l) => l.split("\t").map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") });
    if (ext === "md" || ext === "markdown" || ext === "txt") return make({ kind: "doc", title, body: text });
    if (ext === "html" || ext === "htm") return make({ kind: "app", title, body: text });
    if (ext === "json" && /"items"\s*:/.test(text)) return make({ kind: "canvas", title, body: text });
    setSaid(`Friday can't read .${ext} files here yet. Bring in a CSV, Markdown, text or HTML file, or ask a mate to turn it into one.`);
  };
  const askMate = () => {
    if (!target || !askText.trim()) return;
    const text = `Make this in Work: ${askText.trim()}`;
    const ask: AskLane = { lane: target, text, sid, reply: (r) => (r.ok ? (setAskText(""), dispatchEvent(new CustomEvent("friday:notice", { detail: `Asked ${nameOf(target)}` })), onBack()) : setSaid(r.error ?? "That didn't send")) };
    dispatchEvent(new CustomEvent("friday:ask-lane", { detail: ask }));
    if (!ask.handled) setSaid("Open the room's chat to ask a mate.");
  };
  const shown = STARTS.filter((x) => tab === "all" || x.kind === tab);
  return (
    <div
      className={`art-view art-new${over ? " is-over" : ""}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) void bring(f);
      }}
    >
      <div className="art-head">
        <button type="button" className="work-back" onClick={onBack} aria-label="Back to Work">
          <Icon name="navBack" size={14} />
        </button>
        <b className="art-new-title">New in Work</b>
        <span className="art-sp" />
        <kbd className="art-kbd">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⇧⌘N" : "Ctrl+Shift+N"}</kbd>
      </div>
      {said && <p className="art-said">{said}</p>}
      <div className="art-new-tabs" role="tablist" aria-label="Kinds">
        {TABS.map(([id, word]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : undefined} onClick={() => setTab(id)}>
            {word}
          </button>
        ))}
        <span className="art-sp" />
        {/* A file brought in as the kind it fits: from here, or dropped anywhere on the gallery. */}
        <button type="button" className="art-new-bring" onClick={() => file.current?.click()}>
          <Icon name="arrowUp" size={13} />
          Bring in a file
        </button>
        <input ref={file} type="file" hidden accept=".csv,.tsv,.md,.markdown,.txt,.html,.htm,.json" onChange={(e) => {
            const f = e.target.files?.[0];
            // Emptied, so the same file can be picked again after it was turned away.
            e.target.value = "";
            if (f) void bring(f);
          }} />
      </div>
      <div className="art-scroll art-new-scroll">
        <div className="art-new-gallery">
          {shown.map((x) => (
            <button key={x.id} type="button" className="art-start" onClick={() => void make(x.make())}>
              <StartLook look={x.look} />
              <span className="art-start-name">
                <b>{x.word}</b>
                {tab === "all" && <span>{KIND_WORD[x.kind]}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
      {mates.length > 0 && (
        <form
          className="art-new-ask"
          onSubmit={(e) => {
            e.preventDefault();
            askMate();
          }}
        >
          <input value={askText} onChange={(e) => setAskText(e.target.value)} placeholder={target ? `Or ask ${nameOf(target)} to make it…` : "Or ask a mate to make it…"} aria-label="What to make" />
          <span className="art-new-faces">
            {mates.slice(0, 4).map((l) => (
              <button key={l} type="button" className={`art-who-pick${target === l ? " on" : ""}`} onClick={() => setWho(l)} style={{ ["--who" as string]: colourOf(l) }} aria-pressed={target === l} aria-label={`Ask ${nameOf(l)}`} data-tip={nameOf(l)}>
                <Who lane={l} size={18} />
              </button>
            ))}
          </span>
          <button type="submit" className="art-ask-send" disabled={!askText.trim()} aria-label="Ask">
            <Icon name="arrowUp" size={13} />
          </button>
        </form>
      )}
      {over && (
        <div className="art-new-drop" aria-hidden="true">
          <Icon name="arrowUp" size={16} />
          Drop to bring it in
        </div>
      )}
    </div>
  );
}

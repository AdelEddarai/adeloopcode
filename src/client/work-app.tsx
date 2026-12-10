import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { draws, landed, visibleWords } from "../live-draft.js";
import { CodeEditor } from "./Editor.js";
import { Icon, type IconName } from "./icons.js";
import { colourOf, copyText, Cursors, download, fileName, homeMate, InFoot, nameOf, Seg, useHeld, useInMore, usePresenceSpots, Who, type KindProps } from "./work-kit.js";
import { PageFrame } from "./WorkPanels.js";

const LiveApp = lazy(() => import("./work-live.js").then((m) => ({ default: m.LiveApp })));

/**
 * An App (Arun, 2026-11-30: landing pages, dashboards and small tools as one kind): its page working beside its code, at a desktop,
 * tablet or phone's width; the code edited where it is, the page following as the person types; an element picked on the page to
 * ask a mate about it. A mate's change shows landing in the page while it writes it, marked in its colour, its scripts held until
 * it is done (work-live.tsx LiveApp; Arun, 2026-11-30: "show the agents actually working and components appearing real time").
 */

type Mode = "preview" | "split" | "code";
type Device = "desktop" | "tablet" | "phone";
const WIDTH: Record<Device, string> = { desktop: "100%", tablet: "768px", phone: "390px" };

/** Put into the page while picking: outlines what the pointer is over, and says what was clicked (its tag, class and HTML). */
const PICKER = `<script>(function(){var o=document.createElement('div');o.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #3b6fd8;border-radius:6px;background:rgba(59,111,216,.08);transition:all .08s';document.documentElement.appendChild(o);function n(e){var s=e.tagName.toLowerCase();if(e.id)s+='#'+e.id;else if(e.classList.length)s+='.'+[].slice.call(e.classList,0,2).join('.');return s}document.addEventListener('mouseover',function(e){var r=e.target.getBoundingClientRect();o.style.left=r.left+'px';o.style.top=r.top+'px';o.style.width=r.width+'px';o.style.height=r.height+'px'},true);document.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();var t=e.target;var r=t.getBoundingClientRect();parent.postMessage({friday:'pick',name:n(t),html:t.outerHTML.slice(0,600),text:(t.innerText||'').slice(0,200),x:r.left,y:r.bottom},'*')},true)})();</script>`;

export function AppKind(p: KindProps) {
  // Only the page: the code is the mate's to write, and stays a Copy or Download away in More (Arun, 2026-12-08, a dashboard:
  // "get rid of the code/split thing it should only be the preview").
  const mode = "preview" as Mode;
  const [device, setDevice] = useState<Device>("desktop");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ name: string; html: string; text: string; x: number; y: number } | null>(null);
  const [words, setWords] = useState("");
  const [who, setWho] = useState<string | null>(null);
  // The page follows the code a moment after the person stops typing.
  const [shown, setShown] = useState(p.edit.body);
  useEffect(() => {
    const t = setTimeout(() => setShown(p.edit.body), p.edit.state === "unsaved" ? 450 : 0);
    return () => clearTimeout(t);
  }, [p.edit.body, p.edit.state]);
  const html = useMemo(() => (picking ? withPicker(shown) : shown), [shown, picking]);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picking) return;
    const on = (e: MessageEvent) => {
      const d = e.data as { friday?: string; name?: string; html?: string; text?: string; x?: number; y?: number };
      if (d?.friday !== "pick" || !stage.current) return;
      const f = stage.current.querySelector("iframe");
      if (f && e.source !== f.contentWindow) return;
      const r = f?.getBoundingClientRect();
      const s = stage.current.getBoundingClientRect();
      setPicked({ name: String(d.name ?? "element"), html: String(d.html ?? ""), text: String(d.text ?? ""), x: (r?.left ?? s.left) - s.left + Number(d.x ?? 0), y: (r?.top ?? s.top) - s.top + Number(d.y ?? 0) + 8 });
      setPicking(false);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [picking]);
  const home = homeMate(p.a, p.mates);
  const target = who ?? home;
  const sendPick = async () => {
    if (!picked || !target || !words.trim()) return;
    const ok = await p.ask(target, picked.html, `On the page, about ${picked.name}${picked.text ? ` ("${picked.text.slice(0, 80)}")` : ""}: ${words.trim()}`, true);
    if (ok) (setPicked(null), setWords(""), setWho(null));
  };
  const codeLayer = useRef<HTMLDivElement>(null);
  const codePage = useRef<HTMLDivElement>(null);
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page: codePage, layer: codeLayer, tick: p.edit.body.length });
  const writing = p.here.find((x) => x.live && x.act !== "read");
  // A mate's change under way, landed on a copy of the page (live-draft.ts): drawn in place of the page until it is saved.
  const landing = p.here.find((x) => x.live && x.act === "edit" && draws(x.draft));
  const live = useHeld(useMemo(() => (landing?.draft ? { html: landed(p.edit.body, landing.draft, { html: true }), lane: landing.lane, draft: landing.draft } : null), [landing?.draft, landing?.lane, p.edit.body]), p.edit.body);
  const mark = live?.draft.content === undefined && live?.draft.replace ? visibleWords(live.draft.replace).slice(-48) : "";
  const lines = p.edit.body.split("\n").length;
  const openOut = () => {
    const url = `${location.origin}/api/sessions/${encodeURIComponent(p.sid)}/artifacts/${encodeURIComponent(p.a.id)}/page?invite=${encodeURIComponent(p.invite)}`;
    const w = window as unknown as { fridayDesktop?: { openExternal?: (u: string) => Promise<boolean> } };
    if (w.fridayDesktop?.openExternal) void w.fridayDesktop.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };
  useInMore(() => [
    { label: "Open in browser", icon: "external" as IconName, onSelect: openOut },
    { label: "Download", hint: ".html", icon: "download" as IconName, onSelect: () => download(`${fileName(p.a.title)}.html`, p.edit.body, "text/html") },
    { label: "Copy the code", icon: "copy" as IconName, onSelect: () => copyText(p.edit.body, "Copied the code") },
  ]);
  return (
    <div className={`art-app is-${mode}`}>
      <div className="art-tbar">
        {mode !== "code" && <Seg label="Width" value={device} onChange={setDevice} options={[{ id: "desktop", label: "Desktop" }, { id: "tablet", label: "Tablet" }, { id: "phone", label: "Phone" }]} />}
        <span className="art-sp" />
        {mode !== "code" && (
          <button type="button" className={`art-tbtn${picking ? " on" : ""}`} aria-pressed={picking} onClick={() => (setPicking((x) => !x), setPicked(null))}>
            <Icon name="navPoint" size={13} />
            {picking ? "Click an element…" : "Pick an element"}
          </button>
        )}
        <button type="button" className="art-tbtn" onClick={() => setShown(p.edit.body + " ")} title="Run it again">
          <Icon name="refresh" size={13} />
        </button>
      </div>
      <div className="art-app-panes">
        {mode !== "code" && (
          <div className="art-app-stage" ref={stage}>
            <div className={`art-app-device is-${device}`} style={{ width: WIDTH[device] }}>
              {live?.html != null ? (
                <Suspense fallback={<PageFrame html={html} sid={p.sid} invite={p.invite} file={{ root: 0, path: `${p.a.id}.html` }} noFolder className="art-app-frame" />}>
                  <LiveApp html={live.html} lane={live.lane} size="full" mark={mark} words={live.draft.content !== undefined ? "Rewriting the page" : "Changing it"} />
                </Suspense>
              ) : (
                <PageFrame html={html} sid={p.sid} invite={p.invite} file={{ root: 0, path: `${p.a.id}.html` }} noFolder className="art-app-frame" />
              )}
            </div>
            {writing && (mode === "preview" || landing) && (
              <span className="art-app-writing" style={{ ["--who" as string]: colourOf(writing.lane) }}>
                <Who lane={writing.lane} size={16} />
                {nameOf(writing.lane)} is changing it
              </span>
            )}
            {picked && (
              <form
                className="art-pickbar"
                style={{ left: Math.max(8, Math.min(picked.x, (stage.current?.clientWidth ?? 600) - 380)), top: picked.y }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendPick();
                }}
              >
                <code>{picked.name}</code>
                <span>Ask</span>
                {p.mates.slice(0, 4).map((l) => (
                  <button key={l} type="button" className={`art-who-pick${target === l ? " on" : ""}`} onClick={() => setWho(l)} style={{ ["--who" as string]: colourOf(l) }} aria-pressed={target === l} aria-label={`Ask ${nameOf(l)}`}>
                    <Who lane={l} size={16} />
                  </button>
                ))}
                <input autoFocus value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setPicked(null)} placeholder={target ? `What should ${nameOf(target)} change?` : "Add a mate to ask"} aria-label="What to change" />
                <button type="submit" className="art-ask-send" disabled={!words.trim() || !target} aria-label="Send">
                  <Icon name="arrowUp" size={13} />
                </button>
              </form>
            )}
          </div>
        )}
        {mode !== "preview" && (
          <div className="art-app-code art-paper" ref={codeLayer}>
            <div className="art-app-code-in" ref={codePage}>
              <CodeEditor path={`${fileName(p.a.title)}.html`} value={p.edit.body} onChange={(v) => p.edit.change(v)} onSave={() => p.edit.flush()} />
            </div>
            <div className="art-layer">
              <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} />
            </div>
          </div>
        )}
      </div>
      <InFoot>
        <span>
          {lines} line{lines === 1 ? "" : "s"} · {(new Blob([p.edit.body]).size / 1024).toFixed(1)} KB
        </span>
      </InFoot>
    </div>
  );
}

function withPicker(html: string): string {
  const at = html.search(/<\/body>/i);
  return at >= 0 ? html.slice(0, at) + PICKER + html.slice(at) : html + PICKER;
}

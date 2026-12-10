import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { answerText } from "../gen-ui-model.js";
import type { SessionState } from "../session/projection.js";
import { MAIN_LANE, type SessionEvent } from "../types.js";
import { uploadFile } from "./api.js";
import { canvasAt, closeCanvas, useCanvas } from "./canvas-open.js";
import { fileOf, fileSrc, ItemView, nameOf } from "./gen-ui-visual.js";
import { Icon } from "./icons.js";
import { Segmented } from "./ui.js";
import type { Send } from "./useSession.js";

/**
 * The side panel's Canvas (spec 18; Arun, 2026-11-30: "letting the coding tools them self display whatever they do on the chat"):
 * what an agent showed, full size, the takes one press apart, and a way to point at it: drag a box over a part, write a note, and
 * it goes to that agent with what was marked (the crop of a picture, the element under the box on a page). A coding session's
 * artifact opens here too, as Work draws it.
 */
const ArtifactCanvas = lazy(() =>
  import("./Work.js").then((m) => ({
    default: function ArtifactCanvas({ sid, invite, id, state, events }: { sid: string; invite: string; id: string; state: SessionState; events: SessionEvent[] }) {
      const { presence, listeners } = m.usePresence(sid, state, events);
      return (
        <>
          {listeners}
          <m.ArtifactView sid={sid} invite={invite} id={id} state={state} events={events} presence={presence} onBack={() => closeCanvas(sid)} />
        </>
      );
    },
  })),
);

// An ADE card's own view (ade/AdePane.tsx), loaded with the first one opened.
const AdePane = lazy(() => import("./ade/AdePane.js").then((m) => ({ default: m.AdePane })));

export function CanvasPane({ sid, invite, state, events, send }: { sid: string; invite: string; state: SessionState; events: SessionEvent[]; send: Send }) {
  const entry = useCanvas(sid);
  if (!entry) return <div className="cv-empty">Nothing open</div>;
  if (entry.kind === "ade")
    return (
      <Suspense fallback={null}>
        <AdePane sid={sid} invite={invite} view={entry.view} state={state} events={events} send={send} />
      </Suspense>
    );
  if (entry.kind === "artifact")
    return (
      <Suspense fallback={null}>
        <ArtifactCanvas sid={sid} invite={invite} id={entry.id} state={state} events={events} />
      </Suspense>
    );
  return <VisualCanvas key={entry.id} sid={sid} invite={invite} state={state} events={events} send={send} />;
}

type Box = { x: number; y: number; w: number; h: number };
const MIN = 12;

function VisualCanvas({ sid, invite, state, events, send }: { sid: string; invite: string; state: SessionState; events: SessionEvent[]; send: Send }) {
  const entry = useCanvas(sid);
  const roots = useMemo(() => [...new Set(Object.values(state.engines).map((e) => e.cwd).filter((c): c is string => !!c))], [state.engines]);
  const stage = useRef<HTMLDivElement>(null);
  const [marking, setMarking] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [drawing, setDrawing] = useState<{ x: number; y: number } | null>(null);
  const [what, setWhat] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState("");
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const v = entry?.kind === "visual" ? entry : null;
  const items = v?.card.shown ?? [];
  const at = Math.min(v?.at ?? 0, Math.max(0, items.length - 1));
  const item = items[at];
  const lane = v?.lane ?? MAIN_LANE;
  const laneArg = lane !== MAIN_LANE ? { lane } : {};
  // A take already picked: what was pressed, from the session's log (the card's own answer).
  const picked = useMemo(() => {
    if (!v?.card.pick) return "";
    const got = events.find((e) => e.body.type === "instruction" && e.body.card?.id === v.id);
    return got?.body.type === "instruction" ? String(got.body.card?.values?.option ?? "") : "";
  }, [events, v?.card.pick, v?.id]);
  const markable = item?.as === "image" || item?.as === "page" || item?.as === "pdf" || item?.as === "doc" || item?.as === "video";
  const clear = () => (setBox(null), setDrawing(null), setWhat(""), setNote(""), setMarking(false));
  // Another take, another file: whatever was being marked goes.
  useEffect(clear, [at, v?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void (box && !drawing && noteRef.current?.focus()), [box, drawing]);
  useEffect(() => {
    if (!marking) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), clear());
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [marking]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v || !item) return <div className="cv-empty">Nothing open</div>;

  const local = (e: ReactPointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    setDrawing(p);
    setBox({ ...p, w: 0, h: 0 });
    setWhat("");
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drawing) return;
    const p = local(e);
    setBox({ x: Math.min(p.x, drawing.x), y: Math.min(p.y, drawing.y), w: Math.abs(p.x - drawing.x), h: Math.abs(p.y - drawing.y) });
  };
  const up = () => {
    if (!drawing) return;
    setDrawing(null);
    if (!box || box.w < MIN || box.h < MIN) return setBox(null);
    void pickOnPage(box).then(setWhat);
  };

  /** The page's element under the box (page-pick.ts), asked of the frame in its own pixels. */
  const pickOnPage = (b: Box): Promise<string> => {
    const frame = stage.current?.querySelector("iframe.vz-page") as HTMLIFrameElement | null;
    if (item.as !== "page" || !frame?.contentWindow) return Promise.resolve("");
    const s = stage.current!.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    const id = Math.random().toString(36).slice(2);
    return new Promise((done) => {
      const on = (e: MessageEvent) => {
        const d = e.data as { type?: string; id?: string; what?: unknown };
        if (e.source !== frame.contentWindow || d?.type !== "friday-picked" || d.id !== id) return;
        removeEventListener("message", on);
        done(typeof d.what === "string" ? d.what.slice(0, 120) : "");
      };
      addEventListener("message", on);
      frame.contentWindow!.postMessage({ type: "friday-pick", id, x: b.x + s.left - f.left, y: b.y + s.top - f.top, w: b.w, h: b.h }, "*");
      setTimeout(() => (removeEventListener("message", on), done("")), 800);
    });
  };

  /** A picture's marked part, cut out at the picture's own size, to send with the note. */
  const crop = async (b: Box): Promise<string | null> => {
    const img = stage.current?.querySelector("img.vz-img") as HTMLImageElement | null;
    if (item.as !== "image" || !img?.naturalWidth) return null;
    const s = stage.current!.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    // object-fit: contain: where the picture itself sits in its box.
    const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    const pw = img.naturalWidth * k;
    const ph = img.naturalHeight * k;
    const ox = r.left - s.left + (r.width - pw) / 2;
    const oy = r.top - s.top + (r.height - ph) / 2;
    const sx = Math.max(0, (b.x - ox) / k);
    const sy = Math.max(0, (b.y - oy) / k);
    const sw = Math.min(img.naturalWidth - sx, b.w / k);
    const sh = Math.min(img.naturalHeight - sy, b.h / k);
    if (sw < 4 || sh < 4) return null;
    const c = document.createElement("canvas");
    c.width = Math.round(sw);
    c.height = Math.round(sh);
    c.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    try {
      return c.toDataURL("image/png");
    } catch {
      return null;
    }
  };

  const region = (b: Box) => {
    const s = stage.current!.getBoundingClientRect();
    const pc = (n: number, of: number) => Math.round((n / of) * 100);
    return `${pc(b.x, s.width)}–${pc(b.x + b.w, s.width)}% across, ${pc(b.y, s.height)}–${pc(b.y + b.h, s.height)}% down`;
  };

  const sendNote = async () => {
    if (!box || !note.trim() || sending) return;
    setSending(true);
    try {
      const shot = await crop(box);
      const att = shot ? await uploadFile(sid, invite, "", { url: shot, mediaType: "image/png", filename: `marked-${nameOf(item.path ?? "part")}.png` }).catch(() => null) : null;
      // Where it is, short: from the session's folder when it is in one (the agent knows its own folder), else in full.
      const rel = item.path ? fileOf(item.path, roots) : null;
      const where = rel ? rel.path : (item.path ?? item.url ?? "");
      const part = what ? `the part I marked (${what})` : att ? "the part I marked (attached)" : `the part I marked (${region(box)})`;
      const text = `On “${item.label}”${where ? ` (${where})` : ""}, ${part}: ${note.trim()}`;
      const r = await send({ type: "instruct", text, ...laneArg, ...(att ? { attachments: [att] } : {}) });
      if (!r.ok) return setSaid(r.error ?? "Couldn't send that. Try again.");
      setSaid("Sent");
      clear();
      setTimeout(() => setSaid(""), 1800);
    } finally {
      setSending(false);
    }
  };

  const pick = () => {
    if (!v.card.pick || picked || sending) return;
    setSending(true);
    void send({ type: "instruct", text: answerText(v.card, item.label, { option: item.label }), ...laneArg, card: { id: v.id, action: "pick", values: { option: item.label } } }).finally(() => setSending(false));
  };

  // The note sits under the box, or over it near the foot.
  const s = stage.current?.getBoundingClientRect();
  const below = box && s ? box.y + box.h + 150 < s.height : true;
  return (
    <div className="cv">
      <div className="cv-head">
        <b className="cv-title" title={v.card.title}>
          {v.card.title}
        </b>
        {items.length > 1 && <Segmented className="cv-takes" value={String(at)} options={items.map((it, i) => [String(i), it.label] as [string, string])} onChange={(x) => canvasAt(sid, Number(x))} />}
        <span className="cv-sp" />
        {said && (
          <span className="cv-said" role="status">
            {said}
          </span>
        )}
        {markable && (
          <button type="button" className={`btn small ghost${marking ? " on" : ""}`} aria-pressed={marking} onClick={() => (marking ? clear() : setMarking(true))} title="Mark a part and send a note about it">
            <Icon name="pencil" size={13} />
            <span>{marking ? "Marking" : "Comment"}</span>
          </button>
        )}
        {item.path && (
          <a className="icon-btn" href={fileSrc(sid, invite, item.path)} download={nameOf(item.path)} title={`Download ${nameOf(item.path)}`} aria-label={`Download ${nameOf(item.path)}`}>
            <Icon name="download" size={15} />
          </a>
        )}
        {v.card.pick && (
          <button type="button" className="btn small primary" disabled={!!picked || sending} onClick={pick}>
            {picked ? `Picked ${picked}` : `Use ${item.label}`}
          </button>
        )}
      </div>
      <div className={`cv-stage cv-as-${item.as}${marking ? " marking" : ""}`} ref={stage}>
        <ItemView key={`${v.id}-${at}`} item={item} sid={sid} invite={invite} roots={roots} size="big" pickable />
        {marking && <div className="cv-layer" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Drag over the part to mark" />}
        {box && (
          <div className="cv-mark" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
            <span className="cv-pin">1</span>
          </div>
        )}
        {box && !drawing && (
          <form
            className="cv-note"
            style={{ left: Math.max(8, Math.min(box.x, (s?.width ?? 600) - 300)), ...(below ? { top: box.y + box.h + 10 } : { top: Math.max(8, box.y - 140) }) }}
            onSubmit={(e) => (e.preventDefault(), void sendNote())}
          >
            <textarea
              ref={noteRef}
              value={note}
              rows={2}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What should change here?"
              aria-label="Note on the marked part"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void sendNote());
                if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), clear());
              }}
            />
            <div className="cv-note-foot">
              <span className="cv-what" title={what}>
                {what || (item.as === "image" ? "The marked part goes with it" : "")}
              </span>
              <button type="submit" className="btn small primary" disabled={!note.trim() || sending}>
                {sending ? "Sending…" : "Send"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

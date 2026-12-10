import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import type { ArtifactChange } from "../artifacts.js";
import { replaceSlide, reorderSlides, slidesOf, wordCount, type Channel } from "../artifact-model.js";
import { ANSWER } from "./AnswerParts.js";
import { MessageResponse } from "./components/ai-elements/message.js";
import { Icon, type IconName } from "./icons.js";
import { MenuButton } from "./ui.js";
import { colourOf, copyText, Cursors, download, fileName, findPassage, homeMate, InFoot, InHead, nameOf, textIndex, useInMore, usePresenceSpots, withDrafts, Who, type KindProps } from "./work-kit.js";

/**
 * A Doc (Arun, 2026-11-30: "Instead of having so many different artifact types maybe we can combine some of them"): written once,
 * shown as a Page (edited where it is, TipTap, Markdown underneath), an Email or post (as it will look where it goes, sent by a mate
 * only when the person presses Send), or Slides (each heading a slide, its notes under it, presented full screen).
 */

export function DocKind(p: KindProps) {
  const fmt = p.a.meta?.format ?? "page";
  return fmt === "email" ? <DocEmail {...p} /> : fmt === "slides" ? <DocSlides {...p} /> : <DocPage {...p} />;
}

// ── The editor ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Slash = { q: string; x: number; y: number; from: number; to: number; i: number };
type SlashItem = { id: string; label: string; hint?: string; icon?: IconName; lane?: string; run: (e: Editor) => void };

const BLOCKS: SlashItem[] = [
  { id: "p", label: "Text", icon: "file", run: (e) => e.chain().focus().setParagraph().run() },
  { id: "h1", label: "Heading 1", hint: "#", run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: "h2", label: "Heading 2", hint: "##", run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: "h3", label: "Heading 3", hint: "###", run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: "ul", label: "Bulleted list", hint: "-", icon: "list", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "ol", label: "Numbered list", hint: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "todo", label: "To-do list", hint: "[]", icon: "check", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "quote", label: "Quote", hint: ">", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "code", label: "Code", hint: "```", icon: "code", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: "table", label: "Table", icon: "grid", run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "hr", label: "Divider", hint: "---", run: (e) => e.chain().focus().setHorizontalRule().run() },
];

/** The doc's text as an editor: TipTap over its Markdown, saved as the person types (useEditing), with mates' marks drawn over it. */
function DocEditor({ p, compact, placeholder, onEditor }: { p: KindProps; compact?: boolean; placeholder?: string; onEditor?: (e: Editor | null) => void }) {
  const { edit, mates } = p;
  const own = useRef(edit.body);
  const normal = useRef("");
  const remote = useRef(false);
  const typedAt = useRef(0);
  const [slash, setSlash] = useState<Slash | null>(null);
  const slashRef = useRef<Slash | null>(null);
  slashRef.current = slash;
  const [askAt, setAskAt] = useState<{ quote: string; x: number; y: number; lane?: string } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [ticks, setTicks] = useState(0);
  const items = useMemo<SlashItem[]>(() => [...BLOCKS.filter((b) => !compact || !/^h|table|hr/.test(b.id)), ...mates.slice(0, 5).map((l) => ({ id: `ask-${l}`, label: `Ask ${nameOf(l)}…`, lane: l, run: () => {} }))], [mates, compact]);
  const shown = slash ? items.filter((i) => i.label.toLowerCase().includes(slash.q.toLowerCase())) : [];
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const pickSlash = (e: Editor, it: SlashItem) => {
    const s = slashRef.current;
    if (!s) return;
    e.chain().focus().deleteRange({ from: s.from, to: s.to }).run();
    setSlash(null);
    if (it.lane) {
      const para = e.state.selection.$from.parent.textContent;
      const c = e.view.coordsAtPos(e.state.selection.from);
      const l = layer.current!.getBoundingClientRect();
      setAskAt({ quote: para.trim().slice(0, 600), x: c.left - l.left, y: c.bottom - l.top + 6, lane: it.lane });
      return;
    }
    it.run(e);
  };

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ link: { openOnClick: false, autolink: true }, heading: { levels: [1, 2, 3] } }),
        Placeholder.configure({ placeholder: placeholder ?? "Type / for blocks, or select text to comment or ask a mate" }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell,
        Markdown,
      ],
      content: edit.body,
      contentType: "markdown",
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: { class: "art-doc art-pm", spellcheck: "true", "aria-label": "Its text" },
        handleKeyDown: (_v, ev) => {
          const s = slashRef.current;
          if (!s) return false;
          if (ev.key === "Escape") return (setSlash(null), true);
          if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
            const n = shownRef.current.length || 1;
            setSlash({ ...s, i: (s.i + (ev.key === "ArrowDown" ? 1 : n - 1)) % n });
            return true;
          }
          if (ev.key === "Enter" || ev.key === "Tab") {
            const it = shownRef.current[s.i];
            if (!it) return (setSlash(null), false);
            pickSlash(editorRef.current!, it);
            return true;
          }
          return false;
        },
      },
      onCreate: ({ editor: e }) => {
        normal.current = e.getMarkdown();
      },
      onUpdate: ({ editor: e }) => {
        setTicks((n) => n + 1);
        if (remote.current) return;
        typedAt.current = Date.now();
        const md = e.getMarkdown();
        own.current = edit.change(md, { normal: normal.current });
        normal.current = md;
      },
      onSelectionUpdate: ({ editor: e }) => {
        const { $from, empty } = e.state.selection;
        const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
        const m = empty ? /(?:^|\s)\/([\w ]{0,20})$/.exec(before) : null;
        if (!m || !layer.current || $from.parent.type.name === "codeBlock") return void (slashRef.current && setSlash(null));
        const c = e.view.coordsAtPos($from.pos);
        const l = layer.current.getBoundingClientRect();
        setSlash((s) => ({ q: m[1]!, x: c.left - l.left, y: c.bottom - l.top + 4, from: $from.pos - m[1]!.length - 1, to: $from.pos, i: s && s.q === m[1] ? s.i : 0 }));
      },
    },
    [],
  );
  const editorRef = useRef<Editor | null>(editor);
  editorRef.current = editor;
  useEffect(() => onEditor?.(editor), [editor, onEditor]);
  // Text from elsewhere (a mate's version, or theirs merged in on saving): put in, the caret kept where it was.
  useEffect(() => {
    if (!editor || edit.body === own.current) return;
    own.current = edit.body;
    remote.current = true;
    const { from, to } = editor.state.selection;
    editor.commands.setContent(edit.body, { contentType: "markdown", emitUpdate: false });
    const max = editor.state.doc.content.size;
    try {
      editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
    } catch {
      /* the old place is gone */
    }
    normal.current = editor.getMarkdown();
    remote.current = false;
    setTicks((n) => n + 1);
  }, [edit.body, editor]);

  // Mates' pointers, changes and notes over the editor's own drawing.
  const pageRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    try {
      pageRef.current = (editor?.view.dom as HTMLElement | undefined) ?? null;
    } catch {
      pageRef.current = null;
    }
  });
  const { spots, pins } = usePresenceSpots({ a: p.a, here: p.here, page: pageRef, layer, tick: ticks });
  const [pop, setPop] = useState<{ change: ArtifactChange; x: number; y: number } | null>(null);
  const onClick = (e: React.MouseEvent) => {
    if (!p.a.changes.length || !layer.current || !pageRef.current) return;
    const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
    const at = d.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (!at) return;
    const idx = textIndex(pageRef.current);
    const hit = p.a.changes.find((c) => {
      if (c.whole || !c.after.trim()) return false;
      const r = findPassage(idx, c.after);
      return !!r && r.isPointInRange(at.startContainer, at.startOffset);
    });
    if (!hit) return setPop(null);
    const l = layer.current.getBoundingClientRect();
    setPop({ change: hit, x: e.clientX - l.left, y: e.clientY - l.top + 16 });
  };
  const selected = () => {
    if (!editor) return "";
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, " ").trim().slice(0, 600);
  };
  const askFromBar = (lane: string) => {
    const q = selected();
    if (!editor || !layer.current) return;
    const c = editor.view.coordsAtPos(editor.state.selection.to);
    const l = layer.current.getBoundingClientRect();
    setAskAt({ quote: q, x: c.left - l.left, y: c.bottom - l.top + 8, lane });
  };

  return (
    <div className="art-paper" ref={layer} onClick={onClick}>
      <EditorContent editor={editor} />
      {editor && (
        <BubbleMenu editor={editor} className="art-bar" shouldShow={({ editor: e, state }) => !state.selection.empty && e.isEditable && !e.isActive("codeBlock")}>
          {linking !== null ? (
            <form
              className="art-bar-link"
              onSubmit={(e) => {
                e.preventDefault();
                const url = linking.trim();
                if (url) editor.chain().focus().setLink({ href: /^\w+:/.test(url) ? url : `https://${url}` }).run();
                setLinking(null);
              }}
            >
              <Icon name="link" size={13} />
              <input autoFocus value={linking} placeholder="Paste a link" onChange={(e) => setLinking(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setLinking(null), editor.commands.focus())} aria-label="Link to" />
            </form>
          ) : (
          <>
          <BarBtn on={editor.isActive("bold")} label="Bold" onClick={() => editor.chain().focus().toggleBold().run()}>
            <b>B</b>
          </BarBtn>
          <BarBtn on={editor.isActive("italic")} label="Italic" onClick={() => editor.chain().focus().toggleItalic().run()}>
            <i>I</i>
          </BarBtn>
          <BarBtn on={editor.isActive("strike")} label="Strikethrough" onClick={() => editor.chain().focus().toggleStrike().run()}>
            <s>S</s>
          </BarBtn>
          {!compact && (
            <BarBtn on={editor.isActive("heading", { level: 2 })} label="Heading" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
              H2
            </BarBtn>
          )}
          <BarBtn on={editor.isActive("bulletList")} label="Bulleted list" onClick={() => editor.chain().focus().toggleBulletList().run()}>
            •
          </BarBtn>
          <BarBtn on={editor.isActive("orderedList")} label="Numbered list" onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            1.
          </BarBtn>
          <BarBtn on={editor.isActive("blockquote")} label="Quote" onClick={() => editor.chain().focus().toggleBlockquote().run()}>
            ❝
          </BarBtn>
          <BarBtn
            on={editor.isActive("link")}
            label="Link"
            onClick={() => {
              if (editor.isActive("link")) return void editor.chain().focus().unsetLink().run();
              setLinking("");
            }}
          >
            <Icon name="link" size={13} />
          </BarBtn>
          <span className="art-bar-sep" />
          <button type="button" className="art-bar-word" onMouseDown={(e) => e.preventDefault()} onClick={() => p.comment(selected())}>
            Comment
          </button>
          {mates.length > 0 && (
            <span className="art-bar-ask">
              <span>Ask</span>
              {mates.slice(0, 4).map((l) => (
                <button key={l} type="button" className="art-bar-face" title={`Ask ${nameOf(l)} about this`} aria-label={`Ask ${nameOf(l)} about this`} onMouseDown={(e) => e.preventDefault()} onClick={() => askFromBar(l)} style={{ ["--who" as string]: colourOf(l) }}>
                  <Who lane={l} size={18} />
                </button>
              ))}
            </span>
          )}
          </>
          )}
        </BubbleMenu>
      )}
      <div className="art-layer">
        <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} />
        {pins.map(({ note, y }) => (
          <button key={note.id} type="button" className="art-pin" style={{ top: y, ["--who" as string]: colourOf(note.lane) }} title={`${note.name}: ${note.text}`} onClick={(e) => (e.stopPropagation(), p.comment(""))}>
            <Who lane={note.lane} size={16} />
          </button>
        ))}
        {slash && shown.length > 0 && (
          <div className="art-slash-menu" style={{ left: Math.max(0, slash.x - 8), top: slash.y }} role="listbox" aria-label="Blocks" onMouseDown={(e) => e.preventDefault()}>
            {shown.map((it, i) => (
              <button key={it.id} type="button" role="option" aria-selected={i === slash.i} className={i === slash.i ? "on" : ""} onMouseEnter={() => setSlash({ ...slash, i })} onClick={() => editor && pickSlash(editor, it)}>
                {it.lane ? <Who lane={it.lane} size={16} /> : <span className="art-slash-ic">{it.icon ? <Icon name={it.icon} size={13} /> : it.label.replace(/^Heading /, "H")}</span>}
                <span>{it.label}</span>
                {it.hint && <kbd>{it.hint}</kbd>}
              </button>
            ))}
          </div>
        )}
        {askAt && (
          <AskInput
            at={askAt}
            mates={mates}
            onClose={() => setAskAt(null)}
            onAsk={(lane, words) => void p.ask(lane, askAt.quote, words, true).then((ok) => ok && setAskAt(null))}
          />
        )}
        {pop && (
          <div className="art-pop" style={{ left: Math.max(8, pop.x - 120), top: pop.y }} onClick={(e) => e.stopPropagation()}>
            <p>
              <b>{pop.change.name}</b> {pop.change.before ? <>changed “{pop.change.before.slice(0, 80)}”</> : "added this"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function BarBtn({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`art-bar-btn${on ? " on" : ""}`} aria-label={label} aria-pressed={on} title={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
}

/** Asking a mate about a passage, where it is: its face, then the words, sent with the passage (and kept in Comments). */
export function AskInput({ at, mates, onAsk, onClose }: { at: { x: number; y: number; lane?: string }; mates: string[]; onAsk: (lane: string, words: string) => void; onClose: () => void }) {
  const [who, setWho] = useState<string | null>(at.lane ?? null);
  const [words, setWords] = useState("");
  return (
    <div className="art-askbar" style={{ left: Math.max(8, at.x - 40), top: at.y }} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {who ? (
        <form
          className="art-ask-form"
          style={{ ["--who" as string]: colourOf(who) }}
          onSubmit={(e) => {
            e.preventDefault();
            if (words.trim()) onAsk(who, words.trim());
          }}
        >
          <Who lane={who} size={18} />
          <input value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onClose()} onBlur={() => !words.trim() && onClose()} placeholder={`Ask ${nameOf(who)} to change this…`} aria-label={`Ask ${nameOf(who)} about this`} autoFocus />
          <button type="submit" className="art-ask-send" aria-label="Send" disabled={!words.trim()}>
            <Icon name="arrowUp" size={13} />
          </button>
        </form>
      ) : (
        <>
          <span className="art-ask-word">Ask</span>
          {mates.slice(0, 6).map((l) => (
            <button key={l} type="button" className="art-ask-face" onClick={() => setWho(l)} aria-label={`Ask ${nameOf(l)}`} style={{ ["--who" as string]: colourOf(l) }}>
              <Who lane={l} size={20} />
            </button>
          ))}
        </>
      )}
    </div>
  );
}

/** A mate typing into it right now (its edit's words, live), unless the person typed a moment ago: drawn in the text itself. */
function useDrafting(p: KindProps) {
  const live = p.here.filter((x) => x.live && x.act === "edit" && x.typing !== undefined && !x.cell);
  return useMemo(() => (live.length ? withDrafts(p.a.body, live.map((x) => ({ lane: x.lane, ...(x.anchor ? { find: x.anchor } : {}), typing: x.typing! }))) : null), [p.a.body, live.map((x) => `${x.lane}:${x.anchor}:${x.typing}`).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Its text read-only with a mate's words coming into it, for the moment it types (the editor comes back when it's done). */
function DraftView({ p, drafting }: { p: KindProps; drafting: { text: string; order: string[] } }) {
  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, drafting });
  return (
    <div className="art-paper" ref={layer}>
      <div className="art-doc art-pm is-drafting" ref={page}>
        <MessageResponse {...ANSWER}>{drafting.text}</MessageResponse>
      </div>
      <div className="art-layer">
        <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} />
      </div>
    </div>
  );
}

function exportDoc(title: string, md: string, html: string | null, how: "md" | "html" | "pdf") {
  if (how === "md") return download(`${fileName(title)}.md`, md, "text/markdown");
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, "&lt;")}</title><style>body{font:16px/1.65 -apple-system,system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 24px;color:#111}h1{font-size:30px;letter-spacing:-.02em}h2{font-size:21px;margin-top:2em}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}blockquote{border-left:3px solid #ddd;margin:0;padding-left:14px;color:#555}</style></head><body>${html ?? ""}</body></html>`;
  if (how === "html") return download(`${fileName(title)}.html`, page, "text/html");
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  f.srcdoc = page;
  f.onload = () => (f.contentWindow?.print(), setTimeout(() => f.remove(), 60_000));
  document.body.appendChild(f);
}

function DocPage(p: KindProps) {
  const drafting = useDrafting(p);
  const [ed, setEd] = useState<Editor | null>(null);
  const idle = useRef(0);
  // The person typing keeps their editor; a mate's words come in once they pause.
  useEffect(() => {
    if (p.edit.state === "unsaved" || p.edit.state === "saving") idle.current = Date.now();
  }, [p.edit.state]);
  // Never while their caret is in it: the editor would go, and with it where they were and what they'd undo.
  const showDraft = !!drafting && Date.now() - idle.current > 2500 && p.edit.state === "saved" && !ed?.isFocused;
  const wc = wordCount(p.edit.body);
  const people = [...new Set(p.a.hands.map((h) => h.lane))].slice(0, 3);
  useInMore(() => [
    { label: "Markdown", icon: "file" as IconName, onSelect: () => exportDoc(p.a.title, p.edit.body, null, "md") },
    { label: "Web page", icon: "webBrowser" as IconName, onSelect: () => exportDoc(p.a.title, p.edit.body, ed?.getHTML() ?? null, "html") },
    { label: "PDF", icon: "download" as IconName, onSelect: () => exportDoc(p.a.title, p.edit.body, ed?.getHTML() ?? null, "pdf") },
    { label: "Copy as Markdown", icon: "copy" as IconName, onSelect: () => copyText(p.edit.body, "Copied as Markdown") },
  ]);
  return (
    <div className="art-scroll art-doc-scroll">
      <div className="art-sheet-page">
        <div className="art-byline">
          <span className="art-faces">
            {people.map((l) => (
              <Who key={l} lane={l} size={18} />
            ))}
          </span>
          <span>
            {people.map((l) => nameOf(l, p.a.hands.find((h) => h.lane === l)?.name)).join(" and ")} · edited {agoWords(p.a.updated)}
          </span>
        </div>
        {showDraft && drafting ? <DraftView p={p} drafting={drafting} /> : <DocEditor p={p} onEditor={setEd} />}
      </div>
      <InFoot>
        <span>
          {wc.words.toLocaleString()} words · {wc.minutes} min read
        </span>
      </InFoot>
    </div>
  );
}

const agoWords = (at: number) => {
  const s = (Date.now() - at) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
};

// ── Email ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const CHANNEL: Record<Channel, { word: string; icon: IconName; max?: number; verb: string }> = {
  mail: { word: "Mail", icon: "mail", verb: "Send email" },
  linkedin: { word: "LinkedIn", icon: "users", max: 3000, verb: "Post" },
  x: { word: "X", icon: "send", max: 280, verb: "Post" },
  slack: { word: "Slack", icon: "message", max: 4000, verb: "Send" },
};

function DocEmail(p: KindProps) {
  const e = p.a.meta?.email ?? {};
  const ch: Channel = e.channel ?? "mail";
  const c = CHANNEL[ch];
  const home = homeMate(p.a, p.mates);
  const [subject, setSubject] = useState(e.subject ?? "");
  const [to, setTo] = useState(e.to ?? "");
  useEffect(() => setSubject(e.subject ?? ""), [e.subject]);
  useEffect(() => setTo(e.to ?? ""), [e.to]);
  const writing = p.here.find((x) => x.live && x.act !== "read");
  const plain = p.edit.body.replace(/[#*_>`]/g, "").trim();
  const chars = plain.length;
  const words = plain.split(/\s+/).filter(Boolean).length;
  const long = c.max ? chars > c.max : words > 250;
  const sendAt = e.sendAt ? new Date(e.sendAt) : null;
  const when = (d: Date) => d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  const tone = (t: string) => home && void p.ask(home, "", `Rewrite it ${t}. Keep what it says; change only how it says it.`, true);
  // Asked once: a double press doesn't ask the mate to send it twice.
  const [sending, setSending] = useState(false);
  const send = () => home && !sending && (setSending(true), void p.ask(home, "", `Send it now${ch === "mail" ? ` as an email to ${to || "the people it's for"}, subject "${subject || p.a.title}"` : ` as a ${c.word} post`}, exactly as it is written in Work. I've read it: you have my OK to send this one.`, true).finally(() => setTimeout(() => setSending(false), 1500)));
  const schedule = (d: Date) => {
    void p.setMeta({ email: { sendAt: d.toISOString() } });
    if (home) void p.ask(home, "", `Schedule it to go ${when(d)}${ch === "mail" ? ` to ${to || "the people it's for"}` : ` on ${c.word}`}, exactly as written in Work then. You have my OK for that time${sendAt ? `, in place of ${when(sendAt)}: that one is off` : ""}.`, true);
  };
  // Taken off the schedule with the mate who would send it, not only the badge (the time is the mate's to keep).
  const unschedule = () => {
    void p.setMeta({ email: { sendAt: "" } });
    if (home) void p.ask(home, "", `Don't send it ${sendAt ? when(sendAt) : "at the time I gave"}: that schedule is off. Nothing goes until I say.`, true);
  };
  const soon = (days: number, h: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  const monday = () => {
    const d = new Date();
    d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
    d.setHours(9, 0, 0, 0);
    return d;
  };
  return (
    <div className="art-scroll art-email-scroll">
      <div className={`art-mail is-${ch}`}>
        <div className="art-mail-head">
          {ch === "mail" ? (
            <input className="art-mail-subject" value={subject} placeholder="Subject" onChange={(x) => setSubject(x.target.value)} onBlur={() => subject !== (e.subject ?? "") && void p.setMeta({ email: { subject } })} aria-label="Subject" />
          ) : (
            <span className="art-mail-poster">
              <span className="art-you" style={{ width: 28, height: 28 }} />
              <b>You</b>
              <small>{c.word} post</small>
            </span>
          )}
          {sendAt && <span className="art-badge amber">Sends {when(sendAt)}</span>}
          <MenuButton
            className="btn small ghost art-mail-ch"
            label="Where it goes"
            text={c.word}
            mark={<Icon name={c.icon} size={13} />}
            end
            width={180}
            items={() => (Object.keys(CHANNEL) as Channel[]).map((k) => ({ label: CHANNEL[k].word, icon: CHANNEL[k].icon, checked: k === ch, onSelect: () => void p.setMeta({ email: { channel: k } }) }))}
          />
        </div>
        {ch !== "x" && ch !== "linkedin" && (
          <div className="art-mail-to">
            <span>{ch === "slack" ? "In" : "To"}</span>
            <input value={to} placeholder={ch === "slack" ? "#channel or a person" : "Who it's for"} onChange={(x) => setTo(x.target.value)} onBlur={() => to !== (e.to ?? "") && void p.setMeta({ email: { to } })} aria-label={ch === "slack" ? "Where in Slack" : "To"} />
          </div>
        )}
        <div className="art-mail-body">
          <DocEditor p={p} compact placeholder={ch === "mail" ? "Write the email…" : "Write the post…"} />
        </div>
        <div className="art-mail-tones">
          {(["Friendly", "Short", "Formal"] as const).map((t) => (
            <button key={t} type="button" className="art-chip-btn" disabled={!home} onClick={() => tone(t === "Friendly" ? "friendlier" : t === "Short" ? "shorter" : "more formal")} title={home ? `Ask ${nameOf(home)} to make it ${t.toLowerCase()}` : undefined}>
              {t}
            </button>
          ))}
          {c.max && <span className={`art-mail-count${long ? " over" : ""}`}>{chars.toLocaleString()} / {c.max.toLocaleString()}</span>}
        </div>
        <div className="art-mail-foot">
          {home && <Who lane={home} size={20} />}
          {home && <span className="art-mail-who">{nameOf(home)}</span>}
          <span className={`art-badge ${writing ? "blue" : "green"}`}>{writing ? `${nameOf(writing.lane)} is writing` : "Ready for review"}</span>
          <span className="art-sp" />
          {sendAt && (
            <button type="button" className="btn small ghost" onClick={unschedule}>
              Don't schedule
            </button>
          )}
          <MenuButton
            className="btn small"
            label="Schedule"
            text="Schedule"
            caret="chevronDown"
            above
            end
            width={200}
            items={() => [
              { label: "Tomorrow, 9:00", icon: "clock" as IconName, onSelect: () => schedule(soon(1, 9)) },
              { label: "Tomorrow, 13:00", icon: "clock" as IconName, onSelect: () => schedule(soon(1, 13)) },
              { label: "Monday, 9:00", icon: "clock" as IconName, onSelect: () => schedule(monday()) },
            ]}
          />
          <button type="button" className="btn small primary" disabled={!home || !!writing || sending} onClick={send}>
            {c.verb}
          </button>
        </div>
      </div>
      <InFoot>
        <span>{home ? `Goes only when you press ${c.verb}: ${nameOf(home)} sends it with your OK` : "Add a mate to the room to send it"}</span>
      </InFoot>
    </div>
  );
}

// ── Slides ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function DocSlides(p: KindProps) {
  const slides = useMemo(() => slidesOf(p.edit.body), [p.edit.body]);
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const i = Math.min(at, Math.max(0, slides.length - 1));
  const s = slides[i];
  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, tick: i });
  // A mate writing a slide: shown as it types, on the slide it is on.
  useEffect(() => {
    const live = p.here.find((x) => x.live && x.anchor);
    if (!live) return;
    const k = slides.findIndex((x) => x.body.includes(live.anchor!) || x.notes.includes(live.anchor!));
    if (k >= 0 && p.follow === live.lane) setAt(k);
  }, [p.here, slides, p.follow]);
  const write = (body: string, n: string) => p.edit.change(replaceSlide(p.edit.body, i, body, n));
  const add = () => (p.edit.change(replaceSlide(p.edit.body, slides.length, `## New slide\n\n- `, ""), { now: true }), setAt(slides.length), setEditing(`## New slide\n\n- `));
  useEffect(() => {
    // Caught first (capture), so Escape ends the show and nothing else: not the panel behind it too.
    const on = (e: KeyboardEvent) => {
      if (!presenting) return;
      if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setPresenting(false));
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") setAt((x) => Math.min(slides.length - 1, x + 1));
      else if (e.key === "ArrowLeft" || e.key === "PageUp") setAt((x) => Math.max(0, x - 1));
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, [presenting, slides.length]);
  // The show takes focus, and gives it back to Present when it ends.
  const show = useRef<HTMLDivElement>(null);
  const present = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!presenting) return;
    show.current?.focus();
    const back = present.current;
    return () => back?.focus();
  }, [presenting]);
  return (
    <div className="art-slides">
      <InHead>
        <button ref={present} type="button" className="btn small primary art-head-btn" onClick={() => setPresenting(true)} disabled={!slides.length}>
          <Icon name="play" size={12} />
          Present
        </button>
      </InHead>
      <ol className="art-slide-rail" aria-label="Slides">
        {slides.map((x, k) => (
          <li
            key={k}
            draggable
            onDragStart={() => setDrag(k)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (drag === null || drag === k) return;
              const order = slides.map((_, j) => j).filter((j) => j !== drag);
              order.splice(k, 0, drag);
              p.edit.change(reorderSlides(p.edit.body, order), { now: true });
              setAt(k);
              setDrag(null);
            }}
          >
            <span className="art-slide-n">{k + 1}</span>
            <button type="button" className={`art-slide-thumb${k === i ? " on" : ""}`} onClick={() => (setAt(k), setEditing(null), setNotes(null))} aria-label={`Slide ${k + 1}`}>
              <span className="art-slide-mini">
                <MessageResponse {...ANSWER}>{x.body}</MessageResponse>
              </span>
            </button>
          </li>
        ))}
        <li>
          <span className="art-slide-n">{slides.length + 1}</span>
          <button type="button" className="art-slide-thumb art-slide-add" onClick={add} aria-label="New slide">
            <Icon name="plus" size={16} />
          </button>
        </li>
      </ol>
      <div className="art-slide-main">
        <div className="art-slide-stage" ref={layer}>
          {editing !== null ? (
            <textarea
              className="art-slide-edit"
              value={editing}
              autoFocus
              onChange={(e) => (setEditing(e.target.value), write(e.target.value, s?.notes ?? ""))}
              onBlur={() => setEditing(null)}
              onKeyDown={(e) => e.key === "Escape" && (e.currentTarget as HTMLTextAreaElement).blur()}
              aria-label={`Slide ${i + 1}, as written`}
            />
          ) : (
            <div
              className="art-slide-face"
              ref={page}
              onClick={() => s && setEditing(s.body)}
              {...(s ? { role: "button", tabIndex: 0, "aria-label": `Edit slide ${i + 1}`, onKeyDown: (e: ReactKey<HTMLDivElement>) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setEditing(s.body)) } : {})}
              title="Click to edit"
            >
              {s ? <MessageResponse {...ANSWER}>{s.body}</MessageResponse> : <p className="art-side-empty">No slides yet. Add one.</p>}
            </div>
          )}
          <span className="art-slide-num">{i + 1}</span>
          <div className="art-layer">
            <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} />
          </div>
        </div>
        {s && (
          <label className="art-slide-notes">
            <span>Speaker notes</span>
            <textarea value={notes ?? s.notes} placeholder="What to say on this slide" onFocus={() => setNotes(s.notes)} onChange={(e) => (setNotes(e.target.value), write(s.body, e.target.value))} onBlur={() => setNotes(null)} rows={2} />
          </label>
        )}
      </div>
      <InFoot>
        <span>
          Slide {slides.length ? i + 1 : 0} of {slides.length}
        </span>
      </InFoot>
      {/* On the page itself: inside the panel (a container), a fixed layer is held to the panel's box, not the window. */}
      {presenting && s && createPortal(
        <div ref={show} tabIndex={-1} className="art-present" role="dialog" aria-modal="true" aria-label="Presenting" onClick={() => setAt((x) => Math.min(slides.length - 1, x + 1))}>
          <div className="art-present-slide">
            <MessageResponse {...ANSWER}>{s.body}</MessageResponse>
          </div>
          <div className="art-present-bar" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="icon-btn" onClick={() => setAt((x) => Math.max(0, x - 1))} aria-label="Back">
              <Icon name="arrowLeft" size={16} />
            </button>
            <span>
              {i + 1} / {slides.length}
            </span>
            <button type="button" className="icon-btn" onClick={() => setAt((x) => Math.min(slides.length - 1, x + 1))} aria-label="Next">
              <Icon name="arrowRight" size={16} />
            </button>
            <button type="button" className="icon-btn" onClick={() => setPresenting(false)} aria-label="Stop presenting">
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>
      , document.body)}
    </div>
  );
}

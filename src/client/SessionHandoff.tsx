import { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "./api.js";
import { installedOn } from "./local.js";
import { splitTools } from "./engines.js";
import { Picker } from "./ui.js";
import type { Identity } from "./storage.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import type { HandoffBundle, PickUpCheck } from "../session-handoff.js";
import "./crew-share.css";

/**
 * A session handed to another person as a file, and picked up from one (session-handoff.ts; Arun, 2026-11-28, layer 1 of people
 * working together). Opened from anywhere by an event, drawn in one place (App.tsx), as Keep this going is (crew-carry-open.tsx).
 * Hand off: a note, then the file. Pick up: the file, your clone, your tool; what Friday checked, then a new session in a copy.
 */

const OPEN = "friday:handoff";
type Ask = { kind: "out"; sid: string; title: string } | { kind: "in" };
export const openHandOff = (sid: string, title: string) =>
  dispatchEvent(
    new CustomEvent<Ask>(OPEN, { detail: { kind: "out", sid, title } }),
  );
export const openPickUp = () =>
  dispatchEvent(new CustomEvent<Ask>(OPEN, { detail: { kind: "in" } }));
const HANDOFF_FILE = "friday-handoff.json";

export function HandoffHost({ identity }: { identity: Identity }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    const on = (e: Event) => setAsk((e as CustomEvent<Ask>).detail);
    addEventListener(OPEN, on);
    return () => removeEventListener(OPEN, on);
  }, []);
  if (!ask) return null;
  return ask.kind === "out" ? (
    <HandOff
      identity={identity}
      sid={ask.sid}
      title={ask.title}
      onClose={() => setAsk(null)}
    />
  ) : (
    <PickUp identity={identity} onClose={() => setAsk(null)} />
  );
}

const save = (name: string, text: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
};

function HandOff({
  identity,
  sid,
  title,
  onClose,
}: {
  identity: Identity;
  sid: string;
  title: string;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [made, setMade] = useState<HandoffBundle | null>(null);
  // As a link (drop-link.ts): encrypted here, the key in the link. Null: saved as a file.
  const [link, setLink] = useState<string | null>(null);
  const make = async (as: "file" | "link") => {
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ bundle: HandoffBundle }>(
        identity,
        `/api/sessions/${encodeURIComponent(sid)}/handoff`,
        { method: "POST", body: JSON.stringify({ note }) },
      );
      const text = `${JSON.stringify(r.bundle, null, 2)}\n`;
      if (as === "file") save(HANDOFF_FILE, text);
      else {
        const l = await api<{ url: string }>(identity, "/api/drop-link", {
          method: "POST",
          body: JSON.stringify({ kind: "handoff", text }),
        });
        await navigator.clipboard.writeText(l.url).catch(() => {});
        setLink(l.url);
      }
      setMade(r.bundle);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const files = made
    ? new Set(made.agents.flatMap((a) => a.files.map((f) => f.path))).size
    : 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tm-dialog crewshare-dialog flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Hand off “{title}”</DialogTitle>
          <DialogDescription>
            One file for a teammate to carry on with their own coding tools:
            what your agents did, the board, and the changes since what you both
            have.
          </DialogDescription>
        </DialogHeader>
        <div className="crewshare-body">
          {!made ? (
            <>
              <label className="tm-field">
                <span>A note for them</span>
                <Textarea
                  rows={4}
                  value={note}
                  maxLength={4000}
                  placeholder="Where you got to, what's left, anything to watch out for."
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              <p className="crewshare-fine">
                Everything your agents read, ran and said here goes in it. Files
                that look like keys (.env and the like) and your folder names
                stay out. Read it before you send it if the session touched
                anything private.
              </p>
            </>
          ) : (
            <div role="status" className="crewshare-said">
              {link ? (
                <>
                  <p>
                    Link copied. It works for 7 days; they paste it into Pick up
                    a handoff (⌘K).
                  </p>
                  <Input
                    readOnly
                    value={link}
                    aria-label="The link"
                    onFocus={(e) => e.target.select()}
                  />
                </>
              ) : (
                <p>
                  Saved {HANDOFF_FILE}. Send it to them; they open it with Pick
                  up a handoff (⌘K).
                </p>
              )}
              <ul className="crewshare-facts">
                <li>
                  {made.agents.length === 1
                    ? "1 agent's work"
                    : `${made.agents.length} agents' work`}
                  {made.board.length
                    ? `, ${made.board.length} board tasks`
                    : ""}
                </li>
                <li>
                  {made.patch
                    ? `Changes to ${files || "some"} file${files === 1 ? "" : "s"}${made.repo.base ? `, since commit ${made.repo.base.slice(0, 8)}` : ""}`
                    : "No changes to send"}
                </li>
                {made.repo.remote && (
                  <li>
                    {made.repo.remote}
                    {made.repo.branch ? ` (${made.repo.branch})` : ""}
                  </li>
                )}
                {made.left.map((l) => (
                  <li key={l.path}>
                    Left out: {l.path} ({l.why})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {err && (
            <p role="alert" className="tm-err crewshare-err">
              {err}
            </p>
          )}
        </div>
        <DialogFooter>
          {made ? (
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void make("link")}
              >
                Copy link
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void make("file")}
              >
                {busy ? "Writing it…" : "Save file"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PickUp({
  identity,
  onClose,
}: {
  identity: Identity;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [b, setB] = useState<HandoffBundle | null>(null);
  const [folder, setFolder] = useState("");
  const [check, setCheck] = useState<PickUpCheck | null>(null);
  const has = installedOn(identity);
  // The tools on this computer, theirs always among them (splitTools keeps it): what a session's Add an agent offers too.
  const [keep, setKeep] = useState<EngineTool | "">("");
  const tools = splitTools(has, keep).here;
  const [tool, setTool] = useState<EngineTool | "">("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const desktop =
    typeof window !== "undefined" ? window.fridayDesktop : undefined;
  const fileIn = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  // A share link (drop-link.ts): fetched and opened on this computer, then read as a file is.
  const openIt = async () => {
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ kind: string; text: string }>(
        identity,
        "/api/drop-link/open",
        { method: "POST", body: JSON.stringify({ url: link }) },
      );
      if (r.kind !== "handoff")
        setErr(
          "That link is a crew, not a handoff. Open it with Agents › + › Add a crew.",
        );
      else read(r.text);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const read = (raw: string) => {
    setErr("");
    try {
      const v = JSON.parse(raw) as HandoffBundle;
      if (v?.friday !== "handoff") throw new Error();
      setText(raw);
      setB(v);
      const theirs =
        v.agents
          .map((a) => a.tool)
          .find(
            (t): t is EngineTool =>
              !!t && (ENGINE_TOOLS as readonly string[]).includes(t),
          ) ?? "";
      setKeep(theirs);
      setTool(theirs || splitTools(has).here[0] || "");
    } catch {
      setErr("That isn't a Friday handoff file.");
    }
  };
  useEffect(() => {
    setCheck(null);
    if (!b || !folder.trim()) return;
    const t = setTimeout(() => {
      void api<{ check: PickUpCheck }>(identity, "/api/handoff/check", {
        method: "POST",
        body: JSON.stringify({ bundle: text, folder }),
      })
        .then((r) => (setCheck(r.check), setErr("")))
        .catch((e: Error) => setErr(e.message));
    }, 400);
    return () => clearTimeout(t);
  }, [b, folder, identity, text]);
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ sid: string; invite: string; warning?: string }>(
        identity,
        "/api/handoff/pick-up",
        {
          method: "POST",
          body: JSON.stringify({ bundle: text, folder, tool }),
        },
      );
      if (r.warning)
        dispatchEvent(new CustomEvent("friday:notice", { detail: r.warning }));
      dispatchEvent(
        new CustomEvent("friday:open-session", {
          detail: { sid: r.sid, invite: r.invite },
        }),
      );
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ready = !!b && !!tool && check?.repo === true && !busy;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tm-dialog crewshare-dialog flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {b ? `Pick up “${b.title}”` : "Pick up a handoff"}
          </DialogTitle>
          <DialogDescription>
            {b
              ? `From ${b.from}. A new session starts in a fresh copy of your clone, on your own tool, and brings their work in first.`
              : `A link or a ${HANDOFF_FILE} someone sent you.`}
          </DialogDescription>
        </DialogHeader>
        <div className="crewshare-body">
          {!b ? (
            <>
              <form
                className="tm-field"
                onSubmit={(e) => {
                  e.preventDefault();
                  void openIt();
                }}
              >
                <label htmlFor="handoff-link">A link</label>
                <div className="crewshare-from">
                  <Input
                    id="handoff-link"
                    value={link}
                    placeholder="https://share.tryfridaywork.com/s/…"
                    onChange={(e) => setLink(e.target.value)}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={busy || !link.trim()}
                  >
                    {busy ? "Opening…" : "Open"}
                  </Button>
                </div>
              </form>
              <div className="tm-field">
                <span>Or a file</span>
                <input
                  ref={fileIn}
                  type="file"
                  hidden
                  accept=".json,application/json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void f.text().then(read);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() => fileIn.current?.click()}
                >
                  Choose a file…
                </Button>
              </div>
            </>
          ) : (
            <>
              {b.note && (
                <div className="tm-field">
                  <span>{b.from}'s note</span>
                  <p className="crewshare-says">{b.note}</p>
                </div>
              )}
              <ul className="crewshare-facts">
                {b.agents.map((a) => {
                  const tool = a.tool
                    ? (ENGINE_NAMES[a.tool as EngineTool] ?? a.tool)
                    : "";
                  return (
                    <li key={a.name}>
                      {a.name}
                      {tool && tool !== a.name ? ` (${tool})` : ""}:{" "}
                      {a.files.length
                        ? `${a.files.length} file${a.files.length === 1 ? "" : "s"} changed`
                        : "no changes"}
                    </li>
                  );
                })}
                {b.board.length > 0 && (
                  <li>
                    {b.board.filter((t) => t.status === "done").length} of{" "}
                    {b.board.length} board tasks done
                  </li>
                )}
                {b.repo.remote && (
                  <li>
                    {b.repo.remote}
                    {b.repo.branch ? ` (${b.repo.branch})` : ""}
                  </li>
                )}
                {b.left.map((l) => (
                  <li key={l.path}>
                    Not sent: {l.path} ({l.why})
                  </li>
                ))}
              </ul>
              <div className="tm-field">
                <label htmlFor="handoff-folder">
                  Your clone of the project
                </label>
                <div className="crewshare-from">
                  <Input
                    id="handoff-folder"
                    value={folder}
                    placeholder="~/code/app"
                    onChange={(e) => setFolder(e.target.value)}
                  />
                  {desktop?.pickFolder && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        const p = await desktop.pickFolder();
                        if (p) setFolder(p);
                      }}
                    >
                      Choose…
                    </Button>
                  )}
                </div>
                {check && (
                  <ul className="crewshare-facts" aria-live="polite">
                    {check.repo && check.sameRemote !== false && (
                      <li>It's the same repository.</li>
                    )}
                    {check.lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="tm-field">
                <span>Carry on with</span>
                <Picker
                  label="Coding tool"
                  value={tool}
                  options={tools.map((t) => ({
                    value: t,
                    label: ENGINE_NAMES[t],
                  }))}
                  onChange={(v) => setTool(v as EngineTool)}
                />
                <span className="crewshare-fine">
                  It asks before it changes anything. Its first message tells it
                  what they did and how to bring the changes in.
                </span>
              </div>
            </>
          )}
          {err && (
            <p role="alert" className="tm-err crewshare-err">
              {err}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {b && (
            <Button type="button" disabled={!ready} onClick={() => void go()}>
              {busy ? "Starting…" : "Pick up"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

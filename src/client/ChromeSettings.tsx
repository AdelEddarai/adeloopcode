import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, FolderIcon } from "lucide-react";
import { Segmented } from "./ui.js";
import { SettingsGroup, SettingsRow } from "@/components/dass";
import { Button } from "@/components/ui/button";
import "./chrome-settings.css";

/**
 * Settings › Chrome: Friday for Chrome (src/chrome-link.ts, extension/), where your crew mates work alongside you in your own
 * browser (Arun, 2026-11-30: "I think we build something else like a chrome extension where your crew mates can work along side
 * you in the browser"). Added to Chrome by hand, Load unpacked from the folder Friday puts it in (not the Chrome Web Store), then
 * paired with the code shown here, as the phone is. The Chromes paired, and whether one is connected now.
 */
interface ChromeState {
  browsers: { id: string; name: string; at: number; seen: number; connected: boolean }[];
  code: { code: string; until: number } | null;
  folder: string | null;
  /** The folder as a person reads it: ~/Friday/Friday for Chrome (macOS, Linux), the whole path on Windows. */
  short: string | null;
  found: boolean;
  port: number;
  /** The browsers on this computer that take the extension, each with its extensions page (chrome-link.ts chromeBrowsers). */
  apps?: { id: string; name: string; page: string }[];
  platform?: string;
}

/** The desktop app's drag of the extension's folder, as the file itself, onto a browser's extensions page (preload.ts dragFolder). */
const desktopDrag = () => (window as { fridayDesktop?: { dragFolder?: (folder: string) => void } }).fridayDesktop?.dragFolder;

const call = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
  const r = await fetch(path, { credentials: "same-origin", ...init, headers: { "Content-Type": "application/json", ...init.headers } });
  const b = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(b.error || "Couldn't reach Friday.");
  return b;
};

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 2 ? "just now" : m < 60 ? `${m} minutes ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true), () => {})}>
      {done ? <CheckIcon /> : <CopyIcon />}
      {done ? "Copied" : label}
    </Button>
  );
}

export function ChromeSettings() {
  const [state, setState] = useState<ChromeState | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [error, setError] = useState("");
  const read = () => void call<ChromeState>("/api/chrome").then(setState, (e: Error) => setError(e.message));
  useEffect(() => {
    read();
    // A Chrome pairing, and whether it is connected, as it happens.
    const t = setInterval(read, 4_000);
    return () => clearInterval(t);
  }, []);
  // The code runs out after ten minutes: offer a new one rather than leave one that won't work.
  useEffect(() => {
    if (!state?.code) return;
    const t = setTimeout(read, Math.max(0, state.code.until - Date.now()) + 200);
    return () => clearTimeout(t);
  }, [state?.code?.until]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!state) return error ? <p className="chr-error small">{error}</p> : null;

  const newCode = async () => {
    setError("");
    try {
      const c = await call<{ code: string; until: number }>("/api/chrome/code", { method: "POST" });
      setState((s) => (s ? { ...s, code: c } : s));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const place = async (show: boolean) => {
    setError("");
    try {
      setFolder((await call<{ folder: string }>("/api/chrome/folder", { method: "POST", body: JSON.stringify({ show }) })).folder);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const forget = async (id: string) => {
    await call(`/api/chrome/browsers/${id}`, { method: "DELETE" }).catch(() => {});
    read();
  };
  const paired = state.browsers.length > 0;
  const where = folder ?? state.folder ?? "";
  const shown = state.short ?? where;
  const apps = state.apps ?? [];
  const app = apps.find((a) => a.id === pick) ?? apps[0] ?? null;
  const page = app?.page ?? "chrome://extensions";
  const browserName = app?.name ?? "Chrome";
  const drag = desktopDrag();
  // Opened by Friday: a browser's own pages can't be opened from a link, so its program is run with the page (app.ts /api/chrome/open).
  const openPage = async () => {
    setError("");
    try {
      await call("/api/chrome/open", { method: "POST", body: JSON.stringify({ browser: app?.id }) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // Where the folder is in the picker Load unpacked opens: typed or pasted, as each system's picker takes a path.
  const pickerHint = state.platform === "darwin" ? "In the window that opens, press ⌘⇧G and paste the path." : state.platform === "win32" ? "In the window that opens, paste the path into the address bar at the top." : "In the window that opens, press Ctrl+L and paste the path.";

  return (
    <section className="flex flex-col gap-5">
      {paired && (
        <SettingsGroup title="Your Chrome">
          {state.browsers.map((b) => (
            <SettingsRow key={b.id} label={b.name} hint={b.connected ? "Connected now" : `Not connected · last here ${ago(b.seen)}`}>
              <span className="chr-dot" data-on={b.connected ? "true" : undefined} aria-hidden="true" />
              <Button type="button" variant="outline" size="sm" onClick={() => void forget(b.id)} aria-label={`Forget ${b.name}`}>
                Forget
              </Button>
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup title={paired ? "Add it to another Chrome" : "Add Friday to Chrome"}>
        <ol className="chr-steps">
          <li>
            <span className="chr-n" aria-hidden="true">1</span>
            <div>
              <b>Open {browserName}'s extensions and turn on Developer mode</b>
              <p>
                {app ? "Friday opens the page for you" : <>Go to <code>{page}</code></>}. Developer mode is the switch at the top right{app?.id === "edge" ? ", or bottom left in Edge" : ""}.
                {app?.id === "arc" && " Arc has no side panel, so Friday's panel won't open there: use Chrome, Edge or Brave."}
              </p>
              {apps.length > 1 && <Segmented className="chr-apps" value={app?.id ?? apps[0]!.id} options={apps.map((a) => [a.id, a.name] as [string, string])} onChange={setPick} />}
            </div>
            <div className="chr-acts">
              {app && (
                <Button type="button" variant="outline" size="sm" onClick={() => void openPage()}>
                  Open extensions
                </Button>
              )}
              <Copy text={page} label="Copy address" />
            </div>
          </li>
          <li>
            <span className="chr-n" aria-hidden="true">2</span>
            <div>
              <b>{drag ? "Drag this folder onto that page" : "Load unpacked, and pick this folder"}</b>
              {state.found && where ? (
                <>
                  {/* The folder itself, dragged out of Friday onto the extensions page, which loads a folder dropped on it in Developer
                      mode (Arun, 2026-11-30: "make the extension folder easy to find and get on mac and others as well"). */}
                  <div
                    className="chr-folder"
                    draggable={!!drag}
                    data-drag={drag ? "true" : undefined}
                    onDragStart={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      drag(where);
                    }}
                    title={drag ? `Drag onto ${browserName}'s extensions page` : where}
                  >
                    <FolderIcon aria-hidden="true" />
                    <span className="chr-folder-words">
                      <b>Friday for Chrome</b>
                      <span>{shown}</span>
                    </span>
                    {drag && <span className="chr-folder-grip" aria-hidden="true">Drag me</span>}
                  </div>
                  <p>
                    {drag ? "Or press Load unpacked there and pick it. " : ""}It's in your home folder, under Friday. {pickerHint}
                  </p>
                </>
              ) : (
                <p>{state.found ? "Friday puts the extension in a folder of its own, which stays up to date when Friday updates." : "This build of Friday doesn't have the extension."}</p>
              )}
            </div>
            <div className="chr-acts">
              {state.found && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => void place(true)}>
                    Show the folder
                  </Button>
                  {where && <Copy text={where} label="Copy path" />}
                </>
              )}
            </div>
          </li>
          <li>
            <span className="chr-n" aria-hidden="true">3</span>
            <div>
              <b>{paired ? "It connects by itself" : "That's it: it connects by itself"}</b>
              <p>
                Click Friday in {browserName}'s toolbar to open its side panel: your crew is there. Every crew mate can use it from then on, in its own tab group,
                and a room's mates share one. If it asks for a code, show one here; it works once, for ten minutes.
                {state.port !== 4321 && ` Friday is at 127.0.0.1:${state.port} on this computer.`}
              </p>
            </div>
            <div className="chr-acts">
              {state.code ? (
                <output className="chr-code" aria-label="Pairing code">
                  {state.code.code}
                </output>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={() => void newCode()}>
                {state.code ? "New code" : "Show a code"}
              </Button>
            </div>
          </li>
        </ol>
      </SettingsGroup>
      <p className="chr-fine small">
        Your crew mates work in tab groups of their own, named after each (a room's after the room), and in tabs you share with them. Take back stops them at once. They never type into password
        or card fields, and a click that sends, posts, buys or deletes waits for your go-ahead.
      </p>
      {error && <p className="chr-error small">{error}</p>}
    </section>
  );
}

/**
 * The browser side panel's frame (Arun, 2026-12-06: "rework the browser side panel too to be more useful with simplistic controls
 * and features too"; designs/browser-panel frames 1–11): one toolbar row, one quiet foot row, a bar under the toolbar only while a
 * mode is on, and everything else under one ···. Grey everywhere; red only for errors and a crashed server; amber only for the part
 * Point at it picked.
 *
 * Drawn by Preview.tsx, which owns the page; this holds no state of the page's. The drawer and the modes (Compare, the responsive
 * check, Record a test) are in browser-modes.tsx, loaded the first time one opens.
 */
import { useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons.js";
import { MenuButton, type MenuItem } from "../ui.js";
import { shortcut } from "../Shortcuts.js";
import { DEVICES, deviceSize, stateWords, type AgentRef, type Device, type DeviceKind, type ServerState, type StartGuess } from "./panel-model.js";
import "./browser-panel.css";

/** An icon button of the toolbar: its name and shortcut are its tooltip (Tooltips.tsx reads `title`, "Back · ⌘["). */
export function TB({ icon, label, keys, on, disabled, onClick, className = "" }: { icon: IconName; label: string; keys?: string; on?: boolean; disabled?: boolean; onClick?: () => void; className?: string }) {
  return (
    <button type="button" className={`bp-tb ${on ? "on" : ""} ${className}`} title={keys ? `${label} · ${shortcut(keys)}` : label} aria-label={label} aria-pressed={on === undefined ? undefined : on} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={15} />
    </button>
  );
}

export function SrvDot({ s }: { s: ServerState }) {
  return <span className={`bp-dot sv-${s}`} aria-hidden="true" />;
}

export interface ToolbarProps {
  narrow: boolean;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  /** The dev server chip: its port, state and menu. None for a page that isn't on this computer. */
  chip: { port: string; state: ServerState; items: () => MenuItem[] } | null;
  /** The address field: what it shows (a path after the chip), what is typed, and going there. */
  address: string;
  placeholder: string;
  typed: string;
  onType: (v: string) => void;
  onGo: () => void;
  onOpenOutside: (() => void) | null;
  pointing: boolean;
  canPoint: boolean;
  pointLabel: string;
  onPoint: () => void;
  device: DeviceKind;
  onDevice: (d: DeviceKind) => void;
  canShoot: boolean;
  shootLabel: string;
  onShoot: () => void;
  more: () => MenuItem[];
}

/** One row: ‹ › ⟳ · the address with its server chip · Point at it · Desktop/Tablet/Phone · camera · ··· (frame 1; frame 9 narrow). */
export function Toolbar(p: ToolbarProps) {
  const devices: { k: DeviceKind; icon: IconName; label: string }[] = [
    { k: "desktop", icon: "monitor", label: "Desktop" },
    { k: "tablet", icon: "tablet", label: "Tablet" },
    { k: "phone", icon: "phone", label: "Phone" },
  ];
  return (
    <form
      className="bp-bar browser-bar"
      role="toolbar"
      aria-label="Browser"
      onSubmit={(e) => {
        e.preventDefault();
        p.onGo();
      }}
    >
      <TB icon="navBack" label="Back" keys="⌘[" onClick={p.onBack} disabled={!p.canBack} />
      {!p.narrow && <TB icon="navForward" label="Forward" keys="⌘]" onClick={p.onForward} disabled={!p.canForward} />}
      <TB icon="navReload" label="Reload" keys="⌘R" onClick={p.onReload} />
      <div className={`bp-addr ${p.chip ? "" : "plain"}`}>
        {p.chip && (
          <MenuButton label={`Dev server on port ${p.chip.port}: switch, restart, see the log`} className="bp-srv" items={p.chip.items} width={300}>
            <SrvDot s={p.chip.state} />
            <span>:{p.chip.port}</span>
            <Icon name="chevronDown" size={11} />
          </MenuButton>
        )}
        <input className="browser-url bp-url" value={p.typed || p.address} spellCheck={false} aria-label="Address" placeholder={p.placeholder} onChange={(e) => p.onType(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        {p.onOpenOutside && !p.narrow && (
          <button type="button" className="bp-ib" title="Open in your browser" aria-label="Open in your browser" onClick={p.onOpenOutside}>
            <Icon name="external" size={12} />
          </button>
        )}
      </div>
      <TB icon="navPoint" label={p.pointing ? "Stop pointing" : p.pointLabel} keys={p.pointing ? "Esc" : undefined} on={p.pointing} disabled={!p.canPoint} onClick={p.onPoint} className="bp-point" />
      {!p.narrow && (
        <span className="bp-seg" role="radiogroup" aria-label="Device">
          {devices.map((d) => (
            <button key={d.k} type="button" role="radio" aria-checked={p.device === d.k} aria-label={d.label} title={d.label} className={p.device === d.k ? "on" : ""} onClick={() => p.onDevice(d.k)}>
              <Icon name={d.icon} size={14} />
            </button>
          ))}
        </span>
      )}
      {!p.narrow && <TB icon="camera" label={p.shootLabel} onClick={p.onShoot} disabled={!p.canShoot} />}
      <MenuButton label="More browser actions" className="bp-tb bp-more" icon="more" end width={292} maxHeight={760} items={p.more} />
    </form>
  );
}

/** Under the toolbar while a phone or tablet is shown: which one, its size, rotate and zoom (frame 4). */
export function DeviceBar({ kind, device, rotated, zoom, scale, onDevice, onRotate, onZoom }: { kind: DeviceKind; device: Device; rotated: boolean; zoom: number; scale: number; onDevice: (id: string) => void; onRotate: () => void; onZoom: (z: number) => void }) {
  const size = deviceSize(device, rotated);
  return (
    <div className="bp-under bp-dbar">
      <MenuButton
        label="Device"
        className="bp-pick"
        width={200}
        items={() => DEVICES.filter((d) => d.kind === kind).map((d) => ({ label: d.name, hint: `${d.w} × ${d.h}`, checked: d.id === device.id, onSelect: () => onDevice(d.id) }))}
      >
        {device.name}
        <Icon name="chevronDown" size={11} />
      </MenuButton>
      <span className="bp-mu bp-mono">
        {size.w} × {size.h}
      </span>
      <TB icon="rotate" label="Rotate" keys="⌘⇧R" on={rotated} onClick={onRotate} className="sm" />
      <span className="bp-dv" />
      <MenuButton label="Zoom" className="bp-pick" width={140} items={() => [0, 0.5, 0.75, 1].map((z) => ({ label: z ? `${z * 100}%` : "Fit", checked: zoom === z, onSelect: () => onZoom(z) }))}>
        {Math.round(scale * 100)}%
        <Icon name="chevronDown" size={11} />
      </MenuButton>
    </div>
  );
}

/** While pointing: what to do, and how to stop (frame 2). */
export function PointHint({ onStop }: { onStop: () => void }) {
  return (
    <div className="bp-under bp-hint" role="status">
      <Icon name="navPoint" size={13} />
      <span>Click any part of the page to leave a note on it</span>
      <span className="bp-sp" />
      <button type="button" className="bp-link" onClick={onStop}>
        <kbd>Esc</kbd> to stop
      </button>
    </div>
  );
}

export interface FootProps {
  narrow: boolean;
  /** Under 640 wide: the command and the version's name give way. */
  compact?: boolean;
  state: ServerState;
  exitCode?: number | null;
  command?: string;
  /** "Reloaded 2s ago" for a moment after a save landed, else "Reloads on save" while it runs. */
  reloaded: string | null;
  version: { label: string; name: string; older: boolean; newer: boolean } | null;
  onOlder: () => void;
  onNewer: () => void;
  comparing: boolean;
  onCompare: () => void;
  errors: number;
  warns: number;
  drawer: boolean;
  onConsole: () => void;
}

/** The quiet row at the foot: the server's state, the versions, the console with its red count (frames 1, 3, 7, 9). */
export function Foot(p: FootProps) {
  return (
    <div className="bp-foot">
      <span className={`bp-fs sv-${p.state}`} title={p.command || undefined}>
        <SrvDot s={p.state} />
        <span>{stateWords(p.state, p.exitCode)}</span>
        {!p.narrow && !p.compact && p.command && p.state !== "none" && <code>{p.command}</code>}
        {p.state === "run" && !p.narrow && (
          <span className={`bp-rl ${p.reloaded ? "pulse" : ""}`}>
            <Icon name="zap" size={11} />
            {p.reloaded ?? "Reloads on save"}
          </span>
        )}
      </span>
      <span className="bp-sp" />
      {p.version && (
        <span className="bp-fver">
          {!p.narrow && (
            <button type="button" className="bp-ib" aria-label="Older version" title="Older version" disabled={!p.version.older} onClick={p.onOlder}>
              <Icon name="navBack" size={12} />
            </button>
          )}
          <b>{p.narrow ? p.version.label.replace(/ of \d+$/, "") : p.version.label}</b>
          {!p.narrow && !p.compact && <span className="bp-mu bp-vname">{p.version.name}</span>}
          {!p.narrow && (
            <button type="button" className="bp-ib" aria-label="Newer version" title="Newer version" disabled={!p.version.newer} onClick={p.onNewer}>
              <Icon name="navForward" size={12} />
            </button>
          )}
          {!p.narrow && (
            <button type="button" className={`bp-fbtn ${p.comparing ? "on" : ""}`} aria-pressed={p.comparing} onClick={p.onCompare}>
              <Icon name="splitView" size={12} />
              Compare
            </button>
          )}
        </span>
      )}
      <button type="button" className={`bp-fbtn bp-cons ${p.drawer ? "on" : ""}`} aria-label={`Console, ${p.errors} error${p.errors === 1 ? "" : "s"}`} aria-expanded={p.drawer} onClick={p.onConsole}>
        <Icon name="consoleBox" size={12} />
        {!p.narrow && "Console"}
        {p.errors > 0 ? <span className="bp-bad">{p.errors > 99 ? "99+" : p.errors}</span> : p.warns > 0 ? <span className="bp-mu">{p.warns}</span> : null}
      </button>
    </div>
  );
}

/** A file:line that opens the file in Friday at that line. */
export function SourceLink({ label, onOpen, className = "" }: { label: string; onOpen: () => void; className?: string }) {
  return (
    <button type="button" className={`bp-src ${className}`} title={`Open ${label}`} onClick={onOpen}>
      {label}
    </button>
  );
}

/** The dev server stopped by itself (frame 7): the last good page greyed behind, the log's tail with its error, Restart. */
export function CrashCard({ command, exitCode, log, onRestart, onAsk, askName, onFullLog, busy, linkify }: { command: string; exitCode?: number | null; log: string[]; onRestart: () => void; onAsk: (() => void) | null; askName: string; onFullLog: () => void; busy: boolean; linkify: (line: string) => ReactNode }) {
  const tail = log.filter((l) => l.trim()).slice(-8);
  return (
    <div className="bp-crash" role="alert">
      <div className="bp-cr-h">
        <SrvDot s="crash" />
        <b>The dev server stopped</b>
      </div>
      <p className="bp-cr-p">
        <code>{command}</code> exited{exitCode !== undefined && exitCode !== null ? ` with code ${exitCode}` : ""}. The page below is the last one that loaded.
      </p>
      {tail.length > 0 && (
        <pre className="bp-cr-log">
          {tail.map((l, i) => (
            <div key={i} className={/error|exception|failed|cannot|not found/i.test(l) ? "err" : ""}>
              {linkify(l)}
            </div>
          ))}
        </pre>
      )}
      <div className="bp-cr-a">
        <button type="button" className="btn primary small" onClick={onRestart} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="refresh" size={13} />} Restart
        </button>
        {onAsk && (
          <button type="button" className="btn ghost small" onClick={onAsk}>
            Ask {askName} to fix
          </button>
        )}
        <span className="bp-sp" />
        <button type="button" className="bp-link" onClick={onFullLog}>
          Full log
        </button>
      </div>
    </div>
  );
}

/** Nothing running yet (frame 8): the detected command as the one primary, the project's other scripts, servers already running. */
export function EmptyStart({ guess, others, running, elsewhere, onStart, onOpen, busy, staticOk, onStatic }: { guess: StartGuess | null; others: string[]; running: { url: string; command: string; ready: boolean }[]; elsewhere: { url: string; command: string; ready: boolean }[]; onStart: (script?: string) => void; onOpen: (url: string) => void; busy: string; staticOk: boolean; onStatic: () => void }) {
  const row = (x: { url: string; command: string; ready: boolean }) => (
    <button key={x.url} type="button" className="bp-em-r" onClick={() => onOpen(x.url)}>
      <SrvDot s={x.ready ? "run" : "start"} />
      <code>{x.url.replace(/^https?:\/\//, "")}</code>
      <span className="bp-mu">{x.command}</span>
      <span className="bp-sp" />
      <Icon name="arrowRight" size={13} />
    </button>
  );
  return (
    <div className="bp-empty">
      <span className="bp-em-tile" aria-hidden="true">
        <Icon name="webBrowser" size={18} />
      </span>
      <b className="bp-em-t">{running.length ? "Open your app" : "Nothing running yet"}</b>
      <span className="bp-em-p">Start the app and it shows here. The agents browse here too, and their pages open as tabs.</span>
      {guess && (
        <div className="bp-em-cmd">
          <span className="bp-em-ci">
            <code>{guess.command}</code>
            <span className="bp-mu">
              from package.json{guess.framework ? ` · ${guess.framework}` : ""}
              {guess.port ? ` · usually :${guess.port}` : ""}
            </span>
          </span>
          <button type="button" className="btn primary small" disabled={!!busy} onClick={() => onStart(guess.script)}>
            {busy === guess.script ? <span className="spinner" /> : <Icon name="play" size={13} />} Start the dev server
          </button>
        </div>
      )}
      {(others.length > 0 || (staticOk && !guess)) && (
        <div className="bp-em-sec">
          <span className="bp-em-l">Other scripts</span>
          <div className="bp-em-row">
            {others.map((s) => (
              <button key={s} type="button" className="btn ghost small" disabled={!!busy} onClick={() => onStart(s)}>
                {busy === s ? <span className="spinner" /> : <Icon name="play" size={12} />} npm run {s}
              </button>
            ))}
            {staticOk && (
              <button type="button" className="btn ghost small" disabled={!!busy} onClick={onStatic}>
                <Icon name="file" size={12} /> Serve the folder
              </button>
            )}
          </div>
        </div>
      )}
      {running.length > 0 && (
        <div className="bp-em-sec" aria-label="Running here">
          <span className="bp-em-l">Running here</span>
          {running.map(row)}
        </div>
      )}
      {elsewhere.length > 0 && (
        <div className="bp-em-sec" aria-label="Elsewhere on this computer">
          <span className="bp-em-l">Already running on this computer</span>
          {elsewhere.slice(0, 5).map(row)}
        </div>
      )}
      {!guess && !running.length && !elsewhere.length && !staticOk && <p className="bp-em-q">Type an address above, such as localhost:3000, or ask an agent to start the app.</p>}
    </div>
  );
}

/** The note on a picked part (frame 2): its picture, where it lives, the words, who gets it, Send. */
export function PointNote({ pos, selector, place, shot, agents, to, onTo, onSend, onCancel, sending, error, onOpenPlace }: { pos: { left: number; top: number }; selector: string; place: string | null; shot: string | null; agents: AgentRef[]; to: string; onTo: (lane: string) => void; onSend: (text: string) => void; onCancel: () => void; sending: boolean; error: string; onOpenPlace: (() => void) | null }) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement | null>(null);
  const who = agents.find((a) => a.lane === to)?.name ?? agents[0]?.name ?? "the agent";
  const send = () => text.trim() && !sending && onSend(text);
  return (
    <form
      className="bp-pnote"
      style={{ left: pos.left, top: pos.top }}
      aria-label="Note on what you pointed at"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="bp-pn-h">
        <code title={selector}>{selector.split(" > ").slice(-2).join(" > ")}</code>
        <span className="bp-sp" />
        {place && onOpenPlace && <SourceLink label={place.replace(/^.*\//, "")} onOpen={onOpenPlace} />}
      </div>
      {shot && <img className="bp-pn-shot" src={shot} alt="What you pointed at" />}
      <textarea
        ref={area}
        autoFocus
        rows={2}
        maxLength={2000}
        placeholder="What should change here?"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      {error && <p className="bp-pn-err">{error}</p>}
      <div className="bp-pn-f">
        {agents.length > 1 ? (
          <MenuButton label="Who gets the note" className="bp-to" width={220} items={() => agents.map((a) => ({ label: a.name, checked: a.lane === to, ...(a.running ? { hint: "Working" } : {}), onSelect: () => onTo(a.lane) }))}>
            To <b>{who}</b>
            <Icon name="chevronDown" size={11} />
          </MenuButton>
        ) : (
          <span className="bp-to">
            To <b>{who}</b>
          </span>
        )}
        <span className="bp-sp" />
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary small" disabled={!text.trim() || sending} title={`Send · ${shortcut("⌘↵")}`}>
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </form>
  );
}

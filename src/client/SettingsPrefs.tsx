import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { useAppVersion } from "./AppUpdate.js";
import { isLocal } from "./edition.js";
import { ShortcutList } from "./Shortcuts.js";
import { openOutside } from "./openOutside.js";
import { REPO_URL } from "./whats-new.js";
import {
  chooseNotifications,
  chooseReduceMotion,
  chooseGlass,
  glassOn,
  chooseTextSize,
  chooseTheme,
  exportPrefs,
  importPrefs,
  notificationsOn,
  reduceMotion,
  resetPrefs,
  textSize,
  themeChoice,
  type TextSize,
  type ThemeChoice,
  chimeOn,
  chooseDoneChime,
  doneChimeOn,
  chooseChime,
  chooseSessionLayout,
  sessionLayout,
  type SessionLayout,
  ACCENTS,
  accent,
  chooseAccent,
  chooseContrast,
  contrast,
  type Accent,
  type Contrast,
} from "./prefs.js";
import { chime, doneChime } from "./chime.js";
import { applyFonts, applyTheme, FRIDAY_PALETTES, forgetTheme, keepTheme, PRESETS, readFonts, readTheme, readThemeFile, savedThemes, themeFile, themeFromPalette, type CustomTheme, type Fonts, type Palette } from "./theme.js";
import { Icon } from "./icons.js";
import { Skeleton } from "./ui.js";
import { DownloadIcon, ExternalLinkIcon, UploadIcon } from "lucide-react";
import { chooseLimitAlerts, limitAlertsOn } from "./limitHistory.js";
import { Note } from "@/components/dass";
import { Kbd as KitKbd } from "@/components/affect";
import { Button, Input, Switch, Choice } from "./settings-kit.js";
import { sendFeedback } from "./feedback.js";
import { healthRows } from "./health-line.js";
import { openSettings } from "./openSettings.js";
import type { Health } from "../diagnostics.js";
import { SetDialog, SetMore, SetRow, Status } from "./settings/kit.js";

/**
 * The settings that are about this device rather than the account: how it looks, what may interrupt you, which keys do what,
 * how to carry all of that somewhere else, and which Friday this is. Since the redesign (Arun, 2026-12-04: "your mockups of
 * settings ... is good") each is a row of its own, or the control alone, so General's cards and the search's results (settings/
 * registry.tsx) draw the same thing; what each one stores is as it was.
 */

// ── Appearance ──────────────────────────────────────────────────────────

/** The look as chosen, following changes made outside Settings (the sidebar's light/dark button, another window). */
function useLook() {
  const [theme, setTheme] = useState<ThemeChoice>(themeChoice);
  const [custom, setCustom] = useState<CustomTheme | null>(readTheme);
  const [glass, setGlass] = useState(glassOn);
  useEffect(() => {
    const follow = () => (setTheme(themeChoice()), setCustom(readTheme()), setGlass(glassOn()));
    const mo = new MutationObserver(follow);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    addEventListener("friday:theme", follow);
    addEventListener("storage", follow);
    return () => (mo.disconnect(), removeEventListener("friday:theme", follow), removeEventListener("storage", follow));
  }, []);
  return { theme, custom, glass };
}

type Look = ThemeChoice | "frosted";
/**
 * System, Light, Dark or Frosted (Arun, 2026-11-16: Frosted "like a theme instead of a toggle"): the system's light or dark,
 * frosted. With a colour theme on none is pressed; picking one goes back to Friday's own colours.
 */
export function ThemeControl() {
  const { theme, custom, glass } = useLook();
  const value: Look | "custom" = custom ? "custom" : glass ? "frosted" : theme;
  const pick = (v: Look) => {
    const base = v === "frosted" ? "system" : v;
    applyTheme(null);
    chooseTheme(base);
    chooseGlass(v === "frosted");
  };
  return (
    <Choice<Look>
      label="Theme"
      value={value as Look}
      onChange={pick}
      options={[
        ["system", "System"],
        ["light", "Light"],
        ["dark", "Dark"],
        ["frosted", "Frosted"],
      ]}
    />
  );
}

/** What says why the theme pick may not show: a colour theme from More, or a backdrop that decides light or dark. */
export function themeSub(): ReactNode {
  const custom = readTheme();
  if (custom) return `${custom.name} is on. Picking one here goes back to Friday's colours.`;
  if (typeof document !== "undefined" && document.documentElement.classList.contains("backdrop")) return "A backdrop is on, so it decides light or dark.";
  return undefined;
}

const ACCENT_NAMES: Record<Accent, string> = { cobalt: "Cobalt (Friday's own)", ink: "Ink", violet: "Violet", indigo: "Indigo", teal: "Teal", rose: "Rose" };

export function AccentControl() {
  const [tint, setTint] = useState<Accent>(accent);
  return (
    <div className="accent-picks" role="radiogroup" aria-label="Accent">
      {ACCENTS.map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={tint === a}
          aria-label={ACCENT_NAMES[a]}
          title={ACCENT_NAMES[a]}
          className="accent-pick"
          data-accent-swatch={a}
          data-on={tint === a || undefined}
          onClick={() => (setTint(a), chooseAccent(a))}
        />
      ))}
    </div>
  );
}

export function TextSizeControl() {
  const [size, setSize] = useState<TextSize>(textSize);
  return (
    <Choice<TextSize>
      label="Text size"
      value={size}
      onChange={(v) => (setSize(v), chooseTextSize(v))}
      options={[
        ["90", "Compact"],
        ["100", "Default"],
        ["110", "Large"],
        ["120", "Larger"],
      ]}
    />
  );
}

export function ContrastControl() {
  const [firm, setFirm] = useState<Contrast>(contrast);
  return (
    <Choice<Contrast>
      label="Contrast"
      value={firm}
      onChange={(v) => (setFirm(v), chooseContrast(v))}
      options={[
        ["standard", "Standard"],
        ["more", "More"],
      ]}
    />
  );
}

export function LayoutControl() {
  const [layout, setLayout] = useState<SessionLayout>(sessionLayout);
  return (
    <Choice<SessionLayout>
      label="Session layout"
      value={layout}
      onChange={(v) => (setLayout(v), chooseSessionLayout(v))}
      options={[
        ["focus", "Focus"],
        ["classic", "Classic"],
      ]}
    />
  );
}

export function ReduceMotionControl() {
  const [calm, setCalm] = useState(reduceMotion);
  return <Switch aria-label="Reduce motion" checked={calm} onCheckedChange={(on) => (setCalm(on), chooseReduceMotion(on))} />;
}

/** Interface font or Code font: a name, from this computer or Google Fonts; one nothing has is said under it. */
export function FontRow({ which }: { which: keyof Fonts }) {
  const [fonts, setFonts] = useState<Fonts>(readFonts);
  const [miss, setMiss] = useState("");
  const now = useRef(fonts);
  now.current = fonts;
  const label = which === "ui" ? "Interface font" : "Code font";
  const fallback = which === "ui" ? "Geist" : "Geist Mono";
  const set = (value: string) => {
    const name = value.trim();
    const next = { ...readFonts(), [which]: name || undefined } as Fonts;
    if (!next.ui) delete next.ui;
    if (!next.code) delete next.code;
    setFonts(next);
    applyFonts(next);
    setMiss("");
    if (name) void fontFound(name).then((ok) => now.current[which] === name && setMiss(ok ? "" : name));
  };
  return (
    <SetRow label={label} setting={which === "ui" ? "font-ui" : "font-code"} sub={miss ? <span className="set-row-sub-bad">No font called “{miss}” here or on Google Fonts, so {fallback} shows.</span> : undefined}>
      <Input
        value={fonts[which] ?? ""}
        placeholder={fallback}
        aria-label={label}
        aria-invalid={!!miss || undefined}
        className={which === "code" ? "w-48 font-mono" : "w-48"}
        onChange={(e) => setFonts({ ...fonts, [which]: e.target.value })}
        onBlur={(e) => set(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && set((e.target as HTMLInputElement).value)}
      />
    </SetRow>
  );
}

/**
 * Colour themes (Arun, 2026-10-26: "building custom themes and stuff in the appearance page"): Friday's own, the ones people ask
 * for by name, and yours, made from a few colours or brought from VS Code or a friend's file. Under General › Appearance › More.
 */
export function ColourThemesRow() {
  const { theme, custom: on } = useLook();
  const [custom, setCustom] = useState<CustomTheme | null>(on);
  useEffect(() => setCustom(on), [on]);
  const [open, setOpen] = useState(() => !!readTheme());
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<CustomTheme[]>(savedThemes);
  // A theme of yours just deleted, with Undo beside the line that says so (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
  const [gone, setGone] = useState<{ t: CustomTheme; wasOn: boolean } | null>(null);
  const [making, setMaking] = useState<{ palette: Palette; id?: string } | null>(null);
  const use = (t: CustomTheme | null) => (applyTheme(t), setCustom(t), setErr(""));
  const importTheme = async (file: File | undefined) => {
    if (!file) return;
    setErr("");
    try {
      const t = readThemeFile(JSON.parse(await file.text()));
      if (!t) return setErr("That file isn't a theme: neither one of Friday's nor a VS Code colour theme (it has no colors).");
      const list = keepTheme(t);
      setMine(list);
      use(list[0]!);
    } catch {
      setErr("Couldn't read that file as JSON.");
    }
  };
  const share = (t: CustomTheme) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([themeFile(t)], { type: "application/json" }));
    a.download = `${t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "theme"}.friday-theme.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <SetRow label="Colour themes" setting="colour-themes" meta={custom ? `${custom.name} on` : undefined} stack={open}>
      {!open ? (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Browse
        </Button>
      ) : (
        <>
          <div className="thm-grid" role="radiogroup" aria-label="Colour theme">
            <ThemeCard name="Friday" on={!custom} onPick={() => use(null)} swatch={theme === "light" || (theme === "system" && matchMedia("(prefers-color-scheme: light)").matches) ? FRIDAY_PALETTES.light : FRIDAY_PALETTES.dark} />
            {mine.map((t) => (
              <ThemeCard
                key={t.id}
                name={t.name}
                on={custom?.id === t.id}
                onPick={() => use(t)}
                swatch={t.palette ?? t}
                actions={
                  <>
                    {t.palette && (
                      <button type="button" className="icon-btn tiny" title={`Change ${t.name}`} aria-label={`Change ${t.name}`} onClick={() => setMaking({ palette: t.palette!, id: t.id! })}>
                        <Icon name="pencil" size={12} />
                      </button>
                    )}
                    <button type="button" className="icon-btn tiny" title={`Save ${t.name} as a file to share`} aria-label={`Export ${t.name}`} onClick={() => share(t)}>
                      <Icon name="download" size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn tiny"
                      title={`Delete ${t.name}`}
                      aria-label={`Delete ${t.name}`}
                      onClick={() => {
                        setGone({ t, wasOn: custom?.id === t.id });
                        setMine(forgetTheme(t.id!));
                        if (custom?.id === t.id) use(null);
                      }}
                    >
                      <Icon name="trash" size={12} />
                    </button>
                  </>
                }
              />
            ))}
            {PRESETS.map((t) => (
              <ThemeCard key={t.id} name={t.name} on={custom?.id === t.id} onPick={() => use(t)} swatch={t.palette!} />
            ))}
          </div>
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setMaking({ palette: { ...(custom?.palette ?? (document.documentElement.classList.contains("dark") ? FRIDAY_PALETTES.dark : FRIDAY_PALETTES.light)), name: custom?.palette ? `${custom.name} (mine)` : "My theme" } })}>
              <Icon name="plus" size={16} /> Make your own
            </Button>
            <label className="btn small ghost" style={{ cursor: "pointer" }} title="One of Friday's theme files, or a VS Code colour theme">
              <UploadIcon className="size-4" /> Import a theme file
              <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => (void importTheme(e.target.files?.[0]), (e.target.value = ""))} />
            </label>
            {custom && !custom.id?.startsWith("mine:") && (
              <Button variant="ghost" size="sm" onClick={() => share(custom)}>
                <DownloadIcon className="size-4" /> Export this one
              </Button>
            )}
          </span>
          {gone && (
            <span className="set-note text-[13px] text-[var(--text-muted)]" role="status">
              Deleted {gone.t.name}.{" "}
              <Button
                variant="link"
                size="xs"
                autoFocus
                className="h-auto px-0 text-[13px] text-[var(--ink)] underline"
                onClick={() => {
                  const list = keepTheme(gone.t);
                  setMine(list);
                  if (gone.wasOn) use(list[0]!);
                  setGone(null);
                }}
              >
                Undo
              </Button>
            </span>
          )}
          {making && (
            <ThemeMaker
              start={making.palette}
              onCancel={() => {
                setMaking(null);
                // The live preview put away: whatever was chosen before comes back.
                const kept = readTheme();
                applyTheme(kept, false);
                if (!kept) chooseTheme(themeChoice());
              }}
              onSave={(p) => {
                setGone(null);
                const list = keepTheme(themeFromPalette(p, making.id));
                setMine(list);
                use(list[0]!);
                setMaking(null);
              }}
            />
          )}
          {err && <Note ok={false}>{err}</Note>}
        </>
      )}
    </SetRow>
  );
}

/** One theme in the gallery: a small picture of the window in its colours, and its name. */
function ThemeCard({ name, on, onPick, swatch, actions }: { name: string; on: boolean; onPick: () => void; swatch: Palette | CustomTheme; actions?: ReactNode }) {
  const c =
    "bg" in swatch
      ? { bg: swatch.bg, side: swatch.sidebar ?? swatch.bg, ink: swatch.ink, accent: swatch.accent, muted: `color-mix(in srgb, ${swatch.ink} 40%, ${swatch.bg})` }
      : { bg: swatch.vars["--bg"], side: swatch.vars["--sidebar"], ink: swatch.vars["--ink"], accent: swatch.vars["--accent"], muted: swatch.vars["--text-muted"] };
  return (
    <div className="thm-card" data-on={on || undefined}>
      <button type="button" role="radio" aria-checked={on} className="thm-pick" onClick={onPick} title={on ? `${name} is on` : `Use ${name}`}>
        <span className="thm-swatch" style={{ background: c.bg }} aria-hidden>
          <span className="thm-side" style={{ background: c.side }} />
          <span className="thm-lines">
            <i style={{ background: c.ink, width: "70%" }} />
            <i style={{ background: c.muted, width: "48%" }} />
            <i className="thm-pill" style={{ background: c.accent }} />
          </span>
        </span>
        <span className="thm-name" title={name}>
          {on && <Icon name="check" size={12} />}
          <span className="thm-name-text">{name}</span>
        </span>
      </button>
      {actions && <span className="thm-acts">{actions}</span>}
    </div>
  );
}

const MAKER_COLOURS: [keyof Palette, string][] = [
  ["bg", "Background"],
  ["sidebar", "Sidebar"],
  ["ink", "Text"],
  ["accent", "Accent"],
  ["green", "Done and added"],
  ["amber", "Waiting"],
  ["red", "Errors and removed"],
];

/**
 * The maker's Light or Dark: the colours picked here stay; the surfaces (background, sidebar, text) not picked take the other
 * look's, as they must for light or dark to mean anything; accent and status colours that came with the theme stay, unless they
 * were Friday's own defaults, which follow the look.
 */
export function flipPalette(x: Palette, dark: boolean, picked: ReadonlySet<keyof Palette>): Palette {
  if (x.dark === dark) return x;
  const was = FRIDAY_PALETTES[x.dark ? "dark" : "light"];
  const to = FRIDAY_PALETTES[dark ? "dark" : "light"];
  const out: Palette = { ...to, name: x.name, ...(x.tokens ? { tokens: x.tokens } : {}) };
  for (const k of ["bg", "sidebar", "ink", "accent", "green", "red", "amber"] as const) {
    const v = x[k];
    if (!v) continue;
    const surface = k === "bg" || k === "sidebar" || k === "ink";
    if (picked.has(k) || (!surface && v.toLowerCase() !== (was[k] ?? "").toLowerCase())) out[k] = v;
  }
  return out;
}

/**
 * Whether a font by this name is here: installed, or come from Google Fonts. A name nothing has draws in the fallback, so text in
 * it measures as the fallback does in both a serif and a monospace fallback.
 */
async function fontFound(name: string): Promise<boolean> {
  if (typeof document === "undefined") return true;
  const fam = `"${name.replace(/"/g, "")}"`;
  // A Google Fonts sheet the name may have asked for (theme.ts applyFonts): given a moment to come and its faces to load.
  await new Promise((r) => setTimeout(r, 900));
  try {
    await Promise.race([document.fonts.load(`16px ${fam}`), new Promise((r) => setTimeout(r, 2500))]);
  } catch {
    /* measured below all the same */
  }
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return true;
  const sample = "mmmmmmmmmmlli1WQ@#0";
  const width = (font: string) => ((c.font = font), c.measureText(sample).width);
  return ["monospace", "serif"].some((fb) => width(`32px ${fam}, ${fb}`) !== width(`32px ${fb}`));
}

/** Four colours (and three more if you like) into a whole theme, shown on the app as you pick them. */
function ThemeMaker({ start, onCancel, onSave }: { start: Palette; onCancel: () => void; onSave: (p: Palette) => void }) {
  const [p, setP] = useState<Palette>(start);
  // Live, without keeping it: Cancel puts back what was there.
  useEffect(() => applyTheme(themeFromPalette(p), false), [p]);
  const picked = useRef(new Set<keyof Palette>());
  const set = (k: keyof Palette, v: string) => (k !== "name" && picked.current.add(k), setP((x) => ({ ...x, [k]: v })));
  const flip = (dark: boolean) => setP((x) => flipPalette(x, dark, picked.current));
  const fresh = useRef(false);
  return (
    <div className="thm-maker" role="group" aria-label="Make a theme">
      <div className="thm-maker-head">
        <span className="flex items-center gap-2">
          {/* Its name is a suggestion to type over: taken whole on focus (QA round 2, verify-report: "My themeA really long…"). */}
          <Input
            value={p.name}
            maxLength={60}
            aria-label="Theme name"
            className="w-56"
            autoFocus
            onFocus={(e) => ((fresh.current = true), e.currentTarget.select())}
            onMouseUp={(e) => fresh.current && ((fresh.current = false), e.preventDefault())}
            onChange={(e) => set("name", e.target.value)}
          />
          {p.name.length >= 50 && <span className={`inline-edit-left${p.name.length >= 60 ? " full" : ""}`} aria-live="polite">{p.name.length >= 60 ? "60 max" : 60 - p.name.length}</span>}
        </span>
        <Choice<"dark" | "light">
          label="Light or dark"
          value={p.dark ? "dark" : "light"}
          onChange={(v) => flip(v === "dark")}
          options={[
            ["dark", "Dark"],
            ["light", "Light"],
          ]}
        />
      </div>
      <div className="thm-maker-colours">
        {MAKER_COLOURS.map(([k, label]) => {
          const v = (p[k] as string | undefined) ?? (k === "sidebar" ? p.bg : "#888888");
          return (
            <label key={k} className="thm-colour">
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#888888"} onChange={(e) => set(k, e.target.value)} aria-label={label} />
              <span>
                {label}
                <code>{v}</code>
              </span>
            </label>
          );
        })}
      </div>
      <div className="thm-maker-foot">
        <span className="muted small">Shown as you pick. Export makes a file to share.</span>
        <span className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" disabled={!p.name.trim()} onClick={() => onSave({ ...p, name: p.name.trim() })}>
            Save theme
          </Button>
        </span>
      </div>
    </div>
  );
}

// ── Notifications ───────────────────────────────────────────────────────

/** Whether this window may show notifications, followed as it changes. */
function usePermission(): [NotificationPermission | "unsupported", (p: NotificationPermission) => void] {
  const supported = typeof Notification !== "undefined";
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(supported ? Notification.permission : "unsupported");
  return [perm, setPerm];
}

/**
 * Alert me when I'm away, with what stops it: "Blocked by macOS" (or the browser) and how to allow it, an Allow button while it
 * hasn't been asked, and Send a test once it is allowed (Arun, 2026-11-18).
 */
export function AwayRow() {
  const [on, setOn] = useState(notificationsOn);
  const [perm, setPerm] = usePermission();
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const desk = typeof window !== "undefined" && !!window.fridayDesktop;
  const blocked = perm === "denied";
  return (
    <SetRow
      label="Alert me when I'm away"
      setting="away"
      badge={on && blocked ? <Status tone="warn">{desk ? `Blocked by ${mac ? "macOS" : "the system"}` : "Blocked"}</Status> : undefined}
      sub={on && blocked ? (desk && mac ? "Allow Friday in System Settings › Notifications." : "Allow notifications for Friday in your browser or system settings.") : perm === "unsupported" && on ? "This window can't show notifications." : undefined}
      help="A banner when a session needs you or an agent finishes, while you're in another app. Off, the sidebar still marks sessions that need you."
    >
      <AwayControl on={on} setOn={setOn} perm={perm} setPerm={setPerm} />
    </SetRow>
  );
}

export function AwayControl(p: { on?: boolean; setOn?: (v: boolean) => void; perm?: NotificationPermission | "unsupported"; setPerm?: (v: NotificationPermission) => void } = {}) {
  const [own, setOwn] = useState(notificationsOn);
  const [ownPerm, setOwnPerm] = usePermission();
  const on = p.on ?? own;
  const setOn = p.setOn ?? setOwn;
  const perm = p.perm ?? ownPerm;
  const setPerm = p.setPerm ?? setOwnPerm;
  return (
    <>
      {on && perm === "default" && (
        <Button variant="outline" size="sm" onClick={() => void Notification.requestPermission().then(setPerm)}>
          Allow
        </Button>
      )}
      {on && perm === "granted" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            try {
              const n = new Notification("Friday", { body: "Notifications are on. You'll get one when an agent needs you or finishes while you're in another app.", tag: "friday-test" });
              n.onclick = () => (window.focus(), n.close());
            } catch {
              setPerm("denied");
            }
          }}
        >
          Send a test
        </Button>
      )}
      <Switch aria-label="Alert me when I'm away" checked={on} onCheckedChange={(v) => (setOn(v), chooseNotifications(v))} />
    </>
  );
}

function PlayButton({ label, play }: { label: string; play: () => void }) {
  return (
    <button type="button" className="set-play" aria-label={label} title="Play" onClick={play}>
      <Icon name="play" size={14} />
    </button>
  );
}

export function ChimeControl() {
  const [sound, setSound] = useState(chimeOn);
  return (
    <>
      <PlayButton label="Play the needs-you chime" play={() => chime()} />
      <Switch aria-label="Chime when something needs me" checked={sound} onCheckedChange={(v) => (setSound(v), chooseChime(v), v && chime())} />
    </>
  );
}

export function DoneSoundControl() {
  const [sound, setSound] = useState(doneChimeOn);
  return (
    <>
      <PlayButton label="Play the finished sound" play={() => doneChime()} />
      <Switch aria-label="Sound when an agent finishes" checked={sound} onCheckedChange={(v) => (setSound(v), chooseDoneChime(v), v && doneChime())} />
    </>
  );
}

export function LimitAlertsControl() {
  const [on, setOn] = useState(limitAlertsOn);
  return <Switch aria-label="Tell me when a 5-hour limit passes 80%" checked={on} onCheckedChange={(v) => (setOn(v), chooseLimitAlerts(v))} />;
}

/** The brief's settings (daily-brief.ts BriefSettings), read once and saved a change at a time. */
function useBriefSettings(identity: Identity): [{ doneEvery?: number; slack?: boolean } | null, (patch: Record<string, unknown>) => void, string] {
  const [s, setS] = useState<{ doneEvery?: number; slack?: boolean } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void api<{ settings: { doneEvery?: number; slack?: boolean } }>(identity, `/api/brief/settings?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")}`)
      .then((r) => setS(r.settings))
      .catch(() => {});
  }, [identity]);
  const save = (patch: Record<string, unknown>) => {
    setS((x) => ({ ...(x ?? {}), ...patch }));
    void api<{ settings: { doneEvery?: number; slack?: boolean } }>(identity, "/api/brief/settings", { method: "PUT", body: JSON.stringify(patch), headers: { "Content-Type": "application/json" } })
      .then((r) => (setS(r.settings), setErr("")))
      .catch((e: Error) => setErr(e.message || "That didn't save."));
  };
  return [s, save, err];
}

/**
 * Finished work on your phone (Arun, 2026-12-08, spec 24 wave 4: pushes for "done", not just "needs you", batched): off, each as it
 * happens, or one at most every 15, 30 or 60 minutes saying all that finished since. Every 15 minutes unless changed.
 */
export function PhoneDoneControl({ identity }: { identity: Identity }) {
  const [s, save] = useBriefSettings(identity);
  const v = String(s?.doneEvery ?? 15) as "0" | "1" | "15" | "30" | "60";
  return (
    <Choice<"0" | "1" | "15" | "30" | "60">
      label="Finished work on your phone"
      value={v}
      options={[
        ["0", "Off"],
        ["1", "Each"],
        ["15", "15 min"],
        ["30", "30 min"],
        ["60", "Hourly"],
      ]}
      onChange={(x) => save({ doneEvery: Number(x) })}
    />
  );
}

/** The morning brief as a Slack DM too, where Slack is connected (spec 24 wave 4: "optionally a Slack DM"). Off unless turned on. */
export function BriefSlackControl({ identity }: { identity: Identity }) {
  const [s, save] = useBriefSettings(identity);
  return <Switch aria-label="Morning brief in Slack" checked={!!s?.slack} onCheckedChange={(v) => save({ slack: v })} />;
}


// ── Keyboard ────────────────────────────────────────────────────────────

/** Every key that does something, in a dialog: the same list ? opens anywhere. */
export function ShortcutsControl() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="set-row-meta set-kbd-hint">
        Press <KitKbd>?</KitKbd> anywhere
      </span>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        See all
      </Button>
      <SetDialog open={open} onOpenChange={setOpen} title="Keyboard shortcuts" wide>
        <ShortcutList />
      </SetDialog>
    </>
  );
}

// ── Storage & data: backup and reset ────────────────────────────────────

/** Settings file: Import and Export, side by side, on one row. */
export function BackupRow() {
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const download = () => {
    const blob = new Blob([JSON.stringify(exportPrefs(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "friday-settings.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setNote({ ok: true, text: "Saved friday-settings.json." });
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const n = importPrefs(await f.text());
      setNote({ ok: true, text: `Imported ${n} setting${n === 1 ? "" : "s"}. Reload to see everything take effect.` });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    }
    if (file.current) file.current.value = "";
  };
  return (
    <SetRow
      label="Settings file"
      setting="backup"
      help="Theme, size, notifications and layout, to carry to another computer."
      sub={note ? <span className={note.ok ? undefined : "set-row-sub-bad"} role="status">{note.text}</span> : undefined}
    >
      <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
        <UploadIcon /> Import
      </Button>
      <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void upload(e.target.files?.[0])} />
      <Button variant="outline" size="sm" onClick={download}>
        <DownloadIcon /> Export
      </Button>
    </SetRow>
  );
}

/** Reset can be taken back, so it asks nothing first: one press, and Undo on the line that says it happened. */
export function ResetRow() {
  const [reset, setReset] = useState<{ text: string; undo?: () => void } | null>(null);
  const undoBtn = useRef<HTMLButtonElement>(null);
  const resetBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (reset?.undo) undoBtn.current?.focus();
  }, [reset]);
  return (
    <SetRow
      label="Reset settings"
      setting="reset"
      help={`Theme follows the system, Friday's own colours and fonts, default size, notifications and chime on, layout as new. ${isLocal() ? "Your sessions and coding tools" : "Your account and sessions"} are untouched.`}
      sub={
        reset ? (
          <span role="status">
            {reset.text}
            {reset.undo && (
              <>
                {" "}
                <Button variant="link" size="xs" ref={undoBtn} className="h-auto px-0 text-[12px] text-[var(--ink)] underline" onClick={reset.undo}>
                  Undo
                </Button>
              </>
            )}
          </span>
        ) : undefined
      }
    >
      <Button
        variant="destructive"
        size="sm"
        ref={resetBtn}
        onClick={() => {
          const before = JSON.stringify(exportPrefs());
          resetPrefs();
          setReset({
            text: "Settings reset.",
            undo: () => {
              try {
                // Everything was at its default already: the reset changed nothing, so there is nothing to put back.
                if (Object.keys((JSON.parse(before) as { prefs?: object }).prefs ?? {}).length) importPrefs(before);
                setReset({ text: "Settings put back as they were." });
              } catch (e) {
                setReset({ text: `Couldn't put them back: ${(e as Error).message}` });
              }
              resetBtn.current?.focus();
            },
          });
        }}
      >
        Reset
      </Button>
    </SetRow>
  );
}


// ── About ───────────────────────────────────────────────────────────────

// The website's changelog, written for people, not GitHub's list of installers (Arun, 2026-11-05).
const RELEASES = "https://github.com/AdelEddarai/adeloopcode/releases";

/** Which Friday this is: the desktop app's version and its update, or the server's own; What's new and the release notes. */
export function VersionRow() {
  const app = useAppVersion();
  const [version, setVersion] = useState("");
  useEffect(() => {
    if (app) return;
    fetch("/api/version", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { version?: string } | null) => setVersion(b?.version ?? ""))
      .catch(() => {});
  }, [!app]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = app?.current ?? version;
  return (
    <SetRow
      label={v ? `Friday ${v}` : "Friday"}
      setting="version"
      sub={app ? <span className={app.error ? "set-row-sub-bad" : undefined}>{app.said}</span> : undefined}
      help={app ? undefined : isLocal() ? "A newer one comes with the desktop app, which updates itself, or with git pull where you run it from source." : "The version this page is served from. The desktop app updates itself."}
    >
      {app?.action}
      {isLocal() && (
        <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new Event("friday:whats-new"))}>
          What's new
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={() => openOutside(RELEASES)}>
        Release notes <ExternalLinkIcon />
      </Button>
    </SetRow>
  );
}

/** How often Health is read again while it is on screen and the window is in sight. */
const HEALTH_EVERY_MS = 10_000;

/**
 * Health (spec 13 Wave 4): the last save, the disk's free space, the data folder's size, the log's size and this week's errors,
 * as one row with one badge ("All good", or what to look at) and Details for the five, each with its plain fix when it's off
 * (health-line.ts). Read again every ten seconds while on screen and the window is in sight. This computer's: the open-source
 * edition only.
 */
export function HealthRow() {
  const [h, setH] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const read = useRef<() => Promise<void>>(async () => {});
  read.current = async () => {
    try {
      const r = await fetch("/api/local/health", { credentials: "same-origin", signal: AbortSignal.timeout(15_000) });
      const b = (await r.json().catch(() => ({}))) as Health & { error?: string };
      if (!r.ok || !b.save) throw new Error(b.error || "Friday's health couldn't be read.");
      if (!live.current) return;
      setH(b);
      setError("");
    } catch (e) {
      if (!live.current) return;
      setError((e as Error).name === "TimeoutError" ? "Friday didn't answer in 15 s." : (e as Error).message || "Friday's health couldn't be read.");
    }
  };
  useEffect(() => {
    live.current = true;
    void read.current();
    const tick = () => document.visibilityState === "visible" && void read.current();
    const timer = setInterval(tick, HEALTH_EVERY_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      live.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const again = async () => {
    setBusy(true);
    await read.current();
    setBusy(false);
  };
  const rows = h ? healthRows(h) : null;
  const off = rows?.filter((r) => r.off) ?? [];
  const worst = off.find((r) => r.off!.tone === "danger") ?? off[0];
  const badge = !rows ? (error ? <Status tone="bad">Couldn't read</Status> : <Skeleton w={64} h={16} r={5} />) : worst ? <Status tone={worst.off!.tone === "danger" ? "bad" : "warn"}>{off.length === 1 ? worst.off!.word : `${off.length} to look at`}</Status> : <Status tone="ok">All good</Status>;
  return (
    <>
      <SetRow
        label="Health"
        setting="health"
        badge={badge}
        sub={error ? <span className="set-row-sub-bad">{error}{rows ? " What's shown is from the last read." : ""}</span> : undefined}
      >
        {error && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void again()}>
            {busy && <span className="spinner" aria-hidden="true" />}
            Try again
          </Button>
        )}
      </SetRow>
      {rows && (
        <SetMore label="Details" count={rows.length} open={!!worst}>
          {rows.map((r) => (
            <SetRow
              key={r.id}
              label={
                <span className="inline-flex items-center gap-2" data-health={r.id}>
                  {r.label}
                  {r.off && <Status tone={r.off.tone === "danger" ? "bad" : "warn"}>{r.off.word}</Status>}
                </span>
              }
              sub={r.text || <Skeleton w={160} h={12} r={4} />}
            >
              {r.fix && (
                <Button variant="outline" size="sm" onClick={() => (r.fix!.to === "storage" ? openSettings("storage") : void sendFeedback())}>
                  {r.fix.label}
                  {r.fix.to === "feedback" && <ExternalLinkIcon />}
                </Button>
              )}
            </SetRow>
          ))}
        </SetMore>
      )}
    </>
  );
}

/**
 * Diagnostics (spec 13): Copy puts which Friday, which system, how it's doing and the last of its log on the clipboard, redacted
 * before it leaves the server (diagnostics.ts); Show log opens the folder it's in, from the desktop app. The open-source edition only.
 */
export function DiagnosticsRow() {
  const desk = (window as { fridayDesktop?: { openIn?(target: string, path: string): Promise<{ ok: boolean; error?: string }> } }).fridayDesktop;
  const [log, setLog] = useState<{ logFile: string; shown: string; exists: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/local/diagnostics?path=1", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { logFile?: string; shown?: string; exists?: boolean } | null) => live && b?.logFile && setLog({ logFile: b.logFile, shown: b.shown || b.logFile, exists: !!b.exists }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const copy = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/local/diagnostics", { credentials: "same-origin" }).catch(() => null);
      const b = ((await r?.json().catch(() => null)) ?? {}) as { text?: string; error?: string; logFile?: string; shown?: string };
      if (!r?.ok || !b.text) throw new Error(b.error || "The diagnostics couldn't be gathered. Try again.");
      if (b.logFile) setLog({ logFile: b.logFile, shown: b.shown || b.logFile, exists: true });
      await navigator.clipboard.writeText(b.text).catch(() => {
        throw new Error("Couldn't copy to the clipboard. Try again.");
      });
      window.dispatchEvent(new CustomEvent("friday:notice", { detail: "Copied" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const show = async () => {
    if (!log || !desk?.openIn) return;
    setError("");
    const r = await desk.openIn("files", log.logFile).catch((e: Error) => ({ ok: false, error: e.message }));
    if (!r.ok) setError(r.error || "The log file couldn't be shown.");
  };
  return (
    <SetRow
      label="Diagnostics"
      setting="diagnostics"
      help="Copy puts the version, the system and the recent log on the clipboard, without keys, for a bug report."
      sub={
        error ? (
          <span className="set-row-sub-bad" role="alert">
            {error}
          </span>
        ) : log && !desk?.openIn ? (
          // Where the log is, from ~, where nothing can show the file itself (a browser).
          <>
            <code className="set-path" title={log.shown}>
              {log.shown}
            </code>
            {log.exists ? "" : " · Nothing logged yet."}
          </>
        ) : undefined
      }
    >
      {desk?.openIn && (
        <Button variant="ghost" size="sm" disabled={!log?.exists} title={log?.shown} aria-label="Show log file" onClick={() => void show()}>
          Show log
        </Button>
      )}
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void copy()} aria-label="Copy diagnostics">
        {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="copy" size={13} />}
        Copy
      </Button>
    </SetRow>
  );
}

/** Help: set up again (and the intro), send feedback, and a star. */
export function HelpRows({ onReplayTour }: { onReplayTour?: () => void }) {
  return (
    <>
      <SetRow label={isLocal() ? "Set up again" : "Guided tour"} setting="setup" help={isLocal() ? "This computer, its coding tools and GitHub, as when Friday first opened." : "A minute's walk through the parts of Friday."}>
        {/* Friday's first launch again, then the welcome it hands on to (FirstLaunch.tsx). */}
        {isLocal() && (
          <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("friday:setup", { detail: "intro" }))}>
            Play the intro
          </Button>
        )}
        {!isLocal() && (
          <Button variant="ghost" size="sm" onClick={onReplayTour}>
            Replay the tour
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => window.dispatchEvent(new Event("friday:setup"))}>
          Set up
        </Button>
      </SetRow>
      <SetRow label="Send feedback" setting="feedback">
        <Button variant="outline" size="sm" onClick={() => void sendFeedback()}>
          Open an issue <ExternalLinkIcon />
        </Button>
      </SetRow>
      {/* The open-source edition's: a star is how others find it (2026-11-25: "I want more users and stars and contributors"). */}
      {isLocal() && (
        <SetRow label="Star Friday on GitHub" setting="star">
          <Button variant="outline" size="sm" aria-label="Star on GitHub" onClick={() => openOutside(REPO_URL)}>
            <Icon name="star" size={13} /> Star
          </Button>
        </SetRow>
      )}
    </>
  );
}

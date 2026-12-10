import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch as Toggle } from "./settings-kit.js";
import { Icon } from "./icons.js";
import { MenuButton } from "./ui.js";
import { SetDialog, SetRow, SetSection, Status } from "./settings/kit.js";
import { TESTFLIGHT_URL, gotApp, markGotApp, type PhoneDevice } from "./phone-app.js";
import "./phone.css";

/**
 * Settings › Phone (local/phone.ts), a section of its own since 2026-11-24 (Arun: "create a new section in the settings page
 * specifically for phone", the setup track of designs/2026-11-24-phone-settings): get the app, pair it, its notifications, as
 * three steps until a phone is set up, then the phones and the one switch. Before, Settings › Computer › Your phone: let a phone reach the Friday on this computer, pair one with
 * the code on screen, and see and remove the phones paired. Over Wi-Fi or Tailscale, straight to this computer (Arun, 2026-10-30:
 * phone access, paired over Wi-Fi or Tailscale). Its notifications go through Friday's push service sealed, so the service can't
 * read them (local/phone-push.ts, 2026-11-12), and each phone says whether it gets them.
 */
interface State {
  on: boolean;
  listening: boolean;
  port: number | null;
  addresses: { address: string; via: "wifi" | "tailscale" }[];
  secure: boolean;
  /** Phones, and your other computers (Your computers lists those). */
  devices: PhoneDevice[];
  /** Away from this network, through Friday's relay (local/reach.ts): always on with phone access. */
  reach?: { on: boolean; connected: boolean; error?: string };
  error?: string;
}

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

/** The code as a picture to scan: an SVG of its dark modules, in the page's ink on its own light ground so any camera reads it. */
function Qr({ text, size = 176, label = "Code to scan with the Friday app on your phone" }: { text: string; size?: number; label?: string }) {
  const path = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
    return { d, n: n + 8 };
  }, [text]);
  return (
    <svg className="phone-qr" width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={path.n} height={path.n} fill="#fff" />
      <path d={path.d} fill="#111" />
    </svg>
  );
}

const STEPS = ["Get the app", "Pair it", "Notifications"] as const;

/** Copied to the clipboard, said on the button for a moment. */
function CopyButton({ text, label }: { text: string; label: string }) {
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

export function PhoneSettings() {
  const [state, setState] = useState<State | null>(null);
  const [code, setCode] = useState<{ code: string; until: number; link: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState(gotApp);
  /** The step showing; null follows the first not done. */
  const [step, setStep] = useState<number | null>(null);
  /** Another phone being added once one is set up: the track comes back. */
  const [adding, setAdding] = useState(false);
  /** The setup track, in a dialog from Get the app or Pair a phone (the Settings redesign, Arun 2026-12-04). */
  const [dlg, setDlg] = useState(false);
  const read = () => void call<State>("/api/phone").then(setState, () => {});
  useEffect(() => {
    read();
    // Phones pairing, and when each was last here, as they happen.
    const t = setInterval(read, 5_000);
    return () => clearInterval(t);
  }, []);
  // A new phone, paired with the code on screen: the code has done its work, and the track moves on to its notifications.
  const paired = state?.devices.filter((d) => d.kind !== "computer").length ?? 0;
  const [had, setHad] = useState<number | null>(null);
  useEffect(() => {
    if (had !== null && paired > had) (setCode(null), setStep(null), setAdding(false));
    setHad(paired);
  }, [paired]); // eslint-disable-line react-hooks/exhaustive-deps
  // The code runs out after ten minutes: offer a new one rather than leave one that won't work.
  useEffect(() => {
    if (!code) return;
    const t = setTimeout(() => setCode(null), Math.max(0, code.until - Date.now()));
    return () => clearTimeout(t);
  }, [code]);
  const phones = state?.devices.filter((d) => d.kind !== "computer") ?? [];
  const has = phones.length > 0;
  const done = [got || has, has && !adding, phones.some((d) => d.notifies)];
  const shown = step ?? (adding ? 1 : done.findIndex((d) => !d) === -1 ? 2 : done.findIndex((d) => !d));
  // On Pair it with phone access on: a code at once, the one thing that step is for.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!dlg || !state?.listening || shown !== 1 || code || asked) return;
    setAsked(true);
    void newCode();
  }, [dlg, state?.listening, shown, code, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!state) return null;

  async function newCode() {
    setError("");
    try {
      const c = await call<{ code: string; until: number; link: string } | { error: string }>("/api/phone/code", { method: "POST" });
      if ("error" in c) setError(c.error);
      else setCode(c);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const setOn = async (on: boolean, withCode = false) => {
    setBusy(true);
    setError("");
    try {
      const s = await call<State>("/api/phone", { method: "POST", body: JSON.stringify({ on }) });
      setState(s);
      if (!on) setCode(null);
      else if (s.listening && (withCode || !s.devices.length)) await newCode();
      if (s.error) setError(s.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const forget = async (id: string) => setState(await call<State>(`/api/phone/devices/${id}`, { method: "DELETE" }).catch(() => state));
  const haveIt = () => (markGotApp(), setGot(true), setStep(1));

  const where = state.addresses.length
    ? state.addresses.some((a) => a.via === "tailscale")
      ? state.addresses.some((a) => a.via === "wifi")
        ? "on this Wi-Fi, or anywhere through Tailscale"
        : "through Tailscale"
      : "on this Wi-Fi"
    : "";

  const track = (
    <section className="tray ph-track" aria-label="Set up your phone">
      <div className="ph-tabs" role="tablist">
        {STEPS.map((label, i) => (
          <button key={label} type="button" role="tab" aria-selected={shown === i} className="ph-tab" data-done={done[i] ? "true" : undefined} onClick={() => setStep(i)}>
            <span className="ph-n" aria-hidden="true">
              {done[i] && shown !== i ? <CheckIcon className="size-3" /> : i + 1}
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="ph-step" role="tabpanel">
        {shown === 0 && (
          <>
            <figure className="ph-qr">
              <Qr text={TESTFLIGHT_URL} size={124} label="Code that opens Friday in TestFlight" />
              <figcaption>Scan with your iPhone's camera</figcaption>
            </figure>
            <div className="ph-text">
              <h4>Get Friday from TestFlight</h4>
              <p>Friday for iPhone is in testing. The code opens Apple's TestFlight, where you join Friday's test and install the app. Free, for iOS 17 or later.</p>
              <div className="ph-acts">
                <Button type="button" size="sm" onClick={haveIt}>
                  I have the app
                </Button>
                <CopyButton text={TESTFLIGHT_URL} label="Copy link" />
              </div>
            </div>
          </>
        )}
        {shown === 1 &&
          (!state.listening ? (
            <div className="ph-text ph-text-wide">
              <h4>Let your phone connect</h4>
              <p>Friday listens for your phone here, on this Wi-Fi straight to this computer and anywhere else through Friday's relay, which passes only encrypted bytes it can't read.</p>
              <div className="ph-acts">
                <Button type="button" size="sm" disabled={busy} onClick={() => void setOn(true, true)}>
                  {busy ? "Turning on…" : "Turn on and show a code"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <figure className="ph-qr">
                {code ? <Qr text={code.link} size={124} /> : <span className="ph-qr-wait" aria-label="Making a code" />}
                <figcaption>Scan with your iPhone's camera</figcaption>
              </figure>
              <div className="ph-text">
                <h4>{has ? "Pair another phone" : "Scan this to pair your phone"}</h4>
                <p>
                  It opens Friday on your phone and connects it to this computer, {where ? `${where} and anywhere else` : "at home and anywhere else"}. It works once, for ten minutes.
                  {!state.secure && " This computer can't make a certificate (no openssl), so phones connect through Tailscale only."}
                </p>
                <p className="ph-get">
                  No app yet?{" "}
                  <a href={TESTFLIGHT_URL} target="_blank" rel="noreferrer">
                    Get the iPhone app
                  </a>
                </p>
                <div className="ph-acts">
                  {code && <CopyButton text={code.link} label="Copy link" />}
                  <Button type="button" variant="ghost" size="sm" onClick={() => void newCode()}>
                    New code
                  </Button>
                  {adding && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => (setAdding(false), setCode(null), setStep(null))}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
            </>
          ))}
        {shown === 2 && (
          <div className="ph-text ph-text-wide">
            <h4>Notifications</h4>
            <p>Your phone hears when an agent needs you and when work lands. Turn them on in the Friday app on the phone; they're sealed so only that phone can read them.</p>
            {has ? (
              <ul className="ph-notes">
                {phones.map((d) => (
                  <li key={d.id} data-on={d.notifies ? "true" : undefined}>
                    <span className="ph-dot" aria-hidden="true" />
                    <b>{d.name}</b>
                    <span>{d.notifies ? "On" : "Not yet: open Friday on the phone and allow notifications"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="ph-acts">
                <Button type="button" variant="outline" size="sm" onClick={() => setStep(1)}>
                  Pair a phone first
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );

  const openTrack = (at: number) => (setAdding(at === 1 && has), setStep(at), setAsked(false), at === 1 && setCode(null), setDlg(true));
  return (
    <>
      <SetSection id="phone" title="Phone">
        <SetRow
          label="Let my phone connect"
          setting="phone"
          icon={<Icon name="phone" size={16} />}
          // At home and away, with no switch for away (Arun, 2026-11-24: "by default it can be access anywhere and over wifi too"): on
          // this network straight to this computer, elsewhere through Friday's relay, which passes only encrypted bytes (reach.ts).
          help={`The Friday iPhone app reaches Friday here${where ? ` ${where}` : ""}, and from anywhere else through Friday's relay, which passes only encrypted bytes it can't read. Off, your phones stay paired for when you turn it back on.`}
          sub={
            error || state.error ? (
              <span className="set-row-sub-bad">{error || state.error}</span>
            ) : state.listening && state.reach && !state.reach.connected && state.reach.error ? (
              `Away from this network it can't connect just now: ${state.reach.error}`
            ) : undefined
          }
        >
          <Toggle aria-label="Let your phone connect" checked={state.on} disabled={busy} onCheckedChange={(on) => void setOn(on)} />
        </SetRow>
        {phones.map((d) => (
          <SetRow
            key={d.id}
            label={d.name}
            meta={d.seen - d.at < 60_000 ? `Paired ${ago(d.at)}` : `Last here ${ago(d.seen)}`}
            badge={d.notifies ? <Status tone="ok" title="Sealed so only that phone can read them">Notifications on</Status> : <Status>No notifications yet</Status>}
          >
            <MenuButton label={`${d.name}: more`} end compact items={() => [{ label: "Remove", icon: "trash", danger: true, onSelect: () => void forget(d.id) }]} />
          </SetRow>
        ))}
        <SetRow label="Phones" meta={has ? (phones.length === 1 ? "1 paired" : `${phones.length} paired`) : "None paired"}>
          <Button type="button" variant="ghost" size="sm" onClick={() => openTrack(0)}>
            Get the app
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={has && !state.on} onClick={() => openTrack(1)}>
            {has ? "Pair another" : "Pair a phone"}
          </Button>
        </SetRow>
      </SetSection>
      <SetDialog open={dlg} onOpenChange={(o) => (setDlg(o), !o && (setAdding(false), setCode(null), setStep(null)))} title={has && adding ? "Pair another phone" : "Set up your phone"} wide>
        {track}
      </SetDialog>
    </>
  );
}

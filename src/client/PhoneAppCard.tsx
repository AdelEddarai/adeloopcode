import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, LinkIcon, SmartphoneIcon, XIcon } from "lucide-react";
import qrcode from "qrcode-generator";
import { Button } from "@/components/ui/button";
import { openSettings } from "./openSettings.js";
import { TESTFLIGHT_URL, cardHidden, hideCard, markGotApp, type PhoneDevice } from "./phone-app.js";
import "./phone.css";

/**
 * On a new thread, under the box: Friday is on iPhone, with the TestFlight code to scan and the way to pair (Arun, 2026-11-24: "a
 * persistent tag or something in the new thread page where it will show the user that they can now use ios mobile app", B of
 * designs/2026-11-24-phone-settings). It stays until a phone pairs or it is answered: closing it asks first whether they got the
 * app ("add cofirmation to close it like if did they install and join"). Never shown to someone with a phone paired already.
 */
type Step = "card" | "ask" | "pair" | "paired";

function Qr({ text, size }: { text: string; size: number }) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 3},${r + 3}h1v1h-1z`;
  return (
    <svg className="phone-qr" width={size} height={size} viewBox={`0 0 ${n + 6} ${n + 6}`} role="img" aria-label="Code that opens Friday in TestFlight" shapeRendering="crispEdges">
      <rect width={n + 6} height={n + 6} fill="#fff" />
      <path d={d} fill="#111" />
    </svg>
  );
}

const phonesIn = async (): Promise<PhoneDevice[] | null> => {
  const r = await fetch("/api/phone", { credentials: "same-origin" }).catch(() => null);
  if (!r?.ok) return null;
  const b = (await r.json().catch(() => null)) as { devices?: PhoneDevice[] } | null;
  return b?.devices ? b.devices.filter((d) => d.kind !== "computer") : null;
};

export function PhoneAppCard() {
  const [step, setStep] = useState<Step | null>(null);
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  // Shown only once Friday has said no phone is paired; and while shown, it watches for one pairing.
  useEffect(() => {
    if (cardHidden()) return;
    let gone = false;
    let had: number | null = null;
    const look = async () => {
      const phones = await phonesIn();
      if (gone || !phones) return;
      if (had === null) {
        had = phones.length;
        if (!phones.length) setStep((s) => s ?? "card");
        return;
      }
      if (phones.length > had) {
        hideCard();
        setName(phones.at(-1)?.name ?? "Your phone");
        setStep("paired");
      }
    };
    void look();
    const t = setInterval(() => void look(), 8_000);
    return () => ((gone = true), clearInterval(t));
  }, []);
  // Paired: said once, then it goes.
  useEffect(() => {
    if (step !== "paired") return;
    const t = setTimeout(() => setStep(null), 6_000);
    return () => clearTimeout(t);
  }, [step]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  if (!step) return null;
  const gone = () => (hideCard(), setStep(null));
  const pair = () => (markGotApp(), openSettings("phone"));

  if (step === "ask")
    return (
      <section className="pa-card" data-step="ask" aria-label="Friday for iPhone" aria-live="polite">
        <span className="pa-ic" aria-hidden="true">
          <SmartphoneIcon className="size-4" />
        </span>
        <div className="pa-body">
          <h4>Did you get it on your phone?</h4>
          <p>Installed TestFlight, joined Friday's test and opened the app?</p>
          <div className="pa-acts">
            <Button type="button" size="sm" onClick={() => (markGotApp(), setStep("pair"))}>
              Yes, I'm in
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setStep("card")}>
              Not yet
            </Button>
            <span className="pa-sp" />
            <button type="button" className="pa-link" onClick={gone}>
              Hide anyway
            </button>
          </div>
        </div>
      </section>
    );
  if (step === "pair")
    return (
      <section className="pa-card" data-step="pair" aria-label="Friday for iPhone" aria-live="polite">
        <span className="pa-ic" aria-hidden="true">
          <LinkIcon className="size-4" />
        </span>
        <div className="pa-body">
          <h4>Last step: pair it</h4>
          <p>Scan the code in Settings › Phone with your iPhone's camera. It connects the app to this computer, on this Wi-Fi and anywhere else.</p>
          <div className="pa-acts">
            <Button type="button" size="sm" onClick={() => (hideCard(), setStep(null), pair())}>
              Show the code
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={gone}>
              Later
            </Button>
          </div>
        </div>
      </section>
    );
  if (step === "paired")
    return (
      <section className="pa-card" data-step="paired" aria-label="Friday for iPhone" aria-live="polite">
        <span className="pa-ic" data-tone="ok" aria-hidden="true">
          <CheckIcon className="size-4" />
        </span>
        <div className="pa-body">
          <h4>{name} is paired</h4>
          <p>It hears from your agents now. What reaches it is in Settings › Phone.</p>
        </div>
      </section>
    );
  return (
    <section className="pa-card" data-step="card" aria-label="Friday for iPhone">
      <button type="button" className="pa-x" aria-label="Close" onClick={() => setStep("ask")}>
        <XIcon className="size-3.5" />
      </button>
      <span className="pa-mini" aria-hidden="true">
        <span className="r" />
        <span className="l" />
        <span className="l s" />
        <span className="c" />
        <span className="c g" />
      </span>
      <div className="pa-body">
        <div className="pa-kicker">
          <i aria-hidden="true" />
          New · in testing
        </div>
        <h4>Friday is on iPhone</h4>
        <p>Watch your agents work, answer their go-aheads and hear the moment work lands, wherever you are.</p>
        <div className="pa-acts">
          <Button type="button" size="sm" onClick={pair}>
            Pair your phone
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(TESTFLIGHT_URL).then(() => setCopied(true), () => {})}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      </div>
      <figure className="pa-qr">
        <Qr text={TESTFLIGHT_URL} size={78} />
        <figcaption>Scan with your camera</figcaption>
      </figure>
    </section>
  );
}

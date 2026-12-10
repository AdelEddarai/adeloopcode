import { useEffect, useState } from "react";
import { Switch, Choice } from "./settings-kit.js";
import { Select } from "@/components/affect";
import { hostApi } from "./local.js";
import { groupOwn } from "./own-groups.js";
import type { OwnModelView } from "../runner/own-models.js";
import type { Identity } from "./storage.js";
import { modelStatus, type ModelStatus } from "./voice.js";
import { platformOf, talkLabel } from "./voice-keys.js";
import { setVoicePrefs, useVoicePrefs } from "./voice-prefs.js";
import { isSpeechModel, LANGUAGES, mb } from "./voice-text.js";
import { SetRow } from "./settings/kit.js";

/**
 * Settings › General › Voice (voice-S, Arun 2026-11-09): where speech is made into words, how talking starts, the language, and
 * whether it is sent when you stop. Since the Settings redesign (2026-12-04) each a row or a control of its own, for General's
 * card and the search's results alike; the choice of where is a segmented control, its detail behind a "?".
 */

type Speech = { id: string; model: string; label: string };

/** The speech models on the servers saved in Your models: each server asked once for its list, its Whisper and transcribe models kept. */
function useSpeechModels(identity: Identity, on: boolean): { list: Speech[] | null; error: string } {
  const [list, setList] = useState<Speech[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!on) return;
    let live = true;
    void (async () => {
      try {
        const { models } = await hostApi<{ models: OwnModelView[] }>(identity, "/api/runner/models.own.list");
        const found: Speech[] = [];
        for (const g of groupOwn(models)) {
          // The server's key is the one a model saved there carries: asked through that model, as List models does.
          const via = g.models.find((m) => m.hasKey) ?? g.models[0]!;
          const r = await hostApi<{ models: string[] }>(identity, "/api/runner/models.own.discover", { method: "POST", body: JSON.stringify({ id: via.id }) }).catch(() => ({ models: [] as string[] }));
          for (const m of r.models.filter(isSpeechModel)) found.push({ id: via.id, model: m, label: `${g.host.replace(/\/v1$/, "")} · ${m}` });
        }
        if (live) setList(found);
      } catch (e) {
        if (live) (setList([]), setError((e as Error).message));
      }
    })();
    return () => void (live = false);
  }, [identity, on]);
  return { list, error };
}

/** On this computer or With your own key: where speech is made into words. */
export function SpeechControl() {
  const prefs = useVoicePrefs();
  return (
    <Choice<VoicePick>
      label="Speech to text"
      value={prefs.engine}
      onChange={(v) => setVoicePrefs({ engine: v })}
      options={[
        ["here", "On this computer"],
        ["key", "My own key"],
      ]}
    />
  );
}

export function SpeechRow() {
  const [model, setModel] = useState<ModelStatus | null>(null);
  useEffect(() => void modelStatus().then(setModel, () => {}), []);
  const size = model ? ` ${mb(model.bytes)}` : "";
  return (
    <SetRow
      label="Speech to text"
      setting="speech"
      help={
        <>
          On this computer: private and works offline, {model?.ready ? `downloaded (${size.trim()}).` : `a one-time${size} download.`} My own key: faster, through a speech model on a key you saved in Your models.
        </>
      }
    >
      <SpeechControl />
    </SetRow>
  );
}

/** The speech model on your own key: shown while My own key is chosen. */
export function SpeechModelRow({ identity }: { identity: Identity }) {
  const prefs = useVoicePrefs();
  const speech = useSpeechModels(identity, prefs.engine === "key");
  if (prefs.engine !== "key") return null;
  const picked = prefs.own && prefs.ownModel ? `${prefs.own}|${prefs.ownModel}` : "";
  return (
    <SetRow
      label="Speech model"
      setting="speech-model"
      help="The recording goes to this server, with its key, and nowhere else."
      sub={speech.list && !speech.list.length ? speech.error || "None of your models' servers lists a speech model. Add one in Coding tools › Your own models." : undefined}
    >
      <Select
        className="voice-select"
        aria-label="Speech model"
        value={picked || null}
        disabled={!speech.list?.length}
        placeholder={speech.list === null ? "Reading your servers…" : speech.list.length ? "Pick one" : "None found"}
        options={[
          ...(speech.list ?? []).map((s) => ({ value: `${s.id}|${s.model}`, label: s.label })),
          // Picked before and not listed now (the server is down): still shown as picked.
          ...(picked && speech.list && !speech.list.some((s) => `${s.id}|${s.model}` === picked) ? [{ value: picked, label: prefs.ownModel }] : []),
        ]}
        onChange={(v) => {
          const [own, ...rest] = v.split("|");
          setVoicePrefs({ own: own ?? "", ownModel: rest.join("|") });
        }}
      />
    </SetRow>
  );
}

/** Hold or tap the talk keys; the mic in the box always works too. */
export function StartTalkingControl() {
  const prefs = useVoicePrefs();
  const keys = talkLabel(platformOf(navigator.platform));
  return (
    <Choice
      label="Start talking"
      value={prefs.start}
      onChange={(v) => setVoicePrefs({ start: v })}
      options={[
        ["hold", `Hold ${keys}`],
        ["tap", `Tap ${keys}`],
      ]}
    />
  );
}

export function LanguageControl() {
  const prefs = useVoicePrefs();
  return <Select className="voice-select" aria-label="Language" value={prefs.language} options={LANGUAGES.map(([code, name]) => ({ value: code, label: name }))} onChange={(v) => setVoicePrefs({ language: v })} />;
}

export function SendWhenStopControl() {
  const prefs = useVoicePrefs();
  return <Switch aria-label="Send when you stop" checked={prefs.send} onCheckedChange={(v) => setVoicePrefs({ send: v })} />;
}

type VoicePick = "here" | "key";

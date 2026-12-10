import { useCallback, useEffect, useState } from "react";
import { Select, TagInput } from "@/components/affect";
import type { PrCommandSettings, PrJob } from "../pr-commands.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import { api } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { Switch } from "./settings-kit.js";
import { SetRow, SetSection } from "./settings/kit.js";
import type { Identity } from "./storage.js";
import { relTime } from "./ui.js";
import "./pr-commands.css";

/**
 * Settings › Connections › /friday in PR comments (pr-commands.ts; Arun, 2026-12-06, the Devin-inspired mock's item 6): on or off,
 * the repositories it answers in, who can start work (only you, or people with write access after your OK in Needs you), which
 * tool reviews and which fixes, and the last asks. It looks with this computer's gh every two minutes and replies as you.
 */

type Look = { since: number; at: number; note: string } | null;
type Data = { settings: PrCommandSettings; looks: Record<string, Look>; jobs: PrJob[] };

const VERBS: [string, string][] = [
  ["/friday fix this", "Fixes what the comment is on, pushes to the PR"],
  ["/friday review", "A cross-checked review by a different tool"],
  ["/friday explain", "Answers in the thread; changes nothing"],
  ["/friday …", "Anything else is a task, in plain words"],
];
const STATE_WORD: Record<PrJob["state"], string> = { asking: "Waiting for your OK", working: "Working", done: "Replied", failed: "Couldn't finish", denied: "Denied" };
const tools = ENGINE_TOOLS.filter((t) => t !== "acp");

export function PrCommandsSettings({ identity }: { identity: Identity }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<Data>(identity, "/api/pr-commands").then((d) => (setData(d), setErr("")), (e: Error) => setErr(e.message)), [identity]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);
  const put = async (change: Partial<PrCommandSettings>) => {
    if (!data) return;
    setData({ ...data, settings: { ...data.settings, ...change } });
    try {
      setData(await api<Data>(identity, "/api/pr-commands", { method: "PATCH", body: JSON.stringify(change) }));
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!data) return err ? <SetSection id="pr-commands" title="/friday in PR comments"><SetRow label="Couldn't load" sub={err} /></SetSection> : null;
  const s = data.settings;
  const looks = Object.values(data.looks).filter((l): l is NonNullable<Look> => !!l);
  const last = looks.length ? Math.max(...looks.map((l) => l.at)) : 0;
  const trouble = looks.find((l) => l.note)?.note;
  const toolOptions = (auto: string) => [{ value: "auto", label: "Auto", description: auto }, ...tools.map((t) => ({ value: t, label: ENGINE_NAMES[t], icon: <EngineMark tool={t} size={14} /> }))];
  return (
    <SetSection id="pr-commands" title="/friday in PR comments">
      <SetRow
        label="Answer /friday in PR comments"
        setting="pr-commands"
        help="A comment on a pull request that starts /friday starts work here, on the pull request's branch, in a copy of your clone. Friday reacts 👀, replies once when it's done, and never merges."
        sub={
          <span className="prc-status" data-trouble={trouble ? "" : undefined}>
            {trouble ? trouble : s.on ? `Looks every 2 min while Friday runs on this computer${last ? ` · last look ${relTime(last)}` : ""}` : "Off"}
          </span>
        }
      >
        <Switch aria-label="Answer /friday in PR comments" checked={s.on} onCheckedChange={(on) => void put({ on })} />
      </SetRow>
      <SetRow label="What it understands" stack>
        <dl className="prc-verbs">
          {VERBS.map(([cmd, what]) => (
            <div key={cmd}>
              <dt>
                <code>{cmd}</code>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </SetRow>
      <SetRow label="Who can start work" help="Work runs on your plans, so it's yours by default. Nobody without write access is ever answered." stack>
        <div className="prc-who" role="radiogroup" aria-label="Who can start work">
          {(
            [
              ["me", "Only me", "You, signed in to gh on this computer"],
              ["write-ok", "People with write access, after my OK", "Their ask waits in Needs you as a Permission"],
            ] as const
          ).map(([v, label, sub]) => (
            <button key={v} type="button" role="radio" aria-checked={s.who === v} className="prc-opt" onClick={() => void put({ who: v })}>
              <span className="prc-dot" aria-hidden />
              <span className="prc-opt-text">
                <span>{label}</span>
                <span>{sub}</span>
              </span>
            </button>
          ))}
        </div>
      </SetRow>
      <SetRow label="Repositories" sub={s.repos.length ? undefined : "None yet"} stack>
        <TagInput
          className="prc-repos"
          aria-label="Repositories"
          placeholder="owner/name"
          value={s.repos}
          normalize={(t) => t.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "")}
          validate={(t) => (/^[\w.-]+\/[\w.-]+$/.test(t) ? true : "As owner/name")}
          onChange={(repos) => void put({ repos })}
        />
      </SetRow>
      <SetRow label="Fixes and tasks by" help="The agent that wrote the PR, if it's here; otherwise this one.">
        <Select aria-label="Fixes and tasks by" value={s.fixTool} onChange={(v) => void put({ fixTool: v as EngineTool | "auto" })} options={toolOptions("The first one ready")} />
      </SetRow>
      <SetRow label="Reviews by" help="Never the tool that wrote the PR: a review is a second pair of eyes.">
        <Select aria-label="Reviews by" value={s.reviewTool} onChange={(v) => void put({ reviewTool: v as EngineTool | "auto" })} options={toolOptions("Another tool than the author's")} />
      </SetRow>
      <SetRow label="Replies" help="👀 when it starts, then one reply when it's done, posted through your own gh login. No progress posts." />
      {data.jobs.length > 0 && (
        <SetRow label="Last asks" stack>
          <ul className="prc-jobs" aria-label="Last /friday asks">
            {data.jobs.slice(0, 6).map((j) => (
              <li key={j.id}>
                <span className="prc-job-what">
                  {j.repo} #{j.pr} · @{j.author}: /friday {j.text.split("\n")[0]}
                </span>
                <span className="prc-job-state">
                  {STATE_WORD[j.state]} · {relTime(j.at)}
                </span>
              </li>
            ))}
          </ul>
        </SetRow>
      )}
      {err && <SetRow label="Didn't save" sub={err} />}
    </SetSection>
  );
}

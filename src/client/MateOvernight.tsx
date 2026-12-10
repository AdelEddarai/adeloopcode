import { useState, type FormEvent } from "react";
import { MoonIcon, PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { refreshTeam, useTeamNow } from "./Teammates.js";
import { cleanScope, MAX_OVERNIGHT, ruleWords, type OvernightKind, type OvernightRule } from "../overnight.js";
import "./spend.css";
import "./decisions.css";

/**
 * A crew mate's overnight trust (overnight.ts; spec 24 wave 2, Arun 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7
 * READY AGENTS"): the few outside actions it may still take while you're away, each scoped to one place, added and taken back here.
 * Off until you add one. What it does under it shows in its chat as one line, with Undo where it has one, and in the morning brief.
 */

const KINDS: { kind: OvernightKind; label: string; hint: string }[] = [
  { kind: "form", label: "Submit forms on a site", hint: "futuretools.io" },
  { kind: "post", label: "Post in a channel", hint: "#updates" },
  { kind: "reply", label: "Reply on GitHub issues", hint: "owner/repo" },
  { kind: "push", label: "Push to its own branches", hint: "" },
];

export function MateOvernight({ identity, id, name }: { identity: Identity; id: string; name: string }) {
  const t = useTeamNow();
  const rules = (t?.teammates.find((m) => m.id === id)?.overnight ?? []) as OvernightRule[];
  const [adding, setAdding] = useState<OvernightKind | null>(null);
  const [scope, setScope] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = (next: { kind: OvernightKind; scope: string; id?: string; at?: number }[]) => {
    setBusy(true);
    setErr("");
    return api(identity, `/api/teammates/${id}`, { method: "PATCH", body: JSON.stringify({ overnight: next }), headers: { "Content-Type": "application/json" } })
      .then(() => refreshTeam(identity))
      .then(
        () => true,
        (e: Error) => (setErr(e.message || "That didn't save."), false),
      )
      .finally(() => setBusy(false));
  };
  const add = async (kind: OvernightKind, raw: string) => {
    const s = cleanScope(kind, raw);
    if (!s) return setErr(kind === "form" ? "Give a site, like futuretools.io." : kind === "post" ? "Give a channel, like #updates." : kind === "reply" ? "Give a repository, like owner/repo, or “any”." : "Give a branch, like friday/*. Never main or a release branch.");
    if (await save([...rules, { kind, scope: s }])) {
      setAdding(null);
      setScope("");
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (adding) void add(adding, scope);
  };
  const items = (): MenuItem[] =>
    KINDS.map((k) => ({
      label: k.label,
      onSelect: () => {
        setErr("");
        if (k.kind === "push") void add("push", "*");
        else {
          setScope("");
          setAdding(k.kind);
        }
      },
    }));
  const hint = KINDS.find((k) => k.kind === adding)?.hint ?? "";
  return (
    <div className="sp dc ovn">
      <div className="sp-head">
        <h3>While you're away</h3>
      </div>
      <section className="sp-sec" aria-label="Allowed while you're away">
        {rules.length ? (
          <ul className="ovn-list">
            {rules.map((r) => (
              <li key={r.id} className="ovn-row">
                <MoonIcon className="ovn-ic" aria-hidden="true" />
                <span className="ovn-words">{ruleWords(r)}</span>
                <button type="button" className="ovn-x" aria-label={`Stop allowing: ${ruleWords(r)}`} title="Stop allowing" disabled={busy} onClick={() => void save(rules.filter((x) => x.id !== r.id))}>
                  <XIcon aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sp-quiet">Nothing. While you're away, {name} keeps anything that goes outside as a draft for the morning.</p>
        )}
        {adding ? (
          <form className="ovn-add" onSubmit={submit}>
            <span className="ovn-add-kind">{KINDS.find((k) => k.kind === adding)?.label.replace(/ (a site|a channel)$/, " on").replace(" issues", " issues in")}</span>
            <Input autoFocus value={scope} placeholder={hint} aria-label={hint} onChange={(e) => setScope(e.target.value)} />
            <Button type="submit" size="sm" disabled={busy || !scope.trim()}>
              Add
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => (setAdding(null), setErr(""))}>
              Cancel
            </Button>
          </form>
        ) : (
          rules.length < MAX_OVERNIGHT && (
            <MenuButton className="mfb-add" label="Allow something while you're away" items={items}>
              <PlusIcon aria-hidden="true" />
              Allow something
            </MenuButton>
          )
        )}
        {err && (
          <p className="sp-err" role="alert">
            {err}
          </p>
        )}
        <p className="sp-note">Each shows in {name}'s chat with Undo where it has one, and in your morning brief. Never money, keys, deleting, main, deploys or releases.</p>
      </section>
    </div>
  );
}

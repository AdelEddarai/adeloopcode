import { useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TEAM_COLORS, type CrewFolders, type TeamColor } from "../crew-folders.js";
import type { TeammateView } from "../teammates.js";
import { nextColor, TeamMark } from "./crew-teams.js";
import { Face } from "./Teammates.js";

/**
 * A new team in one sheet, as the mockup drew it: its name, its colour, and who is in it, the crowned one its lead (the first picked,
 * or the one whose crown was pressed).
 */
export function NewTeamDialog({ folders, mates, first, onSave, onClose }: { folders: CrewFolders; mates: TeammateView[]; /** A crew mate it starts with ("New team with Juno"). */ first?: string; onSave: (next: CrewFolders) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<TeamColor>(() => nextColor(folders));
  const [who, setWho] = useState<string[]>(first ? [first] : []);
  const [lead, setLead] = useState<string | null>(first ?? null);
  const [err, setErr] = useState("");
  const flip = (key: string) => {
    const on = who.includes(key);
    const next = on ? who.filter((k) => k !== key) : [...who, key];
    setWho(next);
    if (on && lead === key) setLead(next[0] ?? null);
    if (!on && !lead) setLead(key);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.replace(/\s+/g, " ").trim();
    if (!n) return setErr("Give it a name.");
    const id = Math.random().toString(36).slice(2, 10);
    const place = { ...folders.place };
    for (const k of who) place[k] = id;
    try {
      await onSave({ folders: [...folders.folders, { id, name: n, color, ...(lead ? { lead } : {}) }], place });
      onClose();
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="tm-dialog crew-team-dialog sm:max-w-[420px]">
        <form onSubmit={(e) => void save(e)} className="crew-team-form">
          <DialogHeader>
            <DialogTitle>New team</DialogTitle>
            <DialogDescription className="sr-only">A name, a colour, and who is in it; the crowned one leads.</DialogDescription>
          </DialogHeader>
          <label className="crew-team-name">
            <TeamMark name={name || "T"} color={color} />
            <input autoFocus aria-label="Team name" placeholder="Team name" maxLength={40} value={name} onChange={(e) => (setName(e.target.value), setErr(""))} />
          </label>
          <div className="crew-team-colors" role="radiogroup" aria-label="Colour">
            {TEAM_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} data-color={c} onClick={() => setColor(c)} />
            ))}
          </div>
          <div className="crew-team-picks" role="group" aria-label="Who is in it">
            {mates.map((m) => {
              const key = `mate:${m.id}`;
              const on = who.includes(key);
              return (
                <span key={m.id} className="crew-team-pick" data-on={on || undefined}>
                  <button type="button" aria-pressed={on} onClick={() => flip(key)}>
                    <Face seed={m.look ?? m.name} size={20} lead={on && lead === key} />
                    {m.name}
                  </button>
                  {on && lead !== key && (
                    <button type="button" className="crew-team-crown" aria-label={`Make ${m.name} the lead`} onClick={() => setLead(key)}>
                      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2.5 12.5V5l3 2.5L8 3l2.5 4.5 3-2.5v7.5z" />
                      </svg>
                    </button>
                  )}
                </span>
              );
            })}
          </div>
          {err && (
            <p className="tm-err" role="alert">
              {err}
            </p>
          )}
          <div className="crew-team-foot">
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Make team
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Never caught out, in the Changes tab (spec 26, item 7; prepush.ts): what is about to go up, read before it goes, said in one quiet
 * line over the commit button: a debug line left in, a stray file, lockfile churn, a protected path, another open pull request on the
 * same files. Each has × to put it away, and a kind put away twice isn't said again (Arun, 2026-12-09: "a subtle hint or suggestion
 * we don't want users to be annoyed with us"). Only a key or a conflict marker stops the push, with one line and Push anyway.
 */
import { useEffect, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PushFinding } from "../../prepush.js";
import { isLocal } from "../edition.js";
import { dismiss, eng, quiet } from "./eng-api.js";
import "./eng.css";

/** What the folder would push, read again whenever what it holds changes; the push's own guard reads it at the press. */
export function usePushHints(cwd: string | undefined, key: string, task: string[]) {
  const [found, setFound] = useState<PushFinding[]>([]);
  const [put, setPut] = useState<Set<string>>(new Set());
  const ask = useRef(0);
  const read = async (): Promise<PushFinding[]> => {
    if (!cwd || !isLocal()) return [];
    const n = ++ask.current;
    const r = await eng<{ findings: PushFinding[] }>("eng.prepush", { cwd, task, quiet: quiet() }).catch(() => null);
    if (n === ask.current && r) setFound(r.findings);
    return r?.findings ?? [];
  };
  useEffect(() => {
    const t = setTimeout(() => void read(), 400);
    return () => clearTimeout(t);
  }, [cwd, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = found.filter((f) => !put.has(`${f.kind}|${f.path}`));
  const away = (f: PushFinding) => {
    dismiss(f.kind);
    setPut((s) => new Set(s).add(`${f.kind}|${f.path}`));
  };
  return { shown, read, away };
}

/** The hints, one row each, quiet; nothing at all when there's nothing strong to say. */
export function PushHints({ hints, onAway }: { hints: PushFinding[]; onAway: (f: PushFinding) => void }) {
  const soft = hints.filter((h) => h.level === "hint").slice(0, 3);
  if (!soft.length) return null;
  return (
    <ul className="eng-hints" aria-label="Before you push">
      {soft.map((h) => (
        <li key={`${h.kind}|${h.path}`} className="eng-hint" data-kind={h.kind}>
          <span className="eng-hint-dot" aria-hidden />
          <span className="eng-hint-t" title={h.text}>
            {h.text}
          </span>
          <button type="button" className="eng-x" aria-label="Not now" title="Not now" onClick={() => onAway(h)}>
            <XIcon size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A push held for a key or a conflict marker: one line, and the person's override. */
export function PushStop({ stops, onPush, onCancel }: { stops: PushFinding[]; onPush: () => void; onCancel: () => void }) {
  if (!stops.length) return null;
  return (
    <section className="eng-stop" role="alert" aria-label="Push held">
      <span className="eng-stop-t">
        <b>Held:</b> {stops[0]!.text}
        {stops.length > 1 ? `, and ${stops.length - 1} more` : ""}.
      </span>
      <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="button" size="xs" variant="outline" onClick={onPush}>
        Push anyway
      </Button>
    </section>
  );
}

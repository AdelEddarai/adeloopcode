/** Settings › Agents › Git: Friday as a co-author on the commits made through it (../../coauthor.ts). */
import { useEffect, useState } from "react";
import { Switch } from "../settings-kit.js";
import { SetRow } from "./kit.js";

export function CoauthorRow() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void fetch("/api/coauthor", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<{ on: boolean }>) : null))
      .then((s) => live && s && setOn(s.on))
      .catch(() => {});
    return () => void (live = false);
  }, []);
  const change = (v: boolean) => {
    setOn(v);
    void fetch("/api/coauthor", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: v }) })
      .then((r) => (r.ok ? null : setOn(!v)))
      .catch(() => setOn(!v));
  };
  return (
    <SetRow label="Add Friday as co-author" setting="coauthor" help="Commits made through Friday end with a Co-authored-by line, so Friday shows among the repo's contributors on GitHub.">
      <Switch aria-label="Add Friday as co-author" checked={!!on} disabled={on === null} onCheckedChange={change} />
    </SetRow>
  );
}

/** Settings › Agents › Experimental › Freehand (../freehand.tsx): the person's default for coding sessions. */
import { Switch } from "../settings-kit.js";
import type { Identity } from "../storage.js";
import { ExperimentalTag, FREEHAND_HELP, setFreehandDefault, useFreehandDefault } from "../freehand.js";
import { SetRow } from "./kit.js";

export function FreehandControl({ identity }: { identity: Identity }) {
  const on = useFreehandDefault(identity);
  return <Switch aria-label="Freehand" checked={!!on} disabled={on === null} onCheckedChange={(v) => void setFreehandDefault(identity, v).catch(() => {})} />;
}

/** Settings › Agents › Experimental › Freehand: every new turn of a coding session, unless the session says otherwise. */
export function FreehandRow({ identity }: { identity: Identity }) {
  return (
    <SetRow label="Freehand" setting="freehand" badge={<ExperimentalTag />} help={FREEHAND_HELP}>
      <FreehandControl identity={identity} />
    </SetRow>
  );
}

/** Settings › General › Beside you (spec 23): whether ⌘⇧Space reads the app you were in, and the apps it never reads. */
import { useEffect, useState } from "react";

import { loadBeside, saveBeside } from "../beside-settings.js";
import { Icon } from "../icons.js";
import { Button, Choice, Input, Switch } from "../settings-kit.js";
import { SetRow } from "./kit.js";

const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const KEY = mac ? "⌘⇧Space" : "Ctrl+Shift+Space";

type Editors = {
  editors?: () => Promise<{ name: string; added: boolean }[]>;
  addEditor?: (name: string) => Promise<{ ok: boolean; error?: string }>;
};
const desk = () => (typeof window !== "undefined" ? (window as unknown as { fridayDesktop?: { beside?: Editors } }).fridayDesktop?.beside : undefined);

/** VS Code, Cursor and Windsurf found here: adding Friday's small extension lets ⌘⇧Space see the lines you've selected and the errors the editor shows. */
function EditorRow() {
  const [list, setList] = useState<{ name: string; added: boolean }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    void desk()?.editors?.().then(setList, () => setList([]));
  }, []);
  if (!desk()?.editors || !list?.length) return null;
  const add = async (name: string) => {
    setBusy(name);
    setError("");
    const r = await desk()!.addEditor!(name).catch(() => ({ ok: false, error: "It didn't install." }));
    setBusy("");
    if (!r.ok) return setError(r.error || "It didn't install.");
    setList((l) => l?.map((x) => (x.name === name ? { ...x, added: true } : x)) ?? null);
  };
  return (
    <SetRow label="Editor selections" setting="beside-editors" meta={error || undefined} help={`Lets ${KEY} start from the lines you've selected in your editor and the errors it shows. A small Friday extension writes them to a file on this computer while the editor is in front. Restart the editor after adding it.`}>
      <div className="bsd-quiet">
        {list.map((x) =>
          x.added ? (
            <span key={x.name} className="bsd-added">
              <Icon name="check" size={12} />
              {x.name}
            </span>
          ) : (
            <Button key={x.name} variant="outline" size="sm" disabled={!!busy} onClick={() => void add(x.name)}>
              {busy === x.name ? "Adding…" : `Add to ${x.name}`}
            </Button>
          ),
        )}
      </div>
    </SetRow>
  );
}

/** Who takes a task in the box: Friday decides and says so on one line, or you pick from the chips each time (phase 5). */
function WhoRow() {
  const [who, setWho] = useState(() => loadBeside().who);
  return (
    <SetRow label="Who takes a task" setting="beside-who" help={`Friday decides: it gives the task to a crew mate or a coding tool from what you wrote and the app you're in, and says who on one line in the box, which you can change with Tab. I pick: you choose each time.`}>
      <Choice<"friday" | "pick">
        label="Who takes a task"
        value={who}
        onChange={(v) => setWho(saveBeside({ who: v }).who)}
        options={[
          ["friday", "Friday decides"],
          ["pick", "I pick"],
        ]}
      />
    </SetRow>
  );
}

export function BesideOnControl() {
  const [on, setOn] = useState(() => loadBeside().on);
  return <Switch aria-label="See what you're on" checked={on} onCheckedChange={(v) => setOn(saveBeside({ on: v }).on)} />;
}

export function BesideRows() {
  const [never, setNever] = useState(() => loadBeside().never);
  const [adding, setAdding] = useState("");
  const add = () => {
    const a = adding.trim();
    if (!a || never.some((x) => x.toLowerCase() === a.toLowerCase())) return setAdding("");
    setNever(saveBeside({ never: [...never, a.slice(0, 80)] }).never);
    setAdding("");
  };
  return (
    <>
      <SetRow label="See what you're on" setting="beside" help={`${KEY} reads the app you were in, so the task starts from it: a terminal's last run, a page, an email. Read only when you press it, never sent anywhere but your agent.`}>
        <BesideOnControl />
      </SetRow>
      <WhoRow />
      <EditorRow />
      <SetRow label="Never look at" setting="beside-never" help="Password managers, banking sites and Messages are never read. Add any other app by its name.">
        <div className="bsd-never">
          {never.map((n) => (
            <span key={n} className="bsd-app">
              {n}
              <button type="button" aria-label={`Let Friday look at ${n} again`} onClick={() => setNever(saveBeside({ never: never.filter((x) => x !== n) }).never)}>
                <Icon name="x" size={10} />
              </button>
            </span>
          ))}
          <Input
            className="bsd-add"
            value={adding}
            placeholder="Add an app"
            aria-label="Add an app Friday never looks at"
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
            onBlur={add}
          />
        </div>
      </SetRow>
    </>
  );
}




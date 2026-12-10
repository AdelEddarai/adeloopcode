import { useEffect, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon, PlayIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { act } from "./git-flow.js";
import { useFlow, type FlowProps } from "./GitFlow.js";
import { Icon } from "./icons.js";
import { Skeleton } from "./ui.js";
import { PrRows, usePrCraft } from "./eng/PrRows.js";
import { STACK_ASK } from "../stack-plan.js";

/**
 * A short PR form before it goes up (Arun, 2026-12-05, item 4: "a PR form: title, a folding description filled from the session
 * with proof GIFs, Into (base), Stack on, and a Draft switch"; mock git-c4). Filled from the session (core.ts prDraft): the title
 * from the newest commit, the description a commit's pull request carries, the proof clip's GIFs as they go in. Its own chunk:
 * only a pull request asks for it.
 */

interface Draft {
  title: string;
  body: string;
  proof: { before: boolean; page: string } | null;
  base: string;
  branch: string;
  branches: string[];
  commits: number;
  error?: string;
}

const NOTHING = "__nothing";
const slug = (page: string) => (page.replace(/^https?:\/\/[^/]+/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "page").slice(0, 24);

export function PrForm(p: FlowProps & { onClose: () => void }) {
  const f = useFlow(p);
  const [d, setD] = useState<Draft | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [open, setOpen] = useState(true);
  const [into, setInto] = useState("");
  const [stack, setStack] = useState(NOTHING);
  const [draft, setDraft] = useState(false);
  const [error, setError] = useState("");
  const dirQ = f.dir ? `&dir=${encodeURIComponent(f.dir)}` : "";
  useEffect(() => {
    let live = true;
    void fetch(`/api/sessions/${encodeURIComponent(p.sid)}/pr-draft?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${dirQ}`)
      .then((r) => r.json() as Promise<Draft>)
      .then((j) => {
        if (!live) return;
        if (j.error) return setError(j.error);
        setD(j);
        setTitle((t) => t || j.title);
        setBody((b) => b || j.body);
        setInto((v) => v || j.base);
      })
      .catch(() => live && setError("Couldn't fill the form from the session."));
    return () => {
      live = false;
    };
  }, [p.sid, p.invite, f.laneId, dirQ]);
  // ✦ on the title: the session's newest commit, as the form opened with it.
  const retitle = () => d && setTitle(d.title);
  const s = f.s;
  const pushed = !!s?.upstream && !s.ahead;
  const others = (d?.branches ?? []).filter((b) => b !== d?.branch);
  const intoOptions = [...new Set([d?.base ?? "main", ...others])];
  const busy = f.snap.busy === "pr";
  // What a reviewer looks for, in a few quiet rows (spec 26, item 4): the repo's own checks run as the form opens, and until they
  // pass it goes up as a draft.
  const files = p.state.diffs[f.laneId]?.files ?? [];
  const craft = usePrCraft(f.dir || f.engine?.cwd, { files, title, body, pictures: !!d?.proof || /!\[[^\]]*\]\(|<img\b|\.(png|gif|jpe?g|webp|mp4)\b/i.test(body) });
  const asDraft = draft || (!!craft.ways && !craft.ready);
  const create = async () => {
    if (!f.a || !title.trim()) return;
    setError("");
    const ok = await act(f.a, "pr", { type: "folder.pr", title: title.trim(), body, base: stack !== NOTHING ? stack : into, ...(asDraft ? { draft: true } : {}) }, { title: "Pull request stopped", stage: "push" });
    if (ok) {
      dispatchEvent(new CustomEvent("friday:notice", { detail: "Pull request opened." }));
      p.onClose();
    }
  };
  const clips = d?.proof ? [...(d.proof.before ? [`${slug(d.proof.page)}-before.gif`] : []), `${slug(d.proof.page)}-after.gif`] : [];
  return (
    <section className="gf-pr" aria-label="Create pull request">
      <header className="gf-pr-head">
        <span className="gf-chip">
          <Icon name="gitBranch" size={12} />
          {d?.branch || s?.branch || ""}
        </span>
        {s && <Badge className={pushed ? "gf-green" : "gf-amber"}>{pushed ? "pushed" : s.upstream ? `${s.ahead} to push` : "not pushed"}</Badge>}
        <span className="gf-grow" />
        {!!d?.commits && <span className="gf-mono gf-quiet">{d.commits} {d.commits === 1 ? "commit" : "commits"}</span>}
      </header>
      <div className="gf-pr-body">
        {!d && !error ? (
          <div className="gf-pr-wait" role="status" aria-label="Filling the form from the session">
            <Skeleton w="30%" h={11} />
            <Skeleton h={32} r={8} />
            <Skeleton h={120} r={8} />
          </div>
        ) : (
          <>
            <label className="gf-field">
              <span>Title</span>
              <span className="gf-input">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
                <Button type="button" variant="ghost" size="icon-xs" className="gf-spark" aria-label="Write it" title="Write it" onClick={retitle}>
                  <Icon name="agent" size={14} />
                </Button>
              </span>
            </label>
            <Collapsible open={open} onOpenChange={setOpen} className="gf-desc">
              <CollapsibleTrigger className="gf-desc-head">
                {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                Description
              </CollapsibleTrigger>
              <CollapsibleContent className="gf-desc-body">
                <Textarea value={body} onChange={(e) => setBody(e.target.value)} aria-label="Description" rows={6} />
                {clips.length > 0 && (
                  <div className="gf-clips" aria-label="Proof clips">
                    {clips.map((c) => (
                      <Badge key={c} variant="secondary" className="gf-clip">
                        <PlayIcon size={10} />
                        {c}
                      </Badge>
                    ))}
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>
            <div className="gf-pair">
              <label className="gf-field">
                <span>Into</span>
                <Select value={into} onValueChange={setInto} disabled={stack !== NOTHING}>
                  <SelectTrigger className="gf-select gf-mono" aria-label="Into">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {intoOptions.map((b) => (
                      <SelectItem key={b} value={b} className="gf-mono">
                        {b}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="gf-field">
                <span>Stack on</span>
                <Select value={stack} onValueChange={setStack}>
                  <SelectTrigger className="gf-select" aria-label="Stack on">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NOTHING}>Nothing</SelectItem>
                    {others
                      .filter((b) => b !== into)
                      .map((b) => (
                        <SelectItem key={b} value={b} className="gf-mono">
                          {b}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </label>
            </div>
            <label className="gf-draft">
              <Switch checked={asDraft} disabled={asDraft && !draft} onCheckedChange={setDraft} aria-label="Draft" />
              Draft
            </label>
            <PrRows craft={craft} title={title} body={body} files={files.map((x) => x.path)} onTitle={setTitle} onBody={setBody} onStack={() => void f.tell(STACK_ASK).then((ok) => ok && p.onClose())} />
          </>
        )}
        {(error || f.snap.failure) && (
          <p className="gf-why" role="alert">
            {error || f.snap.failure?.error}
          </p>
        )}
      </div>
      <footer className="gf-pr-foot">
        <Button type="button" variant="outline" onClick={p.onClose}>
          Cancel
        </Button>
        <span className="gf-grow" />
        <Button type="button" disabled={!d || !title.trim() || busy || !f.may} onClick={() => void create()}>
          {busy ? <span className="spinner tiny" /> : <Icon name="gitPullRequest" size={14} />}
          {busy ? "Opening…" : asDraft ? "Create draft pull request" : "Create pull request"}
        </Button>
      </footer>
    </section>
  );
}

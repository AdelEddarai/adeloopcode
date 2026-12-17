import { lazy, Suspense, useContext, useEffect, useId, useState, type ReactNode } from "react";
import type { ToolCallStatus } from "@/components/affect/tool-call-card";
import { stepKind } from "../run-strip.js";
import { editCounts, searchHits, testCounts } from "../rich-steps.js";
import { tickEvery } from "./presence.js";
import { doingVerb, stepsSummary } from "../step-summary.js";
import { Shine } from "./shine.js";
import { BrainIcon, CircleDotIcon, EyeIcon, GlobeIcon, MessageCircleQuestionIcon, PencilLineIcon, SearchIcon, SquareTerminalIcon, SquareArrowOutUpRightIcon, Trash2Icon, UsersIcon } from "lucide-react";
import "./run-line.css";
import { useHeldWords } from "./work-line.js";
import { StepList, tookFor, type Step } from "./Response.js";
import { IdeChatContext } from "./ide/mode.js";
import { goingOver, LIVE_WORDS } from "../step-words.js";
import { foldReads } from "../ade-fold.js";

// The kit's Tool Call Group and Card (components/affect), fetched as this file loads, kept out of the first screen load.
const toolsKit = import("@/components/affect/tool-call-card");
const ToolCallGroup = lazy(() => toolsKit.then((m) => ({ default: m.ToolCallGroup })));
const ToolCallCard = lazy(() => toolsKit.then((m) => ({ default: m.ToolCallCard })));
// Rich call bodies (diff, terminal, test counts, search hits) loaded with the first expanded card.
const StepBody = lazy(() => import("./RichSteps.js").then((m) => ({ default: m.StepBody })));
/** The kinds a card draws as themselves: a command, a test run, an edit, a search. */
const RICH = new Set(["run", "test", "edit", "search"]);

/** Compact right-aligned telemetry for a step row (+12 −3, 14 passed, 8 hits). */
function stepMeta(s: Step): ReactNode {
  if (s.state === "waiting") return <span className="rl-meta-muted">didn't run</span>;
  if (!s.call || s.state === "running") return null;
  const kind = stepKind(s);
  if (kind === "edit") {
    const c = editCounts(s.call.args);
    if (!c || (!c.added && !c.removed)) return null;
    return (
      <span className="rl-meta-diff">
        {c.added > 0 && <span className="rl-meta-add">+{c.added}</span>}
        {c.removed > 0 && <span className="rl-meta-del">−{c.removed}</span>}
      </span>
    );
  }
  if (kind === "test") {
    const t = testCounts(s.call.output);
    if (!t) return null;
    return t.failed ? (
      <span className="rl-meta-bad">{t.failed} failed{t.passed ? ` · ${t.passed} passed` : ""}</span>
    ) : (
      <span className="rl-meta-ok">{t.passed} passed</span>
    );
  }
  if (kind === "search") {
    const h = searchHits(s.call.output);
    if (!h.total) return null;
    return <span className="rl-meta-muted">{h.total} {h.total === 1 ? "hit" : "hits"}{h.files.length > 1 ? ` · ${h.files.length} files` : ""}</span>;
  }
  return null;
}

const PLAN_STEP = /^(todo|todowrite|todo_write|update_plan)$/i;
/** Calls that answer immediately (read, edit, delete, search): sub-second ms is noise. */
const INSTANT = new Set(["read", "edit", "delete", "search"]);
const ThinkingState = lazy(() => import("@/components/affect-pro/thinking-state").then((m) => ({ default: m.ThinkingState })));

/** One kind of step in Code's column tool group. */
function KindRow({ children }: { status: ToolCallStatus; icon: ReactNode; startedAt?: number | undefined; children: ReactNode }) {
  return <div className="rl-group">{children}</div>;
}

const lastLine = (out: string) => {
  const lines = out.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return (lines.findLast((l) => /error|fail|✖|not ok|exception|denied|not found/i.test(l) && !/^ℹ|^#\s*fail\s+\d/i.test(l)) ?? lines.at(-1) ?? "It failed.").slice(0, 240);
};
const statusOf = (ss: readonly Step[]): ToolCallStatus => (ss.some((x) => x.state === "running") ? "running" : ss.some((x) => x.state === "failed") ? "error" : "success");

type Block = { kind: "work"; id: string; steps: Step[] } | { kind: "think"; key: string; thought: string; secs: number } | { kind: string };

const doingOf = (s: Step) => `${doingVerb(s.verb)}${s.target ? ` ${clip(s.target, 72)}` : ""}`;
const clip = (s: string, n: number) => ((t) => (t.length > n ? `${t.slice(0, n - 1)}…` : t))(s.replace(/\s+/g, " "));
const baseOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** A crew mate's step in plain words for its working line. */
export function plainStep(blocks: readonly Block[], waiting = false): { words: string; full: string; kind: string } {
  if (waiting) return { words: "Waiting for an answer", full: "Waiting for an answer", kind: "" };
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : []));
  const s = steps.findLast((x) => x.state === "running") ?? (blocks.at(-1)?.kind === "think" ? undefined : steps.at(-1));
  if (!s) return { words: "Thinking", full: "Thinking", kind: "think" };
  const full = doingOf(s);
  const k = stepKind(s);
  const file = s.target ? clip(baseOf(s.target), 40) : "";
  if (s.verb === "Searched the web") return { words: "Searching the web", full, kind: "search" };
  if (k === "read") return { words: file ? `Reading ${file}` : "Reading files", full, kind: "read" };
  if (k === "search") return { words: "Searching the code", full, kind: "search" };
  if (k === "edit") return { words: file ? `Editing ${file}` : "Editing files", full, kind: "edit" };
  if (k === "delete") return { words: file ? `Deleting ${file}` : "Deleting files", full, kind: "edit" };
  if (k === "test") return { words: "Running the tests", full, kind: "run" };
  if (k === "run") return { words: /\b(build|tsc|compile)\b/i.test(s.target ?? "") ? "Building" : "Running a command", full, kind: "run" };
  return { words: doingVerb(s.verb).replace(/…$/, ""), full, kind: "work" };
}

function GroupIcon({ k, tip }: { k: string; tip?: string }) {
  const I =
    k === "think"
      ? BrainIcon
      : k === "read"
        ? EyeIcon
        : k === "search"
          ? SearchIcon
          : k === "edit"
            ? PencilLineIcon
            : k === "delete"
              ? Trash2Icon
              : k === "run"
                ? SquareTerminalIcon
                : k === "web"
                  ? GlobeIcon
                  : k === "open"
                    ? SquareArrowOutUpRightIcon
                    : k === "ask"
                      ? MessageCircleQuestionIcon
                      : k === "crew"
                        ? UsersIcon
                        : CircleDotIcon;
  const mark = <I className="rl-icon" data-k={k.split(":")[0]} aria-hidden="true" />;
  return tip ? <span className="rl-mk" title={tip}>{mark}</span> : mark;
}

const OWN_MARK = new Set(["read", "search", "edit", "delete", "run", "web", "open", "think"]);

function groupOf(s: Step): { key: string; label: string } {
  if (s.mark === "@") return { key: "crew", label: "With the crew" };
  if (s.verb === "Searched the web") return { key: "web", label: "Searched the web" };
  if (s.verb === "Opened") return { key: "open", label: "Opened" };
  const k = stepKind(s);
  if (k === "read") return { key: "read", label: "Looked at" };
  if (k === "search") return { key: "search", label: "Searched" };
  if (k === "edit") return { key: "edit", label: "Changed" };
  if (k === "delete") return { key: "delete", label: "Deleted" };
  if (k === "run" || k === "test") return { key: "run", label: "Ran" };
  if (k === "ask") return { key: "ask", label: "Asked" };
  return { key: `other:${s.verb}`, label: s.verb };
}

export function doingKind(blocks: readonly Block[], live: boolean): string {
  if (!live) return "";
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : []));
  const now = steps.findLast((s) => s.state === "running");
  if (!now) return blocks.at(-1)?.kind === "think" || !steps.length ? "think" : "work";
  const k = stepKind(now);
  return k === "test" ? "run" : k === "delete" ? "edit" : k;
}

export function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => tickEvery(1000, setNow), []);
  return <span className="rl-clock">{now - since >= 1000 ? tookFor(now - since) : ""}</span>;
}

export function RunLine({
  blocks,
  live,
  since,
  took,
  waiting = false,
  writing = false,
  drafting = "",
  notes,
  plain = false,
  startOpen = false,
  bare = false,
}: {
  blocks: readonly Block[];
  live: boolean;
  since?: number;
  took: number;
  waiting?: boolean;
  writing?: boolean;
  drafting?: string;
  forecast?: string;
  notes?: ReactNode;
  plain?: boolean;
  startOpen?: boolean;
  bare?: boolean;
}) {
  const inColumn = useContext(IdeChatContext) !== null;
  // Open live while steps are running so the compact tree streams cleanly; folds to one quiet line once done (unless errors remain or manually toggled).
  const [userOpen, setUserOpen] = useState<boolean | null>(startOpen || bare ? true : null);
  const [group, setGroup] = useState<string | null | undefined>(undefined);
  const [shownStep, setShownStep] = useState<string | null | undefined>(undefined);
  const body = useId();
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : [])).filter((s) => !PLAN_STEP.test(s.call?.name ?? ""));
  const thinks = blocks.filter((b): b is Extract<Block, { kind: "think" }> => b.kind === "think" && "thought" in b);
  const thoughtOwn = thinks.some((t) => t.thought.trim());
  const thoughtSecs = thinks.reduce((n, t) => n + t.secs, 0);
  const running = steps.findLast((s) => s.state === "running");
  const failed = steps.filter((s) => s.state === "failed").length;
  const open = userOpen ?? (live ? steps.length > 0 : failed > 0);
  const setOpen = (next: boolean) => setUserOpen(next);

  const plainNow = plainStep(blocks, waiting);
  const subsOut = blocks.reduce((n, b) => n + (b.kind === "subs" && "rows" in b ? (b.rows as { state: string }[]).filter((r) => r.state === "working").length : 0), 0);
  const word = waiting
    ? "Waiting for an answer"
    : writing
      ? LIVE_WORDS.writing
      : drafting
        ? drafting
        : running
          ? plainNow.words
          : subsOut
            ? `Waiting on ${subsOut === 1 ? "a subagent" : `${subsOut} subagents`}`
            : blocks.length || steps.length
              ? (steps.length && blocks.at(-1)?.kind !== "think" && goingOver(plainNow.words)) || LIVE_WORDS.thinking
              : LIVE_WORDS.starting;
  const empty = !steps.length && !thinks.length;
  const full = running && !drafting ? doingOf(running) : word;
  const words = useHeldWords(word, live);
  const firstFail = steps.find((x) => x.state === "failed");
  const opened = group === undefined ? (live && running && !bare ? groupOf(running).key : !live && firstFail && !bare ? groupOf(firstFail).key : null) : group;
  const pick = (key: string) => setGroup(opened === key ? null : key);
  const summary = stepsSummary(steps, thoughtSecs);
  const doneLine = [took >= 1000 ? `Worked ${tookFor(took)}` : "", took >= 1000 ? summary.charAt(0).toLowerCase() + summary.slice(1) : summary].filter(Boolean).join(" · ");

  const groups: { key: string; label: string; steps: Step[] }[] = [];
  for (const s of steps) {
    const g = groupOf(s);
    const at = groups.find((x) => x.key === g.key);
    if (at) at.steps.push(s);
    else groups.push({ ...g, steps: [s] });
  }
  const what = (g: { key?: string; steps: Step[] }) =>
    g.key === "crew" ? clip([...new Set(g.steps.map((s) => s.verb))].map((v, i) => (i ? v.charAt(0).toLowerCase() + v.slice(1) : v)).join(", "), 90) : clip([...new Set(g.steps.map((s) => s.target).filter((t): t is string => !!t))].join(", "), 90);
  const side = (g: { key: string; steps: Step[] }) => {
    const bad = g.steps.filter((s) => s.state === "failed").length;
    const n = g.steps.length;
    if (bad) return { text: `${bad} failed`, tone: "bad" };
    if (g.steps.some((s) => s.state === "running")) return { text: "now", tone: "live" };
    return { text: g.key === "read" || g.key === "edit" || g.key === "delete" ? `${new Set(g.steps.map((s) => s.target)).size} file${new Set(g.steps.map((s) => s.target)).size === 1 ? "" : "s"}` : `${n}×`, tone: "" };
  };

  const liveToolsLabel = steps.length ? `${words} · ${steps.length} ${steps.length === 1 ? "tool" : "tools"}` : words;
  const doneLabel = ((t) => t.charAt(0).toUpperCase() + t.slice(1))(summary.replace(/\s*[·,]\s*\d+ failed\b/g, ""));

  const bodyEl = open && !empty && (
    <div id={body} className="rl-body">
      {thinks.length > 0 && (
        <div className="rl-group">
          <button type="button" className="rl-row" aria-expanded={opened === "think"} onClick={() => pick("think")}>
            <span className="rl-label"><GroupIcon k="think" {...(inColumn && thoughtOwn ? { tip: "Thought" } : {})} /><span className="rl-lt" {...(thoughtOwn ? { "data-own": "" } : {})}>Thought</span></span>
            <span className="rl-what">{clip(thinks.map((t) => t.thought).join(" "), 90)}</span>
            <span className="rl-side">{thoughtSecs ? tookFor(thoughtSecs * 1000) : ""}</span>
          </button>
          {opened === "think" && <p className="rsp-tl-thought rl-thought">{thinks.map((t) => t.thought).join("\n\n")}</p>}
        </div>
      )}
      {groups.map((g) => {
        const s = side(g);
        return (
          <div key={g.key} className="rl-group">
            <button type="button" className="rl-row" aria-expanded={opened === g.key} onClick={() => pick(g.key)}>
              <span className="rl-label"><GroupIcon k={g.key} {...(inColumn && OWN_MARK.has(g.key) && what(g) ? { tip: g.label } : {})} /><span className="rl-lt" {...(OWN_MARK.has(g.key) && what(g) ? { "data-own": "" } : {})}>{g.label}</span></span>
              <span className="rl-what">{what(g)}</span>
              <span className={`rl-side${s.tone ? ` ${s.tone}` : ""}`}>{s.text}</span>
            </button>
            {opened === g.key && <StepList steps={g.steps} />}
          </div>
        );
      })}
      {notes}
    </div>
  );

  const card = !empty && (
    <Suspense fallback={<div className="rl-card rl-wait"><span className="rl-done">{live ? liveToolsLabel : doneLabel}</span></div>}>
      <ToolCallGroup
        open={open}
        onOpenChange={setOpen}
        label={live ? liveToolsLabel : doneLabel}
        runningLabel={liveToolsLabel}
        className="rl-tools"
        {...(!live && took >= 1000 ? { duration: took } : {})}
      >
        {inColumn ? (
          [
            thinks.length > 0 && (
              <KindRow key="think" status="success" icon={<GroupIcon k="think" />}>
                <button type="button" className="rl-row" aria-expanded={opened === "think"} onClick={() => pick("think")}>
                  <span className="rl-label"><GroupIcon k="think" {...(inColumn && thoughtOwn ? { tip: "Thought" } : {})} /><span className="rl-lt" {...(thoughtOwn ? { "data-own": "" } : {})}>Thought</span></span>
                  <span className="rl-what">{clip(thinks.map((t) => t.thought).join(" "), 90)}</span>
                  <span className="rl-side">{thoughtSecs ? tookFor(thoughtSecs * 1000) : ""}</span>
                </button>
                {opened === "think" && <p className="rsp-tl-thought rl-thought">{thinks.map((t) => t.thought).join("\n\n")}</p>}
              </KindRow>
            ),
            ...groups.map((g) => {
              const st = side(g);
              const status = statusOf(g.steps);
              return (
                <KindRow key={g.key} status={status} icon={<GroupIcon k={g.key} />} {...(status === "running" && since !== undefined ? { startedAt: since } : {})}>
                  <button type="button" className="rl-row" aria-expanded={opened === g.key} onClick={() => pick(g.key)}>
                    <span className="rl-label"><GroupIcon k={g.key} {...(inColumn && OWN_MARK.has(g.key) && what(g) ? { tip: g.label } : {})} /><span className="rl-lt" {...(OWN_MARK.has(g.key) && what(g) ? { "data-own": "" } : {})}>{g.label}</span></span>
                    <span className="rl-what">{what(g)}</span>
                    <span className={`rl-side${st.tone ? ` ${st.tone}` : ""}`}>{st.text}</span>
                  </button>
                  {opened === g.key && <StepList steps={g.steps} shown={shownStep === undefined ? (g.steps.find((x) => x.state === "failed" && x.detail)?.id ?? null) : shownStep} onShown={setShownStep} />}
                </KindRow>
              );
            }),
          ]
        ) : (
          [
            ...(thinks.length
              ? [
                  <ToolCallCard
                    key="think"
                    name="thinking"
                    action="Thought"
                    summary={clip(thinks.map((t) => t.thought).join(" "), 84)}
                    icon={<GroupIcon k="think" />}
                    status="success"
                    result={thinks.map((t) => t.thought).join("\n\n")}
                    {...(thoughtSecs ? { duration: thoughtSecs * 1000 } : {})}
                  />,
                ]
              : []),
            ...foldReads(
              steps,
              (x) => (x.state !== "failed" && x.state !== "running" && (stepKind(x) === "read" || stepKind(x) === "search") ? (stepKind(x) as "read" | "search") : null),
              (x) => x.file ?? (stepKind(x) === "read" ? (x.target ?? "") : ""),
              (x) => x.thought ?? "",
            ).map((f) => {
              if (f.kind === "reads") {
                const ss = f.steps!;
                const filesTail = [...f.files!, ...(f.more ? [`+${f.more} more`] : [])].join(" · ");
                return (
                  <ToolCallCard
                    key={`reads-${ss[0]!.id}`}
                    name="read"
                    className="rl-reads"
                    action={f.title}
                    summary={filesTail || undefined}
                    icon={<GroupIcon k={ss.every((x) => stepKind(x) === "search") ? "search" : "read"} />}
                    status="success"
                    body={<StepList steps={ss} />}
                  />
                );
              }
              const x = f.step!;
              const status: ToolCallStatus = x.state === "running" ? "running" : x.state === "failed" ? "error" : x.state === "waiting" ? "queued" : "success";
              const action = x.state === "running" ? doingVerb(x.verb) : x.verb;
              const meta = stepMeta(x);
              return (
                <ToolCallCard
                  key={x.id}
                  name={(x.call?.name ?? x.verb).toLowerCase()}
                  action={action}
                  summary={x.target ? clip(x.target, 84) : undefined}
                  meta={meta}
                  icon={<GroupIcon k={groupOf(x).key} />}
                  status={status}
                  {...(x.call ? { args: x.call.args, startedAt: x.call.startedAt } : {})}
                  {...(x.call?.output ? { result: x.call.output.length > 6000 ? `${x.call.output.slice(0, 6000)}\n…` : x.call.output } : {})}
                  {...(x.call?.ms !== undefined && !(INSTANT.has(stepKind(x)) && x.call.ms < 1000) ? { duration: x.call.ms } : {})}
                  {...(status === "error" ? { error: lastLine(x.call?.output ?? ""), defaultOpen: true } : {})}
                  {...(x.call && status !== "running" && RICH.has(stepKind(x)) && (stepKind(x) !== "edit" || editCounts(x.call.args))
                    ? {
                        body: (
                          <Suspense fallback={null}>
                            <StepBody s={x} />
                          </Suspense>
                        ),
                      }
                    : {})}
                />
              );
            }),
          ]
        )}
      </ToolCallGroup>
    </Suspense>
  );

  if (!bare)
    return (
      <div className={`rl${live ? " live" : ""}${failed && !live ? " has-fail" : ""}`}>
        {/* Only render the standalone live indicator before any tool/thought group exists, preventing duplicate headers & clocks. */}
        {live && !waiting && empty && (
          <div className="rl-think">
            <span className="rl-now" {...(full !== words ? { title: full } : {})}>
              <Suspense fallback={<Shine on className="rl-now">{words}</Shine>}>
                <ThinkingState steps={[]} live headOnly title={words} {...(since !== undefined ? { since } : {})} />
              </Suspense>
            </span>
          </div>
        )}
        {card}
        {!live && empty && doneLine && <div className="rl-quiet">{doneLine}</div>}
      </div>
    );
  return (
    <div className={`rl${live ? " live" : ""}${failed && !live ? " has-fail" : ""} bare`}>
      {bodyEl}
    </div>
  );
}

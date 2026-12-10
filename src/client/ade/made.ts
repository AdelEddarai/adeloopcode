import { callsOf, commandOf, devServerOf, fencesMade, isDataCommand, isLong, isTestCommand, tableIn, testCardOf, versioned, type MadeItem } from "../../ade.js";
import { MAIN_LANE, type SessionEvent } from "../../types.js";

const n = (x: number) => x.toLocaleString("en-US");

/** The shelf's items (ADE frame 7), read from the session's log: kept apart so the chat's card and the side panel share them. */
/** Everything the agents made in this session, newest last: pages, drawings and diagrams they wrote, test runs, long logs, data, live pages, files. */
export function madeIn(events: readonly SessionEvent[]): MadeItem[] {
  const out: MadeItem[] = [];
  const lanes = new Set(events.map((e) => e.lane ?? MAIN_LANE));
  for (const e of events) if (e.body.type === "agent.message" && e.body.text.includes("```")) out.push(...fencesMade(e.body.text, e.lane ?? MAIN_LANE, e.seq));
  // Where each call was made, read once: looked up per call it made the shelf cost the square of the log (spec 13's feed budget).
  const at = new Map<string, number>();
  for (const e of events) if (e.body.type === "agent.message") for (const t of e.body.toolCalls) at.set(t.id, e.seq);
  for (const lane of lanes) {
    const calls = callsOf(events, lane, 0, Infinity);
    for (const c of calls) {
      const cmd = commandOf(c);
      const seq = at.get(c.id) ?? 0;
      if (c.running || !c.output) {
        if (/^(write|write_file|create_file)$/i.test(c.name) && !c.failed && typeof c.args.file_path === "string") out.push({ id: `file:${c.id}`, kind: "file", title: String(c.args.file_path).split(/[\\/]/).pop()!, facts: String(c.args.file_path), lane, seq });
        continue;
      }
      if (cmd && isTestCommand(cmd)) {
        const t = testCardOf(cmd, c.output, c.ms);
        if (t) out.push({ id: `test:${c.id}`, kind: "test", title: /playwright|e2e/i.test(cmd) ? "End-to-end tests" : "Tests", facts: `${n(t.passed)} passed${t.failed ? ` · ${n(t.failed)} failed` : ""}`, lane, seq, source: cmd });
      }
      if (cmd && isLong(c.output, c.full)) out.push({ id: `log:${c.id}`, kind: "log", title: cmd.length > 36 ? `${cmd.slice(0, 35)}…` : cmd, facts: `${n(c.full?.lines ?? c.output.split("\n").length)} lines`, lane, seq, source: cmd });
      if (cmd && isDataCommand(cmd) && tableIn(c.output)) out.push({ id: `data:${c.id}`, kind: "data", title: tableIn(c.output)!.columns.slice(0, 3).join(", "), facts: `${tableIn(c.output)!.rows.length} rows`, lane, seq, source: cmd });
      const dev = cmd ? devServerOf(cmd, c.output) : null;
      if (dev) out.push({ id: `preview:${dev.url}`, kind: "preview", title: dev.url.replace(/^https?:\/\//, ""), facts: "Live page", lane, seq, source: dev.url });
      if (/^(write|write_file|create_file)$/i.test(c.name) && !c.failed && typeof c.args.file_path === "string") out.push({ id: `file:${c.id}`, kind: "file", title: String(c.args.file_path).split(/[\\/]/).pop()!, facts: String(c.args.file_path), lane, seq });
    }
  }
  const dedup = new Map(out.map((x) => [x.id, x]));
  return versioned([...dedup.values()].sort((a, b) => a.seq - b.seq));
}


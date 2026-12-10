// What every first screen downloads before it can draw: app.js and the chunks it imports statically (the eager closure), built
// as the production build builds it. The Markdown and motion stack behind an answer (~300 KB packed) once slipped into it through
// one static import (Teammates.tsx -> message.tsx), doubling the first load between Oct 22 and Nov 4 2026 (327 -> 637 KB
// brotli). These keep it out, and keep the whole first load under a budget. Re-measure in detail: engineering/PERF.md.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { brotliCompressSync, constants } from "node:zlib";
import { build, type Metafile } from "esbuild";
import { clientBuildOptions } from "../src/client-build.js";

type Load = { kb: number; modules: string[]; /** Its biggest modules as built, for a failure to say where to look. */ biggest: string };

/**
 * Brotli KB and modules of app.js's eager closure (`first`), and of that with the session screen's chunk and its static imports
 * (`session`: what a session link waits on), for one edition.
 */
async function loads(edition: "hosted" | "local"): Promise<{ first: Load; session: Load }> {
  const was = process.env.FRIDAY_EDITION;
  if (edition === "local") process.env.FRIDAY_EDITION = "local";
  else delete process.env.FRIDAY_EDITION;
  try {
    const out = path.resolve("desktop/.bundle-test");
    const r = await build({ ...clientBuildOptions(out, false), metafile: true, write: false });
    const rel = (p: string) => path.relative(out, path.resolve(p));
    const outputs = new Map<string, Metafile["outputs"][string]>(Object.entries(r.metafile!.outputs).map(([k, v]) => [rel(k), v]));
    const files = new Map(r.outputFiles!.map((f) => [path.relative(out, f.path), f.contents]));
    const closure = (from: string[]): Load => {
      const seen = new Set<string>();
      const walk = (p: string) => {
        if (seen.has(p)) return;
        seen.add(p);
        for (const i of outputs.get(p)?.imports ?? []) if (i.kind === "import-statement") walk(rel(i.path));
      };
      from.forEach(walk);
      let bytes = 0;
      const modules = new Set<string>();
      const sizes = new Map<string, number>();
      for (const p of seen) {
        bytes += brotliCompressSync(files.get(p)!, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
        for (const [m, i] of Object.entries(outputs.get(p)!.inputs)) {
          modules.add(m);
          sizes.set(m, (sizes.get(m) ?? 0) + i.bytesInOutput);
        }
      }
      const biggest = [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([m, b]) => `${m} ${(b / 1024).toFixed(1)} KB`).join(", ");
      return { kb: bytes / 1024, modules: [...modules], biggest };
    };
    const sessionChunk = [...outputs].find(([k, v]) => k.endsWith(".js") && v.entryPoint?.endsWith("client/SessionView.tsx"))?.[0];
    assert.ok(sessionChunk, "the session screen is a chunk of its own");
    return { first: closure(["app.js"]), session: closure(["app.js", sessionChunk!]) };
  } finally {
    if (was === undefined) delete process.env.FRIDAY_EDITION;
    else process.env.FRIDAY_EDITION = was;
  }
}

// Each loads with the session screen (or later), never with the app itself.
const LATER = [/node_modules\/streamdown\//, /node_modules\/parse5\//, /node_modules\/marked\//, /node_modules\/framer-motion\//, /node_modules\/katex\//, /node_modules\/@codemirror\//, /src\/client\/AnswerParts\.tsx$/, /src\/client\/Activity\.tsx$/, /src\/client\/Settings\.tsx$/, /node_modules\/qrcode-generator\//, /src\/client\/(TeammatePage|TeamBrief|CrewSkills|RunReview)\.tsx$/];

for (const edition of ["hosted", "local"] as const) {
  test(`${edition}: the first load has no answer rendering, motion, editor or Settings page in it, a session's has no CodeMirror, and both stay under budget`, async (t) => {
    const { first, session } = await loads(edition);
    const { kb, modules } = first;
    t.diagnostic(`app.js first load: ${kb.toFixed(1)} KB brotli, ${modules.length} modules; with the session screen ${session.kb.toFixed(1)} KB`);
    for (const re of LATER) assert.deepEqual(modules.filter((m) => re.test(m)).slice(0, 3), [], `${re} is in app.js's first load: import it lazily (see lazy-answer.tsx)`);
    // Brotli at the build's quality 11 (src/pack-built.ts). Nov 5 2026: 427 KB hosted and local (443 before the teammate page, team
    // brief, skills and run review left it). Raise it only on purpose. Nov 9 2026: 444.8 hosted, 446.4 local (444.4 before), with
    // voice input's mic and key in the home box (VoiceMic.tsx, ~2 KB; its engine and the model's worker load at the first press):
    // raised to 448 on purpose. Nov 10 2026: 446.8 hosted, 448.7 local (447.9 before), with Qwen's own mark in place of a bot
    // (BrandMarks.tsx, one path of ~1.9 KB, shown wherever a tool is named; Arun: "use this for the qwen code icon"), the sign-in
    // notes and the ACP registry already moved to chunks of their own: raised to 450 on purpose. Nov 11 2026: 449.2 hosted, 450.8
    // local (448.5 and 450.1 before 3A), with the production sidebar's rail and agents list in the open-source build (Sidebar.tsx
    // OssRail, AgentsSection) and a lead's hand-outs as one line (Teammates.tsx TeamTalk); the Agents page, crew setup and the
    // plan are chunks of their own, and the plain words for a teammate's ask stay with the Agents page: raised to 452 on purpose.
    // Nov 13 2026: 450.7 hosted, 452.4 local (448.9 and 450.6 before), with Code and Crew, connected in a coding session's box: your
    // crew in Add an agent, "@Kit" and "@Checkout" with their faces and colours, Keep this going from a run and a row (crew-at.tsx,
    // mention-tint.tsx); the hand-off lines, the sheet and the fetches load on their own: raised to 454 on purpose; to 456 for the crew typing in the chat and a room's own folders (2026-11-15); to 458 for the menu bar's own page (its entry beside the app's) and the permissions' marks (2026-11-16); to 459 for the "@" list
    // in a session's box following the crew live, a crew mate or room taken away never offered (crew-at.tsx useCrewTargets; 458.1
    // local, 2026-11-16); to 461 for a room's Project and its repo picker (RoomProject.tsx, and Workspace.tsx RepoPicker, the
    // folder picker refined for repos; 460.3 local, 2026-11-17: a chunk of its own measured 0.4 KB worse, so it stays); to 462 for
    // the room's branch picker and the session list folding for the side panel in a small window (list-yield.ts; 461.1 local,
    // 2026-11-17); to 467 for the rail's limit rings and each tool's accounts on them and in their card (gauge.tsx RailRing,
    // account-glance.tsx; Accounts.tsx useAccountActions) and Deep Dive's finder (465.7 local, 2026-11-17: loading the card and the
    // finder on their own measured no smaller, so they stay); to 468 for a room's Project as a folder too (the picker's Folders,
    // RoomProject.tsx) and a thread laid out as a chat of its own (Teammates.tsx ThreadPanel; 467.5 local, 2026-11-17); to 470 for
    // hand-offs to a crew mate's page (Teammates.tsx, +1.0 KB raw), no tooltip left up after a press (Tooltips.tsx, +0.5) and the
    // sidebar's (+0.3): 468.2 local, 2026-11-18, from 467.45 at 324de1e0; no one piece is big enough to be worth loading later.
    // To 473 for the compact model picker (its rail, favourites, your keys and local models, the plan and effort rows; the
    // composer's picker is on the first screen) and Muse Code's own mark: 471.6 local, 2026-11-18. To 474 for dragging in the
    // sidebars (sidebar-drag.ts: groups that open under a drag, New group and New project targets): 473.3 local, 2026-11-19. To 476
    // for the Code list's rows redone (their folder, branch and change, the filter beside New thread, several picked and acted on,
    // ⌘⌥'s numbers): 475.4 local, 2026-11-19, from 473.6; all on the first screen. To 484 for Code's switch (ide/mode.ts, the
    // Agents/Code dropdown and folder pill in WindowNav.tsx, App.tsx's hand-over to the IDE; ~5.5 KB: 480.6 local, 479 hosted,
    // 2026-11-19): the IDE itself (IdeView, CodeMirror, the editor, git, terminal) is one lazy chunk and is not in this count.
    // To 487 for Friday IDE's waves 1 and 2 on the first screen: the Code chats' links to Agents (one Waiting on you, Open in Code,
    // Send to Agents: ide/code-chats.ts, ide/waiting.ts, Attention.tsx) and Code's box; the Race button and its picker load when
    // drawn (Code.tsx lazy). 485.4 local, 483.3 hosted, 2026-11-20, from about 481 and 484.
    // To 489 for Friday IDE's wave 4, pings that wait while you type (ide/quiet.ts, quiet-queue.ts, the held toast in DoneToasts.tsx and
    // Attention.tsx's hold; the summary itself loads when one arrives: quiet-arrive.ts). 487.0 local, 2026-11-20.
    // To 491 for spec 13's live rows (Wave 3 E: the sidebar's one shared clock, a working row's step, Asks, a finished row's pull
    // request, the thread list's live line, counts that move): 490.4 local, 2026-11-24, from 489.5 (already over 489 on w13-guard).
    // To 493 for spec 13's polish: one wording for a working agent everywhere (step-words.ts liveWords in the sidebar's row) and a
    // finished run summed up by its latest check (check-state.ts): 491.8 local, 491.1 hosted, 2026-11-24.
    // Down to 445 once names were minified (b830e2fb, spec 13 Wave 2): 431.9 hosted, 432.9 local, 2026-11-24, from 489.5. Raise it
    // only on purpose, saying why, as above. To 447 for Captains on the first screen (spec 14: the sidebar's folded Captains row, a
    // project card's Captain band, Home's Captains card with its states, and the window they open): 445.2 local, 2026-11-25. The
    // window and its settings could load when opened, a follow-up if this grows again. (They do now: ManagerWindow is lazy.) To 448
    // for the coding tools' mode table (types.ts TOOL_MODES, which the mode menus grey out by, 0.6 KB) and missions' calls in
    // Managers.tsx's API (0.2 KB): 447.1 local, 2026-11-27 (Arun: "fix uneven across tools", "missions"). To 449 for the
    // sidebar's folds that open by their own height (sidebar-fold.tsx; Arun: "iron out any laggy/buggy closing and opening of the
    // project cards") and the project overview's route and its needs-you dot (need-sids.ts; the page itself is lazy): 448.2 local,
    // 2026-11-27.
    // To 450 on Nov 28 2026 for 0.4.5: own models' context events in types.ts (agent.message's window, context.compacted and
    // context.restored) and the Captain fixes (the bar's projects, its loaded flag): 449.0 local.
    // To 452 on Dec 2 2026 for 0.4.10, measured on the release branch: the crew room's calmer head and its live line, the Coding
    // tools page around each account and the account emails on the usage card, and Friday for Chrome's Settings row (450.3 hosted,
    // 451.0 local).
    // To 454 on Dec 2 2026 for decisions pinned over the box: the projection reads an open decision off an agent's last message
    // (decisions.ts, its heuristic's patterns), so every window counts it the same; the dock itself is in the session's chunk (452.8
    // hosted, 453.5 local).
    // To 455 on Dec 2 2026 for Point at it's key (point-key.ts and ⌘K's Point at it; the overlay loads on its own): 454.5 local, from
    // 453.5.
    // To 457 on Dec 5 2026: already 456.7 local and 455.7 hosted at 87fb2489, before tab groups, which add nothing here but a row of
    // the shortcuts list (455.8 hosted with them). To 459 the same day for every project getting a Captain (Arun: "Build it"): the
    // sidebar's project cards carry the rocket, the "Where does it live?" menu and the Captain match by project (458.1 local).
    // To 460 on Dec 5 2026 for menus' disabled items reading as disabled (chrome.css) and the tab groups' menus showing only what
    // can be done: 459.1 local, from 459.0.
    // Also on Dec 5 2026, the Changes tab's git flow (Arun: "1-5", then "ok looks good"): install-next at 8636b092 was already
    // 459.1 local; the flow adds 0.1 (a failure's git output carried back with a command's answer, useSession.ts). Its box, bar,
    // thread card row and PR form load on their own (459.2 local, 458.1 hosted).
    // To 461 at release 0.4.11 (cb9018f8, 460.0 local, 459.1 hosted): today's fixes that live in the first screen, the per-repo
    // Commit in the changes tree, the file tab's Open in Code and its line, and Make's logo asked for where it exists.
    // To 462 on Dec 6 2026 for the ADE session's polish that lives in the first screen (Arun: "close any gaps"): the star asked only
    // when the agents are idle and no panel is under its corner (DoneToasts.tsx), done pills grey (agent-viz.css, thread-card.css) and the
    // narrow tab strip keeping its front tab's name (tab-groups.css): 461.4 local, 460.7 hosted.
    // To 463 on Dec 6 2026 for the check audit (462.4 local; Arun: "the whole entire checks process is fully accurate and stable"):
    // the session socket reads older verdict records whole and keeps a running check's output for the Check panel (verdict-read.ts
    // tolerateVerdict and settled, check-out.ts), which must be there before any panel opens.
    // Both raises above landed together in the Dec 6 2026 merge; set from the measured size after the merge.
    // To 467 on Dec 6 2026 for the sidebar sliding without the session reflowing every frame (shell-slide.ts, listening from the
    // app's first screen; Arun: "openning and closing the side bar in a coding sessions is so laggy and slow as well"): install-next
    // already measured 465.3 local before it; 466.1 local, 465.1 hosted with it.
    // To 468 on Dec 7 2026 for the v0.4.13 release check (467.1 local): the day's sidebar fold work (the tab bar's insets, the box
    // measured in one layout), the huddle gap and the folded change card, each a few hundred bytes in what the first screen already
    // draws; no one piece is big enough to be worth loading later.
    // To 470 on Dec 8 2026 for the v0.4.14 release check: 473.1 local, from 467.1, but most of that was beside.ts's rules (10 KB) in
    // the first load through the box's send importing splitSeen from it, now in seen-tag.ts, and Settings › Beside you's store through
    // Attention.tsx's corner check, gone with the corner (8bb55685). What is left (468.5 local) is the ⌘⇧Space box's send and its
    // threads' news for the menu bar's mark (Attention.tsx, local-main.tsx) and the crew's always-on chip's icons.
    const FIRST = 470;
    assert.ok(kb < FIRST, `The first screen downloads ${kb.toFixed(1)} KB brotli of app.js and its static imports, ${(kb - FIRST).toFixed(1)} KB over its ${FIRST} KB budget: something now loads with the app that could wait. Load it lazily (lazy-answer.tsx, React.lazy) or say why above and raise the budget. Its biggest modules as built: ${first.biggest}.`);
    // A session link waits on the session screen too: CodeMirror (~150 KB packed) loads with the first file opened, not here
    // (mirror-editor.tsx). Nov 4 2026, merged with build/e2e-hardening: 890 KB hosted (1,048 KB before; Oct 22: 710 KB).
    assert.deepEqual(session.modules.filter((m) => /node_modules\/@codemirror\//.test(m)).slice(0, 3), [], "CodeMirror is in the session screen's first load: keep it in mirror-editor.tsx, loaded lazily");
    // Nov 8 2026: 922 KB hosted, 919 local, with the folder picker's sources and rows (Workspace.tsx, 0.2.19): raised to 930 on purpose.
    // Nov 11 2026: 934.6 hosted, 931.8 local (930.6 and 927.6 before), with a crew chat's folded steps, result card and plain-words
    // permission card (Activity.tsx; a chunk of their own saved 0.3 KB and flashed the old card while it loaded): raised to 936.
    // Nov 11 2026, later: 936.0 hosted, 933.4 local, with a run's NO_UPDATE said in words and a lead's hand-out lines able to move a
    // piece (Activity.tsx, AgentTalk.tsx); the plan and its actions load on their own: raised to 940 on purpose.
    // Nov 13 2026: 941.5 hosted, 938.7 local (936.5 and 933.6 before), with the same: raised to 943 on purpose.
    // Nov 13 2026, the Friday Teams port (Code and Crew connected, the allowlist read as a shell reads it): 944.5 hosted, 941.6
    // local, with the 16 KB allowlist loaded at the first card that offers Always allow rather than here: raised to 946 on purpose.
    // Nov 14 2026, the session screen matched to Friday Teams: 947.9 hosted, 945.3 local (944.2 and 941.3 before), with one agent
    // state for every view and plain-words errors (agent-state.ts) and the status bar's agent list; the row's words (agent-line.ts)
    // stay in the first load without the rest, and the crew's rows in the list load when it opens: raised to 949 on purpose.
    // Nov 15 2026: 949.8 hosted, 947.2 local, with a crew mate's chat as a teammate's: the line its crew work folds to, its threads
    // found by session, and "This chat" opened as it makes something (Activity.tsx, Teammates.tsx); the panel and the thread strip
    // load on their own (ChatPanel.tsx, TeammatePage.tsx): raised to 952 on purpose; to 956 for room replies drawn as a crew mate's chat draws them and Friday's own time field; to 962 for crew replies as chat messages (their files as cards, typing in the chat) and the crew's Browser tab; to 966 for the crew's audit (claims checked, quiet and why lines, Do this again) (2026-11-15); to 968 for the side panel's merge of Git into Changes and its opening by itself after a turn (the Pull request panel loads on its own) (2026-11-16); to 972 for several agents in one thread (the team card, the done row and the take-over line load on their own, only in a thread with two or more agents; the team's grouping, @all and @idle stay) (2026-11-16); to 976 for the thread card (it loads on its own; the environment panel it shares with the session screen becomes a chunk of its own, which packs a little worse) (2026-11-16); to 980 for a team put to you before it starts, @all and @idle, starting a thread from an issue, a pull request or a branch, and a done agent's proof on its row (each card loads on its own; their wiring stays) (2026-11-16); to 982 for the same room Project picker (980.3 hosted, 2026-11-17); to 987 for the same rail rings and accounts (985.9 hosted, 2026-11-17); to 989 for the crew's working line (986.7 hosted) and the MCP servers page, whose controls it shares move a chunk the session screen loads (988.5 hosted, 2026-11-17); to 991 for the crew talking in a room as a group chat (crew-talk.tsx), the coding session's working line and an agent's question in the chat as quick replies (decision-card.tsx; 989.3 hosted, 2026-11-17); to 992 once a thread's chat layout left it at 991.0 hosted and the MCP directory's Cloudflare addresses moved from /sse to /mcp, which packs 0.1 KB differently (991.1 hosted, 2026-11-17); to 993 for the subagents card's stop mark, code in reports and its tray there only while one works (992.1 hosted, 2026-11-17); to 995 for pictures from coding tools in the chat (a step's pictures in a row, picture paths in the words shown, the Lightbox going between several; 993.6 hosted, 2026-11-18); to 997 for pictures in the side panels (the file tree's viewer and a changed picture in Changes, its view loading on its own; 995.8 hosted, after 51655973's chat fixes had left it at 995.2, 2026-11-18); to 999 for the team's tasks in the side panel's Tasks tab with their controls: add, edit, move, assign, hold, mark done (TaskBoard.tsx, in place of the header's pill; 997.1 hosted, 2026-11-18).
    // To 1002 for the same compact model picker (1000.9 hosted, 2026-11-18); to 1004 for the thread card's Go-aheads, Full access
    // and where a thread came from (Slack, Linear) (1002.4 hosted, the same day).
    // To 1007 for the Crew room's shared working line, task cards and a mate's work beside the room (1004.5 hosted, the same day).
    // To 1016 for Code's switch (the same ~5.5 KB as the first-load budget above: 1012.2 hosted, 2026-11-19).
    // To 1028 for Friday IDE's waves 1 and 2: replies laid out for code in the IDE's column (ide/column-code.tsx, run-line.tsx), the
    // rule card, the self-review, bisect and refactor blocks' wiring (their cards load when an answer has one: fence-cards.tsx) and a
    // race's rows in Code (race-column.tsx loads when one is on screen). 1026.0 hosted, 1023.7 local, 2026-11-20.
    // To 1030 for the same wave 4 pings that wait while you type (1028.1 hosted, 2026-11-20).
    // To 1040 for proof clips, Test it and Today in the session's chat (1037.4 hosted, 2026-11-23, before v0.4.1).
    // To 1045 for spec 13's live session (Wave 3 E): "Done · unverified" as Check it with its states and Fix it (check-badge.tsx), a
    // reply only writing on its run line, the changes' skeleton rows, the thread card's Stopping… (1043.5 hosted, 1040.5 local,
    // 2026-11-24, from 1040.9 and 1038.2: already over 1040 on w13-guard).
    // To 1047 for spec 13's polish: the same one wording and check summary, and the change card's and test proof's phone-width heads
    // (1045.6 hosted, 1046.2 local, 2026-11-24).
    // Down to 955 once names were minified (b830e2fb, spec 13 Wave 2): 937.4 hosted, 938.1 local, 2026-11-24, from 1043.5.
    // To 956 for the session header's project overview button (its page is lazy) and the cost waterfall's buttons on a reply and
    // the thread card (CostWaterfall.tsx is lazy): 955.2 local, 2026-11-27 (Arun: "a agent overview of thread(s) in one view for
    // a project", and the approved cost waterfall mock).
    // To 957 on Nov 27 2026 for the Captain's page (Arun: "make it a page ... instead of a modal"): its route and the sidebar's
    // way in, ~0.4 KB (955.8 before); the page itself, its crew tree, changes, cost and recap load as chunks of their own.
    // To 958 on Nov 28 2026 for the security fixes going into 0.4.5 (sec-local, sec-client): the nearby-code link's guard
    // (NearbyLink.tsx), the live block's consent (LiveBlock.tsx, notice-text.ts) and Code's checks (Code.tsx), ~0.5 KB that has to
    // be there before a session draws (957.4 after, 956.9 before). To 960 on Nov 28 2026 for own models' context in 0.4.5: the ring
    // under the box for an own-model thread with Compact now, and the Compacted line's View summary / Undo in Activity.tsx (959.2
    // local, 958.8 hosted).
    // To 964 on Nov 30 2026 for the crew powers (Arun: "truly enhance capabilities of these crew mates"): the chat's wiring for
    // what came with them, each card and page a chunk of its own: a goal check's and a wake's why label and steps card, the
    // Sources chips and learned line, the app ask, the sign-in card and the "On screen" dot (962.7 local, 962.2 hosted).
    // To 966 on Dec 1 2026 for spec 18, show anything in the chat (Arun, 2026-11-30: "letting the coding tools them self display
    // whatever they do on the chat"): a page or drawing drawn as it is written (LiveBlock DraftFrame, AnswerParts OpenFence), the
    // side panel's Canvas tab and the chat's way to it; the cards, the Canvas and its marking load as chunks of their own
    // (964.9 local, 964.4 hosted).
    // To 967 on Dec 1 2026 for the crew room revamp (Arun: "Yes, build it"): each face's word in the room's head and a mate's
    // back-to-back replies under one face (966.1 local, 965.6 hosted).
    // To 968 on Dec 2 2026 for the pickers' gate for a model only some accounts have (model-gates.ts) (967.5 local).
    // To 971 on Dec 2 2026 for 0.4.10, measured on the release branch: the crew room's gaps (a mate's live line and its time, Seen by,
    // hand a reply to another mate) and the reply actions' row (969.0 hosted, 969.6 local).
    // To 973 on Dec 2 2026 for proof everywhere (Arun: "build it into my build"): finding a run's verdict and saying it in the reply,
    // the thread card and the side panel's Check tab; the evidence card, the check's panel and the audit load as chunks of their own
    // (971.4 local, under 971 hosted).
    // To 975 on Dec 2 2026 for decisions pinned over the box: the open-decision reader in the projection (as the first load above)
    // and the feed's thin line where a pinned card was; the dock itself is a chunk of its own (973.3 hosted, 973.8 local).
    // To 979 on Dec 2 2026 with both in one build, proof everywhere and decisions pinned, plus a subagent's model (977.5 hosted, 978.0 local).
    // To 980 on Dec 2 2026 for the same Point at it key, which every first load carries (979.2 local).
    // To 988 on Dec 5 2026 for tab groups (Arun: "Build it"): already 986.4 local at 87fb2489; the groups load on their own
    // (TabGroups.tsx, tab-bodies.tsx) and are handed the side panel's pieces (Workbench.tsx TAB_KIT), so the session screen carries
    // only what opens a tab (987.2 local). To 990 the same day with every project getting a Captain and the disk tidy (988.8 local).
    // To 993 on Dec 5 2026 for the layout step (Arun: "the layout stuff with the new tab groups just like orca does it"): the side
    // panel's views open as tabs, which the session screen hands on (SessionView.tsx), and a terminal splits inside its tab
    // (Terminal.tsx); the views menu, seams and tab bodies load with the groups (992.0 local, 991.0 hosted). To 994 the same day
    // for the new logo (Arun: "i also want to update the logo as well!"): each theme draws its own petals (friday-mark.ts), traced
    // from his two files, and the first launch flies in four of them (993.2 local). To 996 the same day for browser pages as tabs
    // (Arun: "make it easier for handling multiple yk urls"), the check moving live after a review or a send-back, and the side
    // panel button that opens and closes in one press (994.2 local). To 997 on Dec 6 2026 for the Check panel v2 (Arun: "Yes, build
    // it"): check-truth's verdict reading (995.8 local), then Checks in the panel menus and a check's whole command line and Count
    // the tests on the verdict (996.2 local); the panel and its list stay a lazy chunk (VerifyPane.tsx). To 998 on Dec 6 2026 for the
    // model menu's two chips (Arun: "looks good but try to cap the height...."): the model chip with "next step" for a pick made
    // mid-run, the lane's pick folded from the log (lane.model) and the runner started on it once the run ends, access picked mid-run
    // kept until then, and one coding tool alone getting both chips (997.1 local, 996.3 hosted, after the menus, their CSS, your
    // models' grouping and the model facts moved into the lazy chunk, AgentMenu.tsx).
    // To 1002 on Dec 6 2026 for the ADE session (Arun: "I want the coding sessions to feel so agentic and basically an ADE"): the turn's
    // wiring to its cards (two lazy mounts in Activity.tsx, the question form behind the ask card), reads folded into one line and plan
    // steps out of the tool group (run-line.tsx, ade-fold.ts), the Canvas tab named by what is open, fence tables at narrow widths
    // (LiveBlock.tsx) and the friday-graph fence: 1001.6 local, 1000.9 hosted. The cards, the side panel's views, the diagram and the
    // shelf are lazy chunks of their own (ade/AdeCards.tsx, ade/AdePane.tsx, ade/GraphCard.tsx).
    // the tests on the verdict (996.2 local); the panel and its list stay a lazy chunk (VerifyPane.tsx).
    // To 999 on Dec 6 2026 for the check audit (997.6 local): the same first-load reading of older verdicts and a running check's output.
    // Dec 6 2026, the browser side panel rework (Preview.tsx and its browser/ parts, now a chunk loaded with the first browser shown;
    // its hooks in preview-hooks.ts): 991.0 local, 990.1 hosted, the budget unchanged.
    // Merged Dec 6 2026 (check-audit, browser-panel, split-layout); set from the measured size after the merge.
    const SESSION = 1004;
    assert.ok(session.kb < SESSION, `A session link downloads ${session.kb.toFixed(1)} KB brotli before it can draw, ${(session.kb - SESSION).toFixed(1)} KB over its ${SESSION} KB budget: something now loads with the session screen that could wait for the card or panel that shows it. Its biggest modules as built: ${session.biggest}.`);
  });
}

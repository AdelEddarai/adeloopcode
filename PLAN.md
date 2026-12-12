# ACode (AdeloOpcode) — Project Plan

## What this project is

**ACode** — short for **AdeloOpcode** — is my own product, built by forking **Friday Code**
(`https://github.com/splashxmoon/friday-code`).
The Friday codebase now lives directly in this `adeloopcode/` root, alongside my existing
`.git`, `.env*` and Cloudflare files, which are preserved untouched. Friday's original clone
`.git` was discarded: this folder is now one project with one repo history.

Friday is a local-first app that runs many coding agents (Claude Code, Codex, Cursor, OpenCode
and 20+ more) side by side in one UI, each in its own git worktree, splitting tasks, reviewing
each other, and chatting with each other. I like this project and want to build features on it —
and turn it into a cloud product, not just a desktop app.

## What I want to reach

1. **Keep local-first as the default.** Desktop mode stays exactly as Friday designed it:
   no account, data in `~/.friday` on the user's machine, CLI logins/subscriptions never leave
   the machine. A user who wants maximum security/privacy never touches the cloud.
2. **Add a web version that deploys for free / cheap, without Docker, Kubernetes, or big
   infrastructure that I have to operate.** Small pieces on free tiers only:
   - Frontend (React SPA): Cloudflare Pages or Vercel (static hosting only).
   - Auth: **Better Auth** (session cookie — the client already assumes same-origin cookies).
   - Database: **Supabase** Postgres (auth tables + session archive) and Supabase Storage (attachments).
   - Live session state: **Redis** (Upstash free tier) — Friday's store is Redis/Lua/pubsub based.
   - Tolerance for long-lived agent runs: never on serverless functions (Vercel/Workers time out).
3. **Split the brain from the hands.**
   - *Brain* (server-side, always on): sessions, task board, crew, chat, the UI API — `createApp()` in `src/app.ts`.
   - *Hands* (run the CLIs): any linked machine — the user's laptop, or a cloud sandbox.
   Friday already supports this split: a linked machine dials into the brain over `/link`
   (`src/runner/host.ts`) and answers the same `callHost` API the local server uses in-process
   (`src/runner/local-api.ts`).
4. **One-click shift from local to cloud.** If a user closes their laptop (or it sleeps/runs out
   of battery), their work can move to the cloud and keep going; they can continue from a phone
   browser or any other machine. Friday already ships the pieces:
   - `packWork`/`unpackWork` (`src/runner/move.ts`): snapshot the working folder (untracked files
     included, ignored files excluded) into a git bundle, recreate it as a worktree on the target.
   - `carry-conversation` (`src/runner/carry-conversation.ts`): carry the CLI's own conversation
     file so Claude Code/Codex resume the *same* conversation on the new machine.
   - Machine-pool offline hand-off (`src/machine-pool.ts`): runs wait for a returning machine, or
     hand off to another after a timeout.
   Shift happens at a turn boundary (a running process cannot be migrated live) — this takes
   seconds and is explicit user action, never silent.
5. **Cloud hands for users with no laptop.** Per-user ephemeral sandbox VMs (Daytona/E2B-style,
   like OpenHands) created per session/project, stopped when idle. Inside the VM, Friday runs as
   a plain headless Node process and joins the brain as just another linked computer — the
   provider manages the VM, so I operate no Docker/Kubernetes myself. Sandboxes get the user's
   own API keys (BYOK) injected as environment variables; **logins are never copied between
   machines** (Friday's own rule, `src/local/hosts.ts`). No pooling of anyone's subscription.

So the product has three modes, chosen per user/session:

| Mode | Brain | Hands | Works with laptop closed? |
|---|---|---|---|
| Local (desktop default) | User's machine | User's machine | Pauses (fully private) |
| Linked | Cloud | User's laptop | Session survives; hands pause/resume or hand off |
| Cloud sandbox | Cloud | Per-user sandbox VM | Yes — also controllable from mobile web |

## What Friday gives us vs. what we must build

**Already in this codebase (free to reuse, MIT):** the full server (`src/app.ts`), the React UI,
the Electron shell + bridge, all agent adapters, git worktrees, the Docker-per-turn sandbox
(`src/runner/sandbox.ts`), the self-hostable relay (`npm run relay`), move/carry machinery,
linked-computer support, and 552 test files.

**Deliberately withheld by Friday (the cloud layer — we build this ourselves):**
- Hosted accounts/multi-tenancy (only the `Account` shape in `src/identity-types.ts` exists;
  local mode is one user `{id:"local"}`). → Better Auth + per-tenant Redis prefix (`src/app.ts:456`).
- Postgres session archive (`SessionArchive` interface in `src/session/store.ts:15-25`; the
  implementation is absent, OSS hardcodes `archive = null`). → implement it on Supabase.
- The `/link` server registry for cloud brains (OSS hardwires local-only `LocalLinks`/`NoLinks`
  in `src/app.ts:3231,13931`). → write a token-authenticated registry reusing `LocalLinks` as the template.
- Hosted client entry + paid hooks (`src/client/main.tsx`, `src/paid/register.ts` absent;
  hooks interface in `src/client/edition.ts:30-37`). → write our own entry or keep `local-main`
  behind an auth-gating proxy for the MVP.
- Friday's own models/billing — we deliberately do **not** need these: BYOK only.

## Mobile web UX (phone browser — no app install)

The phone experience is a lightweight **web/PWA companion** on the same cloud account — not a
shrunk desktop IDE. One brain/API, two shells: the full desktop UI on wide screens, and a
one-hand mobile shell under ~768px (bottom tab bar: **Sessions · Needs You · Board · Settings**).
Landing screen is **Needs You** when anything waits (approvals, agent questions), else Sessions.

A mobile session screen shows, top to bottom: agent status ("Codex is working… / finished"),
the agent's short outcome summary, changed files with test results, chat (text or voice
dictation), and big Approve / Request changes / Stop buttons. Diff view is read-and-comment
(tap a line to note it) — no code editing, terminal, or browser/preview panels on mobile in v1;
the value on a phone is unblocking, steering, and reviewing agents, not typing code.

Example: a user closes their laptop at the office after starting a task (session already shifted
to cloud, one click). On the bus home, a push notification arrives — "Needs you: review ready."
They open ACode in the phone browser, check the summary and diff, tap **Approve**, dictate
"also add a test for the empty cart case," and close the phone. The agent keeps working in the
cloud sandbox; the laptop later opens the same session already done. If a session is local-only
and its machine is offline, mobile shows "Shift to cloud to continue from here?" instead.

## Build order — MVP first (no rate limits, no payments yet)

**MVP promise:** sign in from any browser → connect your desktop once → start/steer sessions
from web or phone while the agents run on your own machine with the tools and plugins you
already connected there (GitHub via `gh`, Notion/other MCP servers, Claude Code/Codex/OpenCode
subscriptions, your own models). Local desktop keeps working 100% as before, with or without
an account. Money, quotas, hosted models and cloud VMs are explicitly **later**.

What "sync" means in the MVP (brain-led, execution stays on the user's machine):

- **Syncs to cloud:** sessions + messages + board/tasks, crew/teammate configs, automations,
  machine list with tool inventory and sign-in *status*, connected-plugin *metadata* (names,
  which are on), preferences, usage counters.
- **Never syncs (secrets stay on the machine):** API keys, OAuth/subscription tokens, MCP
  server env values, `gh` credentials. Plugins therefore run where they already run (on the
  linked machine, via `callHost`); the cloud only learns *that* they are connected, never
  their secrets. This is also why a plugin connected on the desktop "just works" from web/phone.
- **Not in MVP:** importing pre-link local sessions (they stay local-only; cloud sessions are
  brain-led from creation), and continuing execution with the laptop asleep/off (runs wait and
  resume — honest UI state; cloud hands come in Phase 3 below).

- **M0 — Baseline:** branch `cloud`; `npm install`, typecheck, relevant tests green; manual
  desktop session (Codex/OpenCode) still works. Done when the untouched app runs from root.
- **M1 — Web auth + dashboard:** Supabase project (Better Auth tables + `profiles`,
  `api_tokens`, `machines`); Next.js dashboard (`dashboard/`) deployed on a free tier:
  sign in/up/out (GitHub/Google/email), overview page, **Connect a computer** page issuing a
  machine token (shown once, stored hashed), devices list with revoke. Done when a phone
  browser can sign in and create a machine token.
- **M2 — Cloud brain hosted wiring:** small additive options on `createApp` (defaults preserve
  today's behavior): `identity(req)` → Better Auth session → `Account` + per-user workspace
  via existing tenant scaffolding (replaces hardwired `localNamed`, `src/app.ts:1229-1241`);
  `archive` → Postgres `SessionArchive` on Supabase (replaces `null`, `app.ts:595`);
  `links` → token registry implementing the `LocalLinks` surface (`connected/owner/call/…`,
  used at `app.ts:1300-1317`, replaces `NoLinks`, `app.ts:3231`). Brain runs as one Node
  process on a free always-on VM (e.g. Oracle Cloud Always Free) with Upstash Redis
  (per-workspace prefix), serving the existing SPA behind an auth-checking proxy.
  Done when: signed-in browser opens ACode Web, creates a session, data survives a brain restart.
  Status: code done and tested (identity/links/archive seams + auth-proxy Worker in
  `cloud/proxy/`, deploy runbooks in `deploy/acode-brain/` and the no-domain free path in
  `deploy/free-no-cards.md`); **database migrated and live-tested** (10 tables in Supabase
  via hand-written SQL + `cloud/scripts/migrate.mjs`, auth + archive + pairing smoke
  passing). Pending owner installs only — `pg` in the root app (enables the archive);
  `drizzle-kit` in `cloud/` only for future schema changes (not needed for this migration).
- **M3 — Desktop connects (the sync moment):** dashboard token pasted once in desktop
  Settings ("Connect to ACode Cloud", reusing the existing link flow — machine dials the
  brain's `/link` with its token, `src/runner/host.ts:160`). Machine appears in dashboard +
  web with live inventory: tools found/logged-in (from its `hello`), folders, plugins/MCP
  connections status (metadata only). Revoking in dashboard disconnects it. Done when: a
  session started **from the web/phone** runs Codex on the laptop, streams to the browser,
  and a GitHub/Notion action by the agent works through the already-connected tool.
  Status: built (`src/local/cloud-link.ts` manager + `/api/local/cloud-link` routes + the
  Settings › This computer "ACode Cloud" card in `src/client/CloudConnect.tsx`; the Worker
  passes machine `/link` dials through untouched and the brain verifies the token).
  Deployed end-to-end Dec 2026: dashboard (Netlify) + brain (Railway) + Worker (Cloudflare)
  + phone pairing verified live. Desktop-local sessions stay on the desktop; cloud sessions
  are started from web/phone (pre-link import is still later).
- **M4 — Phone web shell v1:** PWA under ~768px per the Mobile UX section above (Sessions ·
  Needs You · chat/approve/diff-read · Board read), same APIs, queued sends while offline,
  web-push v1 if cheap (else polling badge) — built (subscriptions in Postgres, notify on needs-you
  events from the brain, /sw.js served by the Worker, phone bell subscribes); activation is an
  owner step: `npm i web-push` in the repo root, generate VAPID keys, set them in the brain env. Done when: the bus scenario works with the
  laptop plugged in at home (approve from phone; close laptop lid → session shows "waiting
  for your computer", resumes on wake/hand-off).
  Status: shell coded (`src/client/mobile/`, viewport-gated so the desktop app always gets
  the full UI; PWA manifest in `public/manifest.webmanifest`) with guard tests green;
  first real-device check happens at deploy time. Also done: DB token verifier mints the
  `machines` row on first connect and the dashboard lists connected computers from the DB.
  Phone sign-in on free hosts (no domain): dashboard shows a single-use code
  (`pairing_codes`, hashed, 10 min), the phone types it at the app's own address and the
  Worker mints a first-party 30-day ticket (`src/cloud/pair-token.ts` ↔
  `cloud/proxy/src/ticket.ts`, byte-identical, tested) — no cross-site cookies.
  Phone "Needs You" rows now Allow/Don't in place (`POST /api/sessions/:sid/answer`),
  reads wait up to 120 s so a sleeping free host can wake; approvals answer in-session
  (`session-asks.ts` pendingApproval + the same `/answer` route) and sends queue offline
  (`send-queue.ts`, flushed on the poll) and start sessions (goal + tool + optional repo), with diff/commit cards in-session; the dashboard lists recent sessions
  from the archive index (`src/lib/sessions-view.ts`).
- **M5 — MVP hardening:** sign-out/revoke everywhere, delete session/machine from web,
  secrets audit (grep synced payloads: no keys/env values ever leave the machine), local-mode
  regression pass (no account → unchanged behavior).
  Status: revoke token / revoke-all / delete-machine (revokes its token) on the dashboard;
  security audit test + checklist (`deploy/acode-brain/README.md`) done. Remaining: full
  upstream test-suite pass on a quiet machine + first live deploy (owner installs/accounts).
- **M6 — Hosted model for signed-in users:** brain-side OpenAI-compatible gateway
  (`src/cloud/model-gateway.ts`) on the deployment's keys; no user quotas/payments in the MVP.
  `ACODE_MODEL_API_KEY` alone gives the Gemini free-tier entry; `OPENROUTER_API_KEY` adds ERNIE
  5.5 Flash + Nemotron + DeepSeek V4 Flash + the free router (all `:free`, no card),
  `NUMES_API_KEY` adds DeepSeek V4.1 Flash + GLM 5.3 Flash + Kimi K3.1 Pro + Nemotron Ultra
  (free on Numes, `:free` routing), `DEEPSEEK_API_KEY` adds DeepSeek direct (cheap),
  `ERNIE_API_KEY` adds ERNIE Speed direct (permanently free). Amazon Nova needs
  AWS, skipped. On when any key is set, NO_MODELS' honest message otherwise. Local desktop mode
  unchanged (NO_MODELS + own models).
- **M7 — Cross-session memory:** the runtime's existing seams wired (`brief` = project-brain +
  Deep Dive brief, `recall`/`saveMemory` = Redis-backed personal/workspace lines,
  `src/memory-store.ts`: capped 200 lines/25KB, secrets refused). Same store shape local (desktop
  Redis) and cloud (Upstash) — survives brain-host moves. Then: repo map (`src/repo-map.ts`,
  deterministic dive-survey structure, Redis-cached per repo, briefed first) and auto Deep Dive
  (once per repo, background, daily claim) landed in `brainBrief`. Still next: coding-tool lane
  briefs landed via lane start params (prepended on the runner's first turn); Postgres brain entries next.

**Later (explicitly after MVP):** rate limits/credits/usage ledger enforcement + Stripe
billing; ACode hosted models + free allowance via a model gateway (Freebuff-style);
Daytona/E2B sandbox hands + one-click shift for laptop-off execution; import of pre-link
local sessions; team sharing/workspaces; native phone app; package rename
(`friday-work` → `adeloopcode`, appId/updater/`FRIDAY_*` env prefix) — display name is
already ACode in `README.md`/`plan.md`.

## Cost target

- Control plane on free tiers (Pages static, Supabase free, Upstash free, one free VM): **$0.**
- Hands on the user's own laptop: **$0 forever.**
- Cloud sandbox hands: free while provider credits last (Daytona $200 / E2B $100 signup credit),
  then pay-per-active-second (~$0.17/hour for 2 vCPU/4 GiB) — billed only while a sandbox runs,
  never for idle users.

## Principles / non-goals

- Local-only mode stays the default and fully functional offline; cloud is opt-in per session.
- Nothing moves machines without an explicit user action; CLI logins/subscriptions never copied.
- No Docker/Kubernetes operated by us; no all-day-on serverless functions for agent work.
- Keep upstream-mergeable: prefer small, separate modules (registry, archive, hosted entry)
  over editing Friday's monolith `src/app.ts` deeply.
- Keep the MIT `LICENSE` and attribution; rename branding (no "Friday" trademark to claim).

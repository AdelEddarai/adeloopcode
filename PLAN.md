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

## Build order

- **Phase 0 — Foundation:** Friday code in root (done, this plan). Keep `LICENSE` notice.
  Project rename (`friday-work` → `adeloopcode` in `package.json`, appId, updater publish repo,
  `TEAM_URL`), own GitHub/Google OAuth apps. Verify `npm start` / `npm test` pass from root.
- **Phase 1 — Web brain (single-tenant dev):** static UI on Cloudflare Pages; one small Node
  brain process on an always-on free VM (e.g. Oracle Cloud Always Free) with Upstash Redis +
  Supabase; implement `SessionArchive` on Postgres. Goal: open the web UI from any device.
- **Phase 2 — Linked hands:** token-authenticated link registry; my laptop joins as a linked
  computer; sessions on the brain, execution local. Goal: close the page, work continues.
- **Phase 3 — One-click shift + sandbox hands:** Daytona/E2B snapshot (Node 22 + git + CLIs),
  sandbox joins as linked computer with BYOK env keys; "Continue in cloud" button wired to
  `move.pack` + conversation carry (+ reverse shift back to laptop). Goal: laptop closed →
  work continues in cloud, controllable from mobile web.
- **Phase 4 — Multi-tenant product:** Better Auth sign-up, per-user workspaces/prefixes,
  sandbox lifecycle (create/stop/resume, idle cost control), GitHub App for repo access.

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

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray, like } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { acodeSessionEvents, acodeSessionIndex } from "@/lib/archive-tables";
import { apiTokens, machines, profiles } from "@/lib/schema";
import { ago, bucketDays, titleFromEventRaw } from "@/lib/sessions-view";
import { tokenExpiryLabel } from "@/lib/security-view";
import { ConnectComputer } from "@/components/connect-computer";
import { BrandMark } from "@/components/brand-mark";
import { ConnectPhone } from "@/components/connect-phone";
import { RevokeTokenButton } from "@/components/revoke-token-button";
import { SignOutButton } from "@/components/sign-out-button";
import { deleteMachine, revokeAllTokens } from "./actions";

export default async function DashboardPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const user = session.user;
  // The app's public address (the auth proxy): "Open ACode Cloud", phone links.
  const appUrl = (process.env.NEXT_PUBLIC_ACODE_WEB_URL ?? "").replace(/\/$/, "");
  const profile = db
    ? (await db.select().from(profiles).where(eq(profiles.userId, user.id)))[0]
    : undefined;
  const tokens = db
    ? await db
        .select()
        .from(apiTokens)
        .where(eq(apiTokens.userId, user.id))
        .orderBy(desc(apiTokens.createdAt))
    : [];
  const machineRows = db
    ? await db
        .select()
        .from(machines)
        .where(eq(machines.userId, user.id))
        .orderBy(desc(machines.lastSeenAt))
    : [];

  // Sessions the brain archived for this account (index table), titled from
  // the `session.created` event — the same rows the phone shell lists.
  const recentSessions = db
    ? await db
        .select({ sid: acodeSessionIndex.sid, at: acodeSessionIndex.listedAtMs })
        .from(acodeSessionIndex)
        .where(and(eq(acodeSessionIndex.userId, user.id), eq(acodeSessionIndex.hidden, false)))
        .orderBy(desc(acodeSessionIndex.listedAtMs))
        .limit(20)
    : [];
  const titles = new Map<string, string>();
  if (db && recentSessions.length > 0) {
    const rows = await db
      .select({ sid: acodeSessionEvents.sid, raw: acodeSessionEvents.raw })
      .from(acodeSessionEvents)
      .where(
        and(
          inArray(
            acodeSessionEvents.sid,
            recentSessions.map((s) => s.sid),
          ),
          like(acodeSessionEvents.raw, '%"type":"session.created"%'),
        ),
      )
      .orderBy(acodeSessionEvents.sid, acodeSessionEvents.seq);
    for (const row of rows) {
      if (titles.has(row.sid)) continue;
      const title = titleFromEventRaw(row.raw);
      if (title) titles.set(row.sid, title);
    }
  }

  // Activity chart buckets (last 14 days of archived sessions, by listed time).
  const activity = db
    ? bucketDays(
        (
          await db
            .select({ at: acodeSessionIndex.listedAtMs })
            .from(acodeSessionIndex)
            .where(and(eq(acodeSessionIndex.userId, user.id), eq(acodeSessionIndex.hidden, false)))
            .orderBy(desc(acodeSessionIndex.listedAtMs))
            .limit(2000)
        ).map((r) => r.at),
      )
    : [];
  const activityTotal = activity.reduce((n, b) => n + b.count, 0);
  const activityPeak = Math.max(1, ...activity.map((b) => b.count));

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <BrandMark className="mb-3 h-9 w-9" />
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Signed in as {user.name} ({user.email})
          </p>
        </div>
        <span className="flex items-center gap-3">
          {appUrl && (
            <a
              href={appUrl}
              className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:opacity-90"
            >
              Open ACode Cloud
            </a>
          )}
          <a
            href="/dashboard/security"
            className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            Security
          </a>
          <SignOutButton />
        </span>
      </header>

      <nav aria-label="Dashboard sections" className="sticky top-3 z-20 mt-6 flex flex-wrap gap-2 rounded-2xl border border-black/10 bg-background/85 p-2 shadow-card backdrop-blur dark:border-white/15">
        {[
          ["Sessions", "#sessions"],
          ["Activity", "#activity"],
          ["Models", "/dashboard/models"],
          ["Connect a computer", "#connect"],
          ["On your phone", "#phone"],
          ["Security", "/dashboard/security"],
        ].map(([label, href]) => (
          <a
            key={label}
            href={href}
            className="rounded-full border border-black/10 px-3.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            {label}
          </a>
        ))}
      </nav>

      <section className="mt-10 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-black/10 p-5 shadow-card dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Plan</h2>
          <p className="mt-2 text-xl font-semibold capitalize">{profile?.plan ?? "free"}</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Limits and payments come later.</p>
        </div>
        <div className="rounded-2xl border border-black/10 p-5 shadow-card dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Allowance</h2>
          <p className="mt-2 text-xl font-semibold">Coming soon</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">ACode model credits will show here.</p>
        </div>
        <div className="rounded-2xl border border-black/10 p-5 shadow-card dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Connected computers</h2>
          <p className="mt-2 text-xl font-semibold">
            {machineRows.length > 0 ? `${machineRows.length} linked` : tokens.length > 0 ? `${tokens.length} token${tokens.length === 1 ? "" : "s"}` : "None yet"}
          </p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {machineRows.length > 0 ? "Your agents run there, not in the cloud." : "Link your desktop to sync sessions here."}
          </p>
        </div>
      </section>

      <section id="sessions" className="mt-4 scroll-mt-24 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Recent sessions</h2>
        {recentSessions.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            Nothing archived yet. Sessions appear here once your computer is linked and has something
            to remember.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col divide-y divide-black/5 dark:divide-white/10">
            {recentSessions.map((s) => {
              const title = titles.get(s.sid) ?? "Untitled session";
              return (
                <li key={s.sid} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  {appUrl ? (
                    <a
                      href={`${appUrl}/?sid=${encodeURIComponent(s.sid)}`}
                      className="font-medium underline underline-offset-4 hover:opacity-80"
                      title="Open on your phone"
                    >
                      {title}
                    </a>
                  ) : (
                    <span className="font-medium">{title}</span>
                  )}
                  <span className="text-zinc-500 dark:text-zinc-400">{ago(s.at)}</span>
                </li>
              );
            })}
          </ul>
        )}
        {appUrl && recentSessions.length > 0 && (
          <a
            href={appUrl}
            className="mt-4 inline-block text-sm font-medium underline underline-offset-4"
          >
            Open them on your phone
          </a>
        )}
      </section>

      <section id="connect" className="mt-4 scroll-mt-24 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Connect a computer</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
          Create a token, then paste it once in the ACode desktop app (step M3). Your tools —
          Codex, OpenCode, GitHub, Notion… — stay on that computer; the token only proves
          which account it belongs to, and can be revoked here anytime.
          {!db && " Note: no database is configured yet (set DATABASE_URL — see README.md), so tokens cannot be saved."}
        </p>
        <ConnectComputer />

        {tokens.some((t) => !t.revokedAt) && (
          <form action={revokeAllTokens} className="mt-4">
            <button
              type="submit"
              className="rounded-full border border-red-500/40 px-4 py-1.5 text-sm font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              Revoke all tokens
            </button>
          </form>
        )}

        {tokens.length > 0 && (
          <ul className="mt-6 flex flex-col divide-y divide-black/5 dark:divide-white/10">
            {tokens.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="text-sm">
                  <span className="font-medium">{t.name}</span>{" "}
                  <code className="font-mono text-zinc-500 dark:text-zinc-400">{t.tokenPrefix}</code>
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {" "}· created {t.createdAt.toLocaleDateString()}
                    {t.revokedAt ? " · revoked" : t.expiresAt ? ` · ${tokenExpiryLabel(t.expiresAt)}` : ""}
                    {t.lastUsedAt ? ` · last used ${t.lastUsedAt.toLocaleDateString()}` : ""}
                  </span>
                </div>
                {!t.revokedAt && !(t.expiresAt && t.expiresAt.getTime() <= Date.now()) && <RevokeTokenButton tokenId={t.id} />}
              </li>
            ))}
          </ul>
        )}

        {machineRows.length === 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-black/15 p-5 text-sm text-zinc-500 dark:border-white/20 dark:text-zinc-400">
            No computers linked yet. Create a token above, paste it in the desktop app under{" "}
            <span className="font-medium">Settings → Devices → This computer → ACode Cloud</span>, and it appears here with its tools.
          </div>
        )}

        {machineRows.length > 0 && (
          <div className="mt-8">
            <h3 className="text-sm font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              Connected computers
            </h3>
            <ul className="mt-3 flex flex-col divide-y divide-black/5 dark:divide-white/10">
              {machineRows.map((m) => {
                // A machine checking in lately is online now (last seen is the only
                // liveness the dashboard can see; the live socket lives in the brain).
                const online = Date.now() - m.lastSeenAt.getTime() < 5 * 60_000;
                return (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <span
                        aria-label={online ? "online" : "offline"}
                        className={`inline-block h-2 w-2 rounded-full ${online ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"}`}
                      />
                      {m.name}
                    </span>
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {m.platform ?? "computer"} · last seen {m.lastSeenAt.toLocaleString()}
                    </span>
                    <form action={deleteMachine}>
                      <input type="hidden" name="id" value={m.id} />
                      <button
                        type="submit"
                        className="rounded-full border border-black/10 px-3 py-1 text-xs font-medium hover:bg-red-500/10 hover:text-red-600 dark:border-white/15 dark:hover:text-red-400"
                      >
                        Delete (revokes its token)
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {activity.length > 0 && (
        <section id="activity" className="mt-4 scroll-mt-24 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
          <h2 className="text-lg font-semibold">Activity</h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {activityTotal === 0 ? "No sessions in the last 14 days yet." : `Sessions, last 14 days · ${activityTotal} total`}
          </p>
          <div className="mt-4 flex h-24 items-end gap-1" role="img" aria-label="Sessions per day chart, last 14 days">
            {activity.map((b, i) => (
              <div
                key={i}
                title={`${b.label}: ${b.count} session${b.count === 1 ? "" : "s"}`}
                className="min-w-0 flex-1 rounded-t bg-emerald-500/70 transition-colors hover:bg-emerald-500"
                style={{ height: `${b.count ? Math.max(8, Math.round((b.count / activityPeak) * 100)) : 4}%` }}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-zinc-400">
            <span>{activity[0]?.label}</span>
            <span>Today</span>
          </div>
        </section>
      )}

      <section id="phone" className="mt-4 scroll-mt-24 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Use ACode on your phone</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
          Same sessions, from anywhere. The phone signs in with a short code — nothing to install,
          no custom domain required, and your desktop still does the work.
        </p>
        <ConnectPhone appUrl={appUrl} />
      </section>
    </main>
  );
}

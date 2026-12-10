import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiTokens, machines, profiles } from "@/lib/schema";
import { ConnectComputer } from "@/components/connect-computer";
import { ConnectPhone } from "@/components/connect-phone";
import { RevokeTokenButton } from "@/components/revoke-token-button";
import { SignOutButton } from "@/components/sign-out-button";
import { deleteMachine, revokeAllTokens } from "./actions";

export default async function DashboardPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const user = session.user;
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

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Signed in as {user.name} ({user.email})
          </p>
        </div>
        <span className="flex items-center gap-3">
          {process.env.NEXT_PUBLIC_ACODE_WEB_URL && (
            <a
              href={process.env.NEXT_PUBLIC_ACODE_WEB_URL}
              className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:opacity-90"
            >
              Open ACode Cloud
            </a>
          )}
          <SignOutButton />
        </span>
      </header>

      <section className="mt-10 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-black/10 p-5 dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Plan</h2>
          <p className="mt-2 text-xl font-semibold capitalize">{profile?.plan ?? "free"}</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Limits and payments come later.</p>
        </div>
        <div className="rounded-2xl border border-black/10 p-5 dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Allowance</h2>
          <p className="mt-2 text-xl font-semibold">Coming soon</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">ACode model credits will show here.</p>
        </div>
        <div className="rounded-2xl border border-black/10 p-5 dark:border-white/15">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Connected computers</h2>
          <p className="mt-2 text-xl font-semibold">{tokens.length > 0 ? `${tokens.length} token${tokens.length === 1 ? "" : "s"}` : "None yet"}</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Link your desktop to sync sessions here.</p>
        </div>
      </section>

      <section className="mt-4 rounded-2xl border border-black/10 p-6 dark:border-white/15">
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
                    {t.revokedAt ? " · revoked" : ""}
                    {t.lastUsedAt ? ` · last used ${t.lastUsedAt.toLocaleDateString()}` : ""}
                  </span>
                </div>
                {!t.revokedAt && <RevokeTokenButton tokenId={t.id} />}
              </li>
            ))}
          </ul>
        )}

        {machineRows.length > 0 && (
          <div className="mt-8">
            <h3 className="text-sm font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              Connected computers
            </h3>
            <ul className="mt-3 flex flex-col divide-y divide-black/5 dark:divide-white/10">
              {machineRows.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span className="font-medium">{m.name}</span>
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
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-black/10 p-6 dark:border-white/15">
        <h2 className="text-lg font-semibold">Use ACode on your phone</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
          Same sessions, from anywhere. The phone signs in with a short code — nothing to install,
          no custom domain required, and your desktop still does the work.
        </p>
        <ConnectPhone appUrl={process.env.NEXT_PUBLIC_ACODE_WEB_URL} />
      </section>
    </main>
  );
}

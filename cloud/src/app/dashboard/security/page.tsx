import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { deviceLabel } from "@/lib/security-view";
import { ago } from "@/lib/sessions-view";
import { revokeOneSession, revokeOtherSessions } from "./actions";

/**
 * Security: every browser signed in to this account (Better Auth sessions),
 * with per-device revoke and "sign out everywhere else". Phone pairings are
 * separate first-party tickets (see /unpair on the app address) and are not
 * listed here.
 */
export default async function SecurityPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const list = await auth.api.listSessions({ headers: await headers() }).catch(() => []);
  const mine = session.session.token;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <p className="text-sm">
        <Link href="/dashboard" className="font-medium underline underline-offset-4">
          ← Dashboard
        </Link>
      </p>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Security</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
        Browsers signed in to your account. Revoke any you don’t recognize — it signs that browser
        out immediately, on its next refresh.
      </p>

      <section className="mt-8 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Active sessions</h2>
        {list.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No active sessions found.</p>
        ) : (
          <ul className="mt-4 flex flex-col divide-y divide-black/5 dark:divide-white/10">
            {list.map((s) => {
              const current = s.token === mine;
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <span className="font-medium">{deviceLabel(s.userAgent)}</span>
                    {current && (
                      <span className="ml-2 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        This device
                      </span>
                    )}
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      Signed in {ago(new Date(s.createdAt).getTime())}
                      {s.ipAddress ? ` · ${s.ipAddress}` : ""} · expires {new Date(s.expiresAt).toLocaleDateString()}
                    </span>
                  </div>
                  {!current && (
                    <form action={revokeOneSession}>
                      <input type="hidden" name="token" value={s.token} />
                      <button
                        type="submit"
                        className="rounded-full border border-black/10 px-3 py-1 text-xs font-medium hover:bg-red-500/10 hover:text-red-600 dark:border-white/15 dark:hover:text-red-400"
                      >
                        Revoke
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {list.length > 1 && (
          <form action={revokeOtherSessions} className="mt-6">
            <button
              type="submit"
              className="rounded-full border border-red-500/40 px-4 py-1.5 text-sm font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              Sign out everywhere else
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

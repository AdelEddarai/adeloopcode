import { headers } from "next/headers";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { BrandMark } from "@/components/brand-mark";

export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  const user = session?.user ?? null;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 py-12">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark />
          <p className="text-sm font-medium tracking-wide text-zinc-500 uppercase dark:text-zinc-400">ACode Cloud</p>
        </div>
        {user ? (
          <Link
            href="/dashboard"
            className="flex items-center gap-2 rounded-full border border-black/10 py-1.5 pr-4 pl-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600/15 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {(user.name || "A").trim().charAt(0).toUpperCase() || "A"}
            </span>
            Dashboard
          </Link>
        ) : (
          <Link
            href="/sign-in"
            className="rounded-full border border-black/10 px-4 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            Sign in
          </Link>
        )}
      </div>

      <div className="mt-14 grid items-center gap-12 lg:grid-cols-2">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            Your coding agents, on every device.
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-600 dark:text-zinc-300">
            Start a task on your desktop with the tools you already pay for. Sign in here to connect
            that computer once — then steer, review, and approve the same sessions from the web or
            your phone, wherever you are.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            {user ? (
              <Link
                href="/dashboard"
                className="rounded-full bg-foreground px-6 py-3 text-sm font-medium text-background transition-colors hover:opacity-90"
              >
                Open your dashboard
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="rounded-full bg-foreground px-6 py-3 text-sm font-medium text-background transition-colors hover:opacity-90"
                >
                  Sign in
                </Link>
                <Link
                  href="/dashboard"
                  className="rounded-full border border-black/15 px-6 py-3 text-sm font-medium transition-colors hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                >
                  Go to dashboard
                </Link>
              </>
            )}
          </div>
          {user && <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">Signed in as {user.name} ({user.email})</p>}
        </div>

        <div className="flex justify-center" aria-hidden="true">
          <div className="w-[280px] rounded-[2.5rem] border border-black/15 bg-white p-3 shadow-card dark:border-white/20 dark:bg-zinc-900">
            <div className="overflow-hidden rounded-[2rem] bg-[#fafafa] dark:bg-[#0a0a0b]">
              <div className="flex items-center gap-2 border-b border-black/10 px-4 py-3 dark:border-white/15">
                <BrandMark className="h-6 w-6" />
                <span className="text-sm font-semibold">ACode</span>
                <span className="ml-auto text-[11px] text-zinc-400">All quiet</span>
              </div>
              <div className="flex flex-col gap-2 px-4 py-4">
                <div className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-foreground px-3 py-2 text-xs whitespace-pre-wrap text-background">
                  Fix the refund bug and add a test.
                </div>
                <div className="max-w-[90%] self-start rounded-2xl rounded-bl-sm bg-black/5 px-3 py-2 text-xs whitespace-pre-wrap dark:bg-white/10">
                  Found it — off-by-one in refunds.ts. Fix and test written.
                </div>
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs">
                  <span className="font-semibold tracking-wide text-amber-600 uppercase dark:text-amber-400">Needs your OK</span>
                  <span className="mt-1 block font-mono text-[11px]">npm run deploy:prod</span>
                </div>
                <div className="max-w-[70%] self-end rounded-2xl rounded-br-sm bg-foreground px-3 py-2 text-xs text-background">Ship it</div>
              </div>
              <div className="grid grid-cols-3 border-t border-black/10 py-2 text-center text-[10px] text-zinc-400 dark:border-white/15">
                <span className="font-medium text-emerald-600 dark:text-emerald-400">Sessions</span>
                <span>Needs You</span>
                <span>Board</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ul className="mt-14 grid gap-3 text-sm text-zinc-600 sm:grid-cols-3 dark:text-zinc-300">
        <li className="rounded-2xl border border-black/10 p-4 shadow-card dark:border-white/15">
          <span className="block font-medium text-foreground">Your tools stay yours</span>
          Codex, OpenCode, GitHub — they keep running on your computer. Keys never leave it.
        </li>
        <li className="rounded-2xl border border-black/10 p-4 shadow-card dark:border-white/15">
          <span className="block font-medium text-foreground">Approve from your phone</span>
          A code pairs your phone; then answer what needs you without opening a laptop.
        </li>
        <li className="rounded-2xl border border-black/10 p-4 shadow-card dark:border-white/15">
          <span className="block font-medium text-foreground">Free to start</span>
          Runs on free tiers — no card, no domain, nothing to install on the phone.
        </li>
      </ul>

      <ol className="mt-12 grid gap-3 sm:grid-cols-3">
        {[
          ["Connect your computer", "One token from this dashboard, pasted once in the desktop app. Your tools stay on that machine."],
          ["Pair your phone", "A short code from the dashboard signs the phone in — no app to install, no domain needed."],
          ["Approve from anywhere", "Sessions run on your computer; you steer, answer, and approve from the web or your pocket."],
        ].map(([title, body], i) => (
          <li key={title} className="rounded-2xl border border-black/10 p-5 shadow-card dark:border-white/15">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600/15 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              {i + 1}
            </span>
            <p className="mt-3 font-medium">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">{body}</p>
          </li>
        ))}
      </ol>

      <footer className="mt-auto border-t border-black/10 pt-6 text-sm text-zinc-400 dark:border-white/15">
        Early access. Machine linking, cloud sync and the phone shell land step by step — see the
        root <span className="font-mono">plan.md</span>.
      </footer>
    </main>
  );
}

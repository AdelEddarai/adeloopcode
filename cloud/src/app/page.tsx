import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 py-16">
      <p className="text-sm font-medium tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
        ACode Cloud
      </p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
        Your coding agents, on every device.
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-600 dark:text-zinc-300">
        Start a task on your desktop with the tools you already pay for. Sign in here to connect
        that computer once — then steer, review, and approve the same sessions from the web or
        your phone, wherever you are.
      </p>
      <div className="mt-10 flex flex-wrap gap-3">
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
      </div>
      <ul className="mt-10 grid gap-3 text-sm text-zinc-600 sm:grid-cols-3 dark:text-zinc-300">
        <li className="rounded-2xl border border-black/10 p-4 dark:border-white/15">
          <span className="block font-medium text-foreground">Your tools stay yours</span>
          Codex, OpenCode, GitHub — they keep running on your computer. Keys never leave it.
        </li>
        <li className="rounded-2xl border border-black/10 p-4 dark:border-white/15">
          <span className="block font-medium text-foreground">Approve from your phone</span>
          A code pairs your phone; then answer what needs you without opening a laptop.
        </li>
        <li className="rounded-2xl border border-black/10 p-4 dark:border-white/15">
          <span className="block font-medium text-foreground">Free to start</span>
          Runs on free tiers — no card, no domain, nothing to install on the phone.
        </li>
      </ul>
      <p className="mt-auto pt-16 text-sm text-zinc-400">
        Early access. Machine linking, cloud sync and the phone shell land step by step — see the
        root <span className="font-mono">plan.md</span>.
      </p>
    </main>
  );
}

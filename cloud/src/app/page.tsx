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
      <p className="mt-auto pt-16 text-sm text-zinc-400">
        Dashboard skeleton (M1). Sign-in, connected computers, and cloud sync land step by step —
        see the root <span className="font-mono">plan.md</span>.
      </p>
    </main>
  );
}

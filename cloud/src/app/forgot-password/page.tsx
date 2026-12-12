"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { BrandMark } from "@/components/brand-mark";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Already signed in? Straight to the dashboard — no dead-end form.
  useEffect(() => {
    void authClient
      .getSession()
      .then((s) => {
        if (s.data?.user) router.replace("/dashboard");
      })
      .catch(() => {});
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const res = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (res.error) {
        setError(res.error.message ?? "Could not send the reset link. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <div className="w-full rounded-3xl border border-black/10 bg-white p-6 shadow-card dark:border-white/15 dark:bg-white/5 sm:p-8">
      <BrandMark className="mb-4 h-10 w-10" />
      <h1 className="text-3xl font-semibold tracking-tight">Forgot password?</h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
        Enter your email and we will send you a link to set a new password.
      </p>

      {sent ? (
        <p role="status" className="mt-8 rounded-xl bg-emerald-500/10 px-4 py-3 text-sm text-emerald-600 dark:text-emerald-400">
          If an account exists for {email}, a reset link is on its way. (In local dev without a
          mailer, the link is printed in the server console.)
        </p>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-3">
          <input
            className="w-full rounded-xl border border-black/10 bg-transparent px-4 py-3 text-base outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40"
            type="email"
            placeholder="Email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          {error && (
            <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={pending}
            className="rounded-full bg-foreground py-3 text-sm font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Remembered it?{" "}
        <Link href="/sign-in" className="font-medium underline underline-offset-4">
          Sign in
        </Link>
      </p>
      </div>
    </main>
  );
}

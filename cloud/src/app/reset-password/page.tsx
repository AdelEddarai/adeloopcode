"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { BrandMark } from "@/components/brand-mark";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const res = await authClient.resetPassword({ token, newPassword: password });
      if (res.error) {
        setError(res.error.message ?? "Could not reset the password. The link may have expired.");
        return;
      }
      router.push("/sign-in");
      router.refresh();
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
      <h1 className="text-3xl font-semibold tracking-tight">Set a new password</h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
        Choose a new password for your ACode account.
      </p>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-3">
        <input
          className="w-full rounded-xl border border-black/10 bg-transparent px-4 py-3 text-base outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40"
          type="password"
          placeholder="New password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
        />
        {error && (
          <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || token === null}
          className="rounded-full bg-foreground py-3 text-sm font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
        >
          {pending ? "Saving…" : "Set new password"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Link expired?{" "}
        <Link href="/forgot-password" className="font-medium underline underline-offset-4">
          Request a new one
        </Link>
      </p>
      </div>
    </main>
  );
}

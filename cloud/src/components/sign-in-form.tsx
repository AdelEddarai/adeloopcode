"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, signUp } from "@/lib/auth-client";
import { BrandMark } from "@/components/brand-mark";
import type { SocialProviderId } from "@/lib/social";

/**
 * The sign-in form. `providers` comes from the server page: a social button
 * is shown only when that provider has both keys configured, so there is
 * never a button that can only 500 (see lib/social.ts).
 */
export function SignInForm({ providers }: { providers: SocialProviderId[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const res =
        mode === "sign-in"
          ? await signIn.email({ email, password, callbackURL: "/dashboard" })
          : await signUp.email({ name, email, password, callbackURL: "/dashboard" });
      if (res.error) {
        setError(res.error.message ?? "Something went wrong. Try again.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not reach the server. Is the database configured? (see README.md)");
    } finally {
      setPending(false);
    }
  }

  async function social(provider: SocialProviderId) {
    setError(null);
    setPending(true);
    const res = await signIn.social({ provider, callbackURL: "/dashboard" });
    if (res.error) {
      setError(res.error.message ?? "Could not continue with that provider. Try again.");
      setPending(false);
    }
    // On success the browser leaves for the provider; nothing else to do.
  }

  const inputClass =
    "w-full rounded-xl border border-black/10 bg-transparent px-4 py-3 text-base outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40";
  const socialClass =
    "rounded-full border border-black/10 py-3 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10";

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16">
      <div className="w-full rounded-3xl border border-black/10 bg-white p-6 shadow-card dark:border-white/15 dark:bg-white/5 sm:p-8">
      <BrandMark className="mb-4 h-10 w-10" />
      <h1 className="text-3xl font-semibold tracking-tight">
        {mode === "sign-in" ? "Sign in to ACode" : "Create your ACode account"}
      </h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
        One account for the dashboard, your connected computers, and ACode Cloud on web and phone.
      </p>

      {providers.length > 0 && (
        <>
          <div className="mt-8 flex flex-col gap-3">
            {providers.includes("github") && (
              <button type="button" disabled={pending} className={socialClass} onClick={() => void social("github")}>
                Continue with GitHub
              </button>
            )}
            {providers.includes("google") && (
              <button type="button" disabled={pending} className={socialClass} onClick={() => void social("google")}>
                Continue with Google
              </button>
            )}
          </div>

          {providers.includes("github") && (
            <p className="mt-3 text-center text-xs text-zinc-400">
              GitHub sign-in also connects git on your linked computers (repo access) — no second GitHub setup on the desktop.
            </p>
          )}

          <div className="my-6 flex items-center gap-3 text-xs text-zinc-400">
            <span className="h-px flex-1 bg-black/10 dark:bg-white/15" /> or <span className="h-px flex-1 bg-black/10 dark:bg-white/15" />
          </div>
        </>
      )}

      <form onSubmit={onSubmit} className={`${providers.length ? "" : "mt-8"} flex flex-col gap-3`}>
        {mode === "sign-up" && (
          <input
            className={inputClass}
            placeholder="Name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        )}
        <input
          className={inputClass}
          type="email"
          placeholder="Email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className={inputClass}
          type="password"
          placeholder="Password"
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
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
          disabled={pending}
          className="rounded-full bg-foreground py-3 text-sm font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
        >
          {pending ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
        </button>
      </form>

      {mode === "sign-in" && (
        <p className="mt-4 text-center text-sm">
          <a href="/forgot-password" className="font-medium underline underline-offset-4">
            Forgot password?
          </a>
        </p>
      )}

      <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
        {mode === "sign-in" ? "New to ACode? " : "Already have an account? "}
        <button
          type="button"
          className="font-medium underline underline-offset-4"
          onClick={() => {
            setMode(mode === "sign-in" ? "sign-up" : "sign-in");
            setError(null);
          }}
        >
          {mode === "sign-in" ? "Create an account" : "Sign in"}
        </button>
      </p>
      </div>
    </main>
  );
}

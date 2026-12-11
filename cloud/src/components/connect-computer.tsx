"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * "Connect a computer" (M1): asks the server for a machine token, shows the
 * plain token exactly once with copy instructions. The desktop connect UI
 * that consumes it lands in M3.
 */
export function ConnectComputer() {
  const router = useRouter();
  const [name, setName] = useState("My computer");
  const [expiry, setExpiry] = useState<string>("never");
  const [token, setToken] = useState<string | null>(null);
  const [tokenNote, setTokenNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);

  async function create() {
    setError(null);
    setPending(true);
    try {
      const res = await fetch("/api/machines/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, ...(expiry !== "never" ? { expiresInDays: Number(expiry) } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        expiresAt?: string | null;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error ?? "Could not create a token. Try again.");
        return;
      }
      setToken(data.token);
      setTokenNote(
        data.expiresAt
          ? `It expires on ${new Date(data.expiresAt).toLocaleDateString()} — after that the computer must be linked again with a fresh token.`
          : "It never expires (revoke it in the dashboard anytime).",
      );
      setCopied(false);
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  const inputClass =
    "rounded-xl border border-black/10 bg-transparent px-4 py-2.5 text-sm outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40";

  return (
    <div className="mt-4 flex flex-col gap-3">
      {!token ? (
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label="Computer name"
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
          <select
            aria-label="Token expiry"
            className={inputClass}
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          >
            <option value="never">Never expires</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="365">1 year</option>
          </select>
          <button
            type="button"
            disabled={pending}
            onClick={() => void create()}
            className="rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Creating…" : "Create connect token"}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-amber-600 dark:text-amber-400">
            Copy this token now — it is shown only once. Paste it in the ACode desktop app under
            Settings → Devices → This computer → ACode Cloud. {tokenNote}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="max-w-full overflow-x-auto rounded-xl bg-black/5 px-4 py-3 font-mono text-sm dark:bg-white/10">
              {token}
            </code>
            <button
              type="button"
              className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              onClick={async () => {
                await navigator.clipboard.writeText(token);
                setCopied(true);
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
            <button
              type="button"
              className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              onClick={() => setToken(null)}
            >
              Done
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

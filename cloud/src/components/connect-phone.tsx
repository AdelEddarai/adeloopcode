"use client";

import { useState } from "react";
import { createPairCode } from "@/app/dashboard/actions";

/**
 * "Connect a phone" (M4, no-domain deploys): shows a short single-use code.
 * The phone opens the app's own address and types it there; the app's proxy
 * trades it for a session cookie on its own origin. Nothing secret crosses
 * domains, and no custom domain is needed.
 */
export function ConnectPhone({ appUrl }: { appUrl?: string }) {
  const [pair, setPair] = useState<{ code: string; expiresAt: string; minutes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  const pairUrl = appUrl ? `${appUrl.replace(/\/$/, "")}/pair` : null;
  const shown = pair ? `${pair.code.slice(0, 4)} ${pair.code.slice(4)}` : "";

  async function create() {
    setError(null);
    setPending(true);
    try {
      const res = await createPairCode();
      if (!res) {
        setError("Could not create a code. Make sure a database is configured (DATABASE_URL).");
        return;
      }
      setPair(res);
      setCopied(null);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      {!pair ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => void create()}
            className="rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Making a code…" : "Connect a phone"}
          </button>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {pairUrl ? (
              <>
                Open{" "}
                <code className="font-mono text-zinc-700 dark:text-zinc-300">{pairUrl}</code> on your
                phone.
              </>
            ) : (
              "Set NEXT_PUBLIC_ACODE_WEB_URL to the app's address so the phone link is shown."
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            On your phone, open{" "}
            {pairUrl ? (
              <a href={pairUrl} className="font-medium underline underline-offset-4">
                {pairUrl}
              </a>
            ) : (
              "the ACode app address"
            )}{" "}
            and type this code. It works once, for {pair.minutes} minutes.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="rounded-xl bg-black/5 px-5 py-3 font-mono text-2xl font-semibold tracking-[0.2em] dark:bg-white/10">
              {shown}
            </code>
            <button
              type="button"
              className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              onClick={async () => {
                await navigator.clipboard.writeText(pair.code);
                setCopied("code");
              }}
            >
              {copied === "code" ? "Copied ✓" : "Copy code"}
            </button>
            {pairUrl && (
              <button
                type="button"
                className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                onClick={async () => {
                  await navigator.clipboard.writeText(pairUrl);
                  setCopied("link");
                }}
              >
                {copied === "link" ? "Copied ✓" : "Copy link"}
              </button>
            )}
            <button
              type="button"
              className="rounded-full border border-black/10 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              onClick={() => setPair(null)}
            >
              Done
            </button>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Only this code pairs — your dashboard password never goes to the app. To sign the phone
            out later, open <code className="font-mono">{pairUrl ? `${pairUrl.replace(/\/pair$/, "")}/unpair` : "/unpair"}</code>{" "}
            on it.
          </p>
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

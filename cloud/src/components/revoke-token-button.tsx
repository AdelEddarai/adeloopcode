"use client";

import { useTransition } from "react";
import { revokeToken } from "@/app/dashboard/actions";

export function RevokeTokenButton({ tokenId }: { tokenId: string }) {
  const [pending, startTransition] = useTransition();

  return (
    <form
      action={(formData) => {
        startTransition(() => {
          void revokeToken(formData);
        });
      }}
    >
      <input type="hidden" name="id" value={tokenId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-full border border-black/10 px-3 py-1 text-xs font-medium hover:bg-red-500/10 hover:text-red-600 disabled:opacity-50 dark:border-white/15 dark:hover:text-red-400"
      >
        {pending ? "Revoking…" : "Revoke"}
      </button>
    </form>
  );
}

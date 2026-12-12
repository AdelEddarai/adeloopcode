import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { modelUsage } from "@/lib/schema";
import { dailySeries, modelColor, usageTotals, type UsageRow } from "@/lib/usage-view";

/**
 * Models: the ready hosted catalogue for this deployment (from the brain via
 * the Worker — the dashboard cookie is forwarded server-to-server and the
 * Worker verifies it against this dashboard's own session endpoint), plus
 * this account's usage ledger (model_usage, written by the brain per call):
 * stacked daily bars and per-model totals. No quotas are enforced in the MVP.
 */
export default async function ModelsPage() {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) redirect("/sign-in");
  const user = session.user;

  const workerUrl = (process.env.NEXT_PUBLIC_ACODE_WEB_URL ?? "").replace(/\/$/, "");
  let catalogue: { id: string; label: string; free: boolean }[] = [];
  if (workerUrl) {
    try {
      const res = await fetch(`${workerUrl}/api/cloud/models`, {
        headers: { cookie: requestHeaders.get("cookie") ?? "" },
        cache: "no-store",
      });
      if (res.ok) catalogue = ((await res.json()) as { models?: typeof catalogue }).models ?? [];
    } catch {
      catalogue = [];
    }
  }

  const rows = db
    ? await db.select().from(modelUsage).where(eq(modelUsage.userId, user.id)).orderBy(desc(modelUsage.createdAt)).limit(5000)
    : [];
  const usageRows: UsageRow[] = rows.map((r) => ({ model: r.model, at: r.createdAt.getTime(), prompt: r.promptTokens, completion: r.completionTokens, total: r.totalTokens }));
  const modelIds = [...new Set([...catalogue.map((m) => m.id), ...usageRows.map((r) => r.model)])];
  const labelOf = (id: string) => catalogue.find((m) => m.id === id)?.label ?? id;
  const series = dailySeries(usageRows, modelIds);
  const dayTotal = (d: (typeof series)[number]) => modelIds.reduce((n, id) => n + (d.counts[id] ?? 0), 0);
  const peak = Math.max(1, ...series.map(dayTotal));
  const totals = usageTotals(usageRows);

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-10">
      <p className="text-sm">
        <Link href="/dashboard" className="font-medium underline underline-offset-4">
          ← Dashboard
        </Link>
      </p>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Models</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
        Ready models for signed-in users — pick one when starting a session from the web or phone, no
        coding tool install needed. Usage is tracked here per model; there are no quotas or charges
        in this beta.
      </p>

      <section className="mt-8 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Available models</h2>
        {catalogue.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            No hosted models are configured on this deployment yet. Add a provider key in the brain’s
            environment (see the deploy runbook) and they appear here and in the session picker.
          </p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {catalogue.map((m, i) => (
              <li key={m.id} className="rounded-2xl border border-black/10 p-4 dark:border-white/15">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{m.label}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      m.free ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300" : "bg-black/5 text-zinc-500 dark:bg-white/10"
                    }`}
                  >
                    {m.free ? "Free" : "Deployment key"}
                  </span>
                </span>
                <span className="mt-1 block font-mono text-xs text-zinc-400">
                  <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${modelColor(i)}`} />
                  {m.id}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
        <h2 className="text-lg font-semibold">Usage — last 14 days</h2>
        {modelIds.length === 0 || totals.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            No hosted-model calls yet. Start a session with an ACode model and its usage lands here.
          </p>
        ) : (
          <>
            <div className="mt-4 flex h-28 items-end gap-1" role="img" aria-label="Hosted model calls per day, stacked by model, last 14 days">
              {series.map((d, i) => {
                const total = dayTotal(d);
                return (
                  <div
                    key={i}
                    title={`${d.label}: ${total} call${total === 1 ? "" : "s"}`}
                    className="flex min-w-0 flex-1 flex-col-reverse overflow-hidden rounded-t"
                    style={{ height: "100%" }}
                  >
                    {modelIds.map((id, j) => {
                      const c = d.counts[id] ?? 0;
                      return c > 0 ? (
                        <div key={id} className={modelColor(modelIds.indexOf(id))} style={{ height: `${(c / peak) * 100}%` }} title={`${labelOf(id)}: ${c}`} />
                      ) : null;
                    })}
                    {total === 0 && <div className="w-full bg-zinc-200 dark:bg-zinc-700" style={{ height: "4%" }} />}
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-zinc-400">
              <span>{series[0]?.label}</span>
              <span>Today</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
              {totals.map((t) => (
                <span key={t.model} className="flex items-center gap-1.5">
                  <span className={`inline-block h-2 w-2 rounded-full ${modelColor(modelIds.indexOf(t.model))}`} />
                  {labelOf(t.model)}
                </span>
              ))}
            </div>
          </>
        )}
      </section>

      {totals.length > 0 && (
        <section className="mt-4 rounded-2xl border border-black/10 p-6 shadow-card dark:border-white/15">
          <h2 className="text-lg font-semibold">Totals</h2>
          <ul className="mt-4 flex flex-col divide-y divide-black/5 dark:divide-white/10">
            {totals.map((t) => (
              <li key={t.model} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm">
                <span className="font-medium">{labelOf(t.model)}</span>
                <span className="text-zinc-500 dark:text-zinc-400">
                  {t.calls} call{t.calls === 1 ? "" : "s"} · {t.total.toLocaleString()} tokens
                  <span className="text-zinc-400"> ({t.prompt.toLocaleString()} in · {t.completion.toLocaleString()} out)</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

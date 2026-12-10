import { useCallback, useEffect, useState } from "react";
import { AddAccount, ACCOUNT_TOOLS, SignInLine, standingOf, useAccountActions } from "./Accounts.js";
import { AccountRow } from "./account-glance.js";
import { EngineMark } from "./BrandMarks.js";
import { accountViews, type AccountView } from "./gauge.js";
import { Icon } from "./icons.js";
import { hostApi, type LocalTool } from "./local.js";
import type { Identity } from "./storage.js";
import type { Read } from "./toolLimits.js";
import { MenuButton } from "./ui.js";

/**
 * The Usage page's accounts (Arun, 2026-11-17: the Usage page mockup): a card per tool with "Add account", and a row per account with
 * its ring, who it is, its week and its 5 hours (account-glance.tsx AccountRow), and its menu (Accounts.tsx useAccountActions). Kept
 * apart from the rail's card, so the first load doesn't carry adding, renaming and removing accounts.
 */

/** One tool's accounts on the Usage page: a row each with its ring, and its menu; "Add account" in the head. */
function ToolAccounts({ identity, tool, read, onChanged }: { identity: Identity; tool: LocalTool; read: Read; onChanged: () => void }) {
  const a = useAccountActions(identity, tool, onChanged);
  const views = accountViews(read, tool.tool);
  // Every account the computer has, read or not yet: a new one shows as soon as it's added, its figures when they come.
  // Each account with its reading, the one in use first (Arun, 2026-11-17: "make sure the inuse one is on top").
  const rows = a.rows
    .map((row) => ({ row, v: views.find((v) => v.id === row.id) ?? (a.rows.length === 1 && views.length === 1 ? views[0]! : ({ id: row.id, label: row.label, email: null, plan: null, five: null, week: null, out: "", more: [] } as AccountView)) }))
    .sort((x, y) => Number(a.many && y.row.id === a.pick.id) - Number(a.many && x.row.id === a.pick.id));
  // What a row says across itself under its bars (Arun, 2026-12-07: the confirm and its error sat loose under the card): its
  // Remove or Sign out asked, its new name, and what went wrong with it.
  const below = (row: (typeof a.rows)[number]) => {
    const confirming = a.confirm === row.id;
    const renaming = a.renaming?.id === row.id;
    const err = a.err && a.errOn === row.id ? a.err : "";
    if (!confirming && !renaming && !err) return undefined;
    return (
      <>
        {confirming && (
          <p className="acct-confirm">
            <span className="acct-confirm-text">{row.id === "default" ? `Signs ${a.name} out on this computer, for everything that uses it, not just Friday.` : `Signs ${row.label} out and takes it off this computer. Its conversations stay.`}</span>
            <span className="acct-confirm-acts">
              <button type="button" className="btn ghost small" onClick={() => a.setConfirm("")}>
                Keep
              </button>
              <button type="button" className="btn destructive small" disabled={a.busy === row.id} onClick={() => void (row.id === "default" ? a.signOut(row.id) : a.remove(row.id))}>
                {row.id === "default" ? "Sign out" : "Remove"}
              </button>
            </span>
          </p>
        )}
        {renaming && (
          <form className="acg-rename" onSubmit={(e) => (e.preventDefault(), a.rename(row.id, a.renaming!.label))}>
            <input autoFocus value={a.renaming!.label} maxLength={40} aria-label={`New name for ${row.label}`} onChange={(e) => a.setRenaming({ id: row.id, label: e.target.value })} onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), a.setRenaming(null))} />
            <button type="button" className="btn ghost small" onClick={() => a.setRenaming(null)}>
              Cancel
            </button>
            <button type="submit" className="btn primary small">
              Rename
            </button>
          </form>
        )}
        {err && (
          <p role="alert" className="error small acg-row-err">
            {err}
          </p>
        )}
      </>
    );
  };
  return (
    <section className="acg-tool" aria-label={`${a.name} accounts`}>
      <header className="acg-head">
        <EngineMark tool={tool.tool} size={15} />
        <b>{a.name}</b>
        <span className="acg-n">{a.many ? `${a.rows.length} accounts` : "1 account"}</span>
        {!a.adding && (
          <button type="button" className="acg-add" onClick={() => a.setAdding(true)} title={`Add ${a.many ? "another" : "a second"} ${a.name} account: a sign-in of its own, kept apart`}>
            <Icon name="plus" size={13} />
            Add account
          </button>
        )}
      </header>
      {a.adding && <AddAccount identity={identity} tool={tool.tool} taken={a.rows.map((r) => r.label)} onCancel={() => a.setAdding(false)} onAdded={a.onAdded} />}
      <ul className="acg-list">
        {rows.map(({ row, v }) => {
          const label = row.id === "default" && !a.many ? "Main" : row.label;
          const s = a.signing.get(row.id);
          const st = standingOf(row, s, a.name);
          // Not signed in (or a sign-in under way or failed): no limits from before, which were another sign-in's or none, and its
          // one action, Sign in, under its name where "Use for new sessions" goes, never over the limits' times (2026-12-04 audit).
          const ready = st.kind === "ok" || st.kind === "out" || st.kind === "same";
          return (
            <AccountRow
              key={v.id}
              tool={tool.tool}
              v={{ ...v, label, email: v.email ?? row.email ?? (row.id === "default" ? (tool.email ?? (read && read !== "none" ? read.emails?.[tool.tool] : undefined) ?? null) : null), ...(ready ? {} : { plan: null, five: null, week: null, more: [], out: st.badge, off: true }), ...(st.kind === "same" && st.badge ? { warn: st.badge } : {}) }}
              inUse={a.many && row.id === a.pick.id}
              page
              act={
                s ? (
                  <SignInLine s={s} name={a.name} onCancel={() => a.cancelSignIn(row.id)} onRetry={() => void a.signIn(row.id)} />
                ) : !ready || st.kind === "same" ? (
                  <button type="button" className="acg-use acg-signin" disabled={a.busy === row.id} onClick={() => void a.signIn(row.id)}>
                    {row.email || st.kind === "same" ? "Sign in again" : "Sign in"}
                  </button>
                ) : // Switching new sessions to it, a press on its row under its name rather than an item in its menu (Arun,
                // 2026-11-26: "oriented for ease of switching"). Sessions already running stay where they are.
                a.many && row.id !== a.pick.id ? (
                  <button type="button" className="acg-use" onClick={() => a.prefer(row.id)} title="New sessions start on this account. Sessions already running stay where they are.">
                    Use for new sessions
                  </button>
                ) : undefined
              }
              below={below(row)}
              end={
                <span className="acg-end">
                  <MenuButton className="icon-btn tiny" label={`${label}: more`} icon="more" end compact width={260} items={() => a.menu(row)().filter(Boolean) as never} />
                </span>
              }
            />
          );
        })}
      </ul>
      {/* An error about no row (adding one), under the list with the rows' inset. */}
      {a.err && !a.rows.some((r) => r.id === a.errOn) && <p role="alert" className="error small acg-err">{a.err}</p>}
    </section>
  );
}

/** The Usage page's accounts: Claude Code's and Codex's, installed here, each with its accounts. */
export function UsageAccounts({ identity, read }: { identity: Identity; read: Read }) {
  const [tools, setTools] = useState<LocalTool[] | null>(null);
  const look = useCallback(() => void hostApi<{ tools: LocalTool[] }>(identity, "/api/runner/tools").then((r) => setTools(r.tools ?? []), () => setTools([])), [identity]);
  useEffect(look, [look]);
  const shown = (tools ?? []).filter((t) => ACCOUNT_TOOLS.includes(t.tool) && t.path);
  if (!shown.length) return null;
  return (
    <section className="acg-page" aria-label="Accounts">
      <div className="lh-section-head">
        {/* Its promise on hover, not a line under the heading (Arun, 2026-12-07: "Reduce secondary text"). */}
        <h3 className="m-0 text-[13px] font-semibold text-[var(--ink)]" title="Friday never moves an agent between them by itself.">
          Accounts
        </h3>
      </div>
      {shown.map((t) => (
        <ToolAccounts key={t.tool} identity={identity} tool={t} read={read} onChanged={look} />
      ))}
    </section>
  );
}

/**
 * A session's Sandbox pill, as a menu when the sandbox is on this computer (Arun, 2026-12-01: "we need more QoL features and stuff
 * for managing running dockers, deleting them, etc along with what coding sessions are running on a docker sandbox"): whether its
 * container runs now, for how long and what it takes, a shell inside it, and stopping it. Someone else's, or Friday in a browser,
 * keeps the plain pill. The runner's side is runner/sandbox-manage.ts (sandbox.of, sandbox.shell, sandbox.stop).
 */
import { useEffect, useState } from "react";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { useNow } from "./presence.js";
import type { Identity } from "./storage.js";
import { MenuButton, useConfirm, type MenuItem } from "./ui.js";

interface Row {
  running: boolean;
  startedAt?: number;
  cpu?: number;
  memory?: number;
  size: number;
}
export const bytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b > 0 ? "under 1 MB" : "");
export const howLong = (from: number, now: number) => {
  const m = Math.max(0, Math.floor((now - from) / 60_000));
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function SessionSandbox({ identity, sid, lane, network, mine }: { identity: Identity | null; sid: string; lane: string; network: boolean; /** Its tool runs on this computer: the menu can reach its container. */ mine: boolean }) {
  const [row, setRow] = useState<Row | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [confirm, confirming] = useConfirm();
  const now = useNow(open ? 5000 : 60_000);
  const call = <T,>(op: string, body: object = {}) => hostApi<T>(identity!, `/api/runner/${op}`, { method: "POST", body: JSON.stringify({ session: sid, lane, ...body }) });
  const load = () => void call<{ sandbox: Row | null }>("sandbox.of").then((x) => (setRow(x.sandbox), setErr("")), (e: Error) => setErr(e.message));
  // Looked at as it shows, then every five seconds while its menu is open (its CPU and memory move).
  useEffect(() => {
    if (!mine || !identity) return;
    load();
    if (!open) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [mine, open, sid, lane]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = `Runs in a Docker sandbox: only its folders are mounted${network ? "" : ", and it can't reach the internet"}. Full access there can't touch the rest of the computer.`;
  if (!mine || !identity)
    return (
      <span className="menu-pill agent-pill model-pill-static sandbox-pill" title={title}>
        <Icon name="box" size={13} />
        Sandbox
      </span>
    );
  const live = !!row?.running;
  const items = (): MenuItem[] => [
    { heading: "Sandbox" },
    {
      label: live ? `Running ${row?.startedAt ? `for ${howLong(row.startedAt, now)}` : "now"}` : "Not running now",
      sub: live ? [row?.cpu !== undefined ? `${Math.round(row.cpu)}% CPU` : "", row?.memory ? `${bytes(row.memory)} memory` : "", network ? "internet on" : "no internet"].filter(Boolean).join(" · ") : `Starts with its next turn${row?.size ? ` · ${bytes(row.size)} kept` : ""}`,
      icon: "box",
      disabled: true,
      onSelect: () => {},
    },
    { label: "Open a shell in it", sub: live ? "A terminal inside, as its tool sees it" : "While it runs", icon: "terminal", disabled: !live, onSelect: () => void call("sandbox.shell").catch((e: Error) => setErr(e.message)) },
    ...(live
      ? [
          {
            label: "Stop it now",
            sub: "Its turn ends there",
            icon: "stop" as const,
            danger: true,
            onSelect: () =>
              confirm({ title: "Stop this sandbox?", body: "Its container stops now and its turn ends. The thread and its files stay; the next message starts it again.", action: "Stop it", icon: "stop", onConfirm: () => call("sandbox.stop").then(load) }),
          },
        ]
      : []),
  ];
  return (
    <>
      <MenuButton className={`menu-pill agent-pill sandbox-pill${live ? " live" : ""}`} label="This thread's sandbox" text="Sandbox" mark={<Icon name="box" size={13} />} items={items} onOpenChange={setOpen} />
      {live && <span className="sr-only">, running</span>}
      {err && open && <span className="sr-only">{err}</span>}
      {confirming}
    </>
  );
}

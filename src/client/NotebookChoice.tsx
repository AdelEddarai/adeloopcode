/**
 * The "open this notebook where?" host (notebook-ask.ts): one flat card — JupyterLab, Marimo, or the raw text —
 * shown wherever the person clicked a `.ipynb`. Mounted once by App, so it is there on every route (a session
 * kept hidden behind another page still asks visibly). A chooser row opens on its click; Esc, the backdrop, or
 * Cancel answers nothing and leaves the file closed.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.js";
import { NOTEBOOK_ASK_EVENT, type NotebookAskDetail, type NotebookOpenChoice } from "./notebook-ask.js";
import "./notebook-choice.css";

interface Pending {
  path: string;
  resolve: (choice: NotebookOpenChoice | null) => void;
}

export function NotebookChoiceHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<NotebookAskDetail>).detail;
      if (!d || typeof d.resolve !== "function" || typeof d.path !== "string") return;
      // A second ask replaces the first (answered null), never stacks two cards.
      setPending((prev) => {
        prev?.resolve(null);
        return d;
      });
    };
    addEventListener(NOTEBOOK_ASK_EVENT, on);
    return () => removeEventListener(NOTEBOOK_ASK_EVENT, on);
  }, []);

  // Esc cancels; unmounting settles a forgotten ask instead of leaving its promise hanging.
  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") settle(null);
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  useEffect(() => () => pendingRef.current?.resolve(null), []);

  if (!pending) return null;
  const settle = (choice: NotebookOpenChoice | null) => {
    pending.resolve(choice);
    setPending(null);
  };
  const base = pending.path.split(/[\\/]/).pop() ?? pending.path;
  return (
    <div
      className="nbc-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) settle(null);
      }}
    >
      <div className="nbc-card" role="dialog" aria-modal="true" aria-label="Open notebook">
        <h2>Open notebook</h2>
        <p className="nbc-file" title={pending.path}>
          {base}
        </p>
        <div className="nbc-opts">
          <button type="button" className="nbc-opt" autoFocus onClick={() => settle("jupyter")}>
            <Icon name="notebook" size={18} />
            <span className="nbc-opt-main">
              <b>JupyterLab</b>
              <i>Cells and kernel in the .ipynb itself</i>
            </span>
          </button>
          <button type="button" className="nbc-opt" onClick={() => settle("marimo")}>
            <Icon name="marimo" size={18} />
            <span className="nbc-opt-main">
              <b>Marimo</b>
              <i>A .py copy in Marimo's editor — ACode converts, the original is kept</i>
            </span>
          </button>
        </div>
        <div className="nbc-foot">
          <button type="button" className="btn ghost" onClick={() => settle("text")}>
            Open as text
          </button>
          <button type="button" className="btn ghost" onClick={() => settle(null)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

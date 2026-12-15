/**
 * Asking which notebook environment a `.ipynb` opens in. The person clicks a notebook file in the tree, on a
 * chip in the chat, or in a tab — and ACode asks Jupyter or Marimo (or the raw text) instead of assuming the
 * last-used environment. The asker and the host (NotebookChoice.tsx, mounted by App) meet through a window
 * event, so the asking side (session chunk) never imports the dialog (app chunk) and vice versa. Local only:
 * both environments live on this computer.
 */
export type NotebookOpenChoice = "jupyter" | "marimo" | "text";

export const NOTEBOOK_ASK_EVENT = "acode:notebook-choice";

export interface NotebookAskDetail {
  path: string;
  resolve: (choice: NotebookOpenChoice | null) => void;
}

/** Ask, and wait for the person's pick (null on cancel, or if nobody answers within a minute). */
export function askNotebookEnv(path: string): Promise<NotebookOpenChoice | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (choice: NotebookOpenChoice | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(choice);
    };
    const timer = setTimeout(() => done(null), 60_000);
    dispatchEvent(new CustomEvent<NotebookAskDetail>(NOTEBOOK_ASK_EVENT, { detail: { path, resolve: done } }));
  });
}

/**
 * Which notebook environment ACode opens a notebook in: JupyterLab or Marimo. A person's choice, kept in
 * localStorage and shared by the notebook tab (its own switch), the Plugins connectors and the views menus, so
 * every way of opening a notebook lands in the environment they picked. Unset, Jupyter leads — unless the notebook
 * is a Marimo `.py`, which only Marimo can open.
 */
import { useSyncExternalStore } from "react";

export type NotebookEnv = "jupyter" | "marimo";

const KEY = "acode.notebook.env";
const listeners = new Set<() => void>();

function read(): NotebookEnv | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "marimo" || v === "jupyter" ? v : null;
  } catch {
    return null;
  }
}

let choice: NotebookEnv | null = read();

/** The environment picked, or null when nobody has picked one yet. */
export function notebookEnvChosen(): NotebookEnv | null {
  return choice;
}

/** The environment a notebook opens in now (Jupyter until someone chooses). */
export function notebookEnvNow(): NotebookEnv {
  return choice ?? "jupyter";
}

/** The starter file a views menu's Notebook entry opens, in the environment chosen at that moment. */
export function notebookStarter(env: NotebookEnv): string {
  return env === "marimo" ? "notebook.py" : "notebook.ipynb";
}

/** Pick the environment: every switch and menu redraws, and the next notebook opens there. */
export function setNotebookEnv(env: NotebookEnv): void {
  if (choice === env) return;
  choice = env;
  try {
    localStorage.setItem(KEY, env);
  } catch {
    // A preference: this run still uses it.
  }
  for (const fn of listeners) fn();
}

export function useNotebookEnv(): NotebookEnv {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => choice ?? "jupyter",
    () => "jupyter",
  );
}

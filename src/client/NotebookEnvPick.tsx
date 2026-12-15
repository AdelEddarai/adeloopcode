/**
 * "Notebook tabs open in: Jupyter / Marimo", on both notebook connectors in Plugins (JupyterConnect.tsx,
 * MarimoConnect.tsx). It writes the same preference the notebook tab's own switch does (notebook-env.ts), so a
 * person can choose once here and the next notebook opens there — or choose in the tab, per what they are doing.
 */
import { setNotebookEnv, useNotebookEnv } from "./notebook-env.js";

export function NotebookEnvPick() {
  const env = useNotebookEnv();
  return (
    <div className="jc-env">
      <span>Notebook tabs open in</span>
      <span className="jc-env-seg" role="group" aria-label="Notebook environment">
        <button type="button" aria-pressed={env === "jupyter"} onClick={() => setNotebookEnv("jupyter")}>
          Jupyter
        </button>
        <button type="button" aria-pressed={env === "marimo"} onClick={() => setNotebookEnv("marimo")}>
          Marimo
        </button>
      </span>
    </div>
  );
}

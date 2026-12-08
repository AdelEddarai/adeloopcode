/**
 * The shell bridge: the web app may ask the desktop to open a folder picker
 * (`window.adeloopcode.pickFolder()`). Everything else stays in the page.
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("adeloopcode", {
	pickFolder: () => ipcRenderer.invoke("adeloopcode:pick-folder"),
});

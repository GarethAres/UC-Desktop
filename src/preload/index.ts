/** Expose only concrete desktop actions; never expose ipcRenderer or filesystem primitives. */
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopAPI } from "../shared/types";
const api: DesktopAPI = {
  manage: (input) => ipcRenderer.invoke("desk:manage", input),
  attach: (input) => ipcRenderer.invoke("desk:attach", input),
  launch: (input) => ipcRenderer.invoke("desk:launch", input),
  stop: (id) => ipcRenderer.invoke("desk:stop", id),
  request: (input) => ipcRenderer.invoke("desk:request", input),
  preferences: () => ipcRenderer.invoke("desk:preferences"),
  choose: (kind) => ipcRenderer.invoke("desk:choose", kind),
  launchLog: () => ipcRenderer.invoke("desk:launchLog"),
};
contextBridge.exposeInMainWorld("desktop", api);

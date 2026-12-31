"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("oluaApi", {
  openUrl: (url) => ipcRenderer.invoke("open-url", url),
  copyText: (text) => ipcRenderer.invoke("copy-text", text),
  showDataDir: () => ipcRenderer.invoke("show-data-dir"),
  getStatus: () => ipcRenderer.invoke("get-status"),
  refreshStatus: () => ipcRenderer.invoke("refresh-status"),
  setServerEnabled: (enabled) => ipcRenderer.invoke("set-server-enabled", enabled),
  onStatus: (handler) => {
    const listener = (_, status) => handler(status);
    ipcRenderer.on("status", listener);
    return () => ipcRenderer.removeListener("status", listener);
  },
});

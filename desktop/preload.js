// Bridge for the fallback chrome.storage shim. The extension content script,
// when Electron injects it, uses Chromium's own chrome.storage and never reads this.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("xvtDesktop", {
  storageGet: (defaults) => ipcRenderer.invoke("xvt-storage-get", defaults),
  storageSet: (items) => ipcRenderer.invoke("xvt-storage-set", items),
  subscribeStorage: (callback) => {
    ipcRenderer.on("xvt-storage-changed", (_event, changes) => {
      callback(changes);
    });
  }
});

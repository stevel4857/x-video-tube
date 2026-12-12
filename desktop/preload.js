// Bridge for the fallback chrome.storage shim. The extension content script,
// when Electron injects it, uses Chromium's own chrome.storage and never reads this.
const { contextBridge, ipcRenderer, webFrame } = require("electron");
const { PAGE_BLOCKER_SOURCE } = require("./lib/webauthn");

// Page world, before X's scripts. Refuses publicKey / passkey requests so
// Windows Security does not ask for a USB security key during login.
try {
  if (typeof webFrame.executeJavaScriptInIsolatedWorld === "function") {
    webFrame.executeJavaScriptInIsolatedWorld(0, [{ code: PAGE_BLOCKER_SOURCE }]);
  }
} catch (err) {
  console.error("X Video Tube: could not install the passkey block:", err && err.message ? err.message : err);
}

contextBridge.exposeInMainWorld("xvtDesktop", {
  storageGet: (defaults) => ipcRenderer.invoke("xvt-storage-get", defaults),
  storageSet: (items) => ipcRenderer.invoke("xvt-storage-set", items),
  subscribeStorage: (callback) => {
    ipcRenderer.on("xvt-storage-changed", (_event, changes) => {
      callback(changes);
    });
  }
});

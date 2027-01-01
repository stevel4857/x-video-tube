// Sandboxed Electron preloads can load the electron module only. A relative
// require throws "module not found" and aborts this file before
// contextBridge.exposeInMainWorld("xvtDesktop"), so the page never gets the
// storage bridge Video Mode's fallback shim needs.
//
// The passkey blocker is inlined (same source as PAGE_BLOCKER_SOURCE in
// lib/webauthn.js). xvtDesktop is exposed even if that install throws.
const { contextBridge, ipcRenderer, webFrame } = require("electron");

const PAGE_BLOCKER_SOURCE = `(() => {
  const install = () => {
    const creds = navigator.credentials;
    if (!creds || creds.__xvtWebAuthnBlocked) return;
    const block = (options) => !!(options && typeof options === "object" && options.publicKey);
    const refuse = () => Promise.reject(new DOMException("WebAuthn is disabled in X Video Tube.", "NotSupportedError"));
    if (typeof creds.get === "function") {
      const origGet = creds.get.bind(creds);
      creds.get = function (options) {
        if (block(options)) return refuse();
        return origGet(options);
      };
    }
    if (typeof creds.create === "function") {
      const origCreate = creds.create.bind(creds);
      creds.create = function (options) {
        if (block(options)) return refuse();
        return origCreate(options);
      };
    }
    const credClass = window.PublicKeyCredential;
    if (credClass) {
      credClass.isConditionalMediationAvailable = function () { return Promise.resolve(false); };
      credClass.isUserVerifyingPlatformAuthenticatorAvailable = function () { return Promise.resolve(false); };
    }
    try {
      Object.defineProperty(creds, "__xvtWebAuthnBlocked", { value: true });
    } catch (err) { /* already sealed */ }
  };
  install();
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("DOMContentLoaded", install, { once: true });
  }
})();`;

let desktopCover = false;
let appCoverSource = "";
let pageGraphqlSource = "";
let appVersion = "";
try {
  const href = typeof location !== "undefined" && location ? location.href : "";
  if (ipcRenderer && typeof ipcRenderer.sendSync === "function") {
    const payload = ipcRenderer.sendSync("xvt-preload-bootstrap", href);
    if (payload && typeof payload === "object") {
      desktopCover = payload.cover === true;
      appCoverSource = typeof payload.source === "string" ? payload.source : "";
      pageGraphqlSource = typeof payload.observer === "string" ? payload.observer : "";
      appVersion = typeof payload.version === "string" ? payload.version : "";
    }
  }
} catch (err) { /* the cover is optional; the storage bridge is not */ }

try {
  // Page world, before X's scripts. Refuses publicKey / passkey requests so
  // Windows Security does not ask for a USB security key during login.
  // The cover source is the same app-cover.js the extension runs at document
  // start. It is prepended with the session decision from the main process.
  if (webFrame && typeof webFrame.executeJavaScriptInIsolatedWorld === "function") {
    const scripts = [{ code: PAGE_BLOCKER_SOURCE }];
    if (appCoverSource) {
      scripts.push({
        code: "window.__xvtDesktopCover=" + (desktopCover ? "true" : "false") + ";\n" + appCoverSource
      });
    }
    // MAIN world, before X's scripts. Electron's unpacked extension can miss
    // this file, and the fallback content script cannot see page fetch itself.
    if (pageGraphqlSource) scripts.push({ code: pageGraphqlSource });
    webFrame.executeJavaScriptInIsolatedWorld(0, scripts);
  }
} catch (err) {
  console.error("X Video Tube: could not install the passkey block:", err && err.message ? err.message : err);
} finally {
  contextBridge.exposeInMainWorld("xvtDesktop", {
    appVersion: appVersion,
    storageGet: (defaults) => ipcRenderer.invoke("xvt-storage-get", defaults),
    storageSet: (items) => ipcRenderer.invoke("xvt-storage-set", items),
    subscribeStorage: (callback) => {
      ipcRenderer.on("xvt-storage-changed", (_event, changes) => {
        callback(changes);
      });
    },
    openComposer: (url) => ipcRenderer.invoke("xvt-open-composer", url),
    openExternalWindow: (url) => ipcRenderer.invoke("xvt-open-external-window", url),
    openOnXWindow: (url) => ipcRenderer.invoke("xvt-open-on-x-window", url),
    saveVideo: (payload) => ipcRenderer.invoke("xvt-save-video", payload),
    onDownloadProgress: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on("xvt-download-progress", listener);
      return () => ipcRenderer.removeListener("xvt-download-progress", listener);
    },
    listPlugins: () => ipcRenderer.invoke("xvt-plugins-list"),
    installPlugin: () => ipcRenderer.invoke("xvt-plugins-install"),
    setPluginEnabled: (id, enabled) => ipcRenderer.invoke("xvt-plugins-set-enabled", id, enabled),
    removePlugin: (id) => ipcRenderer.invoke("xvt-plugins-remove", id),
    openPluginsFolder: () => ipcRenderer.invoke("xvt-plugins-open-folder"),
    runPluginAction: (pluginId, actionId, payload) => ipcRenderer.invoke("xvt-plugins-run-action", pluginId, actionId, payload),
    showItemInFolder: (filePath) => ipcRenderer.invoke("xvt-plugins-show-item", filePath)
  });
}

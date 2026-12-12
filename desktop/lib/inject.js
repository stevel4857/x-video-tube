const fs = require("fs");
const path = require("path");
const { isContentScriptUrl } = require("./navigation");

// Page-world stand-in for the chrome.* calls content.js actually makes.
// Installed only when session.loadExtension did not inject the content script.
// Alt+V does not need chrome.commands: content.js listens for it itself.
const FALLBACK_SHIM = `
(() => {
  if (window.chrome && window.chrome.storage && window.chrome.storage.local && window.chrome.runtime) return;
  const bridge = window.xvtDesktop;
  if (!bridge) return;
  const listeners = new Set();
  const messageListeners = new Set();
  window.chrome = window.chrome || {};
  const chrome = window.chrome;
  chrome.runtime = chrome.runtime || {};
  chrome.runtime.lastError = undefined;
  chrome.runtime.id = chrome.runtime.id || "xvt-desktop";
  chrome.runtime.onMessage = chrome.runtime.onMessage || {
    addListener(fn) { messageListeners.add(fn); },
    removeListener(fn) { messageListeners.delete(fn); }
  };
  chrome.storage = chrome.storage || {};
  chrome.storage.local = {
    get(keys, callback) {
      let cb = callback;
      let defaults = keys;
      if (typeof keys === "function") { cb = keys; defaults = null; }
      bridge.storageGet(defaults).then((value) => { if (typeof cb === "function") cb(value); }, () => {
        if (typeof cb === "function") cb(defaults && typeof defaults === "object" ? defaults : {});
      });
    },
    set(items, callback) {
      bridge.storageSet(items).then(() => { if (typeof callback === "function") callback(); }, () => {
        if (typeof callback === "function") callback();
      });
    }
  };
  chrome.storage.onChanged = chrome.storage.onChanged || {
    addListener(fn) { listeners.add(fn); },
    removeListener(fn) { listeners.delete(fn); }
  };
  bridge.subscribeStorage((changes) => {
    for (const fn of listeners) {
      try { fn(changes, "local"); } catch (err) { console.error(err); }
    }
  });
  document.documentElement.dataset.xvtDesktopShim = "1";
})();
`;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function hasOverlay(webContents) {
  if (!webContents || webContents.isDestroyed()) return false;
  try {
    return await webContents.executeJavaScript('!!document.getElementById("xvt-overlay")');
  } catch {
    return false;
  }
}

async function injectFallback(webContents, extensionRoot) {
  const css = fs.readFileSync(path.join(extensionRoot, "content.css"), "utf8");
  const js = fs.readFileSync(path.join(extensionRoot, "content.js"), "utf8");
  await webContents.insertCSS(css);
  await webContents.executeJavaScript(FALLBACK_SHIM);
  await webContents.executeJavaScript(js);
}

// Drops nodes content.js already inserted. The caller reloads afterwards
// when that script is still running, because its timer would build them again.
const REMOVE_GRID_SCRIPT = `(function(){
  var root = document.documentElement;
  if (!root) return false;
  root.classList.remove("xvt-overlay-on", "xvt-theater", "xvt-theater-active");
  var nodes = root.querySelectorAll("[id^='xvt-']");
  var had = nodes.length > 0;
  for (var i = nodes.length - 1; i >= 0; i--) nodes[i].remove();
  return had;
})()`;

const inflight = new WeakMap();

// Waits briefly for the real extension content script, then injects content.js
// and content.css with the storage shim if the overlay never appears.
function ensureContentScript(webContents, extensionRoot) {
  if (!webContents || webContents.isDestroyed()) return Promise.resolve("skip");
  const existing = inflight.get(webContents);
  if (existing) return existing;
  const job = runEnsure(webContents, extensionRoot).finally(() => {
    if (inflight.get(webContents) === job) inflight.delete(webContents);
  });
  inflight.set(webContents, job);
  return job;
}

function cancelEnsure(webContents) {
  inflight.delete(webContents);
}

async function runEnsure(webContents, extensionRoot) {
  const expected = webContents.getURL();
  if (!isContentScriptUrl(expected)) return "skip";
  // document_idle is at or just after did-finish-load. Check soon, then once more.
  for (const wait of [200, 600, 900]) {
    await delay(wait);
    if (webContents.isDestroyed() || webContents.getURL() !== expected) return "cancelled";
    if (await hasOverlay(webContents)) return "extension";
  }
  if (webContents.isDestroyed() || webContents.getURL() !== expected) return "cancelled";
  if (await hasOverlay(webContents)) return "extension";
  try {
    await injectFallback(webContents, extensionRoot);
  } catch (err) {
    console.error("X Video Tube: fallback inject failed:", err && err.message ? err.message : err);
    return "failed";
  }
  if (webContents.isDestroyed() || webContents.getURL() !== expected) return "cancelled";
  return (await hasOverlay(webContents)) ? "fallback" : "failed";
}

module.exports = {
  FALLBACK_SHIM,
  REMOVE_GRID_SCRIPT,
  ensureContentScript,
  cancelEnsure,
  hasOverlay,
  injectFallback
};

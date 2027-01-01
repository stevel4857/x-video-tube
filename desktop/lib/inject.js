const fs = require("fs");
const path = require("path");
const { shouldInjectContent } = require("./navigation");

// Page-world stand-in for the chrome.* calls content.js actually makes.
// The shell manifest has no content_scripts, so this is how Video Mode gets
// chrome.storage and chrome.runtime.onMessage. Chromium still exposes a
// partial window.chrome (loadTimes / csi) with no storage; that must not
// count as "already there". Alt+V does not need chrome.commands: content.js
// listens for it itself.
const FALLBACK_SHIM = `
(() => {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  if (root && root.dataset && root.dataset.xvtDesktopShim === "1") return true;
  if (!window.chrome) window.chrome = {};
  const chrome = window.chrome;
  const local = chrome.storage && chrome.storage.local;
  const localReady = !!(local && typeof local.get === "function" && typeof local.set === "function");
  const changedReady = !!(chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function");
  const messageReady = !!(chrome.runtime && chrome.runtime.onMessage && typeof chrome.runtime.onMessage.addListener === "function");
  if (localReady && changedReady && messageReady) return true;
  const bridge = window.xvtDesktop;
  if (!bridge) return false;
  if (!localReady || !changedReady) {
    const listeners = new Set();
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
    chrome.storage.onChanged = {
      addListener(fn) { listeners.add(fn); },
      removeListener(fn) { listeners.delete(fn); }
    };
    bridge.subscribeStorage((changes) => {
      for (const fn of listeners) {
        try { fn(changes, "local"); } catch (err) { console.error(err); }
      }
    });
  }
  if (!messageReady) {
    const messageListeners = new Set();
    chrome.runtime = chrome.runtime || {};
    chrome.runtime.id = chrome.runtime.id || "xvt-desktop";
    chrome.runtime.onMessage = {
      addListener(fn) { messageListeners.add(fn); },
      removeListener(fn) { messageListeners.delete(fn); }
    };
  }
  chrome.runtime = chrome.runtime || {};
  if (typeof chrome.runtime.getManifest !== "function") {
    chrome.runtime.getManifest = function () { return { version: "0.0.0" }; };
  }
  chrome.management = chrome.management || {};
  if (typeof chrome.management.getSelf !== "function") {
    chrome.management.getSelf = function (callback) {
      const info = { installType: "normal" };
      if (typeof callback === "function") callback(info);
      return Promise.resolve(info);
    };
  }
  if (root && root.dataset) root.dataset.xvtDesktopShim = "1";
  return true;
})();
`;

async function hasOverlay(webContents) {
  if (!webContents || webContents.isDestroyed()) return false;
  try {
    return await webContents.executeJavaScript('!!document.getElementById("xvt-overlay")');
  } catch {
    return false;
  }
}

async function hasStorageBridge(webContents) {
  if (!webContents || webContents.isDestroyed()) return false;
  try {
    return await webContents.executeJavaScript("!!(window.xvtDesktop && typeof window.xvtDesktop.storageGet === 'function')");
  } catch {
    return false;
  }
}

async function injectFallback(webContents, extensionRoot) {
  const css = fs.readFileSync(path.join(extensionRoot, "content.css"), "utf8");
  const js = fs.readFileSync(path.join(extensionRoot, "content.js"), "utf8");
  // Browser-process insertion. x.com's script-src CSP does not apply, and
  // content.js builds its UI with createElement / textContent (no eval).
  // content.js sets window.__xvtLoaded before it touches chrome.storage.
  // Running it without the bridge throws, leaves a dead overlay, and blocks
  // every later attempt. Only continue when the shim installed the APIs.
  const ready = await webContents.executeJavaScript(FALLBACK_SHIM);
  if (!ready) throw new Error("desktop storage bridge is not available");
  const observerPath = path.join(extensionRoot, "page-graphql.js");
  if (fs.existsSync(observerPath)) {
    const installed = await webContents.executeJavaScript("!!window.__xvtGraphqlObserverInstalled");
    if (!installed) await webContents.executeJavaScript(fs.readFileSync(observerPath, "utf8"));
  }
  await webContents.insertCSS(css);
  await webContents.executeJavaScript(js);
}

// Drops nodes content.js already inserted. The caller reloads afterwards
// when that script is still running, because its timer would build them again.
const REMOVE_GRID_SCRIPT = `(function(){
  var root = document.documentElement;
  if (!root) return false;
  root.classList.remove("xvt-overlay-on", "xvt-theater", "xvt-theater-active", "xvt-app-cover");
  try { localStorage.removeItem("xvtCover"); } catch (e) {}
  try { sessionStorage.removeItem("xvt:coverNext"); } catch (e) {}
  var nodes = root.querySelectorAll("[id^='xvt-']");
  var had = nodes.length > 0;
  for (var i = nodes.length - 1; i >= 0; i--) nodes[i].remove();
  return had;
})()`;

const inflight = new WeakMap();

function aborted(webContents, state) {
  return !!(state && state.cancelled) || !webContents || webContents.isDestroyed();
}

// Injects as soon as the caller has decided the grid should show.
// shellManifest strips content_scripts, so Chromium will not inject content.js.
// Waiting for that used to burn ~1.7s and then give up when X's client-side
// redirects changed the URL. A redirect inside x.com keeps the same document;
// only did-start-loading (cancelEnsure) means the document is going away.
function ensureContentScript(webContents, extensionRoot) {
  if (!webContents || webContents.isDestroyed()) return Promise.resolve("skip");
  const existing = inflight.get(webContents);
  if (existing) return existing.promise;
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const state = { cancelled: false, promise };
  inflight.set(webContents, state);
  const finish = () => {
    if (inflight.get(webContents) === state) inflight.delete(webContents);
  };
  runEnsure(webContents, extensionRoot, state).then(
    (result) => {
      finish();
      resolve(result);
    },
    (err) => {
      finish();
      reject(err);
    }
  );
  return promise;
}

function cancelEnsure(webContents) {
  const state = inflight.get(webContents);
  if (state) state.cancelled = true;
  inflight.delete(webContents);
}

async function runEnsure(webContents, extensionRoot, state) {
  if (aborted(webContents, state)) return "cancelled";
  let expected = "";
  try {
    expected = webContents.getURL() || "";
  } catch {
    return "cancelled";
  }
  // Login and signup URLs stay clear even if a session cookie is still set.
  if (!shouldInjectContent(expected)) return "skip";
  if (await hasOverlay(webContents)) return "extension";
  if (aborted(webContents, state)) return "cancelled";
  // Windows created without this app's preload have no storage bridge.
  // Injecting content.js there throws after it marks itself loaded.
  if (!(await hasStorageBridge(webContents))) return "skip";
  if (aborted(webContents, state)) return "cancelled";
  try {
    await injectFallback(webContents, extensionRoot);
  } catch (err) {
    console.error("X Video Tube: fallback inject failed:", err && err.message ? err.message : err);
    return "failed";
  }
  if (aborted(webContents, state)) return "cancelled";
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

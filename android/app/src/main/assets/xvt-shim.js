// Page-world stand-in for the chrome.* calls content.js actually makes.
// Same idea as desktop/lib/inject.js. XvtAndroid is the native store.
(() => {
  if (window.__xvtAndroidShim) return;
  const bridge = window.XvtAndroid;
  if (!bridge || typeof bridge.storageGet !== "function" || typeof bridge.storageSet !== "function") return;
  window.__xvtAndroidShim = true;

  const listeners = new Set();
  const messageListeners = new Set();
  window.chrome = window.chrome || {};
  const chrome = window.chrome;
  chrome.runtime = chrome.runtime || {};
  chrome.runtime.lastError = undefined;
  chrome.runtime.id = chrome.runtime.id || "xvt-android";

  function deliver(msg) {
    let response;
    for (const fn of messageListeners) {
      try {
        const ret = fn(msg, {}, (value) => { response = value; });
        if (response === undefined && ret !== undefined) response = ret;
      } catch (err) {
        console.error("X Video Tube", err);
      }
    }
    return response;
  }

  chrome.runtime.onMessage = chrome.runtime.onMessage || {
    addListener(fn) { messageListeners.add(fn); },
    removeListener(fn) { messageListeners.delete(fn); }
  };
  chrome.runtime.sendMessage = (msg, callback) => {
    const response = deliver(msg);
    if (typeof callback === "function") callback(response);
  };
  // Native Grid button. content.js listens for xvt-command-toggle.
  window.__xvtDispatchMessage = (msg) => deliver(msg);

  function notify(changes) {
    if (!changes || typeof changes !== "object") return;
    const keys = Object.keys(changes);
    if (!keys.length) return;
    for (const fn of listeners) {
      try { fn(changes, "local"); } catch (err) { console.error("X Video Tube", err); }
    }
  }

  chrome.storage = chrome.storage || {};
  chrome.storage.onChanged = chrome.storage.onChanged || {
    addListener(fn) { listeners.add(fn); },
    removeListener(fn) { listeners.delete(fn); }
  };
  chrome.storage.local = {
    // setTimeout so the callback runs after content.js finishes init and
    // attaches its MutationObserver. chrome.storage.local.get is async too.
    get(keys, callback) {
      let cb = callback;
      let spec = keys;
      if (typeof keys === "function") { cb = keys; spec = null; }
      let payload;
      if (spec == null) payload = { kind: "all" };
      else if (typeof spec === "string") payload = { kind: "key", key: spec };
      else if (Array.isArray(spec)) payload = { kind: "keys", keys: spec };
      else if (typeof spec === "object") payload = { kind: "defaults", defaults: spec };
      else payload = { kind: "empty" };
      let value = {};
      try {
        const raw = bridge.storageGet(JSON.stringify(payload));
        value = raw ? JSON.parse(raw) : {};
      } catch (err) {
        console.error("X Video Tube", err);
        if (spec && typeof spec === "object" && !Array.isArray(spec)) value = spec;
      }
      if (typeof cb === "function") setTimeout(() => { try { cb(value); } catch (err) { console.error("X Video Tube", err); } }, 0);
    },
    set(items, callback) {
      let changes = {};
      try {
        const raw = bridge.storageSet(JSON.stringify(items && typeof items === "object" ? items : {}));
        changes = raw ? JSON.parse(raw) : {};
      } catch (err) {
        console.error("X Video Tube", err);
      }
      setTimeout(() => {
        if (typeof callback === "function") {
          try { callback(); } catch (err) { console.error("X Video Tube", err); }
        }
        notify(changes);
      }, 0);
    }
  };

  if (document.documentElement) document.documentElement.dataset.xvtAndroidShim = "1";
})();

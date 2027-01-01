const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const { FALLBACK_SHIM, REMOVE_GRID_SCRIPT, ensureContentScript, cancelEnsure } = require("./inject");

const CONTENT_JS = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");
const EXTENSION_ROOT = path.join(__dirname, "..", "..");

test("fallback shim covers the chrome APIs the content script calls", () => {
  assert.match(FALLBACK_SHIM, /storageGet/);
  assert.match(FALLBACK_SHIM, /storageSet/);
  assert.match(FALLBACK_SHIM, /subscribeStorage/);
  assert.match(FALLBACK_SHIM, /chrome\.storage\.onChanged/);
  assert.match(FALLBACK_SHIM, /onMessage/);
  assert.match(FALLBACK_SHIM, /xvtDesktop/);
});

test("remove script clears the grid nodes and the overlay classes", () => {
  const removed = [];
  const classes = [];
  const context = {
    document: {
      documentElement: {
        classList: { remove(...names) { classes.push(...names); } },
        querySelectorAll() {
          return [
            { id: "xvt-overlay", remove() { removed.push("xvt-overlay"); } },
            { id: "xvt-fab", remove() { removed.push("xvt-fab"); } }
          ];
        }
      }
    }
  };
  const had = vm.runInNewContext(REMOVE_GRID_SCRIPT, context);
  assert.equal(had, true);
  assert.deepEqual(removed, ["xvt-fab", "xvt-overlay"]);
  assert.deepEqual(classes, ["xvt-overlay-on", "xvt-theater", "xvt-theater-active", "xvt-app-cover"]);
});

function runShim(window) {
  const document = window.document || { documentElement: { dataset: {} } };
  window.document = document;
  window.__shimResult = vm.runInNewContext(FALLBACK_SHIM, { window, document, console, Set, Promise });
  return window;
}

function memoryBridge() {
  const data = {};
  const subs = [];
  return {
    subs,
    storageGet(defaults) {
      const out = {};
      if (defaults && typeof defaults === "object" && !Array.isArray(defaults)) {
        for (const [key, fallback] of Object.entries(defaults)) {
          out[key] = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
        }
      }
      return Promise.resolve(out);
    },
    storageSet(items) {
      const changes = {};
      for (const [key, value] of Object.entries(items || {})) {
        const had = Object.prototype.hasOwnProperty.call(data, key);
        const change = { newValue: value };
        if (had) change.oldValue = data[key];
        data[key] = value;
        changes[key] = change;
      }
      for (const fn of subs) fn(changes);
      return Promise.resolve(true);
    },
    subscribeStorage(cb) { subs.push(cb); }
  };
}

function chromeRefs(source) {
  return [...new Set([...source.matchAll(/\bchrome(?:\.[A-Za-z_$][\w$]*)+/g)].map((match) => match[0]))].sort();
}

function lookup(root, dotted) {
  let cur = root;
  for (const part of dotted.split(".")) {
    assert.ok(cur != null, dotted);
    cur = cur[part];
  }
  assert.notEqual(cur, undefined, dotted);
  return cur;
}

test("fallback shim covers every chrome.* API content.js calls, even when window.chrome has no storage", async () => {
  const refs = chromeRefs(CONTENT_JS);
  assert.deepEqual(refs, [
    "chrome.management.getSelf",
    "chrome.runtime.getManifest",
    "chrome.runtime.onMessage.addListener",
    "chrome.storage.local.get",
    "chrome.storage.local.set",
    "chrome.storage.onChanged.addListener"
  ]);
  assert.doesNotMatch(CONTENT_JS, /chrome\s*\[/);

  const bridge = memoryBridge();
  const window = runShim({
    chrome: { loadTimes() { return { committed: 1 }; }, csi() { return { startE: 1 }; } },
    xvtDesktop: bridge,
    document: { documentElement: { dataset: {} } }
  });

  assert.equal(window.__shimResult, true);
  assert.equal(window.chrome.loadTimes().committed, 1);
  assert.equal(window.chrome.csi().startE, 1);
  for (const ref of refs) assert.equal(typeof lookup(window, ref), "function", ref);

  const seen = [];
  window.chrome.storage.onChanged.addListener((changes, area) => seen.push([changes, area]));
  window.chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "xvt-command-toggle") sendResponse({ enabled: true });
    return false;
  });

  const first = await new Promise((resolve) => {
    window.chrome.storage.local.get({ xvtEnabled: true, xvtPinnedChannels: [], xvtAutoplay: true }, resolve);
  });
  assert.deepEqual(first, { xvtEnabled: true, xvtPinnedChannels: [], xvtAutoplay: true });

  await new Promise((resolve) => {
    window.chrome.storage.local.set({ xvtEnabled: false }, resolve);
  });
  window.chrome.storage.local.set({ xvtAutoplay: false });
  window.chrome.storage.local.set({ xvtPinnedChannels: [{ handle: "ada" }] });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(seen.length, 3);
  assert.equal(seen[0][1], "local");
  assert.equal(seen[0][0].xvtEnabled.oldValue, undefined);
  assert.equal(seen[0][0].xvtEnabled.newValue, false);
  assert.equal(seen[1][0].xvtAutoplay.newValue, false);
  assert.deepEqual(seen[2][0].xvtPinnedChannels.newValue, [{ handle: "ada" }]);

  const second = await new Promise((resolve) => {
    window.chrome.storage.local.get({ xvtEnabled: true, xvtAutoplay: true }, resolve);
  });
  assert.deepEqual(second, { xvtEnabled: false, xvtAutoplay: false });
  assert.equal(window.document.documentElement.dataset.xvtDesktopShim, "1");
  assert.equal(bridge.subs.length, 1);

  runShim(window);
  assert.equal(window.__shimResult, true);
  assert.equal(bridge.subs.length, 1);
});

test("a storage failure still invokes the content-script callbacks", async () => {
  const window = runShim({
    chrome: { loadTimes() {} },
    xvtDesktop: {
      storageGet() { return Promise.reject(new Error("disk")); },
      storageSet() { return Promise.reject(new Error("disk")); },
      subscribeStorage() {}
    }
  });
  const value = await new Promise((resolve) => {
    window.chrome.storage.local.get({ xvtEnabled: true, xvtPinnedChannels: [], xvtAutoplay: true }, resolve);
  });
  assert.deepEqual(value, { xvtEnabled: true, xvtPinnedChannels: [], xvtAutoplay: true });
  let setCalled = false;
  await new Promise((resolve) => {
    window.chrome.storage.local.set({ xvtEnabled: false }, () => {
      setCalled = true;
      resolve();
    });
  });
  assert.equal(setCalled, true);
});

test("partial chrome.runtime keeps existing storage and gains onMessage", () => {
  const get = function get() {};
  const set = function set() {};
  const addChanged = function addChanged() {};
  let subscribed = false;
  const window = runShim({
    chrome: {
      storage: { local: { get, set }, onChanged: { addListener: addChanged } },
      runtime: { id: "partial" }
    },
    xvtDesktop: {
      storageGet() { return Promise.resolve({}); },
      storageSet() { return Promise.resolve(true); },
      subscribeStorage() { subscribed = true; }
    }
  });
  assert.equal(window.chrome.storage.local.get, get);
  assert.equal(window.chrome.storage.local.set, set);
  assert.equal(window.chrome.storage.onChanged.addListener, addChanged);
  assert.equal(window.__shimResult, true);
  assert.equal(window.chrome.runtime.id, "partial");
  assert.equal(typeof window.chrome.runtime.onMessage.addListener, "function");
  assert.equal(subscribed, false);
});

test("a complete chrome implementation is left alone", () => {
  const get = function get() {};
  const set = function set() {};
  const addChanged = function addChanged() {};
  const addMessage = function addMessage() {};
  let subscribed = false;
  const window = runShim({
    chrome: {
      loadTimes() { return 2; },
      storage: { local: { get, set }, onChanged: { addListener: addChanged } },
      runtime: { onMessage: { addListener: addMessage }, id: "real" }
    },
    xvtDesktop: { subscribeStorage() { subscribed = true; } }
  });
  assert.equal(window.chrome.storage.local.get, get);
  assert.equal(window.chrome.runtime.onMessage.addListener, addMessage);
  assert.equal(window.chrome.runtime.id, "real");
  assert.equal(window.__shimResult, true);
  assert.equal(window.chrome.loadTimes(), 2);
  assert.equal(subscribed, false);
  assert.equal(window.document.documentElement.dataset.xvtDesktopShim, undefined);
});

test("without xvtDesktop the shim does not invent chrome.storage", () => {
  const window = runShim({
    chrome: { loadTimes() { return 1; } },
    document: { documentElement: { dataset: {} } }
  });
  assert.equal(window.__shimResult, false);
  assert.equal(window.chrome.storage, undefined);
  assert.equal(window.chrome.loadTimes(), 1);
  assert.equal(window.document.documentElement.dataset.xvtDesktopShim, undefined);
});

test("content.js can be injected into the page world without CSP or readyState gates", () => {
  assert.doesNotMatch(CONTENT_JS, /\beval\s*\(/);
  assert.doesNotMatch(CONTENT_JS, /new\s+Function\s*\(/);
  assert.doesNotMatch(CONTENT_JS, /\.innerHTML\b/);
  assert.doesNotMatch(CONTENT_JS, /insertAdjacentHTML\s*\(/);
  assert.doesNotMatch(CONTENT_JS, /document\.write\s*\(/);
  assert.doesNotMatch(CONTENT_JS, /document\.readyState/);
  assert.match(CONTENT_JS, /if \(document\.documentElement\) init\(\)/);
  assert.match(CONTENT_JS, /document\.addEventListener\("DOMContentLoaded", init/);
});

function fakePage(url) {
  let current = url;
  let overlay = false;
  let destroyed = false;
  const scripts = [];
  const css = [];
  return {
    scripts,
    css,
    isDestroyed() { return destroyed; },
    getURL() { return current; },
    setURL(next) { current = next; },
    async insertCSS(value) { css.push(value); },
    async executeJavaScript(code) {
      scripts.push(code);
      if (code === '!!document.getElementById("xvt-overlay")') return overlay;
      if (String(code).includes("__xvtLoaded")) overlay = true;
      return true;
    }
  };
}

test("injects Video Mode as soon as the page is eligible", async () => {
  const wc = fakePage("https://x.com/home");
  const start = Date.now();
  const first = ensureContentScript(wc, EXTENSION_ROOT);
  const second = ensureContentScript(wc, EXTENSION_ROOT);
  assert.equal(first, second);
  assert.equal(await first, "fallback");
  assert.ok(Date.now() - start < 800, "injection waited " + (Date.now() - start) + "ms");
  assert.equal(wc.scripts.filter((code) => code === FALLBACK_SHIM).length, 1);
  assert.equal(wc.scripts.filter((code) => code.includes("__xvtLoaded")).length, 1);
  assert.equal(wc.css.length, 1);
  assert.match(wc.css[0], /xvt-overlay/);
  assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "extension");
  assert.equal(wc.scripts.filter((code) => code.includes("__xvtLoaded")).length, 1);
});

test("an in-page x.com redirect does not cancel injection", async () => {
  const wc = fakePage("https://x.com/home");
  const original = wc.executeJavaScript.bind(wc);
  wc.executeJavaScript = async (code) => {
    if (String(code).includes("xvtDesktopShim")) wc.setURL("https://x.com/explore");
    return original(code);
  };
  assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "fallback");
  assert.equal(wc.getURL(), "https://x.com/explore");
  assert.equal(wc.scripts.filter((code) => code.includes("__xvtLoaded")).length, 1);
});

test("login pages and other hosts are not injected", async () => {
  for (const url of ["https://x.com/i/flow/login", "https://x.com/login", "https://x.com/ada/status/111?xvt=native", "https://example.com/", "https://accounts.google.com/"]) {
    const wc = fakePage(url);
    assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "skip", url);
    assert.equal(wc.scripts.length, 0, url);
    assert.equal(wc.css.length, 0, url);
  }
});

test("a new document load cancels injection before content.js runs", async () => {
  const wc = fakePage("https://x.com/home");
  const original = wc.executeJavaScript.bind(wc);
  wc.executeJavaScript = async (code) => {
    if (code === '!!document.getElementById("xvt-overlay")') cancelEnsure(wc);
    return original(code);
  };
  assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "cancelled");
  assert.equal(wc.scripts.some((code) => code.includes("__xvtLoaded")), false);
});

test("a page without the preload bridge is left untouched", async () => {
  const wc = fakePage("https://x.com/home");
  const original = wc.executeJavaScript.bind(wc);
  wc.executeJavaScript = async (code) => {
    if (String(code).includes("window.xvtDesktop")) return false;
    return original(code);
  };
  assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "skip");
  assert.equal(wc.scripts.some((code) => String(code).includes("__xvtLoaded")), false);
  assert.equal(wc.css.length, 0);
});

test("content.js stays unloaded when the storage bridge is missing", async () => {
  const wc = fakePage("https://x.com/home");
  const original = wc.executeJavaScript.bind(wc);
  wc.executeJavaScript = async (code) => {
    if (code === FALLBACK_SHIM) return false;
    return original(code);
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "failed");
  } finally {
    console.error = originalError;
  }
  assert.equal(wc.scripts.some((code) => String(code).includes("__xvtLoaded")), false);
  assert.equal(wc.css.length, 0);
});

test("executeJavaScript failures are reported and do not throw", async () => {
  const wc = fakePage("https://x.com/home");
  wc.executeJavaScript = async (code) => {
    if (code === '!!document.getElementById("xvt-overlay")') return false;
    if (String(code).includes("window.xvtDesktop.storageGet")) return true;
    throw new Error("Script failed to execute");
  };
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await ensureContentScript(wc, EXTENSION_ROOT), "failed");
  } finally {
    console.error = original;
  }
});

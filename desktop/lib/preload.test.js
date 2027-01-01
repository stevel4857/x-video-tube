const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const { PAGE_BLOCKER_SOURCE } = require("./webauthn");

const PRELOAD_PATH = path.join(__dirname, "..", "preload.js");
const PRELOAD_SOURCE = fs.readFileSync(PRELOAD_PATH, "utf8");

function sandboxRequire(electron) {
  return (id) => {
    if (id !== "electron") throw new Error("module not found: " + id);
    return electron;
  };
}

function loadPreload(parts) {
  const window = {};
  const logs = [];
  const electron = {
    contextBridge: {
      exposeInMainWorld(name, api) { window[name] = api; }
    },
    ipcRenderer: parts.ipcRenderer,
    webFrame: parts.webFrame
  };
  const context = vm.createContext({
    require: sandboxRequire(electron),
    console: {
      error(...args) { logs.push(args.map(String).join(" ")); },
      log() {}
    },
    window,
    Error,
    Promise
  });
  vm.runInContext(PRELOAD_SOURCE, context, { filename: "preload.js" });
  return { window, logs };
}

test("the sandbox harness rejects relative requires the way Electron does", () => {
  assert.throws(
    () => sandboxRequire({})("./lib/webauthn"),
    (err) => err.message === "module not found: ./lib/webauthn"
  );
  const code = PRELOAD_SOURCE
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
  const ids = [...code.matchAll(/require\s*\(\s*["']([^"']+)["']\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(ids, ["electron"]);
});

test("sandboxed preload exposes xvtDesktop and installs the passkey block in world 0", async () => {
  const worlds = [];
  const ipc = [];
  const listeners = [];
  const { window, logs } = loadPreload({
    webFrame: {
      executeJavaScriptInIsolatedWorld(worldId, scripts) {
        worlds.push({ worldId, code: scripts[0] && scripts[0].code });
      }
    },
    ipcRenderer: {
      invoke(channel, payload) {
        ipc.push([channel, payload]);
        return Promise.resolve(payload);
      },
      on(channel, listener) { listeners.push({ channel, listener }); }
    }
  });
  assert.equal(logs.length, 0);
  assert.equal(worlds.length, 1);
  assert.equal(worlds[0].worldId, 0);
  assert.equal(worlds[0].code, PAGE_BLOCKER_SOURCE);
  assert.equal(window.xvtDesktop.appVersion, "");
  assert.equal(typeof window.xvtDesktop.storageGet, "function");
  assert.equal(typeof window.xvtDesktop.storageSet, "function");
  assert.equal(typeof window.xvtDesktop.subscribeStorage, "function");
  assert.equal(typeof window.xvtDesktop.openExternalWindow, "function");
  assert.equal(typeof window.xvtDesktop.openOnXWindow, "function");
  assert.equal(typeof window.xvtDesktop.listPlugins, "function");
  assert.equal(typeof window.xvtDesktop.installPlugin, "function");
  assert.equal(typeof window.xvtDesktop.setPluginEnabled, "function");
  assert.equal(typeof window.xvtDesktop.removePlugin, "function");
  assert.equal(typeof window.xvtDesktop.openPluginsFolder, "function");
  assert.equal(typeof window.xvtDesktop.runPluginAction, "function");
  assert.equal(typeof window.xvtDesktop.showItemInFolder, "function");
  assert.deepEqual(await window.xvtDesktop.storageGet({ xvtEnabled: true }), { xvtEnabled: true });
  await window.xvtDesktop.storageSet({ xvtEnabled: false });
  let seen = null;
  window.xvtDesktop.subscribeStorage((changes) => { seen = changes; });
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].channel, "xvt-storage-changed");
  listeners[0].listener({}, { xvtEnabled: { newValue: false } });
  assert.deepEqual(seen, { xvtEnabled: { newValue: false } });
  assert.deepEqual(ipc.map((row) => row[0]), ["xvt-storage-get", "xvt-storage-set"]);

  const calls = [];
  const page = {
    navigator: {
      credentials: {
        get(options) {
          calls.push(["get", options]);
          return Promise.resolve("password-ok");
        },
        create(options) {
          calls.push(["create", options]);
          return Promise.resolve("created");
        }
      }
    },
    PublicKeyCredential: {
      isConditionalMediationAvailable: () => Promise.resolve(true),
      isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true)
    },
    DOMException,
    Promise,
    Object,
    document: { addEventListener() {} }
  };
  page.window = page;
  vm.runInNewContext(worlds[0].code, page);
  await assert.rejects(
    page.navigator.credentials.get({ publicKey: { challenge: "x" }, mediation: "conditional" }),
    (err) => err.name === "NotSupportedError"
  );
  assert.equal(await page.navigator.credentials.get({ password: true }), "password-ok");
  assert.deepEqual(calls, [["get", { password: true }]]);
  assert.equal(await page.PublicKeyCredential.isConditionalMediationAvailable(), false);
});

test("a throwing passkey block still exposes xvtDesktop", () => {
  const { window, logs } = loadPreload({
    webFrame: {
      executeJavaScriptInIsolatedWorld() {
        throw new Error("world 0 rejected");
      }
    },
    ipcRenderer: {
      invoke() { return Promise.resolve(null); },
      on() {}
    }
  });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /passkey block/);
  assert.match(logs[0], /world 0 rejected/);
  assert.equal(typeof window.xvtDesktop.storageGet, "function");
  assert.equal(typeof window.xvtDesktop.storageSet, "function");
  assert.equal(typeof window.xvtDesktop.subscribeStorage, "function");
});

test("the preload installs the GraphQL observer in world 0", () => {
  const worlds = [];
  loadPreload({
    webFrame: {
      executeJavaScriptInIsolatedWorld(worldId, scripts) {
        worlds.push({ worldId, codes: scripts.map((script) => script.code) });
      }
    },
    ipcRenderer: {
      sendSync() {
        return { cover: false, source: "", observer: "window.__xvtGraphqlObserverInstalled = true;", version: "1.8.19" };
      },
      invoke() { return Promise.resolve(null); },
      on() {}
    }
  });
  assert.equal(worlds.length, 1);
  assert.equal(worlds[0].worldId, 0);
  assert.equal(worlds[0].codes.some((code) => code.includes("__xvtGraphqlObserverInstalled")), true);
});

test("the preload keeps the desktop shell version from the bootstrap", () => {
  const { window, logs } = loadPreload({
    webFrame: { executeJavaScriptInIsolatedWorld() {} },
    ipcRenderer: {
      sendSync(channel) {
        assert.equal(channel, "xvt-preload-bootstrap");
        return { cover: false, source: "", version: "1.6.2" };
      },
      invoke() { return Promise.resolve(null); },
      on() {}
    }
  });
  assert.equal(logs.length, 0);
  assert.equal(window.xvtDesktop.appVersion, "1.6.2");
});

test("a missing webFrame still exposes xvtDesktop", () => {
  const { window, logs } = loadPreload({
    ipcRenderer: {
      invoke() { return Promise.resolve(null); },
      on() {}
    }
  });
  assert.equal(logs.length, 0);
  assert.equal(typeof window.xvtDesktop.storageGet, "function");
});

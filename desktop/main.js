const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  shell
} = require("electron");
const fs = require("fs");
const path = require("path");

const { attachGuards, registerMain } = require("./lib/guards");
const { loadXvtExtension } = require("./lib/extension-loader");
const { ensureContentScript, cancelEnsure, hasOverlay, REMOVE_GRID_SCRIPT } = require("./lib/inject");
const { buildMenu } = require("./lib/menu");
const { checkForUpdate, downloadToFile, safeDownloadName } = require("./lib/updater");
const { videoDownloadUrl, videoSaveName, downloadVideoFile } = require("./lib/video-download");
const { safeExternalWindowUrl, externalWindowOptions } = require("./lib/external-window");
const { HOME_URL, TIP_URL, GITHUB_URL, isContentScriptUrl, shouldInjectContent, shouldShowGrid, hasXSession, composerIsOpen, composerWasSent, composerWindowPlan, nativeSurfaceUrl } = require("./lib/navigation");
const { applyWebAuthnBlock } = require("./lib/webauthn");
const { XvtStore } = require("./lib/storage");
const { createPluginHost } = require("./lib/plugins");
const { getExtensionRoot, getWindowIcon } = require("./paths");

const isSmoke = process.argv.includes("--smoke");
const APP_TITLE = "X Video Tube";
const BACKGROUND = "#0f0f0f";

// Before ready, so X's login cannot open the Windows Security passkey dialog.
applyWebAuthnBlock(app.commandLine);

if (isSmoke) {
  const os = require("os");
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "xvt-smoke-")));
  const runner = path.join(__dirname, "scripts", "smoke-runner.js");
  if (fs.existsSync(runner)) require(runner).install();
} else {
  app.setPath("userData", path.join(app.getPath("appData"), "x-video-tube"));
}

app.setName(APP_TITLE);
nativeTheme.themeSource = "dark";

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  boot();
}

let mainWindow = null;
let extensionRoot = "";
let loggedExtension = false;
let loggedFallback = false;
let sessionReady = false;
let appCoverSource = "";
let pageGraphqlSource = "";
const store = { current: null };
let pluginHost = null;

function readAppCoverSource(root) {
  try {
    return fs.readFileSync(path.join(root, "app-cover.js"), "utf8");
  } catch (err) {
    console.error("X Video Tube: could not read app-cover.js:", err && err.message ? err.message : err);
    return "";
  }
}

function readPageGraphqlSource(root) {
  try {
    return fs.readFileSync(path.join(root, "page-graphql.js"), "utf8");
  } catch (err) {
    console.error("X Video Tube: could not read page-graphql.js:", err && err.message ? err.message : err);
    return "";
  }
}

function boot() {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on("web-contents-created", (_event, contents) => {
    attachGuards(contents, guardDeps());
    contents.on("did-start-loading", () => cancelEnsure(contents));
    const onPage = () => scheduleGridSync(contents);
    contents.on("dom-ready", onPage);
    contents.on("did-navigate", onPage);
    contents.on("did-navigate-in-page", onPage);
    contents.on("console-message", (_event, _level, message) => {
      const text = String(message || "");
      if (text.includes("[MXDBG]")) console.log(text.startsWith("[MXDBG]") ? text : "[MXDBG] " + text);
    });
    contents.on("did-finish-load", () => {
      if (typeof contents.getType === "function" && contents.getType() !== "window") return;
      const url = contents.getURL() || "";
      if (!url.startsWith("http")) return;
      contents.insertCSS("html, body { background-color: #0f0f0f; }").catch(() => {});
      onPage();
    });
  });

  app.whenReady().then(start).catch((err) => {
    console.error(err);
    app.exit(1);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow().loadURL(HOME_URL);
  });
}

async function start() {
  extensionRoot = getExtensionRoot(app.isPackaged);
  for (const file of ["manifest.json", "app-cover.js", "page-graphql.js", "content.js", "content.css"]) {
    if (!fs.existsSync(path.join(extensionRoot, file))) {
      dialog.showErrorBox(APP_TITLE, `Missing extension file ${file} in ${extensionRoot}`);
      app.quit();
      return;
    }
  }

  appCoverSource = readAppCoverSource(extensionRoot);
  pageGraphqlSource = readPageGraphqlSource(extensionRoot);
  try {
    sessionReady = hasXSession(await readSessionCookies(session.defaultSession));
  } catch {
    sessionReady = false;
  }
  session.defaultSession.cookies.on("changed", () => {
    readSessionCookies(session.defaultSession).then((cookies) => {
      sessionReady = hasXSession(cookies);
    }).catch(() => {});
  });
  // Synchronous: preload asks this before the page paints. The cached session
  // flag is updated from the cookie jar above, not from this handler.
  ipcMain.on("xvt-preload-bootstrap", (event, url) => {
    const href = String(url || "");
    const xPage = /^https:\/\/(?:x|twitter)\.com(?:\/|$)/i.test(href);
    event.returnValue = {
      cover: sessionReady && shouldInjectContent(href),
      source: appCoverSource,
      observer: xPage ? pageGraphqlSource : "",
      version: app.getVersion()
    };
  });

  ipcMain.handle("xvt-open-composer", (event) => {
    openComposerWindow(BrowserWindow.fromWebContents(event.sender));
    return true;
  });

  ipcMain.handle("xvt-open-external-window", (event, url) => {
    return openExternalWindow(url, BrowserWindow.fromWebContents(event.sender));
  });

  ipcMain.handle("xvt-open-on-x-window", (event, url) => {
    return openOnXWindow(url, BrowserWindow.fromWebContents(event.sender));
  });

  ipcMain.handle("xvt-save-video", async (event, payload) => {
    const url = videoDownloadUrl(payload && payload.url);
    const filename = videoSaveName(payload && payload.filename);
    if (!url) return { ok: false, error: "This video isn't available to download." };
    const win = BrowserWindow.fromWebContents(event.sender);
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Save video",
      defaultPath: path.join(app.getPath("downloads"), filename),
      filters: [{ name: "MP4 video", extensions: ["mp4"] }]
    });
    if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
    try {
      await downloadVideoFile(url, picked.filePath, {
        onProgress: (percent) => {
          if (!event.sender.isDestroyed()) event.sender.send("xvt-download-progress", { percent });
        }
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "Could not download this video." };
    }
    return { ok: true, path: picked.filePath };
  });

  store.current = new XvtStore(path.join(app.getPath("userData"), "xvt-fallback-storage.json"));
  ipcMain.handle("xvt-storage-get", (_event, defaults) => store.current.get(defaults));
  ipcMain.handle("xvt-storage-set", (_event, items) => {
    const changes = store.current.set(items);
    if (Object.keys(changes).length) {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("xvt-storage-changed", changes);
      }
    }
    return true;
  });

  pluginHost = createPluginHost({
    userData: app.getPath("userData"),
    downloads: app.getPath("downloads"),
    dialog,
    shell,
    BrowserWindow,
    getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getFocusedWindow())
  });
  ipcMain.handle("xvt-plugins-list", () => pluginHost.listPlugins());
  ipcMain.handle("xvt-plugins-install", () => pluginHost.installPlugin());
  ipcMain.handle("xvt-plugins-set-enabled", (_event, id, enabled) => pluginHost.setPluginEnabled(String(id || ""), !!enabled));
  ipcMain.handle("xvt-plugins-remove", (_event, id) => pluginHost.removePlugin(String(id || "")));
  ipcMain.handle("xvt-plugins-open-folder", () => pluginHost.openPluginsFolder());
  ipcMain.handle("xvt-plugins-run-action", (_event, pluginId, actionId, payload) => {
    return pluginHost.runPluginAction(String(pluginId || ""), String(actionId || ""), payload);
  });
  ipcMain.handle("xvt-plugins-show-item", (_event, filePath) => {
    const target = String(filePath || "");
    if (!target) return false;
    try {
      if (!fs.existsSync(target)) return false;
      shell.showItemInFolder(target);
      return true;
    } catch {
      return false;
    }
  });

  app.setAboutPanelOptions({
    applicationName: APP_TITLE,
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
    copyright: "MIT © 2026 Steve Luiting",
    website: GITHUB_URL,
    credits: "Give x.com a whole new look with Watch, Read, and Mosaic. Runs locally. No analytics."
  });

  useChromeUserAgent(session.defaultSession);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    const allow = new Set([
      "fullscreen",
      "pointerLock",
      "media",
      "clipboard-read",
      "clipboard-sanitized-write"
    ]);
    callback(allow.has(permission));
  });

  // chrome.commands is not implemented, so background.js throws and the MV3
  // service worker does not start. The loaded manifest keeps only the
  // document-start cover (shellManifest), so Video Mode itself is injected by
  // the shell after sign-in. Alt+V is handled inside content.js.
  // XVT_FORCE_FALLBACK skips loadExtension so the desktop shim can be tested
  // on its own.
  if (process.env.XVT_FORCE_FALLBACK === "1") {
    console.log("X Video Tube: loadExtension skipped (forced fallback).");
  } else {
    try {
      const loaded = await loadXvtExtension(session.defaultSession, extensionRoot);
      const manifest = loaded.ext && loaded.ext.manifest;
      const version = (manifest && manifest.version) || "";
      console.log(`X Video Tube: loaded extension ${version} (${loaded.attempt}) from ${loaded.dir}`);
    } catch (err) {
      console.error("X Video Tube: extension loader failed; pages will use the desktop content-script fallback.", err);
    }
  }

  buildMenu({
    home: () => openHome(),
    toggleVideoMode: () => toggleVideoMode(),
    back: () => go("back"),
    forward: () => go("forward"),
    reload: () => { const c = activeContents(); if (c) c.reload(); },
    fullscreen: () => toggleFullscreen(),
    help: () => openHelp(),
    tip: () => openExternal(TIP_URL),
    github: () => openExternal(GITHUB_URL),
    checkForUpdates: () => {
      runUpdateCheck({ interactive: true, parent: ensureMain() }).catch(() => {});
    }
  });

  const win = createMainWindow();
  if (typeof global.__xvtSmokeBeforeLoad === "function") {
    await global.__xvtSmokeBeforeLoad(session.defaultSession);
  }
  try {
    sessionReady = hasXSession(await readSessionCookies(session.defaultSession));
  } catch { /* keep the earlier read */ }
  await win.loadURL(HOME_URL);
  if (typeof global.__xvtSmokeAfterLoad === "function") {
    await global.__xvtSmokeAfterLoad(win);
  }
}

function useChromeUserAgent(ses) {
  const ua = ses.getUserAgent()
    .replace(/\sElectron\/\S+/g, "")
    .replace(/\sx-video-tube\/\S+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  ses.setUserAgent(ua);
  app.userAgentFallback = ua;
}

function webPreferences() {
  return {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false,
    backgroundThrottling: false
  };
}

function createMainWindow() {
  const state = loadWindowState();
  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 800,
    minHeight: 600,
    title: APP_TITLE,
    backgroundColor: BACKGROUND,
    show: false,
    autoHideMenuBar: false,
    icon: getWindowIcon(app.isPackaged),
    webPreferences: webPreferences()
  });
  mainWindow = win;
  registerMain(win.webContents);
  win.webContents.once("did-finish-load", () => scheduleSilentUpdateCheck(win));
  win.on("page-title-updated", (event) => {
    event.preventDefault();
    win.setTitle(APP_TITLE);
  });
  win.once("ready-to-show", () => {
    if (state.isMaximized) win.maximize();
    win.show();
  });
  win.on("close", () => saveWindowState(win));
  const saveLater = debounce(() => {
    if (!win.isDestroyed()) saveWindowState(win);
  }, 400);
  win.on("resize", saveLater);
  win.on("move", saveLater);
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.on("app-command", (event, cmd) => {
    if (cmd === "browser-backward" && win.webContents.canGoBack()) {
      event.preventDefault();
      win.webContents.goBack();
    } else if (cmd === "browser-forward" && win.webContents.canGoForward()) {
      event.preventDefault();
      win.webContents.goForward();
    }
  });
  return win;
}

function baseWindowOptions() {
  return {
    title: APP_TITLE,
    backgroundColor: BACKGROUND,
    icon: getWindowIcon(app.isPackaged),
    autoHideMenuBar: false,
    webPreferences: webPreferences()
  };
}

function guardDeps() {
  return {
    homeUrl: HOME_URL,
    getMainWindow: () => mainWindow,
    fromWebContents: (contents) => BrowserWindow.fromWebContents(contents),
    openExternal,
    authWindowOptions: () => ({
      ...baseWindowOptions(),
      width: 480,
      height: 720,
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      autoHideMenuBar: true
    }),
    pageWindowOptions: () => ({
      ...baseWindowOptions(),
      width: 1100,
      height: 800
    })
  };
}

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
    shell.openExternal(parsed.href);
  } catch (err) {
    console.error("X Video Tube: could not open external link:", err && err.message ? err.message : err);
  }
}

function openHome() {
  const win = ensureMain();
  win.loadURL(HOME_URL);
  win.focus();
}

function ensureMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return createMainWindow();
  return mainWindow;
}

function activeContents() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused.webContents;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow.webContents;
  return null;
}

function go(direction) {
  const contents = activeContents();
  if (!contents) return;
  if (direction === "back" && contents.canGoBack()) contents.goBack();
  if (direction === "forward" && contents.canGoForward()) contents.goForward();
}

function toggleFullscreen() {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (!win || win.isDestroyed()) return;
  win.setFullScreen(!win.isFullScreen());
}

const composerContents = new WeakSet();
const nativeSurfaceContents = new WeakSet();
let composerWindow = null;
let externalLinkWindow = null;

function markNativeSurfaceWindow(contents) {
  if (!contents || contents.isDestroyed()) return;
  nativeSurfaceContents.add(contents);
  const apply = () => {
    if (!contents || contents.isDestroyed()) return;
    contents.executeJavaScript('window.name = "xvt-open-on-x";', true).catch(() => {});
  };
  if (!contents.__xvtNativeSurfaceBound) {
    contents.__xvtNativeSurfaceBound = true;
    contents.on("dom-ready", apply);
  }
  apply();
}

function openExternalWindow(url, parent) {
  const href = safeExternalWindowUrl(url);
  if (!href) return false;
  if (externalLinkWindow && !externalLinkWindow.isDestroyed()) {
    externalLinkWindow.loadURL(href);
    if (externalLinkWindow.isMinimized()) externalLinkWindow.restore();
    externalLinkWindow.show();
    externalLinkWindow.focus();
    return true;
  }
  const win = new BrowserWindow({
    ...externalWindowOptions(session.defaultSession),
    icon: getWindowIcon(app.isPackaged),
    parent: undefined
  });
  const contents = win.webContents;
  const keepHttp = (event, next) => {
    if (!safeExternalWindowUrl(next) && next !== "about:blank") event.preventDefault();
  };
  contents.on("will-navigate", keepHttp);
  contents.on("will-redirect", keepHttp);
  contents.setWindowOpenHandler(({ url }) => {
    if (!safeExternalWindowUrl(url) && url !== "about:blank") return { action: "deny" };
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        ...externalWindowOptions(session.defaultSession),
        icon: getWindowIcon(app.isPackaged)
      }
    };
  });
  win.on("page-title-updated", (event, title) => {
    event.preventDefault();
    const next = String(title || "").trim();
    win.setTitle(next || "Full link");
  });
  win.on("closed", () => {
    if (externalLinkWindow === win) externalLinkWindow = null;
  });
  externalLinkWindow = win;
  win.loadURL(href);
  return true;
}

function openOnXWindow(url, parent) {
  const href = nativeSurfaceUrl(safeExternalWindowUrl(url));
  if (!href) return false;
  const owner = parent && !parent.isDestroyed() ? parent : mainWindow;
  const bounds = owner && !owner.isDestroyed() ? owner.getBounds() : null;
  const width = Math.max(640, Math.min(1100, ((bounds && bounds.width) || 1100) - 48));
  const height = Math.max(480, Math.min(860, ((bounds && bounds.height) || 800) - 48));
  if (externalLinkWindow && !externalLinkWindow.isDestroyed()) {
    markNativeSurfaceWindow(externalLinkWindow.webContents);
    externalLinkWindow.setSize(width, height);
    externalLinkWindow.loadURL(href);
    if (externalLinkWindow.isMinimized()) externalLinkWindow.restore();
    externalLinkWindow.show();
    externalLinkWindow.focus();
    return true;
  }
  const win = new BrowserWindow({
    ...externalWindowOptions(session.defaultSession),
    width,
    height,
    title: "Open on X",
    parent: owner && !owner.isDestroyed() ? owner : undefined,
    modal: false,
    autoHideMenuBar: true,
    icon: getWindowIcon(app.isPackaged)
  });
  const contents = win.webContents;
  markNativeSurfaceWindow(contents);
  const keepHttp = (event, next) => {
    if (!safeExternalWindowUrl(next) && next !== "about:blank") event.preventDefault();
  };
  contents.on("will-navigate", keepHttp);
  contents.on("will-redirect", keepHttp);
  win.on("page-title-updated", (event, title) => {
    event.preventDefault();
    const next = String(title || "").trim();
    win.setTitle(next || "Open on X");
  });
  win.on("closed", () => {
    if (externalLinkWindow === win) externalLinkWindow = null;
  });
  externalLinkWindow = win;
  win.loadURL(href);
  return true;
}

function openComposerWindow(parent) {
  if (composerWindow && !composerWindow.isDestroyed()) {
    composerWindow.focus();
    return;
  }
  const owner = mainWindow && !mainWindow.isDestroyed()
    ? mainWindow
    : (parent && !parent.isDestroyed() ? parent : null);
  const plan = composerWindowPlan(owner ? owner.getBounds() : null);
  const win = new BrowserWindow({
    parent: owner || undefined,
    modal: !!owner && plan.modal,
    width: plan.width,
    height: plan.height,
    x: plan.x,
    y: plan.y,
    title: plan.title,
    skipTaskbar: plan.skipTaskbar,
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    webPreferences: webPreferences()
  });
  win.setMenu(null);
  win.on("page-title-updated", (event) => event.preventDefault());
  composerWindow = win;
  composerContents.add(win.webContents);
  let sawCompose = false;
  const note = (_event, url) => {
    if (composerIsOpen(url)) sawCompose = true;
    else if (composerWasSent(url, sawCompose) && !win.isDestroyed()) win.close();
  };
  win.webContents.on("did-navigate", note);
  win.webContents.on("did-navigate-in-page", note);
  if (owner) {
    const closeWithOwner = () => {
      if (!win.isDestroyed()) win.close();
    };
    owner.once("closed", closeWithOwner);
    win.on("closed", () => owner.removeListener("closed", closeWithOwner));
  }
  win.on("closed", () => {
    if (composerWindow === win) composerWindow = null;
  });
  win.loadURL("https://x.com/compose/post");
}

let toggleBusy = false;
async function toggleVideoMode() {
  if (toggleBusy) return;
  toggleBusy = true;
  try {
    const win = contentWindow();
    if (win) {
      const contents = win.webContents;
      const url = contents.getURL() || "";
      let cookies = [];
      try {
        cookies = await readSessionCookies(contents.session);
      } catch {
        cookies = [];
      }
      // The menu accelerator consumes Alt+V, then we synthesize the key content.js
      // listens for. Inject first when the session should already be showing the grid.
      if (shouldShowGrid(url, cookies) && !(await hasOverlay(contents))) {
        await ensureContentScript(contents, extensionRoot);
      }
    }
    await runInPage(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "v", code: "KeyV", altKey: true, bubbles: true, cancelable: true })); true`);
  } finally {
    setTimeout(() => { toggleBusy = false; }, 450);
  }
}

async function openHelp() {
  const opened = await runInPage(`(() => {
    const btn = document.querySelector(".xvt-help-btn");
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (opened) return;
  await dialog.showMessageBox({
    type: "info",
    title: "X Video Tube Help",
    message: "Open x.com to use Video Mode help.",
    detail: "Alt+V toggles Video Mode.\nEsc closes Help, then Comments, then leaves Watch Stage.\nShift+N and Shift+P play the next and previous video."
  });
}

function contentWindow() {
  const preferred = [BrowserWindow.getFocusedWindow(), mainWindow];
  for (const win of preferred) {
    if (!win || win.isDestroyed()) continue;
    if (!isContentScriptUrl(win.webContents.getURL() || "")) continue;
    return win;
  }
  return null;
}

async function runInPage(code) {
  const win = contentWindow();
  if (!win) return null;
  try {
    return await win.webContents.executeJavaScript(code, true);
  } catch (err) {
    console.error("X Video Tube:", err && err.message ? err.message : err);
    return null;
  }
}

const gridSyncGeneration = new WeakMap();
const gridReloadGuard = new WeakSet();

function scheduleGridSync(contents) {
  const generation = (gridSyncGeneration.get(contents) || 0) + 1;
  gridSyncGeneration.set(contents, generation);
  syncGrid(contents, generation);
  const timer = setTimeout(() => {
    if (gridSyncGeneration.get(contents) !== generation) return;
    syncGrid(contents, generation);
  }, 500);
  if (typeof timer.unref === "function") timer.unref();
}

async function readSessionCookies(ses) {
  const jar = ses || session.defaultSession;
  const lists = await Promise.all([
    jar.cookies.get({ url: "https://x.com" }),
    jar.cookies.get({ url: "https://twitter.com" })
  ]);
  return lists.flat();
}

async function syncGrid(contents, generation) {
  if (!contents || contents.isDestroyed()) return;
  if (composerContents.has(contents) || nativeSurfaceContents.has(contents)) return;
  if (typeof contents.getType === "function" && contents.getType() !== "window") return;
  const url = contents.getURL() || "";
  if (!url.startsWith("http")) return;
  let cookies = [];
  try {
    cookies = await readSessionCookies(contents.session);
  } catch {
    return;
  }
  if (gridSyncGeneration.get(contents) !== generation) return;
  if (contents.isDestroyed() || contents.getURL() !== url) return;
  if (shouldShowGrid(url, cookies)) {
    sessionReady = true;
    gridReloadGuard.delete(contents);
    if (await hasOverlay(contents)) return;
    if (contents.isDestroyed() || contents.getURL() !== url) return;
    reportInject(contents, ensureContentScript(contents, extensionRoot));
    return;
  }
  cancelEnsure(contents);
  if (!hasXSession(cookies)) sessionReady = false;
  let hadGrid = false;
  try {
    hadGrid = await contents.executeJavaScript(REMOVE_GRID_SCRIPT, true);
  } catch {
    hadGrid = false;
  }
  if (!hadGrid || contents.isDestroyed() || gridReloadGuard.has(contents)) return;
  if (!isContentScriptUrl(contents.getURL() || "")) return;
  // content.js would rebuild the grid on this document. Reload once so the
  // login screen comes back without it.
  gridReloadGuard.add(contents);
  contents.reload();
}

function reportInject(contents, promise) {
  promise.then((result) => {
    if (typeof global.__xvtOnInject === "function") {
      global.__xvtOnInject(contents.isDestroyed() ? "" : contents.getURL(), result);
    }
    if (result === "extension" && !loggedExtension) {
      loggedExtension = true;
      console.log("X Video Tube: content script is active (extension).");
    } else if (result === "fallback" && !loggedFallback) {
      loggedFallback = true;
      // Electron's MV3 loader did not inject content.js. chrome.commands is also
      // unimplemented; Alt+V still works because content.js listens for the key.
      console.log("X Video Tube: content script injected by the desktop shell (storage shim).");
    } else if (result === "failed") {
      console.error("X Video Tube: content script did not start on", contents.isDestroyed() ? "" : contents.getURL());
    }
  }).catch(() => {});
}

function stateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function loadWindowState() {
  const { screen } = require("electron");
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1440, area.width);
  const height = Math.min(900, area.height);
  const defaults = {
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    isMaximized: false
  };
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    const bounds = {
      x: Number(saved.x),
      y: Number(saved.y),
      width: Math.min(Math.max(Number(saved.width) || defaults.width, 800), 10000),
      height: Math.min(Math.max(Number(saved.height) || defaults.height, 600), 10000)
    };
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const visible = screen.getAllDisplays().some((display) => {
      const wa = display.workArea;
      return cx >= wa.x && cx <= wa.x + wa.width && cy >= wa.y && cy <= wa.y + wa.height;
    });
    if (!visible || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return defaults;
    return { ...bounds, isMaximized: !!saved.isMaximized };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    const state = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized: win.isMaximized()
    };
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state));
  } catch (err) {
    console.error("X Video Tube: could not save window state:", err && err.message ? err.message : err);
  }
}

let updateBusy = false;
let updateInteractive = false;
let didScheduleUpdateCheck = false;

function scheduleSilentUpdateCheck(win) {
  if (isSmoke || didScheduleUpdateCheck) return;
  didScheduleUpdateCheck = true;
  const timer = setTimeout(() => {
    runUpdateCheck({ interactive: false, parent: win }).catch(() => {});
  }, 1500);
  if (typeof timer.unref === "function") timer.unref();
}

async function runUpdateCheck({ interactive, parent }) {
  if (updateBusy) {
    if (interactive) updateInteractive = true;
    return;
  }
  updateBusy = true;
  updateInteractive = interactive;
  try {
    const result = await checkForUpdate({
      currentVersion: app.getVersion(),
      platform: process.platform,
      portable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
      userAgent: "X-Video-Tube/" + app.getVersion()
    });
    const asInteractive = updateInteractive;
    if (!asInteractive && result.status !== "update") return;
    await presentUpdateResult(result, asInteractive, parent);
  } catch {
    if (updateInteractive) await presentOffline(parent);
  } finally {
    updateBusy = false;
  }
}

async function presentUpdateResult(result, interactive, parent) {
  if (result.status === "failed") {
    if (interactive) await presentOffline(parent);
    return;
  }
  if (result.status === "current") {
    if (interactive) {
      await messageBox(parent, {
        type: "info",
        title: "Check for Updates",
        message: "You're up to date (v" + app.getVersion() + ")."
      });
    }
    return;
  }
  const update = result.update;
  const { response } = await messageBox(parent, {
    type: "info",
    buttons: ["Download & Open", "Open Release Page", "Later"],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: "Update available",
    message: "X Video Tube " + update.versionName + " is available.",
    detail: "You have " + app.getVersion() + "."
  });
  if (response === 1) openExternal(update.releasePageUrl);
  if (response === 0) await downloadAndOpenUpdate(update, parent);
}

function presentOffline(parent) {
  return messageBox(parent, {
    type: "error",
    title: "Check for Updates",
    message: "Couldn't check for updates.",
    detail: "You appear to be offline, or GitHub did not respond."
  });
}

async function downloadAndOpenUpdate(update, parent) {
  const filename = safeDownloadName(update.assetName);
  if (!filename) {
    await downloadFailed(parent);
    return;
  }
  const dest = path.join(installerDirectory(), filename);
  const win = parent && !parent.isDestroyed() ? parent : null;
  if (win) win.setProgressBar(0);
  try {
    await downloadToFile(update.downloadUrl, dest, {
      userAgent: "X-Video-Tube/" + app.getVersion(),
      onProgress: (received, total) => {
        if (!win || win.isDestroyed()) return;
        win.setProgressBar(total > 0 ? Math.min(received / total, 1) : 0);
      }
    });
    await revealOrOpen(dest);
  } catch {
    await downloadFailed(parent);
  } finally {
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
  }
}

function downloadFailed(parent) {
  return messageBox(parent, {
    type: "error",
    title: "Update available",
    message: "The download did not finish.",
    detail: "You can install it from the release page."
  });
}

function installerDirectory() {
  try {
    const downloads = app.getPath("downloads");
    fs.mkdirSync(downloads, { recursive: true });
    return downloads;
  } catch {
    const temp = app.getPath("temp");
    fs.mkdirSync(temp, { recursive: true });
    return temp;
  }
}

async function revealOrOpen(file) {
  const base = path.basename(file);
  if (base.endsWith(".AppImage")) {
    try {
      fs.chmodSync(file, 0o755);
    } catch {
      // The file manager can still show it if the mode cannot be changed.
    }
    shell.showItemInFolder(file);
    return;
  }
  if (/-portable\.exe$/i.test(base)) {
    shell.showItemInFolder(file);
    return;
  }
  const error = await shell.openPath(file);
  if (error) shell.showItemInFolder(file);
}

function messageBox(win, options) {
  if (win && !win.isDestroyed()) return dialog.showMessageBox(win, options);
  return dialog.showMessageBox(options);
}

function debounce(fn, ms) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

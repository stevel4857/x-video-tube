// Desktop-only local plugin host. Browser extensions and Android never load this.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { extractZip, MAX_ZIP_BYTES } = require("./zip");

const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTION_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SURFACES = new Set(["watch-player", "watch-card", "read-card", "mosaic-card"]);
const SETTINGS_FILE = "desktop-plugins.json";
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_PDF_HTML_BYTES = 12 * 1024 * 1024;

function pluginsRoot(userData) {
  return path.join(userData, "plugins");
}

function pluginDataRoot(userData) {
  return path.join(userData, "plugin-data");
}

function settingsPath(userData) {
  return path.join(userData, SETTINGS_FILE);
}

function isInside(parent, child) {
  const root = path.resolve(parent);
  const target = path.resolve(child);
  return target === root || target.startsWith(root + path.sep);
}

function readJson(file, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Missing or damaged files fall back to defaults.
  }
  return fallback;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

function loadEnabledMap(userData) {
  const saved = readJson(settingsPath(userData), {});
  const enabled = saved && saved.enabled && typeof saved.enabled === "object" && !Array.isArray(saved.enabled)
    ? saved.enabled
    : {};
  const out = {};
  for (const [id, value] of Object.entries(enabled)) {
    if (PLUGIN_ID_RE.test(id)) out[id] = value !== false;
  }
  return out;
}

function saveEnabledMap(userData, enabled) {
  writeJson(settingsPath(userData), { enabled });
}

function safeEntryPath(pluginDir, entry) {
  const rel = String(entry || "").trim();
  if (!rel || rel.includes("\0") || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return "";
  const parts = rel.replace(/\\/g, "/").split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return "";
  const resolved = path.resolve(pluginDir, rel);
  if (!isInside(pluginDir, resolved)) return "";
  return resolved;
}

function validateManifest(raw, pluginDir) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "manifest.json must be an object." };
  }
  const id = String(raw.id || "").trim();
  if (!PLUGIN_ID_RE.test(id) || id.length > 64) {
    return { ok: false, error: "Plugin id must be a short slug such as save-video." };
  }
  const name = String(raw.name || "").trim();
  if (!name || name.length > 80) return { ok: false, error: "Plugin name is required." };
  const version = String(raw.version || "").trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) return { ok: false, error: "Plugin version must look like 1.0.0." };
  const description = String(raw.description || "").trim();
  if (description.length > 280) return { ok: false, error: "Plugin description is too long." };
  const entry = String(raw.entry || "").trim();
  const entryPath = pluginDir ? safeEntryPath(pluginDir, entry) : (entry && !entry.includes("..") && !path.isAbsolute(entry) ? entry : "");
  if (!entry || !entryPath) return { ok: false, error: "Plugin entry must be a relative file inside the plugin folder." };
  if (pluginDir && !fs.existsSync(entryPath)) return { ok: false, error: "Plugin entry file is missing." };
  const actions = [];
  const seen = new Set();
  const list = Array.isArray(raw.actions) ? raw.actions : [];
  for (const action of list) {
    if (!action || typeof action !== "object") continue;
    const actionId = String(action.id || "").trim();
    const label = String(action.label || "").trim();
    const surface = String(action.surface || "").trim();
    const busyLabel = String(action.busyLabel || "").trim().slice(0, 40);
    if (!ACTION_ID_RE.test(actionId) || !label || !SURFACES.has(surface) || seen.has(actionId)) continue;
    seen.add(actionId);
    const next = { id: actionId, label: label.slice(0, 40), surface };
    if (busyLabel) next.busyLabel = busyLabel;
    actions.push(next);
  }
  return {
    ok: true,
    manifest: { id, name, version, description, entry, actions }
  };
}

function readManifest(pluginDir) {
  const file = path.join(pluginDir, "manifest.json");
  if (!fs.existsSync(file)) return { ok: false, error: "This folder is missing manifest.json." };
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
    return { ok: false, error: "manifest.json is missing or too large." };
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { ok: false, error: "manifest.json is not valid JSON." };
  }
  return validateManifest(raw, pluginDir);
}

function findPluginRoot(dir) {
  const direct = path.join(dir, "manifest.json");
  if (fs.existsSync(direct)) return dir;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== "__MACOSX");
  } catch {
    return "";
  }
  const matches = entries
    .map((entry) => path.join(dir, entry.name))
    .filter((folder) => fs.existsSync(path.join(folder, "manifest.json")));
  return matches.length === 1 ? matches[0] : "";
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === "." || entry.name === "..") continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function pdfOutputPath(outputPath) {
  const raw = String(outputPath || "").trim();
  if (!raw || raw.includes("\0") || !/\.pdf$/i.test(raw)) {
    throw new Error("PDF output path is invalid.");
  }
  return path.resolve(raw);
}

async function renderHtmlToPdfWithWindow(BrowserWindow, html, outputPath) {
  if (typeof BrowserWindow !== "function") throw new Error("PDF rendering needs MorphX Desktop.");
  const source = String(html || "");
  if (!source.trim()) throw new Error("PDF HTML is empty.");
  if (Buffer.byteLength(source, "utf8") > MAX_PDF_HTML_BYTES) {
    throw new Error("This post is too large to save as a PDF.");
  }
  const dest = pdfOutputPath(outputPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "morphx-pdf-"));
  const htmlPath = path.join(tmpDir, "post.html");
  fs.writeFileSync(htmlPath, source, "utf8");
  const win = new BrowserWindow({
    show: false,
    width: 816,
    height: 1056,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
      images: true
    }
  });
  try {
    await win.loadFile(htmlPath);
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: "Letter",
      margins: { marginType: "default" }
    });
    if (!pdf || !pdf.length) throw new Error("Could not render this PDF.");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, pdf);
    return dest;
  } finally {
    if (win && typeof win.isDestroyed === "function" && !win.isDestroyed()) win.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function publicPlugin(record) {
  return {
    id: record.id,
    name: record.name,
    version: record.version,
    description: record.description,
    enabled: record.enabled,
    actions: record.actions,
    dir: record.dir
  };
}

function createPluginHost(options) {
  const userData = options.userData;
  const downloads = options.downloads || path.join(userData, "downloads");
  const dialog = options.dialog || null;
  const shell = options.shell || null;
  const getWindow = typeof options.getWindow === "function" ? options.getWindow : () => null;
  const requireModule = options.requireModule || require;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const BrowserWindow = options.BrowserWindow || null;

  function ensurePluginsDir() {
    const dir = pluginsRoot(userData);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function pluginDir(id) {
    if (!PLUGIN_ID_RE.test(id)) return "";
    const dir = path.join(ensurePluginsDir(), id);
    if (!isInside(pluginsRoot(userData), dir)) return "";
    return dir;
  }

  function dataDir(id) {
    if (!PLUGIN_ID_RE.test(id)) return "";
    const dir = path.join(pluginDataRoot(userData), id);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function listInstalled() {
    const root = ensurePluginsDir();
    const enabledMap = loadEnabledMap(userData);
    const plugins = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !PLUGIN_ID_RE.test(entry.name)) continue;
      const dir = path.join(root, entry.name);
      const parsed = readManifest(dir);
      if (!parsed.ok || parsed.manifest.id !== entry.name) continue;
      plugins.push(publicPlugin({
        ...parsed.manifest,
        enabled: enabledMap[entry.name] !== false,
        dir
      }));
    }
    plugins.sort((a, b) => a.name.localeCompare(b.name));
    return plugins;
  }

  function setEnabled(id, enabled) {
    const dir = pluginDir(id);
    if (!dir || !fs.existsSync(dir)) return listInstalled();
    const map = loadEnabledMap(userData);
    map[id] = !!enabled;
    saveEnabledMap(userData, map);
    return listInstalled();
  }

  function removePlugin(id) {
    const dir = pluginDir(id);
    if (!dir) return listInstalled();
    if (fs.existsSync(dir) && isInside(pluginsRoot(userData), dir)) rmDir(dir);
    const map = loadEnabledMap(userData);
    delete map[id];
    saveEnabledMap(userData, map);
    return listInstalled();
  }

  function installFromDirectory(sourceDir) {
    const root = findPluginRoot(sourceDir);
    if (!root) throw new Error("Choose a plugin folder that contains manifest.json.");
    const parsed = readManifest(root);
    if (!parsed.ok) throw new Error(parsed.error);
    const dest = pluginDir(parsed.manifest.id);
    if (!dest) throw new Error("Plugin id is not allowed.");
    if (path.resolve(root) === path.resolve(dest)) {
      setEnabled(parsed.manifest.id, true);
      return listInstalled();
    }
    const staging = dest + ".installing";
    rmDir(staging);
    copyDir(root, staging);
    const staged = readManifest(staging);
    if (!staged.ok) {
      rmDir(staging);
      throw new Error(staged.error);
    }
    rmDir(dest);
    fs.renameSync(staging, dest);
    setEnabled(parsed.manifest.id, true);
    return listInstalled();
  }

  function installFromZip(zipPath) {
    const stat = fs.statSync(zipPath);
    if (!stat.isFile() || stat.size > MAX_ZIP_BYTES) throw new Error("Plugin zip is missing or too large.");
    const tmp = fs.mkdtempSync(path.join(userData, "plugin-zip-"));
    try {
      extractZip(fs.readFileSync(zipPath), tmp);
      return installFromDirectory(tmp);
    } finally {
      rmDir(tmp);
    }
  }

  function installFromPath(sourcePath) {
    const resolved = path.resolve(String(sourcePath || ""));
    if (!resolved || !fs.existsSync(resolved)) throw new Error("That plugin path does not exist.");
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) return installFromDirectory(resolved);
    if (stat.isFile() && /\.zip$/i.test(resolved)) return installFromZip(resolved);
    throw new Error("Choose a plugin folder or a .zip archive.");
  }

  async function installPlugin() {
    if (!dialog || typeof dialog.showOpenDialog !== "function") {
      throw new Error("Plugin install needs the Desktop file picker.");
    }
    const win = getWindow();
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Install Plugin",
      properties: ["openFile", "openDirectory"],
      filters: [{ name: "Plugin zip", extensions: ["zip"] }]
    });
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
      return { ok: false, cancelled: true, plugins: listInstalled() };
    }
    try {
      const plugins = installFromPath(picked.filePaths[0]);
      return { ok: true, plugins };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "Could not install that plugin.", plugins: listInstalled() };
    }
  }

  async function openPluginsFolder() {
    const dir = ensurePluginsDir();
    if (shell && typeof shell.openPath === "function") {
      const error = await shell.openPath(dir);
      return { ok: !error, dir, error: error || "" };
    }
    return { ok: true, dir };
  }

  function pluginSettingsFile(id) {
    return path.join(dataDir(id), "settings.json");
  }

  function makeContext(plugin) {
    const ctx = {
      pluginId: plugin.id,
      pluginDir: plugin.dir,
      downloadsDir: downloads,
      now,
      async pickFolder(opts = {}) {
        if (!dialog || typeof dialog.showOpenDialog !== "function") return "";
        const win = getWindow();
        const picked = await dialog.showOpenDialog(win || undefined, {
          title: opts.title || "Choose a folder",
          defaultPath: opts.defaultPath || downloads,
          properties: ["openDirectory", "createDirectory"]
        });
        if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths[0]) return "";
        return picked.filePaths[0];
      },
      showItemInFolder(filePath) {
        if (!filePath || !shell || typeof shell.showItemInFolder !== "function") return false;
        shell.showItemInFolder(filePath);
        return true;
      },
      openExternal(url) {
        try {
          const parsed = new URL(String(url || ""));
          if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
          if (shell && typeof shell.openExternal === "function") shell.openExternal(parsed.href);
          return true;
        } catch {
          return false;
        }
      },
      getPluginDataDir() {
        return dataDir(plugin.id);
      },
      getSettings() {
        return readJson(pluginSettingsFile(plugin.id), {});
      },
      saveSettings(next) {
        const current = readJson(pluginSettingsFile(plugin.id), {});
        const merged = { ...current, ...(next && typeof next === "object" && !Array.isArray(next) ? next : {}) };
        writeJson(pluginSettingsFile(plugin.id), merged);
        return merged;
      }
    };
    if (BrowserWindow || typeof options.renderHtmlToPdf === "function") {
      ctx.renderHtmlToPdf = async (html, outputPath) => {
        if (typeof options.renderHtmlToPdf === "function") {
          return options.renderHtmlToPdf(html, outputPath);
        }
        return renderHtmlToPdfWithWindow(BrowserWindow, html, outputPath);
      };
    }
    return ctx;
  }

  function sanitizeImages(value) {
    const list = Array.isArray(value) ? value : [];
    const out = [];
    const seen = new Set();
    for (const raw of list) {
      const url = String(raw || "").trim().slice(0, 500);
      if (!/^https:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
      if (out.length >= 8) break;
    }
    return out;
  }

  function sanitizePayload(payload) {
    const src = payload && typeof payload === "object" ? payload : {};
    return {
      postUrl: String(src.postUrl || "").slice(0, 500),
      title: String(src.title || "").slice(0, 280),
      author: String(src.author || "").slice(0, 80),
      mediaUrl: String(src.mediaUrl || "").slice(0, 1000),
      mode: String(src.mode || "").slice(0, 40),
      text: String(src.text || "").slice(0, 12000),
      authorName: String(src.authorName || "").slice(0, 80),
      timestamp: String(src.timestamp || "").slice(0, 80),
      images: sanitizeImages(src.images)
    };
  }

  async function runPluginAction(pluginId, actionId, payload) {
    const plugins = listInstalled();
    const plugin = plugins.find((item) => item.id === pluginId);
    if (!plugin) return { ok: false, message: "That plugin is not installed." };
    if (!plugin.enabled) return { ok: false, message: "That plugin is turned off." };
    const action = plugin.actions.find((item) => item.id === actionId);
    if (!action) return { ok: false, message: "That plugin action is not available." };
    const parsed = readManifest(plugin.dir);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    const entryPath = safeEntryPath(plugin.dir, parsed.manifest.entry);
    if (!entryPath || !fs.existsSync(entryPath)) {
      return { ok: false, message: "Plugin entry file is missing." };
    }
    try {
      const resolved = requireModule.resolve ? requireModule.resolve(entryPath) : entryPath;
      if (requireModule.cache) delete requireModule.cache[resolved];
      const mod = requireModule(entryPath);
      if (!mod || typeof mod.runAction !== "function") {
        return { ok: false, message: "This plugin does not export runAction()." };
      }
      const result = await mod.runAction(actionId, sanitizePayload(payload), makeContext(plugin));
      if (!result || typeof result !== "object") {
        return { ok: false, message: "The plugin did not return a result." };
      }
      return {
        ok: result.ok === true,
        message: String(result.message || (result.ok ? "Done." : "The plugin could not finish.")),
        filePath: result.filePath ? String(result.filePath) : ""
      };
    } catch (err) {
      return { ok: false, message: err && err.message ? err.message : "The plugin failed." };
    }
  }

  return {
    listPlugins: listInstalled,
    installPlugin,
    installFromPath,
    setPluginEnabled: setEnabled,
    removePlugin,
    openPluginsFolder,
    runPluginAction,
    pluginsRoot: () => pluginsRoot(userData),
    validateManifest,
    safeEntryPath
  };
}

module.exports = {
  createPluginHost,
  validateManifest,
  safeEntryPath,
  readManifest,
  findPluginRoot,
  PLUGIN_ID_RE,
  SURFACES,
  SETTINGS_FILE,
  renderHtmlToPdfWithWindow,
  pdfOutputPath
};

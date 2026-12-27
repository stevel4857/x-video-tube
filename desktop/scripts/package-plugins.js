// Zip standalone Desktop plugins with the in-repo ZIP writer. These archives
// are not bundled into the Electron app or the Chrome/Edge/Firefox/Android packages.
const fs = require("fs");
const path = require("path");
const { buildZip } = require("../lib/zip");

const desktop = path.join(__dirname, "..");
const repo = path.join(desktop, "..");
const PLUGIN_FILES = ["manifest.json", "index.js", "README.md"];
const PLUGIN_IDS = ["save-video", "save-pdf"];

function packagePlugin(id, options = {}) {
  const pluginId = String(id || "").trim();
  if (!PLUGIN_IDS.includes(pluginId)) throw new Error("Unknown plugin: " + pluginId);
  const pluginDir = options.pluginDir || path.join(repo, "plugins", pluginId);
  const outDir = options.outDir || path.join(desktop, "dist-plugins");
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8"));
  if (manifest.id !== pluginId || manifest.version !== "1.0.0") {
    throw new Error("Unexpected " + pluginId + " manifest.");
  }
  const zipName = "morphx-plugin-" + pluginId + "-" + manifest.version + ".zip";
  const zipPath = path.join(outDir, zipName);
  const files = PLUGIN_FILES.map((name) => ({
    name,
    data: fs.readFileSync(path.join(pluginDir, name))
  }));
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(zipPath, { force: true });
  fs.writeFileSync(zipPath, buildZip(files));
  return zipPath;
}

function packageSaveVideoPlugin(options = {}) {
  return packagePlugin("save-video", options);
}

function packageSavePdfPlugin(options = {}) {
  return packagePlugin("save-pdf", options);
}

function packageAllPlugins(options = {}) {
  return PLUGIN_IDS.map((id) => packagePlugin(id, options));
}

if (require.main === module) {
  try {
    for (const zipPath of packageAllPlugins()) console.log(zipPath);
  } catch (err) {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
}

module.exports = {
  packagePlugin,
  packageSaveVideoPlugin,
  packageSavePdfPlugin,
  packageAllPlugins,
  PLUGIN_FILES,
  PLUGIN_IDS
};

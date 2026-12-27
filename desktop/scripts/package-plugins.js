// Zip standalone Desktop plugins with the in-repo ZIP writer. These archives
// are not bundled into the Electron app or the Chrome/Edge/Firefox/Android packages.
const fs = require("fs");
const path = require("path");
const { buildZip } = require("../lib/zip");

const desktop = path.join(__dirname, "..");
const repo = path.join(desktop, "..");
const PLUGIN_FILES = ["manifest.json", "index.js", "README.md"];

function packageSaveVideoPlugin(options = {}) {
  const pluginDir = options.pluginDir || path.join(repo, "plugins", "save-video");
  const outDir = options.outDir || path.join(desktop, "dist-plugins");
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8"));
  if (manifest.id !== "save-video" || manifest.version !== "1.0.0") {
    throw new Error("Unexpected save-video manifest.");
  }
  const zipName = "morphx-plugin-save-video-" + manifest.version + ".zip";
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

if (require.main === module) {
  try {
    console.log(packageSaveVideoPlugin());
  } catch (err) {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
}

module.exports = { packageSaveVideoPlugin, PLUGIN_FILES };

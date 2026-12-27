// Zip standalone Desktop plugins. These archives are not bundled into the
// Electron app or the Chrome/Edge/Firefox/Android packages.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const desktop = path.join(__dirname, "..");
const repo = path.join(desktop, "..");
const pluginDir = path.join(repo, "plugins", "save-video");
const outDir = path.join(desktop, "dist-plugins");
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8"));
const zipName = "morphx-plugin-save-video-" + manifest.version + ".zip";
const zipPath = path.join(outDir, zipName);

if (manifest.id !== "save-video" || manifest.version !== "1.0.0") {
  console.error("Unexpected save-video manifest.");
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(zipPath, { force: true });
execFileSync("zip", ["-r", zipPath, "manifest.json", "index.js", "README.md"], {
  cwd: pluginDir,
  stdio: "inherit"
});
console.log(zipPath);

const fs = require("fs");
const os = require("os");
const path = require("path");
const { manifestsToTry } = require("./extension");

const RUNTIME_FILES = [
  "background.js",
  "content.js",
  "content.css",
  "popup.html",
  "popup.js",
  "popup.css"
];

function loadUnpacked(ses, dir) {
  if (ses.extensions && typeof ses.extensions.loadExtension === "function") {
    return ses.extensions.loadExtension(dir);
  }
  if (typeof ses.loadExtension === "function") return ses.loadExtension(dir);
  return Promise.reject(new Error("This Electron build cannot load unpacked extensions"));
}

function materialize(extensionRoot, manifest) {
  const dir = path.join(os.tmpdir(), "x-video-tube-extension");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const file of RUNTIME_FILES) {
    const src = path.join(extensionRoot, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, file));
  }
  const icons = path.join(extensionRoot, "icons");
  if (fs.existsSync(icons)) fs.cpSync(icons, path.join(dir, "icons"), { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return dir;
}

// Loads the repo (or packaged resources/extension) directory as an unpacked
// MV3 extension. The first attempt uses the files in place, so extension edits
// ship with the next page load. Later attempts only run if Electron rejects
// the manifest, and they write a throwaway copy outside the repo.
async function loadXvtExtension(ses, extensionRoot) {
  const manifestPath = path.join(extensionRoot, "manifest.json");
  const original = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const attempts = manifestsToTry(original);
  let lastError;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const dir = i === 0 ? extensionRoot : materialize(extensionRoot, attempt.manifest);
    try {
      const ext = await loadUnpacked(ses, dir);
      return { ext, dir, attempt: attempt.name };
    } catch (err) {
      lastError = err;
      const message = err && err.message ? err.message : String(err);
      console.error(`X Video Tube: extension load attempt "${attempt.name}" failed: ${message}`);
    }
  }
  throw lastError || new Error("Could not load the X Video Tube extension");
}

module.exports = { loadXvtExtension, loadUnpacked };

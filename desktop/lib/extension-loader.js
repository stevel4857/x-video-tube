const fs = require("fs");
const os = require("os");
const path = require("path");
const { manifestsToTry, shellManifest } = require("./extension");

const RUNTIME_FILES = [
  "app-cover.js",
  "page-graphql.js",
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

// Loads a throwaway copy of the extension. content_scripts are removed from
// that copy so Electron does not paint the grid over X's login page. The
// shell injects content.js from the repo after a signed-in session exists.
// Later attempts only run if Electron rejects the manifest.
async function loadXvtExtension(ses, extensionRoot) {
  const manifestPath = path.join(extensionRoot, "manifest.json");
  const original = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  // Always a temp copy. Loading the repo folder would register content.js
  // for every x.com URL, including the logged-out login screen.
  const attempts = manifestsToTry(shellManifest(original));
  let lastError;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const dir = materialize(extensionRoot, attempt.manifest);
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

module.exports = { loadXvtExtension, loadUnpacked, materialize, RUNTIME_FILES };

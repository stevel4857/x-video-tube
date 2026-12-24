// Build the Chrome/Edge and Firefox extension packages from the shared source.
// Outputs chrome-edge/ and firefox/ plus the zip files and the Firefox .xpi.
// Chrome/Edge and Firefox manifests inherit name, description, and version
// from the repo-root manifest.json. Firefox keeps gecko id
// x-video-tube@usemorphx.com. Does not publish.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const sharedFiles = [
  "app-cover.js",
  "background.js",
  "content.js",
  "content.css",
  "popup.html",
  "popup.js",
  "popup.css",
  "icons"
];

const chromeManifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(chromeManifest.version || "")) {
  console.error("Refusing to package: manifest.json version is " + chromeManifest.version);
  process.exit(1);
}

function unique(list) {
  const out = [];
  for (const item of list) {
    if (item && out.indexOf(item) === -1) out.push(item);
  }
  return out;
}

const firefoxManifest = Object.assign({}, chromeManifest, {
  // Firefox runs a background script. Chrome and Edge keep the service worker.
  background: { scripts: ["background.js"] },
  browser_specific_settings: {
    gecko: {
      id: "x-video-tube@usemorphx.com",
      strict_min_version: "142.0",
      data_collection_permissions: { required: ["none"] }
    },
    gecko_android: {
      strict_min_version: "142.0"
    }
  },
  host_permissions: unique([].concat(chromeManifest.host_permissions || [], [
    "https://x.com/*",
    "https://twitter.com/*"
  ]))
});

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyShared(dir) {
  for (const file of sharedFiles) {
    fs.cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
  }
}

function writePackage(dirName, manifest) {
  const dir = path.join(root, dirName);
  resetDir(dir);
  copyShared(dir);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return dir;
}

function zipPackage(dir, zipName) {
  const zipPath = path.join(root, zipName);
  fs.rmSync(zipPath, { force: true });
  execFileSync("zip", ["-r", zipPath, "manifest.json", ...sharedFiles], { cwd: dir, stdio: "inherit" });
  return zipPath;
}

const chromeDir = writePackage("chrome-edge", chromeManifest);
const firefoxDir = writePackage("firefox", firefoxManifest);
const version = chromeManifest.version;
const chromeZip = zipPackage(chromeDir, "x-video-tube-chrome-edge-" + version + ".zip");
const firefoxZip = zipPackage(firefoxDir, "x-video-tube-firefox-" + version + ".zip");
const firefoxXpi = path.join(root, "x-video-tube-firefox-" + version + ".xpi");
fs.rmSync(firefoxXpi, { force: true });
fs.copyFileSync(firefoxZip, firefoxXpi);
console.log(chromeZip);
console.log(firefoxZip);
console.log(firefoxXpi);

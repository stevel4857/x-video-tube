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
  "page-graphql.js",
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

function removeSection(text, startMarker, endMarker, replacement, includeEnd) {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start === -1 || end < start || text.indexOf(startMarker, start + 1) !== -1) {
    throw new Error("Could not locate Desktop-only section to remove: " + startMarker.trim());
  }
  return text.slice(0, start) + replacement + text.slice(end + (includeEnd ? endMarker.length : 0));
}

function copyShared(dir) {
  for (const file of sharedFiles) {
    fs.cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
  }
  // Browser extensions do not include the MorphX Desktop plugin interface.
  // Keep inert stubs so the shared UI can still call its optional hooks.
  const contentPath = path.join(dir, "content.js");
  const stubs = [
    "  function desktopPluginBridge() { return null; }",
    "  function pluginActionsFor() { return []; }",
    "  function pluginReadCardPayload() { return null; }",
    "  function pluginMosaicCardPayload() { return null; }",
    "  function pluginSurfaceButtons() { return []; }",
    "  function renderWatchPluginActions() {}",
    "  async function runDesktopPluginAction() {}",
    "  function buildPluginsModal() { return null; }",
    "  async function loadDesktopPlugins() {}",
    "  async function openPluginsModal() {}",
    "  function closePluginsModal() {}"
  ].join("\n");
  let content = removeSection(fs.readFileSync(contentPath, "utf8"),
    "  /* DESKTOP_PLUGINS_START */", "  /* DESKTOP_PLUGINS_END */", stubs, true);
  const desktopMenu = 'desktopPluginBridge() ? menuAction("Plugins", () => openPluginsModal()) : null,';
  if (!content.includes(desktopMenu)) throw new Error("Desktop plugin menu entry changed");
  content = content.replace(desktopMenu, "null,");
  fs.writeFileSync(contentPath, content);

  const cssPath = path.join(dir, "content.css");
  const css = removeSection(fs.readFileSync(cssPath, "utf8"),
    "/* Desktop plugins: only shown when the MorphX Desktop plugin bridge exists. */",
    "/* ======================= v1.5: Pinned Channels ======================= */", "", false);
  fs.writeFileSync(cssPath, css);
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

// Syntax-check the desktop shell, run unit tests, and confirm the extension
// manifest at the repo root is still MV3 1.8.20 with the MorphX store copy.
// The desktop package has its own version because desktop releases are tagged
// separately from the extension.
const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const desktop = path.join(__dirname, "..");
const repo = path.join(desktop, "..");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "build") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith(".js")) acc.push(full);
  }
  return acc;
}

for (const file of walk(desktop)) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) fail("Syntax check failed: " + file);
}
for (const pluginId of ["save-video", "save-pdf"]) {
  const pluginEntry = path.join(repo, "plugins", pluginId, "index.js");
  if (fs.existsSync(pluginEntry)) {
    const pluginCheck = spawnSync(process.execPath, ["--check", pluginEntry], { stdio: "inherit" });
    if (pluginCheck.status !== 0) fail("Syntax check failed: " + pluginEntry);
  }
}

const testFiles = fs.readdirSync(path.join(desktop, "lib"))
  .filter((name) => name.endsWith(".test.js"))
  .map((name) => path.join(desktop, "lib", name));
const tests = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...testFiles], {
  stdio: "inherit"
});
if (tests.status !== 0) fail("Unit tests failed");

const manifest = JSON.parse(fs.readFileSync(path.join(repo, "manifest.json"), "utf8"));
if (manifest.manifest_version !== 3) fail("manifest.json is not MV3");
if (manifest.version !== "1.8.20") fail("manifest.json version changed: " + manifest.version);
if (manifest.name !== "MorphX: Watch, Read & Mosaic Views for X") fail("manifest.json name changed: " + manifest.name);
if (manifest.description !== "Give x.com a whole new look with Watch (video grid), Read (clean threads), and Mosaic (photo wall). Free, open source.") fail("manifest.json description changed: " + manifest.description);
if (/YouTube|Pinterest|TikTok|Reddit/i.test(manifest.name + " " + manifest.description)) fail("manifest.json store copy uses a trademarked mode name");
if (manifest.homepage_url !== "https://usemorphx.com") fail("manifest.json homepage_url changed: " + manifest.homepage_url);
const scripts = manifest.content_scripts || [];
const coverScript = scripts.find((entry) => entry.js && entry.js[0] === "app-cover.js");
const observerScript = scripts.find((entry) => entry.js && entry.js[0] === "page-graphql.js");
const mainScript = scripts.find((entry) => entry.js && entry.js[0] === "content.js");
if (!coverScript || coverScript.run_at !== "document_start") fail("app cover must run at document_start");
if (!observerScript || observerScript.run_at !== "document_start" || observerScript.world !== "MAIN") fail("GraphQL observer must run in the MAIN world at document_start");
if (!mainScript || mainScript.run_at !== "document_idle") fail("content script entry changed");
if (!fs.existsSync(path.join(repo, "page-graphql.js"))) fail("missing page-graphql.js");
if (!mainScript.css || mainScript.css[0] !== "content.css") fail("content css entry changed");
if (!fs.existsSync(path.join(repo, "app-cover.js"))) fail("missing app-cover.js");
const perms = manifest.permissions || [];
if (perms.length !== 1 || perms[0] !== "storage") fail("manifest permissions changed");

const pkg = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8"));
if (pkg.version !== "1.8.20") fail("desktop/package.json version changed: " + pkg.version);

function sha(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

const iconFiles = ["icon16.png", "icon48.png", "icon128.png"].map((name) => path.join(repo, "icons", name));
const before = iconFiles.map(sha);
const icons = spawnSync(process.execPath, [path.join(__dirname, "generate-icons.js")], { stdio: "inherit" });
if (icons.status !== 0) fail("Icon generation failed");
const after = iconFiles.map(sha);
for (let i = 0; i < before.length; i++) {
  if (before[i] !== after[i]) fail("Icon generation modified " + iconFiles[i]);
}

const build = path.join(desktop, "build");
for (const file of ["icon.png", "icon.ico", "icon.icns"]) {
  if (!fs.existsSync(path.join(build, file))) fail("Missing " + file);
}
const ico = fs.readFileSync(path.join(build, "icon.ico"));
if (ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) fail("icon.ico header is invalid");
const icns = fs.readFileSync(path.join(build, "icon.icns"));
if (icns.toString("ascii", 0, 4) !== "icns") fail("icon.icns header is invalid");
if (!fs.existsSync(path.join(build, "icons", "512x512.png"))) fail("Missing 512x512 linux icon");

const runtime = ["manifest.json", "background.js", "content.js", "content.css", "popup.html", "popup.js", "popup.css", "page-graphql.js", "icons/icon128.png"];
for (const rel of runtime) {
  if (!fs.existsSync(path.join(repo, rel))) fail("Missing extension file " + rel);
}

const packager = fs.readFileSync(path.join(repo, "scripts", "package-extensions.js"), "utf8");
if (/plugins\/|save-video|save-pdf|yt-dlp|package-plugins/.test(packager)) {
  fail("package-extensions.js must stay free of Desktop plugin and downloader code");
}
const builderFiles = (pkg.build && pkg.build.files) || [];
const extra = (pkg.build && pkg.build.extraResources) || [];
if (JSON.stringify(builderFiles).includes("plugins") || JSON.stringify(extra).includes("plugins")) {
  fail("Electron builder must not bundle standalone plugins");
}
for (const rel of ["content.js", "content.css", "background.js", "popup.js", "popup.html", "app-cover.js", "page-graphql.js"]) {
  const text = fs.readFileSync(path.join(repo, rel), "utf8");
  if (/yt-dlp/.test(text)) fail(rel + " must stay free of downloader helper code");
}
const pluginBlockStart = fs.readFileSync(path.join(repo, "content.js"), "utf8").indexOf("/* DESKTOP_PLUGINS_START */");
const pluginBlockEnd = fs.readFileSync(path.join(repo, "content.js"), "utf8").indexOf("/* DESKTOP_PLUGINS_END */");
if (pluginBlockStart === -1 || pluginBlockEnd < pluginBlockStart) fail("Desktop plugin UI block missing");
const pluginUi = fs.readFileSync(path.join(repo, "content.js"), "utf8").slice(pluginBlockStart, pluginBlockEnd);
if (/YouTube|Pinterest|TikTok|Reddit/i.test(pluginUi)) fail("Desktop plugin UI uses a trademarked name");
if (!/desktopPluginBridge/.test(pluginUi)) fail("Desktop plugin UI must gate on the Desktop bridge");

console.log("Desktop check passed.");

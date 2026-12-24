// Confirms a `electron-builder --linux --dir` bundle contains the extension
// files unchanged and the shell code, and does not vendor node_modules.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const desktop = path.join(__dirname, "..");
const repo = path.join(desktop, "..");
const unpacked = path.join(desktop, "dist", "linux-unpacked");
const resources = path.join(unpacked, "resources");
const extension = path.join(resources, "extension");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function sha(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

if (!fs.existsSync(unpacked)) fail("Missing " + unpacked + " — run npm run pack:linux first");

const copies = [
  "manifest.json",
  "background.js",
  "content.js",
  "content.css",
  "popup.html",
  "popup.js",
  "popup.css",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png"
];
for (const rel of copies) {
  const packed = path.join(extension, rel);
  const source = path.join(repo, rel);
  if (!fs.existsSync(packed)) fail("Bundle missing " + rel);
  if (sha(packed) !== sha(source)) fail("Bundle drift for " + rel);
}
const manifest = JSON.parse(fs.readFileSync(path.join(extension, "manifest.json"), "utf8"));
if (manifest.manifest_version !== 3 || manifest.version !== "1.8.12") fail("Packed manifest is not MV3 1.8.12");
if (!fs.existsSync(path.join(resources, "icon.png"))) fail("Bundle missing resources/icon.png");

const asarPath = path.join(resources, "app.asar");
if (!fs.existsSync(asarPath)) fail("Missing app.asar");
let list;
try {
  list = require("@electron/asar").listPackage(asarPath);
} catch (err) {
  fail("Could not read app.asar: " + (err && err.message ? err.message : err));
}
const needed = ["main.js", "preload.js", "paths.js", "lib/navigation.js", "lib/inject.js", "package.json"];
const normalized = list.map((file) => file.replace(/^\/+/, ""));
for (const file of needed) {
  if (!normalized.includes(file)) fail("app.asar missing " + file);
}
if (normalized.some((file) => file.includes("node_modules") || file.endsWith(".test.js"))) {
  fail("app.asar contains tests or node_modules");
}
const exe = path.join(unpacked, "x-video-tube");
if (!fs.existsSync(exe)) fail("Missing unpacked executable x-video-tube");

console.log("Linux pack includes the extension and shell files with no drift.");

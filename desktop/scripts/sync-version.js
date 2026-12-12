// Desktop releases are versioned on their own (vX.Y.Z-desktop tags).
// The extension manifest stays the source of truth for the Chrome extension
// only, so this script no longer copies that version into package.json.
const fs = require("fs");
const path = require("path");

const manifestPath = path.join(__dirname, "..", "..", "manifest.json");
const pkgPath = path.join(__dirname, "..", "package.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) {
  console.error("desktop/package.json version is not a semantic version: " + pkg.version);
  process.exit(1);
}
console.log("desktop " + pkg.version + " (extension manifest " + manifest.version + ")");

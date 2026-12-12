// Keeps the desktop package version equal to the extension manifest.
const fs = require("fs");
const path = require("path");

const manifestPath = path.join(__dirname, "..", "..", "manifest.json");
const pkgPath = path.join(__dirname, "..", "package.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const pkgText = fs.readFileSync(pkgPath, "utf8");
const pkg = JSON.parse(pkgText);
if (pkg.version === manifest.version) {
  console.log("desktop version matches manifest " + manifest.version);
  process.exit(0);
}
const next = pkgText.replace(/"version":\s*"[^"]+"/, `"version": "${manifest.version}"`);
fs.writeFileSync(pkgPath, next);
console.log("Synced desktop version to " + manifest.version);

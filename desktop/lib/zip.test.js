const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { extractZip, buildZip, MAX_ENTRY_BYTES } = require("./zip");
const { packageSaveVideoPlugin, packageSavePdfPlugin, packageAllPlugins } = require("../scripts/package-plugins");

test("package-plugins writes a Node zip that extractZip can open", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-pack-plugins-"));
  const zipPath = packageSaveVideoPlugin({ outDir });
  assert.equal(path.basename(zipPath), "morphx-plugin-save-video-1.0.0.zip");
  assert.equal(fs.existsSync(zipPath), true);
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-pack-extract-"));
  extractZip(fs.readFileSync(zipPath), dest);
  const manifest = JSON.parse(fs.readFileSync(path.join(dest, "manifest.json"), "utf8"));
  assert.equal(manifest.id, "save-video");
  assert.equal(manifest.actions[0].busyLabel, "Saving…");
  assert.equal(fs.existsSync(path.join(dest, "index.js")), true);
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "package-plugins.js"), "utf8");
  assert.match(script, /buildZip/);
  assert.doesNotMatch(script, /execFileSync\(["']zip["']/);
  assert.doesNotMatch(script, /spawnSync\(["']zip["']/);
});

test("package-plugins writes both save-video and save-pdf zips", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-pack-both-"));
  const zips = packageAllPlugins({ outDir });
  assert.deepEqual(zips.map((file) => path.basename(file)).sort(), [
    "morphx-plugin-save-pdf-1.0.0.zip",
    "morphx-plugin-save-video-1.0.0.zip"
  ]);
  const pdfZip = packageSavePdfPlugin({ outDir });
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-pack-pdf-"));
  extractZip(fs.readFileSync(pdfZip), dest);
  const manifest = JSON.parse(fs.readFileSync(path.join(dest, "manifest.json"), "utf8"));
  assert.equal(manifest.id, "save-pdf");
  assert.equal(manifest.actions[0].surface, "read-card");
  assert.equal(manifest.actions[0].busyLabel, "Saving PDF…");
});

test("zip extraction enforces the per-file limit on actual decompressed bytes", () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "xvt-zip-limit-"));
  const oversized = Buffer.alloc(MAX_ENTRY_BYTES + 1, 7);
  const zip = buildZip([{ name: "too-big.bin", data: oversized }]);
  assert.throws(() => extractZip(zip, dest), /too large/);
  assert.equal(fs.existsSync(path.join(dest, "too-big.bin")), false);
});

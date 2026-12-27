const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const packager = fs.readFileSync(path.join(root, "scripts", "package-extensions.js"), "utf8");
const preload = fs.readFileSync(path.join(root, "desktop", "preload.js"), "utf8");
const main = fs.readFileSync(path.join(root, "desktop", "main.js"), "utf8");

test("plugin UI is gated on the Desktop bridge and lists the Plugins menu", () => {
  const start = content.indexOf("/* DESKTOP_PLUGINS_START */");
  const end = content.indexOf("/* DESKTOP_PLUGINS_END */");
  assert.ok(start !== -1 && end > start);
  const ui = content.slice(start, end);
  assert.match(content, /desktopPluginBridge\(\) \? menuAction\("Plugins"/);
  assert.match(ui, /function desktopPluginBridge\(/);
  assert.match(ui, /typeof desktop.listPlugins !== "function"/);
  assert.match(ui, /Install Plugin/);
  assert.match(ui, /Open Folder/);
  assert.match(ui, /No plugins installed yet/);
  assert.match(ui, /Open folder/);
  assert.match(css, /#xvt-plugins-modal/);
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf("#xvt-plugins-modal"), css.indexOf("#xvt-plugins-modal") + 1800), /YouTube|Pinterest|TikTok|Reddit/i);
});

test("plugin loader IPC stays on the Desktop preload bridge", () => {
  assert.match(preload, /listPlugins:/);
  assert.match(preload, /installPlugin:/);
  assert.match(preload, /runPluginAction:/);
  assert.match(main, /xvt-plugins-list/);
  assert.match(main, /createPluginHost/);
  assert.doesNotMatch(packager, /plugins\/|save-video|yt-dlp/);
});

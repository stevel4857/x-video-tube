const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createPluginHost, validateManifest, safeEntryPath } = require("./plugins");
const { extractZip, buildZip, safeJoin } = require("./zip");

const SAVE_VIDEO = path.join(__dirname, "..", "..", "plugins", "save-video");
const SAVE_PDF = path.join(__dirname, "..", "..", "plugins", "save-pdf");

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "xvt-plugins-"));
}

function writePlugin(dir, manifest, entrySource) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, manifest.entry || "index.js"), entrySource || "module.exports = { async runAction() { return { ok: true, message: 'ok' }; } };\n");
}

function sampleManifest(overrides = {}) {
  return {
    id: "demo-plugin",
    name: "Demo Plugin",
    version: "1.0.0",
    description: "A sample plugin.",
    entry: "index.js",
    actions: [{ id: "hello", label: "Hello", surface: "watch-player" }],
    ...overrides
  };
}

test("manifest validation accepts a slug id and rejects traversal entries", () => {
  const dir = tempRoot();
  writePlugin(dir, sampleManifest());
  const ok = validateManifest(sampleManifest(), dir);
  assert.equal(ok.ok, true);
  assert.equal(ok.manifest.id, "demo-plugin");
  assert.equal(validateManifest(sampleManifest({ id: "Save Video" }), dir).ok, false);
  assert.equal(validateManifest(sampleManifest({ id: "../evil" }), dir).ok, false);
  assert.equal(validateManifest(sampleManifest({ entry: "../outside.js" }), dir).ok, false);
  assert.equal(validateManifest(sampleManifest({ entry: "/tmp/index.js" }), dir).ok, false);
  assert.equal(safeEntryPath(dir, "index.js"), path.join(dir, "index.js"));
  assert.equal(safeEntryPath(dir, "../index.js"), "");
});

test("install, enable, disable, and remove persist in Desktop settings", () => {
  const userData = tempRoot();
  const source = path.join(userData, "src-plugin");
  writePlugin(source, sampleManifest());
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  const installed = host.installFromPath(source);
  assert.equal(installed.length, 1);
  assert.equal(installed[0].id, "demo-plugin");
  assert.equal(installed[0].enabled, true);
  assert.equal(fs.existsSync(path.join(userData, "plugins", "demo-plugin", "manifest.json")), true);
  const disabled = host.setPluginEnabled("demo-plugin", false);
  assert.equal(disabled[0].enabled, false);
  const again = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  assert.equal(again.listPlugins()[0].enabled, false);
  const enabled = again.setPluginEnabled("demo-plugin", true);
  assert.equal(enabled[0].enabled, true);
  const removed = again.removePlugin("demo-plugin");
  assert.deepEqual(removed, []);
  assert.equal(fs.existsSync(path.join(userData, "plugins", "demo-plugin")), false);
});

test("removePlugin cannot escape the plugins directory", () => {
  const userData = tempRoot();
  const host = createPluginHost({ userData });
  const outside = path.join(userData, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
  host.removePlugin("../outside");
  host.removePlugin("..");
  assert.equal(fs.existsSync(path.join(outside, "keep.txt")), true);
});

test("zip install extracts a plugin and zip-slip archives are rejected", () => {
  const userData = tempRoot();
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  const zipPath = path.join(userData, "demo-plugin.zip");
  fs.writeFileSync(zipPath, buildZip([
    { name: "demo-plugin/manifest.json", data: JSON.stringify(sampleManifest()) },
    { name: "demo-plugin/index.js", data: "module.exports = { async runAction() { return { ok: true, message: 'zip' }; } };\n" }
  ]));
  const installed = host.installFromPath(zipPath);
  assert.equal(installed[0].id, "demo-plugin");

  const slipDir = path.join(userData, "slip");
  fs.mkdirSync(slipDir);
  const slip = buildZip([{ name: "../evil.txt", data: "nope" }]);
  assert.throws(() => extractZip(slip, slipDir), /unsafe path/);
  assert.equal(fs.existsSync(path.join(userData, "evil.txt")), false);
  assert.throws(() => safeJoin(slipDir, "/tmp/abs.txt"), /unsafe path/);
});

test("runPluginAction loads the entry module and honors enable state", async () => {
  const userData = tempRoot();
  const source = path.join(userData, "src-plugin");
  writePlugin(source, sampleManifest(), `
    module.exports = {
      async runAction(actionId, payload, ctx) {
        ctx.saveSettings({ last: payload.title });
        return { ok: true, message: actionId + ":" + payload.title, filePath: ctx.getPluginDataDir() };
      }
    };
  `);
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  host.installFromPath(source);
  const result = await host.runPluginAction("demo-plugin", "hello", { title: "Clip", postUrl: "https://x.com/ada/status/1" });
  assert.equal(result.ok, true);
  assert.equal(result.message, "hello:Clip");
  host.setPluginEnabled("demo-plugin", false);
  const blocked = await host.runPluginAction("demo-plugin", "hello", { title: "Clip" });
  assert.equal(blocked.ok, false);
});

test("the Save Video plugin folder validates and installs", () => {
  const userData = tempRoot();
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  const installed = host.installFromPath(SAVE_VIDEO);
  assert.equal(installed[0].id, "save-video");
  assert.equal(installed[0].actions[0].surface, "watch-player");
  assert.equal(installed[0].actions[0].busyLabel, "Saving…");
  assert.equal(installed[0].name, "Save Video");
});

test("the Save to PDF plugin folder validates and installs", () => {
  const userData = tempRoot();
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  const installed = host.installFromPath(SAVE_PDF);
  assert.equal(installed[0].id, "save-pdf");
  assert.equal(installed[0].name, "Save to PDF");
  assert.equal(installed[0].actions[0].surface, "read-card");
  assert.equal(installed[0].actions[0].label, "Save PDF");
  assert.equal(installed[0].actions[0].busyLabel, "Saving PDF…");
});

test("plugin payloads keep Save Video fields and pass PDF post details", async () => {
  const userData = tempRoot();
  const source = path.join(userData, "src-plugin");
  writePlugin(source, sampleManifest(), `
    module.exports = {
      async runAction(actionId, payload) {
        return { ok: true, message: JSON.stringify(payload) };
      }
    };
  `);
  const host = createPluginHost({ userData, downloads: path.join(userData, "Downloads") });
  host.installFromPath(source);
  const result = await host.runPluginAction("demo-plugin", "hello", {
    postUrl: "https://x.com/ada/status/1",
    title: "Clip",
    author: "@ada",
    mediaUrl: "https://cdn.example/clip.mp4",
    mode: "read",
    text: "Full post text",
    authorName: "Ada Lovelace",
    timestamp: "2026-12-01T00:00:00.000Z",
    images: ["https://pbs.twimg.com/media/a.jpg", "javascript:alert(1)", "http://insecure.example/a.jpg"]
  });
  const payload = JSON.parse(result.message);
  assert.equal(payload.postUrl, "https://x.com/ada/status/1");
  assert.equal(payload.title, "Clip");
  assert.equal(payload.author, "@ada");
  assert.equal(payload.mediaUrl, "https://cdn.example/clip.mp4");
  assert.equal(payload.mode, "read");
  assert.equal(payload.text, "Full post text");
  assert.equal(payload.authorName, "Ada Lovelace");
  assert.equal(payload.timestamp, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(payload.images, ["https://pbs.twimg.com/media/a.jpg"]);
});

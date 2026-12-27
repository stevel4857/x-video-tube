const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  saveVideoFilename,
  isDirectMp4Url,
  findYtDlp,
  runAction,
  missingHelperMessage
} = require("../../plugins/save-video/index.js");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "xvt-save-video-"));
}

function mockCtx(dir, extras = {}) {
  const settings = { ...(extras.settings || {}) };
  return {
    pluginDir: extras.pluginDir || dir,
    downloadsDir: extras.downloadsDir || dir,
    now: () => 1700000000000,
    getSettings: () => settings,
    saveSettings: (next) => Object.assign(settings, next),
    pickFolder: async () => extras.picked || "",
    fetch: extras.fetch,
    execFile: extras.execFile,
    existsSync: extras.existsSync,
    pathEnv: extras.pathEnv == null ? "" : extras.pathEnv
  };
}

test("save-video filenames stay sanitized and unique", () => {
  assert.equal(saveVideoFilename("@ada", "First video", 1700000000000), "ada-First video-1700000000000.mp4");
  assert.equal(saveVideoFilename("a/b", "clip<>", 1), "ab-clip-1.mp4");
  assert.equal(saveVideoFilename("", "", 2), "video-clip-2.mp4");
  assert.equal(saveVideoFilename("..", "../secret", 3).includes(".."), false);
});

test("direct mp4 detection is https and path-based", () => {
  assert.equal(isDirectMp4Url("https://video.example/clip.mp4?tag=1"), true);
  assert.equal(isDirectMp4Url("http://video.example/clip.mp4"), false);
  assert.equal(isDirectMp4Url("https://video.example/clip.m3u8"), false);
  assert.equal(isDirectMp4Url("blob:https://x.com/1"), false);
});

test("direct mp4 downloads write the sanitized file", async () => {
  const dir = tempDir();
  const bytes = Buffer.from("fake-mp4");
  const ctx = mockCtx(dir, {
    fetch: async () => ({
      ok: true,
      headers: { get: () => String(bytes.length) },
      body: null,
      arrayBuffer: async () => bytes
    })
  });
  const result = await runAction("save-current-video", {
    author: "@ada",
    title: "First video",
    mediaUrl: "https://cdn.example/clip.mp4",
    postUrl: "https://x.com/ada/status/111",
    mode: "watch"
  }, ctx);
  assert.equal(result.ok, true);
  assert.equal(path.basename(result.filePath), "ada-First video-1700000000000.mp4");
  assert.equal(fs.readFileSync(result.filePath, "utf8"), "fake-mp4");
  assert.match(result.message, /^Saved /);
});

test("hls or post-only saves use yt-dlp through execFile", async () => {
  const dir = tempDir();
  const helper = path.join(dir, "yt-dlp");
  fs.writeFileSync(helper, "");
  let seen = null;
  const ctx = mockCtx(dir, {
    pathEnv: dir,
    existsSync: (file) => file === helper,
    execFile: (bin, args, _opts, cb) => {
      seen = { bin, args };
      fs.writeFileSync(args[args.indexOf("-o") + 1], "from-helper");
      cb(null);
    }
  });
  const result = await runAction("save-current-video", {
    author: "ada",
    title: "Stream",
    mediaUrl: "https://cdn.example/clip.m3u8",
    postUrl: "https://x.com/ada/status/111",
    mode: "watch"
  }, ctx);
  assert.equal(result.ok, true);
  assert.equal(seen.bin, helper);
  assert.equal(seen.args.includes("https://cdn.example/clip.m3u8"), true);
  assert.equal(fs.readFileSync(result.filePath, "utf8"), "from-helper");
});

test("missing helper returns a friendly fallback message", async () => {
  const dir = tempDir();
  const ctx = mockCtx(dir, { pathEnv: "", existsSync: () => false });
  const result = await runAction("save-current-video", {
    author: "ada",
    title: "Stream",
    mediaUrl: "",
    postUrl: "https://x.com/ada/status/111",
    mode: "watch"
  }, ctx);
  assert.equal(result.ok, false);
  assert.equal(result.message, missingHelperMessage());
  assert.match(result.message, /yt-dlp/);
});

test("findYtDlp prefers the plugin bin folder over PATH", () => {
  const dir = tempDir();
  const local = path.join(dir, "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local, "");
  const found = findYtDlp(dir, "/usr/bin", (file) => file === local);
  assert.equal(found, local);
});

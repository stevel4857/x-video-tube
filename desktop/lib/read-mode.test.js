const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadReadMode() {
  const marker = "/* READ_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* READ_MODE_END */");
  assert.ok(start !== -1 && end > start, "read mode policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { normalizeViewMode, viewModeLabel, preservePostText, mediaToggleLabel, mediaCounts, snapshotReadPost, canJoinReadThread, groupReadThreads, readSearchPlan, readSaveSnapshot, formatQuietCount, readMetricLine, SS_VIEW_MODE };"
  )();
}

const api = loadReadMode();

const textPost = {
  id: "111",
  url: "https://x.com/ada/status/111",
  handle: "@ada",
  name: "Ada Lovelace",
  text: "First line\nSecond line",
  timeText: "2h",
  replies: 3,
  reposts: 1,
  likes: 12
};

test("Watch is the default mode and Read remains a session choice", () => {
  assert.equal(api.normalizeViewMode(""), "watch");
  assert.equal(api.normalizeViewMode(null), "watch");
  assert.equal(api.normalizeViewMode("WATCH"), "watch");
  assert.equal(api.normalizeViewMode("grid"), "watch");
  assert.equal(api.normalizeViewMode("read"), "read");
  assert.equal(api.normalizeViewMode("READ"), "read");
  assert.equal(api.normalizeViewMode("mosaic"), "mosaic");
  assert.equal(api.viewModeLabel("read"), "Read");
  assert.equal(api.viewModeLabel("watch"), "Watch");
  assert.equal(api.viewModeLabel("mosaic"), "Mosaic");
  assert.equal(api.SS_VIEW_MODE, "xvt:viewMode");
});

test("Read mode keeps line breaks and drops only extra blank lines", () => {
  assert.equal(api.preservePostText("Hello\r\nworld\n\n\nAgain  "), "Hello\nworld\n\nAgain");
  assert.equal(api.preservePostText("  keep indent?"), "keep indent?");
  const snap = api.snapshotReadPost(textPost);
  assert.equal(snap.text, "First line\nSecond line");
  assert.equal(snap.longform, false);
});

test("media pills name photos and videos until the reader expands them", () => {
  assert.equal(api.mediaToggleLabel({ photos: 1, videos: 0 }, false), "Show photo");
  assert.equal(api.mediaToggleLabel({ photos: 2, videos: 0 }, false), "Show 2 photos");
  assert.equal(api.mediaToggleLabel({ photos: 0, videos: 1 }, false), "Show video");
  assert.equal(api.mediaToggleLabel({ photos: 2, videos: 1 }, false), "Show 2 photos and video");
  assert.equal(api.mediaToggleLabel({ photos: 1, videos: 0 }, true), "Hide photo");
  assert.equal(api.mediaToggleLabel({ photos: 0, videos: 0 }, false), "");
  assert.deepEqual(api.mediaCounts({ photos: ["https://pbs.twimg.com/media/a.jpg"], hasVideo: true }), { photos: 1, videos: 1 });
});

test("quote posts, long-form titles, and https photos survive a snapshot", () => {
  const snap = api.snapshotReadPost({
    id: "222",
    url: "https://x.com/ada/status/222",
    handle: "@ada",
    name: "Ada",
    title: "Notes on engines",
    text: "A longer article body.",
    photos: ["https://pbs.twimg.com/media/one.jpg", "javascript:alert(1)", "https://pbs.twimg.com/media/one.jpg"],
    quote: { name: "Grace", handle: "@grace", text: "Quoted line\nstill quoted" }
  });
  assert.equal(snap.longform, true);
  assert.equal(snap.title, "Notes on engines");
  assert.deepEqual(snap.photos, ["https://pbs.twimg.com/media/one.jpg"]);
  assert.equal(snap.quote.handle, "@grace");
  assert.equal(snap.quote.text, "Quoted line\nstill quoted");
});

test("consecutive replies from the same author group into a thread", () => {
  const first = Object.assign({}, textPost, { id: "1", conversationId: "1" });
  const second = Object.assign({}, textPost, { id: "2", conversationId: "1", text: "Continued" });
  const other = Object.assign({}, textPost, { id: "3", handle: "@grace", name: "Grace", conversationId: "" });
  const groups = api.groupReadThreads([first, second, other]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].kind, "thread");
  assert.deepEqual(groups[0].posts.map((p) => p.id), ["1", "2"]);
  assert.equal(groups[1].kind, "post");
  assert.equal(api.canJoinReadThread(first, other), false);
  assert.equal(api.canJoinReadThread(first, Object.assign({}, second, { replyToId: "1", conversationId: "" })), true);
});

test("Read search does not force a video-only filter", () => {
  assert.deepEqual(api.readSearchPlan(""), { kind: "home", handle: "", query: "" });
  assert.deepEqual(api.readSearchPlan("@ada"), { kind: "profile", handle: "ada", query: "" });
  assert.deepEqual(api.readSearchPlan("from:@ada"), { kind: "profile", handle: "ada", query: "" });
  assert.deepEqual(api.readSearchPlan("climate filter:native_video"), { kind: "search", handle: "", query: "climate" });
  assert.deepEqual(api.readSearchPlan("long reads"), { kind: "search", handle: "", query: "long reads" });
});

test("saving a Read post feeds the existing local library snapshot", () => {
  const saved = api.readSaveSnapshot(Object.assign({}, textPost, {
    photos: ["https://pbs.twimg.com/media/cover.jpg"]
  }));
  assert.equal(saved.id, "111");
  assert.equal(saved.caption, "First line\nSecond line");
  assert.equal(saved.poster, "https://pbs.twimg.com/media/cover.jpg");
  assert.equal(api.readMetricLine(textPost), "3 replies · 1 reposts · 12 likes");
  assert.equal(api.formatQuietCount(1500), "1.5K");
});

test("the overlay exposes Watch and Read and keeps Back to Normal X", () => {
  assert.match(content, /text: "Watch"/);
  assert.match(content, /text: "Read"/);
  assert.match(content, /text: "Mosaic"/);
  assert.match(content, /aria-label": "Watch, Read, or Mosaic"/);
  assert.match(content, /text: "Back to Normal X"/);
  assert.match(content, /function setViewMode\(/);
  assert.match(content, /function extractRead\(/);
  assert.match(content, /function renderReadList\(/);
  assert.match(content, /function submitReadSearch\(/);
  assert.match(content, /ssSet\(SS_VIEW_MODE, viewMode\)/);
  assert.match(content, /Show photo|mediaToggleLabel/);
  assert.match(css, /\.xvt-mode-switch/);
  assert.match(css, /\.xvt-read-list/);
  assert.match(css, /\.xvt-read-media-toggle/);
  assert.match(css, /width:\s*min\(42rem,\s*100%\)/);
  assert.match(mobile, /\.xvt-mode-btn/);
  assert.match(mobile, /\.xvt-read-list/);
});

test("Read mode feed text uses the app sans-serif stack", () => {
  const readCss = css.slice(css.indexOf("Read mode"));
  const sans = /font-family:\s*"Roboto",\s*"Segoe UI",\s*-apple-system,\s*BlinkMacSystemFont,\s*Arial,\s*sans-serif/;
  assert.match(css, /\.xvt-read-title\s*\{[^}]*font-family:\s*"Roboto"/);
  assert.match(css, /\.xvt-read-body,\s*\.xvt-read-quote-text\s*\{[^}]*font-family:\s*"Roboto"/);
  assert.match(css.match(/\.xvt-read-title\s*\{[^}]+\}/)[0], sans);
  assert.match(css.match(/\.xvt-read-body,\s*\.xvt-read-quote-text\s*\{[^}]+\}/)[0], sans);
  assert.match(css.match(/\.xvt-read-name\s*\{[^}]+\}/)[0], sans);
  assert.match(css.match(/\.xvt-read-meta\s*\{[^}]+\}/)[0], sans);
  assert.match(css.match(/\.xvt-read-metrics\s*\{[^}]+\}/)[0], sans);
  assert.doesNotMatch(readCss, /Georgia|Iowan Old Style|Palatino Linotype|Palatino/);
  assert.doesNotMatch(readCss, /,\s*serif\b/);
  assert.doesNotMatch(mobile, /Georgia|Iowan Old Style|Palatino/);
  assert.doesNotMatch(mobile, /,\s*serif\b/);
});

test("mode names and Read UI strings stay Watch, Read, and Mosaic", () => {
  const start = content.indexOf("/* READ_MODE_START */");
  const ui = content.slice(content.indexOf("xvt-mode-switch") - 400, content.indexOf("xvt-mode-switch") + 1200);
  const readUi = content.slice(content.indexOf("function buildReadArticle"), content.indexOf("function renderReadList"));
  for (const chunk of [ui, readUi, css.slice(css.indexOf("Read mode"))]) {
    assert.doesNotMatch(chunk, /YouTube|Pinterest|TikTok|Reddit/i);
  }
  assert.doesNotMatch(content.slice(start, content.indexOf("/* READ_MODE_END */")), /YouTube|Pinterest|TikTok|Reddit/i);
});

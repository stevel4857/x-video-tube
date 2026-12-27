const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadWatchLengthFilter() {
  const marker = "/* WATCH_LENGTH_FILTER_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* WATCH_LENGTH_FILTER_END */");
  assert.ok(start !== -1 && end > start, "watch length filter policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { WATCH_LENGTH_FILTERS, normalizeWatchLengthFilter, watchLengthFilterLabel, parseWatchDurationSeconds, watchItemDurationSeconds, watchLengthFilterMatches, filterWatchItemsByLength, watchLengthEmptyCopy };"
  )();
}

const api = loadWatchLengthFilter();

test("duration badges and metadata parse into seconds", () => {
  assert.equal(api.parseWatchDurationSeconds("0:45"), 45);
  assert.equal(api.parseWatchDurationSeconds("1:59"), 119);
  assert.equal(api.parseWatchDurationSeconds("2:00"), 120);
  assert.equal(api.parseWatchDurationSeconds("5:00"), 300);
  assert.equal(api.parseWatchDurationSeconds("20:00"), 1200);
  assert.equal(api.parseWatchDurationSeconds("1:05:30"), 3930);
  assert.equal(api.parseWatchDurationSeconds(" 5:00 "), 300);
  assert.equal(api.parseWatchDurationSeconds(45), 45);
  assert.equal(api.parseWatchDurationSeconds("45"), 45);
  assert.equal(api.parseWatchDurationSeconds("45s"), 45);
  assert.equal(api.parseWatchDurationSeconds("45000ms"), 45);
  assert.equal(api.parseWatchDurationSeconds({ duration_millis: 119000 }), 119);
  assert.equal(api.parseWatchDurationSeconds({ durationMs: 300000 }), 300);
  assert.equal(api.parseWatchDurationSeconds({ duration: "1:05:30" }), 3930);
  assert.equal(api.watchItemDurationSeconds({ duration: "0:45" }), 45);
  assert.equal(api.watchItemDurationSeconds({ duration: "", duration_millis: 1200000 }), 1200);
});

test("unknown or empty durations stay unknown", () => {
  assert.equal(api.parseWatchDurationSeconds(""), null);
  assert.equal(api.parseWatchDurationSeconds("   "), null);
  assert.equal(api.parseWatchDurationSeconds(null), null);
  assert.equal(api.parseWatchDurationSeconds(undefined), null);
  assert.equal(api.parseWatchDurationSeconds("Video"), null);
  assert.equal(api.parseWatchDurationSeconds("GIF"), null);
  assert.equal(api.parseWatchDurationSeconds("LIVE"), null);
  assert.equal(api.parseWatchDurationSeconds("soon"), null);
  assert.equal(api.parseWatchDurationSeconds(0), null);
  assert.equal(api.parseWatchDurationSeconds(-12), null);
  assert.equal(api.watchItemDurationSeconds({ duration: "" }), null);
  assert.equal(api.watchItemDurationSeconds({}), null);
});

test("length filters match all, short, long, and full", () => {
  const clips = [
    { id: "short", duration: "0:45" },
    { id: "almost-two", duration: "1:59" },
    { id: "two", duration: "2:00" },
    { id: "five", duration: "5:00" },
    { id: "full", duration: "20:00" },
    { id: "hour", duration: "1:05:30" },
    { id: "unknown", duration: "" },
    { id: "video-label", duration: "Video" }
  ];

  assert.equal(api.normalizeWatchLengthFilter(""), "all");
  assert.equal(api.normalizeWatchLengthFilter("SHORT"), "short");
  assert.equal(api.normalizeWatchLengthFilter("nope"), "all");
  assert.deepEqual(api.WATCH_LENGTH_FILTERS.map((row) => row.label), ["All", "Short <2m", "Long 5m+", "Full 20m+"]);

  assert.equal(api.watchLengthFilterMatches("0:45", "all"), true);
  assert.equal(api.watchLengthFilterMatches("", "all"), true);
  assert.equal(api.watchLengthFilterMatches("Video", "all"), true);
  assert.equal(api.watchLengthFilterMatches("0:45", "short"), true);
  assert.equal(api.watchLengthFilterMatches("1:59", "short"), true);
  assert.equal(api.watchLengthFilterMatches("2:00", "short"), false);
  assert.equal(api.watchLengthFilterMatches("5:00", "short"), false);
  assert.equal(api.watchLengthFilterMatches("", "short"), false);
  assert.equal(api.watchLengthFilterMatches("5:00", "long"), true);
  assert.equal(api.watchLengthFilterMatches("4:59", "long"), false);
  assert.equal(api.watchLengthFilterMatches("20:00", "long"), true);
  assert.equal(api.watchLengthFilterMatches("1:05:30", "long"), true);
  assert.equal(api.watchLengthFilterMatches("", "long"), false);
  assert.equal(api.watchLengthFilterMatches("20:00", "full"), true);
  assert.equal(api.watchLengthFilterMatches("19:59", "full"), false);
  assert.equal(api.watchLengthFilterMatches("1:05:30", "full"), true);
  assert.equal(api.watchLengthFilterMatches("5:00", "full"), false);
  assert.equal(api.watchLengthFilterMatches("", "full"), false);

  assert.deepEqual(api.filterWatchItemsByLength(clips, "all").map((row) => row.id), clips.map((row) => row.id));
  assert.deepEqual(api.filterWatchItemsByLength(clips, "short").map((row) => row.id), ["short", "almost-two"]);
  assert.deepEqual(api.filterWatchItemsByLength(clips, "long").map((row) => row.id), ["five", "full", "hour"]);
  assert.deepEqual(api.filterWatchItemsByLength(clips, "full").map((row) => row.id), ["full", "hour"]);
});

test("Watch length empty copy offers a reset path", () => {
  const copy = api.watchLengthEmptyCopy("full");
  assert.match(copy.title, /Full 20m\+/);
  assert.match(copy.sub, /Show all/);
  assert.match(copy.sub, /load more/i);
  assert.equal(api.watchLengthFilterLabel("short"), "Short <2m");
});

test("the Watch length filter is wired into Watch only and starts on All", () => {
  assert.match(content, /let watchLengthFilter = "all"/);
  assert.match(content, /function buildWatchLengthBar\(/);
  assert.match(content, /function setWatchLengthFilter\(/);
  assert.match(content, /function visibleWatchItems\(/);
  assert.match(content, /id: "xvt-watch-length"/);
  assert.match(content, /text: "Show all"/);
  assert.match(content, /text: "Load more videos"/);
  assert.match(content, /watchLengthBar.hidden = posts \|\| !!libraryOpen/);
  assert.match(content, /filterWatchItemsByLength\(channelLeadVideos, watchLengthFilter\)/);
  assert.match(css, /\.xvt-watch-length/);
  assert.match(css, /\.xvt-watch-length-btn\.xvt-on/);
  assert.match(css, /\.xvt-view-read \.xvt-watch-length/);
  assert.match(css, /\.xvt-view-mosaic \.xvt-watch-length/);
  assert.match(css, /\.xvt-view-library \.xvt-watch-length/);
  assert.match(css, /@media \(max-width: 599px\)/);
  assert.match(mobile, /\.xvt-watch-length-btn/);
  assert.match(mobile, /\.xvt-watch-length-group/);
  const ui = content.slice(content.indexOf("function buildWatchLengthBar"), content.indexOf("function setWatchLengthFilter"));
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(content.slice(content.indexOf("/* WATCH_LENGTH_FILTER_START */"), content.indexOf("/* WATCH_LENGTH_FILTER_END */")), /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf("Watch length filter"), css.indexOf("v1.1: featured hero row")), /YouTube|Pinterest|TikTok|Reddit/i);
});

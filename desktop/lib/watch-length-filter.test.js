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
    body + "\nreturn { WATCH_LENGTH_FILTERS, WATCH_LENGTH_LABELS, normalizeWatchLengthFilter, watchLengthFilterLabel, watchLengthFilterOn, watchLengthFilterVisible, parseDurationSeconds, itemDurationSeconds, itemMatchesWatchLength, filterItemsByWatchLength, watchLengthEmptyCopy };"
  )();
}

const api = loadWatchLengthFilter();

test("duration parsing covers clock badges, hour stamps, milliseconds, seconds, and unknown values", () => {
  assert.equal(api.parseDurationSeconds("0:45"), 45);
  assert.equal(api.parseDurationSeconds("1:59"), 119);
  assert.equal(api.parseDurationSeconds("2:00"), 120);
  assert.equal(api.parseDurationSeconds("5:00"), 300);
  assert.equal(api.parseDurationSeconds("20:00"), 1200);
  assert.equal(api.parseDurationSeconds("1:05:30"), 3930);
  assert.equal(api.parseDurationSeconds("65:30"), 3930);
  assert.equal(api.parseDurationSeconds(45), 45);
  assert.equal(api.parseDurationSeconds(45.4), 45.4);
  assert.equal(api.parseDurationSeconds("90"), 90);
  assert.equal(api.parseDurationSeconds(90000), 90);
  assert.equal(api.parseDurationSeconds({ duration_millis: 45000 }), 45);
  assert.equal(api.parseDurationSeconds({ durationMs: 300000 }), 300);
  assert.equal(api.parseDurationSeconds({ video_info: { duration_millis: 1200000 } }), 1200);
  assert.equal(api.itemDurationSeconds({ duration: "1:59" }), 119);
  assert.equal(api.itemDurationSeconds({ duration: "Video", durationMs: 119000 }), 119);
  assert.equal(api.parseDurationSeconds(""), null);
  assert.equal(api.parseDurationSeconds("   "), null);
  assert.equal(api.parseDurationSeconds(null), null);
  assert.equal(api.parseDurationSeconds(undefined), null);
  assert.equal(api.parseDurationSeconds("GIF"), null);
  assert.equal(api.parseDurationSeconds("Video"), null);
  assert.equal(api.parseDurationSeconds("LIVE"), null);
  assert.equal(api.parseDurationSeconds("soon"), null);
  assert.equal(api.itemDurationSeconds({ duration: "" }), null);
});

test("filter matching keeps All inclusive and applies Short, Long, and Full thresholds", () => {
  const unknown = { id: "u", duration: "" };
  const short = { id: "s", duration: "1:59" };
  const twoMin = { id: "t", duration: "2:00" };
  const long = { id: "l", duration: "5:00" };
  const almostLong = { id: "a", duration: "4:59" };
  const full = { id: "f", duration: "20:00" };
  const hour = { id: "h", duration: "1:05:30" };
  const rows = [unknown, short, twoMin, almostLong, long, full, hour];

  assert.equal(api.normalizeWatchLengthFilter(""), "all");
  assert.equal(api.normalizeWatchLengthFilter("SHORT"), "short");
  assert.equal(api.normalizeWatchLengthFilter("nope"), "all");
  assert.equal(api.watchLengthFilterOn("all"), false);
  assert.equal(api.watchLengthFilterOn("short"), true);
  assert.equal(api.watchLengthFilterLabel("full"), "Full 20m+");
  assert.deepEqual(api.WATCH_LENGTH_FILTERS, ["all", "short", "long", "full"]);

  assert.equal(api.itemMatchesWatchLength(unknown, "all"), true);
  assert.equal(api.itemMatchesWatchLength(short, "all"), true);
  assert.equal(api.itemMatchesWatchLength(unknown, "short"), false);
  assert.equal(api.itemMatchesWatchLength(short, "short"), true);
  assert.equal(api.itemMatchesWatchLength({ duration: "0:45" }, "short"), true);
  assert.equal(api.itemMatchesWatchLength(twoMin, "short"), false);
  assert.equal(api.itemMatchesWatchLength(almostLong, "long"), false);
  assert.equal(api.itemMatchesWatchLength(long, "long"), true);
  assert.equal(api.itemMatchesWatchLength(full, "long"), true);
  assert.equal(api.itemMatchesWatchLength(long, "full"), false);
  assert.equal(api.itemMatchesWatchLength(full, "full"), true);
  assert.equal(api.itemMatchesWatchLength(hour, "full"), true);
  assert.equal(api.itemMatchesWatchLength({ durationMs: 119000 }, "short"), true);
  assert.equal(api.itemMatchesWatchLength({ duration_millis: 1200000 }, "full"), true);

  assert.deepEqual(api.filterItemsByWatchLength(rows, "all").map((row) => row.id), ["u", "s", "t", "a", "l", "f", "h"]);
  assert.deepEqual(api.filterItemsByWatchLength(rows, "short").map((row) => row.id), ["s"]);
  assert.deepEqual(api.filterItemsByWatchLength(rows, "long").map((row) => row.id), ["l", "f", "h"]);
  assert.deepEqual(api.filterItemsByWatchLength(rows, "full").map((row) => row.id), ["f", "h"]);
});

test("the Watch length filter is Watch-only, defaults to All, and stays usable with Menus hidden", () => {
  assert.equal(api.watchLengthFilterVisible("watch", false), true);
  assert.equal(api.watchLengthFilterVisible("read", false), false);
  assert.equal(api.watchLengthFilterVisible("mosaic", false), false);
  assert.equal(api.watchLengthFilterVisible("watch", true), false);
  assert.match(content, /let watchLengthFilter = "all"/);
  assert.match(content, /id: "xvt-length-filter"/);
  assert.match(content, /text: watchLengthFilterLabel\(value\)/);
  assert.match(content, /function setWatchLengthFilter\(/);
  assert.match(content, /function watchVisibleFeedItems\(/);
  assert.match(content, /filterItemsByWatchLength\(visibleFeedItems\(list\), watchLengthFilter\)/);
  assert.match(content, /Show all lengths/);
  assert.match(content, /Load more videos/);
  assert.match(content, /chromeMenus, lengthFilterBar, readNavBar, gridWrap/);
  assert.match(css, /\.xvt-length-bar/);
  assert.match(css, /\.xvt-length-pill\.xvt-on/);
  assert.match(css, /#xvt-overlay\.xvt-view-read \.xvt-length-bar/);
  assert.match(css, /#xvt-overlay\.xvt-view-mosaic \.xvt-length-bar/);
  assert.match(css, /#xvt-overlay\.xvt-view-library \.xvt-length-bar/);
  assert.match(mobile, /\.xvt-length-pill/);
  const copy = api.watchLengthEmptyCopy("short");
  assert.match(copy.title, /Short/);
  assert.match(copy.sub, /Show all lengths/);
  const ui = content.slice(content.indexOf("/* WATCH_LENGTH_FILTER_START */"), content.indexOf("/* WATCH_LENGTH_FILTER_END */"));
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf(".xvt-length-bar"), css.indexOf(".xvt-length-bar") + 1800), /YouTube|Pinterest|TikTok|Reddit/i);
});

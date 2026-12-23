const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadStatsComments() {
  const marker = "/* XVT_FEATURES_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* XVT_FEATURES_END */");
  assert.ok(start !== -1 && end > start, "feature policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { statsCommentSnippet, statsCommentLink, leanStatsComment, mergeStatsComments, statsCommentsForFilter, statsCommentIsReply, statsCommentFilterPlan, statsCommentFilterValue, statsCommentBelongsToStudio, statsCommentsForStudio, statsCommentShouldCapture, studioVideosForHandle, studioVideoMatchesHandle, STATS_COMMENT_CAP, STATS_COMMENT_SNIPPET };"
  )();
}

const api = loadStatsComments();

test("stats comments keep a lean record with a direct X link and a short snippet", () => {
  const long = "This reply is long enough that the stats list should clip it cleanly before it fills the whole row with extra words nobody needs to scan.";
  const row = api.leanStatsComment({
    id: "333",
    handle: "@bob",
    name: "Bob",
    text: long,
    timeText: "2h",
    likes: "12",
    parentId: "111",
    avatar: "https://pbs.twimg.com/profile.jpg",
    parts: [{ kind: "text", text: long }],
    seenAt: 50
  });
  assert.equal(row.url, "https://x.com/bob/status/333");
  assert.equal(row.handle, "@bob");
  assert.equal(row.name, "Bob");
  assert.equal(row.parentId, "111");
  assert.equal(row.timeText, "2h");
  assert.equal(row.likes, "12");
  assert.ok(row.text.endsWith("…"));
  assert.ok(row.text.length <= api.STATS_COMMENT_SNIPPET);
  assert.equal(row.avatar, undefined);
  assert.equal(row.parts, undefined);
  assert.equal(api.statsCommentLink("bob", "333"), "https://x.com/bob/status/333");
  assert.equal(api.statsCommentLink("bad handle", "333"), "");
  assert.equal(api.leanStatsComment({ id: "abc", handle: "bob" }), null);
  assert.equal(api.statsCommentSnippet("Short reply"), "Short reply");
});

test("stats comments merge by id, stay capped, and filter by the parent video", () => {
  const first = api.mergeStatsComments([], [
    { id: "1", handle: "ada", name: "Ada", text: "One", parentId: "111", seenAt: 1 },
    { id: "2", handle: "bob", name: "Bob", text: "Two", parentId: "222", likes: "3", seenAt: 2 }
  ]);
  assert.deepEqual(first.map((row) => row.id), ["2", "1"]);
  const merged = api.mergeStatsComments(first, { id: "1", handle: "ada", text: "One", likes: "9", seenAt: 3 });
  assert.equal(merged[0].id, "1");
  assert.equal(merged[0].likes, "9");
  assert.equal(merged[0].name, "Ada");
  const many = [];
  for (let i = 0; i < 70; i++) many.push({ id: String(1000 + i), handle: "ada", text: "n" + i, seenAt: i });
  assert.equal(api.mergeStatsComments([], many).length, api.STATS_COMMENT_CAP);
  assert.deepEqual(api.statsCommentsForFilter(merged, "all").map((row) => row.id), ["1", "2"]);
  assert.deepEqual(api.statsCommentsForFilter(merged, "111").map((row) => row.id), ["1"]);
  assert.deepEqual(api.statsCommentsForFilter(merged, "999"), []);
});

test("only replies already on the page are collected, and Stats keeps the existing layout labels", () => {
  assert.equal(api.statsCommentIsReply({ id: "111", focalId: "111", afterFocal: false }), false);
  assert.equal(api.statsCommentIsReply({ id: "333", focalId: "111", afterFocal: true }), true);
  assert.equal(api.statsCommentIsReply({ id: "444", focalId: "111", afterFocal: false }), false);
  assert.equal(api.statsCommentIsReply({ id: "555", replyingTo: true }), true);
  assert.equal(api.statsCommentIsReply({ id: "666", promoted: true, afterFocal: true }), false);
  const options = api.statsCommentFilterPlan(
    [{ id: "111", handle: "@ada", text: "Launch day at the cape this morning with a very long caption that should clip" }],
    [{ parentId: "222", parentHandle: "@bob" }],
    "ada"
  );
  assert.equal(options[0].id, "all");
  assert.equal(options[0].label, "All videos");
  assert.equal(options[1].id, "111");
  assert.ok(options[1].label.endsWith("…") || options[1].label.length <= api.STATS_COMMENT_SNIPPET);
  assert.equal(options.length, 2);
  assert.equal(api.statsCommentFilterValue("111", options), "111");
  assert.equal(api.statsCommentFilterValue("missing", options), "all");

  assert.match(content, /studioTabButton\("analytics", "Analytics"\)/);
  assert.match(content, /"aria-label": "Stats"/);
  assert.match(content, /xvt-studio-comments/);
  assert.match(content, /No comments captured yet/);
  assert.match(content, /Open on X/);
  assert.match(content, /Filter comments by video/);
  assert.match(content, /xvt:statsComments/);
  assert.match(content, /scheduleStatsCommentsScan/);
  assert.doesNotMatch(content, /possible repl/i);
  assert.doesNotMatch(content, /suggested reply/i);
  assert.match(content, /viewModeLabel/);
  assert.match(content, /text: "Watch"/);
  assert.match(content, /text: "Read"/);
  assert.match(content, /text: "Mosaic"/);
  assert.match(css, /\.xvt-studio-comment-list/);
  assert.match(css, /\.xvt-studio-comment-link/);
  assert.match(mobile, /\.xvt-studio-comment-link/);
});

test("Creator Studio comments keep replies to the active handle and drop posts the user only viewed", () => {
  const ownVideos = [
    { id: "111", handle: "@Ada", text: "My launch clip" },
    { id: "112", handle: "ada", text: "Second clip" }
  ];
  const viewedOther = { id: "900", handle: "@bob", text: "Someone else's video" };
  const harvested = api.studioVideosForHandle(ownVideos.concat([viewedOther, { id: "901", handle: "", url: "https://x.com/carol/status/901" }]), "@ada");
  assert.deepEqual(harvested.map((video) => video.id), ["111", "112"]);
  assert.equal(api.studioVideoMatchesHandle(viewedOther, "ada"), false);
  assert.equal(api.studioVideoMatchesHandle({ id: "111", handle: "@ADA" }, "ada"), true);

  const comments = [
    { id: "1", handle: "fan", text: "Loved this", parentId: "111", parentHandle: "@ada", seenAt: 3 },
    { id: "2", handle: "bob", text: "Reply on a video I watched", parentId: "900", parentHandle: "@bob", seenAt: 4 },
    { id: "3", handle: "carol", text: "Replying to me on another thread", parentId: "777", replyToHandle: "@Ada", seenAt: 5 },
    { id: "4", handle: "dan", text: "Old capture with no parent handle", parentId: "112", seenAt: 2 },
    { id: "5", handle: "erin", text: "Old capture from a watched post", parentId: "900", seenAt: 6 }
  ];
  const mine = api.statsCommentsForStudio(comments, "ada", harvested);
  assert.deepEqual(mine.map((row) => row.id), ["1", "3", "4"]);
  assert.equal(api.statsCommentBelongsToStudio(comments[1], "ada", harvested), false);
  assert.equal(api.statsCommentBelongsToStudio(comments[4], "@Ada", harvested), false);
  assert.equal(api.statsCommentBelongsToStudio(comments[0], "ADA", harvested), true);
  assert.equal(api.statsCommentBelongsToStudio(comments[2], "ada", harvested), true);

  assert.equal(api.statsCommentShouldCapture({
    id: "333", focalId: "111", afterFocal: true, focalHandle: "@ada", studioHandle: "ada"
  }), true);
  assert.equal(api.statsCommentShouldCapture({
    id: "444", focalId: "900", afterFocal: true, focalHandle: "@bob", studioHandle: "ada"
  }), false);
  assert.equal(api.statsCommentShouldCapture({
    id: "555", focalId: "900", afterFocal: true, focalHandle: "@bob", replyToHandle: "@ada", studioHandle: "@Ada"
  }), true);
  assert.equal(api.statsCommentShouldCapture({
    id: "666", replyingTo: true, replyToHandle: "@bob", studioHandle: "ada"
  }), false);
  assert.equal(api.statsCommentShouldCapture({
    id: "777", replyingTo: true, replyToHandle: "@ada", studioHandle: "ada"
  }), true);

  const options = api.statsCommentFilterPlan(harvested.concat([viewedOther]), comments, "ada");
  assert.deepEqual(options.map((option) => option.id), ["all", "111", "112"]);

  const scanAt = content.indexOf("function scanStatsComments()");
  const scanBlock = content.slice(scanAt, content.indexOf("function scheduleStatsCommentsScan()", scanAt));
  assert.match(scanBlock, /statsCommentShouldCapture/);
  assert.match(scanBlock, /creatorStudioCommentHandle/);
  assert.match(content, /statsCommentsForStudio\(statsComments, studioKey, ownVideos\)/);
  assert.match(content, /Open one of your videos so X can load its replies/);
  assert.match(content, /bindOpenOnXLink\(link, row\.url\)/);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");

function loadTweetDom() {
  const marker = "/* TWEET_DOM_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* TWEET_DOM_END */");
  assert.ok(start !== -1 && end > start, "tweet DOM helper block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { statusFromHref, xStatusHost, studioTimelineOps, studioTimelineShouldFallback, studioVideoFromHarvestItem };"
  )();
}

const api = loadTweetDom();

test("Creator Studio harvest fallback keeps only the active handle", () => {
  assert.equal(api.studioVideoFromHarvestItem({ id: "501", handle: "@Ada" }, "ada").id, "501");
  assert.equal(api.studioVideoFromHarvestItem({ id: "502", handle: "@bob" }, "ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "503" }, "ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "504", url: "https://x.com/carol/status/504" }, "@ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "505", url: "https://x.com/ada/status/505" }, "@Ada").handle, "@ada");
  const rebuilt = api.studioVideoFromHarvestItem({
    id: "2134762710034509841",
    url: "https://m.x.com/ada/status/2134762710034509841",
    views: "1.2K views",
    timeText: "3h"
  }, "ada");
  assert.equal(rebuilt.views, 1200);
  assert.equal(rebuilt.time, Number((BigInt("2134762710034509841") >> 22n) + 1288834974657n));
  assert.match(content, /aria-label/);
  assert.match(content, /\bviews\?\\b/);
});

test("statusFromHref reads classic, mobile, and absolute X permalinks", () => {
  assert.deepEqual(api.statusFromHref("/ada/status/111"), {
    handle: "ada", id: "111", url: "https://x.com/ada/status/111"
  });
  assert.deepEqual(api.statusFromHref("https://x.com/ada/status/111?s=20"), {
    handle: "ada", id: "111", url: "https://x.com/ada/status/111"
  });
  assert.deepEqual(api.statusFromHref("https://m.x.com/stevenknowsweb/status/2134762710034509841?launch_app_store=true&ct=engagement_view_post"), {
    handle: "stevenknowsweb", id: "2134762710034509841", url: "https://x.com/stevenknowsweb/status/2134762710034509841"
  });
  assert.deepEqual(api.statusFromHref("https://twitter.com/ada/status/222/video/1"), {
    handle: "ada", id: "222", url: "https://x.com/ada/status/222"
  });
  assert.equal(api.statusFromHref("https://example.com/ada/status/111"), null);
  assert.equal(api.statusFromHref("/home"), null);
  assert.equal(api.xStatusHost("mobile.x.com"), true);
});

test("Watch, Read, and Mosaic scan both classic and rebuilt X articles", () => {
  assert.match(content, /function tweetArticles\(/);
  assert.match(content, /article\[data-testid="tweet"\], article/);
  assert.match(content, /for \(const article of tweetArticles\(\)\)/);
  assert.match(content, /function permalinkOf\(article\)/);
  assert.match(content, /statusFromHref\(href\)/);
  assert.match(content, /\[aria-label="Video"\]/);
  assert.match(content, /data-engagement-action/);
  assert.match(content, /\.x-middot-group/);
  assert.match(content, /data-post-avatar/);
  assert.match(content, /a\[data-engagement-action="media"\] img/);
  assert.match(css, /html\.xvt-theater article:not\(\[data-xvt-theater-target\]\)/);
  assert.match(content, /viewModeLabel/);
  assert.match(content, /text: "Watch"/);
  assert.match(content, /text: "Read"/);
  assert.match(content, /text: "Mosaic"/);
});

test("native Open on X stays on status permalinks and does not hide Home", () => {
  assert.match(content, /parsed\.pathname \|\| ""/);
  assert.match(content, /status\(\?:es\)\?/);
  assert.match(content, /if \(!\/\^\\d\{1,30\}\$\/\.test\(statusId\)\) return false;/);
  assert.match(content, /function nativePostBypass\(\)/);
});

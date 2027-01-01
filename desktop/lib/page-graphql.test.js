const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const observer = fs.readFileSync(path.join(root, "page-graphql.js"), "utf8");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("the page observer is a MAIN-world document_start script and only watches X responses", () => {
  const entry = manifest.content_scripts.find((item) => item.js && item.js[0] === "page-graphql.js");
  assert.equal(entry.run_at, "document_start");
  assert.equal(entry.world, "MAIN");
  assert.equal(entry.all_frames, true);
  assert.equal(manifest.content_scripts.find((item) => item.js && item.js[0] === "content.js").all_frames, true);
  assert.match(observer, /window\.fetch = function/);
  assert.match(observer, /response\.clone\(\)\.json\(\)/);
  assert.match(observer, /MorphX captured/);
  assert.doesNotMatch(observer, /x-client-transaction-id/);
  assert.match(content, /ingestGraphqlCapture/);
  assert.match(content, /drainGraphqlCaptures/);
  assert.match(content, /xvt-bookmarks-capture/);
  assert.match(content, /xvt-timeline-capture/);
  assert.match(observer, /xvt-timeline-capture/);
  assert.match(observer, /15000/);
  assert.match(observer, /user_result_by_screen_name/);
  assert.match(observer, /profile_user_reposts_timeline/);
  assert.match(observer, /xvt-write-request/);
  assert.doesNotMatch(observer, /headers\["x-client-transaction-id"\]/);
  assert.match(content, /15000/);
  assert.match(content, /BroadcastChannel/);
  assert.match(observer, /BroadcastChannel/);
  assert.match(observer, /window\.parent/);
  assert.doesNotMatch(content, /gqlTimeline\("TweetDetail"/);
  assert.doesNotMatch(content, /gqlTimeline\("BookmarkFoldersSlice"/);
});

test("page fetch responses pass through the observer into the capture queue", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "bookmarks.json"), "utf8"));
  const posted = [];
  const sandbox = {
    window: null,
    console: { info() {} },
    XMLHttpRequest: function XMLHttpRequest() {},
    URL,
    addEventListener() {}
  };
  sandbox.XMLHttpRequest.prototype = {
    open() {},
    send() {},
    addEventListener() {}
  };
  sandbox.window = sandbox;
  sandbox.window.fetch = async function () {
    return {
      clone() {
        return { json: async () => fixture };
      }
    };
  };
  sandbox.window.postMessage = (message) => { posted.push(message); };
  sandbox.window.__xvtGraphqlQueue = [];
  vm.runInNewContext(observer, sandbox, { filename: "page-graphql.js" });
  const response = await sandbox.window.fetch("https://api.x.com/graphql/eeBBrB2i_geJHTeK61GYxQ/BookmarkTimeline?variables=%7B%7D");
  assert.equal(typeof response.clone, "function");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(sandbox.window.__xvtGraphqlQueue.length, 1);
  assert.equal(sandbox.window.__xvtGraphqlQueue[0].operation, "BookmarkTimeline");
  assert.equal(posted[0].source, "xvt-graphql");
  const posts = sandbox.window.__xvtGraphqlQueue[0].body.data.bookmark_timeline_v2.timeline.instructions[0].entries;
  assert.ok(posts.length >= 2);

  sandbox.window.__xvtGraphqlQueue = [];
  await sandbox.window.fetch("https://api.x.com/graphql/abcdEFGHijklMNOP/SearchTimeline?variables=%7B%7D");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(sandbox.window.__xvtGraphqlQueue.length, 1);
  assert.equal(sandbox.window.__xvtGraphqlQueue[0].operation, "SearchTimeline");
});

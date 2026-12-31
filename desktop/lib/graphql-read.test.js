const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");

function loadGraphqlReadPolicy() {
  const marker = "/* GRAPHQL_READ_POLICY_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* GRAPHQL_READ_POLICY_END */");
  assert.ok(start !== -1 && end > start, "graphql read policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { GRAPHQL_READ_MAX_ATTEMPTS, TWEET_DETAIL_MAX_CONCURRENT, TWEET_DETAIL_MAX_PER_MINUTE, createGraphqlReadSession, graphqlBackoffMs, tweetDetailCacheKey, graphqlReadAttemptPlan, graphqlReadGatePlan, noteGraphqlReadRequest, noteGraphqlReadResult, graphqlFolderReadOp, graphqlReadOpBlocked, parseGraphqlRequestUrl };"
  )();
}

const api = loadGraphqlReadPolicy();

function simulatePersistent401(tweetIds, repeats) {
  const session = api.createGraphqlReadSession();
  let requests = 0;
  for (const tweetId of tweetIds) {
    for (let i = 0; i < repeats; i++) {
      const gate = api.graphqlReadGatePlan(session, { name: "TweetDetail", tweetId, now: 1000 + i });
      if (!gate.fetch) continue;
      requests += 1;
      api.noteGraphqlReadRequest(session, { name: "TweetDetail", now: 1000 + i });
      const plan = api.graphqlReadAttemptPlan({ status: 401, attempt: 0, added: false });
      assert.equal(plan.action, "block");
      api.noteGraphqlReadResult(session, { name: "TweetDetail", tweetId, status: 401 });
    }
  }
  return requests;
}

test("a persistent TweetDetail 401 stops after one request for the session", () => {
  const requests = simulatePersistent401(["111", "222", "333"], 40);
  assert.equal(requests, 1);
  assert.ok(requests <= 2);
});

test("a Bookmarks 401 tries the next query id once, then stops for the session", () => {
  assert.match(content, /if \(last\.httpStatus === 401 \|\| last\.httpStatus === 403\) \{\s*if \(write\)/);
  assert.match(content, /continue;/);
  assert.match(content, /noteGraphqlReadResult\(graphqlReadSession, \{ name: name, tweetId: variables && variables.focalTweetId/);
});

test("page GraphQL URLs reveal the BookmarkTimeline operation and query id", () => {
  const line = fs.readFileSync(path.join(__dirname, "fixtures", "bookmarks-request.txt"), "utf8").split(/\r?\n/)[0];
  const parsed = api.parseGraphqlRequestUrl(line);
  assert.equal(parsed.host, "https://api.x.com/graphql/");
  assert.equal(parsed.operation, "BookmarkTimeline");
  assert.equal(parsed.queryId, "eeBBrB2i_geJHTeK61GYxQ");
  assert.equal(parsed.hasFeatures, false);
  assert.match(content, /bookmarkReadOperation\(\)/);
  assert.match(content, /BookmarkTimeline: \["eeBBrB2i_geJHTeK61GYxQ"\]/);
  assert.match(content, /https:\/\/api\.x\.com\/graphql\//);
  assert.match(content, /FavoriteTweet/);
  assert.match(content, /CreateBookmark/);
  assert.match(content, /BookmarkFoldersSlice: \["i78YDd0Tza-dV4SYs58kRg"\]/);
  assert.match(content, /readReplyComposerPlan/);
});

test("a folder 401 does not block the Bookmarks query", () => {
  const session = api.createGraphqlReadSession();
  api.noteGraphqlReadResult(session, { name: "BookmarkFoldersSlice", status: 401 });
  api.noteGraphqlReadResult(session, { name: "bookmarksAddToFolderFoldersQuery", status: 401 });
  assert.equal(api.graphqlFolderReadOp("BookmarkFoldersSlice"), true);
  assert.equal(api.graphqlReadOpBlocked(session, "BookmarkFoldersSlice"), true);
  assert.equal(api.graphqlReadOpBlocked(session, "bookmarksAddToFolderFoldersQuery"), true);
  assert.equal(api.graphqlReadOpBlocked(session, "Bookmarks"), false);
  assert.equal(api.graphqlReadGatePlan(session, { name: "Bookmarks", now: 1000 }).fetch, true);
  assert.match(content, /graphqlReadOpBlocked\(graphqlReadSession, name\)/);
});

test("TweetDetail reads back off, cache by tweet, and stay under the minute cap", () => {
  assert.equal(api.graphqlReadAttemptPlan({ status: 503, attempt: 0 }).action, "backoff");
  assert.ok(api.graphqlBackoffMs(1) > api.graphqlBackoffMs(0));
  assert.equal(api.graphqlReadAttemptPlan({ status: 503, attempt: api.GRAPHQL_READ_MAX_ATTEMPTS - 1 }).action, "stop");
  assert.equal(api.graphqlReadAttemptPlan({ status: 404, attempt: 0 }).action, "next-query");
  assert.equal(api.tweetDetailCacheKey({ focalTweetId: "111", cursor: null }), "111|");
  assert.equal(api.TWEET_DETAIL_MAX_CONCURRENT, 2);

  const session = api.createGraphqlReadSession();
  for (let i = 0; i < api.TWEET_DETAIL_MAX_PER_MINUTE; i++) {
    assert.equal(api.graphqlReadGatePlan(session, { name: "TweetDetail", tweetId: String(i + 1), now: 5000 }).fetch, true);
    api.noteGraphqlReadRequest(session, { name: "TweetDetail", now: 5000 });
  }
  assert.equal(api.graphqlReadGatePlan(session, { name: "TweetDetail", tweetId: "99", now: 5000 }).reason, "throttled");
  assert.equal(api.graphqlReadGatePlan(session, { name: "TweetDetail", tweetId: "99", now: 5000 + 60001 }).fetch, true);
});

test("TweetDetail fetches go through the session gate and a failed Read hydrate is not queued again", () => {
  assert.match(content, /function graphqlReadGatePlan\(/);
  assert.match(content, /noteGraphqlReadResult\(graphqlReadSession/);
  assert.match(content, /tweetDetailCache\.has\(cacheKey\)/);
  assert.match(content, /tweetDetailInflight\.has\(cacheKey\)/);
  assert.match(content, /readFullTextFailed\.add\(key\)/);
  assert.match(content, /readFullTextFailed\.has\(key\)/);
  assert.doesNotMatch(content, /status !== 404 && status !== 403 && status !== 401 && status !== 400 && status !== 422/);
});

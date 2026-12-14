const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const content = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");

function loadFeatures() {
  const marker = "/* XVT_FEATURES_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* XVT_FEATURES_END */");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { studioVideoFromTweet, studioVideosFromTimeline, studioProfileFromBody, studioSummary, studioSort, studioTopVideo, formatStudioCount, formatStudioRate };"
  )();
}

const api = loadFeatures();

function ownVideo(id, extra) {
  return Object.assign({
    rest_id: id,
    legacy: {
      full_text: "clip " + id,
      created_at: "Wed Oct 10 20:19:24 +0000 2018",
      favorite_count: 10,
      retweet_count: 2,
      reply_count: 1,
      quote_count: 0,
      bookmark_count: 1,
      extended_entities: {
        media: [{ type: "video", media_url_https: "https://pbs.twimg.com/" + id + ".jpg", video_info: { duration_millis: 65000 } }]
      }
    },
    views: { count: "100" },
    core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
  }, extra || {});
}

test("studio keeps the author's videos and skips reposts, other people, and photos", () => {
  const own = api.studioVideoFromTweet(ownVideo("111"), "ada");
  assert.equal(own.id, "111");
  assert.equal(own.views, 100);
  assert.equal(own.likes, 10);
  assert.equal(own.reposts, 2);
  assert.equal(own.replies, 1);
  assert.equal(own.quotes, 0);
  assert.equal(own.bookmarks, 1);
  assert.equal(own.duration, "1:05");
  assert.equal(own.date, "Oct 10, 2018");
  assert.equal(own.url, "https://x.com/ada/status/111");
  assert.equal(own.engagements, 14);
  assert.equal(own.engagementRate, 14 / 100);

  const missingViews = ownVideo("112", { views: undefined });
  delete missingViews.views;
  const unseen = api.studioVideoFromTweet(missingViews, "ada");
  assert.equal(unseen.views, null);
  assert.equal(unseen.engagementRate, null);

  const repost = ownVideo("113", { retweeted_status_result: { result: { rest_id: "999" } } });
  assert.equal(api.studioVideoFromTweet(repost, "ada"), null);

  const other = ownVideo("114");
  other.core.user_results.result.legacy.screen_name = "bob";
  assert.equal(api.studioVideoFromTweet(other, "ada"), null);

  const photo = ownVideo("115");
  photo.legacy.extended_entities.media[0].type = "photo";
  delete photo.legacy.extended_entities.media[0].video_info;
  assert.equal(api.studioVideoFromTweet(photo, "ada"), null);

  const wrapped = {
    __typename: "TweetWithVisibilityResults",
    tweet: ownVideo("116", { views: { count: 50 }, legacy: Object.assign({}, ownVideo("116").legacy, {
      favorite_count: 5, retweet_count: 1, reply_count: 0, quote_count: 0, bookmark_count: 0,
      full_text: "wrapped"
    }) })
  };
  const body = {
    data: {
      user: {
        result: {
          timeline_v2: {
            timeline: {
              instructions: [{ entries: [
                { content: { itemContent: { tweet_results: { result: ownVideo("111") } } } },
                { content: { itemContent: { tweet_results: { result: repost } } } },
                { content: { items: [{ item: { itemContent: { tweet_results: { result: wrapped } } } }] } }
              ] }]
            }
          }
        }
      }
    }
  };
  const videos = api.studioVideosFromTimeline(body, "ada");
  assert.deepEqual(videos.map((video) => video.id), ["111", "116"]);
});

test("studio summary, sort, and top video use real counts only", () => {
  const first = api.studioVideoFromTweet(ownVideo("111"), "ada");
  const second = api.studioVideoFromTweet(ownVideo("222", {
    views: { count: 50 },
    legacy: Object.assign({}, ownVideo("222").legacy, {
      created_at: "Thu Oct 11 20:19:24 +0000 2018",
      favorite_count: 5,
      retweet_count: 1,
      reply_count: 0,
      quote_count: 0,
      bookmark_count: 0
    })
  }), "ada");
  const summary = api.studioSummary([first, second], 80);
  assert.equal(summary.videos, 2);
  assert.equal(summary.views, 150);
  assert.equal(summary.averageViews, 75);
  assert.equal(summary.followers, 80);
  assert.equal(summary.engagementRate, (14 + 6) / 150);
  assert.equal(api.formatStudioCount(1500), "1,500");
  assert.equal(api.formatStudioCount(0), "0");
  assert.equal(api.formatStudioCount(null), "Not available");
  assert.equal(api.formatStudioRate(0.124), "12.4%");
  assert.equal(api.formatStudioRate(null), "Not available");

  const none = api.studioSummary([{ views: null, engagements: null }], null);
  assert.equal(none.views, null);
  assert.equal(none.averageViews, null);
  assert.equal(none.engagementRate, null);
  assert.equal(none.followers, null);

  const sorted = api.studioSort([first, second], "views");
  assert.deepEqual(sorted.map((video) => video.id), ["111", "222"]);
  assert.equal(api.studioTopVideo([second, first]).id, "111");
  assert.deepEqual(api.studioSort([second, first], "date").map((video) => video.id), ["222", "111"]);
  assert.deepEqual(api.studioSort([second, first], "likes").map((video) => video.id), ["111", "222"]);
  assert.deepEqual(api.studioSort([second, first], "engagement").map((video) => video.id), ["111", "222"]);
});

test("studio profile reads followers and the screen has no invented cover numbers", () => {
  const profile = api.studioProfileFromBody({
    data: { user: { result: { rest_id: "42", legacy: { screen_name: "ada", name: "Ada", followers_count: 80 } } } }
  });
  assert.equal(profile.userId, "42");
  assert.equal(profile.handle, "ada");
  assert.equal(profile.followers, 80);
  assert.equal(api.studioProfileFromBody({ data: {} }).userId, "");

  assert.match(content, /menuAction\("Creator Studio"/);
  assert.match(content, /text: "Preview"/);
  assert.match(content, /text: "Cover click-through"/);
  assert.match(content, /text: "Coming with custom covers"/);
  assert.match(content, /openTheater\(/);
  assert.equal((content.match(/Coming with custom covers/g) || []).length >= 1, true);
  assert.doesNotMatch("Coming with custom covers", /\d/);
  assert.doesNotMatch("Cover click-through", /—/);
});

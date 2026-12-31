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
    body + "\nreturn { studioVideoFromTweet, studioVideosFromTimeline, studioProfileFromBody, studioSummary, studioSort, studioTopVideo, formatStudioCount, formatStudioRate, studioRowsPlan, studioTabPlan, studioPagePlan, studioTimeline, studioChartPlan, studioTopVideos, studioBreakdown, studioBestTime, studioCanDelete, deleteTweetPlan, deleteTweetResult, studioWithoutVideo, studioBestMp4, studioDownloadFilename, studioDownloadPlan, studioHandleNormalize, studioHandleValid, studioHandleChangePlan, studioHandleForLoad, studioCookieValue, studioTwidUserId, studioHandleFromAccountBody, studioDomHandleFromProfileHref, studioResolvedSignedInHandle, statusFromHref, studioTimelineOps, studioTimelineShouldFallback, studioVideoFromHarvestItem, studioVideoMatchesHandle, studioVideosForHandle, studioCount, studioViews, tweetPostedAt, snowflakeMs };"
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

test("studio parses UserMedia grid modules, UserTweets entries, and SearchTimeline items", () => {
  const mediaBody = {
    data: {
      user: {
        result: {
          timeline: {
            instructions: [{
              type: "TimelineAddEntries",
              entries: [{
                entryId: "profile-grid-0",
                content: {
                  entryType: "TimelineTimelineModule",
                  items: [{
                    item: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: "TweetWithVisibilityResults",
                            tweet: ownVideo("201")
                          }
                        }
                      }
                    }
                  }]
                }
              }, {
                entryId: "cursor-bottom-1",
                content: { cursorType: "Bottom", value: "media-page-2" }
              }]
            }, {
              type: "TimelineAddToModule",
              moduleItems: [{
                item: { itemContent: { tweet_results: { result: ownVideo("202") } } }
              }]
            }]
          }
        }
      }
    }
  };
  assert.deepEqual(api.studioVideosFromTimeline(mediaBody, "ada").map((video) => video.id).sort(), ["201", "202"]);
  const cursorStart = content.indexOf("function cursorKind(");
  const cursorEnd = content.indexOf("function bookmarkPageApplies(");
  const cursorApi = new Function(
    content.slice(cursorStart, cursorEnd) + "\nreturn { nextBookmarkCursor };"
  )();
  assert.equal(cursorApi.nextBookmarkCursor(mediaBody), "media-page-2");

  const tweetsBody = {
    data: { user: { result: { timeline_v2: { timeline: { instructions: [{
      type: "TimelineAddEntries",
      entries: [{ content: { itemContent: { tweet_results: { result: ownVideo("301") } } } }]
    }] } } } } }
  };
  assert.deepEqual(api.studioVideosFromTimeline(tweetsBody, "ada").map((video) => video.id), ["301"]);

  const searchBody = {
    data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{
      type: "TimelineAddEntries",
      entries: [{ content: { itemContent: { tweet_results: { result: ownVideo("401") } } } }]
    }] } } } }
  };
  assert.deepEqual(api.studioVideosFromTimeline(searchBody, "ada").map((video) => video.id), ["401"]);
});

test("studio video loading retries timeline features and falls back across operations", () => {
  assert.deepEqual(api.studioTimelineOps(), ["UserMedia", "UserTweets", "UserOriginalsTimeline", "SearchTimeline"]);
  assert.equal(api.studioTimelineShouldFallback({ httpStatus: 404, videoCount: 0 }), true);
  assert.equal(api.studioTimelineShouldFallback({ httpStatus: 400, videoCount: 0 }), true);
  assert.equal(api.studioTimelineShouldFallback({ httpStatus: 422, videoCount: 0 }), true);
  assert.equal(api.studioTimelineShouldFallback({ httpStatus: 200, videoCount: 0 }), true);
  assert.equal(api.studioTimelineShouldFallback({ httpStatus: 200, videoCount: 3 }), false);
  assert.match(content, /async function gqlTimeline\(name, variables\)/);
  assert.match(content, /missingFeatureNames\(last\.body\)/);
  const loadAt = content.indexOf("async function loadCreatorStudio(overrideHandle)");
  const loadBlock = content.slice(loadAt, content.indexOf("function openCreatorStudio()", loadAt));
  assert.match(loadBlock, /gqlTimeline\(op, variables\)/);
  assert.doesNotMatch(loadBlock, /gql\(op, variables, "GET"\)/);
  assert.match(loadBlock, /studioTimelineOps\(\)/);
  assert.match(loadBlock, /studioTimelineShouldFallback/);
  assert.match(loadBlock, /studioVideoFromHarvestItem/);
  assert.match(content, /https:\/\/x\.com\/i\/api\/graphql\//);
  assert.match(content, /https:\/\/api\.x\.com\/graphql\//);
  assert.match(content, /last\.httpStatus !== 404/);
  assert.match(content, /UserOriginalsTimeline:/);
  const harvested = api.studioVideoFromHarvestItem({
    id: "501", handle: "@ada", caption: "clip", poster: "https://pbs.twimg.com/501.jpg", likes: 4, views: 20
  }, "ada");
  assert.equal(harvested.id, "501");
  assert.equal(harvested.likes, 4);
  assert.equal(harvested.views, 20);
  assert.ok(harvested.time > 0);
  assert.equal(api.studioVideoFromHarvestItem({ id: "502", handle: "@bob" }, "ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "503", handle: "@Ada" }, "@ada").id, "503");
  assert.equal(api.studioVideoFromHarvestItem({ id: "504", handle: "" }, "ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "505", url: "https://x.com/bob/status/505" }, "ada"), null);
  assert.equal(api.studioVideoFromHarvestItem({ id: "506", url: "https://x.com/Ada/status/506" }, "@ADA").id, "506");
  assert.equal(api.studioVideoFromHarvestItem({ id: "507", handle: "@ada" }, ""), null);
  const mixed = [
    api.studioVideoFromHarvestItem({ id: "501", handle: "@ada" }, "ada"),
    api.studioVideoFromHarvestItem({ id: "502", handle: "@bob" }, "ada"),
    { id: "508", handle: "@carol", url: "https://x.com/carol/status/508" }
  ].filter(Boolean);
  assert.deepEqual(api.studioVideosForHandle(mixed, "Ada").map((video) => video.id), ["501"]);
  assert.match(loadBlock, /studioVideoMatchesHandle\(video, studioHandle\)/);
  assert.match(loadBlock, /studioVideosForHandle\(videos, studioHandle\)/);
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
  const high = "https://video.twimg.com/ext_tw_video/1/pu/vid/720/high.mp4";
  const low = "https://video.twimg.com/ext_tw_video/1/pu/vid/320/low.mp4";
  const withMp4 = ownVideo("117", {
    legacy: Object.assign({}, ownVideo("117").legacy, {
      full_text: "Launch day at the cape this morning",
      extended_entities: {
        media: [{
          type: "video",
          media_url_https: "https://pbs.twimg.com/117.jpg",
          video_info: {
            duration_millis: 8000,
            variants: [
              { content_type: "application/x-mpegURL", url: "https://video.twimg.com/ext_tw_video/1/pl/list.m3u8" },
              { bitrate: 256000, content_type: "video/mp4", url: low },
              { bitrate: 2176000, content_type: "video/mp4", url: high },
              { bitrate: 832000, content_type: "video/mp4", url: "http://video.twimg.com/insecure.mp4" }
            ]
          }
        }]
      }
    })
  });
  const picked = api.studioVideoFromTweet(withMp4, "ada");
  assert.equal(picked.downloadUrl, high);
  assert.equal(picked.mediaKind, "mp4");
  assert.equal(api.studioBestMp4(withMp4.legacy.extended_entities.media[0].video_info.variants).bitrate, 2176000);
  assert.equal(api.studioDownloadFilename(picked), "2018-10-10 Launch day at the cape this.mp4");
  assert.deepEqual(api.studioDownloadPlan(picked), {
    ok: true,
    url: high,
    filename: "2018-10-10 Launch day at the cape this.mp4",
    error: ""
  });
  const gif = ownVideo("118", {
    legacy: Object.assign({}, ownVideo("118").legacy, {
      full_text: "loop",
      extended_entities: {
        media: [{ type: "animated_gif", media_url_https: "https://pbs.twimg.com/118.jpg", video_info: { variants: [] } }]
      }
    })
  });
  const gifRow = api.studioVideoFromTweet(gif, "ada");
  assert.equal(gifRow.mediaKind, "gif");
  assert.equal(api.studioDownloadPlan(gifRow).ok, false);
  assert.equal(api.studioDownloadPlan(gifRow).error, "This GIF has no MP4 to download.");
  assert.equal(api.studioDownloadPlan({ text: "no file", time: 0 }).error, "This video isn't available to download.");
  assert.equal(api.studioDownloadFilename({ time: Date.parse("2026-01-02T00:00:00Z"), text: "a/b: \"quote\" <bad> extra words stay out" }), "2026-01-02 ab quote bad extra words stay.mp4");
  assert.match(content, /text: "Download"/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"), /"downloads"/);
  assert.match(content, /studioTabButton\("content", "Content"\)/);
  assert.match(content, /studioTabButton\("analytics", "Analytics"\)/);
  assert.match(content, /xvtStudioPageSize/);
  assert.match(content, /xvtStudioTab/);
});

test("studio pages the full sorted list and builds analytics from every video", () => {
  const videos = [];
  for (let i = 0; i < 45; i++) {
    const day = 1 + (i % 7);
    videos.push({
      id: String(1000 + i),
      text: "video " + i,
      time: Date.parse("2026-06-" + String(day).padStart(2, "0") + "T" + String(i % 24).padStart(2, "0") + ":00:00Z"),
      date: "Jun " + day + ", 2026",
      views: i + 1,
      likes: i % 5,
      reposts: 1,
      replies: 0,
      quotes: 0,
      bookmarks: 0,
      engagementRate: (i % 5 + 1) / (i + 1)
    });
  }
  assert.equal(api.studioRowsPlan(undefined), 30);
  assert.equal(api.studioRowsPlan("10"), 10);
  assert.equal(api.studioRowsPlan(50), 50);
  assert.equal(api.studioRowsPlan(12), 30);
  assert.equal(api.studioTabPlan("analytics"), "analytics");
  assert.equal(api.studioTabPlan("nope"), "content");

  const sorted = api.studioSort(videos, "views");
  const first = api.studioPagePlan(sorted.length, 1, 30);
  assert.equal(first.label, "1-30 of 45");
  assert.equal(first.hasPrev, false);
  assert.equal(first.hasNext, true);
  assert.equal(sorted[first.startIndex].id, sorted[0].id);
  assert.equal(sorted[0].views, 45);
  const second = api.studioPagePlan(sorted.length, 2, 30);
  assert.equal(second.label, "31-45 of 45");
  assert.equal(second.hasPrev, true);
  assert.equal(second.hasNext, false);
  assert.deepEqual(sorted.slice(second.startIndex, second.endIndex).map((video) => video.id), sorted.slice(30).map((video) => video.id));
  assert.equal(api.studioPagePlan(0, 3, 30).label, "0 of 0");

  const summary = api.studioSummary(videos, 12);
  assert.equal(summary.videos, 45);
  assert.equal(summary.views, videos.reduce((sum, video) => sum + video.views, 0));
  const timeline = api.studioTimeline(videos);
  assert.equal(timeline.length, 45);
  assert.ok(timeline[0].time <= timeline[timeline.length - 1].time);
  const top = api.studioTopVideos(videos, 5);
  assert.equal(top.length, 5);
  assert.equal(top[0].views, 45);
  assert.ok(top[0].views >= top[4].views);
  const breakdown = api.studioBreakdown(videos);
  const shareSum = ["likes", "reposts", "replies", "quotes", "bookmarks"]
    .reduce((sum, key) => sum + breakdown.shares[key], 0);
  assert.ok(Math.abs(shareSum - 1) < 0.0001);
  assert.equal(breakdown.totals.replies, 0);
  const missing = api.studioBreakdown([{ likes: null, reposts: null, replies: null, quotes: null, bookmarks: null }]);
  assert.equal(missing.totals.likes, null);
  assert.equal(missing.shares.likes, null);
  const best = api.studioBestTime(videos.slice(0, 2), 0);
  assert.equal(best.enough, false);
  const enough = api.studioBestTime([
    { time: Date.parse("2026-06-03T20:00:00Z") },
    { time: Date.parse("2026-06-10T20:00:00Z") },
    { time: Date.parse("2026-06-17T09:00:00Z") }
  ], 0);
  assert.equal(enough.enough, true);
  assert.equal(enough.day, "Wednesday");
  assert.equal(enough.hour, "8 PM");
});

test("delete builds a DeleteTweet request and updates the list only on success", () => {
  const own = { id: "111", handle: "@ada", views: 10, likes: 1, reposts: 0, replies: 0, quotes: 0, bookmarks: 0, engagements: 1 };
  const other = { id: "222", handle: "@bob", views: 4, likes: 0, reposts: 0, replies: 0, quotes: 0, bookmarks: 0, engagements: 0 };
  assert.equal(api.studioCanDelete(own, "ada"), true);
  assert.equal(api.studioCanDelete(own, "@ada"), true);
  assert.equal(api.studioCanDelete(other, "ada"), false);
  assert.equal(api.studioCanDelete({ id: "abc", handle: "@ada" }, "ada"), false);

  const plan = api.deleteTweetPlan("111");
  assert.equal(plan.operation, "DeleteTweet");
  assert.equal(plan.method, "POST");
  assert.deepEqual(plan.variables, { tweet_id: "111", dark_request: false });
  assert.equal(typeof fetch, "function");

  const ok = api.deleteTweetResult({ httpStatus: 200, body: { data: { delete_tweet: { tweet_results: {} } } } });
  assert.equal(ok.ok, true);
  const failed = api.deleteTweetResult({ httpStatus: 200, body: { errors: [{ message: "no" }] } });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "Could not delete that post.");
  assert.equal(api.deleteTweetResult({ httpStatus: 403, body: null }).ok, false);

  const before = [own, { id: "333", handle: "@ada", views: 2, likes: 0, reposts: 0, replies: 0, quotes: 0, bookmarks: 0, engagements: 0 }];
  const after = api.studioWithoutVideo(before, "111");
  assert.deepEqual(after.map((video) => video.id), ["333"]);
  assert.equal(api.studioSummary(before, 5).views, 12);
  assert.equal(api.studioSummary(after, 5).views, 2);
  assert.deepEqual(api.studioWithoutVideo(before, "missing"), before);

  assert.match(content, /Delete this post\? This removes it from X permanently\./);
  assert.match(content, /text: "Cancel"/);
  assert.match(content, /text: "Delete"/);
  assert.match(content, /cancel\.focus\(\)/);
  assert.match(content, /gql\(plan\.operation, plan\.variables, plan\.method\)/);
  assert.match(content, /DeleteTweet: \["nxpZCY2K-I6QoFHAHeojFQ"\]/);
  assert.match(content, /"aria-label": "Delete video"/);
});

test("studio handle change strips @, validates, and reloads with the chosen handle", () => {
  assert.equal(api.studioHandleNormalize("  @Ada_1  "), "Ada_1");
  assert.equal(api.studioHandleNormalize("@@bob"), "bob");
  assert.equal(api.studioHandleValid("Ada_1"), true);
  assert.equal(api.studioHandleValid("bad handle"), false);
  assert.equal(api.studioHandleValid("sixteencharsxxxx"), false);

  assert.deepEqual(api.studioHandleChangePlan(null), { action: "cancel", handle: "" });
  assert.deepEqual(api.studioHandleChangePlan("   "), { action: "clear", handle: "" });
  assert.deepEqual(api.studioHandleChangePlan("@"), { action: "clear", handle: "" });
  assert.deepEqual(api.studioHandleChangePlan("not valid!"), { action: "invalid", handle: "not valid!" });
  assert.deepEqual(api.studioHandleChangePlan("  @grace "), { action: "save", handle: "grace" });

  assert.equal(api.studioHandleForLoad(null, "ada"), "ada");
  assert.equal(api.studioHandleForLoad("grace", "ada"), "grace");
  assert.equal(api.studioHandleForLoad("", "ada"), "ada");
  assert.equal(api.studioHandleForLoad("@bob", "ada"), "bob");

  const css = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  const mobile = fs.readFileSync(path.join(__dirname, "..", "..", "android", "app", "src", "main", "assets", "xvt-mobile.css"), "utf8");
  assert.match(content, /text: "Change @handle"/);
  assert.match(content, /xvt-studio-handle-row/);
  assert.match(content, /xvt-studio-error-actions/);
  assert.match(content, /studioChangeHandleButton\(\)/);
  assert.match(content, /window\.prompt\("Enter your X @handle:", studioHandle \|\| ""\)/);
  assert.match(content, /async function loadCreatorStudio\(overrideHandle\)/);
  assert.match(content, /studioHandleForLoad\(studioHandleForced/);
  assert.match(content, /loadCreatorStudio\(plan\.handle\)/);
  assert.match(content, /studioHandleOverrideClear\(\)/);
  assert.match(content, /studioHandleOverrideWrite\(plan\.handle\)/);
  assert.match(content, /text: "Auto-detect"/);
  assert.match(css, /\.xvt-studio-handle-row/);
  assert.match(css, /\.xvt-studio-change-handle/);
  assert.match(mobile, /\.xvt-studio-change-handle/);
  const errorAt = content.indexOf('if (studioStatus === "error")');
  const handleAt = content.indexOf('class: "xvt-studio-handle"');
  const changeAt = content.indexOf("function studioChangeHandleButton");
  const errorBlock = content.slice(errorAt, handleAt);
  assert.match(errorBlock, /text: "Try again"/);
  assert.match(errorBlock, /studioChangeHandleButton\(\)/);
  const loadedBlock = content.slice(handleAt, changeAt);
  assert.match(loadedBlock, /xvt-studio-handle/);
  assert.match(loadedBlock, /studioChangeHandleButton\(\)/);
});

test("mobile signed-in handle detection uses twid, account settings, and skips a manual override", () => {
  assert.equal(api.studioCookieValue('ct0=csrf; twid=u%3D44196397', "twid"), "u=44196397");
  assert.equal(api.studioTwidUserId("ct0=csrf; auth_token=abc; twid=u%3D44196397"), "44196397");
  assert.equal(api.studioTwidUserId('twid="u=42"'), "42");
  assert.equal(api.studioTwidUserId("twid=guest"), "");
  assert.equal(api.studioTwidUserId("ct0=csrf"), "");
  assert.equal(api.studioHandleFromAccountBody({ screen_name: "ada" }), "ada");
  assert.equal(api.studioHandleFromAccountBody({ screen_name: "@Grace_1" }), "Grace_1");
  assert.equal(api.studioHandleFromAccountBody({ user: { screen_name: "bob" } }), "bob");
  assert.equal(api.studioHandleFromAccountBody({}), "");
  assert.equal(api.studioDomHandleFromProfileHref("/ada"), "ada");
  assert.equal(api.studioDomHandleFromProfileHref("/home"), "");
  assert.equal(api.studioDomHandleFromProfileHref("/i/bookmarks"), "");

  assert.equal(api.studioResolvedSignedInHandle({
    overrideActive: true, override: "grace", dom: "ada", settings: "ada", stored: "old"
  }), "grace");
  assert.equal(api.studioResolvedSignedInHandle({
    overrideActive: false, override: "grace", dom: "", settings: "ada", stored: "typedwrong"
  }), "ada");
  assert.equal(api.studioResolvedSignedInHandle({
    dom: "", settings: "", credentials: "", restId: "mobileuser", stored: "typedwrong"
  }), "mobileuser");
  assert.equal(api.studioResolvedSignedInHandle({ stored: "typedwrong" }), "typedwrong");
  assert.equal(api.studioResolvedSignedInHandle({}), "");

  assert.match(content, /\/i\/api\/1\.1\/account\/settings\.json/);
  assert.match(content, /\/i\/api\/1\.1\/account\/verify_credentials\.json/);
  assert.match(content, /gql\("UserByRestId"/);
  assert.match(content, /studioTwidUserId\(document\.cookie\)/);
  assert.match(content, /x-csrf-token": readCt0\(\)/);
  assert.match(content, /credentials: "include"/);
  assert.match(content, /async function resolveMyHandle\(/);
  assert.match(content, /await resolveMyHandle\(\)/);
  assert.match(content, /DashButton_ProfileIcon_Link/);
  assert.match(content, /xvt_my_handle_override/);
  assert.match(content, /UserByRestId: \[/);
});

test("Views over time keeps posts when created_at or compact view counts are missing", () => {
  const snowflakeId = "1050118621198921728";
  const snowflakeTime = Number((BigInt(snowflakeId) >> 22n) + 1288834974657n);
  assert.equal(api.snowflakeMs(snowflakeId), snowflakeTime);

  const missingCreated = ownVideo(snowflakeId, { views: { count: "1.2K" } });
  delete missingCreated.legacy.created_at;
  const fromSnowflake = api.studioVideoFromTweet(missingCreated, "ada");
  assert.equal(fromSnowflake.views, 1200);
  assert.equal(fromSnowflake.time, snowflakeTime);
  assert.ok(fromSnowflake.date);

  const rootCreated = ownVideo("1050118621198921729", {
    created_at: "2026-06-03T20:00:00.000Z",
    views: "2.5K",
    legacy: Object.assign({}, ownVideo("1050118621198921729").legacy, { created_at: "" })
  });
  const fromRoot = api.studioVideoFromTweet(rootCreated, "ada");
  assert.equal(fromRoot.views, 2500);
  assert.equal(fromRoot.time, Date.parse("2026-06-03T20:00:00.000Z"));

  const extViews = ownVideo("1050118621198921730", { views: undefined, ext_views: { count: "3,401" } });
  delete extViews.views;
  assert.equal(api.studioVideoFromTweet(extViews, "ada").views, 3401);

  const scalarViews = ownVideo("1050118621198921731", { views: 88 });
  assert.equal(api.studioViews(scalarViews), 88);
  assert.equal(api.studioCount("12.5K views"), 12500);
  assert.equal(api.studioCount("1,234"), 1234);

  const rebuilt = {
    data: {
      user: {
        result: {
          timeline: {
            instructions: [{ entries: [
              { content: { itemContent: { tweet_results: { result: missingCreated } } } }
            ] }]
          }
        }
      }
    }
  };
  const rebuiltVideos = api.studioVideosFromTimeline(rebuilt, "ada");
  assert.equal(rebuiltVideos.length, 1);
  const rebuiltChart = api.studioChartPlan(rebuiltVideos);
  assert.equal(rebuiltChart.empty, false);
  assert.equal(rebuiltChart.bars.length, 1);
  assert.equal(rebuiltChart.bars[0].views, 1200);
  assert.ok(rebuiltChart.bars[0].height >= 4);

  const harvested = api.studioVideoFromHarvestItem({
    id: snowflakeId,
    handle: "@ada",
    caption: "phone clip",
    views: "1.2K views",
    timeText: "2h"
  }, "ada");
  assert.equal(harvested.views, 1200);
  assert.equal(harvested.time, snowflakeTime);
  const harvestChart = api.studioChartPlan([harvested]);
  assert.equal(harvestChart.empty, false);
  assert.equal(harvestChart.bars[0].label, harvested.date.split(",")[0]);

  const fresh = [
    api.studioVideoFromTweet(ownVideo("1050118621198921801", {
      views: { count: 40 },
      legacy: Object.assign({}, ownVideo("1050118621198921801").legacy, { created_at: "Mon Jun 01 12:00:00 +0000 2026" })
    }), "ada"),
    api.studioVideoFromTweet(ownVideo("1050118621198921802", {
      views: { count: 90 },
      legacy: Object.assign({}, ownVideo("1050118621198921802").legacy, { created_at: "Tue Jun 02 12:00:00 +0000 2026" })
    }), "ada")
  ];
  const firstRun = api.studioChartPlan(fresh);
  assert.equal(firstRun.empty, false);
  assert.deepEqual(firstRun.bars.map((bar) => bar.views), [40, 90]);
  assert.equal(api.studioChartPlan([]).empty, true);

  const many = [];
  for (let i = 0; i < 30; i++) {
    many.push({
      id: String(1050118621198921900 + i),
      views: i + 1,
      time: Date.parse("2026-01-01T00:00:00Z") + i * 86400000,
      date: "Jan " + (i + 1) + ", 2026"
    });
  }
  const windowed = api.studioChartPlan(many, 24);
  assert.equal(windowed.bars.length, 24);
  assert.equal(windowed.bars[0].views, 7);
  assert.equal(windowed.bars[23].views, 30);

  const undated = api.studioTimeline([{ id: snowflakeId, views: "900", date: "2h" }]);
  assert.equal(undated.length, 1);
  assert.equal(undated[0].time, snowflakeTime);
  assert.equal(undated[0].views, 900);

  const css = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  assert.match(content, /studioChartPlan\(studioVideos, 24\)/);
  assert.match(content, /xvt-studio-bar-track/);
  assert.match(content, /tweetPostedAt\(tweet\)/);
  assert.match(css, /\.xvt-studio-bar-col \{[\s\S]*flex-direction: column/);
  assert.match(css, /\.xvt-studio-bar-track/);
  assert.match(css, /@media \(max-width: 720px\) \{[\s\S]*\.xvt-studio-chart/);
});

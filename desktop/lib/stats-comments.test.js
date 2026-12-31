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
    body + "\nreturn { statsCommentSnippet, statsCommentLink, leanStatsComment, mergeStatsComments, statsCommentsForFilter, statsCommentIsReply, statsCommentFilterPlan, statsCommentFilterValue, statsCommentBelongsToStudio, statsCommentsForStudio, statsCommentShouldCapture, statsCommentSearchPlan, statsCommentSearchPlans, statsCommentConversationPlan, statsCommentTweetDetailPlan, statsCommentNotificationsPlan, statsCommentMentionsRequest, statsCommentIsSignedInHandle, statsCommentFromTweet, statsCommentsFromTimeline, statsCommentsFromMentions, statsCommentsMergeFetched, studioVideosForHandle, studioVideoMatchesHandle, studioPostFromTweet, studioPostsFromTimeline, statsCommentPostsWithReplies, missingVariableNames, fillMissingGraphqlVariable, STATS_COMMENT_CAP, STATS_COMMENT_SNIPPET };"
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
  assert.equal(options[0].label, "All posts");
  assert.equal(options[1].id, "111");
  assert.ok(options[1].label.endsWith("…") || options[1].label.length <= api.STATS_COMMENT_SNIPPET);
  assert.equal(options.length, 2);
  assert.equal(api.statsCommentFilterValue("111", options), "111");
  assert.equal(api.statsCommentFilterValue("missing", options), "all");

  assert.match(content, /studioTabButton\("analytics", "Analytics"\)/);
  assert.match(content, /"aria-label": "Stats"/);
  assert.match(content, /xvt-studio-comments/);
  assert.match(content, /No comments captured yet/);
  assert.match(content, /Recent replies to this account/);
  assert.match(content, /Open on X/);
  assert.match(content, /Filter comments by post/);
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
  assert.deepEqual(options.map((option) => option.id), ["all", "111", "112", "777"]);

  const scanAt = content.indexOf("function scanStatsComments()");
  const scanBlock = content.slice(scanAt, content.indexOf("function scheduleStatsCommentsScan()", scanAt));
  assert.match(scanBlock, /statsCommentShouldCapture/);
  assert.match(scanBlock, /creatorStudioCommentHandle/);
  assert.match(content, /statsCommentsForStudio\(statsComments, studioKey, ownPosts\)/);
  assert.match(content, /bindOpenOnXLink\(link, row\.url\)/);
});

function replyTweet(id, extra) {
  const author = (extra && extra.author) || "fan";
  const replyTo = extra && extra.replyTo !== undefined ? extra.replyTo : "ada";
  const parentId = extra && extra.parentId !== undefined ? extra.parentId : "111";
  return {
    rest_id: id,
    legacy: {
      full_text: (extra && extra.text) || ("reply " + id),
      created_at: "Wed Oct 10 20:19:24 +0000 2018",
      favorite_count: extra && extra.likes != null ? extra.likes : 2,
      in_reply_to_screen_name: replyTo,
      in_reply_to_status_id_str: parentId
    },
    core: { user_results: { result: { legacy: { screen_name: author, name: author } } } }
  };
}

test("Creator Studio fetches recent replies to the active handle and dedupes them", () => {
  assert.deepEqual(api.statsCommentSearchPlan("@Ada"), {
    rawQuery: "to:Ada",
    count: 20,
    querySource: "typed_query",
    product: "Latest",
    cursor: null,
    withMediaGridTweet: false,
    withGrokTranslatedBio: false,
    withQuickPromoteEligibilityTweetFields: false
  });
  assert.deepEqual(api.statsCommentSearchPlans("@Ada").map((plan) => plan.rawQuery), [
    "to:Ada",
    "@Ada filter:replies"
  ]);
  assert.equal(api.statsCommentSearchPlan("bad handle"), null);
  assert.equal(api.statsCommentConversationPlan("111").rawQuery, "conversation_id:111");
  assert.equal(api.statsCommentConversationPlan("nope"), null);
  assert.equal(api.statsCommentTweetDetailPlan("111").focalTweetId, "111");
  assert.equal(api.statsCommentTweetDetailPlan("111").withFocalTweet, true);
  assert.deepEqual(api.statsCommentNotificationsPlan(), { timeline_type: "Mentions", count: 40, cursor: null });
  assert.equal(api.statsCommentMentionsRequest().path, "/i/api/2/notifications/mentions.json");
  assert.equal(api.statsCommentIsSignedInHandle("Ada", "@ada"), true);
  assert.equal(api.statsCommentIsSignedInHandle("ada", "bob"), false);

  const ownVideos = [{ id: "111", handle: "@ada", text: "My clip", replies: 2 }];
  const directed = api.statsCommentFromTweet(replyTweet("501"), "ada", ownVideos);
  assert.equal(directed.id, "501");
  assert.equal(directed.handle, "@fan");
  assert.equal(directed.parentId, "111");
  assert.equal(directed.replyToHandle, "@ada");
  assert.equal(directed.url, "https://x.com/fan/status/501");
  assert.ok(directed.text);

  assert.equal(api.statsCommentFromTweet(replyTweet("502", { replyTo: "bob", parentId: "900" }), "ada", ownVideos), null);
  assert.equal(api.statsCommentFromTweet({
    rest_id: "503",
    legacy: { full_text: "my original post", created_at: "Wed Oct 10 20:19:24 +0000 2018" },
    core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
  }, "ada", ownVideos), null);
  const selfReply = api.statsCommentFromTweet(replyTweet("504", { author: "ada", text: "thanks" }), "ada", ownVideos);
  assert.equal(selfReply.id, "504");

  const searchBody = {
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [{
              entries: [
                { content: { itemContent: { tweet_results: { result: replyTweet("501") } } } },
                { content: { itemContent: { tweet_results: { result: replyTweet("502", { replyTo: "bob", parentId: "900" }) } } } },
                { content: { itemContent: { tweet_results: { result: {
                  rest_id: "505",
                  legacy: { full_text: "another original", created_at: "Wed Oct 10 20:19:24 +0000 2018" },
                  core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
                } } } } }
              ]
            }]
          }
        }
      }
    }
  };
  const fetched = api.statsCommentsFromTimeline(searchBody, "ada", ownVideos);
  assert.deepEqual(fetched.map((row) => row.id), ["501"]);

  const local = [
    { id: "501", handle: "fan", name: "Fan", text: "reply 501", parentId: "111", parentHandle: "@ada", replyToHandle: "@ada", likes: "9", seenAt: 10 },
    { id: "777", handle: "gia", text: "old local reply", parentId: "111", parentHandle: "@ada", seenAt: 8 },
    { id: "888", handle: "hank", text: "watched someone else", parentId: "900", parentHandle: "@bob", seenAt: 12 }
  ];
  const merged = api.statsCommentsMergeFetched(local, fetched.concat([
    api.statsCommentFromTweet(replyTweet("506", { author: "ivy", text: "new reply" }), "ada", ownVideos)
  ]), "ada", ownVideos);
  assert.deepEqual(merged.map((row) => row.id).sort(), ["501", "506", "777"]);
  assert.equal(merged.find((row) => row.id === "501").likes, "9");
  assert.equal(merged.some((row) => row.id === "888"), false);

  const loadAt = content.indexOf("async function loadCreatorStudio(overrideHandle)");
  const loadBlock = content.slice(loadAt, content.indexOf("function openCreatorStudio()", loadAt));
  assert.match(loadBlock, /loadStudioComments\(token\)/);
  assert.match(content, /async function loadStudioComments\(token\)/);
  assert.match(content, /gqlTimeline\(op, plan\)/);
  assert.match(content, /statsCommentSearchPlans\(handle\)/);
  assert.match(content, /SearchByRawQuery/);
  assert.match(content, /statsCommentConversationPlan\(post\.id\)/);
  assert.match(content, /statsCommentsMergeFetched\(statsComments, incoming, handle, ownParents\(\)\)/);
  assert.match(content, /https:\/\/x\.com\/i\/api\/graphql\//);
  assert.match(content, /https:\/\/api\.x\.com\/graphql\//);
  assert.match(content, /last\.httpStatus !== 404/);
  assert.match(content, /bindOpenOnXLink\(link, row\.url\)/);
  assert.match(content, /openOnXUrl/);
  assert.match(content, /notifications\/mentions\.json/);
  assert.match(content, /TweetDetail/);
  assert.match(content, /UserOriginalsTimeline/);
});

function textPost(id, extra) {
  return {
    rest_id: id,
    legacy: {
      full_text: (extra && extra.text) || ("post " + id),
      created_at: "Wed Oct 10 20:19:24 +0000 2018",
      favorite_count: 1,
      reply_count: extra && extra.replies != null ? extra.replies : 2
    },
    core: { user_results: { result: { core: { screen_name: (extra && extra.author) || "ada", name: "Ada" } } } }
  };
}

test("Creator Studio comments include replies to regular text and photo posts", () => {
  const text = textPost("777", { text: "hello from a text post", replies: 3 });
  const photo = textPost("778", { text: "photo post", replies: 1 });
  photo.legacy.extended_entities = { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/778.jpg" }] };
  const ownPosts = [
    api.studioPostFromTweet(text, "ada"),
    api.studioPostFromTweet(photo, "ada")
  ];
  assert.equal(ownPosts[0].id, "777");
  assert.equal(ownPosts[0].replies, 3);
  assert.equal(ownPosts[1].id, "778");
  assert.equal(api.studioPostFromTweet(textPost("779", { author: "bob" }), "ada"), null);

  const replyToText = api.statsCommentFromTweet(replyTweet("801", { parentId: "777", text: "nice post" }), "ada", ownPosts);
  assert.equal(replyToText.id, "801");
  assert.equal(replyToText.parentId, "777");
  assert.equal(replyToText.replyToHandle, "@ada");
  const replyToPhoto = api.statsCommentFromTweet(replyTweet("802", { parentId: "778", replyTo: "ada" }), "ada", ownPosts);
  assert.equal(replyToPhoto.parentId, "778");

  const rebuilt = {
    rest_id: "803",
    details: { full_text: "rebuilt reply", created_at_ms: 1539202764000 },
    counts: { favorite_count: 4, reply_count: 0 },
    reply_to_results: { rest_id: "777" },
    reply_to_user_results: { result: { core: { screen_name: "ada" } } },
    core: { user_results: { result: { core: { screen_name: "fan", name: "Fan" } } } }
  };
  const rebuiltRow = api.statsCommentFromTweet(rebuilt, "ada", ownPosts);
  assert.equal(rebuiltRow.id, "803");
  assert.equal(rebuiltRow.text, "rebuilt reply");
  assert.equal(rebuiltRow.parentId, "777");
  assert.equal(rebuiltRow.likes, "4");

  const timeline = {
    data: {
      user: {
        result: {
          timeline: {
            instructions: [{
              entries: [
                { content: { itemContent: { tweet_results: { result: text } } } },
                { content: { itemContent: { tweet_results: { result: photo } } } }
              ]
            }]
          }
        }
      }
    }
  };
  assert.deepEqual(api.studioPostsFromTimeline(timeline, "ada").map((post) => post.id).sort(), ["777", "778"]);
  assert.deepEqual(api.statsCommentPostsWithReplies(ownPosts, 8).map((post) => post.id), ["777", "778"]);

  const options = api.statsCommentFilterPlan(ownPosts, [replyToText, replyToPhoto], "ada");
  assert.equal(options[0].label, "All posts");
  assert.deepEqual(options.map((option) => option.id), ["all", "777", "778"]);
});

test("notifications mentions JSON parse and dedupe with search, TweetDetail, and local captures", () => {
  const mentions = {
    globalObjects: {
      users: {
        "11": { id_str: "11", screen_name: "fan", name: "Fan" },
        "12": { id_str: "12", screen_name: "ivy", name: "Ivy" },
        "13": { id_str: "13", screen_name: "hank", name: "Hank" }
      },
      tweets: {
        "901": {
          id_str: "901",
          user_id_str: "11",
          full_text: "reply from mentions",
          created_at: "Wed Oct 10 20:19:24 +0000 2018",
          favorite_count: 2,
          in_reply_to_screen_name: "ada",
          in_reply_to_status_id_str: "777"
        },
        "902": {
          id_str: "902",
          user_id_str: "12",
          full_text: "another mention reply",
          created_at: "Wed Oct 10 21:19:24 +0000 2018",
          favorite_count: 1,
          in_reply_to_screen_name: "ada",
          in_reply_to_status_id_str: "778"
        },
        "903": {
          id_str: "903",
          user_id_str: "13",
          full_text: "reply on someone else's post",
          created_at: "Wed Oct 10 22:19:24 +0000 2018",
          in_reply_to_screen_name: "bob",
          in_reply_to_status_id_str: "900"
        },
        "904": {
          id_str: "904",
          user_id_str: "11",
          full_text: "original post by fan",
          created_at: "Wed Oct 10 23:19:24 +0000 2018"
        }
      }
    }
  };
  const fromMentions = api.statsCommentsFromMentions(mentions, "ada", [{ id: "777", handle: "@ada" }]);
  assert.deepEqual(fromMentions.map((row) => row.id).sort(), ["901", "902"]);
  assert.equal(fromMentions.find((row) => row.id === "901").handle, "@fan");
  assert.equal(fromMentions.find((row) => row.id === "901").url, "https://x.com/fan/status/901");

  const searchBody = {
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [{
              entries: [
                { content: { itemContent: { tweet_results: { result: replyTweet("901", { parentId: "777" }) } } } },
                { content: { itemContent: { tweet_results: { result: replyTweet("905", { author: "bea", parentId: "777" }) } } } }
              ]
            }]
          }
        }
      }
    }
  };
  const detailBody = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{
          entries: [
            { content: { itemContent: { tweet_results: { result: replyTweet("902", { author: "ivy", parentId: "778" }) } } } },
            { content: { itemContent: { tweet_results: { result: replyTweet("906", { author: "cal", parentId: "777" }) } } } }
          ]
        }]
      }
    }
  };
  const fetched = api.statsCommentsFromMentions(mentions, "ada", [])
    .concat(api.statsCommentsFromTimeline(searchBody, "ada", []))
    .concat(api.statsCommentsFromTimeline(detailBody, "ada", []));
  const local = [
    { id: "901", handle: "fan", name: "Fan", text: "reply from mentions", parentId: "777", parentHandle: "@ada", replyToHandle: "@ada", likes: "9", seenAt: 20 },
    { id: "888", handle: "hank", text: "watched someone else", parentId: "900", parentHandle: "@bob", seenAt: 12 }
  ];
  const merged = api.statsCommentsMergeFetched(local, fetched, "ada", [{ id: "777", handle: "@ada" }, { id: "778", handle: "@ada" }]);
  assert.deepEqual(merged.map((row) => row.id).sort(), ["901", "902", "905", "906"]);
  assert.equal(merged.find((row) => row.id === "901").likes, "9");
  assert.equal(merged.some((row) => row.id === "888"), false);
  assert.equal(merged.some((row) => row.id === "903"), false);

  assert.deepEqual(api.missingVariableNames({
    errors: [{ message: "must be defined", path: ["variable", "withFocalTweet"] }]
  }), ["withFocalTweet"]);
  assert.equal(api.fillMissingGraphqlVariable("withFocalTweet"), true);
  assert.equal(api.fillMissingGraphqlVariable("__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider"), true);
});

test("other authors' browsed posts stay excluded from Creator Studio comments", () => {
  const browsed = replyTweet("910", { author: "zed", replyTo: "bob", parentId: "900", text: "reply on a watched post" });
  assert.equal(api.statsCommentFromTweet(browsed, "ada", [{ id: "111", handle: "@ada" }]), null);
  const own = api.statsCommentFromTweet(replyTweet("911", { parentId: "777" }), "ada", [{ id: "777", handle: "@ada", text: "text post" }]);
  assert.equal(own.id, "911");
  const mixed = api.statsCommentsFromTimeline({
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [{
              entries: [
                { content: { itemContent: { tweet_results: { result: browsed } } } },
                { content: { itemContent: { tweet_results: { result: replyTweet("911", { parentId: "777" }) } } } }
              ]
            }]
          }
        }
      }
    }
  }, "ada", [{ id: "777", handle: "@ada" }]);
  assert.deepEqual(mixed.map((row) => row.id), ["911"]);
  assert.equal(api.statsCommentBelongsToStudio({
    id: "910", parentId: "900", parentHandle: "@bob", replyToHandle: "@bob"
  }, "ada", [{ id: "777", handle: "@ada" }]), false);
});

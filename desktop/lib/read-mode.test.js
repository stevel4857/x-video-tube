const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadReadMode() {
  const helpersStart = content.indexOf("  const LINK_RESERVED");
  const helpersEnd = content.indexOf("  function pinnedAvatarUrl");
  const marker = "/* READ_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* READ_MODE_END */");
  assert.ok(helpersStart !== -1 && helpersEnd > helpersStart, "link helper block missing");
  assert.ok(start !== -1 && end > start, "read mode policy block missing");
  const helpers = content.slice(helpersStart, helpersEnd);
  const body = content.slice(start + marker.length, end);
  return new Function(
    helpers + "\n" + body + "\nreturn { normalizeViewMode, viewModeLabel, preservePostText, mediaToggleLabel, mediaCounts, snapshotReadPost, canJoinReadThread, groupReadThreads, readSearchPlan, readSaveSnapshot, formatQuietCount, parseEngagementCount, readCountLooksConcatenated, readCountScanPlan, rememberReadCounts, decodeHtmlEntities, readAuthorNameOk, countNoun, readMetricLine, readArticleClickOpensDetail, readDetailEscapeAction, readDetailBackState, readDetailNavPlan, readDetailNavKeyAction, readRepliesCopy, snapshotReadReply, readRepliesFromTweetDetail, readFocalFromTweetDetail, readFocalReplyCount, tweetFullText, tweetDisplayText, readTweetText, readPartsFromNode, readPlainTextFromNode, articleReadTruncated, readTextLooksTruncated, linkifyPlain, trimLinkedUrl, mediaUrlKey, isVideoThumbUrl, readGalleryPhotos, SS_VIEW_MODE, readLikeControlPlan, readRepostControlPlan, readLikeButtonView, readRepostButtonView, toggleReadLikeState, toggleReadRepostState, readLikeMutationPlan, readRepostMutationPlan, readReplyMutationPlan, readActionMutationResult, runReadActionMutation, readReplyComposerPlan, readCardActionClickPlan, readSignedOutMessage, readStatusPathMatchesPost, readReplySubmitPlan, readReplyComposerUrl, unwrapReadTweet, readUserBitsFromResult, readCountsFromTweetRecord, readPostBitsFromTimeline, readQuoteFromTweetRecord, readPostsFromTimeline, timelineCapturePlan, sortReadPostsByTime, profileTimelineKinds, readUserBitsFromResult };"
  )();
}

function mockNode(tag, attrs, children) {
  const node = {
    nodeType: 1,
    tagName: String(tag || "div").toUpperCase(),
    childNodes: [],
    hidden: !!(attrs && attrs.hidden),
    alt: attrs && attrs.alt || "",
    getAttribute(name) {
      if (!attrs || attrs[name] == null) return null;
      return String(attrs[name]);
    },
    querySelector(sel) {
      return mockQuery(node, sel)[0] || null;
    },
    querySelectorAll(sel) {
      return mockQuery(node, sel);
    },
    closest() { return null; }
  };
  const kids = Array.isArray(children) ? children : (children == null ? [] : [children]);
  for (const child of kids) {
    if (typeof child === "string") node.childNodes.push({ nodeType: 3, textContent: child });
    else if (child) node.childNodes.push(child);
  }
  Object.defineProperty(node, "textContent", {
    get() {
      return node.childNodes.map((child) => child.nodeType === 3 ? child.textContent : child.textContent).join("");
    }
  });
  return node;
}

function mockQuery(root, sel) {
  const found = [];
  const wantShowMore = sel === '[data-testid="tweet-text-show-more-link"]';
  const walk = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (wantShowMore && node.getAttribute("data-testid") === "tweet-text-show-more-link") found.push(node);
    if (sel === "button, [role='button'], [role='link'], span, a") {
      if (/^(BUTTON|SPAN|A)$/.test(node.tagName) || node.getAttribute("role") === "button" || node.getAttribute("role") === "link") found.push(node);
    }
    for (const child of node.childNodes) walk(child);
  };
  walk(root);
  return found;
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
  assert.equal(api.preservePostText("MorphX (\nhttps://\nusemorphx.com)—a cleaner way"), "MorphX (\nhttps://usemorphx.com)—a cleaner way");
  const snap = api.snapshotReadPost(textPost);
  assert.equal(snap.text, "First line\nSecond line");
  assert.equal(snap.longform, false);
});

test("long note_tweet text wins over the truncated legacy preview", () => {
  const preview = "Been shipping fast on MorphX (https://t.co/xwUwvjRsNQ)—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.\n\nWhat just landed (v1.7 → v1.8.9):\n\nWatch: clean video stage, slide-over comments, 1-click Copy link\nRead: distraction-free sans-serif post";
  const full = "Been shipping fast on MorphX (https://t.co/FD3adKeTI5)—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.\n\nWhat just landed (v1.7 → v1.8.9):\n\nWatch: clean video stage, slide-over comments, 1-click Copy link\nRead: distraction-free sans-serif post reader + in-app replies\n• Mosaic: masonry photo wall + Pin to Mosaic collections\n\nBuilt for people who actually live on X.";
  const tweet = {
    rest_id: "2136161905257709785",
    legacy: {
      full_text: preview,
      entities: { urls: [{ url: "https://t.co/xwUwvjRsNQ", expanded_url: "https://usemorphx.com", display_url: "usemorphx.com" }] }
    },
    note_tweet: {
      note_tweet_results: {
        result: {
          text: full,
          entity_set: { urls: [{ url: "https://t.co/FD3adKeTI5", expanded_url: "https://usemorphx.com", display_url: "usemorphx.com" }] }
        }
      }
    }
  };
  assert.equal(api.tweetFullText(tweet), full);
  assert.match(api.tweetDisplayText(tweet), /https:\/\/usemorphx\.com/);
  assert.match(api.readTweetText(tweet), /reader \+ in-app replies/);
  assert.match(api.readTweetText(tweet), /• Mosaic: masonry photo wall/);
  assert.equal(api.readTweetText(tweet).includes("\n\nWhat just landed"), true);
  assert.ok(api.tweetFullText(tweet).length > 280);
  assert.equal(api.tweetFullText({ legacy: { full_text: "short post" } }), "short post");
  assert.equal(api.readTextLooksTruncated(preview), true);
  assert.equal(api.readTextLooksTruncated("short post"), false);

  const detail = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{
          entries: [{
            entryId: "tweet-2136161905257709785",
            content: { itemContent: { tweet_results: { result: tweet } } }
          }]
        }]
      }
    }
  };
  const focal = api.readFocalFromTweetDetail(detail, "2136161905257709785");
  assert.equal(focal.id, "2136161905257709785");
  assert.match(focal.text, /Built for people who actually live on X\./);
  assert.match(focal.text, /https:\/\/usemorphx\.com/);
  assert.equal(focal.text.includes("https://t.co/"), false);
  const linked = api.linkifyPlain(focal.text);
  const focalLink = linked.find((part) => part.kind === "url");
  assert.equal(focalLink.url, "https://usemorphx.com");
  assert.equal(focalLink.text, "https://usemorphx.com");
  assert.equal(linked.some((part) => part.kind === "text" && part.text.indexOf(")—a") !== -1), true);
});

test("Read linkify stops URLs before unmatched closers, dashes, and trailing punctuation", () => {
  const cases = [
    ["Been shipping fast on MorphX (https://usemorphx.com)—a cleaner way", "https://usemorphx.com", ")—a"],
    ["Been shipping fast on MorphX (http://usemorphx.com)—a cleaner way", "http://usemorphx.com", ")—a"],
    ["See https://usemorphx.com.", "https://usemorphx.com", "."],
    ["See https://usemorphx.com, then home", "https://usemorphx.com", ","],
    ["See https://usemorphx.com; next", "https://usemorphx.com", ";"],
    ["See https://usemorphx.com: details", "https://usemorphx.com", ":"],
    ["See https://usemorphx.com!", "https://usemorphx.com", "!"],
    ["See https://usemorphx.com?", "https://usemorphx.com", "?"],
    ["See https://usemorphx.com] later", "https://usemorphx.com", "]"],
    ["See https://usemorphx.com} later", "https://usemorphx.com", "}"],
    ["See https://usemorphx.com–next", "https://usemorphx.com", "–next"]
  ];
  for (const [src, url, trail] of cases) {
    const parts = api.linkifyPlain(src);
    const link = parts.find((part) => part.kind === "url");
    assert.equal(link.url, url, src);
    assert.equal(link.text, url, src);
    assert.equal(parts.map((part) => part.text).join(""), src);
    assert.equal(parts.some((part) => part.kind === "text" && part.text.indexOf(trail) !== -1), true, src);
  }
  const wiki = api.linkifyPlain("Read https://en.wikipedia.org/wiki/Foo_(bar) today");
  assert.equal(wiki.find((part) => part.kind === "url").url, "https://en.wikipedia.org/wiki/Foo_(bar)");
  assert.match(content, /function trimLinkedUrl\(/);
  assert.match(content, /fillRichText\(container, list\)/);
});

test("Read DOM extraction keeps nested X URL spans inline and preserves bullets", () => {
  const tweetText = mockNode("div", { "data-testid": "tweetText" }, [
    "Been shipping fast on MorphX (",
    mockNode("a", { href: "https://t.co/FD3adKeTI5", title: "https://usemorphx.com" }, [
      mockNode("span", {}, ["https://"]),
      mockNode("span", {}, ["usemorphx.com"])
    ]),
    ")—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.\n\nWhat just landed (v1.7 → v1.8.9):\n\n• Watch: clean video stage, slide-over comments, 1-click Copy link\n• Read: distraction-free sans-serif post"
  ]);
  const article = mockNode("article", {}, [
    tweetText,
    mockNode("button", { "data-testid": "tweet-text-show-more-link" }, ["Show more"])
  ]);
  const text = api.readPlainTextFromNode(tweetText);
  assert.equal(text.includes("https://\n"), false);
  assert.match(text, /\(https:\/\/usemorphx\.com\)—a cleaner way/);
  assert.match(text, /• Watch: clean video stage/);
  assert.match(text, /• Read: distraction-free sans-serif post/);
  assert.equal(text.includes("Show more"), false);
  assert.equal(api.articleReadTruncated(article), true);
  const parts = api.readPartsFromNode(tweetText);
  const link = parts.find((part) => part.kind === "url");
  assert.equal(link.url, "https://usemorphx.com");
  assert.equal(link.text, "https://usemorphx.com");
  assert.match(content, /function tweetFullText\(/);
  assert.match(content, /note_tweet/);
  assert.match(content, /readPlainTextFromNode/);
  assert.match(content, /hydrateReadPostText/);
  assert.match(content, /tweet-text-show-more-link/);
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

test("video posters stay out of the Read photo gallery", () => {
  const poster = "https://pbs.twimg.com/ext_tw_video_thumb/111/pu/img/frame.jpg";
  const photo = "https://pbs.twimg.com/media/still.jpg?name=small";
  const videoOnly = api.snapshotReadPost({
    id: "333",
    url: "https://x.com/ada/status/333",
    handle: "@ada",
    name: "Ada",
    text: "Watch this",
    photos: [poster, poster + "?name=small"],
    hasVideo: true,
    videoPoster: poster,
    duration: "1:23"
  });
  assert.deepEqual(videoOnly.photos, []);
  assert.equal(videoOnly.videoPoster, poster);
  assert.deepEqual(api.mediaCounts(videoOnly), { photos: 0, videos: 1 });
  assert.equal(api.mediaToggleLabel(api.mediaCounts(videoOnly), true), "Hide video");
  assert.deepEqual(api.readGalleryPhotos({
    photos: [poster, photo],
    hasVideo: true,
    videoPoster: poster
  }), [photo]);

  const mixed = api.snapshotReadPost({
    id: "334",
    url: "https://x.com/ada/status/334",
    handle: "@ada",
    photos: [photo, poster, "https://pbs.twimg.com/media/still.jpg?name=large", "https://pbs.twimg.com/media/other.jpg"],
    hasVideo: true,
    videoPoster: poster
  });
  assert.deepEqual(mixed.photos, [photo, "https://pbs.twimg.com/media/other.jpg"]);
  assert.deepEqual(api.mediaCounts(mixed), { photos: 2, videos: 1 });
  assert.equal(api.isVideoThumbUrl(poster), true);
  assert.equal(api.isVideoThumbUrl(photo), false);
  assert.equal(api.mediaUrlKey(photo), "pbs.twimg.com/media/still.jpg");

  const mediaUi = content.slice(content.indexOf("function buildReadMedia"), content.indexOf("function buildQuoteCard"));
  assert.match(mediaUi, /readGalleryPhotos\(post\)/);
  assert.match(mediaUi, /class: "xvt-btn xvt-read-play"/);
  assert.match(mediaUi, /Play video/);
  assert.match(content, /img\.closest && img\.closest\('\[data-testid="videoPlayer"\]/);
  assert.match(content, /isVideoThumbUrl\(src\)/);
  assert.match(css, /\.xvt-read-play\s*\{[^}]*background:\s*#c62828/);
  assert.match(css, /\.xvt-read-play\s*\{[^}]*color:\s*#ffffff/);
  assert.match(css, /\.xvt-read-play:hover/);
  assert.match(css, /\.xvt-read-play:focus-visible/);
  assert.match(mobile, /\.xvt-read-play/);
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
  assert.equal(api.readMetricLine(Object.assign({}, textPost, { countsKnown: true })), "3 replies · 1 repost · 12 likes");
  assert.equal(api.readMetricLine({ id: "111", countsKnown: true, replies: 1, reposts: 0, likes: 1 }), "1 reply · 0 reposts · 1 like");
  assert.equal(api.readMetricLine({ id: "111", replies: 0, reposts: 0, likes: 0 }), "");
  assert.equal(api.countNoun(1, "like"), "1 like");
  assert.equal(api.countNoun(2, "like"), "2 likes");
  assert.equal(api.formatQuietCount(1500), "1.5K");
  assert.equal(api.parseEngagementCount("335323789 replies"), 335323789);
  assert.equal(api.formatQuietCount(api.parseEngagementCount("335323789 replies")), "335.3M");
  assert.equal(api.parseEngagementCount("335323789M replies"), 335323789);
  assert.equal(api.countNoun(api.parseEngagementCount("3.4M replies"), "reply"), "3.4M replies");
  assert.equal(api.parseEngagementCount("1,234 Likes"), 1234);
  assert.equal(api.parseEngagementCount("401 replies 499 reposts"), null);
  assert.equal(api.readCountLooksConcatenated(401, 401349), true);
  assert.equal(api.readCountLooksConcatenated(401, 402), false);
  let scanned = null;
  for (let i = 0; i < 10; i++) {
    scanned = api.readCountScanPlan(scanned, {
      id: "111",
      replies: i === 0 ? 0 : 74600,
      reposts: 0,
      likes: 0
    });
  }
  assert.equal(scanned.known, false);
  assert.equal(scanned.locked, false);
  assert.equal(scanned.replies, null);
  scanned = api.readCountScanPlan(scanned, {
    id: "111",
    structured: true,
    matched: true,
    restId: "111",
    replies: 21,
    reposts: 115,
    likes: 420
  });
  assert.equal(scanned.replies, 21);
  assert.equal(scanned.reposts, 115);
  assert.equal(scanned.likes, 420);
  assert.equal(scanned.locked, true);
  assert.equal(scanned.known, true);
  assert.equal(api.decodeHtmlEntities("Tom &amp; Jerry"), "Tom & Jerry");
  assert.equal(api.readMetricLine({ id: "111", countsKnown: false, replies: 4, reposts: 4, likes: 76 }), "");
  assert.equal(api.readAuthorNameOk("Tesla", "@Tesla"), true);
  assert.equal(api.readAuthorNameOk("LIVE", "@RealAmVoice"), false);
  assert.equal(api.readAuthorNameOk("Broadcast", "@RealAmVoice"), false);
  assert.equal(api.readAuthorNameOk("2h", "@Tesla"), false);
  assert.equal(api.readAuthorNameOk("Dec 31", "@Tesla"), false);
  assert.match(content, /legacy\.reply_count/);
  assert.match(content, /views\.count/);
  assert.match(content, /readArticleRenderKey/);
  assert.match(content, /current\.dataset\.xvtReadKey === key/);
});

function timelineUser(name, screen, avatar) {
  return {
    result: {
      __typename: "User",
      core: { name: name, screen_name: screen },
      avatar: { image_url: avatar },
      legacy: { name: name, screen_name: screen, profile_image_url_https: avatar }
    }
  };
}

function timelineTweet(id, counts, user, extra) {
  return Object.assign({
    __typename: "Tweet",
    rest_id: id,
    core: { user_results: user },
    legacy: {
      id_str: id,
      full_text: extra && extra.text || "Post " + id,
      reply_count: counts[0],
      retweet_count: counts[1],
      favorite_count: counts[2]
    },
    views: { count: "900" }
  }, extra && extra.fields || {});
}

test("HomeTimeline counts and authors unwrap reposts and visibility results", () => {
  const fox = timelineTweet("1001", [21, 115, 420], timelineUser("Fox News", "FoxNews", "https://pbs.twimg.com/profile_images/fox.jpg"));
  const original = timelineTweet("1002", [60, 157, 1721], timelineUser("Ryan Donnelly", "RyanDonnelly", "https://pbs.twimg.com/profile_images/ryan.jpg"), {
    text: "Original post",
    fields: {
      quoted_status_result: {
        result: {
          __typename: "TweetWithVisibilityResults",
          tweet: timelineTweet("1003", [2, 3, 4], timelineUser("Quote Author", "quoteauthor", "https://pbs.twimg.com/profile_images/quote.jpg"), {
            text: "Quoted words",
            fields: {
              legacy: {
                id_str: "1003",
                full_text: "Quoted words",
                reply_count: 2,
                retweet_count: 3,
                favorite_count: 4,
                extended_entities: { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/media/quote.jpg" }] }
              }
            }
          })
        }
      }
    }
  });
  const repost = {
    __typename: "Tweet",
    rest_id: "2002",
    core: { user_results: timelineUser("Elon Musk", "elonmusk", "https://pbs.twimg.com/profile_images/elon.jpg") },
    legacy: { id_str: "2002", full_text: "RT @RyanDonnelly: Original post", reply_count: 0, retweet_count: 0, favorite_count: 0 },
    retweeted_status_result: { result: original }
  };
  const visible = {
    __typename: "TweetWithVisibilityResults",
    tweet: timelineTweet("1004", [50, 49, 227], {
      result: {
        __typename: "User",
        legacy: { name: "Legacy Name", screen_name: "legacyuser", profile_image_url_https: "https://pbs.twimg.com/profile_images/legacy.jpg" }
      }
    })
  };
  const body = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              { content: { itemContent: { tweet_results: { result: fox } } } },
              { content: { itemContent: { tweet_results: { result: repost } } } },
              { content: { itemContent: { tweet_results: { result: visible } } } }
            ]
          }]
        }
      }
    }
  };

  const foxBits = api.readPostBitsFromTimeline(body, "1001");
  assert.equal(foxBits.counts.replies, 21);
  assert.equal(foxBits.counts.reposts, 115);
  assert.equal(foxBits.counts.likes, 420);
  assert.equal(foxBits.name, "Fox News");
  assert.equal(foxBits.handle, "@FoxNews");
  assert.equal(foxBits.avatar, "https://pbs.twimg.com/profile_images/fox.jpg");

  const repostBits = api.readPostBitsFromTimeline(body, "1002");
  assert.equal(repostBits.counts.replies, 60);
  assert.equal(repostBits.counts.reposts, 157);
  assert.equal(repostBits.counts.likes, 1721);
  assert.equal(repostBits.name, "Ryan Donnelly");
  assert.equal(repostBits.repostedBy.name, "Elon Musk");
  assert.equal(repostBits.repostedBy.handle, "@elonmusk");
  assert.equal(repostBits.repostedBy.avatar, "https://pbs.twimg.com/profile_images/elon.jpg");
  assert.equal(repostBits.quote.text, "Quoted words");
  assert.equal(repostBits.quote.name, "Quote Author");
  assert.equal(repostBits.quote.avatar, "https://pbs.twimg.com/profile_images/quote.jpg");
  assert.deepEqual(repostBits.quote.photos, ["https://pbs.twimg.com/media/quote.jpg"]);

  const visibleBits = api.readPostBitsFromTimeline(body, "1004");
  assert.equal(visibleBits.counts.likes, 227);
  assert.equal(visibleBits.name, "Legacy Name");
  assert.equal(api.readUserBitsFromResult(timelineUser("William Shatner", "WilliamShatner", "https://pbs.twimg.com/profile_images/bill.jpg").result).name, "William Shatner");

  const unmatched = api.rememberReadCounts("1001", { replies: 0, reposts: 0, likes: 0 });
  assert.equal(unmatched.known, false);
  assert.equal(unmatched.locked, false);
  const lockedZero = api.rememberReadCounts("3003", {
    structured: true,
    matched: true,
    restId: "3003",
    replies: 0,
    reposts: 0,
    likes: 0
  });
  assert.equal(lockedZero.known, true);
  assert.equal(lockedZero.likes, 0);
  const refreshed = api.rememberReadCounts("3003", {
    structured: true,
    matched: true,
    restId: "3003",
    replies: 4,
    reposts: 425,
    likes: 12
  });
  assert.equal(refreshed.reposts, 425);
  assert.equal(refreshed.known, true);
});

test("real HomeTimeline and TweetDetail fixtures keep counts, authors, and quote text", () => {
  const home = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "home-timeline.json"), "utf8"));
  const quotePost = api.readPostBitsFromTimeline(home, "2138738514720367092");
  assert.equal(quotePost.counts.replies, 5);
  assert.equal(quotePost.counts.reposts, 2);
  const quotedCounts = api.readPostBitsFromTimeline(home, "2138728778339905867");
  assert.equal(quotedCounts.counts.reposts, 13);
  assert.equal(quotePost.counts.likes, 104);
  assert.equal(quotePost.name, "Robin");
  assert.equal(quotePost.handle, "@xdNiBoR");
  assert.match(quotePost.avatar, /^https:\/\/pbs\.twimg\.com\/profile_images\//);
  assert.match(quotePost.quote.text, /Grok 5 exceeds all other frontier models/);
  assert.equal(quotePost.quote.name, "SpaceX Super Intelligence");
  assert.equal(quotePost.quote.handle, "@SpaceXSI");
  assert.match(quotePost.quote.avatar, /eES3dbLy_normal\.jpg$/);
  assert.equal(quotePost.quote.photos[0], "https://pbs.twimg.com/media/Ha5PzX0WMAEsgsD.jpg");

  const repost = api.readPostBitsFromTimeline(home, "2138738179364827639");
  assert.equal(repost.counts.replies, 2);
  assert.equal(repost.counts.reposts, 7);
  assert.equal(repost.counts.likes, 29);
  assert.equal(repost.name, "HealthRanger");
  assert.match(repost.avatar, /qu4FUDr6_normal\.jpeg$/);
  assert.equal(repost.repostedBy.name, "☢️ 𝗣𝗢𝗦𝗧-𝗛𝗨𝗠𝗔𝗡 𝗦𝗪𝗔𝗥𝗠");
  assert.equal(repost.repostedBy.handle, "@PostHuman_Swarm");
  assert.match(repost.repostedBy.avatar, /JI7fjkjF_normal\.jpg$/);
  assert.match(repost.quote.text, /THE 2026 AI DEBATE IN 60 SECONDS/);
  const outerRepost = api.readPostBitsFromTimeline(home, "2138744090074169557");
  assert.equal(outerRepost.name, "HealthRanger");
  assert.equal(outerRepost.repostedBy.handle, "@PostHuman_Swarm");
  assert.equal(outerRepost.counts.likes, 29);
  const timelinePosts = api.readPostsFromTimeline(home);
  const listedRepost = timelinePosts.find((post) => post && post.id === "2138738179364827639");
  assert.ok(listedRepost);
  assert.equal(listedRepost.name, "HealthRanger");
  assert.equal(listedRepost.handle, "@HealthRanger");
  assert.equal(listedRepost.repostedBy.name, "☢️ 𝗣𝗢𝗦𝗧-𝗛𝗨𝗠𝗔𝗡 𝗦𝗪𝗔𝗥𝗠");
  assert.match(listedRepost.text, /This is accurate, and also hilarious to read/);
  assert.equal(listedRepost.countsKnown, true);
  assert.equal(listedRepost.likes, 29);
  assert.equal(listedRepost.reposts, 7);
  assert.equal(listedRepost.replies, 2);
  assert.notEqual(listedRepost.quote && listedRepost.quote.text, listedRepost.text);
  const userTimeline = {
    data: {
      user: {
        result: {
          timeline_v2: home.data.home.home_timeline_urt
        }
      }
    }
  };
  const channelPosts = api.readPostsFromTimeline(userTimeline);
  const channelRepost = channelPosts.find((post) => post && post.id === "2138738179364827639");
  assert.ok(channelRepost);
  assert.equal(channelRepost.countsKnown, true);
  assert.equal(channelRepost.likes, 29);
  assert.equal(channelRepost.repostedBy.handle, "@PostHuman_Swarm");
  assert.match(channelRepost.text, /This is accurate, and also hilarious to read/);
  const steve = api.readUserBitsFromResult({
    core: { name: "Steve Knows", screen_name: "stevenknowsweb" },
    avatar: { image_url: "https://pbs.twimg.com/profile_images/steve.jpg" }
  });
  assert.equal(steve.name, "Steve Knows");
  assert.equal(steve.handle, "@stevenknowsweb");
  assert.equal(api.timelineCapturePlan({ pages: 4, maxPages: 4 }).action, "stop");
  assert.equal(api.timelineCapturePlan({ pages: 1, cursor: "abc", seenCursors: ["abc"], newIds: 2 }).reason, "cursor-repeat");
  assert.equal(api.timelineCapturePlan({ pages: 2, newIds: 0 }).reason, "no-new-ids");
  assert.equal(api.timelineCapturePlan({ pages: 1, rateLimited: true }).reason, "rate-limit");
  let requests = 0;
  let cursor = "page-1";
  const seen = [];
  for (let page = 0; page < 12; page++) {
    const plan = api.timelineCapturePlan({ pages: page, maxPages: 4, cursor: cursor, seenCursors: seen, newIds: page === 0 ? 20 : 0 });
    if (plan.action === "stop") break;
    requests++;
    seen.push(cursor);
    cursor = "page-1";
  }
  assert.ok(requests <= 4);

  const detail = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "tweet-detail.json"), "utf8"));
  const focal = api.readFocalFromTweetDetail(detail, "2138759604582383898");
  assert.match(focal.text, /Massive respect to Elon and xAI/);
  assert.equal(api.readFocalReplyCount(detail, "2138759604582383898"), 0);
  const detailBits = api.readPostBitsFromTimeline(detail, "2138759604582383898");
  assert.equal(detailBits.name, "VraserX e/acc");
  assert.equal(detailBits.handle, "@VraserX");
  assert.equal(detailBits.counts.likes, 1);
  assert.match(detailBits.quote.text, /Grok 5 is NOT nerfed/);
  assert.match(detailBits.avatar, /^https:\/\/pbs\.twimg\.com\/profile_images\//);
});

test("real profile repost timeline keeps original counts, text, avatars, and repost headers", () => {
  const timeline = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "profile-timeline.json"), "utf8"));
  const user = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "profile-user.json"), "utf8"));
  assert.equal(api.profileTimelineKinds([timeline]).reposts, true);
  const posts = api.sortReadPostsByTime(api.readPostsFromTimeline(timeline));
  assert.equal(posts.length, 2);
  const elon = posts.find((post) => post.id === "2138763675439968460");
  assert.equal(elon.name, "Elon Musk");
  assert.equal(elon.handle, "@elonmusk");
  assert.match(elon.avatar, /NSS4RHyZ_normal\.jpg$/);
  assert.match(elon.text, /Optimus will probably be able to play/);
  assert.equal(elon.likes, 7617);
  assert.equal(elon.reposts, 660);
  assert.equal(elon.replies, 848);
  assert.equal(elon.repostedBy.name, "Steve Knows");
  assert.equal(elon.repostedBy.handle, "@stevenknowsweb");
  assert.match(elon.repostedBy.avatar, /H5o6GL9D_normal\.jpg$/);
  assert.equal(elon.quote, null);
  const tim = posts.find((post) => post.id === "2138252300133032381");
  assert.equal(tim.name, "Tim Sweeney");
  assert.match(tim.text, /^Competition is a wonderful thing/);
  assert.equal(tim.likes, 9295);
  assert.equal(tim.reposts, 497);
  assert.equal(tim.repostedBy.handle, "@stevenknowsweb");
  assert.ok(tim.quote && tim.quote.text);
  assert.notEqual(tim.quote.text, tim.text);
  const originals = JSON.parse(JSON.stringify(timeline).replace("profile_user_reposts_timeline", "profile_user_originals_timeline"));
  assert.equal(api.profileTimelineKinds([originals]).originals, true);
  assert.equal(api.readPostsFromTimeline(originals).length, 2);
  const bits = api.readUserBitsFromResult(user.data.user_result_by_screen_name.result);
  assert.equal(bits.name, "Steve Knows");
  assert.equal(bits.handle, "@stevenknowsweb");
  assert.match(content, /https:\/\/x\.com\/home/);
  assert.match(content, /https:\/\/x\.com\/i\/bookmarks/);
  assert.match(content, /MorphX capture message/);
  assert.match(content, /resumeChannelCapture/);
  assert.doesNotMatch(content, /readDetailPost = \{ id: readDetailId, replies: 0/);
  assert.match(content, /UserRepostsTimeline|profile_user_reposts_timeline/);
  assert.match(content, /popstate/);
  assert.match(content, /clickProfileRepostsTab/);
  assert.match(content, /Couldn't load your posts/);
  assert.match(content, /MorphX profile capture ops/);
  assert.match(content, /MorphX bookmark capture requests/);
  assert.match(content, /libraryBookmarkRefresh/);
});

test("Read article clicks open detail unless a child control or selection is involved", () => {
  assert.equal(api.readArticleClickOpensDetail({}), true);
  assert.equal(api.readArticleClickOpensDetail({ fromRepliesButton: true, interactive: true }), true);
  assert.equal(api.readArticleClickOpensDetail({ interactive: true }), false);
  assert.equal(api.readArticleClickOpensDetail({ selecting: true }), false);
  const articleUi = content.slice(content.indexOf("function buildReadArticle"), content.indexOf("function renderReadList"));
  assert.match(articleUi, /text: "View replies"/);
  assert.match(articleUi, /openReadDetail\(post\)/);
  assert.match(articleUi, /readClickIsInteractive\(e\.target\)/);
  assert.match(articleUi, /stopPropagation\(\)/);
  assert.match(content, /a, button, input, textarea, select, label, \.xvt-text-link, \.xvt-read-media, \.xvt-read-photo/);
});

test("Read detail loads TweetDetail replies and can page or fall back", () => {
  const body = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{
          entries: [
            {
              entryId: "tweet-111",
              content: { itemContent: { tweet_results: { result: {
                rest_id: "111",
                legacy: { full_text: "Focal post", conversation_id_str: "111" },
                core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
              } } } }
            },
            {
              entryId: "tweet-501",
              content: { itemContent: { tweet_results: { result: {
                rest_id: "501",
                legacy: {
                  full_text: "Nice photo",
                  conversation_id_str: "111",
                  in_reply_to_status_id_str: "111",
                  favorite_count: 4,
                  reply_count: 1,
                  created_at: "Wed Oct 10 20:19:24 +0000 2018"
                },
                core: { user_results: { result: { legacy: { screen_name: "fan", name: "Fan" } } } }
              } } } }
            },
            {
              entryId: "cursor-bottom-1",
              content: { cursorType: "Bottom", value: "CURSOR1" }
            }
          ]
        }]
      }
    }
  };
  const parsed = api.readRepliesFromTweetDetail(body, "111");
  assert.equal(parsed.replies.length, 1);
  assert.equal(parsed.replies[0].id, "501");
  assert.equal(parsed.replies[0].handle, "@fan");
  assert.equal(parsed.replies[0].text, "Nice photo");
  assert.equal(parsed.cursor, "CURSOR1");
  assert.equal(api.readRepliesCopy("empty").title, "No replies yet");
  assert.equal(api.readRepliesCopy("error").title, "Replies couldn't be loaded");
  assert.match(content, /readRepliesFromTweetDetail\(capturedTweetBodies/);
  assert.match(content, /readFocalFromTweetDetail/);
  assert.doesNotMatch(content, /gqlTimeline\("TweetDetail"/);
  assert.match(content, /statsCommentTweetDetailPlan/);
  assert.match(content, /statsCommentConversationPlan/);
  assert.match(content, /text: "Load more"/);
});

test("Back to Read restores scroll and Escape steps out of detail", () => {
  assert.deepEqual(api.readDetailBackState(240), { scrollTop: 240 });
  assert.equal(api.readDetailBackState(-3).scrollTop, 0);
  assert.equal(api.readDetailEscapeAction({ detailOpen: true }), "back-to-read");
  assert.equal(api.readDetailEscapeAction({ detailOpen: true, lightbox: true }), "keep");
  assert.equal(api.readDetailEscapeAction({ detailOpen: false }), "none");
  assert.match(content, /function backToReadList\(/);
  assert.match(content, /text: "Back to Read"/);
  assert.match(content, /wrap\.scrollTop = saved\.scrollTop/);
  assert.match(content, /function openReadFromMosaic\(/);
  assert.match(content, /openReadDetail\(readFocusPost\)/);
  assert.match(css, /\.xvt-read-detail/);
  assert.match(css, /\.xvt-read-back-btn/);
  assert.match(mobile, /\.xvt-read-back-btn/);
});

test("Read detail Previous and Next walk the current list and stop at the ends", () => {
  const posts = [{ id: "11" }, { id: "22" }, { id: "33" }, { id: "22" }];
  assert.deepEqual(api.readDetailNavPlan(posts, "11"), {
    inList: true, index: 0, total: 3, prevId: "", nextId: "22", canPrev: false, canNext: true, label: "1 of 3"
  });
  assert.deepEqual(api.readDetailNavPlan(posts, "22"), {
    inList: true, index: 1, total: 3, prevId: "11", nextId: "33", canPrev: true, canNext: true, label: "2 of 3"
  });
  assert.deepEqual(api.readDetailNavPlan(posts, "33"), {
    inList: true, index: 2, total: 3, prevId: "22", nextId: "", canPrev: true, canNext: false, label: "3 of 3"
  });
  assert.equal(api.readDetailNavPlan(posts, "99").inList, false);
  assert.equal(api.readDetailNavPlan(posts, "99").label, "");
  assert.equal(api.readDetailNavKeyAction({ detailOpen: true, key: "ArrowLeft" }), "prev");
  assert.equal(api.readDetailNavKeyAction({ detailOpen: true, key: "ArrowRight" }), "next");
  assert.equal(api.readDetailNavKeyAction({ detailOpen: true, key: "ArrowRight", typing: true }), "none");
  assert.equal(api.readDetailNavKeyAction({ detailOpen: true, key: "ArrowLeft", modalOpen: true }), "none");
  assert.equal(api.readDetailNavKeyAction({ detailOpen: false, key: "ArrowRight" }), "none");
  assert.match(content, /text: "Previous"/);
  assert.match(content, /text: "Next"/);
  assert.match(content, /function goReadDetailNav\(/);
  assert.match(content, /function syncReadDetailNav\(/);
  assert.match(content, /openReadDetail\(post\)/);
  assert.match(content, /loadReadReplies\(true\)/);
  assert.match(content, /wrap\.scrollTop = 0/);
  assert.match(content, /readDetailNavKeyAction\(/);
  assert.match(content, /isTyping\(e\.target\)/);
  assert.match(content, /readDetailModalOpen\(\)/);
  assert.match(content, /text: "Back to Mosaic"/);
  assert.match(css, /\.xvt-read-pager/);
  assert.match(css, /\.xvt-read-nav-btn:disabled/);
  assert.match(mobile, /\.xvt-read-nav-btn/);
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
  assert.match(content, /ssSet\(SS_VIEW_MODE, next\)/);
  assert.match(content, /function persistViewMode\(/);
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

test("Read Like and Repost toggle state, counts, and undo cleanly", () => {
  const liked = api.toggleReadLikeState({ hasLike: true, count: 12 });
  assert.equal(liked.liked, true);
  assert.equal(liked.pressed, true);
  assert.equal(liked.label, "Liked · 13");
  assert.equal(liked.ariaLabel, "Unlike");
  const unliked = api.toggleReadLikeState({ hasUnlike: true, count: 13 });
  assert.equal(unliked.liked, false);
  assert.equal(unliked.label, "Like · 12");
  const staleUnlike = api.toggleReadLikeState({ liked: true, hasLike: true, graphql: true, count: 1 });
  assert.equal(staleUnlike.liked, false);
  assert.equal(staleUnlike.count, 0);
  assert.equal(staleUnlike.label, "Like");
  const floor = api.toggleReadLikeState({ liked: true, graphql: true, count: 0 });
  assert.equal(floor.liked, false);
  assert.equal(floor.count, 0);
  assert.equal(api.readLikeButtonView(true, true, 0).label, "Liked");
  assert.equal(api.readLikeControlPlan({ graphql: true, liked: false }).action, "graphql");
  assert.equal(api.readLikeControlPlan({ liked: true, hasLike: true, graphql: true }).liked, true);

  const reposted = api.toggleReadRepostState({ hasRetweet: true, count: 1 });
  assert.equal(reposted.reposted, true);
  assert.equal(reposted.label, "Reposted · 2");
  assert.equal(reposted.ariaLabel, "Undo repost");
  const unreposted = api.toggleReadRepostState({ hasUnretweet: true, count: 2 });
  assert.equal(unreposted.reposted, false);
  assert.equal(unreposted.label, "Repost · 1");
  assert.equal(api.readRepostControlPlan({ hasUnretweet: true }).testid, "unretweet");

  assert.deepEqual(api.readLikeMutationPlan("111", false), {
    operation: "FavoriteTweet", method: "POST", variables: { tweetId: "111", engagementRequest: null }, resultFields: ["favorite_tweet"]
  });
  assert.equal(api.readLikeMutationPlan("111", true).operation, "UnfavoriteTweet");
  assert.equal(api.readLikeMutationPlan("111", true).variables.tweetId, "111");
  assert.match(content, /function toggleReadRepost\(/);
  assert.match(content, /Repost or undo the repost on X/);
  assert.equal(api.readActionMutationResult({ httpStatus: 200, body: { data: { favorite_tweet: "Done" } } }, ["favorite_tweet"]).ok, true);
  assert.equal(api.readActionMutationResult({ httpStatus: 200, body: { errors: [{ message: "no" }] } }, ["favorite_tweet"]).ok, false);
  assert.equal(api.readSignedOutMessage("like"), "Sign in to X to like this post.");
  assert.match(content, /FavoriteTweet: \["lI07N6Otwv1PhnEgXILM7A"/);
  assert.match(content, /likeButtonControlUnfavoriteMutation/);
  assert.doesNotMatch(content, /runReadGraphqlAction\(readRepostMutationPlan/);
  assert.match(content, /function toggleWatchLike\(/);
  assert.match(content, /readLikeMutationPlan\(id, liked\)/);
  assert.match(content, /function toggleReadLike\(/);
  assert.match(content, /function toggleReadRepost\(/);
  assert.match(content, /clickNativeReadLike/);
  assert.match(content, /CreateTweet/);
});

test("Read Like and Repost mutations succeed and fail through the session transport", async () => {
  const calls = [];
  const liked = await api.runReadActionMutation(api.readLikeMutationPlan("111", false), async (request) => {
    calls.push(request);
    return { httpStatus: 200, body: { data: { favorite_tweet: "Done" } } };
  });
  assert.equal(liked.ok, true);
  assert.equal(calls[0].operation, "FavoriteTweet");
  assert.equal(api.readReplyComposerUrl("111", "Nice post"), "https://x.com/compose/post?in_reply_to=111&text=Nice+post");
  assert.match(content, /timelineuserbioautotranslationrelayprovider/);
  assert.match(content, /client-web/);
  assert.match(content, /watchLikedIds/);
  assert.match(content, /function watchBookmarkPlan\(/);
  assert.match(content, /function watchChromeControl\(/);
  assert.match(content, /#xvt-watch-meta, #xvt-theater-bar, #xvt-overlay/);
});

test("Read Reply composer validates text, posting, and signed-out state", () => {
  assert.equal(api.readReplyComposerPlan({ text: "   " }).reason, "empty");
  assert.equal(api.readReplyComposerPlan({ text: "Hello" }).ok, true);
  assert.equal(api.readReplyComposerPlan({ text: "Hello", posting: true }).reason, "busy");
  assert.equal(api.readReplyComposerPlan({ text: "Hello", signedIn: false }).reason, "signed-out");
  assert.equal(api.readReplyComposerPlan({ text: "Hello", signedIn: false }).message, "Sign in to X to reply.");
  assert.match(content, /function buildReadReplyComposer\(/);
  assert.match(content, /function submitReadReply\(/);
  assert.match(content, /Write a reply/);
  assert.match(content, /Finish the reply in the X composer/);
  assert.match(content, /xvt-read-reply-box/);
  assert.match(css, /\.xvt-read-reply-box/);
  assert.match(css, /\.xvt-read-reply-input/);
  assert.match(mobile, /\.xvt-read-reply-send/);
});

test("Read replies on Home or other feeds never use the standalone composer", async () => {
  assert.equal(api.readStatusPathMatchesPost("/home", "111"), false);
  assert.equal(api.readStatusPathMatchesPost("/search?q=morphx", "111"), false);
  assert.equal(api.readStatusPathMatchesPost("/ada", "111"), false);
  assert.equal(api.readStatusPathMatchesPost("/ada/status/222", "111"), false);
  assert.equal(api.readStatusPathMatchesPost("/ada/status/1110", "111"), false);
  assert.equal(api.readStatusPathMatchesPost("/ada/status/111", "111"), true);
  assert.equal(api.readStatusPathMatchesPost("/i/status/111/photo/1", "111"), true);

  const home = api.readReplySubmitPlan({ text: "Nice post", signedIn: true, postId: "111", pathname: "/home" });
  assert.equal(home.ok, true);
  assert.equal(home.primary, "composer");
  assert.equal(home.allowDomFallback, false);
  assert.equal(home.mutation, null);
  assert.match(home.url, /compose\/post\?/);
  assert.match(home.url, /in_reply_to=111/);
  assert.match(home.url, /text=Nice\+post/);

  const search = api.readReplySubmitPlan({ text: "From search", signedIn: true, postId: "111", pathname: "/search" });
  assert.equal(search.primary, "composer");
  assert.match(search.url, /in_reply_to=111/);

  const status = api.readReplySubmitPlan({ text: "On status", signedIn: true, postId: "111", pathname: "/ada/status/111" });
  assert.equal(status.primary, "composer");
  assert.equal(status.allowDomFallback, false);

  const submitUi = content.slice(content.indexOf("async function submitReadReply"), content.indexOf("function syncReadActions"));
  assert.match(submitUi, /openOnXSurface\(submit\.url\)/);
  assert.doesNotMatch(submitUi, /CreateTweet/);
  assert.doesNotMatch(submitUi, /runReadGraphqlAction/);
});

test("Read Like, Repost, and Reply clicks do not open detail by accident", () => {
  assert.deepEqual(api.readCardActionClickPlan("like"), { openDetail: false, focusComposer: false, stopCardOpen: true });
  assert.deepEqual(api.readCardActionClickPlan("repost"), { openDetail: false, focusComposer: false, stopCardOpen: true });
  assert.deepEqual(api.readCardActionClickPlan("reply"), { openDetail: true, focusComposer: true, stopCardOpen: true });
  assert.equal(api.readArticleClickOpensDetail({ interactive: true }), false);
  const articleUi = content.slice(content.indexOf("function buildReadArticle"), content.indexOf("function renderReadList"));
  assert.match(articleUi, /xvt-read-like/);
  assert.match(articleUi, /xvt-read-repost/);
  assert.match(articleUi, /xvt-read-reply-btn/);
  assert.match(articleUi, /toggleReadLike\(post, likeBtn\)/);
  assert.match(articleUi, /toggleReadRepost\(post, repostBtn\)/);
  assert.match(articleUi, /openReadDetail\(post, \{ focusReply: plan\.focusComposer \}\)/);
  assert.match(articleUi, /stopPropagation\(\)/);
  assert.match(articleUi, /pluginSurfaceButtons\("read-card"/);
  assert.match(content, /readDetail\.append\(buildReadReplyComposer\(\)\)/);
  assert.match(content, /readReplyFocusPending/);
  assert.match(content, /focusReadReplyComposer\(\)/);
  assert.match(css, /\.xvt-read-like\.xvt-liked/);
  assert.match(css, /\.xvt-read-repost\.xvt-reposted/);
  assert.match(mobile, /\.xvt-read-like/);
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

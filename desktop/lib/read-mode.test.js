const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadReadMode() {
  const marker = "/* READ_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* READ_MODE_END */");
  assert.ok(start !== -1 && end > start, "read mode policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { normalizeViewMode, viewModeLabel, preservePostText, mediaToggleLabel, mediaCounts, snapshotReadPost, canJoinReadThread, groupReadThreads, readSearchPlan, readSaveSnapshot, formatQuietCount, readMetricLine, readArticleClickOpensDetail, readDetailEscapeAction, readDetailBackState, readDetailNavPlan, readDetailNavKeyAction, readRepliesCopy, snapshotReadReply, readRepliesFromTweetDetail, mediaUrlKey, isVideoThumbUrl, readGalleryPhotos, SS_VIEW_MODE };"
  )();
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
  const snap = api.snapshotReadPost(textPost);
  assert.equal(snap.text, "First line\nSecond line");
  assert.equal(snap.longform, false);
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
  assert.equal(api.readMetricLine(textPost), "3 replies · 1 reposts · 12 likes");
  assert.equal(api.formatQuietCount(1500), "1.5K");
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
  assert.match(content, /gqlTimeline\("TweetDetail"/);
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
  assert.match(content, /ssSet\(SS_VIEW_MODE, viewMode\)/);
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

test("mode names and Read UI strings stay Watch, Read, and Mosaic", () => {
  const start = content.indexOf("/* READ_MODE_START */");
  const ui = content.slice(content.indexOf("xvt-mode-switch") - 400, content.indexOf("xvt-mode-switch") + 1200);
  const readUi = content.slice(content.indexOf("function buildReadArticle"), content.indexOf("function renderReadList"));
  for (const chunk of [ui, readUi, css.slice(css.indexOf("Read mode"))]) {
    assert.doesNotMatch(chunk, /YouTube|Pinterest|TikTok|Reddit/i);
  }
  assert.doesNotMatch(content.slice(start, content.indexOf("/* READ_MODE_END */")), /YouTube|Pinterest|TikTok|Reddit/i);
});

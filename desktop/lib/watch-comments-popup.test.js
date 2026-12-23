const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadPopup() {
  const marker = "/* WATCH_COMMENTS_POPUP_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* WATCH_COMMENTS_POPUP_END */");
  assert.ok(start !== -1 && end > start, "watch comments popup policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { watchCommentsCaptionText, watchCommentsButtonLabel, watchCommentsPopupLayout, watchCommentsThemeName, watchCommentsPostSnapshot, watchCommentsRepliesView, watchCommentsOpenPlan, watchCommentsClosePlan, watchCommentsDismissPlan, watchCommentsEscapePlan };"
  )();
}

function loadReadReplies() {
  const marker = "/* READ_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* READ_MODE_END */");
  assert.ok(start !== -1 && end > start, "read mode policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { readRepliesFromTweetDetail, snapshotReadReply };"
  )();
}

function fnBody(src, name) {
  const sig = "function " + name + "(";
  const start = src.indexOf(sig);
  assert.ok(start !== -1, "missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  let quote = "";
  for (; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === quote && src[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      i = close === -1 ? src.length : close + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

const api = loadPopup();
const readApi = loadReadReplies();

const longCaption = [
  "Launch day at the cape this morning.",
  "The full caption stays intact, including this second line and a third line that the Watch Stage bar would otherwise clip after two lines of preview text."
].join("\n");

test("the Watch comments button shows a reply count when one is available", () => {
  assert.equal(api.watchCommentsButtonLabel(0), "Comments");
  assert.equal(api.watchCommentsButtonLabel(null), "Comments");
  assert.equal(api.watchCommentsButtonLabel(18), "Comments (18)");
  assert.equal(api.watchCommentsButtonLabel("18"), "Comments (18)");
  assert.match(content, /id: "xvt-watch-comments"/);
  assert.match(content, /xvt-watch-comments-btn/);
  assert.match(content, /title: "Full comments"/);
  assert.match(content, /watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchCommentsBtn/);
  assert.match(fnBody(content, "toggleWatchCommentsPopup"), /openWatchCommentsPopup/);
  assert.match(fnBody(content, "updateWatchCommentsButton"), /watchCommentsButtonLabel/);
});

test("clicking Comments opens the popup even when the Watch caption is truncated", () => {
  const open = api.watchCommentsOpenPlan({ watching: true });
  assert.deepEqual(open, { open: true, loadReplies: true, pauseVideo: false, keepTime: true });
  assert.equal(api.watchCommentsOpenPlan({ watching: false }).open, false);
  assert.match(css, /\.xvt-watch-caption\s*\{[^}]*-webkit-line-clamp:\s*2/);
  assert.match(fnBody(content, "openWatchCommentsPopup"), /watchCommentsOpenPlan/);
  assert.match(fnBody(content, "openWatchCommentsPopup"), /loadWatchCommentsReplies\(true\)/);
  assert.match(content, /watchCommentsBtn\.addEventListener\("click"/);
  assert.match(content, /toggleWatchCommentsPopup\(\)/);
});

test("the popup keeps the full untruncated caption, author, handle, and time", () => {
  assert.equal(api.watchCommentsCaptionText("First line\nSecond line\n\n\nThird  "), "First line\nSecond line\n\nThird");
  const snap = api.watchCommentsPostSnapshot({
    id: "111",
    url: "https://x.com/ada/status/111",
    handle: "ada",
    name: "Ada Lovelace",
    timeText: "2h",
    caption: "Launch day at the cape this morning.",
    captionFull: longCaption,
    replies: 18
  });
  assert.equal(snap.name, "Ada Lovelace");
  assert.equal(snap.handle, "@ada");
  assert.equal(snap.timeText, "2h");
  assert.equal(snap.text, longCaption);
  assert.ok(snap.text.includes("\n"));
  assert.ok(snap.text.length > snap.text.split("\n")[0].length);
  assert.equal(snap.replies, 18);
  const render = fnBody(content, "renderWatchCommentsPopup");
  assert.match(render, /xvt-watch-comments-caption/);
  assert.match(render, /post\.text/);
  assert.match(render, /post\.name/);
  assert.match(render, /post\.handle/);
  assert.match(render, /post\.timeText/);
  assert.match(fnBody(content, "currentWatchCommentsPost"), /captionFull/);
  assert.match(fnBody(content, "currentWatchCommentsPost"), /tweetTextNodes/);
});

test("the popup closes from the × button, the backdrop, and Escape", () => {
  assert.deepEqual(api.watchCommentsDismissPlan("close"), { close: true });
  assert.deepEqual(api.watchCommentsDismissPlan("backdrop"), { close: true });
  assert.deepEqual(api.watchCommentsDismissPlan("escape"), { close: true });
  assert.deepEqual(api.watchCommentsDismissPlan("dialog"), { close: false });
  assert.deepEqual(api.watchCommentsClosePlan(), { open: false, restoreTime: false, resumeIfPlaying: true });
  assert.deepEqual(api.watchCommentsEscapePlan({ popupOpen: true, commentsOpen: false }), {
    closePopup: true, closeComments: false, leaveWatch: false
  });
  assert.equal(api.watchCommentsEscapePlan({ popupOpen: false, commentsOpen: true }).closeComments, true);
  assert.match(content, /aria-label": "Close comments"/);
  assert.match(content, /watchCommentsCloseBtn\.addEventListener\("click"/);
  assert.match(content, /watchCommentsDismissPlan\("close"\)/);
  assert.match(content, /watchCommentsBackdrop\.addEventListener\("click"/);
  assert.match(content, /watchCommentsDismissPlan\("backdrop"\)/);
  assert.match(content, /watchCommentsDismissPlan\("escape"\)/);
  assert.match(content, /closeWatchCommentsPopup\(\)/);
  assert.match(fnBody(content, "closeWatchCommentsPopup"), /watchCommentsClosePlan/);
});

test("Watch comments load TweetDetail replies with loading, empty, and error states", () => {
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
                  full_text: "Nice video",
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
  const parsed = readApi.readRepliesFromTweetDetail(body, "111");
  assert.equal(parsed.replies.length, 1);
  assert.equal(parsed.replies[0].text, "Nice video");
  assert.equal(parsed.replies[0].handle, "@fan");
  assert.equal(api.watchCommentsRepliesView({ loading: true, replies: [] }).kind, "loading");
  assert.equal(api.watchCommentsRepliesView({ loading: true, replies: [] }).title, "Loading replies…");
  assert.equal(api.watchCommentsRepliesView({ replies: [] }).kind, "empty");
  assert.equal(api.watchCommentsRepliesView({ replies: [] }).title, "No replies yet");
  assert.equal(api.watchCommentsRepliesView({ error: "error", replies: [] }).kind, "error");
  assert.equal(api.watchCommentsRepliesView({ replies: parsed.replies }).kind, "ready");
  assert.equal(api.watchCommentsRepliesView({ replies: parsed.replies }).title, "Comments (1)");

  const load = fnBody(content, "loadWatchCommentsReplies");
  assert.match(load, /gqlTimeline\("TweetDetail"/);
  assert.match(load, /statsCommentTweetDetailPlan/);
  assert.match(load, /readRepliesFromTweetDetail/);
  assert.match(load, /statsCommentConversationPlan/);
  const render = fnBody(content, "renderWatchCommentsPopup");
  assert.match(render, /watchCommentsRepliesView/);
  assert.match(render, /buildWatchCommentsReply/);
  assert.match(fnBody(content, "buildWatchCommentsReply"), /el\("div", \{ class: "xvt-watch-comments-reply"/);
  assert.match(render, /Open on X/);
  assert.match(content, /text: "Open on X"/);
});

test("the popup sits over the Watch Stage video and stays usable on phone, tablet, and desktop", () => {
  assert.equal(api.watchCommentsPopupLayout(390), "sheet");
  assert.equal(api.watchCommentsPopupLayout(599), "sheet");
  assert.equal(api.watchCommentsPopupLayout(768), "overlay");
  assert.equal(api.watchCommentsPopupLayout(1024), "overlay");
  assert.equal(api.watchCommentsPopupLayout(1280), "overlay");
  assert.match(css, /#xvt-watch-comments-popup\s*\{[^}]*top:\s*56px/);
  assert.match(css, /#xvt-watch-comments-popup\s*\{[^}]*bottom:\s*76px/);
  assert.match(css, /\.xvt-watch-comments-dialog\s*\{[^}]*width:\s*min\(640px,\s*100%\)/);
  assert.match(css, /@media \(max-width: 599px\)[\s\S]*#xvt-watch-comments-popup[\s\S]*padding:\s*0/);
  assert.match(css, /\.xvt-watch-comments-backdrop\s*\{[^}]*background:\s*rgba\(0,\s*0,\s*0,\s*0\.46\)/);
  assert.match(mobile, /#xvt-watch-comments-popup/);
  assert.match(mobile, /--xvt-stage-top/);
  assert.match(mobile, /--xvt-stage-bottom/);
});

test("the comments popup supports light and dark themes and keeps MorphX UI wording", () => {
  assert.equal(api.watchCommentsThemeName({ prefersLight: true }), "light");
  assert.equal(api.watchCommentsThemeName({ luminance: 0.9 }), "light");
  assert.equal(api.watchCommentsThemeName({ luminance: 0.1 }), "dark");
  assert.equal(api.watchCommentsThemeName({ forced: "dark", prefersLight: true }), "dark");
  assert.match(css, /#xvt-watch-comments-popup\.xvt-theme-light/);
  assert.match(css, /prefers-color-scheme:\s*light/);
  assert.match(fnBody(content, "applyWatchCommentsChrome"), /watchCommentsPageTheme/);
  assert.match(fnBody(content, "watchCommentsPageTheme"), /watchCommentsThemeName/);
  assert.match(fnBody(content, "watchCommentsPageTheme"), /document\.documentElement/);
  assert.doesNotMatch(fnBody(content, "watchCommentsPageTheme"), /document\.body/);
  const start = content.indexOf("/* WATCH_COMMENTS_POPUP_START */");
  const end = content.indexOf("/* WATCH_COMMENTS_POPUP_END */");
  const ui = content.slice(content.indexOf("watchCommentsBtn = el"), content.indexOf("watchCommentsBtn = el") + 1800);
  const popupUi = content.slice(content.indexOf("watchCommentsBackdrop = el"), content.indexOf("watchCommentsBackdrop = el") + 2200);
  for (const chunk of [content.slice(start, end), ui, popupUi, css.slice(css.indexOf("Watch comments popup"))]) {
    assert.doesNotMatch(chunk, /YouTube|Pinterest|TikTok|Reddit/i);
  }
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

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

function loadCaptionHelper() {
  const start = content.indexOf("function watchCommentsCaptionText(");
  assert.ok(start !== -1, "caption helper missing");
  const body = fnBody(content, "watchCommentsCaptionText") + "\n" + fnBody(content, "uniquePostTextChunks");
  return new Function(body + "\nreturn { watchCommentsCaptionText, uniquePostTextChunks };")();
}

const api = loadCaptionHelper();

test("Watch Stage keeps the top-bar Comments button and right slide-out drawer", () => {
  assert.match(content, /class: "xvt-btn xvt-comments-btn"/);
  assert.match(content, /title: "Show comments"/);
  assert.match(content, /id: "xvt-comments-drawer"/);
  assert.match(content, /commentsBtn\.addEventListener\("click"/);
  assert.match(fnBody(content, "toggleComments"), /openComments/);
  assert.match(fnBody(content, "openComments"), /commentsDrawer\.classList\.add\("xvt-open"\)/);
  assert.match(fnBody(content, "closeComments"), /commentsDrawer\.classList\.remove\("xvt-open"\)/);
  assert.match(content, /theaterFull,\s*commentsBtn/);
  assert.match(css, /#xvt-comments-drawer/);
  assert.match(css, /#xvt-comments-drawer\.xvt-open/);
  assert.match(mobile, /#xvt-comments-drawer/);
  assert.match(content, /escapeWhileWatchingPlan/);
  assert.match(content, /if \(escapePlan\.closeComments\) \{ e\.preventDefault\(\); closeComments\(\); return; \}/);
});

test("the duplicate bottom Comments button and centered popup are gone", () => {
  assert.doesNotMatch(content, /xvt-watch-comments/);
  assert.doesNotMatch(content, /watchCommentsBtn/);
  assert.doesNotMatch(content, /watchCommentsPopup/);
  assert.doesNotMatch(content, /closeWatchCommentsPopup/);
  assert.doesNotMatch(content, /openWatchCommentsPopup/);
  assert.doesNotMatch(content, /toggleWatchCommentsPopup/);
  assert.doesNotMatch(content, /WATCH_COMMENTS_POPUP/);
  assert.doesNotMatch(content, /title: "Full comments"/);
  assert.match(content, /watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchShareBtn, watchFullLinkBtn\]/);
  assert.doesNotMatch(content, /watchRemoveBtn, watchCommentsBtn/);
  assert.doesNotMatch(css, /xvt-watch-comments/);
  assert.doesNotMatch(mobile, /xvt-watch-comments/);
});

test("Watch captions still keep a cleaned full-text snapshot", () => {
  assert.equal(api.watchCommentsCaptionText("First line\nSecond line\n\n\nThird  "), "First line\nSecond line\n\nThird");
  assert.deepEqual(api.uniquePostTextChunks([
    "Been shipping fast on MorphX…",
    "Been shipping fast on MorphX and the rest of the post."
  ]), ["Been shipping fast on MorphX and the rest of the post."]);
  assert.deepEqual(api.uniquePostTextChunks(["Same post text", "Same post text"]), ["Same post text"]);
  assert.match(content, /captionFull = watchCommentsCaptionText/);
  assert.match(content, /uniquePostTextChunks/);
  const ui = content.slice(content.indexOf("commentsBtn = el"), content.indexOf("commentsBtn = el") + 900);
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf("slide-out Comments drawer")), /YouTube|Pinterest|TikTok|Reddit/i);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { safeExternalWindowUrl, externalWindowOptions, EXTERNAL_WINDOW_WIDTH, EXTERNAL_WINDOW_HEIGHT } = require("./external-window");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const preload = fs.readFileSync(path.join(root, "desktop", "preload.js"), "utf8");
const main = fs.readFileSync(path.join(root, "desktop", "main.js"), "utf8");
const androidBridge = fs.readFileSync(path.join(root, "android/app/src/main/java/com/steveknowsweb/xvideotube/XvtJsBridge.kt"), "utf8");
const androidMain = fs.readFileSync(path.join(root, "android/app/src/main/java/com/steveknowsweb/xvideotube/MainActivity.kt"), "utf8");

function loadPolicy() {
  const start = content.indexOf("/* WATCH_FULL_LINK_POLICY_START */");
  const end = content.indexOf("/* WATCH_FULL_LINK_POLICY_END */");
  assert.ok(start !== -1 && end > start, "watch full-link policy block missing");
  const body = content.slice(start + "/* WATCH_FULL_LINK_POLICY_START */".length, end);
  return new Function(
    body + "\nreturn { watchFullLinkHandle, watchFullLinkHandlesMatch, watchFullLinkSafeHttpUrl, watchFullLinkHostName, watchFullLinkKeepUrl, watchFullLinkFromUrls, watchFullLinkUrlsFromParts, watchFullLinkFromReplies, watchFullLinkButtonView, watchFullLinkLookupPlan };"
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

const policy = loadPolicy();

test("same-author handle matching is case-insensitive and ignores other users", () => {
  assert.equal(policy.watchFullLinkHandlesMatch("@Ada", "ada"), true);
  assert.equal(policy.watchFullLinkHandlesMatch("ADA", "@ada"), true);
  assert.equal(policy.watchFullLinkHandlesMatch("ada", "bob"), false);
  assert.equal(policy.watchFullLinkHandlesMatch("", "ada"), false);
  const replies = [
    { handle: "bob", urls: ["https://example.com/from-bob"] },
    { handle: "@Ada", urls: ["https://example.com/full-cut"] },
    { handle: "ada", urls: ["https://example.com/later"] }
  ];
  assert.equal(policy.watchFullLinkFromReplies(replies, "@ada", "111"), "https://example.com/full-cut");
  assert.equal(policy.watchFullLinkFromReplies(replies, "grace", "111"), "");
});

test("link extraction keeps http(s) destinations and skips media, self, mention, and script links", () => {
  assert.equal(policy.watchFullLinkKeepUrl("https://example.com/full-cut", "111"), "https://example.com/full-cut");
  assert.equal(policy.watchFullLinkKeepUrl("http://example.com/a", "111"), "http://example.com/a");
  assert.equal(policy.watchFullLinkKeepUrl("https://pic.x.com/media/abc", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://pbs.twimg.com/media/abc.jpg", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://x.com/ada/status/111", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://twitter.com/ada/status/111?s=20", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://x.com/i/status/111", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://x.com/i/article/99", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://x.com/hashtag/film", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("https://x.com/ada", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("javascript:alert(1)", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("data:text/html,hi", "111"), "");
  assert.equal(policy.watchFullLinkKeepUrl("file:///tmp/x", "111"), "");
  assert.equal(policy.watchFullLinkFromUrls([
    "javascript:alert(1)",
    "https://pic.x.com/x",
    "https://x.com/ada/status/111",
    "https://docs.example.com/watch"
  ], "111"), "https://docs.example.com/watch");
  assert.equal(policy.watchFullLinkHostName("https://www.example.com/full-cut"), "example.com");
  assert.deepEqual(
    policy.watchFullLinkUrlsFromParts([
      { kind: "mention", handle: "ada" },
      { kind: "hashtag", tag: "film" },
      { kind: "url", url: "https://example.com/full-cut" }
    ]),
    ["https://example.com/full-cut"]
  );
});

test("the Full link button stays hidden until a real URL is cached", () => {
  assert.deepEqual(policy.watchFullLinkButtonView({}), {
    visible: false, label: "Full link ↗", title: "", host: "", href: ""
  });
  assert.equal(policy.watchFullLinkButtonView({ url: "javascript:alert(1)", statusId: "111" }).visible, false);
  const shown = policy.watchFullLinkButtonView({ url: "https://www.example.com/full-cut", statusId: "111" });
  assert.equal(shown.visible, true);
  assert.equal(shown.label, "Full link ↗");
  assert.equal(shown.host, "example.com");
  assert.equal(shown.title, "https://www.example.com/full-cut");
  assert.equal(shown.href, "https://www.example.com/full-cut");
});

test("lookup uses cache first, then DOM, and fetches GraphQL only when needed", () => {
  assert.deepEqual(policy.watchFullLinkLookupPlan({ statusId: "111", cachedUrl: "https://example.com/full-cut" }), {
    scanDom: false, fetchGraphql: false, show: true
  });
  assert.deepEqual(policy.watchFullLinkLookupPlan({ statusId: "111" }), {
    scanDom: true, fetchGraphql: true, show: false
  });
  assert.deepEqual(policy.watchFullLinkLookupPlan({ statusId: "111", graphqlPending: true }), {
    scanDom: true, fetchGraphql: false, show: false
  });
  assert.deepEqual(policy.watchFullLinkLookupPlan({ statusId: "111", graphqlDone: true }), {
    scanDom: true, fetchGraphql: false, show: false
  });
  assert.deepEqual(policy.watchFullLinkLookupPlan({}), {
    scanDom: false, fetchGraphql: false, show: false
  });
});

test("desktop pop-out IPC allows only http and https URLs", () => {
  assert.equal(safeExternalWindowUrl("https://example.com/full-cut"), "https://example.com/full-cut");
  assert.equal(safeExternalWindowUrl("http://example.com/full-cut"), "http://example.com/full-cut");
  assert.equal(safeExternalWindowUrl("javascript:alert(1)"), "");
  assert.equal(safeExternalWindowUrl("file:///etc/passwd"), "");
  assert.equal(safeExternalWindowUrl("data:text/html,hi"), "");
  assert.equal(safeExternalWindowUrl(""), "");
  const options = externalWindowOptions();
  assert.equal(options.width, EXTERNAL_WINDOW_WIDTH);
  assert.equal(options.height, EXTERNAL_WINDOW_HEIGHT);
  assert.equal(options.width, 1100);
  assert.equal(options.height, 760);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.contextIsolation, true);
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.preload, undefined);
});

test("Watch Stage wires the Full link button, cache, and platform openers", () => {
  assert.match(content, /id: "xvt-watch-full-link"/);
  assert.match(content, /text: "Full link ↗"/);
  assert.match(content, /watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchShareBtn, watchFullLinkBtn/);
  assert.match(fnBody(content, "scheduleWatchFullLinkLookup"), /watchFullLinkCache/);
  assert.match(fnBody(content, "scheduleWatchFullLinkLookup"), /gqlTimeline|fetchWatchFullLinkGraphql/);
  assert.match(fnBody(content, "fetchWatchFullLinkGraphql"), /TweetDetail/);
  assert.match(fnBody(content, "openWatchFullLink"), /openExternalWindow/);
  assert.match(fnBody(content, "openWatchFullLink"), /window\.open\(url, "_blank", "noopener,noreferrer"\)/);
  assert.match(fnBody(content, "paintWatchFullLinkButton"), /hidden = !view\.visible/);
  assert.match(css, /#xvt-watch-full-link/);
  assert.match(css, /\.xvt-watch-full-link-host/);
  assert.match(css, /@media \(max-width: 1400px\) \{[\s\S]*\.xvt-watch-actions \{[\s\S]*flex-wrap:\s*wrap/);
  assert.match(css, /@media \(max-width: 1400px\) \{[\s\S]*#xvt-watch-full-link \{ max-width: 100%; \}/);
  assert.match(preload, /openExternalWindow/);
  assert.match(preload, /xvt-open-external-window/);
  assert.match(main, /xvt-open-external-window/);
  assert.match(main, /safeExternalWindowUrl/);
  assert.match(main, /will-navigate/);
  assert.match(androidBridge, /fun openExternalWindow/);
  assert.match(androidMain, /openFullLinkWindow/);
  const ui = content.slice(content.indexOf("watchFullLinkBtn = el"), content.indexOf("watchFullLinkBtn = el") + 900);
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf("#xvt-watch-full-link"), css.indexOf("#xvt-watch-full-link") + 500), /YouTube|Pinterest|TikTok|Reddit/i);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const TIP = "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01";
const OLD_TIP = "https://buy.stripe.com/eVq3cw2gr7jVcQ1d1xaIM00";

function loadFeatures() {
  const marker = "/* XVT_FEATURES_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* XVT_FEATURES_END */");
  assert.ok(start !== -1 && end > start, "feature policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { normalizeLibrary, createCategory, renameCategory, deleteCategory, categoryIdsForVideo, toggleVideoInCategory, videosForFilter, exportLibrary, importLibrary, storageWritePlan, storageFailurePlan, pickNewerLibrary, homeClickPlan, likeControlPlan, likeButtonView, toggleLikeView, bookmarkControlPlan, bookmarkButtonView, toggleBookmarkView, emptyLibrary, versionLabel };"
  )();
}

const api = loadFeatures();
const video = {
  id: "1234567890",
  url: "https://x.com/ada/status/1234567890",
  handle: "@ada",
  name: "Ada",
  caption: "A short film",
  poster: "https://pbs.twimg.com/poster.jpg",
  avatar: "",
  duration: "1:02",
  timeText: "2h"
};

function saved(name, id, now) {
  const created = api.createCategory(api.emptyLibrary(), name, id, now);
  assert.equal(created.error, null);
  return created.library;
}

test("saved categories can be created, renamed, and deleted", () => {
  let lib = saved("Films", "films", 10);
  assert.equal(api.createCategory(lib, "   ", "x", 11).error, "Enter a category name.");
  assert.equal(api.createCategory(lib, "films", "other", 11).error, "A category with that name already exists.");
  const renamed = api.renameCategory(lib, "films", "Movies", 12);
  assert.equal(renamed.error, null);
  assert.equal(renamed.library.categories[0].name, "Movies");
  assert.equal(api.renameCategory(renamed.library, "films", "", 13).error, "Enter a category name.");
  lib = api.createCategory(renamed.library, "Music", "music", 14).library;
  lib = api.deleteCategory(lib, "films", 15).library;
  assert.deepEqual(lib.categories.map((c) => c.name), ["Music"]);
});

test("a video can be saved in more than one category and filtered", () => {
  let lib = saved("Films", "films", 1);
  lib = api.createCategory(lib, "Music", "music", 2).library;
  let first = api.toggleVideoInCategory(lib, video, "films", 3);
  assert.equal(first.saved, true);
  lib = api.toggleVideoInCategory(first.library, video, "music", 4).library;
  assert.deepEqual(api.categoryIdsForVideo(lib, video.id).sort(), ["films", "music"]);
  assert.deepEqual(api.videosForFilter(lib, "films").map((v) => v.id), [video.id]);
  assert.deepEqual(api.videosForFilter(lib, "music").map((v) => v.caption), ["A short film"]);
  assert.equal(api.videosForFilter(lib, "*").length, 1);
  lib = api.toggleVideoInCategory(lib, video, "films", 5).library;
  assert.deepEqual(api.categoryIdsForVideo(lib, video.id), ["music"]);
  assert.equal(api.videosForFilter(lib, "films").length, 0);
  lib = api.deleteCategory(lib, "music", 6).library;
  assert.equal(api.videosForFilter(lib, "*").length, 0);
  assert.ok(api.toggleVideoInCategory(lib, { id: "not-a-post" }, "films", 7).error);
});

test("export and import round-trip and merge saved categories", () => {
  let lib = saved("Films", "films", 1);
  lib = api.toggleVideoInCategory(lib, video, "films", 2).library;
  const json = api.exportLibrary(lib, "2026-12-13T00:00:00.000Z");
  const parsed = JSON.parse(json);
  assert.equal(parsed.kind, "xvt-saved-categories");
  assert.equal(parsed.version, 1);
  const restored = api.importLibrary(api.emptyLibrary(), json, 3);
  assert.equal(restored.error, null);
  assert.equal(restored.addedCategories, 1);
  assert.equal(restored.addedVideos, 1);
  assert.equal(api.videosForFilter(restored.library, "films")[0].url, video.url);

  const existing = saved("Films", "other", 4);
  const merged = api.importLibrary(existing, json, 5);
  assert.equal(merged.addedCategories, 0);
  assert.equal(merged.addedVideos, 1);
  assert.deepEqual(api.categoryIdsForVideo(merged.library, video.id), ["other"]);
  assert.equal(merged.library.categories.length, 1);

  assert.match(api.importLibrary(api.emptyLibrary(), "{", 1).error, /JSON/);
  assert.match(api.importLibrary(api.emptyLibrary(), "{\"kind\":\"nope\"}", 1).error, /backup/);
});

test("saved categories use sync when it fits and fall back when it does not", () => {
  const small = saved("Music", "music", 5);
  const synced = api.storageWritePlan(small, { syncAvailable: true });
  assert.equal(synced.area, "sync");
  assert.equal(synced.reason, "ok");
  assert.equal(synced.mirrorLocal, true);
  assert.equal(api.storageWritePlan(small, { syncAvailable: false }).reason, "sync-unavailable");
  assert.equal(api.storageFailurePlan(synced, "").area, "sync");
  assert.equal(api.storageFailurePlan(synced, "QUOTA_BYTES_PER_ITEM quota exceeded").area, "local");

  let heavy = saved("Films", "films", 1);
  for (let i = 0; i < 40; i++) {
    const id = String(1000000000000 + i);
    heavy = api.toggleVideoInCategory(heavy, {
      id,
      url: "https://x.com/a/status/" + id,
      name: "Name " + i,
      handle: "@name",
      caption: "x".repeat(280),
      poster: "https://example.com/" + "p".repeat(200)
    }, "films", 10 + i).library;
  }
  const local = api.storageWritePlan(heavy, { syncAvailable: true });
  assert.equal(local.area, "local");
  assert.equal(local.reason, "quota");
  assert.ok(local.bytes > 7500);

  const older = saved("Old", "old", 1);
  const newer = api.renameCategory(older, "old", "New", 50).library;
  assert.equal(api.pickNewerLibrary(older, newer).categories[0].name, "New");
  assert.equal(api.pickNewerLibrary(newer, null).categories[0].name, "New");
});

test("the home logo clears watch stage, search, and category, and opens Home when needed", () => {
  const onGrid = api.homeClickPlan({ path: "/home", mode: "grid" });
  assert.equal(onGrid.exitTheater, false);
  assert.equal(onGrid.clearSearch, true);
  assert.equal(onGrid.clearCategory, true);
  assert.equal(onGrid.navigateHome, false);
  assert.equal(onGrid.url, "https://x.com/home");

  const watchingHome = api.homeClickPlan({ path: "/home", mode: "theater" });
  assert.equal(watchingHome.exitTheater, true);
  assert.equal(watchingHome.navigateHome, false);

  const watchingPost = api.homeClickPlan({ path: "/ada/status/1234567890", mode: "theater" });
  assert.equal(watchingPost.exitTheater, true);
  assert.equal(watchingPost.navigateHome, true);

  assert.equal(api.homeClickPlan({ path: "/search?q=film", mode: "grid" }).navigateHome, true);
  assert.equal(api.homeClickPlan({ path: "/home/", mode: "grid" }).navigateHome, false);
  assert.equal(api.homeClickPlan({ path: "https://x.com/home", mode: "grid" }).navigateHome, false);
});

test("the Watch Stage like button tracks X and turns the heart red when liked", () => {
  const off = api.likeControlPlan({ hasLike: true, hasUnlike: false });
  assert.equal(off.action, "click");
  assert.equal(off.testid, "like");
  const offView = api.likeButtonView(off.liked, off.available);
  assert.equal(offView.pressed, false);
  assert.equal(offView.label, "Like");
  assert.equal(offView.heart, "currentColor");

  const liked = api.toggleLikeView({ hasLike: true, hasUnlike: false });
  assert.equal(liked.liked, true);
  assert.equal(liked.pressed, true);
  assert.equal(liked.heart, "#f91880");
  assert.equal(liked.ariaLabel, "Unlike");

  const cleared = api.toggleLikeView({ hasLike: false, hasUnlike: true });
  assert.equal(cleared.liked, false);
  assert.equal(cleared.heart, "currentColor");
  assert.equal(api.likeControlPlan({ hasUnlike: true }).testid, "unlike");

  const missing = api.toggleLikeView({});
  assert.equal(missing.available, false);
  assert.equal(missing.heart, "currentColor");
});

test("Bookmark on X clicks X's bookmark control and reflects the bookmarked state", () => {
  const add = api.bookmarkControlPlan({ hasBookmark: true, hasRemove: false });
  assert.equal(add.testid, "bookmark");
  assert.equal(add.bookmarked, false);
  const added = api.toggleBookmarkView({ hasBookmark: true });
  assert.equal(added.bookmarked, true);
  assert.equal(added.label, "Bookmarked on X");
  assert.equal(added.pressed, true);

  const remove = api.bookmarkControlPlan({ hasRemove: true });
  assert.equal(remove.testid, "removeBookmark");
  const removed = api.toggleBookmarkView({ hasRemove: true });
  assert.equal(removed.label, "Bookmark on X");
  assert.equal(removed.bookmarked, false);
  assert.equal(api.bookmarkControlPlan({}).action, "missing");
});

test("the extension UI wires the home logo, like button, saved categories, and bookmark control", () => {
  assert.match(content, /aria-label": "X Video Tube home"/);
  assert.match(content, /class: "xvt-logo-text", text: "Video Tube"/);
  assert.match(content, /id: "xvt-fab"[\s\S]{0,280}logoMark\(\)/);
  assert.match(content, /title: "Back to Video Tube"/);
  assert.match(content, /aria-label": "Back to Video Tube"/);
  assert.doesNotMatch(content, /xvt-fab-label/);
  assert.match(css, /#xvt-fab::after\s*\{[^}]*content:\s*"Back to Video Tube"/);
  assert.match(css, /#xvt-fab:hover::after/);
  assert.match(css, /#xvt-fab:focus-visible::after/);
  assert.match(css, /#xvt-fab \.xvt-logo-mark\s*\{[^}]*width:\s*48px/);
  assert.equal((content.match(/iconPlay\(\)/g) || []).length, 1);
  assert.match(content, /xvt-thumb-play[\s\S]{0,120}iconPlay\(\)/);
  assert.doesNotMatch(content, /xvt-logo-badge/);
  assert.doesNotMatch(css, /xvt-logo-badge/);
  assert.match(fs.readFileSync(path.join(root, "popup.html"), "utf8"), /aria-label="X Video Tube">Video Tube</);
  assert.match(fs.readFileSync(path.join(root, "manifest.json"), "utf8"), /"name": "MorphX: Watch, Read & Mosaic Views for X"/);
  assert.match(fs.readFileSync(path.join(root, "manifest.json"), "utf8"), /"description": "Give x.com a whole new look with Watch \(video grid\), Read \(clean threads\), and Mosaic \(photo wall\)\. Free, open source\."/);
  assert.match(content, /function goHome\(/);
  assert.match(content, /function homeLogo\(/);
  assert.match(content, /id: "xvt-watch-like"/);
  assert.match(content, /function toggleWatchLike\(/);
  assert.match(content, /info\.button\.click\(\)/);
  assert.match(content, /Bookmark on X/);
  assert.match(content, /data-testid="bookmark"/);
  assert.match(content, /data-testid="removeBookmark"/);
  assert.match(content, /function downloadLibrary\(/);
  assert.match(content, /function importLibraryFile\(/);
  assert.match(content, /function storageSyncApi\(/);
  assert.match(content, /aria-label": "Menu"/);
  assert.match(content, /aria-expanded"/);
  assert.match(content, /text: "Back to Normal X"/);
  assert.match(content, /text: "Saved"/);
  assert.match(content, /class: "xvt-menu-item xvt-menu-tip"/);
  assert.match(fs.readFileSync(path.join(root, "content.css"), "utf8"), /\.xvt-menu-item\.xvt-menu-tip[\s\S]*background:\s*#E0245E/);
  assert.match(content, /function tipHeartButton\(/);
  assert.match(content, /class: "xvt-tip-heart"/);
  assert.match(content, /title: TIP_LABEL, "aria-label": TIP_LABEL/);
  assert.match(content, /const TIP_LABEL = "Leave a tip"/);
  assert.match(content, /gridTipBtn, gridMenuBtn/);
  assert.match(content, /watchTipBtn,\s*watchMenuBtn/);
  assert.match(css, /\.xvt-tip-heart\s*\{[^}]*background:\s*#E0245E/);
  assert.match(css, /\.xvt-tip-heart::after\s*\{[^}]*content:\s*"Leave a tip"/);
  assert.match(css, /\.xvt-tip-heart:hover::after/);
  assert.match(fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8"), /\.xvt-tip-heart/);
  assert.match(content, /Help \/ Shortcuts/);
  assert.match(content, /text: "Suggestions & bugs"/);
  assert.match(content, /href: "https:\/\/usemorphx.com"/);
  assert.match(content, /text: "Website"/);
  assert.match(content, /href: "https:\/\/github\.com\/stevel4857\/x-video-tube\/issues\/new\/choose"/);
  assert.match(content, /target: "_blank", rel: "noopener", text: "Suggestions & bugs"/);
  assert.match(fs.readFileSync(path.join(root, ".github/ISSUE_TEMPLATE/config.yml"), "utf8"), /blank_issues_enabled:\s*true/);
  assert.match(fs.readFileSync(path.join(root, ".github/ISSUE_TEMPLATE/bug_report.yml"), "utf8"), /What happened/);
  assert.match(fs.readFileSync(path.join(root, ".github/ISSUE_TEMPLATE/feature_request.yml"), "utf8"), /name: Feature suggestion/);
  assert.match(content, /Export Saved/);
  assert.match(content, /Import Saved/);
  assert.match(content, /function onDocumentDismiss\(/);
  assert.match(content, /class: "xvt-saved-bar"/);
  assert.doesNotMatch(content, /text: "Export"/);
  assert.match(css, /\.xvt-saved-list\s*\{[^}]*flex-direction:\s*row/);
  assert.match(css, /\.xvt-saved-list > \.xvt-chip,\s*\.xvt-saved-pill\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(css, /order:\s*3/);
  assert.match(css, /calc\(100vw - 16px\)/);
  assert.match(fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8"), /xvt-menu-item/);
  assert.match(content, /xvtLibrary/);
  assert.match(content, /class: "xvt-logo"/);
  assert.match(css, /\.xvt-logo:hover/);
  assert.match(css, /cursor:\s*pointer/);
  assert.match(css, /#f91880/);
  assert.match(css, /\.xvt-watch-like\.xvt-liked svg/);
});

test("support links use the dedicated Stripe payment link", () => {
  const files = [
    "content.js",
    "popup.html",
    "README.md",
    "desktop/lib/navigation.js",
    "desktop/scripts/smoke-runner.js",
    "android/app/src/main/java/com/steveknowsweb/xvideotube/NavigationPolicy.kt"
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(text.includes(TIP), rel);
    assert.equal(text.includes(OLD_TIP), false, rel);
  }
});

test("the menu version line uses the shell or manifest version", () => {
  assert.equal(api.versionLabel("1.6.2"), "Version 1.6.2");
  assert.equal(api.versionLabel(" 10.0.1 "), "Version 10.0.1");
  assert.equal(api.versionLabel("0.0.0"), "");
  assert.equal(api.versionLabel(""), "");
  assert.equal(api.versionLabel("1.6"), "");
  assert.equal(api.versionLabel(null), "");
  assert.match(content, /class: "xvt-version"/);
  assert.match(content, /xvtDesktop\.appVersion/);
  assert.match(content, /XvtAndroid\.appVersion/);
  assert.match(css, /\.xvt-version\s*\{[^}]*color:\s*#888/);
  const bridge = fs.readFileSync(path.join(root, "android/app/src/main/java/com/steveknowsweb/xvideotube/XvtJsBridge.kt"), "utf8");
  assert.match(bridge, /fun appVersion\(\): String = BuildConfig\.VERSION_NAME/);
  const main = fs.readFileSync(path.join(root, "desktop/main.js"), "utf8");
  assert.match(main, /version: app\.getVersion\(\)/);
});

test("the download list keeps Chrome and Edge first", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const section = readme.slice(readme.indexOf("## Downloads"), readme.indexOf("## Desktop App"));
  const items = section.split("\n").filter((line) => line.startsWith("- "));
  assert.match(items[0], /Chrome and Edge/);
});

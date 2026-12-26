const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");

function loadUserPrefs() {
  const marker = "/* USER_PREFS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* USER_PREFS_END */");
  assert.ok(start !== -1 && end > start, "user prefs policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { prefStoredFlag, autoTranslatePlan, autoplayPlan, prefReadStored, prefPick, LS_AUTO_TRANSLATE, LS_AUTO_TRANSLATE_SET, LS_VIEW_MODE, LS_AUTOPLAY, LS_SLEEP_CHOICE, LS_PINNED, LS_BOOKMARKS_OPEN, LS_STUDIO_TAB, LS_STUDIO_PAGE_SIZE, LS_XFOLDER_BANNER };"
  )();
}

const api = loadUserPrefs();

test("Auto-translate defaults to on when unset and keeps an explicit off or on", () => {
  assert.equal(api.autoTranslatePlan(undefined), true);
  assert.equal(api.autoTranslatePlan(null), true);
  assert.equal(api.autoTranslatePlan(""), true);
  assert.equal(api.autoTranslatePlan(true), true);
  assert.equal(api.autoTranslatePlan("1"), true);
  assert.equal(api.autoTranslatePlan(false), true);
  assert.equal(api.autoTranslatePlan(false, true), false);
  assert.equal(api.autoTranslatePlan("0", "1"), false);
  assert.equal(api.autoTranslatePlan("false", true), false);
  assert.equal(api.autoTranslatePlan(true, true), true);

  const store = { local: {}, extension: {} };
  function save(on) {
    store.local[api.LS_AUTO_TRANSLATE] = on ? "1" : "0";
    store.local[api.LS_AUTO_TRANSLATE_SET] = "1";
    store.extension.xvtAutoTranslate = on;
    store.extension.xvtAutoTranslateUserSet = true;
  }
  function restore() {
    const local = Object.prototype.hasOwnProperty.call(store.local, api.LS_AUTO_TRANSLATE)
      ? store.local[api.LS_AUTO_TRANSLATE]
      : null;
    const localSet = Object.prototype.hasOwnProperty.call(store.local, api.LS_AUTO_TRANSLATE_SET)
      ? store.local[api.LS_AUTO_TRANSLATE_SET]
      : null;
    const extension = Object.prototype.hasOwnProperty.call(store.extension, "xvtAutoTranslate")
      ? store.extension.xvtAutoTranslate
      : null;
    const extensionSet = Object.prototype.hasOwnProperty.call(store.extension, "xvtAutoTranslateUserSet")
      ? store.extension.xvtAutoTranslateUserSet
      : null;
    return api.autoTranslatePlan(api.prefReadStored(local, extension), api.prefReadStored(localSet, extensionSet));
  }
  assert.equal(restore(), true);
  save(false);
  store.local = {};
  assert.equal(restore(), false);
  save(false);
  store.extension = {};
  assert.equal(restore(), false);
  save(true);
  store.local = {};
  store.extension = {};
  save(true);
  assert.equal(restore(), true);
  store.local = {};
  store.extension = { xvtAutoTranslate: false };
  assert.equal(restore(), true);
});

test("other persisted user settings round-trip without falling back to defaults", () => {
  assert.equal(api.autoplayPlan(null), true);
  assert.equal(api.autoplayPlan(false), false);
  assert.equal(api.autoplayPlan("0"), false);
  assert.equal(api.prefPick("read", "watch", "mosaic"), "read");
  assert.equal(api.prefPick(null, "mosaic", "watch"), "mosaic");
  assert.equal(api.prefPick(null, null, "read"), "read");
  assert.equal(api.prefPick(null, null, null), null);
  assert.equal(api.prefReadStored(false, true), false);
  assert.equal(api.prefReadStored(null, false), false);
  assert.equal(api.LS_VIEW_MODE, "xvtViewMode");
  assert.equal(api.LS_AUTOPLAY, "xvtAutoplay");
  assert.equal(api.LS_SLEEP_CHOICE, "xvtSleepChoice");
  assert.equal(api.LS_PINNED, "xvtPinnedChannels");
  assert.equal(api.LS_BOOKMARKS_OPEN, "xvt_bookmark_folders_open");
  assert.equal(api.LS_STUDIO_TAB, "xvtStudioTab");
  assert.equal(api.LS_STUDIO_PAGE_SIZE, "xvtStudioPageSize");
  assert.equal(api.LS_XFOLDER_BANNER, "xvtXFolderBanner");

  const disk = {};
  function persist(key, value) { disk[key] = value; }
  function reload(key, fallback) {
    return Object.prototype.hasOwnProperty.call(disk, key) ? disk[key] : fallback;
  }
  persist(api.LS_AUTOPLAY, false);
  persist(api.LS_SLEEP_CHOICE, "30");
  persist(api.LS_VIEW_MODE, "mosaic");
  persist(api.LS_STUDIO_TAB, "analytics");
  persist(api.LS_STUDIO_PAGE_SIZE, 50);
  persist(api.LS_BOOKMARKS_OPEN, false);
  persist(api.LS_PINNED, [{ handle: "ada" }]);
  persist(api.LS_XFOLDER_BANNER, "dismissed");
  assert.equal(api.autoplayPlan(reload(api.LS_AUTOPLAY, true)), false);
  assert.equal(reload(api.LS_SLEEP_CHOICE, "off"), "30");
  assert.equal(reload(api.LS_VIEW_MODE, "watch"), "mosaic");
  assert.equal(reload(api.LS_STUDIO_TAB, "content"), "analytics");
  assert.equal(reload(api.LS_STUDIO_PAGE_SIZE, 30), 50);
  assert.equal(reload(api.LS_BOOKMARKS_OPEN, true), false);
  assert.equal(reload(api.LS_PINNED, [])[0].handle, "ada");
  assert.equal(reload(api.LS_XFOLDER_BANNER, ""), "dismissed");
});

test("settings hydrate from localStorage before async chrome.storage and do not rewrite defaults on load", () => {
  assert.match(content, /function hydrateLocalPrefs\(/);
  assert.match(content, /function applyStoredUserPrefs\(/);
  assert.match(content, /hydrateLocalPrefs\(\)/);
  assert.match(content, /xvtAutoTranslate: null/);
  assert.match(content, /applyAutoTranslate\(readAutoTranslateStored/);
  assert.doesNotMatch(content, /setAutoTranslate\(s\.xvtAutoTranslate === true\)/);
  assert.match(content, /localStorage\.setItem\(LS_AUTO_TRANSLATE/);
  assert.match(content, /chrome\.storage\.local\.set\(\{ xvtAutoTranslate: !!on, xvtAutoTranslateUserSet: true \}\)/);
  assert.match(content, /function persistViewMode\(/);
  assert.match(content, /localStorage\.setItem\(LS_VIEW_MODE/);
  assert.match(content, /chrome\.storage\.local\.set\(\{ xvtViewMode: next \}\)/);
  assert.match(content, /persistUserPref\(LS_AUTOPLAY, autoplay\)/);
  assert.match(content, /persistUserPref\(LS_SLEEP_CHOICE, clean\)/);
  assert.match(content, /persistUserPref\(LS_PINNED, pinnedChannels\)/);
  assert.match(content, /if \(!prefTouched\.xvtAutoTranslate\)/);
  assert.match(content, /if \(chromeMenusTouched\)/);
});

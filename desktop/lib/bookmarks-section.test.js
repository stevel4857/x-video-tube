const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadBookmarksSection() {
  const marker = "/* CHROME_MENUS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* CHROME_MENUS_END */");
  assert.ok(start !== -1 && end > start, "chrome menus policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { bookmarksSectionToggleLabel, bookmarksSectionToggleAria, bookmarksSectionStartOpen, bookmarksSectionStoredFlag, bookmarksSectionReadStored, SS_BOOKMARKS_SECTION, LS_BOOKMARKS_SECTION, chromeMenusToggleLabel };"
  )();
}

const api = loadBookmarksSection();

test("Bookmarks section starts open and remembers a later Hide or Show", () => {
  assert.equal(api.bookmarksSectionStartOpen(null), true);
  assert.equal(api.bookmarksSectionStartOpen(true), true);
  assert.equal(api.bookmarksSectionStartOpen(false), false);
  assert.equal(api.bookmarksSectionStartOpen("1"), true);
  assert.equal(api.bookmarksSectionStartOpen("0"), false);
  assert.equal(api.bookmarksSectionToggleLabel(true), "Hide Bookmarks");
  assert.equal(api.bookmarksSectionToggleLabel(false), "Show Bookmarks");
  assert.equal(api.bookmarksSectionToggleAria(true), "Hide Bookmarks");
  assert.equal(api.bookmarksSectionToggleAria(false), "Show Bookmarks");
  assert.equal(api.SS_BOOKMARKS_SECTION, "xvt:bookmarksSection");
  assert.equal(api.LS_BOOKMARKS_SECTION, "xvtBookmarksSectionOpen");
  assert.equal(api.chromeMenusToggleLabel(false), "Menus");
  assert.equal(api.chromeMenusToggleLabel(true), "Hide");
});

test("the Bookmarks section preference is saved and restored on reload", () => {
  assert.equal(api.bookmarksSectionStoredFlag("1"), true);
  assert.equal(api.bookmarksSectionStoredFlag("0"), false);
  assert.equal(api.bookmarksSectionStoredFlag(null), null);
  assert.equal(api.bookmarksSectionReadStored("0", true, true), false);
  assert.equal(api.bookmarksSectionReadStored(null, "1", false), true);
  assert.equal(api.bookmarksSectionReadStored(null, null, false), false);
  assert.equal(api.bookmarksSectionReadStored(null, null, null), null);
  assert.equal(api.bookmarksSectionStartOpen(api.bookmarksSectionReadStored("0", null, null)), false);
  assert.equal(api.bookmarksSectionStartOpen(api.bookmarksSectionReadStored("1", null, null)), true);
  assert.equal(api.bookmarksSectionStartOpen(api.bookmarksSectionReadStored(null, null, null)), true);

  const store = { local: {}, session: {}, extension: {} };
  function save(open) {
    store.local[api.LS_BOOKMARKS_SECTION] = open ? "1" : "0";
    store.session[api.SS_BOOKMARKS_SECTION] = open;
    store.extension.xvtBookmarksSectionOpen = open;
  }
  function restore() {
    return api.bookmarksSectionStartOpen(api.bookmarksSectionReadStored(
      store.local[api.LS_BOOKMARKS_SECTION] || null,
      Object.prototype.hasOwnProperty.call(store.session, api.SS_BOOKMARKS_SECTION) ? store.session[api.SS_BOOKMARKS_SECTION] : null,
      Object.prototype.hasOwnProperty.call(store.extension, "xvtBookmarksSectionOpen") ? store.extension.xvtBookmarksSectionOpen : null
    ));
  }
  save(false);
  store.session = {};
  assert.equal(restore(), false);
  save(true);
  store.session = {};
  store.local = {};
  assert.equal(restore(), true);
  store.extension = {};
  store.session = {};
  store.local = {};
  assert.equal(restore(), true);

  assert.match(content, /localStorage\.setItem\(LS_BOOKMARKS_SECTION/);
  assert.match(content, /localStorage\.getItem\(LS_BOOKMARKS_SECTION/);
  assert.match(content, /chrome\.storage\.local\.set\(\{ xvtBookmarksSectionOpen: !!open \}\)/);
  assert.match(content, /xvtBookmarksSectionOpen: null/);
  assert.match(content, /function persistBookmarksSectionOpen\(/);
  assert.match(content, /function restoreBookmarksSection\(/);
  assert.match(content, /function readBookmarksSectionStored\(/);
  assert.match(content, /restoreBookmarksSection\(\)/);
  assert.match(content, /hydrateLocalPrefs\(\)/);
});

test("Hide closes only Bookmarks and Show Bookmarks brings the section back", () => {
  assert.match(content, /class: "xvt-bookmarks-hide"/);
  assert.match(content, /class: "xvt-chip xvt-bookmarks-show"/);
  assert.match(content, /aria-controls": "xvt-bookmarks"/);
  assert.match(content, /setBookmarksSectionOpen\(false\)/);
  assert.match(content, /setBookmarksSectionOpen\(true\)/);
  assert.match(content, /setBookmarksSectionOpen\(true\);/);
  assert.match(content, /if \(bookmarksCollapsed\) \{\s*setBookmarksCollapsed\(false\);/);
  assert.match(content, /function setBookmarksSectionOpen\(/);
  assert.match(content, /function applyBookmarksSection\(/);
  assert.match(content, /function focusBookmarksSectionToggle\(/);
  assert.match(content, /if \(persistSession\) focusBookmarksSectionToggle\(\)/);
  assert.match(content, /target\.focus\(\)/);
  assert.match(content, /xvt-bookmarks-section-closed/);
  assert.match(content, /function setChromeMenusOpen\(/);
  assert.doesNotMatch(content, /function setChromeMenusOpen\([\s\S]{0,240}setBookmarksSectionOpen/);
  assert.match(css, /\.xvt-bookmarks-hide/);
  assert.match(css, /\.xvt-bookmarks-show/);
  assert.match(css, /\.xvt-bookmarks\.xvt-bookmarks-section-closed \.xvt-bookmarks-row/);
  assert.match(css, /\.xvt-bookmarks-hide\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.xvt-bookmarks-show\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.xvt-bookmarks-actions\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.xvt-bookmarks-actions\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css, /@media \(max-width:\s*599px\)[\s\S]*\.xvt-bookmarks-row\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(mobile, /\.xvt-bookmarks-hide/);
  assert.match(mobile, /\.xvt-bookmarks-show/);
  assert.match(mobile, /\.xvt-bookmarks-row\s*\{[^}]*flex-wrap:\s*wrap/);
});

test("Bookmarks Hide stays subtle and never uses trademarked mode names", () => {
  assert.match(css, /\.xvt-bookmarks-hide\s*\{[^}]*background:\s*var\(--xvt-surface-2\)/);
  assert.match(css, /\.xvt-bookmarks-hide\s*\{[^}]*color:\s*var\(--xvt-text\)/);
  const labels = [
    api.bookmarksSectionToggleLabel(true),
    api.bookmarksSectionToggleLabel(false),
    api.bookmarksSectionToggleAria(true),
    api.bookmarksSectionToggleAria(false)
  ].join(" ");
  assert.doesNotMatch(labels, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(content.slice(content.indexOf("bookmarksHideBtn = el"), content.indexOf("bookmarksSection = el")), /YouTube|Pinterest|TikTok|Reddit/i);
});

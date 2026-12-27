const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadChromeMenus() {
  const marker = "/* CHROME_MENUS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* CHROME_MENUS_END */");
  assert.ok(start !== -1 && end > start, "chrome menus policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { chromeMenusPhoneViewport, chromeMenusToggleLabel, chromeMenusStartOpen, chromeMenusStoredFlag, chromeMenusReadStored, SS_CHROME_MENUS, LS_CHROME_MENUS };"
  )();
}

const api = loadChromeMenus();

test("phone viewports stay distinct from tablet and desktop sizes", () => {
  assert.equal(api.chromeMenusPhoneViewport(390, 844), true);
  assert.equal(api.chromeMenusPhoneViewport(412, 915), true);
  assert.equal(api.chromeMenusPhoneViewport(844, 390), true);
  assert.equal(api.chromeMenusPhoneViewport(932, 430), true);
  assert.equal(api.chromeMenusPhoneViewport(768, 1024), false);
  assert.equal(api.chromeMenusPhoneViewport(1024, 768), false);
  assert.equal(api.chromeMenusPhoneViewport(1280, 800), false);
  assert.equal(api.chromeMenusPhoneViewport(599, 900), true);
  assert.equal(api.chromeMenusPhoneViewport(600, 900), false);
});

test("menus start collapsed on phone, tablet, and desktop, and the last toggle is remembered", () => {
  assert.equal(api.chromeMenusStartOpen(true, null), false);
  assert.equal(api.chromeMenusStartOpen(true, true), true);
  assert.equal(api.chromeMenusStartOpen(true, false), false);
  assert.equal(api.chromeMenusStartOpen(false, null), false);
  assert.equal(api.chromeMenusStartOpen(false, true), true);
  assert.equal(api.chromeMenusStartOpen(false, false), false);
  assert.equal(api.chromeMenusToggleLabel(false), "Menus");
  assert.equal(api.chromeMenusToggleLabel(true), "Hide");
  assert.equal(api.SS_CHROME_MENUS, "xvt:chromeMenus");
  assert.equal(api.LS_CHROME_MENUS, "xvtChromeMenus");
});

test("the Menus toggle state is saved and restored on reload or init", () => {
  assert.equal(api.chromeMenusStoredFlag("1"), true);
  assert.equal(api.chromeMenusStoredFlag("0"), false);
  assert.equal(api.chromeMenusStoredFlag(null), null);
  assert.equal(api.chromeMenusReadStored("0", true, true), false);
  assert.equal(api.chromeMenusReadStored(null, "1", false), true);
  assert.equal(api.chromeMenusReadStored(null, null, false), false);
  assert.equal(api.chromeMenusReadStored(null, null, null), null);
  assert.equal(api.chromeMenusStartOpen(false, api.chromeMenusReadStored("0", null, null)), false);
  assert.equal(api.chromeMenusStartOpen(true, api.chromeMenusReadStored("1", null, null)), true);
  assert.equal(api.chromeMenusStartOpen(true, api.chromeMenusReadStored(null, null, null)), false);
  assert.equal(api.chromeMenusStartOpen(false, api.chromeMenusReadStored(null, null, null)), false);

  const store = { local: {}, session: {}, extension: {} };
  function save(open) {
    store.local[api.LS_CHROME_MENUS] = open ? "1" : "0";
    store.session[api.SS_CHROME_MENUS] = open;
    store.extension.xvtChromeMenus = open;
  }
  function restore(phone) {
    return api.chromeMenusStartOpen(phone, api.chromeMenusReadStored(
      store.local[api.LS_CHROME_MENUS] || null,
      Object.prototype.hasOwnProperty.call(store.session, api.SS_CHROME_MENUS) ? store.session[api.SS_CHROME_MENUS] : null,
      Object.prototype.hasOwnProperty.call(store.extension, "xvtChromeMenus") ? store.extension.xvtChromeMenus : null
    ));
  }
  save(false);
  store.session = {};
  assert.equal(restore(false), false);
  assert.equal(restore(true), false);
  save(true);
  store.session = {};
  store.local = {};
  assert.equal(restore(true), true);
  assert.equal(restore(false), true);
  store.extension = {};
  store.session = {};
  store.local = {};
  assert.equal(restore(false), false);
  assert.equal(restore(true), false);

  assert.match(content, /localStorage\.setItem\(LS_CHROME_MENUS/);
  assert.match(content, /localStorage\.getItem\(LS_CHROME_MENUS/);
  assert.match(content, /chrome\.storage\.local\.set\(\{ xvtChromeMenus: !!open \}\)/);
  assert.match(content, /xvtChromeMenus: null/);
  assert.match(content, /function persistChromeMenusOpen\(/);
  assert.match(content, /function restoreChromeMenus\(/);
  assert.match(content, /function readChromeMenusStored\(/);
  assert.match(content, /restoreChromeMenus\(\)/);
  assert.match(content, /hydrateLocalPrefs\(\)/);
});

test("the overlay exposes a Menus toggle and sliding chrome panels", () => {
  assert.match(content, /class: "xvt-chrome-toggle"/);
  assert.match(content, /aria-controls": "xvt-chrome-menus"/);
  assert.match(content, /id: "xvt-chrome-menus"/);
  assert.match(content, /function setChromeMenusOpen\(/);
  assert.match(content, /function applyChromeMenus\(/);
  assert.match(content, /xvt-search-row-inner/);
  assert.match(content, /chromeToggle\.hidden = false/);
  assert.match(css, /\.xvt-chrome-toggle/);
  assert.match(css, /grid-template-rows:\s*0fr/);
  assert.match(css, /grid-template-rows:\s*1fr/);
  assert.match(css, /xvt-chrome-slide-down/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(mobile, /\.xvt-chrome-toggle/);
});

test("the Menus toggle is available on phone, tablet, and desktop", () => {
  assert.match(css, /\.xvt-chrome-toggle\s*\{[^}]*display:\s*inline-flex/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-collapsed \.xvt-chrome-menus/);
  assert.match(css, /max-width:\s*1199px/);
  assert.match(css, /min-width:\s*1200px/);
  const collapsedBlock = css.slice(css.indexOf("Menus start hidden on phone, tablet, and desktop"));
  assert.match(collapsedBlock, /max-width:\s*599px/);
  assert.match(collapsedBlock, /max-width:\s*959px/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-collapsed \.xvt-search-row/);
});

test("collapsed Menus is red with white text, and Hide stays subtle", () => {
  assert.match(css, /\.xvt-chrome-toggle\s*\{[^}]*background:\s*var\(--xvt-accent\)/);
  assert.match(css, /\.xvt-chrome-toggle\s*\{[^}]*color:\s*#fff/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-open \.xvt-chrome-toggle\s*\{[^}]*background:\s*var\(--xvt-surface-2\)/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-open \.xvt-chrome-toggle\s*\{[^}]*color:\s*var\(--xvt-text\)/);
});

test("closing Menus does not rewrite the Bookmarks section preference", () => {
  assert.match(content, /function setChromeMenusOpen\(/);
  assert.match(content, /function persistChromeMenusOpen\(/);
  assert.match(content, /function persistBookmarksSectionOpen\(/);
  const menusFn = content.slice(content.indexOf("function setChromeMenusOpen("), content.indexOf("function restoreChromeMenus("));
  assert.doesNotMatch(menusFn, /BookmarksSection|LS_BOOKMARKS_SECTION|xvtBookmarksSectionOpen/);
});

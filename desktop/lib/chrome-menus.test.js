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
    body + "\nreturn { chromeMenusPhoneViewport, chromeMenusToggleLabel, chromeMenusStartOpen, SS_CHROME_MENUS };"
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

test("phone menus start collapsed, larger screens start open, and the last toggle is remembered", () => {
  assert.equal(api.chromeMenusStartOpen(true, null), false);
  assert.equal(api.chromeMenusStartOpen(true, true), true);
  assert.equal(api.chromeMenusStartOpen(true, false), false);
  assert.equal(api.chromeMenusStartOpen(false, null), true);
  assert.equal(api.chromeMenusStartOpen(false, true), true);
  assert.equal(api.chromeMenusStartOpen(false, false), false);
  assert.equal(api.chromeMenusToggleLabel(false), "Menus");
  assert.equal(api.chromeMenusToggleLabel(true), "Hide");
  assert.equal(api.SS_CHROME_MENUS, "xvt:chromeMenus");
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
  const phoneBlock = css.slice(css.indexOf("Phone widths start collapsed"));
  assert.match(phoneBlock, /max-width:\s*599px/);
  assert.match(phoneBlock, /max-width:\s*959px/);
  assert.match(css, /#xvt-overlay\.xvt-chrome-collapsed \.xvt-search-row/);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const coverSource = fs.readFileSync(path.join(__dirname, "..", "..", "app-cover.js"), "utf8");
const contentSource = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");

function storage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); }
  };
}

function mount(options) {
  const local = storage();
  const session = storage();
  for (const [key, value] of Object.entries(options.local || {})) local.setItem(key, value);
  for (const [key, value] of Object.entries(options.session || {})) session.setItem(key, value);
  const classList = new Set(options.classes || []);
  const dataset = Object.assign({}, options.dataset || {});
  const nodes = new Map();
  let observer = null;
  const root = {
    classList: {
      add(name) { classList.add(name); },
      remove(name) { classList.delete(name); },
      contains(name) { return classList.has(name); }
    },
    dataset,
    appendChild(node) { nodes.set(node.id, node); }
  };
  const document = {
    documentElement: options.noRoot ? null : root,
    head: {
      appendChild(node) { nodes.set(node.id, node); node.parentNode = this; },
      removeChild(node) { nodes.delete(node.id); }
    },
    getElementById(id) { return nodes.get(id) || null; },
    createElement() {
      return { id: "", textContent: "", parentNode: null };
    }
  };
  const location = {
    hostname: options.host || "x.com",
    pathname: options.path || "/home",
    search: options.search || ""
  };
  const window = {
    location,
    name: options.name || "",
    localStorage: local,
    sessionStorage: session,
    document,
    MutationObserver: function (fn) {
      observer = fn;
      this.observe = function () {};
      this.disconnect = function () {};
    },
    __xvtDesktopCover: options.desktopCover === true
  };
  window.window = window;
  vm.runInNewContext(coverSource, window, { filename: "app-cover.js" });
  return { window, root, classList, nodes, observer, local, session };
}

test("a signed-in home navigation is covered before X can paint", () => {
  const page = mount({ local: { xvtCover: "1" }, path: "/home" });
  assert.equal(page.classList.has("xvt-app-cover"), true);
  const css = page.nodes.get("xvt-app-cover-style").textContent;
  assert.match(css, /visibility:hidden/);
  assert.match(css, /#0f0f0f/);
  assert.match(css, /:not\(\.xvt-overlay-on\)/);
  assert.match(css, /:not\(\.xvt-theater\)/);
});

test("My Channel sets the flag the next document reads", () => {
  const page = mount({
    path: "/search",
    search: "?q=from%3Asteve+filter%3Anative_video&f=live",
    session: { "xvt:coverNext": "1" }
  });
  assert.equal(page.classList.has("xvt-app-cover"), true);
});

test("Video Mode off, login, and messages stay uncovered", () => {
  assert.equal(mount({ local: { xvtCover: "1", xvtEnabled: "0" } }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/login" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/i/flow/login" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/messages" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/settings/profile" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ path: "/home" }).classList.has("xvt-app-cover"), false);
});

test("the desktop session flag covers Home before localStorage is written", () => {
  const page = mount({ desktopCover: true, path: "/home" });
  assert.equal(page.classList.has("xvt-app-cover"), true);
  assert.equal(mount({ desktopCover: true, path: "/login" }).classList.has("xvt-app-cover"), false);
});

test("a native X post stays uncovered so Open on X can show the real page", () => {
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/ada/status/111", search: "?xvt=native" }).classList.has("xvt-app-cover"), false);
  const redirected = mount({
    local: { xvtCover: "1" },
    path: "/ada/status/111",
    session: { "xvt:nativePost": JSON.stringify({ id: "111", at: Date.now() }) }
  });
  assert.equal(redirected.classList.has("xvt-app-cover"), false);
  const other = mount({
    local: { xvtCover: "1" },
    path: "/ada/status/222",
    session: { "xvt:nativePost": JSON.stringify({ id: "111", at: Date.now() }) }
  });
  assert.equal(other.classList.has("xvt-app-cover"), true);
  const theater = mount({ local: { xvtCover: "1" }, path: "/ada/status/111", search: "?xvt=theater" });
  assert.equal(theater.classList.has("xvt-app-cover"), true);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/compose/post", search: "?in_reply_to=111&xvt=native" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/home", name: "xvt-open-on-x" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/i/history", name: "xvt-bookmarks-capture" }).classList.has("xvt-app-cover"), false);
  assert.equal(mount({ local: { xvtCover: "1" }, path: "/stevenknowsweb", name: "xvt-timeline-capture" }).classList.has("xvt-app-cover"), false);
});

test("a watch permalink is covered from the pending flag or xvt=theater", () => {
  const pending = mount({
    path: "/ada/status/111",
    session: { "xvt:pendingTheater": JSON.stringify({ id: "111" }) }
  });
  assert.equal(pending.classList.has("xvt-app-cover"), true);
  const query = mount({ path: "/ada/status/111", search: "?xvt=theater" });
  assert.equal(query.classList.has("xvt-app-cover"), true);
  const other = mount({
    path: "/ada/status/222",
    session: { "xvt:pendingTheater": JSON.stringify({ id: "111" }) }
  });
  assert.equal(other.classList.has("xvt-app-cover"), false);
});

test("releasing the cover lets normal X show, and a wiped class is put back while the grid should stay", () => {
  const page = mount({ local: { xvtCover: "1" }, path: "/i/bookmarks" });
  page.window.__xvtReleaseAppCover();
  assert.equal(page.classList.has("xvt-app-cover"), false);
  assert.equal(page.nodes.has("xvt-app-cover-style"), false);
  page.classList.delete("xvt-app-cover");
  page.observer();
  assert.equal(page.classList.has("xvt-app-cover"), false, "released cover must stay off");

  const live = mount({ local: { xvtCover: "1" }, path: "/home", dataset: { xvtGridLive: "1" }, classes: ["xvt-overlay-on"] });
  live.classList.delete("xvt-overlay-on");
  live.classList.delete("xvt-app-cover");
  live.observer();
  assert.equal(live.classList.has("xvt-overlay-on"), true);
  assert.equal(live.classList.has("xvt-app-cover"), true);
});

test("the cover waits until documentElement exists", () => {
  const page = mount({ local: { xvtCover: "1" }, noRoot: true });
  assert.equal(typeof page.observer, "function");
  page.window.document.documentElement = page.root;
  page.observer();
  assert.equal(page.classList.has("xvt-app-cover"), true);
});

test("in-app routes arm the cover before they navigate", () => {
  assert.match(contentSource, /function navigateApp\(/);
  assert.match(contentSource, /xvt:coverNext/);
  assert.match(contentSource, /navigateApp\("https:\/\/x\.com\/search\?q=" \+ encodeURIComponent\(q\) \+ "&f=" \+ feed, "href"\)/);
  assert.match(contentSource, /navigateApp\("https:\/\/x\.com\/home"\)/);
  assert.match(contentSource, /navigateApp\("https:\/\/x\.com\/i\/bookmarks"\)/);
  assert.match(contentSource, /navigateApp\(plan\.url, "replace"\)/);
  const initAt = contentSource.indexOf("function init()");
  const storageAt = contentSource.indexOf("chrome.storage.local.get", initAt);
  const earlyAt = contentSource.indexOf("pendingWatchEntry()", initAt);
  assert.ok(earlyAt !== -1 && earlyAt < storageAt, "watch entry is applied before storage returns");
});

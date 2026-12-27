const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");

function loadSearchPolicy() {
  const marker = "/* SEARCH_FILTERS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* SEARCH_FILTERS_END */");
  assert.ok(start !== -1 && end > start, "search filters policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { emptySearchFilters, displaySearchKeyword, homeTabClearsSearch, homeSearchHydrationHold, homeSearchPathname, SS_HOME_SEARCH_CLEAR, HOME_SEARCH_CLEAR_SETTLE_MS, HOME_SEARCH_CLEAR_MAX_MS, SEARCH_FILTERS_STORE };"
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

const policy = loadSearchPolicy();
const NOW = Date.parse("2026-12-27T01:00:00.000Z");

function createHarness(startHref) {
  const store = {};
  const sessionStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
    setItem(key, value) { store[key] = String(value); },
    removeItem(key) { delete store[key]; }
  };
  let href = startHref;
  const location = {
    get href() { return href; },
    get pathname() { return new URL(href).pathname; },
    get search() { return new URL(href).search; },
    assign(url) { href = String(url); }
  };
  const searchField = { value: "", placeholder: "Search X videos" };
  const navigated = [];
  const clickedTabs = [];
  const runtime = {
    sessionStorage,
    location,
    searchField,
    searchFilters: policy.emptySearchFilters(),
    Date: { now: () => runtime.now },
    now: NOW,
    navigated,
    clickedTabs,
    tabs: [
      { textContent: "For you", click() { clickedTabs.push("For you"); } },
      { textContent: "Following", click() { clickedTabs.push("Following"); } }
    ]
  };

  const names = [
    "ssGet", "ssSet", "ssDel", "searchQueryFromLocation",
    "persistSearchFilters", "restoreSearchFilters", "syncSearchFieldFromLocation",
    "readHomeSearchClearHold", "homeSearchClearActive", "beginHomeSearchClear",
    "releaseHomeSearchClear", "goHomeTab"
  ];
  const extracted = names.map((name) => fnBody(content, name)).join("\n");
  const api = new Function(
    "sessionStorage", "location", "runtime", "policy",
    `
    const emptySearchFilters = policy.emptySearchFilters;
    const displaySearchKeyword = policy.displaySearchKeyword;
    const parseSearchFiltersFromQuery = policy.parseSearchFiltersFromQuery;
    const stripSearchPlaceTerm = policy.stripSearchPlaceTerm;
    const normalizeSearchFilters = policy.normalizeSearchFilters;
    const homeTabClearsSearch = policy.homeTabClearsSearch;
    const homeSearchHydrationHold = policy.homeSearchHydrationHold;
    const SS_HOME_SEARCH_CLEAR = policy.SS_HOME_SEARCH_CLEAR;
    const SEARCH_FILTERS_STORE = policy.SEARCH_FILTERS_STORE;
    let searchField = runtime.searchField;
    let searchFilters = runtime.searchFilters;
    const Date = runtime.Date;
    function dismissSavedFilter() {}
    function renderSearchFilterChip() {}
    function syncSearchFiltersPanel() {}
    function closeSearchFiltersPanel() {}
    function $$(sel) { return runtime.tabs; }
    function stopHarvest() {}
    function resetCollection() {}
    function scan() {}
    function scheduleAutoFill() {}
    function navigateApp(url) { runtime.navigated.push(url); location.assign(url); }
    ${extracted}
    return {
      goHomeTab,
      beginHomeSearchClear,
      restoreSearchFilters,
      syncSearchFieldFromLocation,
      persistSearchFilters,
      homeSearchClearActive,
      releaseHomeSearchClear,
      ssGet,
      ssSet,
      get searchFilters() { return searchFilters; },
      set searchFilters(next) { searchFilters = next; runtime.searchFilters = next; },
      get searchField() { return searchField; }
    };
    `
  )(sessionStorage, location, runtime, Object.assign({}, policy, loadFullPolicy()));

  return { api, runtime, location, searchField, store };
}

function loadFullPolicy() {
  const marker = "/* SEARCH_FILTERS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* SEARCH_FILTERS_END */");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { emptySearchFilters, displaySearchKeyword, parseSearchFiltersFromQuery, stripSearchPlaceTerm, normalizeSearchFilters, homeTabClearsSearch, homeSearchHydrationHold, SS_HOME_SEARCH_CLEAR, SEARCH_FILTERS_STORE };"
  )();
}

function seedSearch(harness, keyword) {
  harness.searchField.value = keyword;
  harness.api.searchFilters = {
    time: "1h",
    location: "Denver",
    nearMe: false,
    liveNow: true,
    keyword: keyword
  };
  harness.api.persistSearchFilters();
  harness.searchField.value = keyword;
}

test("For You and Following are the home tabs that clear Search", () => {
  assert.equal(policy.homeTabClearsSearch("For you"), true);
  assert.equal(policy.homeTabClearsSearch("For You"), true);
  assert.equal(policy.homeTabClearsSearch("Following"), true);
  assert.equal(policy.homeTabClearsSearch("Explore"), false);
  assert.match(content, /pill\("Following", \(\) => goHomeTab\("Following"\)\)/);
  assert.match(content, /pill\("For You", \(\) => goHomeTab\("For you"\)\)/);
  assert.match(content, /function goHomeTab\(name\) \{[\s\S]*?if \(homeTabClearsSearch\(name\)\) beginHomeSearchClear\(\);/);
  assert.match(content, /searchInput\.placeholder = "Search X videos"|placeholder: "Search X videos"/);
});

test("hydration stays held while /search?q= still shows the query that For You left", () => {
  assert.equal(policy.homeSearchHydrationHold({
    held: true,
    at: NOW,
    now: NOW + 200,
    path: "/search?q=wildfire",
    query: "wildfire filter:native_video",
    fromQuery: "wildfire filter:native_video"
  }), true);
  assert.equal(policy.homeSearchHydrationHold({
    held: true,
    at: NOW,
    now: NOW + 200,
    path: "/home",
    query: "",
    fromQuery: "wildfire"
  }), true);
  assert.equal(policy.homeSearchHydrationHold({
    held: true,
    at: NOW,
    now: NOW + policy.HOME_SEARCH_CLEAR_SETTLE_MS,
    path: "/home",
    query: "",
    fromQuery: "wildfire"
  }), false);
  assert.equal(policy.homeSearchHydrationHold({
    held: true,
    at: NOW,
    now: NOW + 200,
    path: "/search?q=filter:native_video",
    query: "filter:native_video",
    fromQuery: "wildfire"
  }), false);
  assert.equal(policy.homeSearchHydrationHold({
    held: true,
    userEdited: true,
    at: NOW,
    now: NOW + 200,
    path: "/home"
  }), false);
});

test("clicking For You after a search clears the Search box and stored filters", () => {
  const harness = createHarness("https://x.com/search?q=wildfire%20filter%3Anative_video&f=live");
  seedSearch(harness, "wildfire");
  assert.equal(harness.searchField.value, "wildfire");

  harness.api.goHomeTab("For you");

  assert.equal(harness.searchField.value, "");
  assert.equal(harness.searchField.placeholder, "Search X videos");
  assert.deepEqual(harness.api.searchFilters, policy.emptySearchFilters());
  assert.deepEqual(harness.api.ssGet(policy.SEARCH_FILTERS_STORE), policy.emptySearchFilters());
  assert.equal(harness.runtime.navigated[0], "https://x.com/home");
});

test("clicking Following after a search clears the Search box and stored filters", () => {
  const harness = createHarness("https://x.com/search?q=cats&f=live");
  seedSearch(harness, "cats");

  harness.api.goHomeTab("Following");

  assert.equal(harness.searchField.value, "");
  assert.equal(harness.api.searchFilters.keyword, "");
  assert.equal(harness.api.searchFilters.time, "any");
  assert.equal(harness.api.searchFilters.liveNow, false);
  assert.equal(harness.runtime.navigated[0], "https://x.com/home");
});

test("search URL hydration cannot refill Search after For You while navigation is still on /search", () => {
  const harness = createHarness("https://x.com/search?q=wildfire%20filter%3Anative_video&f=live");
  seedSearch(harness, "wildfire");
  harness.api.goHomeTab("For you");

  harness.runtime.location = harness.location;
  // Stay on the old search URL, as X can during SPA navigation.
  harness.api.restoreSearchFilters();
  harness.api.syncSearchFieldFromLocation();

  assert.equal(harness.searchField.value, "");
  assert.equal(harness.api.searchFilters.keyword, "");
  assert.equal(harness.api.homeSearchClearActive(), true);
});

test("after /home settles, Search stays empty and keeps the normal placeholder", () => {
  const harness = createHarness("https://x.com/search?q=wildfire&f=live");
  seedSearch(harness, "wildfire");
  harness.api.goHomeTab("For you");
  harness.location.assign("https://x.com/home");

  harness.api.restoreSearchFilters();
  harness.api.syncSearchFieldFromLocation();
  assert.equal(harness.searchField.value, "");

  harness.runtime.now = NOW + policy.HOME_SEARCH_CLEAR_SETTLE_MS + 10;
  harness.api.restoreSearchFilters();
  harness.api.syncSearchFieldFromLocation();
  assert.equal(harness.searchField.value, "");
  assert.equal(harness.searchField.placeholder, "Search X videos");
  assert.equal(harness.api.searchFilters.keyword, "");
  assert.equal(harness.api.homeSearchClearActive(), false);
});

test("Following uses the same hydration guard when returning home from search", () => {
  const harness = createHarness("https://x.com/search?q=aurora&f=live");
  seedSearch(harness, "aurora");
  harness.api.goHomeTab("Following");
  harness.api.restoreSearchFilters();
  harness.api.syncSearchFieldFromLocation();
  assert.equal(harness.searchField.value, "");

  harness.location.assign("https://x.com/home");
  harness.runtime.now = NOW + 400;
  harness.api.restoreSearchFilters();
  harness.api.syncSearchFieldFromLocation();
  assert.equal(harness.searchField.value, "");
  assert.equal(harness.api.searchFilters.keyword, "");
});

test("already on /home, For You still clears leftover Search text", () => {
  const harness = createHarness("https://x.com/home");
  seedSearch(harness, "leftover query");
  harness.api.goHomeTab("For you");
  assert.equal(harness.searchField.value, "");
  assert.deepEqual(harness.runtime.clickedTabs, ["For you"]);
  assert.equal(harness.runtime.navigated.length, 0);
});

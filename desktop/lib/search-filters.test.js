const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadSearchFilters() {
  const marker = "/* SEARCH_FILTERS_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* SEARCH_FILTERS_END */");
  assert.ok(start !== -1 && end > start, "search filters policy block missing");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { emptySearchFilters, normalizeSearchTime, sanitizeSearchLocation, searchPlaceTerm, normalizeSearchFilters, searchFiltersActive, searchTimeMs, searchSinceTime, searchLocationQueryTerm, stripSearchFilterOperators, stripSearchPlaceTerm, displaySearchKeyword, parseSearchFiltersFromQuery, inferSearchTimeFromSince, searchFilterChipLabel, mediaFilterForMode, searchKeywordForQuery, buildFilteredSearchQuery, searchFeedForFilters, searchFilterUrl, itemTimestampMs, timeFilterCutoffMs, itemPassesTimeFilter, filterItemsByTime, searchFiltersEmptyCopy, clearSearchFilters, SEARCH_FILTERS_STORE };"
  )();
}

const api = loadSearchFilters();
const NOW = Date.parse("2026-12-26T15:00:00.000Z");

test("since_time cutoff math covers 1h, 24h, 7d, and any", () => {
  assert.equal(api.searchSinceTime("any", NOW), null);
  assert.equal(api.searchSinceTime("1h", NOW), Math.floor((NOW - 3600000) / 1000));
  assert.equal(api.searchSinceTime("24h", NOW), Math.floor((NOW - 86400000) / 1000));
  assert.equal(api.searchSinceTime("7d", NOW), Math.floor((NOW - 604800000) / 1000));
  assert.equal(api.searchTimeMs("any"), 0);
  assert.equal(api.searchTimeMs("1h"), 3600000);
  assert.equal(api.timeFilterCutoffMs("24h", NOW), NOW - 86400000);
  assert.equal(api.normalizeSearchTime("7D"), "7d");
  assert.equal(api.normalizeSearchTime("week"), "any");
});

test("place terms drop state noise and quote multi-word cities", () => {
  assert.equal(api.searchPlaceTerm("Denver, CO"), "Denver");
  assert.equal(api.searchPlaceTerm('  "Denver, CO"  '), "Denver");
  assert.equal(api.searchPlaceTerm("Los Angeles, CA"), '"Los Angeles"');
  assert.equal(api.searchPlaceTerm("Boulder"), "Boulder");
  assert.equal(api.searchPlaceTerm("Austin"), "Austin");
  assert.equal(api.searchPlaceTerm(""), "");
  assert.equal(api.searchPlaceTerm("Near me"), "");
  assert.equal(api.sanitizeSearchLocation('Denver "CO"'), "Denver CO");
  assert.equal(api.searchLocationQueryTerm({ nearMe: true, location: "Denver, CO" }), "near:me");
  assert.equal(api.searchLocationQueryTerm({ location: "Denver, CO" }), "Denver");
  assert.doesNotMatch(api.searchPlaceTerm("Denver, CO"), /near:|within:|geocode:/);
});

test("combined, Near me, location-only, and time-only queries stay valid for Watch, Read, and Mosaic", () => {
  const combined = api.buildFilteredSearchQuery({
    keyword: "wildfire",
    time: "1h",
    location: "Denver, CO",
    mode: "watch",
    now: NOW
  });
  assert.equal(
    combined,
    "wildfire filter:native_video Denver since_time:" + api.searchSinceTime("1h", NOW)
  );
  assert.doesNotMatch(combined, /near:|within:|geocode:/);

  const locationOnly = api.buildFilteredSearchQuery({
    keyword: "",
    time: "any",
    location: "Denver, CO",
    mode: "watch",
    now: NOW
  });
  assert.equal(locationOnly, "filter:native_video Denver");

  const nearMe = api.buildFilteredSearchQuery({
    keyword: "fire",
    time: "24h",
    nearMe: true,
    location: "Denver, CO",
    mode: "watch",
    now: NOW
  });
  assert.equal(nearMe, "fire filter:native_video near:me since_time:" + api.searchSinceTime("24h", NOW));
  assert.match(api.searchFilterUrl(nearMe, { nearMe: true, time: "24h" }, "live"), /[?&]lf=on(?:&|$)/);

  const losAngeles = api.buildFilteredSearchQuery({
    keyword: "",
    time: "any",
    location: "Los Angeles, CA",
    mode: "read",
    now: NOW
  });
  assert.equal(losAngeles, '"Los Angeles"');

  const timeOnlyRead = api.buildFilteredSearchQuery({
    keyword: "",
    time: "24h",
    location: "",
    mode: "read",
    now: NOW
  });
  assert.equal(timeOnlyRead, "since_time:" + api.searchSinceTime("24h", NOW));

  const mosaic = api.buildFilteredSearchQuery({
    keyword: "snow",
    time: "7d",
    location: "Boulder, CO",
    mode: "mosaic",
    now: NOW
  });
  assert.equal(
    mosaic,
    "snow filter:images Boulder since_time:" + api.searchSinceTime("7d", NOW)
  );

  const handle = api.buildFilteredSearchQuery({
    keyword: "@ada",
    time: "1h",
    location: "",
    mode: "watch",
    now: NOW
  });
  assert.match(handle, /^from:ada filter:native_video since_time:/);

  assert.equal(api.searchFeedForFilters({ time: "1h", location: "" }, ""), "live");
  assert.equal(api.searchFeedForFilters({ time: "any", location: "Denver" }, "top"), "top");
  assert.match(api.searchFilterUrl(combined, { time: "1h" }, "live"), /f=live$/);
  assert.equal(api.stripSearchPlaceTerm(api.displaySearchKeyword(combined), "Denver, CO"), "wildfire");
  assert.equal(api.displaySearchKeyword(locationOnly), "Denver");
});

test("parsing a search URL restores Near me and legacy place operators without polluting the keyword", () => {
  const query = "fire filter:native_video Denver since_time:" + api.searchSinceTime("1h", NOW);
  const parsed = api.parseSearchFiltersFromQuery(query, NOW);
  assert.equal(parsed.time, "1h");
  assert.equal(parsed.nearMe, false);
  assert.equal(api.stripSearchPlaceTerm(parsed.keyword, "Denver, CO"), "fire");

  const nearMe = api.parseSearchFiltersFromQuery("fire filter:native_video near:me since_time:" + api.searchSinceTime("24h", NOW), NOW);
  assert.equal(nearMe.nearMe, true);
  assert.equal(nearMe.location, "");
  assert.equal(nearMe.keyword, "fire");
  assert.equal(api.searchFilterChipLabel({ time: "24h", nearMe: true }), "24h · Near me");
  assert.equal(api.searchFilterChipLabel({ time: "1h", location: "Denver, CO" }), "1h · Denver, CO");
  assert.equal(api.searchFiltersActive(nearMe), true);

  const legacy = api.parseSearchFiltersFromQuery('fire filter:native_video near:"Denver, CO" within:25mi since_time:' + api.searchSinceTime("1h", NOW), NOW);
  assert.equal(legacy.location, "Denver, CO");
  assert.equal(legacy.keyword, "fire");
  assert.equal(api.stripSearchFilterOperators('near:"Denver, CO" within:25mi').includes("near:"), false);
});

test("client-side timestamp filtering respects windows, boundaries, and bad stamps", () => {
  const recent = { id: "1", datetime: new Date(NOW - 30 * 60 * 1000).toISOString() };
  const hourEdge = { id: "2", datetime: new Date(NOW - 3600000).toISOString() };
  const old = { id: "3", datetime: new Date(NOW - 2 * 3600000).toISOString() };
  const missing = { id: "4" };
  const malformed = { id: "5", datetime: "not-a-date", timestamp: "nope" };
  const epochSeconds = { id: "6", timestamp: Math.floor((NOW - 10 * 60 * 1000) / 1000) };
  const epochMs = { id: "7", time: NOW - 20 * 60 * 1000 };

  assert.equal(api.itemPassesTimeFilter(recent, "any", NOW), true);
  assert.equal(api.itemPassesTimeFilter(recent, "1h", NOW), true);
  assert.equal(api.itemPassesTimeFilter(hourEdge, "1h", NOW), true);
  assert.equal(api.itemPassesTimeFilter(old, "1h", NOW), false);
  assert.equal(api.itemPassesTimeFilter(old, "24h", NOW), true);
  assert.equal(api.itemPassesTimeFilter(missing, "1h", NOW), false);
  assert.equal(api.itemPassesTimeFilter(malformed, "1h", NOW), false);
  assert.equal(api.itemPassesTimeFilter(epochSeconds, "1h", NOW), true);
  assert.equal(api.itemPassesTimeFilter(epochMs, "1h", NOW), true);
  assert.equal(api.itemPassesTimeFilter(missing, "any", NOW), true);

  const kept = api.filterItemsByTime([recent, old, missing, epochMs], "1h", NOW);
  assert.deepEqual(kept.map((item) => item.id), ["1", "7"]);
  assert.equal(api.filterItemsByTime([recent, old], "any", NOW).length, 2);
});

test("clearing filters resets time, location, and Near me while keeping the keyword", () => {
  const cleared = api.clearSearchFilters({
    time: "7d",
    location: "Denver, CO",
    nearMe: true,
    keyword: "wildfire filter:native_video"
  });
  assert.deepEqual(cleared, { time: "any", location: "", nearMe: false, keyword: "wildfire" });
  assert.equal(api.searchFiltersActive(cleared), false);
  assert.equal(api.searchFilterChipLabel(cleared), "");
  assert.deepEqual(api.emptySearchFilters(), { time: "any", location: "", nearMe: false, keyword: "" });
  assert.equal(api.searchFiltersEmptyCopy("watch").action, "Clear filters");
  assert.match(api.searchFiltersEmptyCopy("read").title, /posts/);
  assert.match(api.searchFiltersEmptyCopy("mosaic").title, /images/);
});

test("the overlay opens filters from the search box and does not add a top-bar button", () => {
  assert.match(content, /function buildSearchFiltersPanel\(/);
  assert.match(content, /placeholder: "City or state \(e.g. Denver, CO\)"/);
  assert.match(content, /text: "Near me"/);
  assert.match(content, /searchInput.addEventListener\("focus"/);
  assert.match(content, /xvt-search-filter-chip/);
  assert.match(content, /text: "Clear filters"/);
  assert.match(content, /since_time:/);
  assert.match(content, /near:me/);
  assert.doesNotMatch(content, /within:25mi/);
  assert.doesNotMatch(content, /xvt-search-radius/);
  assert.doesNotMatch(content, /xvt-search-filter-btn/);
  assert.match(css, /\.xvt-search-filters/);
  assert.match(css, /\.xvt-search-filter-chip/);
  assert.match(css, /\.xvt-search-near-me/);
  assert.match(css, /@media \(max-width: 1199px\)/);
  assert.match(mobile, /\.xvt-search-filters/);
  const ui = content.slice(content.indexOf("function buildSearchFiltersPanel"), content.indexOf("function persistSearchFilters"));
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf(".xvt-search-filters"), css.indexOf(".xvt-topbar-actions")), /YouTube|Pinterest|TikTok|Reddit/i);
});

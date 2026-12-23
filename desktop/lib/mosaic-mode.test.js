const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadMosaicMode() {
  const readStart = content.indexOf("/* READ_MODE_START */");
  const readEnd = content.indexOf("/* READ_MODE_END */");
  const marker = "/* MOSAIC_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* MOSAIC_MODE_END */");
  assert.ok(readStart !== -1 && readEnd > readStart, "read mode policy block missing");
  assert.ok(start !== -1 && end > start, "mosaic mode policy block missing");
  const body = content.slice(readStart + "/* READ_MODE_START */".length, readEnd) + content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { normalizeViewMode, viewModeLabel, mosaicCardsFromPost, mosaicColumnCount, mosaicFullImageUrl, snapshotMosaicPin, emptyMosaicLibrary, normalizeMosaicLibrary, createMosaicCollection, ensureDefaultMosaicCollection, pinMosaicItem, unpinMosaicItem, mosaicPinsForFilter, collectionIdsForPin, mosaicEmptyCopy, mosaicSearchPlan, mosaicImageClickAction, mosaicZoomClickAction, mosaicLightboxActions, mosaicReturnState, readPostFromMosaicCard, mosaicReadPosts, MOSAIC_STORE, MOSAIC_DEFAULT_COLLECTION };"
  )();
}

const api = loadMosaicMode();

const photoPost = {
  id: "111",
  url: "https://x.com/ada/status/111",
  handle: "@ada",
  name: "Ada Lovelace",
  avatar: "https://pbs.twimg.com/profile_images/ada.jpg",
  timeText: "2h",
  text: "A photo from the lab",
  photos: [
    "https://pbs.twimg.com/media/one.jpg?name=small",
    "https://pbs.twimg.com/media/two.jpg?name=small",
    "javascript:alert(1)"
  ]
};

test("Mosaic is a third view mode beside Watch and Read", () => {
  assert.equal(api.normalizeViewMode("mosaic"), "mosaic");
  assert.equal(api.normalizeViewMode("MOSAIC"), "mosaic");
  assert.equal(api.normalizeViewMode("pinterest"), "watch");
  assert.equal(api.viewModeLabel("mosaic"), "Mosaic");
  assert.equal(api.MOSAIC_STORE, "xvtMosaic");
});

test("photo posts become one Mosaic card per https image", () => {
  const cards = api.mosaicCardsFromPost(photoPost);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].postId, "111");
  assert.equal(cards[0].handle, "@ada");
  assert.match(cards[0].image, /^https:\/\/pbs\.twimg\.com\/media\/one\.jpg/);
  assert.equal(cards[1].caption, "A photo from the lab");
  assert.equal(api.mosaicCardsFromPost({ id: "222", photos: [] }).length, 0);
  assert.equal(api.snapshotMosaicPin({ id: "nope", image: "https://pbs.twimg.com/media/x.jpg" }), null);
  assert.equal(api.snapshotMosaicPin({ id: "111", image: "https://pbs.twimg.com/media/one.jpg", handle: "@ada" }).url, "https://x.com/ada/status/111");
});

test("column counts follow phone, tablet, and desktop widths", () => {
  assert.equal(api.mosaicColumnCount(390), 2);
  assert.equal(api.mosaicColumnCount(768), 3);
  assert.equal(api.mosaicColumnCount(1024), 4);
  assert.equal(api.mosaicColumnCount(1280), 5);
  assert.match(api.mosaicFullImageUrl("https://pbs.twimg.com/media/one.jpg?name=small"), /name=large/);
});

test("Pin to Mosaic stores images in local collections and can unpin them", () => {
  const created = api.createMosaicCollection(api.emptyMosaicLibrary(), "Studio", "c1", 10);
  assert.equal(created.error, null);
  const pin = api.mosaicCardsFromPost(photoPost)[0];
  const saved = api.pinMosaicItem(created.library, pin, "c1", 11);
  assert.equal(saved.pinned, true);
  assert.deepEqual(api.collectionIdsForPin(saved.library, pin.id), ["c1"]);
  assert.equal(api.mosaicPinsForFilter(saved.library, "c1").length, 1);
  assert.equal(api.mosaicPinsForFilter(saved.library, "*")[0].name, "Ada Lovelace");
  const removed = api.unpinMosaicItem(saved.library, pin.id, "c1", 12);
  assert.equal(api.mosaicPinsForFilter(removed.library, "*").length, 0);
  const fallback = api.ensureDefaultMosaicCollection(api.emptyMosaicLibrary(), "pinned1", 13);
  assert.equal(fallback.collection.name, api.MOSAIC_DEFAULT_COLLECTION);
});

test("empty states cover a live wall and empty collections", () => {
  assert.equal(api.mosaicEmptyCopy("live").title, "Looking for images…");
  assert.equal(api.mosaicEmptyCopy("pinned").title, "No pinned images yet");
  assert.equal(api.mosaicEmptyCopy("collection").title, "Nothing pinned here yet");
  assert.deepEqual(api.mosaicSearchPlan("@ada"), { kind: "profile", handle: "ada", query: "" });
});

test("the overlay exposes Mosaic, Pin to Mosaic, and a masonry wall", () => {
  assert.match(content, /text: "Mosaic"/);
  assert.match(content, /text: "Pin to Mosaic"/);
  assert.match(content, /function renderMosaic\(/);
  assert.match(content, /function setMosaicPane\(/);
  assert.match(content, /aria-label": "Watch, Read, or Mosaic"/);
  assert.match(content, /Load More Images/);
  assert.match(css, /\.xvt-mosaic-wall/);
  assert.match(css, /column-count:\s*5/);
  assert.match(css, /column-count:\s*2/);
  assert.match(css, /\.xvt-mosaic-pin/);
  assert.match(mobile, /\.xvt-mosaic-wall/);
  assert.match(mobile, /\.xvt-mosaic-pin/);
});

test("Mosaic image click opens Read and the magnifying glass opens the lightbox", () => {
  assert.equal(api.mosaicImageClickAction(), "read");
  assert.equal(api.mosaicZoomClickAction(), "lightbox");
  const cardUi = content.slice(content.indexOf("function buildMosaicCard"), content.indexOf("function renderMosaic"));
  assert.match(cardUi, /openReadFromMosaic\(pin\)/);
  assert.match(cardUi, /xvt-mosaic-zoom/);
  assert.match(cardUi, /stopPropagation\(\)/);
  assert.match(cardUi, /openMosaicLightbox\(pin\)/);
  assert.match(css, /\.xvt-mosaic-zoom/);
  assert.match(mobile, /\.xvt-mosaic-zoom/);
});

test("lightbox returns to Mosaic or opens Read, with Open on X kept secondary", () => {
  assert.deepEqual(api.mosaicLightboxActions(), ["mosaic", "read", "open-on-x"]);
  const lightboxUi = content.slice(content.indexOf("function openMosaicLightbox"), content.indexOf("function pinCardToCollection"));
  assert.match(lightboxUi, /text: "Mosaic"/);
  assert.match(lightboxUi, /text: "Read"/);
  assert.match(lightboxUi, /text: "Open on X"/);
  assert.match(lightboxUi, /closeMosaicLightbox\(\)/);
  assert.match(lightboxUi, /openReadFromMosaic\(pin\)/);
  assert.match(css, /\.xvt-mosaic-lightbox-read/);
});

test("Read from Mosaic can rebuild a pinned post that left the live timeline", () => {
  const pin = api.mosaicCardsFromPost(photoPost)[0];
  const fromPin = api.readPostFromMosaicCard(pin, null);
  assert.equal(fromPin.id, "111");
  assert.equal(fromPin.text, "A photo from the lab");
  assert.equal(fromPin.photos[0], pin.image);
  const live = api.readPostFromMosaicCard(pin, {
    id: "111",
    url: "https://x.com/ada/status/111",
    handle: "@ada",
    name: "Ada Lovelace",
    text: "Full live caption with more detail",
    photos: photoPost.photos
  });
  assert.equal(live.text, "Full live caption with more detail");
  const injected = api.mosaicReadPosts([{ id: "222", text: "Other" }], fromPin);
  assert.equal(injected[0].id, "111");
  assert.equal(api.mosaicReadPosts([{ id: "111", text: "Already here" }], fromPin)[0].text, "Already here");
});

test("Back to Mosaic restores Live or Pinned pane, collection, and scroll", () => {
  assert.deepEqual(api.mosaicReturnState("pinned", "studio", 420), {
    pane: "pinned",
    collection: "studio",
    scrollTop: 420
  });
  assert.deepEqual(api.mosaicReturnState("live", "studio", 18.5), {
    pane: "live",
    collection: "*",
    scrollTop: 18.5
  });
  assert.equal(api.mosaicReturnState("pinned", "", -4).scrollTop, 0);
  assert.match(content, /function backToMosaic\(/);
  assert.match(content, /text: "Back to Mosaic"/);
  assert.match(content, /restoreMosaicScroll\(saved\.scrollTop\)/);
  assert.match(content, /mosaicPane = saved\.pane/);
  assert.match(content, /mosaicCollection = saved\.collection/);
  assert.match(content, /clearMosaicReadReturn\(\)/);
  assert.match(content, /openReadDetail\(readFocusPost\)/);
  assert.match(content, /text: "Back to Read"/);
  assert.match(css, /\.xvt-mosaic-back-btn/);
  assert.match(css, /\.xvt-read-focus/);
});

test("mode names and Mosaic UI strings stay Watch, Read, and Mosaic", () => {
  const start = content.indexOf("/* MOSAIC_MODE_START */");
  const ui = content.slice(content.indexOf("xvt-mode-switch") - 400, content.indexOf("xvt-mode-switch") + 1400);
  const mosaicUi = content.slice(content.indexOf("function buildMosaicCard"), content.indexOf("function renderMosaic"));
  for (const chunk of [ui, mosaicUi, css.slice(css.indexOf("Mosaic mode"))]) {
    assert.doesNotMatch(chunk, /YouTube|Pinterest|TikTok|Reddit/i);
  }
  assert.doesNotMatch(content.slice(start, content.indexOf("/* MOSAIC_MODE_END */")), /YouTube|Pinterest|TikTok|Reddit/i);
});

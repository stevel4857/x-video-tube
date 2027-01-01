const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const content = fs.readFileSync(path.join(root, "content.js"), "utf8");
const css = fs.readFileSync(path.join(root, "content.css"), "utf8");
const mobile = fs.readFileSync(path.join(root, "android/app/src/main/assets/xvt-mobile.css"), "utf8");

function loadLibraryMode() {
  const featuresStart = content.indexOf("/* XVT_FEATURES_START */");
  const featuresEnd = content.indexOf("/* XVT_FEATURES_END */");
  const marker = "/* LIBRARY_MODE_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* LIBRARY_MODE_END */");
  assert.ok(featuresStart !== -1 && featuresEnd > featuresStart, "feature policy block missing");
  assert.ok(start !== -1 && end > start, "library mode policy block missing");
  const body = content.slice(featuresStart + "/* XVT_FEATURES_START */".length, featuresEnd);
  return new Function(
    body + "\nreturn { emptyLibrary, createCategory, toggleVideoInCategory, emptyMosaicLibrary, createMosaicCollection, pinMosaicItem, mosaicCardsFromPost, collectLibraryItems, filterLibraryItems, libraryLocalCount, unifyLibraryItems, libraryViewItems, libraryUnifiedCount, libraryFilterNeedsBookmarks, libraryBookmarkIsVideo, libraryViewEmptyPlan, rememberLibraryBookmarkItem, addLibraryTag, removeLibraryTag, tagsForLibraryItem, allLibraryTagNames, setLibrarySource, exportMorphxLibrary, importMorphxLibrary, libraryExportFilename, libraryBookmarksFromTimeline, libraryBookmarkAccessPlan, libraryOpenAction, libraryReturnLabel, libraryEmptyCopy, libraryHelpCopy, libraryHelpTogglePlan, libraryStoragePlan, libraryLocalFolders, libraryXBookmarkFolders, libraryFolderSections, libraryXFolderOpenPlan, libraryLocalFolderFilterPlan, libraryFolderRenderSig, libraryFolderRenderPlan, LIBRARY_TAGS_STORE, LIBRARY_SOURCES_STORE };"
  )();
}

const api = loadLibraryMode();

const video = {
  id: "111",
  url: "https://x.com/ada/status/111",
  handle: "@ada",
  name: "Ada Lovelace",
  caption: "A short film about engines",
  poster: "https://pbs.twimg.com/poster.jpg",
  avatar: "",
  duration: "1:02",
  timeText: "2h"
};

const post = {
  id: "222",
  url: "https://x.com/grace/status/222",
  handle: "@grace",
  name: "Grace Hopper",
  caption: "Notes on compilers",
  poster: "",
  avatar: "",
  duration: "",
  timeText: "3h"
};

const photoPost = {
  id: "333",
  url: "https://x.com/ada/status/333",
  handle: "@ada",
  name: "Ada Lovelace",
  text: "A photo from the lab",
  photos: ["https://pbs.twimg.com/media/one.jpg?name=small"]
};

function savedLibrary() {
  let lib = api.createCategory(api.emptyLibrary(), "Films", "films", 1).library;
  lib = api.toggleVideoInCategory(lib, video, "films", 2).library;
  lib = api.createCategory(lib, "Notes", "notes", 3).library;
  lib = api.toggleVideoInCategory(lib, post, "notes", 4).library;
  return lib;
}

function pinnedLibrary() {
  const created = api.createMosaicCollection(api.emptyMosaicLibrary(), "Pinned", "c1", 5);
  const pin = api.mosaicCardsFromPost(photoPost)[0];
  return api.pinMosaicItem(created.library, pin, "c1", 6).library;
}

test("Library gathers Watch saves, Read saves, and Mosaic pins without duplicating pin storage", () => {
  const sources = api.setLibrarySource({ items: {}, updatedAt: 0 }, "111", "watch", 7);
  const withRead = api.setLibrarySource(sources.sources, "222", "read", 8);
  const items = api.collectLibraryItems({
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: { items: {}, updatedAt: 0 },
    sources: withRead.sources
  });
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((item) => item.kind).sort(), ["pinned", "post", "video"]);
  assert.equal(items.find((item) => item.id === "111").kind, "video");
  assert.equal(items.find((item) => item.id === "222").kind, "post");
  assert.equal(items.find((item) => item.kind === "pinned").postId, "333");
  assert.equal(api.libraryLocalCount(items), 3);
  const again = api.collectLibraryItems({
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: { items: {}, updatedAt: 0 },
    sources: withRead.sources
  });
  assert.equal(again.length, 3);
});

test("filters, search, and tags narrow the local Library", () => {
  let tags = api.addLibraryTag({ items: {}, updatedAt: 0 }, "v:111", "Watch Later", 9).tags;
  tags = api.addLibraryTag(tags, "v:222", "Ideas", 10).tags;
  const items = api.collectLibraryItems({
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: tags,
    sources: { items: { 111: "watch", 222: "read" }, updatedAt: 0 }
  });
  assert.deepEqual(api.filterLibraryItems(items, { filter: "videos" }).map((item) => item.id), ["111"]);
  assert.deepEqual(api.filterLibraryItems(items, { filter: "posts" }).map((item) => item.id), ["222"]);
  assert.equal(api.filterLibraryItems(items, { filter: "pinned" }).length, 1);
  assert.equal(api.libraryEmptyCopy("folder").title, "No items in this folder");
  assert.equal(api.filterLibraryItems(items, { filter: "all" }).length, 3);
  assert.equal(api.filterLibraryItems(items, { query: "engines" })[0].id, "111");
  assert.equal(api.filterLibraryItems(items, { query: "Grace" })[0].id, "222");
  assert.equal(api.filterLibraryItems(items, { query: "@ada" }).length, 2);
  assert.equal(api.filterLibraryItems(items, { query: "Watch Later" })[0].id, "111");
  assert.equal(api.filterLibraryItems(items, { tag: "Ideas" })[0].id, "222");
  assert.deepEqual(api.tagsForLibraryItem(tags, "v:111"), ["Watch Later"]);
  const removed = api.removeLibraryTag(tags, "v:111", "watch later", 11);
  assert.equal(removed.removed, true);
  assert.deepEqual(api.tagsForLibraryItem(removed.tags, "v:111"), []);
  assert.deepEqual(api.allLibraryTagNames(tags).sort(), ["Ideas", "Watch Later"]);
  assert.equal(api.addLibraryTag(tags, "v:111", "  ", 12).error, "Enter a tag name.");
});

test("JSON export and import merge Library items, pins, and tags without duplicating IDs", () => {
  let tags = api.addLibraryTag({ items: {}, updatedAt: 0 }, "v:111", "Tech", 13).tags;
  const state = {
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: tags,
    sources: { items: { 111: "watch", 222: "read" }, updatedAt: 0 }
  };
  const json = api.exportMorphxLibrary(state, "2026-12-23T00:00:00.000Z");
  const parsed = JSON.parse(json);
  assert.equal(parsed.kind, "morphx-library");
  assert.equal(parsed.version, 1);
  assert.equal(api.libraryExportFilename(new Date("2026-12-23T15:00:00.000Z")), "morphx-library-2026-12-23.json");

  const empty = {
    library: api.emptyLibrary(),
    mosaicLibrary: api.emptyMosaicLibrary(),
    tags: { items: {}, updatedAt: 0 },
    sources: { items: {}, updatedAt: 0 }
  };
  const imported = api.importMorphxLibrary(empty, json, 14);
  assert.equal(imported.error, null);
  assert.equal(imported.imported, 3);
  assert.equal(api.collectLibraryItems(imported).length, 3);
  assert.deepEqual(api.tagsForLibraryItem(imported.tags, "v:111"), ["Tech"]);

  const again = api.importMorphxLibrary(imported, json, 15);
  assert.equal(again.error, null);
  assert.equal(again.imported, 0);
  assert.equal(api.collectLibraryItems(again).length, 3);

  assert.match(api.importMorphxLibrary(empty, "{", 16).error, /JSON/);
  assert.match(api.importMorphxLibrary(empty, "{\"kind\":\"nope\"}", 16).error, /Library backup/);
});

test("X Bookmarks parse live posts and signed-out Library shows an Open on X prompt", () => {
  const body = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            entries: [
              {
                entryId: "tweet-444",
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        rest_id: "444",
                        legacy: {
                          full_text: "A bookmarked note",
                          extended_entities: { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/media/note.jpg" }] }
                        },
                        core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada Lovelace" } } } }
                      }
                    }
                  }
                }
              },
              { entryId: "cursor-bottom-1", content: { cursorType: "Bottom", value: "CURSOR9" } }
            ]
          }]
        }
      }
    }
  };
  const parsed = api.libraryBookmarksFromTimeline(body);
  assert.equal(parsed.posts.length, 1);
  assert.equal(parsed.posts[0].id, "444");
  assert.equal(parsed.posts[0].kind, "bookmark");
  assert.equal(parsed.posts[0].handle, "@ada");
  assert.equal(parsed.posts[0].text, "A bookmarked note");
  assert.equal(parsed.cursor, "CURSOR9");
  const live = api.libraryBookmarksFromTimeline(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "bookmarks.json"), "utf8")));
  assert.ok(live.posts.length > 0);
  assert.ok(live.posts.some((post) => !api.libraryBookmarkIsVideo(post)));
  const photo = live.posts.find((post) => post.id === "2134187366151856508");
  const text = live.posts.find((post) => post.id === "2134979769414668523");
  assert.equal(live.posts.length, 2);
  assert.equal(live.posts.some((post) => post.id === "2134979769414668523"), true);
  assert.equal(photo.name, "Ram Maheshwari");
  assert.equal(photo.handle, "@rammcodes");
  assert.ok(photo.photos.length > 0);
  assert.equal(text.name, "Michael Salla");
  assert.equal(text.handle, "@MichaelSalla");
  assert.equal(text.hasVideo, false);
  assert.match(text.text, /Time Travel and the 1561 Nuremberg UFO Mystery/);
  assert.equal(live.cursor, "HBbk5buN5vezpzQAAA==");
  assert.equal(api.libraryBookmarkAccessPlan({ signedIn: false }).status, "signed-out");
  assert.equal(api.libraryBookmarkAccessPlan({ signedIn: false }).copy.href, "https://x.com/i/bookmarks");
  assert.equal(api.libraryBookmarkAccessPlan({ signedIn: true, loading: true }).status, "loading");
  assert.equal(api.libraryBookmarkAccessPlan({ signedIn: true, count: 0 }).status, "empty");
  assert.equal(api.libraryOpenAction({ kind: "video" }), "watch-stage");
  assert.equal(api.libraryOpenAction({ kind: "post" }), "read-detail");
  assert.equal(api.libraryOpenAction({ kind: "pinned" }), "mosaic-lightbox");
  assert.equal(api.libraryOpenAction({ kind: "bookmark", duration: "1:02", hasVideo: true }), "watch-stage");
  assert.equal(api.libraryOpenAction({ kind: "bookmark" }), "read-detail");
  assert.equal(api.libraryReturnLabel("read"), "Back to Read");
  assert.equal(api.libraryStoragePlan().server, false);
  assert.equal(api.LIBRARY_TAGS_STORE, "xvtLibraryTags");
});

test("Library shows local folders and X Bookmark folders without cluttering unsigned or free accounts", () => {
  const cats = savedLibrary().categories;
  const local = api.libraryLocalFolders(cats);
  assert.deepEqual(local.map((folder) => folder.name), ["Films", "Notes"]);

  const unsigned = api.libraryFolderSections({
    categories: cats,
    signedIn: false,
    folderMode: true,
    folders: [{ id: "10", name: "AIFilm", color: "#f91880" }]
  });
  assert.equal(unsigned.showLocal, true);
  assert.equal(unsigned.showX, false);
  assert.deepEqual(unsigned.xBookmarks, []);
  assert.equal(unsigned.localTitle, "Local Folders");

  const free = api.libraryFolderSections({
    categories: cats,
    signedIn: true,
    folderMode: false,
    folders: [{ id: "10", name: "AIFilm" }]
  });
  assert.equal(free.showX, true);
  assert.deepEqual(free.xBookmarks.map((folder) => folder.name), ["All Bookmarks"]);
  assert.equal(free.xTitle, "X Bookmarks");

  const premium = api.libraryFolderSections({
    categories: cats,
    signedIn: true,
    folderMode: true,
    folders: [
      { id: "10", name: "AIFilm", color: "#f91880" },
      { id: "11", name: "Health" }
    ]
  });
  assert.deepEqual(premium.xBookmarks.map((folder) => folder.name), ["All Bookmarks", "AIFilm", "Health"]);
  assert.equal(premium.xBookmarks[1].kind, "folder");
  assert.equal(premium.xBookmarks[1].id, "10");

  const emptyLocal = api.libraryFolderSections({ categories: [], signedIn: false });
  assert.equal(emptyLocal.showLocal, false);
  assert.equal(emptyLocal.showX, false);

  assert.deepEqual(api.libraryXFolderOpenPlan("all", ""), {
    open: true, closeLibrary: true, viewMode: "watch", kind: "all", folderId: ""
  });
  assert.deepEqual(api.libraryXFolderOpenPlan("folder", "10"), {
    open: true, closeLibrary: true, viewMode: "watch", kind: "folder", folderId: "10"
  });
  assert.equal(api.libraryXFolderOpenPlan("folder", "").open, false);
  assert.deepEqual(api.libraryLocalFolderFilterPlan("films", cats), { folderId: "films", active: true });
  assert.deepEqual(api.libraryLocalFolderFilterPlan("missing", cats), { folderId: "", active: false });

  const filmsOnly = api.collectLibraryItems({
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: { items: {}, updatedAt: 0 },
    sources: { items: { 111: "watch", 222: "read" }, updatedAt: 0 },
    categoryId: "films"
  });
  assert.deepEqual(filmsOnly.map((item) => item.id), ["111"]);

  assert.match(content, /function renderLibraryFolders\(/);
  assert.match(content, /function openLibraryXFolder\(/);
  assert.match(content, /text: sections.localTitle/);
  assert.match(content, /text: sections.xTitle/);
  assert.match(content, /openBookmarkList\(plan.kind, plan.folderId\)/);
  assert.match(content, /ensureXFolders\(\)\.then/);
  assert.match(css, /\.xvt-library-folders/);
  assert.match(css, /\.xvt-library-folder/);
  assert.match(mobile, /\.xvt-library-folder/);
  const folderUi = content.slice(content.indexOf("function renderLibraryFolders"), content.indexOf("function unsaveLibraryItem"));
  assert.doesNotMatch(folderUi, /YouTube|Pinterest|TikTok|Reddit/i);
});

test("Library folder buttons stay put when the folder list and active state are unchanged", () => {
  const state = {
    categories: savedLibrary().categories,
    signedIn: true,
    folderMode: true,
    folders: [{ id: "10", name: "AIFilm", color: "#f91880" }],
    activeLocal: "films"
  };
  const first = api.libraryFolderRenderSig(state);
  const again = api.libraryFolderRenderSig({
    categories: savedLibrary().categories,
    signedIn: true,
    folderMode: true,
    folders: [{ id: "10", name: "AIFilm", color: "#f91880" }],
    activeLocal: "films"
  });
  assert.equal(first, again);
  assert.equal(api.libraryFolderRenderPlan(first, again).rebuild, false);
  assert.equal(api.libraryFolderRenderPlan("", first).rebuild, true);
  assert.equal(api.libraryFolderRenderPlan(first, api.libraryFolderRenderSig({ ...state, activeLocal: "" })).rebuild, true);
  assert.equal(api.libraryFolderRenderPlan(first, api.libraryFolderRenderSig({
    ...state,
    folders: [{ id: "10", name: "AIFilm", color: "#f91880" }, { id: "11", name: "Health" }]
  })).rebuild, true);
  const render = content.slice(content.indexOf("function renderLibraryFolders"), content.indexOf("function unsaveLibraryItem"));
  assert.match(render, /libraryFolderRenderSig/);
  assert.match(render, /libraryFolderRenderPlan/);
  assert.match(render, /if \(!libraryFolderRenderPlan\(libraryFolders\.dataset\.sig, sig\)\.rebuild\) return;/);
});

function sampleBookmarks() {
  return [
    {
      key: "b:444",
      id: "444",
      kind: "bookmark",
      source: "x",
      handle: "@ada",
      name: "Ada Lovelace",
      text: "A bookmarked film",
      duration: "0:42",
      hasVideo: true,
      local: false,
      tags: []
    },
    {
      key: "b:555",
      id: "555",
      kind: "bookmark",
      source: "x",
      handle: "@grace",
      name: "Grace Hopper",
      text: "A bookmarked article about compilers",
      duration: "",
      hasVideo: false,
      local: false,
      tags: []
    },
    {
      key: "b:111",
      id: "111",
      kind: "bookmark",
      source: "x",
      handle: "@ada",
      name: "Ada Lovelace",
      text: "A short film about engines",
      duration: "1:02",
      hasVideo: true,
      local: false,
      tags: []
    }
  ];
}

test("Library All, Videos, and Posts unify local saves with X Bookmarks", () => {
  const sources = { items: { 111: "watch", 222: "read" }, updatedAt: 0 };
  const localItems = api.collectLibraryItems({
    library: savedLibrary(),
    mosaicLibrary: pinnedLibrary(),
    tags: { items: {}, updatedAt: 0 },
    sources: sources
  });
  const bookmarks = sampleBookmarks();
  const unified = api.unifyLibraryItems(localItems, bookmarks);
  assert.equal(api.libraryLocalCount(localItems), 3);
  assert.equal(api.libraryUnifiedCount(localItems, bookmarks), 5);
  assert.equal(unified.length, 5);
  assert.equal(unified.filter((item) => item.id === "111").length, 1);
  assert.equal(unified.find((item) => item.id === "111").local, true);

  const allItems = api.libraryViewItems({ filter: "all", localItems: localItems, bookmarks: bookmarks });
  assert.equal(api.filterLibraryItems(allItems, { filter: "all" }).length, 5);
  assert.deepEqual(
    api.filterLibraryItems(api.libraryViewItems({ filter: "videos", localItems: localItems, bookmarks: bookmarks }), { filter: "videos" }).map((item) => item.id).sort(),
    ["111", "444"]
  );
  assert.deepEqual(
    api.filterLibraryItems(api.libraryViewItems({ filter: "posts", localItems: localItems, bookmarks: bookmarks }), { filter: "posts" }).map((item) => item.id).sort(),
    ["222", "555"]
  );
  assert.equal(api.filterLibraryItems(api.libraryViewItems({ filter: "pinned", localItems: localItems, bookmarks: bookmarks }), { filter: "pinned" }).length, 1);
  assert.deepEqual(
    api.filterLibraryItems(api.libraryViewItems({ filter: "bookmarks", localItems: localItems, bookmarks: bookmarks }), { filter: "bookmarks" }).map((item) => item.id),
    ["444", "555", "111"]
  );

  assert.equal(api.libraryBookmarkIsVideo(bookmarks[0]), true);
  assert.equal(api.libraryBookmarkIsVideo(bookmarks[1]), false);
  assert.equal(api.filterLibraryItems(allItems, { filter: "all", query: "bookmarked film" })[0].id, "444");
  assert.equal(api.filterLibraryItems(allItems, { filter: "videos", query: "Ada" }).length, 2);
  assert.equal(api.filterLibraryItems(allItems, { filter: "posts", query: "bookmarked article" })[0].id, "555");
  assert.equal(api.libraryFilterNeedsBookmarks("all"), true);
  assert.equal(api.libraryFilterNeedsBookmarks("videos"), true);
  assert.equal(api.libraryFilterNeedsBookmarks("posts"), true);
  assert.equal(api.libraryFilterNeedsBookmarks("bookmarks"), true);
  assert.equal(api.libraryFilterNeedsBookmarks("pinned"), false);

  const folderOnly = api.libraryViewItems({
    filter: "all",
    localItems: localItems.filter((item) => item.id === "111"),
    bookmarks: bookmarks,
    localFolderActive: true
  });
  assert.deepEqual(folderOnly.map((item) => item.id), ["111"]);

  const remembered = api.rememberLibraryBookmarkItem(bookmarks, video);
  assert.equal(remembered[0].id, "111");
  assert.equal(remembered[0].kind, "bookmark");
  assert.equal(remembered.filter((item) => item.id === "111").length, 1);
});

test("Library waits for X Bookmarks instead of flashing an empty Videos or Posts state", () => {
  const loading = api.libraryViewEmptyPlan({
    filter: "videos",
    visibleCount: 0,
    signedIn: true,
    bookmarksStatus: "loading",
    localCount: 0
  });
  assert.equal(loading.show, true);
  assert.equal(loading.copy.title, "Loading X Bookmarks…");

  const idle = api.libraryViewEmptyPlan({
    filter: "posts",
    visibleCount: 0,
    signedIn: true,
    bookmarksStatus: "idle",
    localCount: 0
  });
  assert.equal(idle.copy.title, "Loading X Bookmarks…");

  const emptyVideos = api.libraryViewEmptyPlan({
    filter: "videos",
    visibleCount: 0,
    signedIn: true,
    bookmarksStatus: "empty",
    localCount: 0
  });
  assert.equal(emptyVideos.copy.title, "No saved videos yet");
  assert.match(emptyVideos.copy.sub, /bookmark a video on X/);

  const emptyPosts = api.libraryViewEmptyPlan({
    filter: "posts",
    visibleCount: 0,
    signedIn: false,
    bookmarksStatus: "signed-out",
    localCount: 0
  });
  assert.equal(emptyPosts.copy.title, "No saved posts yet");
  assert.match(api.libraryEmptyCopy("posts").sub, /bookmark a post on X/);

  const search = api.libraryViewEmptyPlan({
    filter: "all",
    visibleCount: 0,
    query: "zzz",
    signedIn: true,
    bookmarksStatus: "ready"
  });
  assert.equal(search.copy.title, "No matching items");

  const bookmarksSignedOut = api.libraryViewEmptyPlan({
    filter: "bookmarks",
    visibleCount: 0,
    signedIn: false,
    bookmarksStatus: "signed-out"
  });
  assert.equal(bookmarksSignedOut.copy.title, "Sign in to load X Bookmarks");

  assert.match(content, /function openLibrary\(/);
  assert.match(content.slice(content.indexOf("function openLibrary("), content.indexOf("function librarySignedIn(")), /loadLibraryBookmarks\(\)/);
  assert.doesNotMatch(content.slice(content.indexOf("function openLibrary("), content.indexOf("function librarySignedIn(")), /if \(libraryFilter === "bookmarks"\) loadLibraryBookmarks\(\)/);
  assert.match(content, /libraryUnifiedCount\(/);
  assert.match(content, /libraryViewItems\(/);
  assert.match(content, /noteLibraryBookmarkSaved\(/);
});

test("Library lives in the pulldown menu and keeps Watch, Read, and Mosaic uncluttered", () => {
  assert.match(content, /menuAction\("Library", \(\) => openLibrary\(\)\)/);
  assert.match(content, /menuAction\("Creator Studio"/);
  assert.match(content, /aria-label": "Watch, Read, or Mosaic"/);
  assert.doesNotMatch(content, /aria-label": "Watch, Read, Mosaic, or Library"/);
  assert.match(content, /text: "Watch"/);
  assert.match(content, /text: "Read"/);
  assert.match(content, /text: "Mosaic"/);
  assert.match(content, /function openLibrary\(/);
  assert.match(content, /function renderLibrary\(/);
  assert.match(content, /function downloadMorphxLibrary\(/);
  assert.match(content, /function importMorphxLibraryFile\(/);
  assert.match(content, /Export JSON/);
  assert.match(content, /Import JSON/);
  assert.match(content, /X Bookmarks/);
  assert.match(content, /\+ Tag/);
  assert.match(content, /Open on X/);
  assert.match(content, /Back to Library/);
  assert.match(content, /if \(libraryOpen\) closeLibraryPanel\(false\)/);
  assert.match(css, /#xvt-library/);
  assert.match(css, /\.xvt-library-help/);
  assert.match(mobile, /\.xvt-library-help-btn/);
});

test("Library help is a short local explanation with a dismissible header button", () => {
  const copy = api.libraryHelpCopy();
  assert.equal(copy.title, "About Library");
  assert.equal(copy.sections.length, 3);
  assert.match(copy.sections[0].text, /Watch/);
  assert.match(copy.sections[0].text, /Read/);
  assert.match(copy.sections[0].text, /Mosaic/);
  assert.match(copy.sections[0].text, /X Bookmarks/);
  assert.match(copy.sections[1].text, /local on this device/);
  assert.match(copy.sections[2].text, /Export JSON/);
  assert.match(copy.sections[2].text, /Import JSON/);
  assert.equal(api.libraryHelpTogglePlan(false).open, true);
  assert.equal(api.libraryHelpTogglePlan(true).open, false);
  assert.match(content, /class: "xvt-library-help-btn"/);
  assert.match(content, /function toggleLibraryHelp\(/);
  assert.match(content, /function closeLibraryHelp\(/);
  assert.match(content, /Escape" && libraryHelpOpen/);
  assert.match(content, /if \(libraryHelpOpen\) closeLibraryHelp\(\)/);
  assert.match(css, /\.xvt-library-help-btn/);
  assert.match(css, /prefers-color-scheme:\s*light/);
  assert.match(css, /max-width:\s*calc\(100vw - 24px\)/);
  const ui = content.slice(content.indexOf("function buildLibraryPanel"), content.indexOf("function persistLibrary"));
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(content.slice(content.indexOf("/* LIBRARY_MODE_START */"), content.indexOf("/* LIBRARY_MODE_END */")), /YouTube|Pinterest|TikTok|Reddit/i);
  assert.doesNotMatch(css.slice(css.indexOf("Library: local saved collection")), /YouTube|Pinterest|TikTok|Reddit/i);
});

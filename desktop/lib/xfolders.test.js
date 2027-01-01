const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const content = fs.readFileSync(path.join(__dirname, "..", "..", "content.js"), "utf8");

function loadFeatures() {
  const marker = "/* XVT_FEATURES_START */";
  const start = content.indexOf(marker);
  const end = content.indexOf("/* XVT_FEATURES_END */");
  const body = content.slice(start + marker.length, end);
  return new Function(
    body + "\nreturn { xFolderAccessPlan, parseBookmarkFolders, bookmarkVideosFromTimeline, readBookmarkPage, localSaveMovePlan, bookmarksCollapsedPlan, moveToXFoldersPlan, createdFolderId, bookmarkAddOk, emptyLibrary, createCategory, toggleVideoInCategory, folderChipMark, nextBookmarkCursor, followBookmarkPages, bookmarkPageApplies, bookmarkFetchStop, bookmarkFoldersOpenPlan, bookmarksToggleTip, bookmarksToggleAction, bookmarkTapPlan, bookmarkButtonLabel, cardAuthorLines, videoSearchPlan, channelMatchesFromTypeahead, channelViewQueries, channelViewPlan, channelProfileFromBody, channelLeadPlan, channelTimelineFeatures, missingFeatureNames, channelSuggestionTerm, channelSuggestionPlan, pinnedBarLimit, pinnedBarSlice, pinnedSearchPlan, pinnedPanelGroups, pinnedPlace, pinnedInsert, pinnedMove, unpinChannelConfirm, pinnedAvatarUrl, pinnedNeedsProfile, pinnedLabel, pinnedInitial, pinnedProfileMerge, postComposerUrl, postComposerStillOpen, postComposerFinished, postComposerSent, postComposerPopupPlan, linkPlan, linkifyPlain, partsFromEntities, displayUrlToHref, languagePrimary, scriptLanguage, translationOffer, xTranslationPath, parseXTranslation, unionBookmarkVideos, bookmarkPool, showRemoveBookmark, removeBookmarkPlan, createBookmarkPlan, bookmarkMutationResult, runBookmarkMutation, bookmarkCacheWithout, bookmarkListAfterRemove, anchoredMenuPlan, manualInstallPlan, shouldCheckForUpdate, updateNoticePlan, versionFromManifestText, isNewerVersion, UPDATE_MANIFEST_URL, UPDATE_STORE_URL, UPDATE_ZIP_URL, UPDATE_CHECK_MS, deleteBookmarkFolderPlan, deleteBookmarkFolderResult, folderDeleteConfirm, foldersAfterDelete, folderAddPlan, folderAddResult, bookmarkFolderOfferPlan, folderListRefreshPlan, folderPickerDismissPlan };"
  )();
}

const api = loadFeatures();

function video(id) {
  return {
    id,
    url: "https://x.com/ada/status/" + id,
    handle: "@ada",
    name: "Ada",
    caption: "clip " + id
  };
}

test("Premium bookmark folders replace local saves only when X returns a folder list", () => {
  const denied = api.xFolderAccessPlan({
    httpStatus: 200,
    body: { errors: [{ message: "Not authorized to view bookmark folders" }] }
  });
  assert.equal(denied.mode, "local");
  assert.equal(denied.log, false);

  const missing = api.xFolderAccessPlan({ httpStatus: 404, body: { errors: [{ message: "Query not found" }] } });
  assert.equal(missing.mode, "local");
  assert.equal(missing.reason, "endpoint");
  assert.equal(missing.log, true);

  const broken = api.xFolderAccessPlan({ httpStatus: 500, body: null });
  assert.equal(broken.mode, "local");
  assert.equal(broken.log, true);

  const premium = api.xFolderAccessPlan({
    httpStatus: 200,
    body: {
      data: {
        viewer: {
          user_results: {
            result: {
              bookmark_collections_slice: {
                items: [
                  { id: "10", name: "AI Film", color: "Pink" },
                  { id: "11", name: "Health" },
                  { bookmark_collection: { id: "12", name: "Shows", icon_color: "#00ba7c" } }
                ]
              }
            }
          }
        }
      }
    }
  });
  assert.equal(premium.mode, "x-folders");
  assert.deepEqual(premium.folders.map((folder) => folder.name), ["AI Film", "Health", "Shows"]);
  assert.equal(premium.folders[0].color, "#f91880");
  assert.equal(premium.folders[1].color, "");
  assert.equal(premium.folders[2].color, "#00ba7c");
  const fromMedia = api.parseBookmarkFolders([{
    id: "20",
    name: "AI Film",
    media: { color_info: { palette: [{ rgb: { red: 255, green: 122, blue: 0 } }] } }
  }]);
  assert.equal(fromMedia[0].color, "#ff7a00");

  const empty = api.xFolderAccessPlan({
    httpStatus: 200,
    body: { data: { viewer: { user_results: { result: { bookmark_collections_slice: { items: [] } } } } } }
  });
  assert.equal(empty.mode, "x-folders");
  assert.deepEqual(empty.folders, []);
});

test("bookmark timelines keep videos and skip text and image posts", () => {
  const body = {
    data: {
      bookmark_collection_timeline: {
        timeline: {
          instructions: [{
            entries: [
              { content: { itemContent: { tweet_results: { result: {
                rest_id: "111",
                legacy: {
                  full_text: "a video",
                  extended_entities: { media: [{ type: "video", media_url_https: "https://pbs.twimg.com/a.jpg", video_info: { duration_millis: 65000 } }] }
                },
                core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
              } } } } },
              { content: { itemContent: { tweet_results: { result: {
                rest_id: "222",
                legacy: { full_text: "just text" }
              } } } } },
              { content: { itemContent: { tweet_results: { result: {
                rest_id: "333",
                legacy: {
                  full_text: "a photo",
                  extended_entities: { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/p.jpg" }] }
                }
              } } } } },
              { content: { cursorType: "Bottom", value: "next-page" } }
            ]
          }]
        }
      }
    }
  };
  const videos = api.bookmarkVideosFromTimeline(body);
  assert.deepEqual(videos.map((item) => item.id), ["111"]);
  assert.equal(videos[0].duration, "1:05");
  assert.equal(videos[0].handle, "@ada");
  assert.equal(videos[0].url, "https://x.com/ada/status/111");
  const relay = api.bookmarkVideosFromTimeline(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "home-timeline.json"), "utf8")));
  const video = relay.find((item) => item.id === "2138728778339905867");
  assert.equal(video.name, "DHH");
  assert.equal(video.handle, "@dhh");
  assert.match(video.avatar, /^https:\/\/pbs\.twimg\.com\/profile_images\//);
  assert.match(video.poster, /^https:\/\/pbs\.twimg\.com\//);
});

function folderVideo(id, user) {
  return {
    data: {
      bookmark_collection_timeline: {
        timeline: {
          instructions: [{
            entries: [{
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: id,
                      legacy: {
                        full_text: "folder video",
                        extended_entities: {
                          media: [{ type: "video", media_url_https: "https://pbs.twimg.com/v.jpg", video_info: { duration_millis: 1000 } }]
                        }
                      },
                      core: { user_results: { result: user } }
                    }
                  }
                }
              }
            }]
          }]
        }
      }
    }
  };
}

test("bookmark folder videos keep the author avatar from either user shape", () => {
  const legacyUrl = "https://pbs.twimg.com/profile_images/ada_normal.jpg";
  const modernUrl = "https://pbs.twimg.com/profile_images/ada.jpg";
  const fromLegacy = api.bookmarkVideosFromTimeline(folderVideo("111", {
    legacy: { screen_name: "ada", name: "Ada", profile_image_url_https: legacyUrl }
  }));
  assert.equal(fromLegacy[0].avatar, legacyUrl);
  assert.equal(fromLegacy[0].handle, "@ada");
  assert.equal(fromLegacy[0].name, "Ada");

  const fromAvatar = api.bookmarkVideosFromTimeline(folderVideo("222", {
    avatar: { image_url: modernUrl },
    core: { screen_name: "ada" }
  }));
  assert.equal(fromAvatar[0].avatar, modernUrl);
  assert.equal(fromAvatar[0].name, "");
  assert.equal(fromAvatar[0].handle, "@ada");
  const modernName = api.bookmarkVideosFromTimeline(folderVideo("555", {
    core: { name: "Ada Lovelace", screen_name: "ada" }
  }));
  assert.equal(modernName[0].name, "Ada Lovelace");
  assert.equal(modernName[0].handle, "@ada");
  assert.deepEqual(api.cardAuthorLines({ name: "Ada Lovelace", handle: "@ada", timeText: "1h" }), {
    author: "Ada Lovelace",
    sub: "@ada · 1h"
  });
  assert.deepEqual(api.cardAuthorLines({ name: "@ada", handle: "@ada", timeText: "1h" }), {
    author: "@ada",
    sub: "1h"
  });
  assert.deepEqual(api.cardAuthorLines({ name: "", handle: "@stevenknowsweb", timeText: "" }), {
    author: "@stevenknowsweb",
    sub: ""
  });
  assert.equal(api.bookmarkButtonLabel("all", ""), "Bookmarks");
  assert.equal(api.bookmarkButtonLabel("folder", "Shows"), "Shows");
  assert.equal(api.bookmarkButtonLabel("", ""), "Bookmarks");

  const prefersModern = api.bookmarkVideosFromTimeline(folderVideo("333", {
    avatar: { image_url: modernUrl },
    legacy: { screen_name: "ada", name: "Ada", profile_image_url_https: legacyUrl }
  }));
  assert.equal(prefersModern[0].avatar, modernUrl);

  const missing = api.bookmarkVideosFromTimeline(folderVideo("444", {
    legacy: { screen_name: "ada", name: "Ada" }
  }));
  assert.equal(missing[0].avatar, "");
  assert.match(content, /if \(item\.avatar\) av\.src = item\.avatar/);
});

test("the move banner is one time and local categories map onto X folders", () => {
  assert.deepEqual(api.localSaveMovePlan({ mode: "local", localCount: 2, banner: "" }), { show: false });
  assert.deepEqual(api.localSaveMovePlan({ mode: "x-folders", localCount: 0, banner: "" }), { show: false });
  assert.deepEqual(api.localSaveMovePlan({ mode: "x-folders", localCount: 2, banner: "" }), { show: true });
  assert.deepEqual(api.localSaveMovePlan({ mode: "x-folders", localCount: 2, banner: "dismissed" }), { show: false });
  assert.deepEqual(api.localSaveMovePlan({ mode: "x-folders", localCount: 2, banner: "moved" }), { show: false });
  assert.equal(api.bookmarksCollapsedPlan(undefined), false);
  assert.equal(api.bookmarksCollapsedPlan(true), true);
  assert.equal(api.bookmarksCollapsedPlan("true"), true);

  let lib = api.createCategory(api.emptyLibrary(), "AI Film", "c1", 1).library;
  lib = api.toggleVideoInCategory(lib, video("555"), "c1", 2).library;
  lib = api.createCategory(lib, "Health", "c2", 3).library;
  lib = api.toggleVideoInCategory(lib, video("556"), "c2", 4).library;
  const plan = api.moveToXFoldersPlan(lib, [{ id: "10", name: "AI Film" }]);
  assert.deepEqual(plan.creates, [{ name: "Health" }]);
  assert.deepEqual(plan.adds, [
    { tweetId: "555", folderName: "AI Film" },
    { tweetId: "556", folderName: "Health" }
  ]);
  assert.equal(api.createdFolderId({ data: { bookmark_collection_create: { id: "99" } } }), "99");
  assert.equal(api.bookmarkAddOk({ data: { bookmark_collection_tweet_put: "Done" } }), true);
  assert.equal(api.bookmarkAddOk({ data: {} }), false);

  assert.match(content, /text: "Bookmarks"/);
  assert.doesNotMatch(content, /pill\("Bookmarks"/);
  assert.equal(api.bookmarksToggleAction({ path: "/home", view: "" }), "open");
  assert.equal(api.bookmarksToggleAction({ path: "/i/bookmarks", view: "" }), "toggle");
  assert.equal(api.bookmarksToggleAction({ path: "/home", view: "all" }), "toggle");
  assert.equal(api.bookmarksToggleAction({ path: "/home", view: "folder" }), "toggle");
  assert.match(content, /navigateApp\("https:\/\/x\.com\/i\/bookmarks"\)/);
});

test("translation is offered only for a different language and reads X's response", () => {
  assert.equal(api.languagePrimary("EN-us"), "en");
  assert.equal(api.languagePrimary("und"), "");
  assert.equal(api.scriptLanguage("夜の街"), "ja");
  assert.deepEqual(api.translationOffer({ postLang: "ja", userLang: "en", text: "夜の街" }), { show: true, sourceLang: "ja", userLang: "en" });
  assert.equal(api.translationOffer({ postLang: "en", userLang: "en-US", text: "Hello" }).show, false);
  assert.equal(api.translationOffer({ postLang: "", userLang: "en", text: "Hello there" }).show, false);
  assert.equal(api.translationOffer({ postLang: "", userLang: "en", text: "مرحبا" }).sourceLang, "ar");
  assert.match(api.xTranslationPath("123", "en"), /tweetId=123,destinationLanguage=Some\(en\)/);
  assert.equal(api.xTranslationPath("nope", "en"), "");
  assert.equal(api.parseXTranslation({ translation: " Night city " }), "Night city");
  assert.equal(api.parseXTranslation({}), "");
  assert.match(content, /Auto-translate titles: Off/);
  assert.match(content, /Show original/);
  assert.match(content, /Translate on X/);
  assert.match(content, /bookmarkChip\("All Bookmarks"/);
  assert.match(content, /bookmarkChip\("\+ New folder"/);
  assert.match(content, /xvtBookmarksCollapsed/);
  assert.match(content, /if \(xFolderView\) return filterWatchItemsByLength\(xFolderVideos, watchLengthFilter\)/);
});

function contrast(fg, bg) {
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * lin((n >> 16) / 255) + 0.7152 * lin(((n >> 8) & 255) / 255) + 0.0722 * lin((n & 255) / 255);
  };
  const hi = Math.max(lum(fg), lum(bg));
  const lo = Math.min(lum(fg), lum(bg));
  return (hi + 0.05) / (lo + 0.05);
}

test("folder chips are tinted buttons and utility chips stay neutral", () => {
  assert.equal(api.folderChipMark("folder"), "folder");
  assert.equal(api.folderChipMark("all"), "folder");
  assert.equal(api.folderChipMark("new"), "");
  assert.match(content, /xvt-folder-chip/);
  assert.match(content, /folderChipMark\("all"\)/);
  assert.match(content, /folderChipMark\("new"\)/);
  assert.doesNotMatch(content, /xvt-folder-dot/);
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  assert.match(css, /\.xvt-folder-chip\s*\{[^}]*background:\s*#7a1a17/);
  assert.match(css, /\.xvt-folder-chip\s*\{[^}]*color:\s*#ffffff/);
  assert.match(css, /\.xvt-folder-chip\s*\{[^}]*border-color:\s*transparent/);
  assert.doesNotMatch(css, /\.xvt-folder-chip\s*\{[^}]*#e52d27/);
  assert.match(css, /\.xvt-folder-chip\.xvt-chip-active[\s\S]*background:\s*#f1f1f1/);
  assert.match(css, /\.xvt-folder-chip\.xvt-chip-active[\s\S]*color:\s*#0f0f0f/);
  assert.match(css, /\.xvt-folder-chip\.xvt-chip-active[\s\S]*box-shadow:\s*none/);
  assert.ok(contrast("#ffffff", "#7a1a17") >= 4.5);
  assert.ok(contrast("#ffffff", "#9a2822") >= 4.5);
  assert.ok(contrast("#0f0f0f", "#f1f1f1") >= 4.5);
});

test("the bookmarks row tooltip follows the saved open state", () => {
  assert.equal(api.bookmarksToggleTip(true), "Click to hide");
  assert.equal(api.bookmarksToggleTip(false), "Click to show folders");
  assert.equal(api.bookmarkFoldersOpenPlan(undefined, undefined), true);
  assert.equal(api.bookmarkFoldersOpenPlan(null, false), true);
  assert.equal(api.bookmarkFoldersOpenPlan(false, true), false);
  assert.equal(api.bookmarkFoldersOpenPlan(true, false), true);
  assert.equal(api.bookmarkFoldersOpenPlan(null, true), false);
  assert.match(content, /xvt_bookmark_folders_open/);
  assert.match(content, /bookmarksToggle\.title = tip/);
  assert.match(content, /setAttribute\("aria-label", bookmarkToggleText\(\) \+ "\. " \+ tip\)/);
});

function bookmarkEntry(result) {
  return { content: { itemContent: { tweet_results: { result } } } };
}

function videoTweet(id, handle) {
  return {
    rest_id: id,
    legacy: {
      full_text: "video " + id,
      extended_entities: {
        media: [{ type: "video", media_url_https: "https://pbs.twimg.com/" + id + ".jpg", video_info: { duration_millis: 2000 } }]
      }
    },
    core: { user_results: { result: { legacy: { screen_name: handle, name: handle } } } }
  };
}

test("All Bookmarks follows cursors across pages and keeps every video", () => {
  const page1 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              bookmarkEntry(videoTweet("111", "ada")),
              {
                content: {
                  items: [{
                    item: {
                      itemContent: {
                        tweet_results: {
                          result: { __typename: "TweetWithVisibilityResults", tweet: videoTweet("222", "bea") }
                        }
                      }
                    }
                  }]
                }
              },
              { entryId: "cursor-bottom-0", content: { cursorType: "Bottom", itemContent: { value: "page-2" } } }
            ]
          }]
        }
      }
    }
  };
  const page2 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            entries: [
              bookmarkEntry(videoTweet("111", "ada")),
              bookmarkEntry(videoTweet("333", "cy")),
              { content: { cursorType: "Bottom", value: "page-3" } }
            ]
          }]
        }
      }
    }
  };
  const page3 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{ entries: [bookmarkEntry(videoTweet("444", "dee"))] }]
        }
      }
    }
  };
  assert.equal(api.nextBookmarkCursor(page1), "page-2");
  assert.equal(api.nextBookmarkCursor(page2), "page-3");
  assert.equal(api.nextBookmarkCursor(page3), "");
  const videos = api.followBookmarkPages(page1, { "page-2": page2, "page-3": page3 });
  assert.deepEqual(videos.map((item) => item.id), ["111", "222", "333", "444"]);
  assert.match(content, /continueBookmarkPages\(/);
  assert.match(content, /bookmarkPageApplies\(/);
  assert.match(content, /xvtDebugBookmarks/);
});

test("Bookmarks pages keep replace cursors, wrappers, modules, and stop when entries repeat", () => {
  function videoOnlyInEntities(id) {
    const tweet = videoTweet(id, "ada");
    tweet.legacy.entities = tweet.legacy.extended_entities;
    tweet.legacy.extended_entities = { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/" + id + "-thumb.jpg" }] };
    return tweet;
  }
  function noteVideo(id) {
    return {
      rest_id: id,
      legacy: { full_text: "note " + id, extended_entities: { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/p.jpg" }] } },
      note_tweet: {
        note_tweet_results: {
          result: {
            entity_set: {
              media: [{ type: "video", media_url_https: "https://pbs.twimg.com/" + id + ".jpg", video_info: { duration_millis: 8000, variants: [{}] } }]
            }
          }
        }
      },
      core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada" } } } }
    };
  }
  const page1 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              type: "TimelineAddEntries",
              entries: [
                bookmarkEntry(videoTweet("111", "araminta")),
                bookmarkEntry({ __typename: "TweetWithVisibilityResults", tweet: videoOnlyInEntities("222") }),
                {
                  entryId: "promoted-tweet-9",
                  content: {
                    promotedMetadata: { advertiser: "ad" },
                    itemContent: { tweet_results: { result: videoTweet("999", "ads") } }
                  }
                },
                {
                  entryId: "module-1",
                  content: {
                    items: [{
                      item: {
                        itemContent: {
                          tweet_results: { result: { __typename: "TweetWithVisibilityResults", tweet: noteVideo("333") } }
                        }
                      }
                    }]
                  }
                }
              ]
            },
            {
              type: "TimelineReplaceEntry",
              entry_id_to_replace: "cursor-bottom-0",
              entry: {
                entryId: "cursor-bottom-0",
                content: { __typename: "TimelineTimelineCursor", cursorType: "Bottom", value: "page-2" }
              }
            }
          ]
        }
      }
    }
  };
  const page2 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              { entryId: "tweet-111", content: { itemContent: { tweet_results: { result: videoTweet("111", "araminta") } } } },
              { entryId: "tweet-444", content: { itemContent: { tweet_results: { result: videoTweet("444", "bea") } } } },
              { entryId: "cursor-bottom-1", content: { cursorType: "Bottom", value: "page-3" } }
            ]
          }]
        }
      }
    }
  };
  const page3 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              { entryId: "tweet-111", content: { itemContent: { tweet_results: { result: videoTweet("111", "araminta") } } } },
              { entryId: "tweet-444", content: { itemContent: { tweet_results: { result: videoTweet("444", "bea") } } } },
              { entryId: "cursor-bottom-2", content: { cursorType: "Bottom", value: "page-4" } }
            ]
          }]
        }
      }
    }
  };
  const page4 = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              { entryId: "tweet-555", content: { itemContent: { tweet_results: { result: videoTweet("555", "cy") } } } }
            ]
          }]
        }
      }
    }
  };
  const first = api.readBookmarkPage(page1);
  assert.equal(first.cursor, "page-2");
  assert.deepEqual(first.videos.map((item) => item.id), ["111", "222", "333"]);
  const videos = api.followBookmarkPages(page1, { "page-2": page2, "page-3": page3, "page-4": page4 });
  assert.deepEqual(videos.map((item) => item.id), ["111", "222", "333", "444"]);
  assert.equal(api.bookmarkPageApplies({
    token: 2, currentToken: 2, view: "all", requestKind: "all", viewFolder: "", requestFolder: "10"
  }), true);
  assert.equal(api.bookmarkPageApplies({
    token: 1, currentToken: 2, view: "all", requestKind: "folder", viewFolder: "", requestFolder: "10"
  }), false);
  assert.equal(api.bookmarkPageApplies({
    token: 2, currentToken: 2, view: "all", requestKind: "folder", viewFolder: "10", requestFolder: "10"
  }), false);
});

test("bookmarks debug records why a tweet was dropped and why paging stopped", () => {
  const photo = videoTweet("777", "ada");
  photo.legacy.extended_entities.media[0].type = "photo";
  delete photo.legacy.extended_entities.media[0].video_info;
  const page = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: "TimelineAddEntries",
            entries: [
              bookmarkEntry(videoTweet("111", "araminta")),
              bookmarkEntry(photo),
              { entryId: "cursor-bottom-0", content: { cursorType: "Bottom", value: "next" } }
            ]
          }]
        }
      }
    }
  };
  const parsed = api.readBookmarkPage(page);
  assert.deepEqual(parsed.videos.map((item) => item.id), ["111"]);
  assert.equal(parsed.tweetsParsed, 2);
  assert.equal(parsed.videos.length, 1);
  assert.equal(parsed.dropped.length, 1);
  assert.equal(parsed.dropped[0].id, "777");
  assert.match(parsed.dropped[0].reason, /not video/);
  assert.equal(parsed.cursors[0].value, "next");
  assert.equal(api.bookmarkFetchStop({ httpStatus: 200, cursor: "next", prevCursor: "", newEntries: 2, entryIdsLength: 2, page: 1, maxPages: 31 }), "");
  assert.equal(api.bookmarkFetchStop({ httpStatus: 200, cursor: "", prevCursor: "", newEntries: 1, entryIdsLength: 1, page: 1, maxPages: 31 }), "no cursor");
  assert.equal(api.bookmarkFetchStop({ httpStatus: 200, cursor: "same", prevCursor: "same", newEntries: 1, entryIdsLength: 1, page: 2, maxPages: 31 }), "cursor repeated");
  assert.doesNotMatch(content, /Save debug file/);
  assert.doesNotMatch(content, /menuAction\("Save debug file"/);
  assert.match(content, /function saveBookmarksDebugFile/);
  assert.match(content, /x-video-tube-bookmarks-debug\.json/);
  assert.doesNotMatch(content.slice(content.indexOf("function saveBookmarksDebugFile"), content.indexOf("function bookmarkRequest")), /x-csrf-token|authorization|auth_token/);
  const request = content.slice(content.indexOf("function bookmarkRequest"), content.indexOf("function setFolderLoadNote"));
  assert.match(request, /gql\(op, variables, "GET"\)/);
  assert.match(request, /variables\.cursor = cursor/);
  assert.match(content, /function fetchAllBookmarkPosts/);
  assert.match(content, /function requestHomeTimelineFromX/);
  assert.match(content, /Loading more\.\.\./);
});

function datedTweet(id, handle, created) {
  const tweet = videoTweet(id, handle);
  tweet.legacy.created_at = created;
  return tweet;
}

function textTweet(id, handle, created) {
  return {
    rest_id: id,
    legacy: { full_text: "text " + id, created_at: created },
    core: { user_results: { result: { legacy: { screen_name: handle, name: handle } } } }
  };
}

function timelineBody(entries) {
  return {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{ type: "TimelineAddEntries", entries }]
        }
      }
    }
  };
}

test("All Bookmarks unions folder timelines and sorts videos newest first", () => {
  const cursor = "bottom-same";
  const page1 = timelineBody([
    bookmarkEntry(datedTweet("1612576476183908369", "araminta_k", "Sun Jan 08 15:00:00 +0000 2023")),
    bookmarkEntry(textTweet("1466797158737268743", "elonmusk", "Fri Dec 03 12:00:00 +0000 2021")),
    { entryId: "cursor-bottom-0", content: { cursorType: "Bottom", value: cursor } }
  ]);
  const page2 = timelineBody([
    { entryId: "cursor-bottom-0", content: { cursorType: "Bottom", value: cursor } }
  ]);
  const parsed = api.readBookmarkPage(page1);
  assert.deepEqual(parsed.videos.map((item) => item.id), ["1612576476183908369"]);
  assert.equal(parsed.dropped.length, 1);
  assert.equal(parsed.dropped[0].id, "1466797158737268743");
  assert.match(parsed.dropped[0].reason, /no media/);
  assert.equal(parsed.videos[0].postedAt, Date.parse("Sun Jan 08 15:00:00 +0000 2023"));
  const timeline = api.followBookmarkPages(page1, { [cursor]: page2 });
  assert.deepEqual(timeline.map((item) => item.id), ["1612576476183908369"]);
  const clips = api.readBookmarkPage(timelineBody([
    bookmarkEntry(datedTweet("1800000000000000001", "bea", "Wed Dec 10 12:00:00 +0000 2025")),
    bookmarkEntry(datedTweet("1612576476183908369", "araminta_k", "Sun Jan 08 15:00:00 +0000 2023"))
  ])).videos;
  const older = api.readBookmarkPage(timelineBody([
    bookmarkEntry(datedTweet("1000000000000000001", "cy", "Tue Jan 01 12:00:00 +0000 2019"))
  ])).videos;
  const union = api.unionBookmarkVideos([
    { videos: timeline },
    { videos: clips },
    { videos: older }
  ]);
  assert.deepEqual(union.map((item) => item.id), ["1800000000000000001", "1612576476183908369", "1000000000000000001"]);
  assert.match(content, /Loading folders /);
  assert.match(content, /bookmarkPool\(pending, 3/);
});

test("bookmark menus stay on screen and become a bottom sheet on a phone", () => {
  const phone = api.anchoredMenuPlan(
    { left: 300, right: 344, top: 20, bottom: 64 },
    { width: 220, height: 64 },
    { width: 390, height: 800 }
  );
  assert.equal(phone.mode, "sheet");
  assert.equal(phone.left, 0);
  assert.equal(phone.width, 390);
  assert.ok(phone.maxHeight <= 800);
  const rightEdge = api.anchoredMenuPlan(
    { left: 900, right: 940, top: 40, bottom: 80 },
    { width: 220, height: 64 },
    { width: 1000, height: 800 }
  );
  assert.equal(rightEdge.mode, "popup");
  assert.ok(rightEdge.left + rightEdge.width <= 1000 - 8);
  assert.ok(rightEdge.left < 900);
  const bottomEdge = api.anchoredMenuPlan(
    { left: 40, right: 80, top: 740, bottom: 780 },
    { width: 220, height: 120 },
    { width: 1000, height: 800 }
  );
  assert.equal(bottomEdge.mode, "popup");
  assert.ok(bottomEdge.top + 120 <= 800 - 8);
  assert.ok(bottomEdge.top < 740);
  assert.match(content, /xvt-menu-sheet/);
  assert.match(content, /placeFloatingMenu\(/);
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  assert.match(css, /\.xvt-menu-sheet/);
  assert.match(css, /--xvt-stage-bottom:\s*calc\(236px \+ env\(safe-area-inset-bottom/);
  assert.match(css, /\.xvt-search-row/);
  assert.doesNotMatch(css, /\.xvt-bookmarks:not\(\.xvt-collapsed\) \.xvt-bookmarks-list/);
  assert.match(content, /xvt-bookmarks-folders/);
  assert.doesNotMatch(content, /narrowBookmarkLayout/);
  assert.doesNotMatch(content, /xvt_bookmark_folders_open: false/);
  assert.doesNotMatch(content, /xvt-folder-sheet/);
  assert.match(css, /flex-wrap: wrap/);
  assert.match(css, /flex-wrap: nowrap/);
  assert.match(css, /xvt-row-more/);
  const openHome = api.bookmarkTapPlan({ path: "/home", view: "", folderMode: true, collapsed: true });
  assert.equal(openHome.showFolders, true);
  assert.equal(openHome.loadAll, true);
  assert.equal(openHome.navigate, false);
  const keepOpen = api.bookmarkTapPlan({ path: "/home", view: "", folderMode: true, collapsed: false });
  assert.equal(keepOpen.showFolders, true);
  assert.equal(keepOpen.loadAll, true);
  const hide = api.bookmarkTapPlan({ path: "/home", view: "all", folderMode: true, collapsed: false });
  assert.equal(hide.action, "toggle");
  assert.equal(hide.showFolders, false);
  const reveal = api.bookmarkTapPlan({ path: "/i/bookmarks", view: "all", folderMode: true, collapsed: true });
  assert.equal(reveal.action, "toggle");
  assert.equal(reveal.showFolders, true);
  const guest = api.bookmarkTapPlan({ path: "/home", view: "", folderMode: false, collapsed: true });
  assert.equal(guest.navigate, false);
  assert.equal(guest.loadAll, true);
  assert.equal(guest.showFolders, false);
  assert.match(css, /\.xvt-bookmarks-toggle \{[^}]*display:\s*inline-flex/);
  assert.match(content, /Loading bookmarks\.\.\./);
  assert.match(content, /function requestHomeTimelineFromX/);
  assert.match(content, /\[MXDBG\]/);
  assert.match(content, /loadMore no more reason/);
  assert.match(content, /timeline selectors/);
  assert.match(content, /replayCapturedHomeTimeline/);
  const observer = fs.readFileSync(path.join(__dirname, "..", "..", "page-graphql.js"), "utf8");
  assert.match(observer, /__xvtHomeTimelineRequest/);
  assert.match(observer, /__xvtBookmarkTimelineRequest/);
  assert.match(observer, /xvt-replay-request/);
  assert.match(content, /pageWorldReplay/);
  assert.match(content, /reset skipped during home restore/);
  assert.match(content, /replayCapturedBookmarkTimeline/);
  assert.match(content, /seenTweetIds/);
  assert.match(content, /restored home list/);
  assert.doesNotMatch(observer, /x-client-transaction-id.*=/);
  const main = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(main, /console-message/);
  assert.match(main, /\[MXDBG\]/);
  assert.doesNotMatch(content, /function loadMoreHomeTimeline/);
  assert.match(css, /xvt-normal-x-short/);
  assert.match(css, /\.xvt-search-row \.xvt-normal-x \{[^}]*justify-content:\s*center/);
  assert.match(css, /\.xvt-search-row \.xvt-normal-x \{[^}]*width:\s*44px/);
  assert.match(css, /\.xvt-normal-x-label \{ display: none; \}/);
  const mobileCss = fs.readFileSync(path.join(__dirname, "..", "..", "android", "app", "src", "main", "assets", "xvt-mobile.css"), "utf8");
  assert.match(mobileCss, /\.xvt-topbar \.xvt-search-row \.xvt-normal-x \{[^}]*padding:\s*0/);
  assert.match(content, /\[searchForm, postBtn, normalBtn, gridTipBtn, gridMenuBtn\]/);
  assert.equal(api.postComposerUrl(), "https://x.com/compose/post");
  assert.equal(api.postComposerStillOpen("https://x.com/compose/post"), true);
  assert.equal(api.postComposerStillOpen("https://twitter.com/compose/post/"), true);
  assert.equal(api.postComposerStillOpen("https://x.com/home"), false);
  assert.equal(api.postComposerStillOpen("https://x.com/nasa/status/99"), false);
  assert.equal(api.postComposerStillOpen("https://evil.test/compose/post"), false);
  assert.equal(api.postComposerFinished("about:blank"), false);
  assert.equal(api.postComposerFinished("https://x.com/compose/post"), false);
  assert.equal(api.postComposerFinished("https://x.com/nasa/status/99"), true);
  assert.equal(api.postComposerSent("https://x.com/nasa/status/99"), true);
  assert.equal(api.postComposerSent("https://x.com/home"), true);
  assert.equal(api.postComposerSent("https://x.com/i/flow/login"), false);
  assert.equal(api.postComposerSent("https://x.com/compose/post"), false);
  const popup = api.postComposerPopupPlan({ screenX: 100, screenY: 40, outerWidth: 1440, outerHeight: 900 });
  assert.equal(popup.url, "https://x.com/compose/post");
  assert.equal(popup.width, 700);
  assert.equal(popup.height, 800);
  assert.equal(popup.left, 470);
  assert.equal(popup.top, 90);
  assert.equal(popup.features, "popup=yes,width=700,height=800,left=470,top=90");
  assert.match(content, /screenX: window\.screenX/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8"), /skipTaskbar: plan\.skipTaskbar/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8"), /win\.setMenu\(null\)/);
  assert.match(content, /text: "\+ Post video"/);
  assert.match(content, /window\.open\(plan\.url, "xvt-post-video", plan\.features\)/);
  assert.doesNotMatch(content, /xvt-post-backdrop/);
  assert.doesNotMatch(css, /xvt-post-backdrop/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"), /"windows"/);
  assert.match(css, /\.xvt-post-long \{ display: none; \}/);
});

test("an @handle search opens that channel and keywords stay video searches", () => {
  assert.deepEqual(api.videoSearchPlan("@realalexjones"), { kind: "channel", handle: "realalexjones", query: "" });
  assert.deepEqual(api.videoSearchPlan("@RealAlexJones"), { kind: "channel", handle: "RealAlexJones", query: "" });
  assert.deepEqual(api.videoSearchPlan("from:RealAlexJones"), { kind: "channel", handle: "RealAlexJones", query: "" });
  assert.deepEqual(api.videoSearchPlan("from:@realalexjones filter:native_video"), { kind: "channel", handle: "realalexjones", query: "" });
  assert.deepEqual(api.videoSearchPlan("realalexjones"), {
    kind: "maybe-channel",
    handle: "realalexjones",
    query: "realalexjones filter:native_video"
  });
  assert.deepEqual(api.videoSearchPlan("AI film"), { kind: "videos", handle: "", query: "AI film filter:native_video" });
  assert.deepEqual(api.videoSearchPlan("music filter:native_video"), {
    kind: "maybe-channel",
    handle: "music",
    query: "music filter:native_video"
  });
  assert.equal(api.videoSearchPlan("AI film filter:native_video").kind, "videos");
  assert.equal(api.videoSearchPlan("AI film filter:native_video").query, "AI film filter:native_video");
  assert.deepEqual(api.videoSearchPlan(""), { kind: "videos", handle: "", query: "filter:native_video" });
  const people = api.channelMatchesFromTypeahead({
    users: [
      { screen_name: "RealAlexJones", name: "Alex Jones", profile_image_url_https: "https://pbs.twimg.com/a.jpg" },
      { screen_name: "realalexjones", name: "Duplicate" },
      { screen_name: "bad name", name: "Nope" }
    ]
  });
  assert.deepEqual(people, [{ handle: "RealAlexJones", name: "Alex Jones", avatar: "https://pbs.twimg.com/a.jpg" }]);
  const view = api.channelViewQueries("RealAlexJones");
  assert.equal(view.from, "from:RealAlexJones filter:native_video");
  assert.match(view.mentions, /@RealAlexJones/);
  assert.match(view.mentions, /-from:RealAlexJones/);
  assert.match(view.mentions, /url:x\.com\/RealAlexJones/);
  assert.match(view.mentions, /filter:native_video/);
  assert.equal(view.fromFeed, "live");
  assert.equal(view.mentionsFeed, "top");
  assert.deepEqual(api.channelViewPlan(view.from), { show: true, mode: "from", handle: "RealAlexJones" });
  assert.deepEqual(api.channelViewPlan(view.mentions), { show: true, mode: "mentions", handle: "RealAlexJones" });
  assert.equal(api.channelViewPlan("AI film filter:native_video").show, false);
  assert.equal(api.videoSearchPlan(view.mentions).kind, "videos");
  assert.match(content, /submitVideoSearch\(raw\)/);
  assert.match(content, /runSearchFromFields\(\)/);
  assert.match(content, /openChannelView\(clean, opts && opts\.fromSearch \? "mentions" : "from", opts\)/);
  assert.match(content, /text: "People:"/);
  assert.match(content, /xvt-channel-lead/);
  assert.match(content, /Pin @" \+ channel\.handle/);
  assert.doesNotMatch(content, /xvt-channel-switch/);
  const lead = api.channelLeadPlan(
    { handle: "AlexJones", name: "Alex Jones", avatar: "https://pbs.twimg.com/a.jpg" },
    [
      { id: "1", time: 10, text: "oldest", url: "https://x.com/AlexJones/status/1" },
      { id: "3", time: 30, text: "newest", url: "https://x.com/AlexJones/status/3" },
      { id: "2", time: 20, text: "middle", url: "https://x.com/AlexJones/status/2" }
    ]
  );
  assert.equal(lead.show, true);
  assert.equal(lead.channel.handle, "AlexJones");
  assert.equal(lead.channel.name, "Alex Jones");
  assert.equal(lead.videos.length, 2);
  assert.equal(lead.videos[0].id, "3");
  assert.equal(lead.videos[0].caption, "newest");
  assert.equal(lead.videos[1].id, "2");
  assert.equal(lead.videos[1].caption, "middle");
  const none = api.channelLeadPlan({ handle: "AlexJones", name: "Alex Jones", avatar: "" }, []);
  assert.equal(none.show, true);
  assert.deepEqual(none.videos, []);
  assert.equal(api.channelLeadPlan({ handle: "not a handle" }, []).show, false);
  assert.equal(api.channelTimelineFeatures().rweb_video_screen_enabled, false);
  assert.deepEqual(api.missingFeatureNames({
    errors: [{ message: "The following features cannot be null: rweb_video_screen_enabled, articles_preview_enabled" }]
  }), ["rweb_video_screen_enabled", "articles_preview_enabled"]);
  assert.match(content, /No videos from this account yet\./);
  assert.match(content, /text: "Did you mean"/);
  assert.match(content, /withArticlePlainText: false/);
  assert.equal(api.channelSuggestionTerm({ handle: "AlexJones", name: "Alex Jones" }), "Alex Jones");
  assert.equal(api.channelSuggestionTerm({ handle: "AlexJones", name: "alexjones" }), "AlexJones");
  const suggestions = api.channelSuggestionPlan(
    { handle: "AlexJones", name: "Alex Jones" },
    [],
    [
      { handle: "AlexJones", name: "Alex Jones" },
      { handle: "RealAlexJones", name: "Alex Jones", avatar: "https://pbs.twimg.com/r.jpg" },
      { handle: "realalexjones", name: "Duplicate" }
    ]
  );
  assert.deepEqual(suggestions.map((person) => person.handle), ["RealAlexJones"]);
  assert.equal(api.channelSuggestionPlan(
    { handle: "AlexJones", name: "Alex Jones" },
    [{ id: "1" }],
    [{ handle: "RealAlexJones", name: "Alex Jones" }]
  ).length, 1);
  assert.equal(api.channelSuggestionPlan(
    { handle: "RealAlexJones", name: "Alex Jones" },
    [{ id: "1" }, { id: "2" }],
    [{ handle: "AlexJones", name: "Alex Jones" }]
  ).length, 0);
  assert.equal(api.pinnedBarLimit(412), 2);
  assert.equal(api.pinnedBarLimit(768), 3);
  assert.equal(api.pinnedBarLimit(1024), 5);
  assert.equal(api.pinnedBarLimit(1440), 6);
  const pins = Array.from({ length: 15 }, (_, i) => ({ handle: "pin" + i, name: "Channel " + i }));
  const phonePins = api.pinnedBarSlice(pins, api.pinnedBarLimit(412));
  assert.equal(phonePins.shown.length, 2);
  assert.equal(phonePins.more, true);
  assert.equal(phonePins.hidden, 13);
  assert.equal(api.pinnedBarSlice(pins, 6).shown.length, 6);
  assert.deepEqual(api.pinnedSearchPlan(pins, "@pin1").map((channel) => channel.handle), ["pin1", "pin10", "pin11", "pin12", "pin13", "pin14"]);
  assert.deepEqual(api.pinnedMove(pins, "pin14", "pin0").map((channel) => channel.handle).slice(0, 2), ["pin14", "pin0"]);
  const six = Array.from({ length: 6 }, (_, i) => ({ handle: "pin" + i, name: "Channel " + i, avatar: "" }));
  const added = api.pinnedInsert(six, { handle: "veritasium", name: "Veritasium", avatar: "https://pbs.twimg.com/v.jpg" });
  assert.equal(added[0].handle, "veritasium");
  assert.equal(added.length, 7);
  assert.equal(api.pinnedBarSlice(added, api.pinnedBarLimit(1440)).shown[0].handle, "veritasium");
  assert.equal(api.pinnedBarSlice(added, 6).more, true);
  const moved = api.pinnedInsert(added, { handle: "Veritasium", name: "Veritasium", avatar: "https://pbs.twimg.com/v.jpg" });
  assert.equal(moved.length, 7);
  assert.equal(moved[0].handle, "Veritasium");
  assert.match(content, /pinnedChannels = pinnedInsert\(pinnedChannels/);
  assert.match(content, /function savePinned\(\) \{[\s\S]*?renderPinnedBar\(\)/);
  assert.equal(api.unpinChannelConfirm({ handle: "pin3", name: "Channel 3" }).confirm, "Unpin");
  assert.match(content, /text: "More"/);
  const sheet = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  assert.match(sheet, /\.xvt-pinned-list \{[^}]*flex:\s*0 1 auto/);
  assert.match(sheet, /\.xvt-pinned-bar > \.xvt-pin-add \{[^}]*margin-left:\s*auto/);
  const mobileSheet = fs.readFileSync(path.join(__dirname, "..", "..", "android/app/src/main/assets/xvt-mobile.css"), "utf8");
  assert.match(mobileSheet, /\.xvt-pinned-list \{ flex: 0 1 auto; \}/);
  assert.doesNotMatch(mobileSheet, /\.xvt-pinned-list \{ flex: 1 1 auto; \}/);
  assert.match(sheet, /\.xvt-folder-confirm-backdrop \{[^}]*font-family:\s*"Roboto"/);
  assert.match(sheet, /\.xvt-studio-confirm \{[^}]*font-family:\s*"Roboto"/);
  assert.match(content, /Drag to reorder/);
  const grouped = api.pinnedPanelGroups(pins, 6, "");
  assert.equal(grouped.onBar.length, 6);
  assert.equal(grouped.more.length, 9);
  assert.equal(grouped.more[0].handle, "pin6");
  assert.equal(api.pinnedPanelGroups(pins, api.pinnedBarLimit(412), "").onBar.length, 2);
  const searched = api.pinnedPanelGroups(pins, 6, "pin1");
  assert.deepEqual(searched.onBar.map((channel) => channel.handle), ["pin1"]);
  assert.deepEqual(searched.more.map((channel) => channel.handle), ["pin10", "pin11", "pin12", "pin13", "pin14"]);
  const promoted = api.pinnedPlace(pins, "pin8", 5);
  assert.equal(promoted[5].handle, "pin8");
  assert.equal(promoted.findIndex((channel) => channel.handle === "pin8") < 6, true);
  assert.equal(promoted.length, 15);
  assert.match(content, /text: "On the bar"/);
  assert.match(content, /text: "In More"/);
  assert.match(content, /text: "Move to bar"/);
  assert.match(content, /pinnedPlace\(pinnedChannels, handle, Math\.max\(0, limit - 1\)\)/);
  assert.equal(api.pinnedAvatarUrl("http://x.test/a.jpg"), "");
  assert.equal(api.pinnedAvatarUrl("https://pbs.twimg.com/a.jpg"), "https://pbs.twimg.com/a.jpg");
  assert.equal(api.pinnedNeedsProfile({ handle: "NYKChannel", name: "", avatar: "" }), true);
  assert.equal(api.pinnedNeedsProfile({ handle: "elonmusk", name: "Elon Musk", avatar: "https://pbs.twimg.com/e.jpg" }), false);
  assert.equal(api.pinnedNeedsProfile({ handle: "InfoWars", name: "InfoWars", avatar: "https://pbs.twimg.com/i.jpg" }), false);
  assert.deepEqual(api.pinnedLabel({ handle: "RealAlexJones", name: "Alex Jones" }), { label: "Alex Jones", tip: "@RealAlexJones" });
  assert.deepEqual(api.pinnedLabel({ handle: "InfoWars", name: "InfoWars" }), { label: "InfoWars", tip: "@InfoWars" });
  assert.deepEqual(api.pinnedLabel({ handle: "NYKChannel", name: "" }), { label: "@NYKChannel", tip: "@NYKChannel" });
  assert.equal(api.pinnedInitial({ handle: "stevenknowsweb", name: "Steve Knows" }), "S");
  assert.equal(api.pinnedInitial({ handle: "NYKChannel", name: "" }), "N");
  assert.deepEqual(api.pinnedProfileMerge(
    { handle: "TuckerCarlson", name: "", avatar: "" },
    { name: "Tucker Carlson", avatar: "https://pbs.twimg.com/t.jpg" }
  ), { handle: "TuckerCarlson", name: "Tucker Carlson", avatar: "https://pbs.twimg.com/t.jpg" });
  assert.match(content, /backfillPinnedProfiles\(\)/);
  const tip = api.linkPlan("https://t.co/abc", "usemorphx.com/tip", "https://usemorphx.com/tip");
  assert.equal(tip.kind, "url");
  assert.equal(tip.url, "https://usemorphx.com/tip");
  assert.equal(tip.text, "usemorphx.com/tip");
  assert.equal(api.linkPlan("https://t.co/abc", "t.co/abc").url, "https://t.co/abc");
  assert.equal(api.linkPlan("/RealAlexJones", "@RealAlexJones").kind, "mention");
  assert.equal(api.linkPlan("/hashtag/InfoWars?src=hashtag_click", "#InfoWars").kind, "hashtag");
  assert.equal(api.linkPlan("javascript:alert(1)", "x").kind, "text");
  const entityParts = api.partsFromEntities("Tip https://t.co/abc @RealAlexJones #InfoWars", {
    urls: [{ indices: [4, 20], url: "https://t.co/abc", expanded_url: "https://usemorphx.com/tip", display_url: "usemorphx.com/tip" }],
    user_mentions: [{ indices: [21, 35], screen_name: "RealAlexJones" }],
    hashtags: [{ indices: [36, 45], text: "InfoWars" }]
  });
  assert.equal(entityParts.find((part) => part.kind === "url").url, "https://usemorphx.com/tip");
  assert.equal(entityParts.find((part) => part.kind === "mention").handle, "RealAlexJones");
  assert.equal(entityParts.find((part) => part.kind === "hashtag").tag, "InfoWars");
  assert.equal(api.linkifyPlain("see @NASA and #Space").filter((part) => part.kind !== "text").length, 2);
  assert.match(content, /fillRichText\(body/);
  assert.doesNotMatch(content, /body\.innerHTML/);
  assert.match(content, /parsed\.handle\.toLowerCase\(\) === clean\.toLowerCase\(\)/);
  assert.equal(api.channelProfileFromBody({
    data: { user: { result: {
      rest_id: "42",
      legacy: { screen_name: "RealAlexJones", name: "Alex Jones", profile_image_url_https: "https://pbs.twimg.com/a.jpg" }
    } } }
  }).avatar, "https://pbs.twimg.com/a.jpg");
});

test("folder fetches stay at three at a time", async () => {
  let active = 0;
  let peak = 0;
  const result = await api.bookmarkPool([1, 2, 3, 4, 5, 6], 3, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
  });
  assert.equal(peak, 3);
  assert.equal(result.peak, 3);
});

test("deleting a bookmark folder uses X's folder request and leaves the posts", () => {
  const plan = api.deleteBookmarkFolderPlan("  1987654321098765432  ");
  assert.equal(plan.operation, "DeleteBookmarkFolder");
  assert.equal(plan.method, "POST");
  assert.deepEqual(plan.variables, { bookmark_collection_id: "1987654321098765432" });
  assert.notEqual(plan.operation, "DeleteBookmark");

  const ok = api.deleteBookmarkFolderResult({
    httpStatus: 200,
    body: { data: { bookmark_collection_delete: "Done" } }
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.error, "");
  const refused = api.deleteBookmarkFolderResult({
    httpStatus: 200,
    body: { errors: [{ message: "User is not authorized to use bookmark collections" }] }
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /couldn't delete that folder/);
  assert.equal(api.deleteBookmarkFolderResult({ httpStatus: 403, body: null }).ok, false);

  const copy = api.folderDeleteConfirm("Clips");
  assert.equal(copy.title, "Delete this folder?");
  assert.match(copy.detail, /not deleted/);
  assert.match(copy.detail, /All Bookmarks/);
  assert.match(copy.detail, /Clips/);
  assert.equal(copy.confirm, "Delete");
  assert.equal(copy.cancel, "Cancel");

  const left = api.foldersAfterDelete([
    { id: "1", name: "Clips" },
    { id: "2", name: "Later" }
  ], "1");
  assert.deepEqual(left, [{ id: "2", name: "Later" }]);

  assert.match(content, /DeleteBookmarkFolder: \["2UTTsO-6zs93XqlEUZPsSg"\]/);
  assert.match(content, /bookmark_collection_delete/);
  assert.match(content, /contextmenu/);
  assert.match(content, /text: "Delete folder"/);
  assert.match(content, /Delete this folder\?/);
  assert.doesNotMatch(content, /class: "xvt-folder-more"/);
  assert.match(content, /touchstart/);
  assert.match(content, /pointerdown/);
  assert.match(content, /openBookmarkList\("all", ""\)/);
  assert.match(content, /text: "Remove bookmark"/);
  assert.match(content, /text: "Undo"/);
});

test("remove bookmark calls DeleteBookmark and undo calls CreateBookmark", async () => {
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "all" }), true);
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "folder" }), true);
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "", inCache: true }), true);
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "", bookmarked: true }), true);
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "all", removed: true }), false);
  assert.equal(api.showRemoveBookmark({ id: "1612576476183908369", view: "" }), false);
  assert.equal(api.showRemoveBookmark({ id: "nope", view: "all" }), false);

  const calls = [];
  const removed = await api.runBookmarkMutation(api.removeBookmarkPlan("1612576476183908369"), async (request) => {
    calls.push(request);
    assert.equal(request.authorization, undefined);
    assert.equal(request.headers, undefined);
    return { httpStatus: 200, body: { data: { tweet_bookmark_delete: "Done" } } };
  });
  assert.equal(removed.ok, true);
  assert.equal(calls[0].operation, "DeleteBookmark");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].variables, { tweetId: "1612576476183908369" });

  const failed = await api.runBookmarkMutation(api.removeBookmarkPlan("1612576476183908369"), async () => {
    return { httpStatus: 200, body: { errors: [{ message: "no" }] } };
  });
  assert.equal(failed.ok, false);
  const videos = [{ id: "1612576476183908369" }, { id: "1800000000000000001" }];
  assert.deepEqual(api.bookmarkListAfterRemove(videos, "1612576476183908369", failed).map((item) => item.id), ["1612576476183908369", "1800000000000000001"]);
  assert.deepEqual(api.bookmarkListAfterRemove(videos, "1612576476183908369", removed).map((item) => item.id), ["1800000000000000001"]);

  const cache = {
    timeline: videos.slice(),
    folders: { clips: videos.slice(), old: [{ id: "1000000000000000001" }] }
  };
  const next = api.bookmarkCacheWithout(cache, "1612576476183908369");
  assert.deepEqual(next.timeline.map((item) => item.id), ["1800000000000000001"]);
  assert.deepEqual(next.folders.clips.map((item) => item.id), ["1800000000000000001"]);
  assert.deepEqual(next.folders.old.map((item) => item.id), ["1000000000000000001"]);
  assert.equal(cache.timeline.length, 2);

  const undoCalls = [];
  const restored = await api.runBookmarkMutation(api.createBookmarkPlan("1612576476183908369"), async (request) => {
    undoCalls.push(request);
    return { httpStatus: 200, body: { data: { tweet_bookmark_put: "Done" } } };
  });
  assert.equal(restored.ok, true);
  assert.equal(undoCalls[0].operation, "CreateBookmark");
  assert.deepEqual(undoCalls[0].variables, { tweetId: "1612576476183908369" });
  assert.equal(api.bookmarkMutationResult({ httpStatus: 500, body: null }, "tweet_bookmark_delete").ok, false);

  assert.match(content, /text: "Remove bookmark"/);
  assert.match(content, /Removed from bookmarks/);
  assert.match(content, /text: "Undo"/);
  assert.match(content, /DeleteBookmark: \["Wlmlj2-xzyS1GN3a6cj-mQ"/);
  assert.match(content, /CreateBookmark: \["aoDbu3RHznuiSkQ9aNM67Q"/);
  assert.match(content, /plan\.variables\.tweetId \|\| plan\.variables\.tweet_id/);
  assert.match(content, /BookmarkAdd/);
  assert.match(content, /BookmarkDelete/);
  assert.match(content, /folders/);
});

test("a new bookmark can be added to an X folder and dismissing leaves it bookmarked", () => {
  const plan = api.folderAddPlan("1612576476183908369", "12");
  assert.equal(plan.operation, "bookmarkTweetToFolder");
  assert.equal(plan.method, "POST");
  assert.deepEqual(plan.variables, {
    tweet_id: "1612576476183908369",
    bookmark_collection_id: "12"
  });
  assert.equal(api.folderAddResult({
    httpStatus: 200,
    body: { data: { bookmark_collection_tweet_put: "Done" } }
  }, "Shows").ok, true);
  assert.equal(api.folderAddResult({
    httpStatus: 200,
    body: { data: { bookmark_collection_tweet_put: { id: "12" } } }
  }, "Shows").ok, true);
  const refused = api.folderAddResult({
    httpStatus: 200,
    body: { errors: [{ message: "no" }] }
  }, "Shows");
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "Couldn't add that to Shows.");
  assert.equal(api.folderAddResult({ httpStatus: 403, body: null }, "").error, "Couldn't add that to the folder.");

  const folders = [
    { id: "12", name: "Shows" },
    { id: "  ", name: "Skip" },
    { id: "15", name: "  AI Film  " }
  ];
  assert.equal(api.bookmarkFolderOfferPlan({ bookmarked: true, bookmarkOk: true, folders }).action, "remove");
  assert.equal(api.bookmarkFolderOfferPlan({ bookmarked: true, bookmarkOk: true, folders }).show, false);
  const failed = api.bookmarkFolderOfferPlan({ bookmarked: false, bookmarkOk: false, folders });
  assert.equal(failed.show, false);
  assert.equal(failed.note, "Couldn't bookmark that video.");
  const plain = api.bookmarkFolderOfferPlan({ bookmarked: false, bookmarkOk: true, folders: [] });
  assert.equal(plain.show, false);
  assert.equal(plain.note, "Bookmarked");
  const offer = api.bookmarkFolderOfferPlan({ bookmarked: false, bookmarkOk: true, folders });
  assert.equal(offer.show, true);
  assert.deepEqual(offer.folders, [
    { id: "12", name: "Shows" },
    { id: "15", name: "AI Film" }
  ]);

  assert.deepEqual(api.folderListRefreshPlan("folder", "12", "12"), { dropId: "12", reload: true });
  assert.deepEqual(api.folderListRefreshPlan("folder", "15", "12"), { dropId: "12", reload: false });
  assert.deepEqual(api.folderListRefreshPlan("all", "", "12"), { dropId: "12", reload: false });
  assert.deepEqual(api.folderPickerDismissPlan(), { add: false, keepBookmark: true });

  const css = fs.readFileSync(path.join(__dirname, "..", "..", "content.css"), "utf8");
  assert.match(content, /text: "Add to folder"/);
  assert.match(content, /text: "Not now"/);
  assert.match(content, /id: "xvt-folder-picker"/);
  assert.match(content, /bookmarkTweetToFolder: \["4KHZvvNbHNf07bsgnL9gWA"\]/);
  assert.match(content, /addVideoToXFolder\(target, chosen, "picker"\)/);
  assert.match(content, /closeFolderPicker\(\)/);
  assert.match(content, /bookmarkCache\.folders\.delete\(refresh\.dropId\)/);
  assert.match(css, /#xvt-folder-picker \.xvt-folder-pick/);
  assert.match(css, /min-height:\s*48px/);
});

test("manual installs can see a newer version and store installs stay quiet", () => {
  assert.equal(api.manualInstallPlan({ installType: "development", updateUrl: "" }), true);
  assert.equal(api.manualInstallPlan({ installType: "normal", updateUrl: "https://clients2.google.com/service/update2/crx" }), false);
  assert.equal(api.manualInstallPlan({ installType: "normal", updateUrl: "" }), false);
  assert.equal(api.manualInstallPlan({ updateUrl: "" }), true);
  assert.equal(api.manualInstallPlan({ updateUrl: "https://clients2.google.com/service/update2/crx" }), false);
  assert.equal(api.manualInstallPlan({ desktop: true, updateUrl: "" }), false);
  assert.equal(api.shouldCheckForUpdate({ manual: true, checkedAt: 0, now: 10 }), true);
  assert.equal(api.shouldCheckForUpdate({ manual: true, checkedAt: 1_000, now: 1_000 + api.UPDATE_CHECK_MS - 1 }), false);
  assert.equal(api.shouldCheckForUpdate({ manual: false, checkedAt: 0, now: 10 }), false);
  assert.equal(api.versionFromManifestText('{"version":"1.6.0"}'), "1.6.0");
  assert.equal(api.versionFromManifestText("nope"), "");
  const show = api.updateNoticePlan({
    manual: true, remoteVersion: "1.6.0", runningVersion: "1.5.1", dismissedVersion: ""
  });
  assert.equal(show.show, true);
  assert.equal(show.text, "New version 1.6.0 available");
  assert.equal(api.updateNoticePlan({
    manual: true, remoteVersion: "1.6.0", runningVersion: "1.5.1", dismissedVersion: "1.6.0"
  }).show, false);
  assert.equal(api.updateNoticePlan({
    manual: true, remoteVersion: "1.6.1", runningVersion: "1.5.1", dismissedVersion: "1.6.0"
  }).show, true);
  assert.equal(api.updateNoticePlan({
    manual: false, remoteVersion: "9.0.0", runningVersion: "1.5.1", dismissedVersion: ""
  }).show, false);
  assert.equal(api.isNewerVersion("1.5.1", "1.5.1"), false);
  assert.equal(api.isNewerVersion("1.10.0", "1.9.0"), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.deepEqual(manifest.host_permissions, ["https://raw.githubusercontent.com/stevel4857/x-video-tube/*"]);
  assert.equal(manifest.version, "1.8.21");
  assert.equal(manifest.name, "MorphX: Watch, Read & Mosaic Views for X");
  assert.equal(api.UPDATE_MANIFEST_URL, "https://raw.githubusercontent.com/stevel4857/x-video-tube/main/manifest.json");
  assert.match(content, /text: "Chrome Web Store"/);
  assert.match(content, /text: "Download zip"/);
  assert.equal(api.UPDATE_ZIP_URL, "https://steveknowsweb.com/downloads/x-video-tube-latest.zip");
  assert.match(api.UPDATE_STORE_URL, /chromewebstore\.google\.com\/detail\/x-video-tube\//);
});

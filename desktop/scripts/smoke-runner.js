// Exercised by `electron . --smoke`. Installs before the window loads, then
// drives Video Mode, Help, Watch Stage, Autoplay, Comments, Alt+V, and external links.
const { BrowserWindow, net, shell } = require("electron");
const { isContentScriptUrl } = require("../lib/navigation");

const HOME = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Home / X</title></head>
<body style="min-height: 2400px">
<div data-testid="SideNav_AccountSwitcher_Button">Account</div>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Ada Lovelace</span><span>@ada</span></div>
  <a href="/ada/status/111"><time datetime="2026-12-01T00:00:00.000Z">Dec 1</time></a>
  <div data-testid="tweetText">First video</div>
  <div data-testid="videoPlayer"><video></video><span>1:23</span></div>
  <div data-testid="like" aria-label="10 Likes"></div>
</article>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Grace Hopper</span><span>@grace</span></div>
  <a href="/grace/status/222"><time datetime="2026-12-10T00:00:00.000Z">Dec 10</time></a>
  <div data-testid="tweetText">Second video</div>
  <div data-testid="videoComponent"><video></video><span>0:09</span></div>
  <div data-testid="like" aria-label="2 Likes"></div>
</article>
<script>
  fetch("https://x.com/i/api/graphql/uhqU1LgXtM79WF6kDe3t6g/HomeLatestTimelineQuery?variables=%7B%7D").catch(function () {});
  window.addEventListener("scroll", function () {
    if (window.__xvtHomePage2) return;
    var root = document.scrollingElement || document.documentElement;
    if (root.scrollTop + window.innerHeight < root.scrollHeight - 80) return;
    window.__xvtHomePage2 = true;
    var variables = encodeURIComponent(JSON.stringify({ cursor: "home-page-2" }));
    fetch("https://x.com/i/api/graphql/uhqU1LgXtM79WF6kDe3t6g/HomeLatestTimelineQuery?variables=" + variables).catch(function () {});
  });
</script>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Live Desk</span><span>@livedesk</span></div>
  <a href="/livedesk/status/777"><time datetime="2026-12-26T14:00:00.000Z">1h</time></a>
  <div data-testid="tweetText">City hall briefing</div>
  <div data-testid="card.wrapper">
    <a href="/i/broadcasts/1abcLIVE777">
      <img src="https://pbs.twimg.com/media/livecard.jpg" alt="">
      <span>LIVE</span>
    </a>
  </div>
</article>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Steve Knows</span><span>@stevenknowsweb</span></div>
  <a href="/stevenknowsweb/status/666"><time datetime="2026-12-24T18:07:40.000Z">24s</time></a>
  <div data-testid="tweetText" style="white-space:pre-wrap">
    <span>Been shipping fast on MorphX (</span>
    <a href="https://t.co/FD3adKeTI5" title="https://usemorphx.com"><span style="display:block">https://</span><span style="display:block">usemorphx.com</span></a>
    <span>)—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.

What just landed (v1.7 → v1.8.9):

• Watch: clean video stage, slide-over comments, 1-click Copy link
• Read: distraction-free sans-serif post</span>
  </div>
  <button data-testid="tweet-text-show-more-link" type="button">Show more</button>
</article>
</body></html>`;

const BOOKMARKS_PAGE = HOME.replace("</body>", `<div data-testid="primaryColumn"><a href="/i/bookmarks">Bookmarks</a></div>
<script>
  fetch("https://x.com/i/api/graphql/eeBBrB2i_geJHTeK61GYxQ/Bookmarks?variables=%7B%7D").catch(function () {});
  fetch("https://x.com/i/api/graphql/abcdEFGHijklMNOP/BookmarkFoldersSlice?variables=%7B%7D").catch(function () {});
</script>
</body>`);

const STATUS = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Post / X</title></head>
<body>
<div data-testid="SideNav_AccountSwitcher_Button">Account</div>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Ada Lovelace</span><span>@ada</span></div>
  <a href="/ada/status/111"><time datetime="2026-12-01T00:00:00.000Z">Dec 1</time></a>
  <div data-testid="tweetText">First video</div>
  <div data-testid="videoPlayer"><video></video><span>1:23</span></div>
</article>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Bob</span><span>@bob</span></div>
  <a href="/bob/status/333"><time datetime="2026-12-11T00:00:00.000Z">Dec 11</time></a>
  <div data-testid="tweetText">Nice video</div>
</article>
<article data-testid="tweet">
  <div data-testid="User-Name"><span>Ada Lovelace</span><span>@ada</span></div>
  <a href="/ada/status/444"><time datetime="2026-12-11T00:01:00.000Z">Dec 11</time></a>
  <div data-testid="tweetText">Full version: <a href="https://t.co/fullcut" title="https://example.com/full-cut" data-expanded-url="https://example.com/full-cut">example.com/full-cut</a></div>
</article>
</body></html>`;

const BOOKMARKS_GQL = {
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
                        full_text: "A bookmarked film",
                        extended_entities: {
                          media: [{
                            type: "video",
                            media_url_https: "https://pbs.twimg.com/media/film.jpg",
                            video_info: { duration_millis: 42000 }
                          }]
                        }
                      },
                      core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada Lovelace" } } } }
                    }
                  }
                }
              }
            },
            {
              entryId: "tweet-555",
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: "555",
                      legacy: { full_text: "A bookmarked article about compilers" },
                      core: { user_results: { result: { legacy: { screen_name: "grace", name: "Grace Hopper" } } } }
                    }
                  }
                }
              }
            }
          ]
        }]
      }
    }
  }
};

const FOLDERS_GQL = {
  data: {
    viewer: {
      user_results: {
        result: {
          bookmark_collections_slice: {
            items: [
              { id: "10", name: "AI Film", color: "Pink" },
              { id: "11", name: "Health" }
            ]
          }
        }
      }
    }
  }
};

const LONG_NOTE = "Been shipping fast on MorphX (https://t.co/FD3adKeTI5)—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.\n\nWhat just landed (v1.7 → v1.8.9):\n\n• Watch: clean video stage, slide-over comments, 1-click Copy link\n• Read: distraction-free sans-serif post reader + in-app replies\n• Mosaic: masonry photo wall + Pin to Mosaic collections\n\nBuilt for people who actually live on X.";

const TWEET_DETAIL_GQL = {
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [{
        entries: [{
          entryId: "tweet-666",
          content: {
            itemContent: {
              tweet_results: {
                result: {
                  rest_id: "666",
                  legacy: {
                    full_text: "Been shipping fast on MorphX (https://t.co/FD3adKeTI5)—a cleaner way to use X across Windows, macOS, Linux, Android, Chrome, and Firefox.\n\nWhat just landed (v1.7 → v1.8.9):\n\n• Watch: clean video stage, slide-over comments, 1-click Copy link\n• Read: distraction-free sans-serif post",
                    conversation_id_str: "666"
                  },
                  note_tweet: {
                    note_tweet_results: {
                      result: {
                        text: LONG_NOTE,
                        entity_set: {
                          urls: [{ url: "https://t.co/FD3adKeTI5", expanded_url: "https://usemorphx.com", display_url: "usemorphx.com" }]
                        }
                      }
                    }
                  },
                  core: { user_results: { result: { legacy: { screen_name: "stevenknowsweb", name: "Steve Knows" } } } }
                }
              }
            }
          }
        }]
      }]
    }
  }
};

const TWEET_DETAIL_111 = {
  data: {
    threaded_conversation_with_injections_v2: {
      timeline: {
        instructions: [{
          entries: [
            {
              entryId: "tweet-111",
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: "111",
                      legacy: { full_text: "First video", conversation_id_str: "111" },
                      core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada Lovelace" } } } }
                    }
                  }
                }
              }
            },
            {
              entryId: "tweet-333",
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: "333",
                      legacy: {
                        full_text: "Nice video",
                        conversation_id_str: "111",
                        in_reply_to_status_id_str: "111"
                      },
                      core: { user_results: { result: { legacy: { screen_name: "bob", name: "Bob" } } } }
                    }
                  }
                }
              }
            },
            {
              entryId: "tweet-444",
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: "444",
                      legacy: {
                        full_text: "Full version: https://t.co/fullcut",
                        conversation_id_str: "111",
                        in_reply_to_status_id_str: "111",
                        entities: {
                          urls: [{
                            url: "https://t.co/fullcut",
                            expanded_url: "https://example.com/full-cut",
                            display_url: "example.com/full-cut"
                          }]
                        }
                      },
                      core: { user_results: { result: { legacy: { screen_name: "ada", name: "Ada Lovelace" } } } }
                    }
                  }
                }
              }
            }
          ]
        }]
      }
    }
  }
};

const HOME_TIMELINE_GQL = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "fixtures", "home-timeline.json"), "utf8"));
const HOME_TIMELINE_PAGE_1 = JSON.parse(JSON.stringify(HOME_TIMELINE_GQL));
HOME_TIMELINE_PAGE_1.data.home.home_timeline_urt.instructions[0].entries.push({
  entryId: "cursor-bottom-home",
  content: { cursorType: "Bottom", value: "home-page-2" }
});
const HOME_TIMELINE_PAGE_2 = {
  data: {
    home: {
      home_timeline_urt: {
        instructions: [{
          type: "TimelineAddEntries",
          entries: [{
            entryId: "tweet-2138728778339907001",
            content: {
              itemContent: {
                tweet_results: {
                  result: {
                    rest_id: "2138728778339907001",
                    legacy: {
                      full_text: "Second page video",
                      extended_entities: {
                        media: [{
                          type: "video",
                          media_url_https: "https://pbs.twimg.com/media/page2.jpg",
                          video_info: { duration_millis: 12000, variants: [{ content_type: "video/mp4", url: "https://video.twimg.com/page2.mp4" }] }
                        }]
                      }
                    },
                    core: { user_results: { result: { legacy: { screen_name: "page2", name: "Page Two" } } } }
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

function graphqlResponse(url) {
  const path = url.pathname;
  if (path.includes("/HomeLatestTimelineQuery") || path.includes("/HomeTimeline")) {
    let cursor = "";
    try { cursor = String(JSON.parse(url.searchParams.get("variables") || "{}").cursor || ""); } catch { cursor = ""; }
    const body = cursor === "home-page-2" ? HOME_TIMELINE_PAGE_2 : HOME_TIMELINE_PAGE_1;
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }
  if (path.includes("/Bookmarks") || path.includes("/BookmarkTimeline")) {
    return new Response(JSON.stringify(BOOKMARKS_GQL), { headers: { "content-type": "application/json" } });
  }
  if (path.includes("/BookmarkFoldersSlice")) {
    return new Response(JSON.stringify(FOLDERS_GQL), { headers: { "content-type": "application/json" } });
  }
  if (path.includes("/TweetDetail")) {
    let focal = "";
    try {
      focal = String(JSON.parse(url.searchParams.get("variables") || "{}").focalTweetId || "");
    } catch { focal = ""; }
    const body = focal === "111" ? TWEET_DETAIL_111 : TWEET_DETAIL_GQL;
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ data: {} }), { headers: { "content-type": "application/json" } });
}

function install() {
  const opened = [];
  global.__xvtOpenedExternal = opened;
  shell.openExternal = (url) => {
    opened.push(String(url));
    return Promise.resolve();
  };

  const injections = [];
  global.__xvtOnInject = (url, result) => {
    injections.push({ url, result });
    console.log("inject", result, url);
  };
  global.__xvtInjections = injections;

  try {
    const { app } = require("electron");
    const pluginRoot = require("path").join(__dirname, "..", "..", "plugins");
    const pluginDestRoot = require("path").join(app.getPath("userData"), "plugins");
    require("fs").mkdirSync(pluginDestRoot, { recursive: true });
    for (const pluginId of ["save-video", "save-pdf"]) {
      require("fs").cpSync(require("path").join(pluginRoot, pluginId), require("path").join(pluginDestRoot, pluginId), { recursive: true });
    }
  } catch (err) {
    console.error("smoke plugin copy failed", err);
  }

  global.__xvtSmokeBeforeLoad = async (ses) => {
    await ses.cookies.set({
      url: "https://x.com/",
      name: "auth_token",
      value: "smoke-session",
      path: "/",
      secure: true,
      httpOnly: true
    });
    await ses.cookies.set({
      url: "https://x.com/",
      name: "ct0",
      value: "smoke-csrf",
      path: "/",
      secure: true
    });
    const probe = await probeRealX();
    console.log("real x.com content script before fallback:", probe);
    global.__xvtRealProbe = probe;
    ses.protocol.handle("https", (request) => {
      const url = new URL(request.url);
      const host = url.hostname.toLowerCase();
      if (host === "x.com" || host === "twitter.com" || host === "api.x.com") {
        if (url.pathname.includes("/graphql/")) return graphqlResponse(url);
        const statusMatch = url.pathname.match(/\/status\/(\d+)/);
        const html = statusMatch
          ? STATUS.replace("</body>", `<script>fetch("https://x.com/i/api/graphql/4JZY_uKkLE8UD637ceBc-A/TweetDetail?variables=" + encodeURIComponent(JSON.stringify({ focalTweetId: "${statusMatch[1]}" }))).catch(function () {});</script></body>`)
          : (url.pathname.indexOf("/i/bookmarks") === 0 ? BOOKMARKS_PAGE : HOME);
        return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (host === "example.com") {
        return new Response("<!DOCTYPE html><html><body>full cut</body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    });
  };

  global.__xvtSmokeAfterLoad = async (win) => {
    const timer = setTimeout(() => {
      console.error("SMOKE TIMEOUT");
      process.exit(1);
    }, 90000);
    try {
      await runSmoke(win);
      console.log("SMOKE PASS");
      clearTimeout(timer);
      const { app } = require("electron");
      app.exit(0);
    } catch (err) {
      console.error("SMOKE FAIL");
      console.error(err);
      clearTimeout(timer);
      const { app } = require("electron");
      app.exit(1);
    }
  };
}

async function probeRealX() {
  const probe = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  try {
    await Promise.race([
      probe.loadURL("https://x.com/"),
      delay(12000).then(() => { throw new Error("timeout"); })
    ]);
    await delay(1500);
    if (probe.webContents.isDestroyed()) return "destroyed";
    const early = await probe.webContents.executeJavaScript('!!document.getElementById("xvt-overlay")');
    return early ? "extension" : "missing";
  } catch (err) {
    return "error:" + (err && err.message ? err.message : err);
  } finally {
    if (!probe.isDestroyed()) probe.destroy();
  }
}

async function runSmoke(win) {
  const wc = win.webContents;
  await waitFor(async () => {
    const url = wc.getURL();
    if (!isContentScriptUrl(url)) return false;
    return wc.executeJavaScript('!!document.getElementById("xvt-overlay") && document.getElementById("xvt-overlay").classList.contains("xvt-visible")');
  }, 15000, "Video Mode overlay");

  await waitFor(() => {
    const mechanism = lastInjection(wc.getURL());
    return mechanism === "extension" || mechanism === "fallback";
  }, 5000, "content script mechanism");
  const mechanism = lastInjection(wc.getURL());
  console.log("fixture mechanism:", mechanism);

  const shell = await wc.executeJavaScript(`(() => {
    const text = (sel) => { const n = document.querySelector(sel); return n ? n.textContent : ""; };
    return {
      pinned: text(".xvt-pinned-bar"),
      pinAdd: text(".xvt-pin-add"),
      cards: document.querySelectorAll(".xvt-card").length,
      liveBadge: [...document.querySelectorAll(".xvt-live-badge")].some((n) => !n.hidden && n.textContent.trim() === "LIVE"),
      help: !!document.getElementById("xvt-help-modal"),
      comments: !!document.getElementById("xvt-comments-drawer"),
      commentsButtons: document.querySelectorAll(".xvt-comments-btn").length,
      watchCommentsPopup: !!document.getElementById("xvt-watch-comments-popup"),
      watchCommentsBtn: !!document.getElementById("xvt-watch-comments"),
      watchShareBtn: !!document.getElementById("xvt-watch-share"),
      watchFullLinkBtn: !!document.getElementById("xvt-watch-full-link"),
      autoplay: text(".xvt-autoplay-btn"),
      theater: !!document.getElementById("xvt-theater-bar"),
      upNext: !!document.getElementById("xvt-upnext")
    };
  })()`);
  assert(shell.pinned.includes("Channels:") && shell.pinned.includes("No pinned channels yet"), "pinned channels bar");
  assert(shell.pinAdd.includes("Pin @handle"), "pin handle button");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const ids = [...document.querySelectorAll(".xvt-card")].map((n) => n.getAttribute("data-xvt-id"));
    return ids.includes("2138728778339905867") && ids.includes("2138728778339905999");
  })()`), 8000, "HomeLatestTimelineQuery fixture cards");
  const fixtureCards = await wc.executeJavaScript(`(() => {
    const observer = !!window.__xvtGraphqlObserverInstalled;
    const ids = [...document.querySelectorAll(".xvt-card")].map((n) => n.getAttribute("data-xvt-id"));
    return { observer, ids, count: ids.length, fixture: ids.includes("2138728778339905867") && ids.includes("2138728778339905999") };
  })()`);
  assert(fixtureCards.count > 1, "Watch renders more than one card, got " + fixtureCards.count);
  assert(fixtureCards.observer, "GraphQL observer installed in the page");
  assert(fixtureCards.fixture, "Watch cards from HomeLatestTimelineQuery fixture, got " + fixtureCards.ids.join(","));
  await wc.executeJavaScript(`(() => {
    const wrap = document.querySelector(".xvt-grid-wrap");
    if (wrap) {
      wrap.style.maxHeight = "240px";
      wrap.scrollTop = wrap.scrollHeight;
      wrap.dispatchEvent(new Event("scroll"));
    }
  })()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const ids = [...document.querySelectorAll(".xvt-card")].map((n) => n.getAttribute("data-xvt-id"));
    return ids.includes("2138728778339907001");
  })()`), 12000, "Watch loads the second Home timeline page after scrolling to the bottom");
  shell.cards = fixtureCards.count;
  const liveBadge = await wc.executeJavaScript(`[...document.querySelectorAll(".xvt-live-badge")].some((n) => !n.hidden && /live/i.test(n.textContent || ""))`);
  assert(liveBadge, "live broadcast card badge");
  const lengthBar = await wc.executeJavaScript(`(() => {
    const bar = document.getElementById("xvt-watch-length");
    const buttons = bar ? [...bar.querySelectorAll(".xvt-watch-length-btn")].map((n) => n.textContent) : [];
    const active = bar ? (bar.querySelector(".xvt-watch-length-btn.xvt-on") || {}).textContent : "";
    return {
      visible: !!(bar && !bar.hidden && bar.getClientRects().length),
      buttons,
      active
    };
  })()`);
  assert(lengthBar.visible, "Watch length filter is visible");
  assert(lengthBar.buttons.join("|") === "All|Short <2m|Long 5m+|Full 20m+", "Watch length filter labels");
  assert(lengthBar.active === "All", "Watch length filter starts on All");
  assert(shell.help && shell.comments && shell.theater && shell.upNext, "help, comments, watch stage, up next");

  const menusStart = await wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const toggle = document.querySelector(".xvt-chrome-toggle");
    const menus = document.getElementById("xvt-chrome-menus");
    const style = toggle ? getComputedStyle(toggle) : null;
    return {
      collapsed: !!(overlay && overlay.classList.contains("xvt-chrome-collapsed")),
      open: !!(overlay && overlay.classList.contains("xvt-chrome-open")),
      label: toggle ? toggle.textContent : "",
      hidden: !!(toggle && toggle.hidden),
      visible: !!(toggle && toggle.getClientRects().length),
      menusHidden: !!(menus && menus.getAttribute("aria-hidden") === "true"),
      background: style ? style.backgroundColor : "",
      color: style ? style.color : ""
    };
  })()`);
  assert(menusStart.collapsed && !menusStart.open, "menus start hidden");
  assert(menusStart.label === "Menus" && !menusStart.hidden && menusStart.visible, "Menus button is visible while collapsed");
  assert(menusStart.menusHidden, "collapsed menus are hidden from assistive tech");
  assert(menusStart.background === "rgb(229, 45, 39)", "collapsed Menus button is MorphX red, got " + menusStart.background);
  assert(menusStart.color === "rgb(255, 255, 255)", "collapsed Menus button text is white, got " + menusStart.color);

  await wc.executeJavaScript(`document.querySelector(".xvt-chrome-toggle").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const toggle = document.querySelector(".xvt-chrome-toggle");
    const style = toggle ? getComputedStyle(toggle) : null;
    return !!(overlay && overlay.classList.contains("xvt-chrome-open") && toggle && toggle.textContent === "Hide" && style && style.backgroundColor !== "rgb(229, 45, 39)");
  })()`), 4000, "Menus opens search and navigation");

  await waitFor(() => wc.executeJavaScript(`(() => {
    const section = document.getElementById("xvt-bookmarks");
    const hide = document.querySelector(".xvt-bookmarks-hide");
    return !!(section && !section.hidden && hide && !hide.hidden && hide.getClientRects().length && hide.textContent === "Hide Bookmarks");
  })()`), 8000, "Bookmarks Hide control is visible");
  await wc.executeJavaScript(`document.querySelector(".xvt-bookmarks-hide").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const section = document.getElementById("xvt-bookmarks");
    const show = document.querySelector(".xvt-bookmarks-show");
    const hide = document.querySelector(".xvt-bookmarks-hide");
    const row = document.querySelector(".xvt-bookmarks-row");
    const pinned = document.querySelector(".xvt-pinned-bar");
    const search = document.querySelector(".xvt-search-row");
    const menus = document.querySelector(".xvt-chrome-toggle");
    const rowHidden = !row || getComputedStyle(row).display === "none";
    return !!(
      overlay && overlay.classList.contains("xvt-chrome-open") &&
      menus && menus.textContent === "Hide" &&
      section && section.classList.contains("xvt-bookmarks-section-closed") &&
      show && !show.hidden && show.textContent === "Show Bookmarks" && show.getClientRects().length &&
      hide && hide.hidden &&
      document.activeElement === show &&
      rowHidden &&
      pinned && pinned.getClientRects().length &&
      search && search.getClientRects().length
    );
  })()`), 4000, "Hide closes only the Bookmarks section");
  await wc.executeJavaScript(`document.querySelector(".xvt-bookmarks-show").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const section = document.getElementById("xvt-bookmarks");
    const hide = document.querySelector(".xvt-bookmarks-hide");
    const show = document.querySelector(".xvt-bookmarks-show");
    const row = document.querySelector(".xvt-bookmarks-row");
    return !!(
      section && !section.classList.contains("xvt-bookmarks-section-closed") &&
      hide && !hide.hidden && hide.getClientRects().length &&
      hide.textContent === "Hide Bookmarks" &&
      show && show.hidden &&
      document.activeElement === hide &&
      row && getComputedStyle(row).display !== "none"
    );
  })()`), 4000, "Show Bookmarks reopens the section");
  await wc.executeJavaScript(`document.querySelector(".xvt-bookmarks-hide").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-bookmarks").classList.contains("xvt-bookmarks-section-closed")`), 4000, "Bookmarks can close again");
  await wc.executeJavaScript(`document.querySelector(".xvt-chrome-toggle").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const toggle = document.querySelector(".xvt-chrome-toggle");
    return !!(overlay && overlay.classList.contains("xvt-chrome-collapsed") && toggle && toggle.textContent === "Menus");
  })()`), 4000, "Menus Hide still closes the rest of the menu");
  await wc.executeJavaScript(`document.querySelector(".xvt-chrome-toggle").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const section = document.getElementById("xvt-bookmarks");
    const show = document.querySelector(".xvt-bookmarks-show");
    return !!(
      overlay && overlay.classList.contains("xvt-chrome-open") &&
      section && section.classList.contains("xvt-bookmarks-section-closed") &&
      show && !show.hidden && show.textContent === "Show Bookmarks"
    );
  })()`), 4000, "reopening Menus keeps Bookmarks closed");

  await wc.executeJavaScript(`document.querySelector(".xvt-menu-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-app-menu") && document.getElementById("xvt-app-menu").hidden === false`), 4000, "app menu for auto-translate");
  const translateDefault = await wc.executeJavaScript(`([...document.querySelectorAll("#xvt-app-menu .xvt-menu-item")].find((n) => (n.textContent || "").indexOf("Auto-translate titles") === 0) || {}).textContent`);
  assert(translateDefault === "Auto-translate titles: On", "auto-translate defaults on, got " + translateDefault);
  const pluginsItem = await wc.executeJavaScript(`([...document.querySelectorAll("#xvt-app-menu .xvt-menu-item")].find((n) => n.textContent === "Plugins") || {}).textContent`);
  assert(pluginsItem === "Plugins", "Desktop Plugins menu item");
  await wc.executeJavaScript(`document.body.click()`);

  await wc.executeJavaScript(`document.querySelector(".xvt-search-input").focus()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const panel = document.querySelector(".xvt-search-filters");
    const live = document.querySelector(".xvt-search-live-now");
    return !!(panel && panel.hidden === false && live && live.textContent.includes("Live now"));
  })()`), 4000, "search filters Live now pill");
  await wc.executeJavaScript(`document.querySelector(".xvt-search-live-now").click()`);
  await waitFor(() => wc.executeJavaScript(`document.querySelector(".xvt-search-live-now").classList.contains("xvt-on")`), 4000, "Live now pill toggles on");
  await key(wc, { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
  await waitFor(() => wc.executeJavaScript(`document.querySelector(".xvt-search-filters").hidden === true`), 4000, "search filters close");
  assert(shell.commentsButtons === 1, "one top-bar Comments button");
  assert(!shell.watchCommentsPopup && !shell.watchCommentsBtn, "duplicate Watch comments popup is gone");
  assert(shell.watchShareBtn, "Watch Stage Copy link button");
  assert(shell.watchFullLinkBtn, "Watch Stage Full link button");
  assert(shell.autoplay === "Autoplay: ON", "autoplay default, got " + shell.autoplay);

  await openHelpFromMenu(wc);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-help-modal").hidden === false && !!document.querySelector(".xvt-help-pill")`), 4000, "help modal");
  await wc.executeJavaScript(`document.querySelector(".xvt-help-close").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-help-modal").hidden === true`), 4000, "help close");
  await openHelpFromMenu(wc);
  await key(wc, { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-help-modal").hidden === true`), 4000, "help escape");

  await keyAltV(wc);
  await waitFor(() => hiddenOverlay(wc), 4000, "Alt+V hides Video Mode");
  await delay(700);
  await keyAltV(wc);
  await waitFor(() => visibleOverlay(wc), 4000, "Alt+V shows Video Mode");

  const { Menu } = require("electron");
  await delay(700);
  Menu.getApplicationMenu().getMenuItemById("toggle-video-mode").click();
  await waitFor(() => hiddenOverlay(wc), 4000, "menu Alt+V hides Video Mode");
  await delay(700);
  Menu.getApplicationMenu().getMenuItemById("toggle-video-mode").click();
  await waitFor(() => visibleOverlay(wc), 4000, "menu Alt+V shows Video Mode");

  await wc.executeJavaScript(`(document.querySelector('.xvt-card[data-xvt-id="111"]') || document.querySelector(".xvt-card")).click()`);
  await waitFor(() => wc.executeJavaScript(`document.documentElement.classList.contains("xvt-theater") && document.getElementById("xvt-theater-bar").classList.contains("xvt-visible") && !!document.querySelector("[data-xvt-stage-player]")`), 8000, "watch stage");
  const controls = await wc.executeJavaScript(`(() => {
    const bar = document.getElementById("xvt-watch-controls");
    const labels = bar ? [...bar.querySelectorAll("button")].map((n) => n.getAttribute("aria-label")) : [];
    const rect = bar ? bar.getBoundingClientRect() : null;
    return {
      visible: !!(bar && !bar.hidden && rect && rect.height > 0 && rect.width > 0),
      labels,
      volume: !!(bar && bar.querySelector(".xvt-watch-volume")),
      scrub: !!(bar && bar.querySelector(".xvt-watch-scrub"))
    };
  })()`);
  assert(controls.visible, "Watch Stage controls are visible");
  assert(controls.labels.includes("Play") || controls.labels.includes("Pause"), "play/pause control");
  assert(controls.labels.includes("Mute") || controls.labels.includes("Unmute"), "mute control");
  assert(controls.labels.includes("Fullscreen"), "fullscreen control");
  assert(controls.volume && controls.scrub, "volume and scrub controls");
  await wc.executeJavaScript(`document.querySelector(".xvt-full-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const exit = document.getElementById("xvt-exit-fullscreen");
    const rect = exit ? exit.getBoundingClientRect() : null;
    return !!(document.fullscreenElement && exit && !exit.hidden && rect && rect.width >= 48 && rect.height >= 44);
  })()`), 4000, "exit fullscreen button is visible");
  await wc.executeJavaScript(`document.getElementById("xvt-exit-fullscreen").click()`);
  await waitFor(() => wc.executeJavaScript(`!document.fullscreenElement && document.getElementById("xvt-exit-fullscreen").hidden === true`), 4000, "exit fullscreen button leaves fullscreen");
  await wc.executeJavaScript(`document.querySelector('#xvt-watch-controls button[aria-label="Mute"], #xvt-watch-controls button[aria-label="Unmute"]').click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const btn = document.querySelector("#xvt-watch-controls button[aria-label='Unmute'], #xvt-watch-controls button[aria-label='Mute']");
    const video = document.querySelector("[data-xvt-stage-player] video");
    return !!(btn && btn.getAttribute("aria-label") === "Unmute" && video && video.muted === true);
  })()`), 4000, "mute button mutes the video");
  await wc.executeJavaScript(`document.querySelector('#xvt-watch-controls button[aria-label="Unmute"]').click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const btn = document.querySelector("#xvt-watch-controls button[aria-label='Mute']");
    const video = document.querySelector("[data-xvt-stage-player] video");
    return !!(btn && video && video.muted === false);
  })()`), 4000, "unmute button restores sound");
  await waitFor(() => wc.executeJavaScript(`!!document.getElementById("xvt-watch-share")`), 4000, "copy link button");
  await waitFor(() => wc.executeJavaScript(`[...document.querySelectorAll(".xvt-watch-actions .xvt-plugin-action")].some((n) => (n.textContent || "").includes("Save Video"))`), 4000, "Save Video plugin button");
  await wc.executeJavaScript(`document.querySelector(".xvt-menu-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-app-menu") && document.getElementById("xvt-app-menu").hidden === false`), 4000, "app menu for plugins");
  await wc.executeJavaScript(`([...document.querySelectorAll("#xvt-app-menu .xvt-menu-item")].find((n) => n.textContent === "Plugins") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-plugins-modal") && document.getElementById("xvt-plugins-modal").hidden === false && document.getElementById("xvt-plugins-list") && document.getElementById("xvt-plugins-list").textContent.includes("Save Video") && document.getElementById("xvt-plugins-list").textContent.includes("Save to PDF")`), 4000, "plugins modal");
  await wc.executeJavaScript(`document.querySelector("#xvt-plugins-modal .xvt-help-close").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-plugins-modal").hidden === true`), 4000, "plugins modal close");
  await wc.executeJavaScript(`document.getElementById("xvt-watch-share").click()`);
  await waitFor(() => wc.executeJavaScript(`(document.querySelector("#xvt-watch-share .xvt-watch-action-label") || {}).textContent === "Copied"`), 4000, "copy link confirmation");
  const copied = await wc.executeJavaScript(`navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : ""`);
  if (copied) assert(copied === "https://x.com/ada/status/111", "copied canonical post url, got " + copied);

  await waitFor(() => wc.executeJavaScript(`(() => {
    const btn = document.getElementById("xvt-watch-full-link");
    return !!(btn && btn.hidden === false && (btn.dataset.href || "") === "https://example.com/full-cut");
  })()`), 8000, "full link button");
  const beforeWindows = BrowserWindow.getAllWindows().length;
  await wc.executeJavaScript(`document.getElementById("xvt-watch-full-link").click()`);
  await waitFor(() => BrowserWindow.getAllWindows().some((item) => {
    if (item === win || item.isDestroyed()) return false;
    const href = item.webContents.getURL() || "";
    return href.includes("example.com/full-cut");
  }), 8000, "full link pop-out");
  assert(BrowserWindow.getAllWindows().length >= beforeWindows, "full link opened a window");
  assert((global.__xvtOpenedExternal || []).every((href) => !String(href).includes("example.com/full-cut")), "full link stayed in the app pop-out");
  for (const item of BrowserWindow.getAllWindows()) {
    if (item !== win && !item.isDestroyed()) item.close();
  }

  await wc.executeJavaScript(`document.querySelector(".xvt-autoplay-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`document.querySelector(".xvt-autoplay-btn").textContent === "Autoplay: OFF"`), 4000, "autoplay off");
  await delay(600);

  await wc.executeJavaScript(`document.querySelector(".xvt-comments-btn").click()`);
  await waitFor(async () => {
    if (!wc.getURL().includes("/ada/status/111")) return false;
    return wc.executeJavaScript(`document.getElementById("xvt-comments-drawer").classList.contains("xvt-open") && document.getElementById("xvt-comments-drawer").textContent.includes("Nice video") && !document.getElementById("xvt-watch-comments") && !document.getElementById("xvt-watch-comments-popup")`);
  }, 10000, "comments");

  await wc.loadURL("https://x.com/home");
  await waitFor(() => wc.executeJavaScript(`(document.querySelector(".xvt-autoplay-btn") || {}).textContent === "Autoplay: OFF"`), 10000, "autoplay persisted");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const overlay = document.getElementById("xvt-overlay");
    const toggle = document.querySelector(".xvt-chrome-toggle");
    return !!(overlay && overlay.classList.contains("xvt-visible") && overlay.classList.contains("xvt-chrome-open") && toggle && toggle.textContent === "Hide");
  })()`), 10000, "menus stayed open after reload");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const section = document.getElementById("xvt-bookmarks");
    const show = document.querySelector(".xvt-bookmarks-show");
    return !!(section && !section.hidden && section.classList.contains("xvt-bookmarks-section-closed") && show && !show.hidden && show.textContent === "Show Bookmarks");
  })()`), 10000, "Bookmarks stayed closed after reload");
  await wc.executeJavaScript(`document.querySelector(".xvt-bookmarks-show").click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const section = document.getElementById("xvt-bookmarks");
    const hide = document.querySelector(".xvt-bookmarks-hide");
    return !!(section && !section.classList.contains("xvt-bookmarks-section-closed") && hide && !hide.hidden);
  })()`), 4000, "Show Bookmarks works after reload");

  await wc.executeJavaScript(`document.querySelector(".xvt-menu-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-app-menu") && document.getElementById("xvt-app-menu").hidden === false`), 4000, "app menu");
  await wc.executeJavaScript(`([...document.querySelectorAll("#xvt-app-menu .xvt-menu-item")].find((n) => n.textContent === "Library") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const lib = document.getElementById("xvt-library");
    if (!lib || lib.hidden) return false;
    const titles = [...lib.querySelectorAll(".xvt-library-folder-title")].map((n) => n.textContent);
    const folders = [...lib.querySelectorAll(".xvt-library-folder")].map((n) => n.textContent);
    return titles.includes("X Bookmarks") && folders.includes("All Bookmarks");
  })()`), 8000, "library folders");
  const folderNode = await wc.executeJavaScript(`(() => {
    const btn = document.querySelector(".xvt-library-folder");
    if (!btn) return false;
    btn.dataset.xvtSmokeId = "keep";
    return true;
  })()`);
  assert(folderNode, "library folder button");
  await delay(1600);
  const folderStable = await wc.executeJavaScript(`(() => {
    const btn = document.querySelector(".xvt-library-folder");
    return !!(btn && btn.dataset.xvtSmokeId === "keep" && btn.isConnected);
  })()`);
  assert(folderStable, "library folder buttons stayed in place");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const lib = document.getElementById("xvt-library");
    if (!lib || lib.hidden) return false;
    const count = (lib.querySelector(".xvt-library-count") || {}).textContent || "";
    const cards = [...lib.querySelectorAll(".xvt-library-card")].map((n) => n.getAttribute("data-xvt-library-key"));
    return count === "2 items" && cards.includes("b:444") && cards.includes("b:555");
  })()`), 8000, "library all includes X Bookmarks");
  await wc.executeJavaScript(`document.querySelector('.xvt-library-filter[data-filter="videos"]').click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const cards = [...document.querySelectorAll("#xvt-library .xvt-library-card")].map((n) => n.getAttribute("data-xvt-library-key"));
    return cards.length === 1 && cards[0] === "b:444";
  })()`), 4000, "library videos includes bookmarked videos");
  await wc.executeJavaScript(`document.querySelector('.xvt-library-filter[data-filter="posts"]').click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const cards = [...document.querySelectorAll("#xvt-library .xvt-library-card")].map((n) => n.getAttribute("data-xvt-library-key"));
    return cards.length === 1 && cards[0] === "b:555";
  })()`), 4000, "library posts includes bookmarked posts");
  await wc.executeJavaScript(`document.querySelector('.xvt-library-filter[data-filter="bookmarks"]').click()`);
  await waitFor(() => wc.executeJavaScript(`document.querySelectorAll("#xvt-library .xvt-library-card").length === 2`), 4000, "library X Bookmarks tab");
  await wc.executeJavaScript(`document.querySelector('.xvt-library-filter[data-filter="all"]').click()`);
  await wc.executeJavaScript(`document.querySelector(".xvt-library-back").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-library").hidden === true`), 4000, "library close");

  await wc.executeJavaScript(`([...document.querySelectorAll(".xvt-mode-btn")].find((n) => n.textContent === "Read") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const bar = document.getElementById("xvt-watch-length");
    return !!(bar && (bar.hidden || bar.getClientRects().length === 0));
  })()`), 4000, "length filter hidden in Read");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const body = [...document.querySelectorAll(".xvt-read-article .xvt-read-body")].map((n) => n.textContent).join("\\n");
    const link = [...document.querySelectorAll(".xvt-read-article .xvt-read-body a.xvt-text-link")].find((n) => (n.getAttribute("href") || "").indexOf("usemorphx.com") !== -1);
    return body.includes("https://usemorphx.com") && !body.includes("https://\\n") && body.includes("reader + in-app replies") && body.includes("• Watch: clean video stage") && body.includes("Built for people who actually live on X.") && link && link.getAttribute("href") === "https://usemorphx.com" && link.textContent === "https://usemorphx.com";
  })()`), 8000, "read list shows full long post");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const card = document.querySelector('.xvt-read-article[data-xvt-read-id="666"]');
    if (!card) return false;
    const labels = [...card.querySelectorAll(".xvt-read-foot button, .xvt-read-foot a")].map((n) => (n.textContent || "").trim());
    return labels.some((t) => t === "Like" || t.indexOf("Like") === 0) && labels.some((t) => t === "Repost" || t.indexOf("Repost") === 0) && labels.includes("Reply") && labels.includes("View replies");
  })()`), 4000, "read card shows Like Repost Reply");
  await wc.executeJavaScript(`document.querySelector('.xvt-read-article[data-xvt-read-id="666"] .xvt-read-like').click()`);
  await delay(250);
  const likeDidNotOpen = await wc.executeJavaScript(`!document.querySelector(".xvt-read-detail-post")`);
  assert(likeDidNotOpen, "read Like click stayed on the list");
  await waitFor(() => wc.executeJavaScript(`[...document.querySelectorAll(".xvt-read-article .xvt-plugin-action")].some((n) => (n.textContent || "").includes("Save PDF"))`), 4000, "Save PDF plugin button");
  await wc.executeJavaScript(`([...document.querySelectorAll(".xvt-read-article .xvt-plugin-action")].find((n) => (n.textContent || "").includes("Save PDF")) || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const toast = document.getElementById("xvt-toast");
    return !!(toast && toast.hidden === false && /Saved .+\.pdf/.test(toast.textContent || ""));
  })()`), 12000, "Save PDF toast");
  const pdfDir = require("path").join(require("electron").app.getPath("downloads"), "MorphX PDFs");
  await waitFor(() => {
    try {
      return require("fs").readdirSync(pdfDir).some((name) => /\.pdf$/i.test(name));
    } catch {
      return false;
    }
  }, 8000, "Save PDF file");
  await wc.executeJavaScript(`document.querySelector('.xvt-read-article[data-xvt-read-id="666"]').click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const detail = document.querySelector(".xvt-read-detail-post .xvt-read-body");
    const text = detail ? detail.textContent : "";
    const link = detail && detail.querySelector("a.xvt-text-link");
    return text.includes("(https://usemorphx.com)") && text.includes("reader + in-app replies") && text.includes("Built for people who actually live on X.") && !/https:\\/\\/\\s*\\n/.test(text) && link && link.getAttribute("href") === "https://usemorphx.com" && link.textContent === "https://usemorphx.com";
  })()`), 8000, "read detail shows full long post");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const detail = document.querySelector(".xvt-read-detail-post");
    const box = document.querySelector(".xvt-read-reply-box");
    const labels = detail ? [...detail.querySelectorAll(".xvt-read-foot button")].map((n) => (n.textContent || "").trim()) : [];
    return !!(detail && box && box.querySelector(".xvt-read-reply-input") && labels.some((t) => t.indexOf("Like") === 0) && labels.some((t) => t.indexOf("Repost") === 0) && labels.includes("Reply"));
  })()`), 4000, "read detail shows Like Repost Reply composer");
  await wc.executeJavaScript(`([...document.querySelectorAll("button, a")].find((n) => n.textContent === "Back to Read") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`!document.querySelector(".xvt-read-detail-post")`), 4000, "back to read list");
  await wc.executeJavaScript(`([...document.querySelectorAll(".xvt-mode-btn")].find((n) => n.textContent === "Watch") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`document.querySelectorAll(".xvt-card").length >= 1`), 4000, "watch mode after read");
  await waitFor(() => wc.executeJavaScript(`(() => {
    const bar = document.getElementById("xvt-watch-length");
    return !!(bar && !bar.hidden && bar.getClientRects().length);
  })()`), 4000, "length filter returns in Watch");
  await wc.executeJavaScript(`([...document.querySelectorAll(".xvt-watch-length-btn")].find((n) => n.textContent === "Short <2m") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`(() => {
    const active = (document.querySelector(".xvt-watch-length-btn.xvt-on") || {}).textContent;
    const durations = [...document.querySelectorAll(".xvt-card .xvt-duration")].filter((n) => !n.hidden).map((n) => n.textContent.trim());
    return active === "Short <2m" && durations.length >= 1 && durations.every((text) => {
      const parts = text.split(":").map(Number);
      const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      return Number.isFinite(seconds) && seconds < 120;
    });
  })()`), 4000, "short length filter keeps clips under 2 minutes");
  await wc.executeJavaScript(`([...document.querySelectorAll(".xvt-watch-length-btn")].find((n) => n.textContent === "All") || { click() {} }).click()`);
  await waitFor(() => wc.executeJavaScript(`(document.querySelector(".xvt-watch-length-btn.xvt-on") || {}).textContent === "All"`), 4000, "length filter reset to All");

  await delay(700);
  await keyAltV(wc);
  await waitFor(() => hiddenOverlay(wc), 4000, "toggle off before reload");
  await delay(700);
  await wc.reload();
  await waitFor(() => hiddenOverlay(wc), 10000, "video mode stayed off after reload");
  await delay(500);
  await keyAltV(wc);
  await waitFor(() => visibleOverlay(wc), 4000, "toggle back on");

  const before = global.__xvtOpenedExternal.length;
  await wc.executeJavaScript(`location.assign("https://github.com/stevel4857/x-video-tube")`);
  await delay(400);
  assert(wc.getURL().includes("x.com"), "github navigation stayed in the app, url " + wc.getURL());
  assert(global.__xvtOpenedExternal.slice(before).some((url) => url.includes("github.com")), "github opened externally");

  await wc.executeJavaScript(`(() => {
    const a = document.createElement("a");
    a.href = "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01";
    a.target = "_blank";
    document.body.append(a);
    a.click();
  })()`);
  await delay(300);
  assert(global.__xvtOpenedExternal.some((url) => url.includes("buy.stripe.com")), "stripe tip link opened externally");

  Menu.getApplicationMenu().getMenuItemById("tip-jar").click();
  await delay(200);
  assert(global.__xvtOpenedExternal.filter((url) => url.includes("buy.stripe.com")).length >= 2, "tip jar menu");

  const title = win.getTitle();
  assert(title === "X Video Tube", "window title " + title);
  const bg = await wc.executeJavaScript("getComputedStyle(document.documentElement).backgroundColor");
  console.log("page background:", bg);
}

async function openHelpFromMenu(wc) {
  await wc.executeJavaScript(`document.querySelector(".xvt-menu-btn").click()`);
  await waitFor(() => wc.executeJavaScript(`document.getElementById("xvt-app-menu") && document.getElementById("xvt-app-menu").hidden === false`), 4000, "app menu");
  await wc.executeJavaScript(`([...document.querySelectorAll("#xvt-app-menu .xvt-menu-item")].find((n) => (n.textContent || "").indexOf("Help") !== -1) || { click() {} }).click()`);
}

function lastInjection(url) {
  const rows = (global.__xvtInjections || []).filter((row) => row.url === url && (row.result === "extension" || row.result === "fallback"));
  return rows.length ? rows[rows.length - 1].result : "none";
}

function visibleOverlay(wc) {
  return wc.executeJavaScript(`(() => {
    const o = document.getElementById("xvt-overlay");
    const f = document.getElementById("xvt-fab");
    return !!(o && o.classList.contains("xvt-visible") && f && !f.classList.contains("xvt-visible"));
  })()`);
}

function hiddenOverlay(wc) {
  return wc.executeJavaScript(`(() => {
    const o = document.getElementById("xvt-overlay");
    const f = document.getElementById("xvt-fab");
    return !!(o && !o.classList.contains("xvt-visible") && f && f.classList.contains("xvt-visible"));
  })()`);
}

function keyAltV(wc) {
  return key(wc, { key: "v", code: "KeyV", altKey: true, bubbles: true, cancelable: true });
}

function key(wc, init) {
  return wc.executeJavaScript(`window.dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify(init)})); true`);
}

async function waitFor(fn, ms, label) {
  const start = Date.now();
  let last = false;
  while (Date.now() - start < ms) {
    try { last = await fn(); } catch (err) { last = false; }
    if (last) return;
    await delay(150);
  }
  throw new Error("Timed out waiting for " + label);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert(value, label) {
  if (!value) throw new Error("Assertion failed: " + label);
}

module.exports = { install };

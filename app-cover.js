// Runs at document start, before x.com paints. A full navigation (My Channel,
// Home, Bookmarks, a topic, a post) replaces the document, so the grid is gone
// and X's own page would show until content.js runs. This hides that page
// with the same dark background as the grid. It does nothing on login,
// messages, or settings, and nothing when Video Mode was turned off.
(function () {
  if (window.__xvtAppCoverInstalled) return;
  window.__xvtAppCoverInstalled = true;

  var STYLE_ID = "xvt-app-cover-style";
  var COVER_CSS = [
    "html.xvt-app-cover, html.xvt-app-cover body { background:#0f0f0f !important; }",
    "html.xvt-app-cover:not(.xvt-overlay-on):not(.xvt-theater):not([data-xvt-grid-live=\"1\"]):not([data-xvt-watch-live=\"1\"]) body { visibility:hidden !important; }"
  ].join("");

  function hostOk() {
    var host = "";
    try { host = String(location.hostname || "").toLowerCase().replace(/\.$/, ""); } catch (e) { host = ""; }
    return host === "x.com" || host === "twitter.com";
  }

  function normalizePath(path) {
    var value = String(path || "").split("?")[0].split("#")[0];
    try { value = decodeURIComponent(value); } catch (e) { /* keep raw */ }
    value = value.toLowerCase();
    if (value.length > 1 && value.charAt(value.length - 1) === "/") value = value.slice(0, -1);
    return value;
  }

  // Same pages content.js refuses to cover, plus the desktop login paths.
  function skipPath(path) {
    var p = normalizePath(path);
    if (/^\/(messages|settings|i\/chat|i\/premium|compose|login|logout|signup|account|i\/flow|jobs|tos|privacy)/.test(p)) return true;
    if (p === "/oauth" || p.indexOf("/oauth/") === 0) return true;
    if (p === "/i/oauth" || p.indexOf("/i/oauth/") === 0) return true;
    return false;
  }

  function statusId(path) {
    var m = String(path || "").match(/(?:^|\/)status(?:es)?\/(\d+)(?:\/|$)/);
    return m ? m[1] : "";
  }

  function storageGet(area, key) {
    try { return area.getItem(key); } catch (e) { return null; }
  }

  function nativePostFresh(record, id) {
    if (!record || !id || String(record.id) !== String(id)) return false;
    var at = Number(record.at);
    if (!isFinite(at) || at <= 0) return false;
    var age = Date.now() - at;
    return age >= 0 && age <= 120000;
  }

  function nativePostBypass() {
    var search = "";
    try { search = location.search || ""; } catch (e) { search = ""; }
    if (/(?:^|[?&])xvt=theater(?:&|$)/.test(search)) return false;
    try { if (window.name === "xvt-open-on-x" || window.name === "xvt-bookmarks-capture" || window.name === "xvt-timeline-capture") return true; } catch (e0) { /* ignore */ }
    try { if (window.top && window !== window.top) return true; } catch (e1) { return true; }
    if (/(?:^|[?&])xvt=native(?:&|$)/.test(search)) return true;
    var id = statusId(location.pathname);
    if (!id) return false;
    var raw = storageGet(sessionStorage, "xvt:nativePost") || storageGet(localStorage, "xvt:nativePost");
    if (!raw) return false;
    try { return nativePostFresh(JSON.parse(raw), id); } catch (e2) { return false; }
  }

  function wantCover() {
    if (!hostOk() || skipPath(location.pathname)) return false;
    if (nativePostBypass()) return false;
    if (storageGet(localStorage, "xvtEnabled") === "0") return false;
    if (storageGet(sessionStorage, "xvt:coverNext") === "1") return true;
    if (storageGet(localStorage, "xvtCover") === "1") return true;
    try { if (window.__xvtDesktopCover === true) return true; } catch (e) { /* ignore */ }
    var search = "";
    try { search = location.search || ""; } catch (e2) { search = ""; }
    if (/(?:^|[?&])xvt=theater(?:&|$)/.test(search)) return true;
    var raw = storageGet(sessionStorage, "xvt:pendingTheater");
    if (!raw) return false;
    try {
      var pending = JSON.parse(raw);
      var id = statusId(location.pathname);
      return !!(pending && id && String(pending.id) === id);
    } catch (e3) {
      return false;
    }
  }

  var observer = null;

  function ensureStyle(root) {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = COVER_CSS;
    (document.head || root).appendChild(style);
  }

  function ensureObserver(root) {
    if (observer || typeof MutationObserver !== "function") return;
    observer = new MutationObserver(function () {
      var html = document.documentElement;
      if (!html || html.dataset.xvtCoverOff === "1") return;
      if (html.dataset.xvtGridLive === "1" && !html.classList.contains("xvt-overlay-on")) {
        html.classList.add("xvt-overlay-on");
      }
      if (html.dataset.xvtWatchLive === "1") {
        if (!html.classList.contains("xvt-theater")) html.classList.add("xvt-theater");
        if (!html.classList.contains("xvt-theater-active")) html.classList.add("xvt-theater-active");
      }
      if (!wantCover()) return;
      if (!html.classList.contains("xvt-app-cover")) html.classList.add("xvt-app-cover");
      ensureStyle(html);
    });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  function arm() {
    var root = document.documentElement;
    if (!root || !wantCover()) return false;
    delete root.dataset.xvtCoverOff;
    ensureStyle(root);
    root.classList.add("xvt-app-cover");
    ensureObserver(root);
    return true;
  }

  function release() {
    var root = document.documentElement;
    if (root) {
      root.dataset.xvtCoverOff = "1";
      root.classList.remove("xvt-app-cover");
    }
    var style = document.getElementById(STYLE_ID);
    if (style && style.parentNode) style.parentNode.removeChild(style);
  }

  window.__xvtArmAppCover = arm;
  window.__xvtReleaseAppCover = release;

  function boot() {
    if (!hostOk()) return;
    if (document.documentElement) {
      arm();
      return;
    }
    if (typeof MutationObserver !== "function") return;
    var wait = new MutationObserver(function () {
      if (!document.documentElement) return;
      wait.disconnect();
      arm();
    });
    wait.observe(document, { childList: true, subtree: true });
  }

  boot();
})();

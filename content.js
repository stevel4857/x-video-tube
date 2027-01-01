/*
 * X Video Tube - content script for x.com / twitter.com
 *
 * Approach (React-safe and CSP-safe):
 *  - We never move, clone or re-parent X's own DOM nodes, and we never hide
 *    X's virtualized timeline cells. X keeps rendering and loading underneath.
 *  - While Video Mode is on, a YouTube-style overlay (#xvt-overlay) covers the
 *    page. A MutationObserver watches X's <article data-testid="tweet"> nodes
 *    and copies (as plain data) the details of every post that contains a video.
 *  - Clicking a card opens Theater Mode, which uses X's OWN native post/player:
 *      * if that post is still in X's DOM, we stage that player in place. The
 *        feed is not jumped to the top — that scroll recycles lower posts;
 *      * if X has recycled it out of the DOM, we open the post's permalink
 *        (/handle/status/id) and enter Theater Mode there.
 *  - "Back to Video Grid" returns straight to the feed Watch Stage was opened
 *    from, including after Autoplay or Next/Prev moved through other posts.
 */
(() => {
  "use strict";

  if (window.__xvtLoaded) return;
  window.__xvtLoaded = true;

  // ---------------------------------------------------------------- state
  const STORE_DEFAULTS = { xvtEnabled: true };
  const TIP_URL = "https://buy.stripe.com/00w28s08j8nZ4jv2mTaIM01";
  const SS_PENDING = "xvt:pendingTheater";   // { id, url, from }
  const SS_RETURN = "xvt:theaterReturn";     // { id, url, from }
  const SS_RESTORE = "xvt:restoreGrid";      // JSON array of items
  const MAX_ITEMS = 400;

  let enabled = true;          // user preference (persisted)
  let items = new Map();       // id -> item data, insertion order = feed order
  let renderedIds = new Set(); // ids currently drawn as cards
  let mode = "grid";           // "grid" | "theater"
  let viewMode = "watch";      // "watch" | "read" | "mosaic" — session choice, default Watch
  let channelReadHandle = "";
  let channelCaptureFailed = false;
  let watchLengthFilter = "all"; // Watch length filter, always starts on All
  let theaterId = null;
  let theaterFrom = null;      // URL of the feed the theater was opened from
  let lastPath = location.pathname + location.search;
  let harvesting = false;     // a background scroll loop is running
  let mosaicHarvestTimedOut = false;
  let harvestRun = 0;         // bumped to cancel a running loop
  let harvestPill, harvestText, topicChips = [];
  let autoFillTimer = null;
  let scanQueued = false;
  let renderQueued = false;

  // ---------------------------------------------------------------- utils
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c) node.append(c);
    return node;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(paths, viewBox = "0 0 24 24") {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", viewBox);
    s.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", d);
      s.append(p);
    }
    return s;
  }
  const iconPlay = () => svg(["M8 5v14l11-7z"]);
  const iconHeart = () => svg(["M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"]);
  const iconReply = () => svg(["M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067C5.275 17.94 1.751 14.37 1.751 10zm8.005-6c-3.317 0-6.005 2.69-6.005 6 0 3.37 2.77 6.08 6.138 6.01l.351-.01h1.761v2.3l5.087-2.81c1.951-1.08 3.163-3.13 3.163-5.36 0-3.39-2.744-6.13-6.129-6.13H9.756z"]);
  const iconComment = () => svg(["M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18z"]);
  const iconSearch = () => svg(["M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"]);
  const iconFolder = () => svg(["M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"]);
  const iconBookmark = () => svg(["M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z"]);
  const iconLink = () => svg(["M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"]);
  const iconMoon = () => svg(["M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"]);

  function svgNode(tag, attrs, kids) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
    for (const child of kids || []) if (child) node.append(child);
    return node;
  }

  let logoSeq = 0;
  function logoMark() {
    const id = "xvt-logo-cut-" + (++logoSeq);
    const xPath = "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z";
    return svgNode("svg", { viewBox: "0 0 512 512", class: "xvt-logo-mark", "aria-hidden": "true" }, [
      svgNode("defs", {}, [
        svgNode("mask", { id, maskUnits: "userSpaceOnUse", x: "0", y: "0", width: "512", height: "512" }, [
          svgNode("rect", { width: "512", height: "512", fill: "#fff" }),
          svgNode("circle", { cx: "392", cy: "392", r: "80", fill: "#000" })
        ])
      ]),
      svgNode("rect", { width: "512", height: "512", rx: "112", fill: "#000" }),
      svgNode("g", { mask: "url(#" + id + ")" }, [
        svgNode("g", { transform: "translate(87.20 87.20) scale(13.4000)" }, [
          svgNode("path", { fill: "#fff", d: xPath })
        ])
      ]),
      svgNode("circle", { cx: "392", cy: "392", r: "62", fill: "#fff" }),
      svgNode("path", { d: "M372 362 L372 422 L424 392 Z", fill: "#000", stroke: "#000", "stroke-width": "4", "stroke-linejoin": "round" })
    ]);
  }

  // Pure helpers shared with unit tests. Browser sync storage is optional.
  // Desktop and Android only provide local storage, so this block never calls it.
  /* XVT_FEATURES_START */
  function normalizeCategoryName(name) {
    return String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, 40);
  }

  function snapshotVideo(video) {
    if (!video || typeof video !== "object") return null;
    const id = String(video.id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const clip = (value, max) => String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
    return {
      id,
      url: clip(video.url, 300),
      handle: clip(video.handle, 40),
      name: clip(video.name, 80),
      caption: clip(video.caption, 280),
      poster: String(video.poster || "").trim().slice(0, 500),
      avatar: String(video.avatar || "").trim().slice(0, 500),
      duration: clip(video.duration, 16),
      timeText: clip(video.timeText, 40)
    };
  }

  function mergeSnapshot(prev, next) {
    const fresh = snapshotVideo(next);
    if (!fresh) return snapshotVideo(prev);
    const old = snapshotVideo(prev) || {};
    const out = Object.assign({}, fresh);
    for (const key of Object.keys(out)) {
      if (!out[key] && old[key]) out[key] = old[key];
    }
    return out;
  }

  function emptyLibrary() {
    return { categories: [], items: {}, updatedAt: 0 };
  }

  function normalizeLibrary(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const categories = [];
    const seen = new Set();
    const list = Array.isArray(src.categories) ? src.categories : [];
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const id = String(c.id || "").trim();
      const name = normalizeCategoryName(c.name);
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !name || seen.has(id)) continue;
      if (categories.length >= 50) break;
      seen.add(id);
      categories.push({ id, name, createdAt: Number(c.createdAt) || 0 });
    }
    const ids = new Set(categories.map((c) => c.id));
    const items = {};
    const srcItems = src.items && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
    for (const key of Object.keys(srcItems).slice(0, 400)) {
      const row = srcItems[key];
      if (!row || typeof row !== "object") continue;
      const video = snapshotVideo(row.video || row);
      if (!video) continue;
      const categoryIds = [];
      const rawIds = Array.isArray(row.categoryIds) ? row.categoryIds : [];
      for (const cid of rawIds) {
        const id = String(cid || "");
        if (ids.has(id) && categoryIds.indexOf(id) === -1) categoryIds.push(id);
      }
      if (!categoryIds.length) continue;
      items[video.id] = { video, categoryIds };
    }
    return { categories, items, updatedAt: Number(src.updatedAt) || 0 };
  }

  function createCategory(lib, name, id, now) {
    const base = normalizeLibrary(lib);
    const clean = normalizeCategoryName(name);
    if (!clean) return { library: base, category: null, error: "Enter a category name." };
    if (base.categories.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      return { library: base, category: null, error: "A category with that name already exists." };
    }
    if (base.categories.length >= 50) return { library: base, category: null, error: "You can save up to 50 categories." };
    const catId = String(id || "").trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(catId)) return { library: base, category: null, error: "Missing category id." };
    const category = { id: catId, name: clean, createdAt: now || 0 };
    return {
      library: { categories: base.categories.concat(category), items: base.items, updatedAt: now || 0 },
      category,
      error: null
    };
  }

  function renameCategory(lib, id, name, now) {
    const base = normalizeLibrary(lib);
    const clean = normalizeCategoryName(name);
    if (!clean) return { library: base, error: "Enter a category name." };
    if (!base.categories.some((c) => c.id === id)) return { library: base, error: "That category is gone." };
    if (base.categories.some((c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase())) {
      return { library: base, error: "A category with that name already exists." };
    }
    const categories = base.categories.map((c) => c.id === id ? { id: c.id, name: clean, createdAt: c.createdAt } : c);
    return { library: { categories, items: base.items, updatedAt: now || 0 }, error: null };
  }

  function deleteCategory(lib, id, now) {
    const base = normalizeLibrary(lib);
    const categories = base.categories.filter((c) => c.id !== id);
    const items = {};
    for (const vid of Object.keys(base.items)) {
      const row = base.items[vid];
      const categoryIds = row.categoryIds.filter((cid) => cid !== id);
      if (categoryIds.length) items[vid] = { video: row.video, categoryIds };
    }
    return { library: { categories, items, updatedAt: now || 0 }, error: null };
  }

  function categoryIdsForVideo(lib, videoId) {
    const base = normalizeLibrary(lib);
    const row = base.items[String(videoId || "")];
    return row ? row.categoryIds.slice() : [];
  }

  function toggleVideoInCategory(lib, video, categoryId, now) {
    const base = normalizeLibrary(lib);
    if (!base.categories.some((c) => c.id === categoryId)) {
      return { library: base, saved: false, error: "That category is gone." };
    }
    const snap = snapshotVideo(video);
    if (!snap) return { library: base, saved: false, error: "This video can't be saved yet." };
    const current = base.items[snap.id];
    const has = !!(current && current.categoryIds.indexOf(categoryId) !== -1);
    const categoryIds = current ? current.categoryIds.filter((cid) => cid !== categoryId) : [];
    if (!has) categoryIds.push(categoryId);
    const items = Object.assign({}, base.items);
    if (!categoryIds.length) delete items[snap.id];
    else items[snap.id] = { video: mergeSnapshot(current && current.video, snap), categoryIds };
    return {
      library: { categories: base.categories, items, updatedAt: now || 0 },
      saved: !has,
      error: null
    };
  }

  function videosForFilter(lib, categoryId) {
    const base = normalizeLibrary(lib);
    const rows = Object.keys(base.items).map((key) => base.items[key]);
    if (categoryId === "*") return rows.map((row) => row.video);
    return rows.filter((row) => row.categoryIds.indexOf(categoryId) !== -1).map((row) => row.video);
  }

  function exportLibrary(lib, exportedAt) {
    const base = normalizeLibrary(lib);
    return JSON.stringify({
      kind: "xvt-saved-categories",
      version: 1,
      exportedAt: exportedAt || "",
      categories: base.categories,
      items: base.items
    }, null, 2);
  }

  function allocCategoryId(categories, preferred) {
    if (!categories.some((c) => c.id === preferred)) return preferred;
    let n = 2;
    while (categories.some((c) => c.id === preferred + "-" + n)) n++;
    return preferred + "-" + n;
  }

  function importLibrary(current, raw, now) {
    const base = normalizeLibrary(current);
    let parsed = raw;
    if (typeof raw === "string") {
      try { parsed = JSON.parse(raw); }
      catch { return { library: base, error: "That file isn't valid JSON.", addedCategories: 0, addedVideos: 0 }; }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { library: base, error: "That file isn't a saved-categories backup.", addedCategories: 0, addedVideos: 0 };
    }
    const looksLike = parsed.kind === "xvt-saved-categories" || Array.isArray(parsed.categories);
    if (!looksLike || (parsed.kind && parsed.kind !== "xvt-saved-categories")) {
      return { library: base, error: "That file isn't a saved-categories backup.", addedCategories: 0, addedVideos: 0 };
    }
    const incoming = normalizeLibrary(parsed);
    const categories = base.categories.slice();
    const nameToId = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    const idMap = new Map();
    let addedCategories = 0;
    for (const cat of incoming.categories) {
      const existing = nameToId.get(cat.name.toLowerCase());
      if (existing) { idMap.set(cat.id, existing); continue; }
      if (categories.length >= 50) break;
      const id = allocCategoryId(categories, cat.id);
      categories.push({ id, name: cat.name, createdAt: cat.createdAt });
      nameToId.set(cat.name.toLowerCase(), id);
      idMap.set(cat.id, id);
      addedCategories++;
    }
    const items = Object.assign({}, base.items);
    let addedVideos = 0;
    for (const key of Object.keys(incoming.items)) {
      const row = incoming.items[key];
      const categoryIds = [];
      for (const cid of row.categoryIds) {
        const mapped = idMap.get(cid);
        if (mapped && categoryIds.indexOf(mapped) === -1) categoryIds.push(mapped);
      }
      if (!categoryIds.length) continue;
      const prev = items[row.video.id];
      if (!prev) addedVideos++;
      const union = prev ? prev.categoryIds.slice() : [];
      for (const cid of categoryIds) if (union.indexOf(cid) === -1) union.push(cid);
      items[row.video.id] = { video: mergeSnapshot(prev && prev.video, row.video), categoryIds: union };
    }
    return {
      library: normalizeLibrary({ categories, items, updatedAt: now || 0 }),
      error: null,
      addedCategories,
      addedVideos
    };
  }

  function jsonBytes(value) {
    const json = JSON.stringify(value);
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(json).length;
    return json.length;
  }

  function storageWritePlan(lib, env) {
    const bytes = jsonBytes(normalizeLibrary(lib));
    const syncAvailable = !!(env && env.syncAvailable);
    if (!syncAvailable) return { area: "local", mirrorLocal: true, bytes, reason: "sync-unavailable" };
    if (bytes > 7500) return { area: "local", mirrorLocal: true, bytes, reason: "quota" };
    return { area: "sync", mirrorLocal: true, bytes, reason: "ok" };
  }

  function storageFailurePlan(plan, errorMessage) {
    if (plan && plan.area === "sync" && errorMessage) return { area: "local", reason: "quota", error: String(errorMessage) };
    return { area: plan ? plan.area : "local", reason: plan ? plan.reason : "sync-unavailable", error: "" };
  }

  function libraryScore(lib) {
    return lib.categories.length + Object.keys(lib.items).length;
  }

  function pickNewerLibrary(a, b) {
    const left = normalizeLibrary(a);
    const right = normalizeLibrary(b);
    if ((right.updatedAt || 0) !== (left.updatedAt || 0)) {
      return (right.updatedAt || 0) > (left.updatedAt || 0) ? right : left;
    }
    return libraryScore(right) > libraryScore(left) ? right : left;
  }

  function homeClickPlan(state) {
    let pathname = "/";
    try {
      pathname = new URL(String(state && state.path ? state.path : "/"), "https://x.com").pathname;
    } catch { pathname = "/"; }
    if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
    const onHome = pathname === "/home" || pathname === "/";
    const onStatus = /\/status(?:es)?\/\d+/.test(pathname);
    return {
      exitTheater: !!(state && state.mode === "theater"),
      clearSearch: true,
      clearCategory: true,
      navigateHome: !onHome || onStatus,
      url: "https://x.com/home"
    };
  }

  function likeControlPlan(state) {
    if (state && state.hasUnlike) return { action: "click", testid: "unlike", liked: true, available: true };
    if (state && state.hasLike) return { action: "click", testid: "like", liked: false, available: true };
    return { action: "missing", testid: null, liked: false, available: false };
  }

  function likeButtonView(liked, available) {
    const on = !!liked && !!available;
    return {
      liked: on,
      available: !!available,
      pressed: on,
      label: on ? "Liked" : "Like",
      ariaLabel: on ? "Unlike" : "Like",
      heart: on ? "#f91880" : "currentColor"
    };
  }

  function toggleLikeView(state) {
    const plan = likeControlPlan(state);
    if (!plan.available) return likeButtonView(false, false);
    return likeButtonView(!plan.liked, true);
  }

  function bookmarkControlPlan(state) {
    if (state && state.bookmarked === true) return { action: "graphql", testid: "removeBookmark", bookmarked: true, available: true };
    if (state && state.bookmarked === false) return { action: "graphql", testid: "bookmark", bookmarked: false, available: true };
    if (state && state.hasRemove) return { action: "click", testid: "removeBookmark", bookmarked: true, available: true };
    if (state && state.hasBookmark) return { action: "click", testid: "bookmark", bookmarked: false, available: true };
    return { action: "missing", testid: null, bookmarked: false, available: false };
  }

  function bookmarkButtonView(bookmarked, available) {
    const on = !!bookmarked && !!available;
    return {
      bookmarked: on,
      available: !!available,
      pressed: on,
      label: on ? "Bookmarked on X" : "Bookmark on X"
    };
  }

  function toggleBookmarkView(state) {
    const plan = bookmarkControlPlan(state);
    if (!plan.available) return bookmarkButtonView(false, false);
    return bookmarkButtonView(!plan.bookmarked, true);
  }

  // Play All is its own pass through a list. Advance stays on even when the
  // saved Autoplay preference is off, until that toggle is turned off mid-list.
  function shuffleList(list, seed) {
    const out = list.slice();
    let s = (Number(seed) >>> 0) || 1;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function playAllPlan(videos, opts) {
    const clean = [];
    const seen = new Set();
    for (const video of videos || []) {
      if (!video || video.id == null || video.unavailable) continue;
      const id = String(video.id).trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      clean.push({
        id,
        url: String(video.url || ""),
        handle: String(video.handle || ""),
        name: String(video.name || ""),
        caption: String(video.caption || video.text || "")
      });
    }
    const shuffled = !!(opts && opts.shuffle);
    const queue = shuffled ? shuffleList(clean, opts && opts.seed) : clean;
    return { queue, index: queue.length ? 0 : -1, playAll: queue.length > 0, shuffle: shuffled };
  }

  function advanceEnabled(state) {
    if (state && state.playAll) return state.advance !== false;
    return !!(state && state.autoplay);
  }

  function queueStepPlan(state) {
    const ids = Array.isArray(state && state.ids) ? state.ids.map(String) : [];
    const bad = new Set(((state && state.unavailable) || []).map(String));
    const delta = state && state.delta === -1 ? -1 : 1;
    const index = state && typeof state.index === "number" ? state.index : -1;
    const manual = !!(state && state.manual);
    if (!manual && !advanceEnabled(state)) return { action: "stay", index };
    let i = index + delta;
    while (i >= 0 && i < ids.length) {
      if (!bad.has(ids[i])) return { action: "go", index: i };
      i += delta;
    }
    return { action: "stop", index };
  }

  function positionLabel(index, length) {
    if (!(length > 1) || typeof index !== "number" || index < 0 || index >= length) return "";
    return (index + 1) + " of " + length;
  }

  function postLooksUnavailable(text) {
    const t = String(text || "").toLowerCase().replace(/[’‘]/g, "'");
    if (!t) return false;
    return t.includes("this post is unavailable")
      || t.includes("this post was deleted")
      || t.includes("doesn't exist")
      || t.includes("does not exist")
      || t.includes("account is suspended")
      || t.includes("this page doesn't exist");
  }

  const SLEEP_CHOICES = ["off", "15", "30", "45", "60", "end"];

  function sleepChoicePlan(choice) {
    const value = String(choice == null ? "off" : choice);
    return SLEEP_CHOICES.indexOf(value) === -1 ? "off" : value;
  }

  function formatSleepClock(ms) {
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function sleepButtonView(state) {
    const active = !!(state && state.active);
    const choice = sleepChoicePlan(state && state.running);
    if (!active || choice === "off") {
      return { active: false, label: "", title: "Sleep timer", pressed: false, fired: false };
    }
    if (choice === "end") {
      return { active: true, label: "End", title: "Sleep timer, end of this video", pressed: true, fired: false };
    }
    const left = Math.max(0, (state.deadline || 0) - (state.now || 0));
    const clock = formatSleepClock(left);
    return {
      active: true,
      label: clock,
      title: "Sleep timer, " + clock + " left",
      pressed: true,
      fired: left <= 0
    };
  }

  function sleepShouldStartFade(state) {
    if (!state || !state.active || state.fading) return false;
    if (state.choice === "end") {
      if (state.ended) return true;
      const d = state.duration;
      const t = state.currentTime;
      return Number.isFinite(d) && d > 0 && Number.isFinite(t) && d - t <= 10;
    }
    return typeof state.remainingMs === "number" && state.remainingMs <= 0;
  }

  function sleepFadePlan(state) {
    const from = state && typeof state.fromVolume === "number" ? state.fromVolume : 1;
    const span = state && state.durationMs > 0 ? state.durationMs : 10000;
    const elapsed = Math.max(0, ((state && state.now) || 0) - ((state && state.startedAt) || 0));
    const t = Math.min(1, elapsed / span);
    return { volume: Math.max(0, from * (1 - t)), done: t >= 1, pause: t >= 1, stopPlayback: t >= 1 };
  }

  function sleepHandoffPlan(saved) {
    if (saved && saved.handoff && saved.active) {
      return { resume: true, choice: sleepChoicePlan(saved.choice), deadline: saved.deadline || 0 };
    }
    return { resume: false, choice: null, deadline: 0 };
  }

  const X_FOLDER_COLORS = {
    pink: "#f91880",
    magenta: "#f45bd4",
    purple: "#7856ff",
    orange: "#ff7a00",
    yellow: "#ffd400",
    green: "#00ba7c",
    gray: "#8b98a5",
    grey: "#8b98a5",
    blue: "#1d9bf0",
    lightblue: "#7ec8ff",
    "light blue": "#7ec8ff"
  };

  function namedFolderColor(text) {
    const key = String(text || "").trim().toLowerCase().replace(/[_-]+/g, " ");
    if (!key) return "";
    if (X_FOLDER_COLORS[key]) return X_FOLDER_COLORS[key];
    return X_FOLDER_COLORS[key.replace(/\s+/g, "")] || "";
  }

  function hexFromChannels(red, green, blue) {
    const hex = (n) => {
      const value = Math.max(0, Math.min(255, Math.round(Number(n))));
      return Number.isFinite(value) ? value.toString(16).padStart(2, "0") : "";
    };
    const r = hex(red);
    const g = hex(green);
    const b = hex(blue);
    return r && g && b ? "#" + r + g + b : "";
  }

  function colorFromAny(value, depth) {
    if (value == null || depth > 6) return "";
    if (typeof value === "string") {
      const text = value.trim();
      if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) {
        if (text.length === 4) return "#" + text[1] + text[1] + text[2] + text[2] + text[3] + text[3];
        return text;
      }
      return namedFolderColor(text);
    }
    if (typeof value !== "object") return "";
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = colorFromAny(item, depth + 1);
        if (found) return found;
      }
      return "";
    }
    const rgb = value.rgb && typeof value.rgb === "object" ? value.rgb : value;
    if (rgb.red != null && rgb.green != null && rgb.blue != null) {
      const hex = hexFromChannels(rgb.red, rgb.green, rgb.blue);
      if (hex) return hex;
    }
    if (rgb.r != null && rgb.g != null && rgb.b != null) {
      const hex = hexFromChannels(rgb.r, rgb.g, rgb.b);
      if (hex) return hex;
    }
    const preferred = ["color", "icon_color", "bookmark_color", "background_color", "media_color", "primary_color", "palette", "color_info", "media"];
    for (const key of preferred) {
      if (value[key] == null) continue;
      const found = colorFromAny(value[key], depth + 1);
      if (found) return found;
    }
    return "";
  }

  function folderColor(raw) {
    return colorFromAny(raw, 0);
  }

  // All Bookmarks and folder chips share one style. New folder stays plain.
  function folderChipMark(kind) {
    return kind === "folder" || kind === "all" ? "folder" : "";
  }

  function parseBookmarkFolders(items) {
    const folders = [];
    const seen = new Set();
    for (const item of items || []) {
      if (!item || typeof item !== "object") continue;
      const src = item.bookmark_collection && typeof item.bookmark_collection === "object" ? item.bookmark_collection : item;
      const id = String(src.id || item.id || "").trim();
      const name = String(src.name || item.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      folders.push({ id, name, color: folderColor(src) || folderColor(item) });
    }
    return folders;
  }

  function bookmarkSlice(body) {
    const viewer = body && body.data && (body.data.viewer_v2 || body.data.viewer);
    const result = viewer && viewer.user_results && viewer.user_results.result;
    if (!result || typeof result !== "object") return null;
    const slice = result.bookmark_collections_slice || result.bookmark_collections;
    if (slice && typeof slice === "object" && Array.isArray(slice.items)) return slice;
    if (Array.isArray(result.bookmark_collections)) return { items: result.bookmark_collections };
    return null;
  }

  function errorText(body) {
    const errors = body && Array.isArray(body.errors) ? body.errors : [];
    return errors.map((err) => String((err && (err.message || err.code)) || "")).join(" ");
  }

  // Premium is "bookmark folders came back". A missing or rejected call
  // stays on the free Saved categories. An unknown endpoint is logged.
  function xFolderAccessPlan(input) {
    const status = input && input.httpStatus;
    if (status === 404 || status === 422) return { mode: "local", reason: "endpoint", log: true, folders: [] };
    if (status === 401 || status === 403) return { mode: "local", reason: "unavailable", log: false, folders: [] };
    if (typeof status !== "number" || status < 200 || status >= 300) return { mode: "local", reason: "http", log: true, folders: [] };
    const body = input.body;
    if (!body || typeof body !== "object") return { mode: "local", reason: "body", log: true, folders: [] };
    const text = errorText(body);
    const slice = bookmarkSlice(body);
    if (/query not found|unknown operation|validation failed/i.test(text) && !slice) {
      return { mode: "local", reason: "endpoint", log: true, folders: [] };
    }
    if (!slice) {
      const denied = /authori|premium|forbidden|not allowed|denied/i.test(text);
      return { mode: "local", reason: denied ? "unavailable" : "missing", log: !denied, folders: [] };
    }
    return { mode: "x-folders", reason: "ok", log: false, folders: parseBookmarkFolders(slice.items) };
  }

  function unwrapTweet(result) {
    let node = result;
    let withId = null;
    let withVideo = null;
    for (let i = 0; i < 5 && node && typeof node === "object"; i++) {
      if (node.rest_id) {
        withId = node;
        if (tweetMedia(node).some(isVideoMedia)) withVideo = node;
      }
      if (!node.rest_id && node.result && typeof node.result === "object") {
        node = node.result;
        continue;
      }
      if (node.tweet && typeof node.tweet === "object" && node.tweet !== node) {
        node = node.tweet;
        continue;
      }
      break;
    }
    return withVideo || (withId && withId.rest_id ? withId : null);
  }

  function pushMedia(lists, value) {
    if (value && Array.isArray(value.media)) lists.push(value.media);
    else if (Array.isArray(value)) lists.push(value);
  }

  function tweetMedia(tweet) {
    if (!tweet || typeof tweet !== "object") return [];
    const lists = [];
    const legacy = tweet.legacy || {};
    pushMedia(lists, legacy.extended_entities);
    pushMedia(lists, legacy.entities);
    pushMedia(lists, tweet.extended_entities);
    pushMedia(lists, tweet.media_entities2);
    const note = tweet.note_tweet && tweet.note_tweet.note_tweet_results && tweet.note_tweet.note_tweet_results.result;
    if (note && note.entity_set) pushMedia(lists, note.entity_set);
    const videos = [];
    const other = [];
    for (const list of lists) {
      for (const item of list) {
        if (isVideoMedia(item)) videos.push(item);
        else other.push(item);
      }
    }
    return videos.length ? videos : other;
  }

  function isVideoMedia(media) {
    if (!media || typeof media !== "object") return false;
    const type = String(media.type || "");
    if (type === "video" || type === "animated_gif") return true;
    return !!(media.video_info && Array.isArray(media.video_info.variants));
  }

  function formatMediaDuration(ms) {
    const seconds = Math.round(Number(ms) / 1000);
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const min = Math.floor(seconds / 60);
    const sec = seconds % 60;
    return min + ":" + (sec < 10 ? "0" : "") + sec;
  }

  function screenNameOf(tweet) {
    const core = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = core && core.legacy;
    const nested = core && core.core;
    const user = tweet && tweet.user;
    const name = (legacy && legacy.screen_name) || (nested && nested.screen_name) || (user && (user.screen_name || user.screenName)) || "";
    return String(name || "").replace(/^@+/, "");
  }

  function displayNameOf(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = user && user.legacy;
    const nested = user && user.core;
    const v11 = tweet && tweet.user;
    // X moved the display name from legacy.name onto user.core.name.
    // Leaving it unread made the card copy the @handle into the name line.
    const raw = (nested && nested.name) || (legacy && legacy.name) || (v11 && v11.name) || "";
    return String(raw).replace(/\s+/g, " ").trim();
  }

  function cardAuthorLines(item) {
    const handle = String(item && item.handle || "").replace(/^@+/, "").trim();
    const name = String(item && item.name || "").replace(/\s+/g, " ").trim().replace(/^@+/, "");
    const time = String(item && item.timeText || "").trim();
    const at = handle ? "@" + handle : "";
    const same = !!(name && handle && name.toLowerCase() === handle.toLowerCase());
    if (name && !same) {
      return { author: name, sub: [at, time].filter(Boolean).join(" · ") };
    }
    return { author: at || name, sub: time };
  }

  function bookmarkButtonLabel(view, folderName) {
    if (view === "folder") {
      const name = String(folderName || "").replace(/\s+/g, " ").trim();
      if (name) return name;
    }
    return "Bookmarks";
  }

  function avatarOf(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    if (!user || typeof user !== "object") return "";
    const modern = user.avatar && user.avatar.image_url;
    const legacy = user.legacy && user.legacy.profile_image_url_https;
    const url = String(modern || legacy || "").trim();
    if (!/^https:\/\//i.test(url)) return "";
    return url.slice(0, 500);
  }

  function snowflakeMs(id) {
    try {
      const n = BigInt(String(id || "0"));
      if (n <= 0n) return 0;
      return Number((n >> 22n) + 1288834974657n);
    } catch {
      return 0;
    }
  }

  function tweetPostedAt(tweet) {
    const legacy = tweet && tweet.legacy;
    const details = tweet && tweet.details;
    const createdMs = Number(details && (details.created_at_ms || details.createdAtMs));
    if (Number.isFinite(createdMs) && createdMs > 0) return createdMs;
    const stamps = [
      legacy && legacy.created_at,
      tweet && tweet.created_at,
      tweet && tweet.createdAt
    ];
    for (let i = 0; i < stamps.length; i++) {
      const parsed = Date.parse(String(stamps[i] || ""));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return snowflakeMs(tweet && (tweet.rest_id || tweet.id_str || tweet.id));
  }

  function languagePrimary(tag) {
    const value = String(tag || "").trim().toLowerCase().replace(/_/g, "-");
    if (!value || value === "und" || value === "zxx" || value === "qme" || value === "qht" || value === "art") return "";
    const primary = value.split("-")[0];
    return /^[a-z]{2,3}$/.test(primary) ? primary : "";
  }

  function scriptLanguage(text) {
    const sample = String(text || "");
    const scripts = [
      [/[\u3040-\u30ff]/, "ja"],
      [/[\uac00-\ud7af]/, "ko"],
      [/[\u0600-\u06ff]/, "ar"],
      [/[\u0400-\u04ff]/, "ru"],
      [/[\u0590-\u05ff]/, "he"],
      [/[\u0e00-\u0e7f]/, "th"],
      [/[\u0900-\u097f]/, "hi"],
      [/[\u0370-\u03ff]/, "el"],
      [/[\u4e00-\u9fff]/, "zh"]
    ];
    for (const pair of scripts) {
      if (pair[0].test(sample)) return pair[1];
    }
    return "";
  }

  function translationOffer(state) {
    const user = languagePrimary(state && state.userLang);
    const text = String(state && state.text || "").replace(/\s+/g, " ").trim();
    const post = languagePrimary(state && state.postLang) || scriptLanguage(text);
    if (!text || !post || !user || post === user) return { show: false, sourceLang: post, userLang: user };
    return { show: true, sourceLang: post, userLang: user };
  }

  function xTranslationPath(tweetId, destination) {
    const id = String(tweetId || "").replace(/[^\d]/g, "");
    const lang = languagePrimary(destination);
    if (!id || !lang) return "";
    return "/i/api/1.1/strato/column/None/tweetId=" + id
      + ",destinationLanguage=Some(" + lang
      + "),translationSource=Some(Google),feature=None,timeout=None,onlyCached=None/translation/service/translateTweet";
  }

  function parseXTranslation(body) {
    if (!body || typeof body !== "object") return "";
    const nested = body.data && typeof body.data === "object" ? body.data : null;
    const text = body.translation || body.text || (nested && (nested.translation || nested.text)) || "";
    return String(text).replace(/\s+/g, " ").trim();
  }

  function tweetRepostInner(tweet) {
    if (!tweet || typeof tweet !== "object") return null;
    const legacy = tweet.legacy || {};
    const packed = tweet.retweeted_status_results || tweet.retweeted_status_result
      || legacy.retweeted_status_results || legacy.retweeted_status_result || null;
    if (!packed || typeof packed !== "object") return null;
    const inner = packed.result || packed.tweet || packed;
    if (!inner || typeof inner !== "object") return null;
    if (inner.tweet && typeof inner.tweet === "object" && (inner.__typename === "TweetWithVisibilityResults" || !(inner.rest_id || inner.id_str))) {
      return inner.tweet;
    }
    return inner.rest_id || inner.id_str || inner.legacy || inner.counts || inner.details ? inner : null;
  }

  function tweetDisplayed(tweet) {
    return tweetRepostInner(tweet) || tweet;
  }

  function tweetCountField(tweet, field) {
    const node = tweetDisplayed(tweet) || tweet || {};
    const counts = node.counts || {};
    const legacy = node.legacy || {};
    if (counts[field] != null) return counts[field];
    if (legacy[field] != null) return legacy[field];
    return node[field];
  }

  function videoFromTweet(tweet) {
    const shown = tweetDisplayed(tweet) || tweet;
    const id = String((shown && shown.rest_id) || tweet.rest_id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const media = tweetMedia(shown).filter(isVideoMedia);
    if (!media.length) return null;
    const clip = media[0];
    const handle = screenNameOf(shown);
    const ms = clip.video_info && clip.video_info.duration_millis;
    const legacy = shown.legacy || {};
    return {
      id,
      url: "https://x.com/" + (handle || "i") + "/status/" + id,
      handle: handle ? "@" + handle : "",
      name: displayNameOf(shown),
      caption: tweetDisplayText(shown).replace(/\s+/g, " ").trim().slice(0, 4000),
      lang: languagePrimary(legacy.lang),
      poster: String(clip.media_url_https || ""),
      avatar: avatarOf(shown),
      duration: formatMediaDuration(ms),
      timeText: "",
      postedAt: tweetPostedAt(shown)
    };
  }

  function bookmarkInstructionType(node) {
    return String((node && (node.type || node.__typename)) || "");
  }

  function bookmarkInstructions(body) {
    const found = [];
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const type = bookmarkInstructionType(node);
      if (/Timeline(AddEntries|ReplaceEntry|PinEntry|AddToModule)/.test(type) && (Array.isArray(node.entries) || node.entry)) {
        found.push(node);
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
    }
    return found;
  }

  function bookmarkEntryPromoted(entry) {
    if (!entry || typeof entry !== "object") return false;
    const id = String(entry.entryId || entry.entry_id || "").toLowerCase();
    if (id.indexOf("promoted") !== -1) return true;
    const content = entry.content || {};
    const item = content.itemContent || content.item || {};
    return !!(content.promotedMetadata || item.promotedMetadata || (item.itemContent && item.itemContent.promotedMetadata));
  }

  function bookmarkTweetPackets(entry) {
    const packets = [];
    const content = entry && (entry.content || entry.item || entry);
    if (!content || typeof content !== "object") return packets;
    const direct = [content.itemContent, content.item && content.item.itemContent];
    for (const item of direct) {
      if (item && (item.tweet_results || item.tweetResult)) packets.push(item);
    }
    const groups = [content.items, content.item && content.item.items];
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const child of group) {
        const inner = child && (child.item || child);
        const item = inner && (inner.itemContent || inner);
        if (item && (item.tweet_results || item.tweetResult)) packets.push(item);
      }
    }
    return packets;
  }

  function bookmarkEntryKeys(entry, index) {
    const keys = [];
    const id = entry && (entry.entryId || entry.entry_id);
    if (id) keys.push(String(id));
    for (const packet of bookmarkTweetPackets(entry)) {
      const packed = packet.tweet_results || packet.tweetResult;
      const tweet = packed && unwrapTweet(packed.result);
      if (tweet && tweet.rest_id) keys.push("tweet-" + tweet.rest_id);
    }
    if (!keys.length) keys.push("idx-" + index);
    return keys;
  }

  function readBookmarkPage(body) {
    const instructions = bookmarkInstructions(body);
    const entryIds = [];
    const videos = [];
    const seenVideo = new Set();
    const dropped = [];
    const cursors = [];
    let tweetsParsed = 0;
    let cursor = "";
    const noteCursor = (kind, value) => {
      if ((kind === "Bottom" || kind === "ShowMore") && value) {
        cursor = value;
        cursors.push({ kind, value });
      }
    };
    const rememberCursor = (node) => {
      if (!node || typeof node !== "object") return;
      const kind = cursorKind(node) || cursorKind(node.content);
      const value = cursorValueOf(node) || (node.content && cursorValueOf(node.content));
      noteCursor(kind, value);
      const replaceId = String(node.entry_id_to_replace || node.entryIdToReplace || "");
      if (/cursor-(bottom|show-?more)/i.test(replaceId)) {
        const replaced = cursorValueOf(node.entry || node);
        if (replaced) noteCursor("Bottom", replaced);
      }
    };
    const noteDrop = (tweet, reason) => {
      tweetsParsed++;
      dropped.push({ id: String((tweet && tweet.rest_id) || ""), reason });
    };
    let index = 0;
    for (const instruction of instructions) {
      rememberCursor(instruction);
      const entries = [];
      if (Array.isArray(instruction.entries)) {
        for (const entry of instruction.entries) entries.push(entry);
      }
      if (instruction.entry) entries.push(instruction.entry);
      for (const entry of entries) {
        rememberCursor(entry);
        const cursorOnly = cursorKind(entry) || (entry && entry.content && cursorKind(entry.content));
        if (cursorOnly) continue;
        for (const key of bookmarkEntryKeys(entry, index)) {
          if (entryIds.indexOf(key) === -1) entryIds.push(key);
        }
        index++;
        if (bookmarkEntryPromoted(entry)) {
          for (const packet of bookmarkTweetPackets(entry)) {
            const packed = packet.tweet_results || packet.tweetResult;
            noteDrop(packed && unwrapTweet(packed.result), "promoted");
          }
          continue;
        }
        for (const packet of bookmarkTweetPackets(entry)) {
          const packed = packet.tweet_results || packet.tweetResult;
          if (!packed || !packed.result) { noteDrop(null, "no tweet result"); continue; }
          const tweet = unwrapTweet(packed.result);
          if (!tweet) { noteDrop(null, "could not unwrap tweet"); continue; }
          const video = videoFromTweet(tweet);
          if (!video) { noteDrop(tweet, bookmarkDropReason(tweet)); continue; }
          if (seenVideo.has(video.id)) { noteDrop(tweet, "duplicate"); continue; }
          seenVideo.add(video.id);
          tweetsParsed++;
          videos.push(video);
        }
      }
    }
    if (!instructions.length) {
      return {
        videos: [], entryIds: [], cursor: nextBookmarkCursor(body), entryCount: 0,
        fallback: true, dropped: [], tweetsParsed: 0, cursors: []
      };
    }
    return {
      videos, entryIds, cursor: cursor || nextBookmarkCursor(body), entryCount: entryIds.length,
      fallback: false, dropped, tweetsParsed, cursors
    };
  }

  function bookmarkDropReason(tweet) {
    const id = String((tweet && tweet.rest_id) || "").trim();
    if (!/^\d{1,30}$/.test(id)) return "missing rest_id";
    const media = tweetMedia(tweet);
    if (!media.length) return "no media";
    const types = media.map((item) => String((item && item.type) || "unknown")).join(", ");
    if (!media.some(isVideoMedia)) return "not video (" + (types || "unknown") + ")";
    return "not kept";
  }

  function bookmarkFetchStop(state) {
    const status = state && state.httpStatus;
    if (!state || status === 0 || status == null) return "request failed";
    if (status === 404 || status === 422) return "endpoint not found";
    if (status >= 500) return "server error";
    if (status < 200 || status >= 300) return "http " + status;
    const cursor = state.cursor || "";
    const prev = state.prevCursor || "";
    if (!cursor) return "no cursor";
    if (prev && cursor === prev) return "cursor repeated";
    if (prev && state.entryIdsLength && state.newEntries === 0) return "no new entries";
    if (state.page >= state.maxPages) return "page cap";
    return "";
  }

  function bookmarkVideosFromTimeline(body) {
    const page = readBookmarkPage(body);
    if (!page.fallback) return page.videos;
    const videos = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && unwrapTweet(packed.result);
      if (tweet) {
        const video = videoFromTweet(tweet);
        if (video && !seen.has(video.id)) {
          seen.add(video.id);
          videos.push(video);
        }
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return videos;
  }

  function cursorKind(node) {
    const raw = String(node && (node.cursorType || node.cursor_type) || "").replace(/[_-]+/g, "").toLowerCase();
    if (raw === "bottom") return "Bottom";
    if (raw === "showmore") return "ShowMore";
    const entry = String(node && node.entryId || "").toLowerCase();
    if (entry.indexOf("cursor-bottom") === 0) return "Bottom";
    if (entry.indexOf("cursor-showmore") === 0 || entry.indexOf("cursor-show-more") === 0) return "ShowMore";
    return "";
  }

  function cursorValueOf(node) {
    if (!node || typeof node !== "object") return "";
    if (typeof node.value === "string" && node.value) return node.value;
    if (typeof node.cursorValue === "string" && node.cursorValue) return node.cursorValue;
    const nested = [node.itemContent, node.content, node.cursor];
    for (const child of nested) {
      if (!child || typeof child !== "object") continue;
      if (typeof child.value === "string" && child.value) return child.value;
      if (child.itemContent && typeof child.itemContent.value === "string" && child.itemContent.value) return child.itemContent.value;
    }
    return "";
  }

  // All Bookmarks is paged. The bottom cursor is often cursorType on the entry
  // and value on a child, so both have to count. Prefer the last Bottom cursor.
  function nextBookmarkCursor(body) {
    const found = [];
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const kind = cursorKind(node);
      const value = cursorValueOf(node);
      if (kind && value) found.push({ kind, value });
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
    }
    for (let i = found.length - 1; i >= 0; i--) if (found[i].kind === "Bottom") return found[i].value;
    for (let i = found.length - 1; i >= 0; i--) if (found[i].kind === "ShowMore") return found[i].value;
    return "";
  }

  function nextTimelineCursor(body) {
    return nextBookmarkCursor(body);
  }

  function bookmarkPageApplies(state) {
    if (!state || state.token !== state.currentToken) return false;
    if (state.view !== state.requestKind) return false;
    if (state.requestKind === "folder" && String(state.viewFolder || "") !== String(state.requestFolder || "")) return false;
    return true;
  }

  function followBookmarkPages(firstBody, pagesByCursor) {
    const videos = [];
    const seenVideos = new Set();
    const seenEntries = new Set();
    let body = firstBody;
    let cursor = "";
    const pages = pagesByCursor || {};
    for (let page = 0; page < 30 && body; page++) {
      const part = readBookmarkPage(body);
      const batch = part.fallback ? bookmarkVideosFromTimeline(body) : part.videos;
      let newEntries = 0;
      for (const id of part.entryIds) {
        if (!seenEntries.has(id)) {
          seenEntries.add(id);
          newEntries++;
        }
      }
      for (const video of batch) {
        if (!video || seenVideos.has(video.id)) continue;
        seenVideos.add(video.id);
        videos.push(video);
      }
      const next = part.cursor || nextBookmarkCursor(body);
      if (!next || next === cursor) break;
      if (page > 0 && part.entryIds.length && newEntries === 0) break;
      cursor = next;
      body = pages[cursor];
    }
    return videos;
  }

  function localSaveMovePlan(state) {
    if (!state || state.mode !== "x-folders") return { show: false };
    if (state.banner === "dismissed" || state.banner === "moved") return { show: false };
    if (!(state.localCount > 0)) return { show: false };
    return { show: true };
  }

  function bookmarksCollapsedPlan(stored) {
    return stored === true || stored === "1" || stored === "true";
  }

  function bookmarkFoldersOpenPlan(stored, legacyCollapsed) {
    if (stored === true || stored === "1" || stored === "true") return true;
    if (stored === false || stored === "0" || stored === "false") return false;
    if (legacyCollapsed === true || legacyCollapsed === "1" || legacyCollapsed === "true") return false;
    return true;
  }

  function bookmarksToggleTip(open) {
    return open ? "Click to hide" : "Click to show folders";
  }

  const UPDATE_CHECK_MS = 24 * 60 * 60 * 1000;
  const UPDATE_MANIFEST_URL = "https://raw.githubusercontent.com/stevel4857/x-video-tube/main/manifest.json";
  const UPDATE_STORE_URL = "https://chromewebstore.google.com/detail/x-video-tube/fkjfopempcongdjgdneopahiaokjmege";
  const UPDATE_ZIP_URL = "https://steveknowsweb.com/downloads/x-video-tube-latest.zip";

  function parseExtensionVersion(value) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value == null ? "" : value).trim());
    if (!match) return null;
    const parts = [match[1], match[2], match[3]].map((part) => Number(part));
    if (parts.some((part) => !Number.isSafeInteger(part))) return null;
    return parts;
  }

  function isNewerVersion(remote, local) {
    const next = parseExtensionVersion(remote);
    const current = parseExtensionVersion(local);
    if (!next || !current) return false;
    for (let i = 0; i < 3; i++) {
      if (next[i] !== current[i]) return next[i] > current[i];
    }
    return false;
  }

  function versionFromManifestText(text) {
    try {
      const data = JSON.parse(String(text || ""));
      const parsed = parseExtensionVersion(data && data.version);
      return parsed ? parsed.join(".") : "";
    } catch {
      return "";
    }
  }

  function manualInstallPlan(info) {
    if (!info || info.desktop) return false;
    if (typeof info.installType === "string" && info.installType) return info.installType === "development";
    return !info.updateUrl;
  }

  function shouldCheckForUpdate(state) {
    if (!state || !state.manual) return false;
    const checkedAt = Number(state.checkedAt);
    if (!Number.isFinite(checkedAt) || checkedAt <= 0) return true;
    return Number(state.now) - checkedAt >= UPDATE_CHECK_MS;
  }

  function updateNoticePlan(state) {
    if (!state || !state.manual) return { show: false, text: "" };
    if (!isNewerVersion(state.remoteVersion, state.runningVersion)) return { show: false, text: "" };
    if (state.dismissedVersion && !isNewerVersion(state.remoteVersion, state.dismissedVersion)) {
      return { show: false, text: "" };
    }
    return { show: true, text: "New version " + state.remoteVersion + " available" };
  }

  function moveToXFoldersPlan(lib, folders) {
    const base = normalizeLibrary(lib);
    const names = new Set((folders || []).map((folder) => String(folder.name || "").toLowerCase()));
    const creates = [];
    const adds = [];
    for (const cat of base.categories) {
      if (!names.has(cat.name.toLowerCase())) {
        creates.push({ name: cat.name });
        names.add(cat.name.toLowerCase());
      }
      for (const id of Object.keys(base.items)) {
        const row = base.items[id];
        if (!row || row.categoryIds.indexOf(cat.id) === -1) continue;
        adds.push({ tweetId: row.video.id, folderName: cat.name });
      }
    }
    return { creates, adds };
  }

  function createdFolderId(body) {
    const node = body && body.data && body.data.bookmark_collection_create;
    if (!node) return "";
    if (typeof node === "string") return /^\d{1,40}$/.test(node) ? node : "";
    if (typeof node.id === "string" && node.id) return node.id;
    return "";
  }

  function bookmarkAddOk(body) {
    const value = body && body.data && body.data.bookmark_collection_tweet_put;
    if (value === "Done") return true;
    return !!(value && typeof value === "object");
  }

  function studioCount(value) {
    if (value == null || value === "") return null;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
    const text = String(value).replace(/,/g, "").trim();
    if (/^\d+$/.test(text)) {
      const n = Number(text);
      return Number.isSafeInteger(n) ? n : null;
    }
    const compact = text.match(/^(\d+(?:\.\d+)?)\s*([KMB])(?:\s+views?)?$/i)
      || text.match(/^(\d+(?:\.\d+)?)\s+views?$/i);
    if (!compact) return null;
    const mult = { k: 1e3, m: 1e6, b: 1e9 }[(compact[2] || "").toLowerCase()] || 1;
    const n = Math.round(parseFloat(compact[1]) * mult);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }

  function formatStudioCount(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "Not available";
    const digits = String(Math.round(Math.abs(value)));
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function studioCountNoun(value, singular, plural) {
    const shown = formatStudioCount(value);
    if (shown === "Not available") return shown;
    const one = typeof value === "number" && Math.abs(value) === 1;
    const many = plural || (/[^aeiou]y$/i.test(singular) ? singular.slice(0, -1) + "ies" : singular + "s");
    return shown + " " + (one ? singular : many);
  }

  function formatStudioRate(rate) {
    if (typeof rate !== "number" || !Number.isFinite(rate)) return "Not available";
    const pct = Math.round(rate * 1000) / 10;
    return (pct % 1 === 0 ? String(pct) : pct.toFixed(1)) + "%";
  }

  function studioWhen(created) {
    let time = 0;
    if (typeof created === "number" && Number.isFinite(created) && created > 0) time = created;
    else {
      const parsed = Date.parse(String(created || ""));
      if (Number.isFinite(parsed) && parsed > 0) time = parsed;
    }
    if (!(time > 0)) return { time: 0, label: "" };
    const date = new Date(time);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return {
      time,
      label: months[date.getUTCMonth()] + " " + date.getUTCDate() + ", " + date.getUTCFullYear()
    };
  }

  function studioIsRepost(tweet) {
    if (!tweet || typeof tweet !== "object") return false;
    const legacy = tweet.legacy;
    if (tweet.retweeted_status_result || tweet.retweeted_status_results) return true;
    if (legacy && (legacy.retweeted_status_result || legacy.retweeted_status_results || legacy.retweeted_status || legacy.retweeted_status_id_str)) return true;
    return false;
  }

  function studioAuthoredBy(tweet, handle) {
    const mine = String(handle || "").replace(/^@+/, "").toLowerCase();
    if (!mine) return false;
    if (studioIsRepost(tweet)) return false;
    const author = screenNameOf(tweet).toLowerCase();
    if (!author) return true;
    return author === mine;
  }

  function studioViews(tweet) {
    if (!tweet || typeof tweet !== "object") return null;
    const views = tweet.views;
    if (typeof views === "number" || typeof views === "string") {
      const counted = studioCount(views);
      if (counted != null) return counted;
    }
    if (views && typeof views === "object") {
      const counted = studioCount(views.count != null ? views.count : views.view_count);
      if (counted != null) return counted;
    }
    const ext = tweet.ext_views;
    if (ext && typeof ext === "object" && ext.count != null) {
      const counted = studioCount(ext.count);
      if (counted != null) return counted;
    } else if (ext != null && typeof ext !== "object") {
      const counted = studioCount(ext);
      if (counted != null) return counted;
    }
    if (tweet.view_count != null) {
      const counted = studioCount(tweet.view_count);
      if (counted != null) return counted;
    }
    const legacy = tweet.legacy;
    if (legacy && legacy.view_count != null) {
      const counted = studioCount(legacy.view_count);
      if (counted != null) return counted;
    }
    if (legacy && legacy.ext_views != null) {
      const nested = legacy.ext_views;
      const counted = studioCount(nested && typeof nested === "object" ? nested.count : nested);
      if (counted != null) return counted;
    }
    return null;
  }

  function studioEngagement(video) {
    const parts = [video.likes, video.reposts, video.replies, video.quotes, video.bookmarks];
    if (parts.every((n) => n == null)) return { engagements: null, rate: null };
    const engagements = parts.reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
    const rate = typeof video.views === "number" && video.views > 0 ? engagements / video.views : null;
    return { engagements, rate };
  }

  function studioBestMp4(variants) {
    const list = Array.isArray(variants) ? variants : [];
    let best = null;
    for (const variant of list) {
      if (!variant || typeof variant !== "object") continue;
      const type = String(variant.content_type || "").toLowerCase();
      const url = String(variant.url || "").trim();
      if (!/^https:\/\//i.test(url)) continue;
      if (type === "application/x-mpegurl" || /\.m3u8(?:$|\?)/i.test(url)) continue;
      const path = url.split("?")[0];
      if (type !== "video/mp4" && !/\.mp4$/i.test(path)) continue;
      const bitrate = Number(variant.bitrate);
      const score = Number.isFinite(bitrate) ? bitrate : 0;
      if (!best || score > best.score) best = { url, score };
    }
    return best ? { url: best.url, bitrate: best.score } : null;
  }

  function studioDownloadSource(tweet) {
    const clips = tweetMedia(tweet).filter(isVideoMedia);
    const clip = clips[0];
    if (!clip) return { url: "", kind: "none" };
    const best = studioBestMp4(clip.video_info && clip.video_info.variants);
    const kind = String(clip.type || "") === "animated_gif" ? "gif" : (best ? "mp4" : "unavailable");
    return { url: best ? best.url : "", kind };
  }

  function studioDownloadFilename(video) {
    const time = Number(video && video.time);
    let date = "";
    if (Number.isFinite(time) && time > 0) {
      const when = new Date(time);
      const month = String(when.getUTCMonth() + 1).padStart(2, "0");
      const day = String(when.getUTCDate()).padStart(2, "0");
      date = when.getUTCFullYear() + "-" + month + "-" + day;
    }
    const words = String(video && (video.text || video.caption) || "")
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean)
      .slice(0, 6)
      .join(" ");
    const raw = [date, words].filter(Boolean).join(" ");
    const clean = raw
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "")
      .slice(0, 80);
    return (clean || "video") + ".mp4";
  }

  function studioDownloadPlan(video) {
    const filename = studioDownloadFilename(video);
    const url = String(video && video.downloadUrl || "").trim();
    const kind = String(video && video.mediaKind || "");
    if (!/^https:\/\//i.test(url)) {
      const error = kind === "gif"
        ? "This GIF has no MP4 to download."
        : "This video isn't available to download.";
      return { ok: false, url: "", filename, error };
    }
    return { ok: true, url, filename, error: "" };
  }

  function studioHandleNormalize(value) {
    return String(value == null ? "" : value).trim().replace(/^@+/, "").trim();
  }

  function studioHandleValid(handle) {
    return /^[A-Za-z0-9_]{1,15}$/.test(String(handle || ""));
  }

  function studioHandleChangePlan(entered) {
    if (entered == null) return { action: "cancel", handle: "" };
    const handle = studioHandleNormalize(entered);
    if (!handle) return { action: "clear", handle: "" };
    if (!studioHandleValid(handle)) return { action: "invalid", handle };
    return { action: "save", handle };
  }

  function studioHandleForLoad(forcedHandle, detectedHandle) {
    const forced = studioHandleNormalize(forcedHandle);
    if (forced && studioHandleValid(forced)) return forced;
    return studioHandleNormalize(detectedHandle);
  }

  function studioCookieValue(cookieHeader, name) {
    const want = String(name || "").toLowerCase();
    if (!want) return "";
    const parts = String(cookieHeader || "").split(";");
    for (let i = 0; i < parts.length; i++) {
      const piece = parts[i].trim();
      const eq = piece.indexOf("=");
      if (eq <= 0) continue;
      if (piece.slice(0, eq).trim().toLowerCase() !== want) continue;
      let value = piece.slice(eq + 1).trim().replace(/^"|"$/g, "");
      try { value = decodeURIComponent(value); } catch { /* keep raw */ }
      return value;
    }
    return "";
  }

  function studioTwidUserId(cookieHeader) {
    const twid = studioCookieValue(cookieHeader, "twid");
    const match = String(twid || "").match(/^u=(\d{1,30})$/);
    return match ? match[1] : "";
  }

  function studioHandleFromAccountBody(body) {
    if (!body || typeof body !== "object") return "";
    const raw = body.screen_name || body.screenName || (body.user && (body.user.screen_name || body.user.screenName)) || "";
    const handle = studioHandleNormalize(raw);
    return studioHandleValid(handle) ? handle : "";
  }

  function studioDomHandleFromProfileHref(href) {
    const match = String(href || "").match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
    if (!match) return "";
    if (["home", "explore", "notifications", "messages", "i", "search", "settings", "compose"].includes(match[1].toLowerCase())) return "";
    return match[1];
  }

  function studioResolvedSignedInHandle(parts) {
    const src = parts || {};
    if (src.overrideActive) {
      const forced = studioHandleNormalize(src.override);
      if (studioHandleValid(forced)) return forced;
    }
    const keys = ["dom", "settings", "credentials", "restId", "stored"];
    for (let i = 0; i < keys.length; i++) {
      const handle = studioHandleNormalize(src[keys[i]]);
      if (studioHandleValid(handle)) return handle;
    }
    return "";
  }

  function studioVideoFromTweet(tweet, handle) {
    if (!studioAuthoredBy(tweet, handle)) return null;
    const base = videoFromTweet(tweet);
    if (!base) return null;
    const shown = tweetDisplayed(tweet) || tweet;
    const legacy = shown.legacy || {};
    const when = studioWhen(tweetPostedAt(tweet));
    const row = {
      id: base.id,
      url: base.url,
      handle: base.handle,
      name: base.name,
      text: base.caption,
      poster: base.poster,
      avatar: base.avatar,
      duration: base.duration,
      date: when.label,
      time: when.time,
      views: studioViews(tweet),
      likes: studioCount(tweetCountField(tweet, "favorite_count")),
      reposts: studioCount(tweetCountField(tweet, "retweet_count")),
      replies: studioCount(tweetCountField(tweet, "reply_count")),
      quotes: studioCount(tweetCountField(tweet, "quote_count")),
      bookmarks: studioCount(tweetCountField(tweet, "bookmark_count"))
    };
    const engage = studioEngagement(row);
    row.engagements = engage.engagements;
    row.engagementRate = engage.rate;
    const source = studioDownloadSource(tweet);
    row.downloadUrl = source.url;
    row.mediaKind = source.kind;
    return row;
  }

  function studioVideosFromTimeline(body, handle) {
    const videos = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && unwrapTweet(packed.result);
      if (tweet) {
        const video = studioVideoFromTweet(tweet, handle);
        if (video && !seen.has(video.id)) {
          seen.add(video.id);
          videos.push(video);
        }
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return videos;
  }

  function studioProfileFromBody(body) {
    const result = body && body.data && body.data.user && body.data.user.result;
    const user = result && (result.legacy || result.core || result.rest_id) ? result : (result && result.result) || null;
    if (!user || typeof user !== "object") return { userId: "", handle: "", name: "", followers: null };
    const legacy = user.legacy || {};
    const core = user.core || {};
    const userId = String(user.rest_id || "").trim();
    const handle = String(legacy.screen_name || core.screen_name || "").replace(/^@+/, "");
    const name = String(legacy.name || core.name || "").replace(/\s+/g, " ").trim();
    const followers = studioCount(legacy.followers_count != null ? legacy.followers_count : user.followers_count);
    if (!/^\d{1,30}$/.test(userId)) return { userId: "", handle, name, followers };
    return { userId, handle, name, followers };
  }

  function studioSummary(videos, followers) {
    const list = Array.isArray(videos) ? videos : [];
    let views = 0;
    let viewsKnown = false;
    let engagements = 0;
    let engageKnown = false;
    for (const video of list) {
      if (!video) continue;
      if (typeof video.views === "number") { viewsKnown = true; views += video.views; }
      if (typeof video.engagements === "number") { engageKnown = true; engagements += video.engagements; }
    }
    return {
      videos: list.length,
      views: viewsKnown ? views : null,
      averageViews: viewsKnown && list.length ? views / list.length : null,
      engagementRate: viewsKnown && views > 0 && engageKnown ? engagements / views : null,
      followers: typeof followers === "number" ? followers : null
    };
  }

  function studioSort(videos, key) {
    const list = (Array.isArray(videos) ? videos : []).filter(Boolean).slice();
    const num = (video, name) => typeof video[name] === "number" ? video[name] : -1;
    list.sort((a, b) => {
      if (key === "views") return num(b, "views") - num(a, "views") || (b.time || 0) - (a.time || 0);
      if (key === "likes") return num(b, "likes") - num(a, "likes") || (b.time || 0) - (a.time || 0);
      if (key === "engagement") return num(b, "engagementRate") - num(a, "engagementRate") || (b.time || 0) - (a.time || 0);
      return (b.time || 0) - (a.time || 0);
    });
    return list;
  }

  function studioTopVideo(videos) {
    const list = Array.isArray(videos) ? videos.filter(Boolean) : [];
    if (!list.length) return null;
    const byViews = studioSort(list, "views");
    if (typeof byViews[0].views === "number") return byViews[0];
    return studioSort(list, "date")[0];
  }

  function studioRowsPlan(stored) {
    const n = Number(stored);
    if (n === 10 || n === 30 || n === 50) return n;
    return 30;
  }

  function studioTabPlan(stored) {
    return stored === "analytics" ? "analytics" : "content";
  }

  function studioPagePlan(total, page, pageSize) {
    const size = studioRowsPlan(pageSize);
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const pages = Math.max(1, Math.ceil(count / size));
    let current = Math.floor(Number(page) || 1);
    if (current < 1) current = 1;
    if (current > pages) current = pages;
    const startIndex = count === 0 ? 0 : (current - 1) * size;
    const endIndex = Math.min(count, startIndex + size);
    return {
      page: current,
      pageSize: size,
      total: count,
      pages,
      startIndex,
      endIndex,
      label: count === 0 ? "0 of 0" : (startIndex + 1) + "-" + endIndex + " of " + count,
      hasPrev: current > 1 && count > 0,
      hasNext: current < pages && count > 0
    };
  }

  function studioVideoStamp(video) {
    if (video && typeof video.time === "number" && video.time > 0) return video.time;
    const parsed = Date.parse(String((video && (video.datetime || video.created_at || video.date)) || ""));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return snowflakeMs(video && video.id);
  }

  function studioVideoViews(video) {
    if (!video) return null;
    if (typeof video.views === "number" && Number.isFinite(video.views) && video.views >= 0) return Math.round(video.views);
    return studioCount(video.views);
  }

  function studioTimeline(videos) {
    const rows = [];
    for (const video of videos || []) {
      if (!video) continue;
      const views = studioVideoViews(video);
      if (typeof views !== "number") continue;
      const time = studioVideoStamp(video);
      if (!(time > 0)) continue;
      const when = studioWhen(time);
      rows.push(Object.assign({}, video, {
        views,
        time,
        date: video.date && /\d{4}/.test(String(video.date)) ? video.date : (when.label || video.date || "")
      }));
    }
    return studioSort(rows, "date").slice().reverse();
  }

  function studioChartPlan(videos, limit) {
    const timeline = studioTimeline(videos);
    const cap = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 24;
    const windowed = timeline.length > cap ? timeline.slice(timeline.length - cap) : timeline.slice();
    const max = Math.max.apply(null, windowed.map((video) => video.views).concat([1]));
    return {
      empty: windowed.length === 0,
      max,
      bars: windowed.map((video) => ({
        id: video.id,
        date: video.date || "",
        label: video.date ? String(video.date).split(",")[0] : "",
        views: video.views,
        height: Math.max(4, Math.round((video.views / max) * 100)),
        title: (video.date || "Post") + ", " + studioCountNoun(video.views, "view")
      }))
    };
  }

  function studioTopVideos(videos, limit) {
    const n = typeof limit === "number" && limit > 0 ? limit : 5;
    return studioSort((videos || []).filter((video) => video && typeof video.views === "number"), "views").slice(0, n);
  }

  function studioBreakdown(videos) {
    const keys = ["likes", "reposts", "replies", "quotes", "bookmarks"];
    const totals = {};
    let known = 0;
    for (const key of keys) {
      const nums = (videos || []).map((video) => video && video[key]).filter((n) => typeof n === "number");
      if (!nums.length) totals[key] = null;
      else {
        totals[key] = nums.reduce((sum, n) => sum + n, 0);
        known += totals[key];
      }
    }
    const shares = {};
    for (const key of keys) shares[key] = totals[key] == null || known <= 0 ? null : totals[key] / known;
    return { totals, shares };
  }

  function studioBestTime(videos, offsetMinutes) {
    const offset = Number(offsetMinutes);
    const shift = Number.isFinite(offset) ? offset : 0;
    const stamps = (videos || []).filter((video) => video && video.time > 0);
    if (stamps.length < 3) return { enough: false, day: null, hour: null, dayCount: 0, hourCount: 0 };
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    const hourCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const video of stamps) {
      const local = new Date(video.time - shift * 60000);
      dayCounts[local.getUTCDay()] += 1;
      hourCounts[local.getUTCHours()] += 1;
    }
    let dayIndex = 0;
    let hour = 0;
    for (let i = 1; i < 7; i++) if (dayCounts[i] > dayCounts[dayIndex]) dayIndex = i;
    for (let i = 1; i < 24; i++) if (hourCounts[i] > hourCounts[hour]) hour = i;
    const suffix = hour < 12 ? "AM" : "PM";
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return {
      enough: true,
      day: days[dayIndex],
      hour: hour12 + " " + suffix,
      dayCount: dayCounts[dayIndex],
      hourCount: hourCounts[hour]
    };
  }

  const STATS_COMMENT_CAP = 60;
  const STATS_COMMENT_SNIPPET = 120;

  function statsCommentClip(value, max) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
  }

  function statsCommentSnippet(text) {
    const clean = statsCommentClip(text, 400);
    if (clean.length <= STATS_COMMENT_SNIPPET) return clean;
    const cut = clean.slice(0, STATS_COMMENT_SNIPPET - 1).replace(/\s+\S*$/, "").trim();
    return (cut || clean.slice(0, STATS_COMMENT_SNIPPET - 1)).trim() + "…";
  }

  function statsCommentLink(handle, id) {
    const name = String(handle || "").replace(/^@+/, "").trim();
    const postId = String(id || "").trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(name) || !/^\d{1,30}$/.test(postId)) return "";
    return "https://x.com/" + name + "/status/" + postId;
  }

  function leanStatsComment(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const handle = statsCommentClip(String(raw.handle || "").replace(/^@+/, ""), 15);
    const url = statsCommentLink(handle, id);
    if (!url) return null;
    const parentId = String(raw.parentId || "").trim();
    const parentHandle = statsCommentClip(String(raw.parentHandle || "").replace(/^@+/, ""), 15);
    const replyToHandle = statsCommentClip(String(raw.replyToHandle || "").replace(/^@+/, ""), 15);
    return {
      id,
      url,
      handle: handle ? "@" + handle : "",
      name: statsCommentClip(raw.name, 80) || handle,
      text: statsCommentSnippet(raw.text),
      timeText: statsCommentClip(raw.timeText, 24),
      likes: statsCommentClip(raw.likes, 16),
      parentId: /^\d{1,30}$/.test(parentId) ? parentId : "",
      parentHandle: parentHandle ? "@" + parentHandle : "",
      replyToHandle: replyToHandle ? "@" + replyToHandle : "",
      seenAt: Number(raw.seenAt) || 0
    };
  }

  function mergeStatsComments(list, incoming, cap) {
    const limit = Math.max(1, Math.floor(Number(cap) || STATS_COMMENT_CAP));
    const map = new Map();
    const add = (row) => {
      const lean = leanStatsComment(row);
      if (!lean) return;
      const prev = map.get(lean.id);
      if (!prev) {
        map.set(lean.id, lean);
        return;
      }
      map.set(lean.id, {
        id: prev.id,
        url: prev.url || lean.url,
        handle: prev.handle || lean.handle,
        name: prev.name || lean.name,
        text: prev.text || lean.text,
        timeText: prev.timeText || lean.timeText,
        likes: lean.likes || prev.likes,
        parentId: prev.parentId || lean.parentId,
        parentHandle: prev.parentHandle || lean.parentHandle,
        replyToHandle: prev.replyToHandle || lean.replyToHandle,
        seenAt: Math.max(prev.seenAt || 0, lean.seenAt || 0)
      });
    };
    for (const row of Array.isArray(list) ? list : []) add(row);
    const next = Array.isArray(incoming) ? incoming : (incoming ? [incoming] : []);
    for (const row of next) add(row);
    return Array.from(map.values())
      .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0) || String(b.id).localeCompare(String(a.id)))
      .slice(0, limit);
  }

  function statsCommentsForFilter(list, filterId) {
    const rows = Array.isArray(list) ? list.filter(Boolean) : [];
    const id = String(filterId || "all");
    if (!id || id === "all") return rows;
    return rows.filter((row) => String(row.parentId || "") === id);
  }

  function statsCommentIsReply(state) {
    const id = String(state && state.id || "");
    if (!/^\d{1,30}$/.test(id)) return false;
    if (state && state.promoted) return false;
    const focal = String(state && state.focalId || "");
    if (focal && id === focal) return false;
    if (state && state.afterFocal) return true;
    return !!(state && state.replyingTo);
  }

  function statsCommentFilterPlan(videos, comments, handle) {
    const options = [{ id: "all", label: "All posts" }];
    const seen = new Set(["all"]);
    const mine = studioHandleKey(handle);
    const ownVideos = mine ? studioVideosForHandle(videos, mine) : (Array.isArray(videos) ? videos : []);
    for (const video of ownVideos) {
      const id = String(video && video.id || "");
      if (!/^\d{1,30}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      options.push({ id, label: statsCommentSnippet(video.text || "Post") || ("Post " + id) });
    }
    const ownComments = mine ? statsCommentsForStudio(comments, mine, ownVideos) : [];
    for (const row of ownComments) {
      const id = String(row && row.parentId || "");
      if (!/^\d{1,30}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      options.push({ id, label: "Post " + id });
    }
    return options;
  }

  function statsCommentFilterValue(stored, options) {
    const id = String(stored || "all");
    const list = Array.isArray(options) ? options : [];
    return list.some((option) => option && option.id === id) ? id : "all";
  }

  function studioHandleKey(handle) {
    return String(handle || "").replace(/^@+/, "").trim().toLowerCase();
  }

  function studioHandlesMatch(left, right) {
    const a = studioHandleKey(left);
    const b = studioHandleKey(right);
    return !!(a && b && a === b);
  }

  function studioHandleFromStatusUrl(url) {
    const match = String(url || "").match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/\d+/i)
      || String(url || "").match(/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/\d+/i);
    if (!match) return "";
    if (match[1].toLowerCase() === "i") return "";
    return match[1];
  }

  function studioVideoMatchesHandle(video, handle) {
    const want = studioHandleKey(handle);
    if (!want || !video) return false;
    const got = studioHandleKey(video.handle) || studioHandleKey(studioHandleFromStatusUrl(video.url));
    if (!got) return false;
    return got === want;
  }

  function studioVideosForHandle(videos, handle) {
    return (Array.isArray(videos) ? videos : []).filter((video) => studioVideoMatchesHandle(video, handle));
  }

  function statsCommentBelongsToStudio(comment, handle, videos) {
    const mine = studioHandleKey(handle);
    if (!mine || !comment) return false;
    if (studioHandlesMatch(comment.parentHandle, mine)) return true;
    if (studioHandlesMatch(comment.replyToHandle, mine)) return true;
    const parentId = String(comment.parentId || "");
    if (!/^\d{1,30}$/.test(parentId)) return false;
    return studioVideosForHandle(videos, mine).some((video) => String(video && video.id || "") === parentId);
  }

  function statsCommentsForStudio(list, handle, videos) {
    return (Array.isArray(list) ? list : []).filter((row) => statsCommentBelongsToStudio(row, handle, videos));
  }

  function statsCommentShouldCapture(state) {
    if (!statsCommentIsReply(state)) return false;
    const mine = studioHandleKey(state && state.studioHandle);
    if (!mine) return false;
    if (state && state.afterFocal && studioHandlesMatch(state.focalHandle, mine)) return true;
    return studioHandlesMatch(state && state.replyToHandle, mine);
  }

  function statsCommentSearchPlan(handle) {
    const name = studioHandleNormalize(handle);
    if (!studioHandleValid(name)) return null;
    return {
      rawQuery: "to:" + name,
      count: 20,
      querySource: "typed_query",
      product: "Latest",
      cursor: null,
      withMediaGridTweet: false,
      withGrokTranslatedBio: false,
      withQuickPromoteEligibilityTweetFields: false
    };
  }

  function statsCommentSearchPlans(handle) {
    const first = statsCommentSearchPlan(handle);
    if (!first) return [];
    const name = studioHandleNormalize(handle);
    return [
      first,
      Object.assign({}, first, { rawQuery: "@" + name + " filter:replies" })
    ];
  }

  function statsCommentConversationPlan(videoId) {
    const id = String(videoId || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    return {
      rawQuery: "conversation_id:" + id,
      count: 20,
      querySource: "typed_query",
      product: "Latest",
      cursor: null,
      withMediaGridTweet: false,
      withGrokTranslatedBio: false,
      withQuickPromoteEligibilityTweetFields: false
    };
  }

  function statsCommentTweetDetailPlan(tweetId) {
    const id = String(tweetId || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    return {
      focalTweetId: id,
      withFocalTweet: true,
      cursor: null,
      rankingMode: "Relevance",
      referrer: "tweet",
      withRuxInjections: false,
      with_rux_injections: false,
      includePromotedContent: true,
      withCommunity: true,
      withQuickPromoteEligibilityTweetFields: true,
      withBirdwatchNotes: true,
      withVoice: true
    };
  }

  function statsCommentNotificationsPlan() {
    return { timeline_type: "Mentions", count: 40, cursor: null };
  }

  function statsCommentMentionsRequest() {
    return {
      path: "/i/api/2/notifications/mentions.json",
      query: "count=40&tweet_mode=extended&skip_status=1&include_entities=true"
    };
  }

  function statsCommentIsSignedInHandle(studioHandle, signedInHandle) {
    return studioHandlesMatch(studioHandle, signedInHandle);
  }

  function unwrapCommentTweet(result) {
    let node = result;
    for (let i = 0; i < 5 && node && typeof node === "object"; i++) {
      if (node.rest_id || node.id_str) {
        if (node.tweet && typeof node.tweet === "object" && (node.tweet.rest_id || node.tweet.id_str) && node.__typename === "TweetWithVisibilityResults") {
          node = node.tweet;
          continue;
        }
        return node;
      }
      if (node.result && typeof node.result === "object") {
        node = node.result;
        continue;
      }
      if (node.tweet && typeof node.tweet === "object") {
        node = node.tweet;
        continue;
      }
      break;
    }
    return node && typeof node === "object" && (node.rest_id || node.id_str) ? node : null;
  }

  function tweetTextOf(tweet) {
    return tweetFullText(tweet).replace(/\s+/g, " ").trim();
  }

  function tweetLikesOf(tweet) {
    const legacy = tweet && tweet.legacy || {};
    const counts = tweet && tweet.counts || {};
    const value = counts.favorite_count != null ? counts.favorite_count
      : (legacy.favorite_count != null ? legacy.favorite_count : (tweet && tweet.favorite_count));
    return value != null && value !== "" ? String(value) : "";
  }

  function tweetReplyCountOf(tweet) {
    const legacy = tweet && tweet.legacy || {};
    const counts = tweet && tweet.counts || {};
    const value = counts.reply_count != null ? counts.reply_count
      : (legacy.reply_count != null ? legacy.reply_count : (tweet && tweet.reply_count));
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function tweetReplyTarget(tweet) {
    const legacy = tweet && tweet.legacy || {};
    const replyUser = tweet && tweet.reply_to_user_results && tweet.reply_to_user_results.result;
    const replyUserCore = replyUser && (replyUser.core || replyUser.legacy) || {};
    const replyToHandle = studioHandleNormalize(
      legacy.in_reply_to_screen_name
      || tweet && tweet.in_reply_to_screen_name
      || replyUserCore.screen_name
      || ""
    );
    const parentId = String(
      legacy.in_reply_to_status_id_str
      || tweet && tweet.in_reply_to_status_id_str
      || tweet && tweet.in_reply_to_status_id
      || tweet && tweet.reply_to_results && (tweet.reply_to_results.rest_id || tweet.reply_to_results.id)
      || ""
    ).trim();
    return {
      replyToHandle: studioHandleValid(replyToHandle) ? replyToHandle : "",
      parentId: /^\d{1,30}$/.test(parentId) ? parentId : ""
    };
  }

  function statsCommentFromTweet(tweet, handle, videos) {
    const mine = studioHandleKey(handle);
    if (!mine || !tweet || typeof tweet !== "object") return null;
    const node = unwrapCommentTweet(tweet) || tweet;
    const id = String(node.rest_id || node.id_str || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const author = screenNameOf(node);
    const target = tweetReplyTarget(node);
    const ownIds = new Set(studioVideosForHandle(videos, mine).map((video) => String(video && video.id || "")));
    const directed = studioHandlesMatch(target.replyToHandle, mine) || (target.parentId && ownIds.has(target.parentId));
    if (!target.replyToHandle && !target.parentId) return null;
    if (!directed) return null;
    if (studioHandlesMatch(author, mine) && !target.parentId && !studioHandlesMatch(target.replyToHandle, mine)) return null;
    const text = tweetTextOf(node);
    const likes = tweetLikesOf(node);
    const posted = tweetPostedAt(node);
    const when = studioWhen(posted);
    return leanStatsComment({
      id,
      handle: author,
      name: displayNameOf(node) || author,
      text: text || (tweetMedia(node).length ? "(media reply)" : ""),
      timeText: when.label,
      likes,
      parentId: target.parentId,
      parentHandle: target.replyToHandle || (target.parentId && ownIds.has(target.parentId) ? mine : ""),
      replyToHandle: target.replyToHandle,
      seenAt: posted || Date.now()
    });
  }

  function statsCommentLooksLikeTweet(node) {
    if (!node || typeof node !== "object") return false;
    const id = String(node.rest_id || node.id_str || "").trim();
    if (!/^\d{1,30}$/.test(id)) return false;
    return !!(node.legacy || node.details || node.full_text || node.text);
  }

  function statsCommentsFromTimeline(body, handle, videos) {
    const comments = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    const takeTweet = (tweet) => {
      const row = statsCommentFromTweet(tweet, handle, videos);
      if (row && !seen.has(row.id) && statsCommentBelongsToStudio(row, handle, videos)) {
        seen.add(row.id);
        comments.push(row);
      }
    };
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && (unwrapCommentTweet(packed.result) || packed.result);
      if (tweet) takeTweet(tweet);
      else if (statsCommentLooksLikeTweet(node)) takeTweet(node);
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return comments;
  }

  function statsCommentsFromMentions(body, handle, videos) {
    const comments = [];
    const seen = new Set();
    const add = (row) => {
      if (!row || seen.has(row.id) || !statsCommentBelongsToStudio(row, handle, videos)) return;
      seen.add(row.id);
      comments.push(row);
    };
    const users = body && body.globalObjects && body.globalObjects.users || {};
    const tweets = body && body.globalObjects && body.globalObjects.tweets || {};
    const list = Array.isArray(tweets) ? tweets : Object.keys(tweets || {}).map((id) => tweets[id]);
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const user = raw.user || users[raw.user_id_str] || users[String(raw.user_id || "")] || {};
      const tweet = Object.assign({}, raw, {
        rest_id: raw.rest_id || raw.id_str,
        user,
        core: raw.core || { user_results: { result: { legacy: user, core: user } } }
      });
      add(statsCommentFromTweet(tweet, handle, videos));
    }
    for (const row of statsCommentsFromTimeline(body, handle, videos)) add(row);
    return comments;
  }

  function studioPostFromTweet(tweet, handle) {
    const node = unwrapCommentTweet(tweet) || tweet;
    if (!node || typeof node !== "object") return null;
    const mine = studioHandleKey(handle);
    if (!mine) return null;
    if (studioIsRepost(node)) return null;
    const author = screenNameOf(node);
    if (author && !studioHandlesMatch(author, mine)) return null;
    const id = String(node.rest_id || node.id_str || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    return {
      id,
      handle: author ? "@" + author : "@" + mine,
      text: tweetTextOf(node),
      replies: tweetReplyCountOf(node)
    };
  }

  function studioPostsFromTimeline(body, handle) {
    const posts = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && (unwrapCommentTweet(packed.result) || packed.result);
      const post = tweet ? studioPostFromTweet(tweet, handle) : (statsCommentLooksLikeTweet(node) ? studioPostFromTweet(node, handle) : null);
      if (post && !seen.has(post.id)) {
        seen.add(post.id);
        posts.push(post);
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return posts;
  }

  function statsCommentPostsWithReplies(posts, cap) {
    const limit = Math.max(1, Math.floor(Number(cap) || 8));
    return (Array.isArray(posts) ? posts : []).filter((post) => post && Number(post.replies) > 0).slice(0, limit);
  }

  function missingVariableNames(body) {
    const errors = body && Array.isArray(body.errors) ? body.errors : [];
    const names = [];
    for (const err of errors) {
      const path = err && Array.isArray(err.path) ? err.path : [];
      if (path[0] === "variable" && path[1] && names.indexOf(path[1]) === -1) names.push(String(path[1]));
      const msg = String(err && err.message || "");
      const match = msg.match(/variable(?:s)?[:\s]+"?([A-Za-z0-9_]+)"?/i);
      if (match && names.indexOf(match[1]) === -1) names.push(match[1]);
    }
    return names;
  }

  function fillMissingGraphqlVariable(name) {
    const key = String(name || "");
    if (!key) return false;
    if (key.indexOf("__relay_internal__pv__") === 0) {
      if (key.indexOf("appviewerisloggedin") !== -1) return true;
      return X_RELAY_PROVIDERS[key] === true;
    }
    if (/^with/i.test(key) || key === "includePromotedContent") return true;
    if (key === "cursor") return null;
    return false;
  }

  function statsCommentsMergeFetched(local, fetched, handle, videos) {
    const mine = studioHandleKey(handle);
    const keptLocal = statsCommentsForStudio(local, mine, videos);
    const keptFetched = statsCommentsForStudio(fetched, mine, videos);
    return mergeStatsComments(keptFetched, keptLocal);
  }

  function studioCanDelete(video, handle) {
    const mine = String(handle || "").replace(/^@+/, "").toLowerCase();
    const author = String(video && video.handle || "").replace(/^@+/, "").toLowerCase();
    if (!mine || !author || mine !== author) return false;
    return /^\d{1,30}$/.test(String(video && video.id || ""));
  }

  function deleteTweetPlan(id) {
    return {
      operation: "DeleteTweet",
      method: "POST",
      variables: { tweet_id: String(id || "").trim(), dark_request: false }
    };
  }

  function deleteTweetResult(response) {
    if (!response || typeof response.httpStatus !== "number" || response.httpStatus < 200 || response.httpStatus >= 300) {
      return { ok: false, error: "Could not delete that post." };
    }
    const body = response.body;
    if (body && Array.isArray(body.errors) && body.errors.length) {
      return { ok: false, error: "Could not delete that post." };
    }
    if (!(body && body.data && body.data.delete_tweet)) {
      return { ok: false, error: "Could not delete that post." };
    }
    return { ok: true, error: "" };
  }

  function studioWithoutVideo(videos, id) {
    const key = String(id || "");
    return (videos || []).filter((video) => video && String(video.id) !== key);
  }

  function unionBookmarkVideos(groups) {
    const byId = new Map();
    for (const group of groups || []) {
      for (const video of (group && group.videos) || []) {
        if (!video || !video.id || byId.has(String(video.id))) continue;
        byId.set(String(video.id), video);
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      const at = Number(a && a.postedAt) || 0;
      const bt = Number(b && b.postedAt) || 0;
      if (at !== bt) return bt - at;
      return 0;
    });
  }

  async function bookmarkPool(items, limit, worker) {
    const list = Array.isArray(items) ? items : [];
    const cap = Math.max(1, Number(limit) || 1);
    let next = 0;
    let active = 0;
    let peak = 0;
    async function run() {
      while (next < list.length) {
        const item = list[next++];
        active += 1;
        if (active > peak) peak = active;
        try { await worker(item); }
        finally { active -= 1; }
      }
    }
    const workers = Math.min(cap, list.length);
    if (workers > 0) await Promise.all(Array.from({ length: workers }, () => run()));
    return { peak };
  }

  function showRemoveBookmark(state) {
    const id = String(state && state.id || "");
    if (!/^\d{1,30}$/.test(id)) return false;
    if (state.removed) return false;
    if (state.view === "all" || state.view === "folder") return true;
    return !!(state.inCache || state.bookmarked);
  }

  function removeBookmarkPlan(id) {
    return { operation: "DeleteBookmark", method: "POST", variables: { tweetId: String(id || "").trim() } };
  }

  function createBookmarkPlan(id) {
    return { operation: "CreateBookmark", method: "POST", variables: { tweetId: String(id || "").trim() } };
  }

  function bookmarkMutationResult(response, field) {
    if (!response || typeof response.httpStatus !== "number" || response.httpStatus < 200 || response.httpStatus >= 300) {
      return { ok: false };
    }
    const body = response.body;
    if (body && Array.isArray(body.errors) && body.errors.length) return { ok: false };
    const data = body && body.data;
    if (!data || typeof data !== "object") return { ok: false };
    if (data[field] == null && data.tweet_bookmark_put == null && data.tweet_bookmark_delete == null && data.bookmark_tweet_put == null && data.bookmark_tweet_delete == null) {
      return { ok: Object.keys(data).length > 0 };
    }
    return { ok: true };
  }

  async function runBookmarkMutation(plan, transport) {
    const response = await transport({
      operation: plan.operation,
      method: plan.method,
      variables: plan.variables
    });
    const field = plan.operation === "CreateBookmark" ? "tweet_bookmark_put" : "tweet_bookmark_delete";
    return bookmarkMutationResult(response, field);
  }

  function bookmarkCacheWithout(cache, id) {
    const key = String(id || "");
    const folders = {};
    const source = (cache && cache.folders) || {};
    for (const folderId of Object.keys(source)) {
      folders[folderId] = (source[folderId] || []).filter((video) => video && String(video.id) !== key);
    }
    return {
      timeline: ((cache && cache.timeline) || []).filter((video) => video && String(video.id) !== key),
      folders
    };
  }

  function bookmarkListAfterRemove(videos, id, result) {
    if (!result || !result.ok) return videos || [];
    const key = String(id || "");
    return (videos || []).filter((video) => video && String(video.id) !== key);
  }

  // A menu near the right or bottom edge has to flip, and a phone gets a
  // bottom sheet so the panel cannot sit under the grid or off the screen.
  function anchoredMenuPlan(anchor, menu, viewport) {
    const box = anchor || { left: 0, right: 0, top: 0, bottom: 0 };
    const size = menu || {};
    const view = viewport || { width: 0, height: 0 };
    const vw = Math.max(0, Number(view.width) || 0);
    const vh = Math.max(0, Number(view.height) || 0);
    const margin = 8;
    const maxHeight = Math.max(56, Math.min(Math.round(vh * 0.7), vh - margin * 2));
    if (vw > 0 && vw < 600) {
      return { mode: "sheet", left: 0, top: 0, width: vw, maxHeight: maxHeight };
    }
    const width = Math.max(160, Math.min(Number(size.width) || 220, Math.max(160, vw - margin * 2)));
    const height = Math.max(48, Math.min(Number(size.height) || 64, maxHeight));
    let left = Number(box.left) || 0;
    const right = Number(box.right) || left;
    if (left + width > vw - margin) left = right - width;
    if (left < margin) left = margin;
    if (left + width > vw - margin) left = Math.max(margin, vw - width - margin);
    let top = (Number(box.bottom) || 0) + 6;
    const above = (Number(box.top) || 0) - height - 6;
    if (top + height > vh - margin) top = above;
    if (top < margin) top = margin;
    if (top + height > vh - margin) top = Math.max(margin, vh - height - margin);
    return { mode: "popup", left: left, top: top, width: width, maxHeight: Math.max(48, vh - top - margin) };
  }

  // The top Bookmarks tab is gone. The inline button opens the bookmarks feed
  // until that feed is already on screen, then it shows or hides folders.
  function bookmarksToggleAction(state) {
    const path = String(state && state.path || "");
    const view = String(state && state.view || "");
    const onBookmarks = view === "all" || view === "folder" || path === "/i/bookmarks" || path.indexOf("/i/bookmarks/") === 0;
    return onBookmarks ? "toggle" : "open";
  }

  // Opening Bookmarks shows the folder row under the button. A later tap on
  // that same view hides or shows the row. A narrow screen must not close it.
  function bookmarkTapPlan(state) {
    const action = bookmarksToggleAction({ path: state && state.path, view: state && state.view });
    const folderMode = !!(state && state.folderMode);
    const collapsed = !!(state && state.collapsed);
    if (!folderMode) {
      return { action: action, showFolders: false, loadAll: action === "open", navigate: false };
    }
    if (action === "toggle") {
      return { action: "toggle", showFolders: collapsed, loadAll: false, navigate: false };
    }
    return { action: "open", showFolders: true, loadAll: true, navigate: false };
  }

  // X's web app deletes a folder with DeleteBookmarkFolder and
  // { bookmark_collection_id }. That call does not unbookmark the posts.
  // Unbookmarking is a separate DeleteBookmark. The posts stay in All Bookmarks.
  function deleteBookmarkFolderPlan(id) {
    return {
      operation: "DeleteBookmarkFolder",
      method: "POST",
      variables: { bookmark_collection_id: String(id || "").trim() }
    };
  }

  function deleteBookmarkFolderResult(response) {
    const error = "X couldn't delete that folder.";
    if (!response || typeof response.httpStatus !== "number" || response.httpStatus < 200 || response.httpStatus >= 300) {
      return { ok: false, error: error };
    }
    const body = response.body;
    if (body && Array.isArray(body.errors) && body.errors.length) return { ok: false, error: error };
    const value = body && body.data && body.data.bookmark_collection_delete;
    if (value == null || value === false || value === "") return { ok: false, error: error };
    return { ok: true, error: "" };
  }

  function folderDeleteConfirm(name) {
    const label = String(name || "").replace(/\s+/g, " ").trim();
    return {
      title: "Delete this folder?",
      detail: label
        ? "Only the folder \"" + label + "\" is removed. Bookmarked posts are not deleted. They stay in All Bookmarks."
        : "Only the folder is removed. Bookmarked posts are not deleted. They stay in All Bookmarks.",
      confirm: "Delete",
      cancel: "Cancel"
    };
  }

  function foldersAfterDelete(folders, id) {
    const key = String(id || "");
    return (folders || []).filter((folder) => folder && String(folder.id) !== key);
  }

  // X web adds a bookmarked post to a folder with bookmarkTweetToFolder.
  // The body variables are tweet_id and bookmark_collection_id. Success is
  // data.bookmark_collection_tweet_put === "Done". Closing the picker does
  // not send this request, so the post stays in All Bookmarks.
  function folderAddPlan(tweetId, folderId) {
    return {
      operation: "bookmarkTweetToFolder",
      method: "POST",
      variables: {
        tweet_id: String(tweetId || "").trim(),
        bookmark_collection_id: String(folderId || "").trim()
      }
    };
  }

  function folderAddResult(response, folderName) {
    const label = String(folderName || "").replace(/\s+/g, " ").trim();
    const error = label ? "Couldn't add that to " + label + "." : "Couldn't add that to the folder.";
    if (!response || typeof response.httpStatus !== "number" || response.httpStatus < 200 || response.httpStatus >= 300) {
      return { ok: false, error: error };
    }
    const body = response.body;
    if (body && Array.isArray(body.errors) && body.errors.length) return { ok: false, error: error };
    if (!bookmarkAddOk(body)) return { ok: false, error: error };
    return { ok: true, error: "" };
  }

  function bookmarkFolderOfferPlan(state) {
    if (state && state.bookmarked) return { action: "remove", show: false, folders: [], note: "" };
    if (!state || !state.bookmarkOk) {
      return { action: "error", show: false, folders: [], note: "Couldn't bookmark that video." };
    }
    const folders = [];
    for (const folder of state.folders || []) {
      if (!folder || folder.id == null) continue;
      const name = String(folder.name || "").replace(/\s+/g, " ").trim();
      const id = String(folder.id).trim();
      if (!name || !id) continue;
      folders.push({ id: id, name: name });
    }
    if (!folders.length) return { action: "plain", show: false, folders: [], note: "Bookmarked" };
    return { action: "pick", show: true, folders: folders, note: "" };
  }

  function folderListRefreshPlan(view, openId, addedId) {
    const added = String(addedId || "");
    return {
      dropId: added,
      reload: view === "folder" && added !== "" && String(openId || "") === added
    };
  }

  function folderPickerDismissPlan() {
    return { add: false, keepBookmark: true };
  }

  // @name and from:name are a channel. A single word might be a handle.
  // Anything else stays a video search. filter:native_video is added once.
  function videoSearchPlan(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    const stripped = text.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
    const from = stripped.match(/^from:@?([A-Za-z0-9_]{1,15})$/i);
    if (from) return { kind: "channel", handle: from[1], query: "" };
    const at = stripped.match(/^@([A-Za-z0-9_]{1,15})$/);
    if (at) return { kind: "channel", handle: at[1], query: "" };
    const bare = stripped.match(/^([A-Za-z0-9_]{1,15})$/);
    if (bare) return { kind: "maybe-channel", handle: bare[1], query: bare[1] + " filter:native_video" };
    if (!text) return { kind: "videos", handle: "", query: "filter:native_video" };
    const query = /filter:native_video/i.test(text) ? text : text + " filter:native_video";
    return { kind: "videos", handle: "", query };
  }

  function channelMatchesFromTypeahead(body) {
    const users = body && Array.isArray(body.users) ? body.users : [];
    const out = [];
    const seen = new Set();
    for (const user of users) {
      const handle = String(user && (user.screen_name || user.screenName) || "").replace(/^@+/, "").trim();
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) continue;
      const key = handle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const avatar = String((user && (user.profile_image_url_https || user.profile_image_url)) || "").trim();
      out.push({
        handle: handle,
        name: String(user && user.name || "").replace(/\s+/g, " ").trim(),
        avatar: /^https:\/\//i.test(avatar) ? avatar.slice(0, 500) : ""
      });
      if (out.length >= 8) break;
    }
    return out;
  }

  // An @handle search is one list: the channel and its newest video first,
  // then other people's videos that name the account or link to it.
  function channelViewQueries(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    return {
      from: "from:" + clean + " filter:native_video",
      mentions: "(@" + clean + " OR url:x.com/" + clean + " OR url:twitter.com/" + clean + ") -from:" + clean + " filter:native_video",
      fromFeed: "live",
      mentionsFeed: "top"
    };
  }

  function channelViewPlan(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    const stripped = text.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
    const from = stripped.match(/^from:@?([A-Za-z0-9_]{1,15})$/i);
    if (from) return { show: true, mode: "from", handle: from[1] };
    const mention = stripped.match(/^\(@([A-Za-z0-9_]{1,15})\b/i);
    const excluded = stripped.match(/-from:@?([A-Za-z0-9_]{1,15})\b/i);
    if (mention && excluded && mention[1].toLowerCase() === excluded[1].toLowerCase() && /url:x\.com\//i.test(stripped)) {
      return { show: true, mode: "mentions", handle: mention[1] };
    }
    return { show: false, mode: "", handle: "" };
  }

  function channelProfileFromBody(body) {
    const base = studioProfileFromBody(body);
    const result = body && body.data && body.data.user && body.data.user.result;
    const user = result && (result.legacy || result.core || result.rest_id) ? result : (result && result.result) || null;
    const legacy = user && user.legacy || {};
    const avatar = user && ((user.avatar && user.avatar.image_url) || legacy.profile_image_url_https) || "";
    return {
      userId: base.userId,
      handle: base.handle,
      name: base.name,
      avatar: /^https:\/\//i.test(String(avatar)) ? String(avatar).slice(0, 500) : ""
    };
  }

  // Flags the media timeline accepts. The small set used for bookmarks is not
  // enough here: X answers UserMedia with "features cannot be null" and an
  // empty body, so the channel card appears and the account's videos do not.
  function channelTimelineFeatures() {
    return {
      rweb_video_screen_enabled: false,
      rweb_cashtags_enabled: true,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      responsive_web_profile_redirect_enabled: true,
      rweb_tipjar_consumption_enabled: false,
      verified_phone_label_enabled: false,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      premium_content_api_read_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_grok_analyze_button_fetch_trends_enabled: false,
      responsive_web_grok_analyze_post_followups_enabled: true,
      rweb_cashtags_composer_attachment_enabled: true,
      responsive_web_jetfuel_frame: true,
      responsive_web_grok_share_attachment_enabled: true,
      responsive_web_grok_annotations_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      rweb_conversational_replies_downvote_enabled: false,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      content_disclosure_indicator_enabled: true,
      content_disclosure_ai_generated_indicator_enabled: true,
      responsive_web_grok_show_grok_translated_post: true,
      responsive_web_grok_analysis_button_from_backend: true,
      post_ctas_fetch_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: false,
      responsive_web_grok_image_annotation_enabled: true,
      responsive_web_grok_imagine_annotation_enabled: true,
      responsive_web_grok_community_note_auto_translation_is_enabled: true,
      responsive_web_enhance_cards_enabled: false
    };
  }

  function missingFeatureNames(body) {
    const errors = body && Array.isArray(body.errors) ? body.errors : [];
    const names = [];
    for (const err of errors) {
      const msg = String(err && err.message || "");
      const match = msg.match(/features cannot be null:\s*([A-Za-z0-9_,\s-]+)/i);
      if (!match) continue;
      for (const part of match[1].split(",")) {
        const name = part.trim();
        if (/^[A-Za-z0-9_]+$/.test(name) && names.indexOf(name) === -1) names.push(name);
      }
    }
    return names;
  }

  function channelVideoStamp(video) {
    if (video && video.time) return video.time;
    return snowflakeMs(video && video.id);
  }

  // The channel card, then that account's two newest videos.
  function channelLeadPlan(profile, videos) {
    const handle = String(profile && profile.handle || "").replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return { show: false, channel: null, videos: [] };
    const list = (Array.isArray(videos) ? videos : []).filter((video) => video && video.id);
    list.sort((a, b) => channelVideoStamp(b) - channelVideoStamp(a));
    const avatar = String(profile.avatar || "");
    return {
      show: true,
      channel: {
        handle,
        name: String(profile.name || "").replace(/\s+/g, " ").trim(),
        avatar: /^https:\/\//i.test(avatar) ? avatar.slice(0, 500) : ""
      },
      videos: list.slice(0, 2).map((video) => ({
        id: String(video.id),
        url: video.url || "",
        handle: video.handle || ("@" + handle),
        name: video.name || profile.name || "",
        caption: String(video.caption || video.text || ""),
        poster: video.poster || "",
        avatar: video.avatar || "",
        duration: video.duration || "",
        views: video.views,
        likes: video.likes
      }))
    };
  }

  // People search uses the display name ("Alex Jones"), not the typed handle.
  function channelSuggestionTerm(profile) {
    const handle = String(profile && profile.handle || "").replace(/^@+/, "").trim();
    const name = String(profile && profile.name || "").replace(/\s+/g, " ").trim();
    if (name && name.toLowerCase() !== handle.toLowerCase()) return name;
    return handle;
  }

  // No videos, or only one, is too thin. Suggest other accounts from that name.
  function channelSuggestionPlan(profile, ownVideos, people) {
    const own = (Array.isArray(ownVideos) ? ownVideos : []).filter((video) => video && video.id);
    if (own.length >= 2) return [];
    const self = String(profile && profile.handle || "").replace(/^@+/, "").trim().toLowerCase();
    const out = [];
    const seen = new Set();
    for (const person of Array.isArray(people) ? people : []) {
      const handle = String(person && person.handle || "").replace(/^@+/, "").trim();
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) continue;
      const key = handle.toLowerCase();
      if (key === self || seen.has(key)) continue;
      seen.add(key);
      const avatar = String(person && person.avatar || "");
      out.push({
        handle,
        name: String(person && person.name || "").replace(/\s+/g, " ").trim(),
        avatar: /^https:\/\//i.test(avatar) ? avatar.slice(0, 500) : ""
      });
      if (out.length >= 4) break;
    }
    return out;
  }

  // The bar stays one row. Phone shows fewer chips than a desktop window.
  function pinnedBarLimit(width) {
    const w = Number(width);
    if (Number.isFinite(w) && w > 0 && w < 600) return 2;
    if (Number.isFinite(w) && w > 0 && w < 1024) return 3;
    if (Number.isFinite(w) && w > 0 && w < 1280) return 5;
    return 6;
  }

  function pinnedBarSlice(channels, limit) {
    const list = (Array.isArray(channels) ? channels : []).filter((channel) => channel && channel.handle);
    const n = Math.max(0, Math.floor(Number(limit) || 0));
    return {
      shown: list.slice(0, n),
      more: list.length > n,
      hidden: Math.max(0, list.length - n)
    };
  }

  function pinnedSearchPlan(channels, query) {
    const q = String(query || "").replace(/^@+/, "").trim().toLowerCase();
    const list = (Array.isArray(channels) ? channels : []).filter((channel) => channel && channel.handle);
    if (!q) return list.slice();
    return list.filter((channel) => {
      const handle = String(channel.handle || "").toLowerCase();
      const name = String(channel.name || "").toLowerCase();
      return handle.indexOf(q) !== -1 || name.indexOf(q) !== -1;
    });
  }

  function pinnedPanelGroups(channels, limit, query) {
    const list = (Array.isArray(channels) ? channels : []).filter((channel) => channel && channel.handle);
    const n = Math.max(0, Math.floor(Number(limit) || 0));
    return {
      onBar: pinnedSearchPlan(list.slice(0, n), query),
      more: pinnedSearchPlan(list.slice(n), query)
    };
  }

  function pinnedPlace(channels, fromHandle, index) {
    const list = (Array.isArray(channels) ? channels : []).filter((channel) => channel && channel.handle).map((channel) => ({
      handle: channel.handle,
      name: channel.name || "",
      avatar: channel.avatar || ""
    }));
    const fromKey = String(fromHandle || "").replace(/^@+/, "").toLowerCase();
    const from = list.findIndex((channel) => channel.handle.toLowerCase() === fromKey);
    if (from < 0) return list;
    const [item] = list.splice(from, 1);
    const at = Math.max(0, Math.min(list.length, Math.floor(Number(index) || 0)));
    list.splice(at, 0, item);
    return list;
  }

  function pinnedInsert(channels, channel) {
    const handle = String(channel && channel.handle || "").replace(/^@+/, "").trim();
    const list = (Array.isArray(channels) ? channels : []).filter((item) => item && item.handle).map((item) => ({
      handle: item.handle,
      name: item.name || "",
      avatar: item.avatar || ""
    })).filter((item) => !handle || item.handle.toLowerCase() !== handle.toLowerCase());
    if (!handle) return list;
    list.unshift({
      handle: handle,
      name: String(channel && channel.name || "").replace(/\s+/g, " ").trim(),
      avatar: String(channel && channel.avatar || "").trim()
    });
    return list;
  }

  function pinnedMove(channels, fromHandle, toHandle) {
    const list = (Array.isArray(channels) ? channels : []).filter((channel) => channel && channel.handle).map((channel) => ({
      handle: channel.handle,
      name: channel.name || "",
      avatar: channel.avatar || ""
    }));
    const fromKey = String(fromHandle || "").replace(/^@+/, "").toLowerCase();
    const toKey = String(toHandle || "").replace(/^@+/, "").toLowerCase();
    const from = list.findIndex((channel) => channel.handle.toLowerCase() === fromKey);
    const to = list.findIndex((channel) => channel.handle.toLowerCase() === toKey);
    if (from < 0 || to < 0 || from === to) return list;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    return list;
  }

  function unpinChannelConfirm(channel) {
    const handle = String(channel && channel.handle || "").replace(/^@+/, "").trim();
    return {
      title: handle ? "Unpin @" + handle + "?" : "Unpin this channel?",
      detail: "It leaves your pinned channels. You can pin it again later.",
      confirm: "Unpin",
      cancel: "Cancel"
    };
  }

  const LINK_RESERVED = {
    home: 1, explore: 1, notifications: 1, messages: 1, i: 1, search: 1,
    settings: 1, compose: 1, intent: 1, share: 1, hashtag: 1, login: 1, signup: 1
  };

  function displayUrlToHref(text) {
    const clean = String(text || "").trim();
    if (!clean || /[…\u2026]|\.\.\./.test(clean)) return "";
    if (/^https?:\/\//i.test(clean) && !/^https?:\/\/t\.co\//i.test(clean)) return clean;
    if (/^[\w.-]+\.[A-Za-z]{2,}([\/?#][^\s]*)?$/.test(clean)) return "https://" + clean;
    return "";
  }

  // Prefer X's expanded_url, then a full display_url, and only then t.co.
  function linkPlan(href, label, title) {
    const raw = String(href || "").trim();
    const shown = String(label || "").replace(/\s+/g, " ").trim();
    const titled = String(title || "").trim();
    if (/^javascript:/i.test(raw) || /^data:/i.test(raw)) return { kind: "text", text: shown || raw };
    let path = raw;
    try {
      if (/^https?:/i.test(raw)) {
        const url = new URL(raw);
        if (/^(?:www\.)?(?:x|twitter)\.com$/i.test(url.hostname)) path = url.pathname;
      }
    } catch { /* keep the raw href */ }
    const hash = path.match(/^\/hashtag\/([^/?#]+)/i);
    if (hash) {
      let tag = hash[1];
      try { tag = decodeURIComponent(tag); } catch { /* keep the raw tag */ }
      tag = tag.replace(/[^\w]/g, "");
      if (tag) return { kind: "hashtag", tag: tag, text: shown || "#" + tag };
    }
    const mention = path.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
    if (mention && !LINK_RESERVED[mention[1].toLowerCase()]) {
      return { kind: "mention", handle: mention[1], text: shown || "@" + mention[1] };
    }
    if (/^https?:\/\//i.test(raw)) {
      const expanded = /^https?:\/\//i.test(titled) && !/^https?:\/\/t\.co\//i.test(titled) ? titled : "";
      const displayed = displayUrlToHref(shown);
      const url = /^https?:\/\/t\.co\//i.test(raw) ? (expanded || displayed || raw) : raw;
      return { kind: "url", url: url, text: shown || url };
    }
    return { kind: "text", text: shown || raw };
  }

  function trimLinkedUrl(raw) {
    const src = String(raw || "");
    const closers = { ")": "(", "]": "[", "}": "{" };
    const openers = { "(": ")", "[": "]", "{": "}" };
    const stack = [];
    let end = 0;
    for (let i = 0; i < src.length; i++) {
      const ch = src.charAt(i);
      if (ch === "—" || ch === "–") break;
      if (openers[ch]) stack.push(ch);
      else if (closers[ch]) {
        if (stack.length && stack[stack.length - 1] === closers[ch]) stack.pop();
        else break;
      }
      end = i + 1;
    }
    return src.slice(0, end).replace(/[.,;:!?]+$/g, "");
  }

  function linkifyPlain(text) {
    const src = String(text || "");
    const re = /https?:\/\/[^\s]+|[@#][A-Za-z0-9_]{1,50}/g;
    const parts = [];
    let last = 0;
    let match;
    while ((match = re.exec(src))) {
      if (match.index > last) parts.push({ kind: "text", text: src.slice(last, match.index) });
      const raw = match[0];
      const token = /^https?:\/\//i.test(raw) ? trimLinkedUrl(raw) : raw.replace(/[),.;!?]+$/, "");
      const trail = raw.slice(token.length);
      if (/^https?:\/\/\S+/i.test(token)) parts.push({ kind: "url", url: token, text: token });
      else if (token.charAt(0) === "@" && token.length > 1 && token.length <= 16) {
        parts.push({ kind: "mention", handle: token.slice(1), text: token });
      } else if (token.charAt(0) === "#" && token.length > 1) {
        parts.push({ kind: "hashtag", tag: token.slice(1), text: token });
      } else parts.push({ kind: "text", text: raw });
      if (trail && token !== raw) parts.push({ kind: "text", text: trail });
      last = match.index + raw.length;
    }
    if (last < src.length) parts.push({ kind: "text", text: src.slice(last) });
    return parts;
  }

  // indices come from X's entities. expanded_url wins over the t.co url.
  function partsFromEntities(text, entities) {
    const src = String(text || "");
    const marks = [];
    const pack = entities || {};
    const urls = Array.isArray(pack.urls) ? pack.urls : [];
    const mentions = Array.isArray(pack.user_mentions) ? pack.user_mentions : [];
    const tags = Array.isArray(pack.hashtags) ? pack.hashtags : [];
    for (const url of urls) {
      const start = url && url.indices && url.indices[0];
      const end = url && url.indices && url.indices[1];
      if (typeof start !== "number" || typeof end !== "number" || end <= start) continue;
      const expanded = String(url.expanded_url || "");
      const display = String(url.display_url || "");
      const href = /^https?:\/\//i.test(expanded) && !/^https?:\/\/t\.co\//i.test(expanded)
        ? expanded
        : (displayUrlToHref(display) || String(url.url || src.slice(start, end)));
      marks.push({ start: start, end: end, kind: "url", url: href, text: display || src.slice(start, end) });
    }
    for (const mention of mentions) {
      const start = mention && mention.indices && mention.indices[0];
      const end = mention && mention.indices && mention.indices[1];
      const handle = String(mention && mention.screen_name || "").replace(/^@+/, "");
      if (typeof start !== "number" || typeof end !== "number" || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) continue;
      marks.push({ start: start, end: end, kind: "mention", handle: handle, text: src.slice(start, end) || "@" + handle });
    }
    for (const tag of tags) {
      const start = tag && tag.indices && tag.indices[0];
      const end = tag && tag.indices && tag.indices[1];
      const name = String(tag && (tag.text || tag.tag) || "").replace(/^#+/, "");
      if (typeof start !== "number" || typeof end !== "number" || !name) continue;
      marks.push({ start: start, end: end, kind: "hashtag", tag: name, text: src.slice(start, end) || "#" + name });
    }
    marks.sort((a, b) => a.start - b.start || a.end - b.end);
    const parts = [];
    let cursor = 0;
    for (const mark of marks) {
      if (mark.start < cursor || mark.end > src.length) continue;
      if (mark.start > cursor) parts.push({ kind: "text", text: src.slice(cursor, mark.start) });
      if (mark.kind === "url") parts.push({ kind: "url", url: mark.url, text: mark.text });
      else if (mark.kind === "mention") parts.push({ kind: "mention", handle: mark.handle, text: mark.text });
      else parts.push({ kind: "hashtag", tag: mark.tag, text: mark.text });
      cursor = mark.end;
    }
    if (!marks.length) return linkifyPlain(src);
    if (cursor < src.length) parts.push({ kind: "text", text: src.slice(cursor) });
    return parts;
  }

  function pinnedAvatarUrl(url) {
    const text = String(url || "").trim();
    return /^https:\/\//i.test(text) ? text.slice(0, 500) : "";
  }

  function pinnedNeedsProfile(channel) {
    if (!channel || !channel.handle) return false;
    const name = String(channel.name || "").replace(/\s+/g, " ").trim();
    return !name || !pinnedAvatarUrl(channel.avatar);
  }

  function pinnedLabel(channel) {
    const handle = String(channel && channel.handle || "").replace(/^@+/, "").trim();
    const name = String(channel && channel.name || "").replace(/\s+/g, " ").trim();
    const at = handle ? "@" + handle : "";
    return { label: name || at, tip: at || name };
  }

  function pinnedInitial(channel) {
    const label = String(pinnedLabel(channel).label || "").replace(/^@+/, "");
    const letter = label.charAt(0);
    return letter ? letter.toUpperCase() : "?";
  }

  function pinnedProfileMerge(channel, profile) {
    const handle = String(channel && channel.handle || "").replace(/^@+/, "").trim();
    const name = String(profile && profile.name || "").replace(/\s+/g, " ").trim();
    const avatar = pinnedAvatarUrl(profile && profile.avatar);
    const currentName = String(channel && channel.name || "").replace(/\s+/g, " ").trim();
    return {
      handle: handle,
      name: name || currentName,
      avatar: avatar || pinnedAvatarUrl(channel && channel.avatar)
    };
  }

  function postComposerUrl() {
    return "https://x.com/compose/post";
  }

  function postComposerStillOpen(url) {
    let parsed;
    try { parsed = new URL(String(url || ""), "https://x.com"); } catch { return false; }
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "x.com" && host !== "twitter.com") return false;
    const path = parsed.pathname || "/";
    return path === "/compose" || path.indexOf("/compose/") === 0;
  }

  function postComposerFinished(url) {
    const text = String(url || "").trim();
    if (!text || text === "about:blank") return false;
    return !postComposerStillOpen(text);
  }

  function postComposerSent(url) {
    if (!postComposerFinished(url)) return false;
    let parsed;
    try { parsed = new URL(String(url || ""), "https://x.com"); } catch { return false; }
    const path = parsed.pathname || "/";
    if (path === "/" || path === "/home" || path === "/home/") return true;
    return /\/status\/\d+(?:\/|$)/.test(path);
  }

  function postComposerPopupPlan(win) {
    const width = 700;
    const height = 800;
    const outerW = Number(win && (win.outerWidth != null ? win.outerWidth : win.width)) || 1280;
    const outerH = Number(win && (win.outerHeight != null ? win.outerHeight : win.height)) || 900;
    const originX = Number(win && (win.screenX != null ? win.screenX : win.left));
    const originY = Number(win && (win.screenY != null ? win.screenY : win.top));
    const left = Math.round((Number.isFinite(originX) ? originX : 0) + (outerW - width) / 2);
    const top = Math.round((Number.isFinite(originY) ? originY : 0) + (outerH - height) / 2);
    return {
      url: postComposerUrl(),
      width: width,
      height: height,
      left: left,
      top: top,
      features: "popup=yes,width=" + width + ",height=" + height + ",left=" + left + ",top=" + top
    };
  }

  // "0.0.0" is the desktop storage shim's stand-in before the shell version arrives.
  function versionLabel(version) {
    const text = String(version == null ? "" : version).trim();
    if (!/^\d+\.\d+\.\d+$/.test(text) || text === "0.0.0") return "";
    return "Version " + text;
  }

  /* READ_MODE_START */
  const SS_VIEW_MODE = "xvt:viewMode";

  function normalizeViewMode(value) {
    const mode = String(value || "").toLowerCase();
    if (mode === "read") return "read";
    if (mode === "mosaic") return "mosaic";
    return "watch";
  }

  function viewModeLabel(mode) {
    const next = normalizeViewMode(mode);
    if (next === "read") return "Read";
    if (next === "mosaic") return "Mosaic";
    return "Watch";
  }

  function preservePostText(text) {
    return String(text == null ? "" : text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/(https?:\/\/)[ \t]*\n+[ \t]*/gi, "$1")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^\s+/, "")
      .replace(/\s+$/, "");
  }

  function tweetNoteResult(tweet) {
    if (!tweet || typeof tweet !== "object") return null;
    const packed = tweet.note_tweet && tweet.note_tweet.note_tweet_results && tweet.note_tweet.note_tweet_results.result;
    if (packed && typeof packed === "object") return packed;
    if (tweet.note_tweet && typeof tweet.note_tweet === "object" && (tweet.note_tweet.text || tweet.note_tweet.full_text)) {
      return tweet.note_tweet;
    }
    if (tweet.note_post && typeof tweet.note_post === "object" && (tweet.note_post.text || tweet.note_post.full_text)) {
      return tweet.note_post;
    }
    return null;
  }

  function tweetUrlEntities(tweet) {
    const urls = [];
    const seen = new Set();
    const push = (pack) => {
      const list = pack && Array.isArray(pack.urls) ? pack.urls : [];
      for (let i = 0; i < list.length; i++) {
        const item = list[i] || {};
        const key = String(item.url || "") + "|" + String(item.expanded_url || "");
        if (!item.url || seen.has(key)) continue;
        seen.add(key);
        urls.push(item);
      }
    };
    const note = tweetNoteResult(tweet);
    push(note && note.entity_set);
    push(note && note.entities);
    const legacy = tweet && tweet.legacy || {};
    push(legacy.entities);
    push(tweet && tweet.entities);
    return urls.length ? { urls: urls } : null;
  }

  function expandTweetUrls(text, entities) {
    let out = String(text || "");
    const urls = entities && Array.isArray(entities.urls) ? entities.urls : [];
    for (let i = 0; i < urls.length; i++) {
      const item = urls[i] || {};
      const shortUrl = String(item.url || "");
      const expanded = String(item.expanded_url || item.unwound_url || "");
      if (!shortUrl || !/^https?:\/\//i.test(expanded) || /^https?:\/\/t\.co\//i.test(expanded)) continue;
      if (out.indexOf(shortUrl) !== -1) out = out.split(shortUrl).join(expanded);
    }
    return out;
  }

  // Long posts keep the full body on note_tweet. legacy.full_text is only the
  // 280-character preview, so Read must prefer the note whenever it is present.
  function tweetFullText(tweet) {
    const note = tweetNoteResult(tweet);
    const noteText = note && (note.text || note.full_text);
    if (noteText) return String(noteText);
    const legacy = tweet && tweet.legacy || {};
    const details = tweet && tweet.details || {};
    return String(
      details.full_text || legacy.full_text || tweet && tweet.full_text || tweet && tweet.text || ""
    );
  }

  function decodeHtmlEntities(text) {
    return String(text == null ? "" : text)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function tweetDisplayText(tweet) {
    return decodeHtmlEntities(preservePostText(expandTweetUrls(tweetFullText(tweet), tweetUrlEntities(tweet))));
  }

  function readNodeHidden(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hidden) return true;
    const get = node.getAttribute ? (name) => node.getAttribute(name) : () => null;
    if (get("aria-hidden") === "true" || get("hidden") != null) return true;
    if (get("data-testid") === "tweet-text-show-more-link") return true;
    const label = String(node.textContent || "").replace(/\s+/g, " ").trim();
    return /^(Show more|Show less)$/i.test(label) && (!node.childNodes || node.childNodes.length <= 2);
  }

  function readInlineText(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.textContent || "";
    if (node.nodeType !== 1 || readNodeHidden(node)) return "";
    if (node.tagName === "BR") return "\n";
    if (node.tagName === "IMG") return node.alt || (node.getAttribute && node.getAttribute("alt")) || "";
    let out = "";
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) out += readInlineText(kids[i]);
    return out;
  }

  function readLinkLabel(anchor) {
    const joined = readInlineText(anchor).replace(/\u00a0/g, " ").replace(/[ \t]*\n+[ \t]*/g, "").trim();
    const compact = joined.replace(/\s+/g, "");
    if (/^https?:\/\//i.test(compact) || /^[\w.-]+\.[A-Za-z]{2,}([\/?#][^\s]*)?$/.test(compact)) return compact;
    return joined.replace(/\s+/g, " ");
  }

  function readPartsFromNode(root) {
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.textContent) parts.push({ kind: "text", text: node.textContent });
        return;
      }
      if (node.nodeType !== 1 || readNodeHidden(node)) return;
      if (node.tagName === "BR") {
        parts.push({ kind: "text", text: "\n" });
        return;
      }
      if (node.tagName === "A") {
        const expanded = (node.getAttribute && (node.getAttribute("data-expanded-url") || node.getAttribute("title"))) || "";
        parts.push(linkPlan((node.getAttribute && node.getAttribute("href")) || "", readLinkLabel(node), expanded));
        return;
      }
      if (node.tagName === "IMG") {
        const alt = node.alt || (node.getAttribute && node.getAttribute("alt")) || "";
        if (alt) parts.push({ kind: "text", text: alt });
        return;
      }
      if (node.tagName === "LI") {
        const item = preservePostText(readInlineText(node)).replace(/^•\s*/, "");
        if (item) parts.push({ kind: "text", text: (parts.length ? "\n" : "") + "• " + item });
        return;
      }
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
    };
    walk(root);
    return parts.filter((part) => part && (part.text || part.url || part.handle || part.tag));
  }

  function readPlainTextFromNode(root) {
    return preservePostText(readPartsFromNode(root).map((part) => part && part.text || "").join(""));
  }

  function readTextLooksTruncated(text) {
    const value = String(text || "");
    return value.length >= 250 && value.length <= 300;
  }

  function articleReadTruncated(article) {
    if (!article || typeof article.querySelector !== "function") return false;
    if (article.querySelector('[data-testid="tweet-text-show-more-link"]')) return true;
    const nodes = article.querySelectorAll ? article.querySelectorAll("button, [role='button'], [role='link'], span, a") : [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.closest && node.closest('[data-testid="tweetText"]')) continue;
      const label = String(node.textContent || "").replace(/\s+/g, " ").trim();
      if (label === "Show more") return true;
    }
    return false;
  }

  function mediaToggleLabel(counts, expanded) {
    const photos = Math.max(0, Number(counts && counts.photos) || 0);
    const videos = Math.max(0, Number(counts && counts.videos) || 0);
    if (!photos && !videos) return "";
    const photoWord = photos === 1 ? "photo" : "photos";
    const videoWord = videos === 1 ? "video" : "videos";
    let noun = "";
    if (photos && videos) {
      noun = (photos === 1 ? "photo" : photos + " photos") + " and " + (videos === 1 ? "video" : videos + " videos");
    } else if (photos) {
      noun = photos === 1 ? "photo" : photos + " photos";
    } else {
      noun = videos === 1 ? "video" : videos + " videos";
    }
    return (expanded ? "Hide " : "Show ") + noun;
  }

  function mediaUrlKey(url) {
    const raw = String(url || "").trim();
    if (!/^https?:\/\//i.test(raw)) return "";
    try {
      const parsed = new URL(raw);
      return (parsed.hostname + parsed.pathname).toLowerCase();
    } catch {
      return raw.split("#")[0].split("?")[0].toLowerCase();
    }
  }

  function isVideoThumbUrl(url) {
    return /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|video_thumb)/i.test(String(url || ""));
  }

  function readGalleryPhotos(post) {
    const posterKey = mediaUrlKey(post && post.videoPoster);
    const photos = [];
    const seen = new Set();
    for (const src of Array.isArray(post && post.photos) ? post.photos : []) {
      const url = String(src || "").trim();
      if (!/^https?:\/\//i.test(url) || isVideoThumbUrl(url)) continue;
      const key = mediaUrlKey(url) || url;
      if (posterKey && key === posterKey) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      photos.push(url);
    }
    return photos;
  }

  function mediaCounts(post) {
    const photos = Array.isArray(post && post.photos)
      ? readGalleryPhotos(post).length
      : Math.max(0, Number(post && post.photoCount) || 0);
    const videos = post && (post.hasVideo || post.videoPoster || (Array.isArray(post.videos) && post.videos.length))
      ? Math.max(1, Array.isArray(post.videos) ? post.videos.length : 1)
      : Math.max(0, Number(post && post.videoCount) || 0);
    return { photos: photos, videos: videos };
  }

  function clipRead(value, max) {
    return String(value == null ? "" : value).replace(/[^\S\n]+/g, " ").trim().slice(0, max);
  }

  function snapshotReadPost(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const photos = [];
    const seenPhoto = new Set();
    const posterKey = mediaUrlKey(raw.videoPoster);
    for (const src of Array.isArray(raw.photos) ? raw.photos : []) {
      const url = String(src || "").trim().slice(0, 500);
      if (!/^https?:\/\//i.test(url) || isVideoThumbUrl(url)) continue;
      const key = mediaUrlKey(url) || url;
      if (posterKey && key === posterKey) continue;
      if (seenPhoto.has(key) || seenPhoto.has(url)) continue;
      seenPhoto.add(key);
      seenPhoto.add(url);
      photos.push(url);
      if (photos.length >= 8) break;
    }
    const quoteRaw = raw.quote && typeof raw.quote === "object" ? raw.quote : null;
    const quote = quoteRaw ? {
      name: clipRead(quoteRaw.name, 80),
      handle: clipRead(quoteRaw.handle, 40),
      avatar: String(quoteRaw.avatar || "").trim().slice(0, 500),
      text: preservePostText(quoteRaw.text).slice(0, 4000),
      photos: (Array.isArray(quoteRaw.photos) ? quoteRaw.photos : []).map((src) => String(src || "").trim().slice(0, 500)).filter((url) => /^https?:\/\//i.test(url)).slice(0, 4),
      hasVideo: !!quoteRaw.hasVideo,
      videoPoster: String(quoteRaw.videoPoster || "").trim().slice(0, 500)
    } : null;
    return {
      id: id,
      url: clipRead(raw.url, 300),
      handle: clipRead(raw.handle, 40),
      name: clipRead(raw.name, 80),
      avatar: String(raw.avatar || "").trim().slice(0, 500),
      timeText: clipRead(raw.timeText, 40),
      datetime: clipRead(raw.datetime, 40),
      text: preservePostText(raw.text).slice(0, 12000),
      title: clipRead(raw.title, 200),
      longform: !!raw.longform || !!clipRead(raw.title, 200),
      photos: photos,
      hasVideo: !!raw.hasVideo,
      videoPoster: String(raw.videoPoster || "").trim().slice(0, 500),
      duration: clipRead(raw.duration, 16),
      quote: quote && (quote.text || quote.name || quote.handle || quote.avatar || quote.photos.length || quote.hasVideo || quote.videoPoster) ? quote : null,
      repostedBy: raw.repostedBy && typeof raw.repostedBy === "object" && (raw.repostedBy.name || raw.repostedBy.handle || raw.repostedBy.avatar) ? {
        name: clipRead(raw.repostedBy.name, 80),
        handle: clipRead(raw.repostedBy.handle, 40),
        avatar: String(raw.repostedBy.avatar || "").trim().slice(0, 500)
      } : null,
      replyToId: /^\d{1,30}$/.test(String(raw.replyToId || "")) ? String(raw.replyToId) : "",
      conversationId: /^\d{1,30}$/.test(String(raw.conversationId || "")) ? String(raw.conversationId) : "",
      replyingTo: clipRead(raw.replyingTo, 40),
      replies: raw.replies == null ? 0 : Math.max(0, Number(raw.replies) || 0),
      reposts: raw.reposts == null ? 0 : Math.max(0, Number(raw.reposts) || 0),
      likes: raw.likes == null ? 0 : Math.max(0, Number(raw.likes) || 0),
      countsKnown: raw.countsKnown === true && raw.replies != null && raw.reposts != null && raw.likes != null,
      liked: !!raw.liked,
      reposted: !!raw.reposted,
      lang: clipRead(raw.lang, 16)
    };
  }

  function handleKey(handle) {
    return String(handle || "").replace(/^@+/, "").trim().toLowerCase();
  }

  function canJoinReadThread(prev, next) {
    const a = snapshotReadPost(prev);
    const b = snapshotReadPost(next);
    if (!a || !b) return false;
    if (!handleKey(a.handle) || handleKey(a.handle) !== handleKey(b.handle)) return false;
    if (b.replyToId && b.replyToId === a.id) return true;
    if (a.conversationId && b.conversationId && a.conversationId === b.conversationId) return true;
    const reply = handleKey(b.replyingTo);
    if (reply && reply === handleKey(a.handle)) return true;
    return false;
  }

  function groupReadThreads(posts) {
    const list = Array.isArray(posts) ? posts : [];
    const groups = [];
    for (const raw of list) {
      const post = snapshotReadPost(raw);
      if (!post) continue;
      const last = groups[groups.length - 1];
      if (last && canJoinReadThread(last.posts[last.posts.length - 1], post)) {
        last.posts.push(post);
        last.kind = "thread";
        continue;
      }
      groups.push({
        kind: post.longform ? "longform" : "post",
        posts: [post]
      });
    }
    return groups;
  }

  function readSearchPlan(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    const stripped = text.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
    const from = stripped.match(/^from:@?([A-Za-z0-9_]{1,15})$/i);
    if (from) return { kind: "profile", handle: from[1], query: "" };
    const at = stripped.match(/^@([A-Za-z0-9_]{1,15})$/);
    if (at) return { kind: "profile", handle: at[1], query: "" };
    if (!stripped) return { kind: "home", handle: "", query: "" };
    return { kind: "search", handle: "", query: stripped };
  }

  function readSaveSnapshot(post) {
    const snap = snapshotReadPost(post);
    if (!snap) return null;
    return {
      id: snap.id,
      url: snap.url,
      handle: snap.handle,
      name: snap.name,
      caption: snap.title || snap.text,
      poster: snap.photos[0] || snap.videoPoster || "",
      avatar: snap.avatar,
      duration: snap.hasVideo ? (snap.duration || "Video") : "",
      timeText: snap.timeText
    };
  }

  function formatQuietCount(n) {
    const value = Math.max(0, Number(n) || 0);
    if (value >= 1e6) return (Math.round(value / 1e5) / 10).toString().replace(/\.0$/, "") + "M";
    if (value >= 1e3) return (Math.round(value / 1e2) / 10).toString().replace(/\.0$/, "") + "K";
    return String(value);
  }

  function parseEngagementCount(src) {
    const text = String(src || "").replace(/,/g, "").trim();
    if (!text) return null;
    const groups = text.match(/\d+(?:\.\d+)?\s*[KMB]?/gi) || [];
    if (groups.length !== 1) return null;
    const compact = groups[0].match(/(\d+(?:\.\d+)?)\s*([KMB])\b/i);
    if (compact && Number(compact[1]) < 1000) {
      const mult = { k: 1e3, m: 1e6, b: 1e9 }[compact[2].toLowerCase()] || 1;
      return Math.round(Number(compact[1]) * mult);
    }
    const plain = groups[0].match(/(\d+(?:\.\d+)?)/);
    if (!plain) return null;
    const value = Number(plain[1]);
    return Number.isFinite(value) ? Math.round(value) : null;
  }

  function readCountLooksConcatenated(prev, next) {
    const before = Math.max(0, Number(prev) || 0);
    const after = Math.max(0, Number(next) || 0);
    if (!(before > 0) || !(after > before)) return false;
    const prevDigits = String(Math.round(before));
    const nextDigits = String(Math.round(after));
    return nextDigits.indexOf(prevDigits) === 0 && after > before * 10;
  }

  const readCountById = new Map();

  function rememberReadCounts(id, counts) {
    const key = String(id || "");
    if (!/^\d{1,30}$/.test(key)) return null;
    const prev = readCountById.get(key) || { replies: null, reposts: null, likes: null, views: null, locked: false, known: false };
    const ids = counts && Array.isArray(counts.ids) ? counts.ids.map(String) : [];
    const matched = !!(counts && counts.structured && counts.matched && (String(counts.restId || "") === key || ids.indexOf(key) !== -1));
    if (!matched) return prev;
    const next = {
      replies: prev.replies,
      reposts: prev.reposts,
      likes: prev.likes,
      views: prev.views,
      locked: false,
      known: false
    };
    let parsed = 0;
    for (const field of ["replies", "reposts", "likes", "views"]) {
      if (!counts || counts[field] == null || counts[field] === "") continue;
      const value = Math.max(0, Number(counts[field]) || 0);
      if (!Number.isFinite(value)) continue;
      next[field] = value;
      parsed++;
    }
    if (parsed && next.replies != null && next.reposts != null && next.likes != null) {
      next.locked = true;
      next.known = true;
    }
    readCountById.set(key, next);
    return next;
  }

  function readCountScanPlan(prev, sample) {
    const key = String(sample && sample.id || "1");
    const had = readCountById.has(key) ? readCountById.get(key) : null;
    if (prev) readCountById.set(key, prev);
    else readCountById.delete(key);
    const next = rememberReadCounts(key, sample);
    if (had) readCountById.set(key, had);
    else readCountById.delete(key);
    return next;
  }

  function readAuthorNameOk(name, handle) {
    const text = String(name || "").replace(/\s+/g, " ").trim();
    if (!text) return false;
    if (/^@/.test(text)) return false;
    if (/^(live|broadcast|pinned|promoted|ad)$/i.test(text)) return false;
    if (/^(now|\d+\s*[smhdw]|\d{1,2}:\d{2}(?:\s*[ap]m)?)$/i.test(text)) return false;
    if (/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?$/i.test(text)) return false;
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return false;
    return true;
  }

  function countNoun(count, singular, plural) {
    const raw = count;
    const numeric = typeof raw === "number" ? raw : Number(String(raw == null ? "" : raw).replace(/,/g, ""));
    const compact = typeof raw === "string" && raw.trim() && !Number.isFinite(Number(String(raw).replace(/,/g, "")));
    const shown = compact ? String(raw).trim() : formatQuietCount(Number.isFinite(numeric) ? numeric : 0);
    const one = !compact && Number.isFinite(numeric) && Math.abs(numeric) === 1;
    const many = plural || (/[^aeiou]y$/i.test(singular) ? singular.slice(0, -1) + "ies" : singular + "s");
    return shown + " " + (one ? singular : many);
  }

  function readMetricLine(post) {
    if (!post || post.countsKnown !== true) return "";
    const snap = snapshotReadPost(post) || { replies: 0, reposts: 0, likes: 0 };
    if (post.countsKnown !== true) return "";
    return countNoun(snap.replies, "reply") + " · " + countNoun(snap.reposts, "repost") + " · " + countNoun(snap.likes, "like");
  }

  function readArticleClickOpensDetail(info) {
    const state = info && typeof info === "object" ? info : {};
    if (state.fromRepliesButton) return true;
    if (state.selecting) return false;
    if (state.interactive) return false;
    return true;
  }

  function readDetailEscapeAction(state) {
    const next = state && typeof state === "object" ? state : {};
    if (next.lightbox || next.pinMenu || next.saveMenu || next.helpOpen || next.folderMenu) return "keep";
    if (next.detailOpen) return "back-to-read";
    return "none";
  }

  function readDetailBackState(scrollTop) {
    return { scrollTop: Math.max(0, Number(scrollTop) || 0) };
  }

  function readDetailNavPlan(posts, currentId) {
    const list = [];
    const seen = new Set();
    for (const post of Array.isArray(posts) ? posts : []) {
      const id = String(post && post.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push(id);
    }
    const id = String(currentId || "").trim();
    const index = id ? list.indexOf(id) : -1;
    if (index < 0) {
      return {
        inList: false,
        index: -1,
        total: list.length,
        prevId: "",
        nextId: "",
        canPrev: false,
        canNext: false,
        label: ""
      };
    }
    return {
      inList: true,
      index: index,
      total: list.length,
      prevId: index > 0 ? list[index - 1] : "",
      nextId: index < list.length - 1 ? list[index + 1] : "",
      canPrev: index > 0,
      canNext: index < list.length - 1,
      label: (index + 1) + " of " + list.length
    };
  }

  function readDetailNavKeyAction(state) {
    const next = state && typeof state === "object" ? state : {};
    if (!next.detailOpen) return "none";
    if (next.typing || next.modalOpen) return "none";
    const key = String(next.key || "");
    if (key === "ArrowLeft") return "prev";
    if (key === "ArrowRight") return "next";
    return "none";
  }

  function readRepliesCopy(kind) {
    if (kind === "loading") return { title: "Loading replies…", sub: "Fetching comments for this post." };
    if (kind === "empty") return { title: "No replies yet", sub: "When people reply to this post, they will show up here." };
    if (kind === "error") return { title: "Replies couldn't be loaded", sub: "Open on X to see the conversation." };
    return { title: "Replies", sub: "" };
  }

  function snapshotReadReply(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const handle = clipRead(raw.handle, 40);
    const cleanHandle = String(handle || "").replace(/^@+/, "");
    return {
      id: id,
      url: clipRead(raw.url, 300) || (cleanHandle ? "https://x.com/" + cleanHandle + "/status/" + id : "https://x.com/i/status/" + id),
      handle: handle ? (handle.charAt(0) === "@" ? handle : "@" + handle) : "",
      name: clipRead(raw.name, 80),
      avatar: String(raw.avatar || "").trim().slice(0, 500),
      timeText: clipRead(raw.timeText, 40),
      text: preservePostText(raw.text).slice(0, 4000),
      likes: Math.max(0, Number(raw.likes) || 0),
      replies: Math.max(0, Number(raw.replies) || 0)
    };
  }

  function readTweetNode(result) {
    let node = result;
    for (let i = 0; i < 5 && node && typeof node === "object"; i++) {
      if (node.rest_id || node.id_str) {
        if (node.tweet && typeof node.tweet === "object" && (node.tweet.rest_id || node.tweet.id_str) && node.__typename === "TweetWithVisibilityResults") {
          node = node.tweet;
          continue;
        }
        return node;
      }
      if (node.result && typeof node.result === "object") {
        node = node.result;
        continue;
      }
      if (node.tweet && typeof node.tweet === "object") {
        node = node.tweet;
        continue;
      }
      break;
    }
    return node && typeof node === "object" && (node.rest_id || node.id_str) ? node : null;
  }

  function readTweetText(tweet) {
    return tweetDisplayText(tweet);
  }

  function readTweetHandle(tweet) {
    const core = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = core && core.legacy;
    const nested = core && core.core;
    const user = tweet && tweet.user;
    return String((legacy && legacy.screen_name) || (nested && nested.screen_name) || (user && (user.screen_name || user.screenName)) || "").replace(/^@+/, "");
  }

  function readTweetName(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = user && user.legacy;
    const nested = user && user.core;
    const v11 = tweet && tweet.user;
    return clipRead((nested && nested.name) || (legacy && legacy.name) || (v11 && v11.name) || "", 80);
  }

  function readTweetAvatar(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = user && user.legacy;
    const nested = user && user.avatar;
    const v11 = tweet && tweet.user;
    return String(
      (legacy && (legacy.profile_image_url_https || legacy.profile_image_url))
      || (nested && nested.image_url)
      || (v11 && (v11.profile_image_url_https || v11.profile_image_url))
      || ""
    ).trim().slice(0, 500);
  }

  function readTweetParentId(tweet) {
    const legacy = tweet && tweet.legacy || {};
    return String(
      legacy.in_reply_to_status_id_str
      || tweet && tweet.in_reply_to_status_id_str
      || tweet && tweet.in_reply_to_status_id
      || ""
    ).trim();
  }

  function readTweetConversationId(tweet) {
    const legacy = tweet && tweet.legacy || {};
    return String(legacy.conversation_id_str || tweet && tweet.conversation_id_str || "").trim();
  }

  function readReplyTimeText(raw) {
    const text = clipRead(raw, 40);
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return text;
    const delta = Date.now() - ms;
    if (delta < 60000) return "now";
    if (delta < 3600000) return Math.floor(delta / 60000) + "m";
    if (delta < 86400000) return Math.floor(delta / 3600000) + "h";
    if (delta < 86400000 * 7) return Math.floor(delta / 86400000) + "d";
    try { return new Date(ms).toLocaleDateString(); } catch { return text; }
  }

  function snapshotReadReplyFromTweet(tweet) {
    const node = readTweetNode(tweet) || tweet;
    if (!node || typeof node !== "object") return null;
    const id = String(node.rest_id || node.id_str || "").trim();
    const handle = readTweetHandle(node);
    const legacy = node.legacy || {};
    const counts = node.counts || {};
    const likes = counts.favorite_count != null ? counts.favorite_count : (legacy.favorite_count != null ? legacy.favorite_count : (node.favorite_count || 0));
    const replies = counts.reply_count != null ? counts.reply_count : (legacy.reply_count != null ? legacy.reply_count : (node.reply_count || 0));
    return snapshotReadReply({
      id: id,
      handle: handle,
      name: readTweetName(node) || handle,
      avatar: readTweetAvatar(node),
      timeText: readReplyTimeText(node.details && node.details.created_at_ms ? new Date(Number(node.details.created_at_ms)).toISOString() : (legacy.created_at || node.created_at || "")),
      text: readTweetText(node),
      likes: likes,
      replies: replies
    });
  }

  function readDetailCursor(body) {
    const found = [];
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const kind = String(node.cursorType || node.cursor_type || "").replace(/[_-]+/g, "").toLowerCase();
      const entry = String(node.entryId || "").toLowerCase();
      const value = typeof node.value === "string" ? node.value : (typeof node.cursorValue === "string" ? node.cursorValue : "");
      if (value && (kind === "bottom" || kind === "showmore" || entry.indexOf("cursor-bottom") === 0 || entry.indexOf("cursor-showmore") === 0)) {
        found.push({ kind: kind || (entry.indexOf("cursor-bottom") === 0 ? "bottom" : "showmore"), value: value });
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
    }
    for (let i = found.length - 1; i >= 0; i--) if (found[i].kind === "bottom") return found[i].value;
    for (let i = found.length - 1; i >= 0; i--) if (found[i].value) return found[i].value;
    return "";
  }

  function readRepliesFromTweetDetail(body, focalId) {
    const focal = String(focalId || "").trim();
    const replies = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    const takeTweet = (tweet) => {
      const node = readTweetNode(tweet) || tweet;
      if (!node || typeof node !== "object") return;
      const id = String(node.rest_id || node.id_str || "").trim();
      if (!/^\d{1,30}$/.test(id) || id === focal || seen.has(id)) return;
      const parentId = readTweetParentId(node);
      const conversationId = readTweetConversationId(node);
      if (focal && parentId !== focal && conversationId !== focal) return;
      const snap = snapshotReadReplyFromTweet(node);
      if (!snap) return;
      seen.add(id);
      replies.push(snap);
    };
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && (readTweetNode(packed.result) || packed.result);
      if (tweet) takeTweet(tweet);
      else if ((node.rest_id || node.id_str) && (node.legacy || node.full_text || node.text)) takeTweet(node);
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return { replies: replies, cursor: readDetailCursor(body) };
  }

  function readFocalReplyCount(body, focalId) {
    const key = String(focalId || "");
    if (!/^\d{1,30}$/.test(key) || !body || typeof body !== "object") return null;
    const tweet = readFindTimelineTweet(body, key);
    const source = tweet ? (readDisplayedTweet(tweet) || tweet) : null;
    if (!source) return null;
    const counts = source.counts || {};
    const legacy = source.legacy || {};
    const replies = counts.reply_count != null ? counts.reply_count : legacy.reply_count;
    return replies == null ? null : Math.max(0, Number(replies) || 0);
  }

  function readFocalFromTweetDetail(body, focalId) {
    const focal = String(focalId || "").trim();
    if (!/^\d{1,30}$/.test(focal) || !body || typeof body !== "object") return null;
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && (readTweetNode(packed.result) || packed.result);
      const candidate = tweet || ((node.rest_id || node.id_str) && (node.legacy || node.note_tweet || node.full_text || node.text) ? node : null);
      if (candidate) {
        const unwrapped = readTweetNode(candidate) || candidate;
        const id = String(unwrapped && (unwrapped.rest_id || unwrapped.id_str) || "").trim();
        if (id === focal) {
          const text = tweetDisplayText(unwrapped);
          if (text) return { id: id, text: text, parts: linkifyPlain(text) };
        }
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") {
          if (tweet) stack.push(tweet);
          continue;
        }
        stack.push(node[keys[i]]);
      }
    }
    return null;
  }

  function readLikeControlPlan(state) {
    // GraphQL likes leave the hidden X article on its previous Like/Unlike
    // button. Trust the saved liked flag when Read mode already knows it.
    if (state && state.liked === true) return { action: "graphql", testid: null, liked: true, available: true };
    if (state && state.liked === false) return { action: "graphql", testid: null, liked: false, available: true };
    if (state && state.hasUnlike) return { action: "click", testid: "unlike", liked: true, available: true };
    if (state && state.hasLike) return { action: "click", testid: "like", liked: false, available: true };
    if (state && state.graphql === true) return { action: "graphql", testid: null, liked: false, available: true };
    return { action: "missing", testid: null, liked: false, available: false };
  }

  function readRepostControlPlan(state) {
    if (state && state.hasUnretweet) return { action: "click", testid: "unretweet", reposted: true, available: true };
    if (state && state.hasRetweet) return { action: "click", testid: "retweet", reposted: false, available: true };
    if (state && state.reposted === true) return { action: "graphql", testid: null, reposted: true, available: true };
    if (state && (state.reposted === false || state.graphql === true)) return { action: "graphql", testid: null, reposted: false, available: true };
    return { action: "missing", testid: null, reposted: false, available: false };
  }

  function readLikeButtonView(liked, available, count) {
    const on = !!liked;
    const n = Math.max(0, Number(count) || 0);
    const label = on ? "Liked" : "Like";
    return {
      liked: on,
      available: available !== false,
      pressed: on,
      label: n ? label + " · " + formatQuietCount(n) : label,
      ariaLabel: on ? "Unlike" : "Like",
      count: n
    };
  }

  function readRepostButtonView(reposted, available, count) {
    const on = !!reposted;
    const n = Math.max(0, Number(count) || 0);
    const label = on ? "Reposted" : "Repost";
    return {
      reposted: on,
      available: available !== false,
      pressed: on,
      label: n ? label + " · " + formatQuietCount(n) : label,
      ariaLabel: on ? "Undo repost" : "Repost",
      count: n
    };
  }

  function toggleReadLikeState(state) {
    const plan = readLikeControlPlan(state);
    const count = Math.max(0, Number(state && state.count) || 0);
    if (!plan.available && !(state && state.graphql)) return readLikeButtonView(false, false, count);
    const nextLiked = !plan.liked;
    const nextCount = nextLiked ? count + 1 : Math.max(0, count - 1);
    return readLikeButtonView(nextLiked, true, nextCount);
  }

  function toggleReadRepostState(state) {
    const plan = readRepostControlPlan(state);
    const count = Math.max(0, Number(state && state.count) || 0);
    if (!plan.available && !(state && state.graphql)) return readRepostButtonView(false, false, count);
    const nextReposted = !plan.reposted;
    const nextCount = nextReposted ? count + 1 : Math.max(0, count - 1);
    return readRepostButtonView(nextReposted, true, nextCount);
  }

  function readLikeMutationPlan(id, liked) {
    const tweetId = String(id || "").trim();
    if (liked) return { operation: "UnfavoriteTweet", method: "POST", variables: { tweetId: tweetId, engagementRequest: null }, resultFields: ["unfavorite_tweet"] };
    return { operation: "FavoriteTweet", method: "POST", variables: { tweetId: tweetId, engagementRequest: null }, resultFields: ["favorite_tweet"] };
  }

  function readRepostMutationPlan(id, reposted) {
    const tweetId = String(id || "").trim();
    if (reposted) return { operation: "DeleteRetweet", method: "POST", variables: { tweetId: tweetId }, resultFields: ["unretweet", "delete_retweet", "unretweet_retweet", "create_retweet"] };
    return { operation: "CreateRetweet", method: "POST", variables: { tweetId: tweetId, engagementRequest: null }, resultFields: ["create_retweet"] };
  }

  function readReplyMutationPlan(id, text) {
    return {
      operation: "CreateTweet",
      method: "POST",
      variables: {
        tweet_text: String(text || ""),
        media: { media_entities: [], possibly_sensitive: false },
        semantic_annotation_ids: [],
        reply: { exclude_reply_user_ids: [], in_reply_to_tweet_id: String(id || "").trim() },
        dark_request: false,
        disallowed_reply_options: null
      },
      resultFields: ["create_tweet"]
    };
  }

  function readActionMutationResult(response, fields) {
    if (!response || typeof response.httpStatus !== "number" || response.httpStatus < 200 || response.httpStatus >= 300) {
      return { ok: false };
    }
    const body = response.body;
    if (body && Array.isArray(body.errors) && body.errors.length) return { ok: false };
    const data = body && body.data;
    if (!data || typeof data !== "object") return { ok: false };
    const names = Array.isArray(fields) ? fields : [fields];
    for (let i = 0; i < names.length; i++) {
      if (names[i] && data[names[i]] != null) return { ok: true };
    }
    return { ok: false };
  }

  async function runReadActionMutation(plan, transport) {
    const response = await transport({
      operation: plan.operation,
      method: plan.method,
      variables: plan.variables
    });
    return readActionMutationResult(response, plan.resultFields);
  }

  function readReplyComposerPlan(state) {
    const next = state && typeof state === "object" ? state : {};
    const text = String(next.text == null ? "" : next.text).trim();
    if (next.posting) return { ok: false, reason: "busy", message: "Sending reply…", text: text };
    if (next.signedIn === false) return { ok: false, reason: "signed-out", message: "Sign in to X to reply.", text: text };
    if (!text) return { ok: false, reason: "empty", message: "Write a reply first.", text: "" };
    if (text.length > 25000) return { ok: false, reason: "too-long", message: "That reply is too long.", text: text };
    return { ok: true, reason: "", message: "", text: text };
  }

  function readCardActionClickPlan(action) {
    const kind = String(action || "");
    if (kind === "reply") return { openDetail: true, focusComposer: true, stopCardOpen: true };
    if (kind === "like" || kind === "repost") return { openDetail: false, focusComposer: false, stopCardOpen: true };
    return { openDetail: false, focusComposer: false, stopCardOpen: false };
  }

  function readSignedOutMessage(action) {
    if (action === "repost") return "Sign in to X to repost.";
    if (action === "reply") return "Sign in to X to reply.";
    return "Sign in to X to like this post.";
  }

  function readStatusPathMatchesPost(pathname, postId) {
    const id = String(postId || "").trim();
    if (!/^\d{1,30}$/.test(id)) return false;
    let path = String(pathname || "");
    try { path = decodeURIComponent(path); } catch { /* keep raw path */ }
    path = path.split("?")[0].split("#")[0];
    return new RegExp("(?:^|/)status/" + id + "(?:/|$)").test(path);
  }

  function readReplyComposerUrl(id, text) {
    const postId = String(id || "").trim();
    if (!/^\d{1,30}$/.test(postId)) return "";
    const params = new URLSearchParams();
    params.set("in_reply_to", postId);
    const draft = String(text || "").trim();
    if (draft) params.set("text", draft);
    return "https://x.com/compose/post?" + params.toString();
  }

  function readReplySubmitPlan(state) {
    const next = state && typeof state === "object" ? state : {};
    const composer = readReplyComposerPlan(next);
    const postId = String(next.postId || "").trim();
    const url = composer.ok ? readReplyComposerUrl(postId, composer.text) : "";
    return {
      ok: composer.ok && !!url,
      reason: composer.reason,
      message: composer.message,
      text: composer.text,
      postId: postId,
      primary: composer.ok && url ? "composer" : "none",
      url: url,
      mutation: null,
      allowDomFallback: false
    };
  }

  function unwrapReadTweet(result) {
    let node = result;
    for (let i = 0; i < 6 && node && typeof node === "object"; i++) {
      if (node.tweet && typeof node.tweet === "object" && (node.__typename === "TweetWithVisibilityResults" || !(node.rest_id || node.id_str))) {
        node = node.tweet;
        continue;
      }
      if (node.result && typeof node.result === "object" && !(node.counts || node.details || (node.core && node.core.user_results) || (node.legacy && node.legacy.full_text))) {
        node = node.result;
        continue;
      }
      break;
    }
    return node && typeof node === "object" ? node : null;
  }

  function readRetweetedTweet(tweet) {
    const node = unwrapReadTweet(tweet);
    if (!node) return null;
    const legacy = node.legacy || {};
    const packed = node.retweeted_status_results || node.retweeted_status_result
      || legacy.retweeted_status_results || legacy.retweeted_status_result || null;
    if (!packed) return null;
    return unwrapReadTweet(packed.result || packed);
  }

  function readDisplayedTweet(tweet) {
    return readRetweetedTweet(tweet) || unwrapReadTweet(tweet);
  }

  function readTweetRecordId(tweet) {
    const node = unwrapReadTweet(tweet);
    if (!node) return "";
    return String(node.rest_id || node.id_str || (node.legacy && node.legacy.id_str) || "").trim();
  }

  function readTweetRecordIds(tweet) {
    const ids = [];
    const outer = readTweetRecordId(tweet);
    const inner = readTweetRecordId(readRetweetedTweet(tweet));
    if (outer) ids.push(outer);
    if (inner && ids.indexOf(inner) === -1) ids.push(inner);
    return ids;
  }

  function readUserBitsFromResult(user) {
    let node = user && (user.result || user);
    if (node && node.user && typeof node.user === "object" && !(node.core || node.legacy || node.avatar)) node = node.user;
    if (!node || typeof node !== "object") return null;
    const legacy = node.legacy || {};
    const core = node.core || {};
    const name = String(core.name || legacy.name || node.name || "").trim();
    const handle = String(core.screen_name || legacy.screen_name || node.screen_name || "").replace(/^@+/, "").trim();
    const avatar = String(
      (node.avatar && node.avatar.image_url)
      || legacy.profile_image_url_https
      || legacy.profile_image_url
      || ""
    ).trim();
    if (!name && !handle && !avatar) return null;
    return { name: name, handle: handle ? "@" + handle : "", avatar: avatar };
  }

  function readTweetUserBits(tweet) {
    const node = unwrapReadTweet(tweet);
    const user = node && node.core && node.core.user_results && node.core.user_results.result;
    return readUserBitsFromResult(user || (node && node.user) || null);
  }

  function readCountsFromTweetRecord(tweet, wantId) {
    const ids = readTweetRecordIds(tweet);
    const key = String(wantId || "");
    if (key && ids.indexOf(key) === -1) return null;
    const source = readDisplayedTweet(tweet);
    if (!source) return null;
    const legacy = source.legacy || {};
    const counts = source.counts || {};
    const views = source.views || {};
    const replies = counts.reply_count != null ? counts.reply_count : legacy.reply_count;
    const retweets = counts.retweet_count != null ? counts.retweet_count : legacy.retweet_count;
    const quotes = counts.quote_count != null ? counts.quote_count : legacy.quote_count;
    const reposts = retweets == null ? null : Math.max(0, Number(retweets) || 0) + Math.max(0, Number(quotes) || 0);
    const likes = counts.favorite_count != null ? counts.favorite_count : legacy.favorite_count;
    const viewCount = views.count != null ? views.count : (counts.view_count != null ? counts.view_count : legacy.view_count);
    if (likes == null && reposts == null && replies == null) return null;
    if (replies == null) replies = 0;
    if (reposts == null) reposts = 0;
    if (likes == null) likes = 0;
    return {
      structured: true,
      matched: true,
      restId: key || readTweetRecordId(source),
      ids: ids,
      replies: Math.max(0, Number(replies) || 0),
      reposts: Math.max(0, Number(reposts) || 0),
      likes: Math.max(0, Number(likes) || 0),
      views: viewCount == null ? null : Math.max(0, Number(viewCount) || 0)
    };
  }

  function readQuoteFromTweetRecord(tweet) {
    const source = readDisplayedTweet(tweet);
    if (!source) return null;
    const legacySource = source.legacy || {};
    const packed = source.quoted_tweet_results || source.quoted_status_result
      || legacySource.quoted_tweet_results || legacySource.quoted_status_result
      || source.nested_quoted_tweet_results || null;
    const quoted = packed ? unwrapReadTweet(packed.result || packed) : null;
    if (!quoted) return null;
    const author = readTweetUserBits(quoted) || {};
    const legacy = quoted.legacy || {};
    const media = (Array.isArray(quoted.media_entities2) && quoted.media_entities2.length)
      ? quoted.media_entities2
      : ((legacy.extended_entities && legacy.extended_entities.media) || (legacy.entities && legacy.entities.media) || []);
    const photos = [];
    let videoPoster = "";
    let hasVideo = false;
    for (const item of Array.isArray(media) ? media : []) {
      const src = String(item && (item.media_url_https || item.media_url) || "").trim();
      const type = String(item && item.type || "");
      if (type === "photo" && /^https?:\/\//i.test(src) && photos.indexOf(src) === -1) photos.push(src);
      if (type === "video" || type === "animated_gif") {
        hasVideo = true;
        if (!videoPoster && /^https?:\/\//i.test(src)) videoPoster = src;
      }
    }
    return {
      name: author.name || "",
      handle: author.handle || "",
      avatar: author.avatar || "",
      text: typeof tweetDisplayText === "function" ? tweetDisplayText(quoted) : String((quoted.details && quoted.details.full_text) || legacy.full_text || ""),
      photos: photos.slice(0, 4),
      hasVideo: hasVideo,
      videoPoster: videoPoster
    };
  }

  function readFindTimelineTweet(body, wantId) {
    const key = String(wantId || "");
    if (!key || !body || typeof body !== "object") return null;
    const seen = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult || null;
      const candidate = packed ? (packed.result || packed) : null;
      if (candidate && readTweetRecordIds(candidate).indexOf(key) !== -1) return candidate;
      if ((node.rest_id || node.legacy) && readTweetRecordIds(node).indexOf(key) !== -1) return node;
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
    }
    return null;
  }

  function readPostBitsFromTimeline(body, wantId) {
    const tweet = readFindTimelineTweet(body, wantId);
    if (!tweet) return null;
    const displayed = readDisplayedTweet(tweet);
    const author = readTweetUserBits(displayed) || {};
    const reposter = readRetweetedTweet(tweet) ? (readTweetUserBits(tweet) || null) : null;
    return {
      id: String(wantId || ""),
      counts: readCountsFromTweetRecord(tweet, wantId),
      name: author.name || "",
      handle: author.handle || "",
      avatar: author.avatar || "",
      text: displayed && typeof tweetDisplayText === "function" ? tweetDisplayText(displayed) : "",
      quote: readQuoteFromTweetRecord(tweet),
      repostedBy: reposter
    };
  }
  const capturedTweetBodies = [];
  const capturedUsersByScreenName = new Map();
  const capturedBookmarkPosts = [];
  const capturedBookmarkIds = new Set();
  let capturedFolderBody = null;
  let capturedBookmarkCursor = "";
  let homeTimelineCursor = "";
  let homeTimelineOp = "";
  let homeRestoreHoldUntil = 0;
  let homeTimelineLoading = null;
  let homeCaptureSeq = 0;
  let lastLoggedBookmarkCount = -1;
  let graphqlRateLimitedUntil = 0;
  const capturedPostById = new Map();

  function rememberCapturedUsers(node, seen) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) rememberCapturedUsers(item, seen);
      return;
    }
    const bits = typeof readUserBitsFromResult === "function" ? readUserBitsFromResult(node) : null;
    if (bits && bits.handle) {
      const key = bits.handle.replace(/^@+/, "").toLowerCase();
      const prev = capturedUsersByScreenName.get(key);
      capturedUsersByScreenName.set(key, {
        name: (bits.name || (prev && prev.name) || ""),
        handle: bits.handle || (prev && prev.handle) || "",
        avatar: (bits.avatar || (prev && prev.avatar) || "")
      });
    }
    const keys = Object.keys(node);
    for (const key of keys) rememberCapturedUsers(node[key], seen);
  }

  function rememberViewerName(body) {
    const data = body && body.data;
    if (!data || typeof data !== "object") return;
    const viewer = data.viewer_v2 || data.viewer || null;
    const user = viewer && viewer.user_results && (viewer.user_results.result || viewer.user_results);
    const profile = data.user && (data.user.result || data.user);
    const named = data.user_result_by_screen_name && (data.user_result_by_screen_name.result || data.user_result_by_screen_name);
    const bits = readUserBitsFromResult(user) || readUserBitsFromResult(profile) || readUserBitsFromResult(named);
    if (!bits || !bits.handle || !bits.name) return;
    const key = bits.handle.replace(/^@+/, "").toLowerCase();
    const prev = capturedUsersByScreenName.get(key) || {};
    capturedUsersByScreenName.set(key, {
      name: bits.name || prev.name || "",
      handle: bits.handle || prev.handle || "",
      avatar: bits.avatar || prev.avatar || ""
    });
    try { localStorage.setItem("xvt:displayName:" + key, bits.name); } catch { /* ignore */ }
  }

  function capturedUserByHandle(handle) {
    const key = String(handle || "").replace(/^@+/, "").trim().toLowerCase();
    return key ? capturedUsersByScreenName.get(key) || null : null;
  }

  function rememberCapturedPosts(body) {
    if (!body || typeof readPostsFromTimeline !== "function") return;
    const posts = readPostsFromTimeline(body);
    for (const post of posts) {
      if (!post || !post.id) continue;
      capturedPostById.set(post.id, post);
    }
  }

  function capturedPostBits(id) {
    const key = String(id || "");
    if (!key) return null;
    const latest = capturedPostById.get(key);
    if (latest) {
      return {
        id: latest.id,
        counts: latest.countsKnown ? {
          structured: true,
          matched: true,
          restId: latest.id,
          replies: latest.replies,
          reposts: latest.reposts,
          likes: latest.likes
        } : null,
        name: latest.name || "",
        handle: latest.handle || "",
        avatar: latest.avatar || "",
        text: latest.text || "",
        quote: latest.quote || null,
        repostedBy: latest.repostedBy || null
      };
    }
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      const bits = readPostBitsFromTimeline(capturedTweetBodies[i], key);
      if (bits && (bits.counts || bits.name || bits.handle || bits.quote || bits.repostedBy)) return bits;
    }
    return null;
  }

  function fillCapturedAuthor(bits, handle) {
    const next = bits || {};
    const known = capturedUserByHandle(next.handle || handle);
    if (!known) return next;
    if (!next.name && known.name) next.name = known.name;
    if (!next.handle && known.handle) next.handle = known.handle;
    if (!next.avatar && known.avatar) next.avatar = known.avatar;
    return next;
  }

  const XVT_GRAPHQL_BOOKMARKS = "xvtGraphqlBookmarks";

  function persistGraphqlBookmarks() {
    try {
      if (typeof chrome === "undefined" || typeof chrome.storage.local.set !== "function") return;
      if (!capturedBookmarkPosts.length) {
        chrome.storage.local.get({ [XVT_GRAPHQL_BOOKMARKS]: null }, (stored) => {
          const prev = stored && stored[XVT_GRAPHQL_BOOKMARKS];
          if (prev && Array.isArray(prev.posts) && prev.posts.length) return;
          chrome.storage.local.set({
            [XVT_GRAPHQL_BOOKMARKS]: { posts: [], folders: capturedFolderBody, cursor: capturedBookmarkCursor, at: Date.now() }
          });
        });
        return;
      }
      chrome.storage.local.set({
        [XVT_GRAPHQL_BOOKMARKS]: {
          posts: capturedBookmarkPosts.slice(0, 200),
          folders: capturedFolderBody,
          cursor: capturedBookmarkCursor,
          at: Date.now()
        }
      });
    } catch { /* ignore */ }
  }

  function absorbStoredBookmarks(record) {
    if (!record || typeof record !== "object") return false;
    let changed = false;
    for (const post of Array.isArray(record.posts) ? record.posts : []) {
      if (!post || !post.id || capturedBookmarkIds.has(post.id)) continue;
      capturedBookmarkIds.add(post.id);
      capturedBookmarkPosts.push(post);
      changed = true;
    }
    if (record.folders && !capturedFolderBody) {
      capturedFolderBody = record.folders;
      changed = true;
    }
    if (record.cursor && !capturedBookmarkCursor) capturedBookmarkCursor = record.cursor;
    return changed;
  }

  function restoreStoredBookmarks() {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === "undefined" || typeof chrome.storage.local.get !== "function") {
          resolve(false);
          return;
        }
        chrome.storage.local.get({ [XVT_GRAPHQL_BOOKMARKS]: null }, (stored) => {
          const changed = absorbStoredBookmarks(stored && stored[XVT_GRAPHQL_BOOKMARKS]);
          if (changed && typeof libraryOpen !== "undefined" && libraryOpen && typeof renderLibrary === "function") renderLibrary(false);
          resolve(changed);
        });
      } catch {
        resolve(false);
      }
    });
  }

  function captureBodyLooksLikeBookmarks(body) {
    const data = body && body.data;
    return !!(data && (data.bookmark_timeline_v2 || data.bookmark_timeline || data.bookmark_collection_timeline));
  }

  const capturedGraphqlOps = [];

  function opNameForLog(operation) {
    return !!String(operation || "").trim();
  }

  function mxdbg(message, detail) {
    try {
      let extra = "";
      if (detail !== undefined) {
        try { extra = " " + JSON.stringify(detail); } catch { extra = " " + String(detail); }
      }
      console.info("[MXDBG] " + message + extra);
    } catch { /* ignore */ }
  }

  function timelineCaptureSummary(operation, body) {
    let entries = 0;
    let bottom = false;
    try {
      const page = readBookmarkPage(body);
      entries = (page.entryIds || []).length;
      bottom = !!(page.cursor || nextTimelineCursor(body));
    } catch { /* ignore */ }
    mxdbg("capture " + (operation || "GraphQL") + " entries " + entries + " bottom " + (bottom ? "yes" : "no"));
  }

  function ingestGraphqlCapture(operation, body, status) {
    if (Number(status) === 429) {
      graphqlRateLimitedUntil = Date.now() + 60000;
      return false;
    }
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { return false; }
    }
    if (!body || typeof body !== "object") return false;
    capturedTweetBodies.push(body);
    timelineCaptureSummary(operation, body);
    if (opNameForLog(operation)) capturedGraphqlOps.push(String(operation));
    if (capturedTweetBodies.length > 40) capturedTweetBodies.shift();
    rememberCapturedUsers(body, new Set());
    rememberViewerName(body);
    const op = String(operation || "");
    if (/hometimeline|homelatesttimeline/i.test(op)) {
      homeTimelineOp = op;
      const nextHome = nextTimelineCursor(body);
      if (nextHome) homeTimelineCursor = nextHome;
      homeCaptureSeq++;
      let entries = 0;
      try { entries = (readBookmarkPage(body).entryIds || []).length; } catch { entries = 0; }
      try { console.info("MorphX timeline capture", op, "entries", entries); } catch { /* ignore */ }
    }
    if (/bookmarks?timeline/i.test(op) || op === "BookmarkFolderTimeline" || captureBodyLooksLikeBookmarks(body)) {
      const parsed = typeof libraryBookmarksFromTimeline === "function" ? libraryBookmarksFromTimeline(body) : { posts: [], cursor: "" };
      for (const post of parsed.posts || []) {
        if (!post || capturedBookmarkIds.has(post.id)) continue;
        capturedBookmarkIds.add(post.id);
        capturedBookmarkPosts.push(post);
      }
      if (parsed.cursor) capturedBookmarkCursor = parsed.cursor;
      persistGraphqlBookmarks();
      bookmarkCaptureRequests++;
      if (capturedBookmarkPosts.length !== lastLoggedBookmarkCount) {
        lastLoggedBookmarkCount = capturedBookmarkPosts.length;
        try { console.info("MorphX parsed " + (op || "BookmarkTimeline") + ": " + capturedBookmarkPosts.length + " bookmarks"); } catch { /* ignore */ }
      }
    }
    rememberCapturedPosts(body);
    if (op === "BookmarkFoldersSlice" || /bookmarkfolders/i.test(op)) {
      capturedFolderBody = body;
      persistGraphqlBookmarks();
      if (typeof xFoldersReady !== "undefined") xFoldersReady = false;
      if (typeof ensureXFolders === "function") ensureXFolders();
    }
    return true;
  }

  function drainGraphqlCaptures() {
    if (typeof window === "undefined") return;
    const queue = window.__xvtGraphqlQueue;
    if (!Array.isArray(queue)) return;
    while (queue.length) {
      const message = queue.shift();
      if (message && message.source === "xvt-graphql") {
        ingestGraphqlCapture(message.operation, message.body, message.status);
        ingestWatchVideosFromCapture(message.body);
      }
    }
  }

  function noteGraphqlMessage(data) {
    if (!data || data.source !== "xvt-graphql") return;
    ingestGraphqlCapture(data.operation, data.body, data.status);
    ingestWatchVideosFromCapture(data.body);
    try {
      const posts = typeof readPostsFromTimeline === "function" ? readPostsFromTimeline(data.body).length : 0;
      const bookmarks = typeof libraryBookmarksFromTimeline === "function" ? libraryBookmarksFromTimeline(data.body).posts.length : 0;
      console.info("MorphX capture message", data.operation || "", "posts", posts, "bookmarks", bookmarks);
    } catch { /* ignore */ }
    if (typeof scan === "function") scan();
    if (typeof renderReadList === "function" && typeof viewMode !== "undefined" && viewMode === "read") renderReadList(false);
    if (typeof libraryOpen !== "undefined" && libraryOpen && typeof renderLibrary === "function") renderLibrary(false);
  }

  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("message", (event) => {
      noteGraphqlMessage(event && event.data);
    });
    try {
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel("xvt-graphql");
        channel.addEventListener("message", (event) => noteGraphqlMessage(event && event.data));
      }
    } catch { /* ignore */ }
    restoreStoredBookmarks();
    try {
      if (typeof chrome !== "undefined" && typeof chrome.storage.onChanged.addListener === "function") {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "local" || !changes || !changes[XVT_GRAPHQL_BOOKMARKS]) return;
          absorbStoredBookmarks(changes[XVT_GRAPHQL_BOOKMARKS].newValue);
          if (typeof libraryOpen !== "undefined" && libraryOpen && typeof renderLibrary === "function") renderLibrary(false);
        });
      }
    } catch { /* ignore */ }
  }

  function readMediaBitsFromTweet(tweet) {
    const node = unwrapReadTweet(tweet);
    const legacy = node && node.legacy || {};
    const media = (node && Array.isArray(node.media_entities2) && node.media_entities2.length)
      ? node.media_entities2
      : ((legacy.extended_entities && legacy.extended_entities.media) || (legacy.entities && legacy.entities.media) || []);
    const photos = [];
    let videoPoster = "";
    let hasVideo = false;
    let duration = "";
    for (const item of Array.isArray(media) ? media : []) {
      const src = String(item && (item.media_url_https || item.media_url) || "").trim();
      const type = String(item && item.type || "");
      if (type === "photo" && /^https?:\/\//i.test(src) && photos.indexOf(src) === -1) photos.push(src);
      if (type === "video" || type === "animated_gif") {
        hasVideo = true;
        if (!videoPoster && /^https?:\/\//i.test(src)) videoPoster = src;
        const ms = item && item.video_info && item.video_info.duration_millis;
        if (!duration && ms) {
          const total = Math.round(Number(ms) / 1000);
          duration = Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
        }
      }
    }
    return { photos: photos, videoPoster: videoPoster, hasVideo: hasVideo, duration: duration };
  }

  function readPostFromTweetRecord(tweet) {
    const outer = unwrapReadTweet(tweet);
    if (!outer) return null;
    const displayed = readDisplayedTweet(outer) || outer;
    const id = readTweetRecordId(displayed) || readTweetRecordId(outer);
    if (!/^\d{1,30}$/.test(id)) return null;
    const author = fillCapturedAuthor(readTweetUserBits(displayed) || {}, "");
    const handleName = String(author.handle || "").replace(/^@+/, "");
    const media = readMediaBitsFromTweet(displayed);
    const counts = readCountsFromTweetRecord(outer, id);
    const reposter = readRetweetedTweet(outer) ? fillCapturedAuthor(readTweetUserBits(outer) || {}, "") : null;
    const createdMs = Number(outer.details && outer.details.created_at_ms);
    return snapshotReadPost({
      id: id,
      url: "https://x.com/" + (handleName || "i") + "/status/" + id,
      handle: author.handle || "",
      name: author.name || "",
      avatar: author.avatar || "",
      datetime: Number.isFinite(createdMs) && createdMs > 0 ? new Date(createdMs).toISOString() : "",
      text: typeof tweetDisplayText === "function" ? tweetDisplayText(displayed) : "",
      photos: media.photos,
      hasVideo: media.hasVideo,
      videoPoster: media.videoPoster,
      duration: media.duration,
      quote: readQuoteFromTweetRecord(outer),
      repostedBy: reposter,
      replies: counts ? counts.replies : null,
      reposts: counts ? counts.reposts : null,
      likes: counts ? counts.likes : null,
      countsKnown: !!counts
    });
  }

  function readPostsFromTimeline(body) {
    const posts = [];
    const seen = new Set();
    if (!body || typeof body !== "object") return posts;
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult || node.tweetResults || null;
      const candidate = packed ? (packed.result || packed) : null;
      if (candidate) {
        const post = readPostFromTweetRecord(candidate);
        if (post && !seen.has(post.id)) {
          seen.add(post.id);
          posts.push(post);
        }
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult" || keys[i] === "tweetResults") continue;
        stack.push(node[keys[i]]);
      }
    }
    return posts.reverse();
  }

  function sortReadPostsByTime(posts) {
    return (Array.isArray(posts) ? posts.slice() : []).sort((a, b) => {
      const left = Date.parse(String(a && a.datetime || "")) || 0;
      const right = Date.parse(String(b && b.datetime || "")) || 0;
      if (right !== left) return right - left;
      return String(b && b.id || "").localeCompare(String(a && a.id || ""));
    });
  }

  function profileTimelineKinds(bodies) {
    const found = { originals: false, reposts: false };
    for (const body of Array.isArray(bodies) ? bodies : []) {
      const result = body && body.data && body.data.user_result_by_screen_name && body.data.user_result_by_screen_name.result;
      if (!result || typeof result !== "object") continue;
      if (result.profile_user_originals_timeline) found.originals = true;
      if (result.profile_user_reposts_timeline) found.reposts = true;
    }
    return found;
  }

  function timelineCapturePlan(state) {
    const next = state && typeof state === "object" ? state : {};
    const pages = Math.max(0, Number(next.pages) || 0);
    const maxPages = Math.max(1, Number(next.maxPages) || 4);
    const cursor = String(next.cursor || "");
    const seen = Array.isArray(next.seenCursors) ? next.seenCursors.map(String) : [];
    const newIds = Math.max(0, Number(next.newIds) || 0);
    if (next.rateLimited) return { action: "stop", reason: "rate-limit", waitMs: 60000 };
    if (next.windowOpen && next.otherWindow) return { action: "stop", reason: "busy", waitMs: 0 };
    if (pages >= maxPages) return { action: "stop", reason: "page-cap", waitMs: 0 };
    if (cursor && seen.indexOf(cursor) !== -1) return { action: "stop", reason: "cursor-repeat", waitMs: 0 };
    if (pages > 0 && newIds === 0) return { action: "stop", reason: "no-new-ids", waitMs: 0 };
    return { action: "continue", reason: "more", waitMs: 0 };
  }
  /* READ_MODE_END */

  function watchCommentsCaptionText(text) {
    return String(text == null ? "" : text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^\s+/, "")
      .replace(/\s+$/, "");
  }

  // X can leave both the truncated preview and the note_tweet body in the
  // article. Keep the longer copy when one text contains the other.
  function uniquePostTextChunks(chunks) {
    const keyOf = (value) => String(value || "").replace(/\s+/g, " ").trim().replace(/(?:…|\.\.\.|Show more)$/i, "").trim();
    const cleaned = [];
    for (const chunk of Array.isArray(chunks) ? chunks : []) {
      const text = String(chunk || "").trim();
      if (!text) continue;
      const norm = keyOf(text);
      let replaced = false;
      for (let i = 0; i < cleaned.length; i++) {
        const prev = keyOf(cleaned[i]);
        if (!norm || !prev) continue;
        if (prev === norm || prev.indexOf(norm) === 0 || prev.indexOf(norm) !== -1) { replaced = true; break; }
        if (norm.indexOf(prev) === 0 || norm.indexOf(prev) !== -1) { cleaned[i] = text; replaced = true; break; }
      }
      if (!replaced) cleaned.push(text);
    }
    return cleaned;
  }

  /* MOSAIC_MODE_START */
  const MOSAIC_STORE = "xvtMosaic";
  const MOSAIC_DEFAULT_COLLECTION = "Pinned";
  const MOSAIC_MAX_COLLECTIONS = 50;
  const MOSAIC_MAX_ITEMS = 400;

  function mosaicCollectionName(name) {
    return String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, 40);
  }

  function mosaicClip(value, max) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
  }

  function mosaicImageUrl(src) {
    const url = String(src || "").trim().slice(0, 500);
    return /^https?:\/\//i.test(url) ? url : "";
  }

  function mosaicMediaId(src) {
    const url = mosaicImageUrl(src);
    if (!url) return "";
    try {
      const parsed = new URL(url);
      const media = parsed.pathname.match(/\/media\/([^/.]+)/i);
      if (media) return media[1].toLowerCase();
      return (parsed.hostname + parsed.pathname).toLowerCase();
    } catch {
      return url.split("#")[0].split("?")[0].toLowerCase();
    }
  }

  function mosaicFullImageUrl(src) {
    const url = mosaicImageUrl(src);
    if (!url) return "";
    try {
      const parsed = new URL(url);
      if (/twimg\.com$/i.test(parsed.hostname) || /\.twimg\.com$/i.test(parsed.hostname)) {
        parsed.searchParams.set("name", "large");
        return parsed.toString();
      }
    } catch { /* keep the original */ }
    return url;
  }

  function mosaicPinId(postId, imageUrl) {
    const id = String(postId || "").trim();
    const image = mosaicImageUrl(imageUrl);
    if (!/^\d{1,30}$/.test(id) || !image) return "";
    return id + ":" + image;
  }

  function mosaicStatusUrl(rawUrl, postId, handle) {
    const clipped = mosaicClip(rawUrl, 300);
    const cleanHandle = String(handle || "").trim().replace(/^@+/, "");
    const handleOk = /^[A-Za-z0-9_]{1,15}$/.test(cleanHandle);
    const missingOrIntent = !clipped || /\/i\/status\//i.test(clipped);
    if (missingOrIntent && handleOk) return "https://x.com/" + cleanHandle + "/status/" + postId;
    if (clipped) return clipped;
    return "https://x.com/i/status/" + postId;
  }

  function snapshotMosaicPin(raw) {
    if (!raw || typeof raw !== "object") return null;
    const postId = String(raw.postId || raw.id || "").trim();
    const image = mosaicImageUrl(raw.image || raw.src || (Array.isArray(raw.photos) ? raw.photos[0] : ""));
    const pinId = mosaicPinId(postId, image);
    if (!pinId) return null;
    return {
      id: pinId,
      postId: postId,
      image: image,
      url: mosaicStatusUrl(raw.url, postId, raw.handle),
      handle: mosaicClip(raw.handle, 40),
      name: mosaicClip(raw.name, 80),
      avatar: mosaicImageUrl(raw.avatar),
      timeText: mosaicClip(raw.timeText, 40),
      caption: mosaicClip(raw.caption || raw.text || raw.title, 280)
    };
  }

  function mosaicCardsFromPost(raw) {
    const post = snapshotReadPost(raw);
    if (!post) return [];
    const cards = [];
    const seen = new Set();
    for (const src of post.photos) {
      const image = mosaicImageUrl(src);
      const mediaId = mosaicMediaId(image);
      if (!image || !mediaId || seen.has(mediaId)) continue;
      seen.add(mediaId);
      const pin = snapshotMosaicPin({
        postId: post.id,
        image: image,
        url: post.url,
        handle: post.handle,
        name: post.name,
        avatar: post.avatar,
        timeText: post.timeText,
        caption: post.title || post.text
      });
      if (pin) {
        pin.datetime = post.datetime || "";
        cards.push(pin);
      }
    }
    return cards;
  }

  function mosaicColumnCount(width) {
    const w = Number(width) || 0;
    if (w > 0 && w < 600) return 2;
    if (w < 900) return 3;
    if (w < 1200) return 4;
    return 5;
  }

  function emptyMosaicLibrary() {
    return { collections: [], items: {}, updatedAt: 0 };
  }

  function normalizeMosaicLibrary(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const collections = [];
    const seen = new Set();
    const list = Array.isArray(src.collections) ? src.collections : [];
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const id = String(c.id || "").trim();
      const name = mosaicCollectionName(c.name);
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !name || seen.has(id)) continue;
      if (collections.length >= MOSAIC_MAX_COLLECTIONS) break;
      seen.add(id);
      collections.push({ id: id, name: name, createdAt: Number(c.createdAt) || 0 });
    }
    const ids = new Set(collections.map((c) => c.id));
    const items = {};
    const srcItems = src.items && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
    for (const key of Object.keys(srcItems).slice(0, MOSAIC_MAX_ITEMS)) {
      const row = srcItems[key];
      if (!row || typeof row !== "object") continue;
      const pin = snapshotMosaicPin(row.pin || row);
      if (!pin) continue;
      const collectionIds = [];
      const rawIds = Array.isArray(row.collectionIds) ? row.collectionIds : [];
      for (const cid of rawIds) {
        const id = String(cid || "");
        if (ids.has(id) && collectionIds.indexOf(id) === -1) collectionIds.push(id);
      }
      if (!collectionIds.length) continue;
      items[pin.id] = { pin: pin, collectionIds: collectionIds };
    }
    return { collections: collections, items: items, updatedAt: Number(src.updatedAt) || 0 };
  }

  function createMosaicCollection(lib, name, id, now) {
    const base = normalizeMosaicLibrary(lib);
    const clean = mosaicCollectionName(name);
    if (!clean) return { library: base, collection: null, error: "Enter a collection name." };
    if (base.collections.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      return { library: base, collection: null, error: "A collection with that name already exists." };
    }
    if (base.collections.length >= MOSAIC_MAX_COLLECTIONS) {
      return { library: base, collection: null, error: "You can keep up to 50 collections." };
    }
    const catId = String(id || "").trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(catId)) return { library: base, collection: null, error: "Missing collection id." };
    const collection = { id: catId, name: clean, createdAt: now || 0 };
    return {
      library: { collections: base.collections.concat(collection), items: base.items, updatedAt: now || 0 },
      collection: collection,
      error: null
    };
  }

  function ensureDefaultMosaicCollection(lib, id, now) {
    const base = normalizeMosaicLibrary(lib);
    const existing = base.collections.find((c) => c.name.toLowerCase() === MOSAIC_DEFAULT_COLLECTION.toLowerCase());
    if (existing) return { library: base, collection: existing, error: null };
    if (base.collections.length) return { library: base, collection: base.collections[0], error: null };
    return createMosaicCollection(base, MOSAIC_DEFAULT_COLLECTION, id, now);
  }

  function collectionIdsForPin(lib, pinId) {
    const base = normalizeMosaicLibrary(lib);
    const row = base.items[String(pinId || "")];
    return row ? row.collectionIds.slice() : [];
  }

  function pinMosaicItem(lib, pin, collectionId, now) {
    const base = normalizeMosaicLibrary(lib);
    if (!base.collections.some((c) => c.id === collectionId)) {
      return { library: base, pinned: false, error: "That collection is gone." };
    }
    const snap = snapshotMosaicPin(pin);
    if (!snap) return { library: base, pinned: false, error: "This image can't be pinned yet." };
    const current = base.items[snap.id];
    const collectionIds = current ? current.collectionIds.slice() : [];
    if (collectionIds.indexOf(collectionId) === -1) collectionIds.push(collectionId);
    const items = Object.assign({}, base.items);
    items[snap.id] = { pin: snap, collectionIds: collectionIds };
    return {
      library: { collections: base.collections, items: items, updatedAt: now || 0 },
      pinned: true,
      error: null
    };
  }

  function unpinMosaicItem(lib, pinId, collectionId, now) {
    const base = normalizeMosaicLibrary(lib);
    const id = String(pinId || "");
    const current = base.items[id];
    if (!current) return { library: base, pinned: false, error: null };
    const items = Object.assign({}, base.items);
    if (!collectionId || collectionId === "*") {
      delete items[id];
    } else {
      const collectionIds = current.collectionIds.filter((cid) => cid !== collectionId);
      if (!collectionIds.length) delete items[id];
      else items[id] = { pin: current.pin, collectionIds: collectionIds };
    }
    return {
      library: { collections: base.collections, items: items, updatedAt: now || 0 },
      pinned: false,
      error: null
    };
  }

  function mosaicPinsForFilter(lib, collectionId) {
    const base = normalizeMosaicLibrary(lib);
    const rows = Object.keys(base.items).map((key) => base.items[key]);
    if (!collectionId || collectionId === "*") return rows.map((row) => row.pin);
    return rows.filter((row) => row.collectionIds.indexOf(collectionId) !== -1).map((row) => row.pin);
  }

  function mosaicEmptyCopy(kind) {
    if (kind === "collection") {
      return {
        title: "Nothing pinned here yet",
        sub: "Pin an image from the live Mosaic wall, then pick this collection."
      };
    }
    if (kind === "pinned") {
      return {
        title: "No pinned images yet",
        sub: "Open Live Mosaic and use Pin to Mosaic on an image to save it here."
      };
    }
    if (typeof mosaicHarvestTimedOut !== "undefined" && mosaicHarvestTimedOut) {
      return {
        title: "No images found",
        sub: "This feed did not load photo posts. Try Trending again, or pick another feed."
      };
    }
    return {
      title: "Looking for images…",
      sub: "Photo posts from this feed will appear here as X loads them. Try “Load More Images”, or pick a feed above."
    };
  }

  function mosaicSearchPlan(raw) {
    return readSearchPlan(raw);
  }

  function mosaicImageClickAction() {
    return "read";
  }

  function mosaicZoomClickAction() {
    return "lightbox";
  }

  function mosaicLightboxActions() {
    return ["mosaic", "read", "open-on-x"];
  }

  function mosaicReturnState(pane, collection, scrollTop) {
    const nextPane = pane === "pinned" ? "pinned" : "live";
    const rawCollection = String(collection == null ? "*" : collection).trim() || "*";
    return {
      pane: nextPane,
      collection: nextPane === "pinned" ? rawCollection : "*",
      scrollTop: Math.max(0, Number(scrollTop) || 0)
    };
  }

  function readPostFromMosaicCard(card, livePost) {
    const pin = snapshotMosaicPin(card);
    if (!pin) return null;
    const live = snapshotReadPost(livePost);
    if (live && live.id === pin.postId) return live;
    return snapshotReadPost({
      id: pin.postId,
      url: pin.url,
      handle: pin.handle,
      name: pin.name,
      avatar: pin.avatar,
      timeText: pin.timeText,
      text: pin.caption,
      photos: [pin.image]
    });
  }

  function mosaicReadPosts(posts, focusPost) {
    const list = Array.isArray(posts) ? posts.slice() : [];
    const focus = snapshotReadPost(focusPost);
    if (!focus) return list;
    if (list.some((post) => post && String(post.id) === focus.id)) return list;
    return [focus].concat(list);
  }

  const MOSAIC_FILL_TARGET = 16;
  const MOSAIC_FILL_MAX_STEPS = 28;
  const MOSAIC_MORE_TARGET = 8;
  const MOSAIC_MORE_MAX_STEPS = 18;
  const MOSAIC_MAX_EMPTY_STEPS = 8;
  const MOSAIC_STALL_LIMIT = 5;
  const MOSAIC_STEP_PX = 1400;
  const MOSAIC_WAIT_MS = 700;
  const MOSAIC_WAIT_MAX_MS = 1800;
  const MOSAIC_EAGER_IMAGES = 8;

  function mosaicHarvestLimits(kind) {
    const more = kind === "more";
    return {
      kind: more ? "more" : "auto",
      target: more ? MOSAIC_MORE_TARGET : MOSAIC_FILL_TARGET,
      maxSteps: more ? MOSAIC_MORE_MAX_STEPS : MOSAIC_FILL_MAX_STEPS,
      maxEmpty: MOSAIC_MAX_EMPTY_STEPS,
      stallLimit: MOSAIC_STALL_LIMIT,
      stepPx: MOSAIC_STEP_PX,
      waitMs: MOSAIC_WAIT_MS,
      waitMaxMs: MOSAIC_WAIT_MAX_MS
    };
  }

  function mosaicHarvestWaitMs(emptyStreak, limits) {
    const plan = limits && typeof limits === "object" ? limits : mosaicHarvestLimits("auto");
    const base = Math.max(200, Number(plan.waitMs) || MOSAIC_WAIT_MS);
    const max = Math.max(base, Number(plan.waitMaxMs) || MOSAIC_WAIT_MAX_MS);
    const streak = Math.max(0, Number(emptyStreak) || 0);
    return Math.min(max, Math.round(base * Math.pow(1.35, streak)));
  }

  function mosaicHarvestGoalReached(state, limits) {
    const plan = limits && typeof limits === "object" ? limits : mosaicHarvestLimits(state && state.kind);
    const collected = Math.max(0, Number(state && state.collected) || 0);
    const before = Math.max(0, Number(state && state.before) || 0);
    if ((state && state.kind) === "more") return collected - before >= plan.target;
    return collected >= plan.target;
  }

  function createMosaicHarvestState(kind, collected) {
    const plan = mosaicHarvestLimits(kind);
    const n = Math.max(0, Number(collected) || 0);
    const state = {
      kind: plan.kind,
      before: n,
      collected: n,
      steps: 0,
      empty: 0,
      stalled: 0,
      done: false,
      reason: ""
    };
    if (mosaicHarvestGoalReached(state, plan)) {
      state.done = true;
      state.reason = "goal";
    }
    return state;
  }

  function mosaicHarvestApplyScan(state, collected, limits) {
    const plan = limits && typeof limits === "object" ? limits : mosaicHarvestLimits(state && state.kind);
    const next = Object.assign({}, state || createMosaicHarvestState("auto", 0));
    next.collected = Math.max(0, Number(collected) || 0);
    if (mosaicHarvestGoalReached(next, plan)) {
      next.done = true;
      next.reason = "goal";
    }
    return next;
  }

  function mosaicHarvestApplyPass(state, pass, limits) {
    const plan = limits && typeof limits === "object" ? limits : mosaicHarvestLimits(state && state.kind);
    const next = Object.assign({}, state || createMosaicHarvestState("auto", 0));
    const collected = Math.max(0, Number(pass && pass.collected) || 0);
    const gained = collected > next.collected;
    next.collected = collected;
    next.steps += 1;
    if (gained) {
      next.empty = 0;
      next.stalled = 0;
    } else {
      next.empty += 1;
      if (pass && pass.scrollMoved) next.stalled = 0;
      else next.stalled += 1;
    }
    if (mosaicHarvestGoalReached(next, plan)) {
      next.done = true;
      next.reason = "goal";
    } else if (next.steps >= plan.maxSteps) {
      next.done = true;
      next.reason = "max-steps";
    } else if (next.stalled >= plan.stallLimit) {
      next.done = true;
      next.reason = "stalled";
    } else if (next.empty >= plan.maxEmpty) {
      next.done = true;
      next.reason = "empty";
    }
    return next;
  }

  function mosaicPhotoLoading(index) {
    return (Number(index) || 0) < MOSAIC_EAGER_IMAGES ? "eager" : "lazy";
  }

  function mosaicWallRenderPlan(prevIds, nextIds, force, prevMeta, nextMeta) {
    const prev = Array.isArray(prevIds) ? prevIds.map(String) : [];
    const next = Array.isArray(nextIds) ? nextIds.map(String) : [];
    if (force || String(prevMeta || "") !== String(nextMeta || "")) {
      return { rebuild: true, append: next.slice() };
    }
    if (prev.length > next.length) return { rebuild: true, append: next.slice() };
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== next[i]) return { rebuild: true, append: next.slice() };
    }
    return { rebuild: false, append: next.slice(prev.length) };
  }

  function cleanChannelHandle(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    return /^[A-Za-z0-9_]{1,15}$/.test(clean) ? clean : "";
  }

  function stripChannelSearchFilters(query) {
    return String(query || "")
      .replace(/\s*filter:native_video\b/ig, " ")
      .replace(/\s*filter:images\b/ig, " ")
      .replace(/\s*filter:media\b/ig, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function channelHandleFromQuery(query) {
    const stripped = stripChannelSearchFilters(query);
    const from = stripped.match(/^from:@?([A-Za-z0-9_]{1,15})$/i);
    return from ? from[1] : "";
  }

  function myChannelQuery(handle, mode) {
    const clean = cleanChannelHandle(handle);
    if (!clean) return "";
    const next = normalizeViewMode(mode);
    if (next === "mosaic") return "from:" + clean + " filter:images";
    if (next === "read") return "from:" + clean;
    return "from:" + clean + " filter:native_video";
  }

  function myChannelUrl(handle, mode) {
    const query = myChannelQuery(handle, mode);
    if (!query) return "";
    return "https://x.com/search?q=" + encodeURIComponent(query) + "&f=live";
  }

  function modeSwitchChannelUrl(href, mode) {
    try {
      const url = new URL(String(href || ""), "https://x.com");
      if (!/^\/search\/?$/.test(url.pathname)) return "";
      const current = String(url.searchParams.get("q") || "").replace(/\s+/g, " ").trim();
      const handle = channelHandleFromQuery(current);
      if (!handle) return "";
      const nextQuery = myChannelQuery(handle, mode);
      const feed = url.searchParams.get("f") || "";
      if (current.toLowerCase() === nextQuery.toLowerCase() && feed === "live") return "";
      return myChannelUrl(handle, mode);
    } catch {
      return "";
    }
  }
  function modeSwitchSearchUrl(href, mode) {
    try {
      const url = new URL(String(href || ""), "https://x.com");
      if (!/^\/search\/?$/.test(url.pathname)) return "";
      const current = String(url.searchParams.get("q") || "").replace(/\s+/g, " ").trim();
      if (!current || channelHandleFromQuery(current)) return "";
      const nextMode = normalizeViewMode(mode);
      let next = current
        .replace(/\s*filter:native_video\b/ig, " ")
        .replace(/\s*filter:images\b/ig, " ")
        .replace(/\s*filter:media\b/ig, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (nextMode === "mosaic") next = "filter:images";
      else if (nextMode === "watch") next = (next + " filter:native_video").trim();
      if (next.toLowerCase() === current.toLowerCase()) return "";
      return "https://x.com/search?q=" + encodeURIComponent(next) + "&f=live";
    } catch {
      return "";
    }
  }
  /* MOSAIC_MODE_END */

  /* LIBRARY_MODE_START */
  const LIBRARY_TAGS_STORE = "xvtLibraryTags";
  const LIBRARY_SOURCES_STORE = "xvtLibrarySources";
  const LIBRARY_MAX_TAGS = 12;
  const LIBRARY_MAX_TAG_LEN = 24;
  const LIBRARY_FILTERS = ["all", "videos", "posts", "pinned", "bookmarks"];

  function libraryClip(value, max) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
  }

  function normalizeLibraryTag(name) {
    return libraryClip(name, LIBRARY_MAX_TAG_LEN);
  }

  function libraryItemKey(kind, id) {
    const cleanKind = kind === "pin" || kind === "pinned" ? "p" : "v";
    const cleanId = String(id || "").trim();
    if (!cleanId) return "";
    return cleanKind + ":" + cleanId;
  }

  function emptyLibraryTags() {
    return { items: {}, updatedAt: 0 };
  }

  function normalizeLibraryTags(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const items = {};
    const srcItems = src.items && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
    for (const key of Object.keys(srcItems).slice(0, 800)) {
      if (!/^[vp]:.+$/.test(key)) continue;
      const list = [];
      const seen = new Set();
      for (const tag of Array.isArray(srcItems[key]) ? srcItems[key] : []) {
        const clean = normalizeLibraryTag(tag);
        const fold = clean.toLowerCase();
        if (!clean || seen.has(fold)) continue;
        seen.add(fold);
        list.push(clean);
        if (list.length >= LIBRARY_MAX_TAGS) break;
      }
      if (list.length) items[key] = list;
    }
    return { items: items, updatedAt: Number(src.updatedAt) || 0 };
  }

  function tagsForLibraryItem(tags, key) {
    const base = normalizeLibraryTags(tags);
    const list = base.items[String(key || "")];
    return list ? list.slice() : [];
  }

  function addLibraryTag(tags, key, name, now) {
    const base = normalizeLibraryTags(tags);
    const itemKey = String(key || "");
    const clean = normalizeLibraryTag(name);
    if (!/^[vp]:.+$/.test(itemKey)) return { tags: base, added: false, error: "That item can't be tagged." };
    if (!clean) return { tags: base, added: false, error: "Enter a tag name." };
    const current = tagsForLibraryItem(base, itemKey);
    if (current.some((tag) => tag.toLowerCase() === clean.toLowerCase())) {
      return { tags: base, added: false, error: null };
    }
    if (current.length >= LIBRARY_MAX_TAGS) {
      return { tags: base, added: false, error: "You can keep up to 12 tags on an item." };
    }
    const items = Object.assign({}, base.items);
    items[itemKey] = current.concat(clean);
    return { tags: { items: items, updatedAt: now || 0 }, added: true, error: null };
  }

  function removeLibraryTag(tags, key, name, now) {
    const base = normalizeLibraryTags(tags);
    const itemKey = String(key || "");
    const clean = normalizeLibraryTag(name).toLowerCase();
    const current = tagsForLibraryItem(base, itemKey);
    const next = current.filter((tag) => tag.toLowerCase() !== clean);
    const items = Object.assign({}, base.items);
    if (next.length) items[itemKey] = next;
    else delete items[itemKey];
    return { tags: { items: items, updatedAt: now || 0 }, removed: next.length !== current.length, error: null };
  }

  function allLibraryTagNames(tags) {
    const base = normalizeLibraryTags(tags);
    const seen = new Set();
    const names = [];
    for (const key of Object.keys(base.items)) {
      for (const tag of base.items[key]) {
        const fold = tag.toLowerCase();
        if (seen.has(fold)) continue;
        seen.add(fold);
        names.push(tag);
      }
    }
    names.sort((a, b) => a.localeCompare(b));
    return names;
  }

  function emptyLibrarySources() {
    return { items: {}, updatedAt: 0 };
  }

  function normalizeLibrarySources(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const items = {};
    const srcItems = src.items && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
    for (const id of Object.keys(srcItems).slice(0, 800)) {
      if (!/^\d{1,30}$/.test(id)) continue;
      const source = String(srcItems[id] || "").toLowerCase();
      if (source === "watch" || source === "read") items[id] = source;
    }
    return { items: items, updatedAt: Number(src.updatedAt) || 0 };
  }

  function setLibrarySource(sources, id, source, now) {
    const base = normalizeLibrarySources(sources);
    const cleanId = String(id || "").trim();
    const cleanSource = String(source || "").toLowerCase();
    if (!/^\d{1,30}$/.test(cleanId) || (cleanSource !== "watch" && cleanSource !== "read")) {
      return { sources: base, error: "Missing item source." };
    }
    const items = Object.assign({}, base.items);
    items[cleanId] = cleanSource;
    return { sources: { items: items, updatedAt: now || 0 }, error: null };
  }

  function inferLibraryKind(video, source) {
    const src = String(source || "").toLowerCase();
    if (src === "read") return "post";
    if (src === "watch") return "video";
    const duration = libraryClip(video && video.duration, 16);
    return duration ? "video" : "post";
  }

  function librarySavedItem(video, source, tags) {
    const snap = snapshotVideo(video);
    if (!snap) return null;
    const kind = inferLibraryKind(snap, source);
    const key = libraryItemKey("video", snap.id);
    return {
      key: key,
      id: snap.id,
      kind: kind,
      source: kind === "post" ? "read" : "watch",
      url: snap.url || ("https://x.com/i/status/" + snap.id),
      handle: snap.handle,
      name: snap.name,
      text: snap.caption,
      image: snap.poster || "",
      avatar: snap.avatar || "",
      timeText: snap.timeText || "",
      duration: snap.duration || "",
      local: true,
      tags: tagsForLibraryItem(tags, key)
    };
  }

  function libraryPinItem(pin, tags) {
    const snap = snapshotMosaicPin(pin);
    if (!snap) return null;
    const key = libraryItemKey("pin", snap.id);
    return {
      key: key,
      id: snap.id,
      postId: snap.postId,
      kind: "pinned",
      source: "mosaic",
      url: snap.url,
      handle: snap.handle,
      name: snap.name,
      text: snap.caption,
      image: snap.image,
      avatar: snap.avatar || "",
      timeText: snap.timeText || "",
      duration: "",
      local: true,
      tags: tagsForLibraryItem(tags, key)
    };
  }

  function collectLibraryItems(input) {
    const state = input && typeof input === "object" ? input : {};
    const categoryId = state.categoryId && state.categoryId !== "*" ? String(state.categoryId) : "*";
    const saved = videosForFilter(state.library, categoryId);
    const sources = normalizeLibrarySources(state.sources);
    const tags = normalizeLibraryTags(state.tags);
    const items = [];
    const seen = new Set();
    for (const video of saved) {
      const item = librarySavedItem(video, sources.items[video.id], tags);
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      items.push(item);
    }
    if (categoryId === "*") {
      const pins = mosaicPinsForFilter(state.mosaicLibrary, "*");
      for (const pin of pins) {
        const item = libraryPinItem(pin, tags);
        if (!item || seen.has(item.key)) continue;
        seen.add(item.key);
        items.push(item);
      }
    }
    return items;
  }

  function normalizeLibraryFilter(value) {
    const filter = String(value || "all").toLowerCase();
    return LIBRARY_FILTERS.indexOf(filter) === -1 ? "all" : filter;
  }

  function libraryBookmarkIsVideo(item) {
    if (!item) return false;
    if (item.hasVideo) return true;
    return !!libraryClip(item.duration, 16);
  }

  function libraryItemPostId(item) {
    if (!item) return "";
    if (item.kind === "pinned") return String(item.postId || "").trim();
    return String(item.id || "").trim();
  }

  function unifyLibraryItems(localItems, bookmarks) {
    const items = [];
    const seenKeys = new Set();
    const seenPosts = new Set();
    for (const item of Array.isArray(localItems) ? localItems : []) {
      if (!item || !item.key || seenKeys.has(item.key)) continue;
      seenKeys.add(item.key);
      items.push(item);
      if (item.kind === "pinned") continue;
      const postId = libraryItemPostId(item);
      if (postId) seenPosts.add(postId);
    }
    for (const item of Array.isArray(bookmarks) ? bookmarks : []) {
      if (!item) continue;
      const postId = libraryItemPostId(item);
      if (postId && seenPosts.has(postId)) continue;
      const key = item.key || (postId ? "b:" + postId : "");
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (postId) seenPosts.add(postId);
      items.push(item);
    }
    return items;
  }

  function libraryFilterNeedsBookmarks(filter) {
    return normalizeLibraryFilter(filter) !== "pinned";
  }

  function libraryViewItems(input) {
    const state = input && typeof input === "object" ? input : {};
    const filter = normalizeLibraryFilter(state.filter);
    const localItems = Array.isArray(state.localItems) ? state.localItems : [];
    const bookmarks = Array.isArray(state.bookmarks) ? state.bookmarks : [];
    if (filter === "bookmarks") return bookmarks.slice();
    if (state.localFolderActive) return localItems.slice();
    return unifyLibraryItems(localItems, bookmarks);
  }

  function libraryUnifiedCount(localItems, bookmarks) {
    return unifyLibraryItems(localItems, bookmarks).length;
  }

  function libraryItemMatchesFilter(item, filter) {
    const next = normalizeLibraryFilter(filter);
    if (!item) return false;
    if (next === "all") return true;
    if (next === "videos") return item.kind === "video" || (item.kind === "bookmark" && libraryBookmarkIsVideo(item));
    if (next === "posts") return item.kind === "post" || (item.kind === "bookmark" && !libraryBookmarkIsVideo(item));
    if (next === "pinned") return item.kind === "pinned";
    if (next === "bookmarks") return item.kind === "bookmark";
    return true;
  }

  function libraryItemMatchesQuery(item, query) {
    const q = libraryClip(query, 120).toLowerCase();
    if (!q) return true;
    if (!item) return false;
    const hay = [
      item.text,
      item.name,
      item.handle,
      String(item.handle || "").replace(/^@+/, ""),
      (item.tags || []).join(" ")
    ].join(" ").toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function libraryItemMatchesTag(item, tag) {
    const clean = normalizeLibraryTag(tag).toLowerCase();
    if (!clean) return true;
    return (item && item.tags || []).some((name) => String(name).toLowerCase() === clean);
  }

  function filterLibraryItems(items, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const list = Array.isArray(items) ? items : [];
    return list.filter((item) => (
      libraryItemMatchesFilter(item, options.filter)
      && libraryItemMatchesQuery(item, options.query)
      && libraryItemMatchesTag(item, options.tag)
    ));
  }

  function libraryLocalCount(items) {
    return (Array.isArray(items) ? items : []).filter((item) => item && item.local).length;
  }

  function libraryViewEmptyPlan(input) {
    const state = input && typeof input === "object" ? input : {};
    const filter = normalizeLibraryFilter(state.filter);
    const visibleCount = Number(state.visibleCount) || 0;
    if (visibleCount > 0) return { show: false, copy: null };
    if (state.query || state.tag) return { show: true, copy: libraryEmptyCopy("search") };
    const needsBookmarks = libraryFilterNeedsBookmarks(filter) && !state.localFolderActive;
    const status = String(state.bookmarksStatus || "");
    if (filter === "bookmarks") {
      const access = libraryBookmarkAccessPlan({
        signedIn: !!state.signedIn,
        loading: status === "loading" || status === "idle",
        unavailable: status === "unavailable",
        count: Number(state.bookmarkCount) || 0
      });
      if (access.status !== "ready") return { show: true, copy: access.copy };
      return { show: true, copy: libraryEmptyCopy("bookmarks-empty") };
    }
    if (needsBookmarks && state.signedIn && (status === "loading" || status === "idle")) {
      return { show: true, copy: libraryEmptyCopy("bookmarks-loading") };
    }
    if (state.localFolderActive) return { show: true, copy: libraryEmptyCopy("folder") };
    if (needsBookmarks && status === "unavailable" && !(Number(state.localCount) > 0)) {
      return { show: true, copy: libraryEmptyCopy("bookmarks-unavailable") };
    }
    return { show: true, copy: libraryEmptyCopy(filter === "all" ? "empty" : filter) };
  }

  function libraryEmptyCopy(kind) {
    if (kind === "search") {
      return { title: "No matching items", sub: "Try another search, filter, or tag." };
    }
    if (kind === "videos") {
      return { title: "No saved videos yet", sub: "Save a video from Watch, or bookmark a video on X, and it will show up here." };
    }
    if (kind === "posts") {
      return { title: "No saved posts yet", sub: "Save a post from Read, or bookmark a post on X, and it will show up here." };
    }
    if (kind === "pinned") {
      return { title: "No pinned images yet", sub: "Pin an image in Mosaic and it will show up here." };
    }
    if (kind === "folder") {
      return { title: "No items in this folder", sub: "Save a video into this folder and it will show up here." };
    }
    if (kind === "bookmarks-signed-out") {
      return {
        title: "Sign in to load X Bookmarks",
        sub: "Library can show your live X bookmarks after you sign in.",
        action: "Open on X",
        href: "https://x.com/i/bookmarks"
      };
    }
    if (kind === "bookmarks-unavailable") {
      return {
        title: "X Bookmarks aren't available right now",
        sub: "Open Bookmarks on X, or try again after signing in.",
        action: "Open on X",
        href: "https://x.com/i/bookmarks"
      };
    }
    if (kind === "bookmarks-empty") {
      return { title: "No X Bookmarks yet", sub: "Bookmark a post on X and it will show up here." };
    }
    if (kind === "bookmarks-loading") {
      return { title: "Loading X Bookmarks…", sub: "Fetching your live bookmarks from X." };
    }
    return {
      title: "Your Library is empty",
      sub: "Save videos in Watch, save posts in Read, pin images in Mosaic, or bookmark posts on X. They all gather here."
    };
  }

  function libraryOpenAction(item) {
    if (!item) return "none";
    if (item.kind === "pinned") return "mosaic-lightbox";
    if (item.kind === "post") return "read-detail";
    if (item.kind === "bookmark") return libraryBookmarkIsVideo(item) ? "watch-stage" : "read-detail";
    return "watch-stage";
  }

  function libraryBookmarkFromSavedItem(video) {
    const snap = snapshotVideo(video);
    if (!snap) return null;
    const handle = String(snap.handle || "").replace(/^@+/, "");
    const duration = snap.duration || "";
    return {
      key: "b:" + snap.id,
      id: snap.id,
      kind: "bookmark",
      source: "x",
      url: snap.url || ("https://x.com/" + (handle || "i") + "/status/" + snap.id),
      handle: handle ? "@" + handle : "",
      name: snap.name || handle,
      text: snap.caption || "",
      image: snap.poster || "",
      avatar: snap.avatar || "",
      timeText: snap.timeText || "",
      duration: duration,
      photos: [],
      hasVideo: !!duration,
      local: false,
      tags: []
    };
  }

  function rememberLibraryBookmarkItem(bookmarks, video) {
    const item = libraryBookmarkFromSavedItem(video);
    const list = Array.isArray(bookmarks) ? bookmarks.slice() : [];
    if (!item) return list;
    return [item].concat(list.filter((row) => row && row.id !== item.id));
  }

  function libraryReturnLabel(viewMode) {
    const mode = normalizeViewMode(viewMode);
    if (mode === "read") return "Back to Read";
    if (mode === "mosaic") return "Back to Mosaic";
    return "Back to Watch";
  }

  function libraryExportFilename(date) {
    const stamp = date instanceof Date ? date : new Date(date || Date.now());
    const year = stamp.getUTCFullYear();
    const month = String(stamp.getUTCMonth() + 1).padStart(2, "0");
    const day = String(stamp.getUTCDate()).padStart(2, "0");
    return "morphx-library-" + year + "-" + month + "-" + day + ".json";
  }

  function exportMorphxLibrary(state, exportedAt) {
    const src = state && typeof state === "object" ? state : {};
    return JSON.stringify({
      kind: "morphx-library",
      version: 1,
      exportedAt: exportedAt || "",
      saved: normalizeLibrary(src.library),
      mosaic: normalizeMosaicLibrary(src.mosaicLibrary),
      tags: normalizeLibraryTags(src.tags),
      sources: normalizeLibrarySources(src.sources)
    }, null, 2);
  }

  function importMorphxLibrary(current, raw, now) {
    const base = current && typeof current === "object" ? current : {};
    const library = normalizeLibrary(base.library);
    const mosaicLibrary = normalizeMosaicLibrary(base.mosaicLibrary);
    const tags = normalizeLibraryTags(base.tags);
    const sources = normalizeLibrarySources(base.sources);
    let parsed = raw;
    if (typeof raw === "string") {
      try { parsed = JSON.parse(raw); }
      catch { return { library: library, mosaicLibrary: mosaicLibrary, tags: tags, sources: sources, imported: 0, error: "That file isn't valid JSON." }; }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.kind !== "morphx-library") {
      return { library: library, mosaicLibrary: mosaicLibrary, tags: tags, sources: sources, imported: 0, error: "That file isn't a MorphX Library backup." };
    }
    const incomingSaved = normalizeLibrary(parsed.saved || parsed.library);
    const incomingMosaic = normalizeMosaicLibrary(parsed.mosaic || parsed.mosaicLibrary);
    const incomingTags = normalizeLibraryTags(parsed.tags);
    const incomingSources = normalizeLibrarySources(parsed.sources);

    const categories = library.categories.slice();
    const nameToId = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    const idMap = new Map();
    for (const cat of incomingSaved.categories) {
      const existing = nameToId.get(cat.name.toLowerCase());
      if (existing) { idMap.set(cat.id, existing); continue; }
      if (categories.length >= 50) break;
      const id = allocCategoryId(categories, cat.id);
      categories.push({ id: id, name: cat.name, createdAt: cat.createdAt });
      nameToId.set(cat.name.toLowerCase(), id);
      idMap.set(cat.id, id);
    }
    const savedItems = Object.assign({}, library.items);
    let imported = 0;
    for (const key of Object.keys(incomingSaved.items)) {
      const row = incomingSaved.items[key];
      const categoryIds = [];
      for (const cid of row.categoryIds) {
        const mapped = idMap.get(cid);
        if (mapped && categoryIds.indexOf(mapped) === -1) categoryIds.push(mapped);
      }
      if (!categoryIds.length) continue;
      const prev = savedItems[row.video.id];
      if (!prev) imported++;
      const union = prev ? prev.categoryIds.slice() : [];
      for (const cid of categoryIds) if (union.indexOf(cid) === -1) union.push(cid);
      savedItems[row.video.id] = { video: mergeSnapshot(prev && prev.video, row.video), categoryIds: union };
    }

    const collections = mosaicLibrary.collections.slice();
    const mosaicNameToId = new Map(collections.map((c) => [c.name.toLowerCase(), c.id]));
    const mosaicIdMap = new Map();
    for (const col of incomingMosaic.collections) {
      const existing = mosaicNameToId.get(col.name.toLowerCase());
      if (existing) { mosaicIdMap.set(col.id, existing); continue; }
      if (collections.length >= MOSAIC_MAX_COLLECTIONS) break;
      let id = col.id;
      if (collections.some((c) => c.id === id)) {
        let n = 2;
        while (collections.some((c) => c.id === col.id + "-" + n)) n++;
        id = col.id + "-" + n;
      }
      collections.push({ id: id, name: col.name, createdAt: col.createdAt });
      mosaicNameToId.set(col.name.toLowerCase(), id);
      mosaicIdMap.set(col.id, id);
    }
    const pinItems = Object.assign({}, mosaicLibrary.items);
    for (const key of Object.keys(incomingMosaic.items)) {
      const row = incomingMosaic.items[key];
      const collectionIds = [];
      for (const cid of row.collectionIds) {
        const mapped = mosaicIdMap.get(cid);
        if (mapped && collectionIds.indexOf(mapped) === -1) collectionIds.push(mapped);
      }
      if (!collectionIds.length) continue;
      const prev = pinItems[row.pin.id];
      if (!prev) imported++;
      const union = prev ? prev.collectionIds.slice() : [];
      for (const cid of collectionIds) if (union.indexOf(cid) === -1) union.push(cid);
      pinItems[row.pin.id] = { pin: row.pin, collectionIds: union };
    }

    let nextTags = tags;
    for (const key of Object.keys(incomingTags.items)) {
      for (const tag of incomingTags.items[key]) {
        nextTags = addLibraryTag(nextTags, key, tag, now).tags;
      }
    }
    const nextSources = normalizeLibrarySources({
      items: Object.assign({}, incomingSources.items, sources.items),
      updatedAt: now || 0
    });

    return {
      library: normalizeLibrary({ categories: categories, items: savedItems, updatedAt: now || 0 }),
      mosaicLibrary: normalizeMosaicLibrary({ collections: collections, items: pinItems, updatedAt: now || 0 }),
      tags: nextTags,
      sources: nextSources,
      imported: imported,
      error: null
    };
  }

  function libraryTweetNode(result) {
    let node = result;
    for (let i = 0; i < 5 && node && typeof node === "object"; i++) {
      if (node.rest_id || node.id_str) {
        if (node.tweet && typeof node.tweet === "object" && (node.tweet.rest_id || node.tweet.id_str) && node.__typename === "TweetWithVisibilityResults") {
          node = node.tweet;
          continue;
        }
        return node;
      }
      if (node.result && typeof node.result === "object") {
        node = node.result;
        continue;
      }
      if (node.tweet && typeof node.tweet === "object") {
        node = node.tweet;
        continue;
      }
      break;
    }
    return node && typeof node === "object" && (node.rest_id || node.id_str) ? node : null;
  }

  function libraryTweetHandle(tweet) {
    const core = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = core && core.legacy;
    const nested = core && core.core;
    const user = tweet && tweet.user;
    return String((legacy && legacy.screen_name) || (nested && nested.screen_name) || (user && (user.screen_name || user.screenName)) || "").replace(/^@+/, "");
  }

  function libraryTweetName(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = user && user.legacy;
    const nested = user && user.core;
    const v11 = tweet && tweet.user;
    return libraryClip((nested && nested.name) || (legacy && legacy.name) || (v11 && v11.name) || "", 80);
  }

  function libraryTweetAvatar(tweet) {
    const user = tweet && tweet.core && tweet.core.user_results && tweet.core.user_results.result;
    const legacy = user && user.legacy;
    const nested = user && user.avatar;
    const v11 = tweet && tweet.user;
    return String(
      (legacy && (legacy.profile_image_url_https || legacy.profile_image_url))
      || (nested && nested.image_url)
      || (v11 && (v11.profile_image_url_https || v11.profile_image_url))
      || ""
    ).trim().slice(0, 500);
  }

  function libraryTweetText(tweet) {
    return tweetDisplayText(tweet).slice(0, 4000);
  }

  function libraryTweetMedia(tweet) {
    const lists = [];
    const legacy = tweet && tweet.legacy || {};
    if (legacy.extended_entities && Array.isArray(legacy.extended_entities.media)) lists.push(legacy.extended_entities.media);
    if (legacy.entities && Array.isArray(legacy.entities.media)) lists.push(legacy.entities.media);
    if (tweet && Array.isArray(tweet.media_entities2)) lists.push(tweet.media_entities2);
    const photos = [];
    let videoPoster = "";
    let duration = "";
    for (const list of lists) {
      for (const media of list) {
        const type = String(media && media.type || "");
        const src = String(media && (media.media_url_https || media.media_url) || "").trim();
        if (type === "photo" && /^https?:\/\//i.test(src) && photos.indexOf(src) === -1) photos.push(src);
        if ((type === "video" || type === "animated_gif") && !videoPoster) {
          videoPoster = src;
          const ms = media.video_info && media.video_info.duration_millis;
          if (ms) {
            const total = Math.round(Number(ms) / 1000);
            const m = Math.floor(total / 60);
            const s = String(total % 60).padStart(2, "0");
            duration = m + ":" + s;
          } else {
            duration = "Video";
          }
        }
      }
    }
    return { photos: photos, videoPoster: videoPoster, duration: duration, hasVideo: !!videoPoster };
  }

  function libraryBookmarkFromTweet(tweet) {
    const outer = libraryTweetNode(tweet) || tweet;
    const node = (typeof tweetDisplayed === "function" ? tweetDisplayed(outer) : outer) || outer;
    if (!node || typeof node !== "object") return null;
    const id = String(node.rest_id || node.id_str || outer.rest_id || outer.id_str || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const handle = libraryTweetHandle(node);
    const media = libraryTweetMedia(node);
    return {
      key: "b:" + id,
      id: id,
      kind: "bookmark",
      source: "x",
      url: "https://x.com/" + (handle || "i") + "/status/" + id,
      handle: handle ? "@" + handle : "",
      name: libraryTweetName(node) || handle,
      text: libraryTweetText(node),
      image: media.photos[0] || media.videoPoster || "",
      avatar: libraryTweetAvatar(node),
      timeText: "",
      duration: media.duration,
      photos: media.photos,
      hasVideo: media.hasVideo,
      local: false,
      tags: []
    };
  }

  function libraryBookmarkCursor(body) {
    const found = [];
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const kind = String(node.cursorType || node.cursor_type || "").replace(/[_-]+/g, "").toLowerCase();
      const entry = String(node.entryId || "").toLowerCase();
      const value = typeof node.value === "string" ? node.value : (typeof node.cursorValue === "string" ? node.cursorValue : "");
      if (value && (kind === "bottom" || kind === "showmore" || entry.indexOf("cursor-bottom") === 0 || entry.indexOf("cursor-showmore") === 0)) {
        found.push({ kind: kind || (entry.indexOf("cursor-bottom") === 0 ? "bottom" : "showmore"), value: value });
      }
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
    }
    for (let i = found.length - 1; i >= 0; i--) if (found[i].kind === "bottom") return found[i].value;
    for (let i = found.length - 1; i >= 0; i--) if (found[i].value) return found[i].value;
    return "";
  }

  function bookmarkTimelineRoot(body) {
    const data = body && body.data;
    if (!data || typeof data !== "object") return null;
    const packed = data.bookmark_timeline_v2 || data.bookmark_timeline || data.bookmark_collection_timeline || null;
    if (!packed || typeof packed !== "object") return null;
    if (packed.timeline && typeof packed.timeline === "object") return packed.timeline;
    return packed;
  }

  function libraryBookmarksFromTimeline(body) {
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { return { posts: [], cursor: "" }; }
    }
    const posts = [];
    const seen = new Set();
    let instructions = typeof bookmarkInstructions === "function" ? bookmarkInstructions(body) : [];
    if (!instructions.length) {
      const timeline = bookmarkTimelineRoot(body);
      if (timeline && Array.isArray(timeline.instructions)) instructions = timeline.instructions;
    }
    for (const instruction of instructions) {
      const entries = [];
      if (instruction && Array.isArray(instruction.entries)) {
        for (const entry of instruction.entries) entries.push(entry);
      }
      if (instruction && instruction.entry) entries.push(instruction.entry);
      for (const entry of entries) {
        const packets = typeof bookmarkTweetPackets === "function" ? bookmarkTweetPackets(entry) : [];
        for (const packet of packets) {
          const packed = packet && (packet.tweet_results || packet.tweetResult || packet.tweetResults);
          const tweet = packed && (packed.result || packed);
          const parsed = tweet ? libraryBookmarkFromTweet(tweet) : null;
          if (parsed && !seen.has(parsed.id)) {
            seen.add(parsed.id);
            posts.push(parsed);
          }
        }
      }
    }
    if (!posts.length) {
      const stack = [body];
      const visited = new Set();
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== "object" || visited.has(node)) continue;
        visited.add(node);
        if (Array.isArray(node)) {
          for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
          continue;
        }
        const packed = node.tweet_results || node.tweetResult || node.tweetResults;
        const tweet = packed && (packed.result || packed);
        const parsed = tweet ? libraryBookmarkFromTweet(tweet) : null;
        if (parsed && !seen.has(parsed.id)) {
          seen.add(parsed.id);
          posts.push(parsed);
        }
        const keys = Object.keys(node);
        for (let i = keys.length - 1; i >= 0; i--) stack.push(node[keys[i]]);
      }
    }
    if (!posts.length) {
      try { console.info("MorphX bookmark parse empty", body && body.data ? Object.keys(body.data) : Object.keys(body || {})); } catch { /* ignore */ }
    }
    return { posts: posts, cursor: libraryBookmarkCursor(body) };
  }

  function libraryBookmarkAccessPlan(state) {
    const next = state && typeof state === "object" ? state : {};
    if (!next.signedIn) return { status: "signed-out", copy: libraryEmptyCopy("bookmarks-signed-out") };
    if (next.loading) return { status: "loading", copy: libraryEmptyCopy("bookmarks-loading") };
    if (next.unavailable) return { status: "unavailable", copy: libraryEmptyCopy("bookmarks-unavailable") };
    if (!(next.count > 0)) return { status: "empty", copy: libraryEmptyCopy("bookmarks-empty") };
    return { status: "ready", copy: null };
  }

  function libraryStoragePlan() {
    return { chromeLocal: true, localStorage: true, server: false };
  }

  function libraryHelpCopy() {
    return {
      title: "About Library",
      sections: [
        {
          heading: "What's here",
          text: "Videos you save in Watch, posts you save in Read, images you pin in Mosaic, your local folders, and X Bookmarks. All, Videos, and Posts include matching X Bookmarks, and named folders appear when they are available on your account."
        },
        {
          heading: "Stored on this device",
          text: "Your saved items, pins, and tags stay private and local on this device. No account or server is required."
        },
        {
          heading: "Backup & move",
          text: "Use Export JSON and Import JSON anytime to back up your Library or move it to another device."
        }
      ]
    };
  }

  function libraryHelpTogglePlan(open) {
    return { open: !open };
  }

  function libraryLocalFolders(categories) {
    const list = Array.isArray(categories) ? categories : [];
    const out = [];
    const seen = new Set();
    for (const cat of list) {
      if (!cat || typeof cat !== "object") continue;
      const id = String(cat.id || "").trim();
      const name = String(cat.name || "").replace(/\s+/g, " ").trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({ id: id, name: name, kind: "local" });
    }
    return out;
  }

  function libraryXBookmarkFolders(state) {
    const next = state && typeof state === "object" ? state : {};
    if (!next.signedIn) return [];
    const folders = [{ id: "", name: "All Bookmarks", kind: "all" }];
    if (!next.folderMode) return folders;
    const list = Array.isArray(next.folders) ? next.folders : [];
    const seen = new Set();
    for (const folder of list) {
      if (!folder || typeof folder !== "object") continue;
      const id = String(folder.id || "").trim();
      const name = String(folder.name || "").replace(/\s+/g, " ").trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      folders.push({
        id: id,
        name: name,
        kind: "folder",
        color: String(folder.color || "").trim()
      });
    }
    return folders;
  }

  function libraryFolderSections(state) {
    const next = state && typeof state === "object" ? state : {};
    const local = libraryLocalFolders(next.categories);
    const xBookmarks = libraryXBookmarkFolders(next);
    return {
      localTitle: "Local Folders",
      xTitle: "X Bookmarks",
      local: local,
      xBookmarks: xBookmarks,
      showLocal: local.length > 0,
      showX: xBookmarks.length > 0
    };
  }

  function libraryXFolderOpenPlan(kind, folderId) {
    const nextKind = String(kind || "") === "folder" ? "folder" : "all";
    const id = nextKind === "folder" ? String(folderId || "").trim() : "";
    if (nextKind === "folder" && !id) {
      return { open: false, closeLibrary: false, viewMode: "watch", kind: "all", folderId: "" };
    }
    return { open: true, closeLibrary: true, viewMode: "watch", kind: nextKind, folderId: id };
  }

  function libraryLocalFolderFilterPlan(folderId, categories) {
    const id = String(folderId || "").trim();
    if (!id) return { folderId: "", active: false };
    const local = libraryLocalFolders(categories);
    if (!local.some((folder) => folder.id === id)) return { folderId: "", active: false };
    return { folderId: id, active: true };
  }

  function libraryFolderRenderSig(state) {
    const next = state && typeof state === "object" ? state : {};
    const sections = libraryFolderSections(next);
    const active = String(next.activeLocal || "").trim();
    return [
      sections.showLocal ? "1" : "0",
      sections.showX ? "1" : "0",
      active,
      sections.local.map((folder) => folder.id + ":" + folder.name).join(","),
      sections.xBookmarks.map((folder) => folder.id + ":" + folder.name + ":" + (folder.color || "")).join(",")
    ].join("|");
  }

  function libraryFolderRenderPlan(prevSig, nextSig) {
    return { rebuild: String(prevSig || "") !== String(nextSig || "") };
  }
  /* LIBRARY_MODE_END */

  /* CHROME_MENUS_START */
  const SS_CHROME_MENUS = "xvt:chromeMenus";
  const LS_CHROME_MENUS = "xvtChromeMenus";

  function chromeMenusPhoneViewport(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (w > 0 && w <= 599) return true;
    if (h > 0 && h <= 520 && w > h && w <= 959) return true;
    return false;
  }

  function chromeMenusToggleLabel(open) {
    return open ? "Hide" : "Menus";
  }

  function chromeMenusStoredFlag(value) {
    if (value === true || value === 1 || value === "1" || value === "true") return true;
    if (value === false || value === 0 || value === "0" || value === "false") return false;
    return null;
  }

  function chromeMenusReadStored(localValue, sessionValue, extensionValue) {
    const local = chromeMenusStoredFlag(localValue);
    if (local !== null) return local;
    const session = chromeMenusStoredFlag(sessionValue);
    if (session !== null) return session;
    return chromeMenusStoredFlag(extensionValue);
  }

  function chromeMenusStartOpen(phone, stored) {
    const flag = chromeMenusStoredFlag(stored);
    if (flag !== null) return flag;
    return false;
  }

  const SS_BOOKMARKS_SECTION = "xvt:bookmarksSection";
  const LS_BOOKMARKS_SECTION = "xvtBookmarksSectionOpen";

  function bookmarksSectionToggleLabel(open) {
    return open ? "Hide Bookmarks" : "Show Bookmarks";
  }

  function bookmarksSectionToggleAria(open) {
    return open ? "Hide Bookmarks" : "Show Bookmarks";
  }

  function bookmarksSectionStoredFlag(value) {
    return chromeMenusStoredFlag(value);
  }

  function bookmarksSectionReadStored(localValue, sessionValue, extensionValue) {
    return chromeMenusReadStored(localValue, sessionValue, extensionValue);
  }

  function bookmarksSectionStartOpen(stored) {
    const flag = bookmarksSectionStoredFlag(stored);
    if (flag !== null) return flag;
    return true;
  }
  /* CHROME_MENUS_END */

  /* USER_PREFS_START */
  const LS_AUTO_TRANSLATE = "xvtAutoTranslate";
  const LS_AUTO_TRANSLATE_SET = "xvtAutoTranslateUserSet";
  const LS_VIEW_MODE = "xvtViewMode";
  const LS_AUTOPLAY = "xvtAutoplay";
  const LS_SLEEP_CHOICE = "xvtSleepChoice";
  const LS_PINNED = "xvtPinnedChannels";
  const LS_BOOKMARKS_OPEN = "xvt_bookmark_folders_open";
  const LS_STUDIO_TAB = "xvtStudioTab";
  const LS_STUDIO_PAGE_SIZE = "xvtStudioPageSize";
  const LS_XFOLDER_BANNER = "xvtXFolderBanner";

  function prefStoredFlag(value) {
    if (value === true || value === 1 || value === "1" || value === "true") return true;
    if (value === false || value === 0 || value === "0" || value === "false") return false;
    return null;
  }

  function autoTranslatePlan(stored, userSet) {
    const chosen = prefStoredFlag(userSet);
    const flag = prefStoredFlag(stored);
    if (chosen === true && flag !== null) return flag;
    if (flag === true) return true;
    return true;
  }

  function autoplayPlan(stored) {
    const flag = prefStoredFlag(stored);
    if (flag !== null) return flag;
    return true;
  }

  function prefReadStored(localValue, extensionValue) {
    if (localValue !== null && localValue !== undefined && localValue !== "") return localValue;
    if (extensionValue !== null && extensionValue !== undefined) return extensionValue;
    return null;
  }

  function prefPick(localValue, sessionValue, extensionValue) {
    if (localValue !== null && localValue !== undefined && localValue !== "") return localValue;
    if (sessionValue !== null && sessionValue !== undefined && sessionValue !== "") return sessionValue;
    if (extensionValue !== null && extensionValue !== undefined) return extensionValue;
    return null;
  }
  /* USER_PREFS_END */

  /* TWEET_DOM_START */
  function xStatusHost(hostname) {
    const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
    return host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com");
  }

  function statusFromHref(href) {
    const raw = String(href || "").trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw, "https://x.com");
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      if (parsed.hostname && !xStatusHost(parsed.hostname)) return null;
      const path = parsed.pathname || "";
      const named = path.match(/\/([^/]+)\/status(?:es)?\/(\d+)(?:\/|$)/i);
      if (named && named[1].toLowerCase() !== "i") {
        return {
          handle: named[1],
          id: named[2],
          url: "https://x.com/" + named[1] + "/status/" + named[2]
        };
      }
      const bare = path.match(/\/status(?:es)?\/(\d+)(?:\/|$)/i);
      if (!bare) return null;
      return { handle: "i", id: bare[1], url: "https://x.com/i/status/" + bare[1] };
    } catch {
      return null;
    }
  }

  function studioTimelineOps() {
    return ["UserMedia", "UserTweets", "UserOriginalsTimeline", "SearchTimeline"];
  }

  function studioTimelineShouldFallback(state) {
    const videos = Number(state && state.videoCount) || 0;
    if (videos > 0) return false;
    const status = state && state.httpStatus;
    if (status == null || status === 0) return true;
    if (status === 400 || status === 403 || status === 404 || status === 422) return true;
    if (status >= 200 && status < 300) return true;
    return status >= 400;
  }

  function studioVideoFromHarvestItem(item, handle) {
    if (!item || typeof item !== "object") return null;
    const id = String(item.id || "").trim();
    if (!/^\d{1,30}$/.test(id)) return null;
    const want = String(handle || "").replace(/^@+/, "").trim().toLowerCase();
    if (!want) return null;
    let got = String(item.handle || "").replace(/^@+/, "").trim().toLowerCase();
    if (!got) {
      const parsed = statusFromHref(item.url || "");
      if (parsed && parsed.handle && parsed.handle !== "i") got = String(parsed.handle).toLowerCase();
    }
    if (!got || got !== want) return null;
    const parseCount = (value) => {
      if (value == null || value === "") return null;
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
      const text = String(value).replace(/,/g, "").trim();
      if (/^\d+$/.test(text)) {
        const n = Number(text);
        return Number.isSafeInteger(n) ? n : null;
      }
      const compact = text.match(/(\d+(?:\.\d+)?)\s*([KMB])?\b/i);
      if (!compact) return null;
      const mult = { k: 1e3, m: 1e6, b: 1e9 }[(compact[2] || "").toLowerCase()] || 1;
      const n = Math.round(parseFloat(compact[1]) * mult);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    };
    const views = parseCount(item.views != null ? item.views : (item.viewCount != null ? item.viewCount : item.view_count));
    const likes = parseCount(item.likes);
    let time = 0;
    const stamps = [item.datetime, item.created_at, item.createdAt];
    for (let i = 0; i < stamps.length; i++) {
      const parsed = Date.parse(String(stamps[i] || ""));
      if (Number.isFinite(parsed) && parsed > 0) { time = parsed; break; }
    }
    if (!(time > 0)) {
      try {
        const n = BigInt(id);
        if (n > 0n) time = Number((n >> 22n) + 1288834974657n);
      } catch { time = 0; }
    }
    let date = item.timeText || "";
    if (time > 0) {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const stamped = new Date(time);
      date = months[stamped.getUTCMonth()] + " " + stamped.getUTCDate() + ", " + stamped.getUTCFullYear();
    }
    return {
      id: id,
      url: item.url || ("https://x.com/" + (got || "i") + "/status/" + id),
      handle: got ? "@" + got : "",
      name: item.name || "",
      text: item.caption || item.text || "",
      poster: item.poster || "",
      avatar: item.avatar || "",
      duration: item.duration || "",
      date: date,
      time: time,
      views: views,
      likes: likes,
      reposts: null,
      replies: null,
      quotes: null,
      bookmarks: null,
      engagements: Number.isFinite(likes) ? likes : null,
      engagementRate: null,
      downloadUrl: "",
      mediaKind: "mp4"
    };
  }
  /* TWEET_DOM_END */

  /* SEARCH_FILTERS_START */
  const SEARCH_FILTERS_STORE = "xvt:searchFilters";
  const SEARCH_TIME_MS = { "1h": 3600000, "24h": 86400000, "7d": 604800000 };

  function emptySearchFilters() {
    return { time: "any", location: "", nearMe: false, liveNow: false, keyword: "" };
  }

  function normalizeSearchTime(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (raw === "1h" || raw === "24h" || raw === "7d") return raw;
    return "any";
  }

  function sanitizeSearchLocation(value) {
    return String(value == null ? "" : value)
      .replace(/["“”]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function searchPlaceTerm(location) {
    const label = sanitizeSearchLocation(location);
    if (!label || /^near me$/i.test(label)) return "";
    const city = (label.split(",")[0] || "").trim() || label;
    if (!city) return "";
    return /\s/.test(city) ? '"' + city + '"' : city;
  }

  function normalizeSearchFilters(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const nearMe = src.nearMe === true || /^near me$/i.test(String(src.location || "").trim());
    return {
      time: normalizeSearchTime(src.time),
      location: nearMe ? "" : sanitizeSearchLocation(src.location),
      nearMe: nearMe,
      liveNow: src.liveNow === true,
      keyword: displaySearchKeyword(src.keyword)
    };
  }

  function searchFiltersActive(filters) {
    const next = normalizeSearchFilters(filters);
    return next.time !== "any" || !!next.location || next.nearMe || next.liveNow;
  }

  function searchTimeMs(time) {
    return SEARCH_TIME_MS[normalizeSearchTime(time)] || 0;
  }

  function searchSinceTime(time, now) {
    const ms = searchTimeMs(time);
    if (!ms) return null;
    const stamp = Number(now);
    const base = Number.isFinite(stamp) ? stamp : Date.now();
    return Math.floor((base - ms) / 1000);
  }

  function searchLocationQueryTerm(filters) {
    const next = normalizeSearchFilters(filters);
    if (next.nearMe) return "near:me";
    return searchPlaceTerm(next.location);
  }

  function stripSearchFilterOperators(query) {
    return String(query || "")
      .replace(/\s*near:"[^"]*"\s*/ig, " ")
      .replace(/\s*near:[^\s"]+\s*/ig, " ")
      .replace(/\s*within:\d+(?:\.\d+)?(?:mi|km)\b/ig, " ")
      .replace(/\s*geocode:[^\s]+\s*/ig, " ")
      .replace(/\s*since_time:\d+\b/ig, " ")
      .replace(/\s*since:\d{4}-\d{2}-\d{2}\b/ig, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripSearchPlaceTerm(query, location) {
    const term = searchPlaceTerm(location);
    if (!term) return String(query || "").replace(/\s+/g, " ").trim();
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return String(query || "")
      .replace(new RegExp("(?:^|\\s)" + escaped + "(?=\\s|$)", "ig"), " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const LIVE_BROADCAST_QUERY = "url:x.com/i/broadcasts";

  function liveBroadcastQueryActive(query) {
    const text = String(query || "");
    return /\bfilter:broadcasts\b/i.test(text) || /\burl:(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/i\/broadcasts\b/i.test(text);
  }

  function stripLiveBroadcastOperators(query) {
    return String(query || "")
      .replace(/\s*filter:broadcasts\b/ig, " ")
      .replace(/\s*url:(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/i\/broadcasts\b/ig, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function displaySearchKeyword(query) {
    return stripLiveBroadcastOperators(stripSearchFilterOperators(query)
      .replace(/\s*filter:native_video\b/ig, " ")
      .replace(/\s*filter:images\b/ig, " ")
      .replace(/\s*filter:media\b/ig, " "))
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseSearchFiltersFromQuery(query, now) {
    const text = String(query || "");
    const filters = emptySearchFilters();
    if (/\bnear:me\b/i.test(text)) filters.nearMe = true;
    else {
      const quoted = text.match(/\bnear:"([^"]*)"/i);
      const bare = !quoted ? text.match(/\bnear:([^\s"]+)/i) : null;
      if (quoted) filters.location = sanitizeSearchLocation(quoted[1]);
      else if (bare && !/^me$/i.test(bare[1])) filters.location = sanitizeSearchLocation(bare[1]);
    }
    const since = text.match(/\bsince_time:(\d+)\b/i);
    if (since) filters.time = inferSearchTimeFromSince(since[1], now);
    if (liveBroadcastQueryActive(text)) filters.liveNow = true;
    filters.keyword = stripSearchPlaceTerm(displaySearchKeyword(text), filters.location);
    return filters;
  }

  function inferSearchTimeFromSince(since, now) {
    const ts = Number(since);
    if (!Number.isFinite(ts) || ts <= 0) return "any";
    const stamp = Number(now);
    const base = Number.isFinite(stamp) ? stamp : Date.now();
    const age = (base / 1000) - ts;
    if (age <= 3600 + 180) return "1h";
    if (age <= 86400 + 180) return "24h";
    if (age <= 604800 + 180) return "7d";
    return "any";
  }

  function searchFilterChipLabel(filters) {
    const next = normalizeSearchFilters(filters);
    const bits = [];
    if (next.liveNow) bits.push("Live now");
    if (next.time !== "any") bits.push(next.time);
    if (next.nearMe) bits.push("Near me");
    else if (next.location) bits.push(next.location);
    return bits.join(" · ");
  }

  function mediaFilterForMode(mode, filters) {
    const next = normalizeSearchFilters(filters);
    if (next.liveNow) return LIVE_BROADCAST_QUERY;
    if (mode === "mosaic") return "filter:images";
    if (mode === "read") return "";
    return "filter:native_video";
  }

  function searchKeywordForQuery(raw) {
    const keyword = displaySearchKeyword(raw);
    const from = keyword.match(/^from:@?([A-Za-z0-9_]{1,15})$/i);
    if (from) return "from:" + from[1];
    const at = keyword.match(/^@([A-Za-z0-9_]{1,15})$/);
    if (at) return "from:" + at[1];
    return keyword;
  }

  function buildFilteredSearchQuery(opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const mode = options.mode === "read" || options.mode === "mosaic" ? options.mode : "watch";
    const filters = normalizeSearchFilters(options);
    const keyword = searchKeywordForQuery(options.keyword);
    const parts = [];
    if (keyword) parts.push(keyword);
    const media = mediaFilterForMode(mode, filters);
    const joined = parts.join(" ");
    if (filters.liveNow && media && !liveBroadcastQueryActive(joined)) parts.push(media);
    else if (mode === "watch" && media && !/\bfilter:native_video\b/i.test(joined)) parts.push(media);
    else if (mode === "mosaic" && media && searchFiltersActive(filters) && !/\bfilter:images\b/i.test(joined)) parts.push(media);
    const place = searchLocationQueryTerm(filters);
    if (place) parts.push(place);
    const since = searchSinceTime(filters.time, options.now);
    if (since != null) parts.push("since_time:" + since);
    let query = parts.join(" ").replace(/\s+/g, " ").trim();
    if (filters.liveNow) {
      query = query.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
      if (!liveBroadcastQueryActive(query)) query = (query + " " + LIVE_BROADCAST_QUERY).trim();
    }
    return query;
  }

  function searchFeedForFilters(filters, currentFeed) {
    const next = normalizeSearchFilters(filters);
    if (next.liveNow) return "live";
    if (String(currentFeed || "") === "top") return "top";
    return "live";
  }

  function searchFilterUrl(query, filters, feed) {
    const q = String(query || "").trim();
    const sort = searchFeedForFilters(filters, feed);
    const next = normalizeSearchFilters(filters);
    return "https://x.com/search?q=" + encodeURIComponent(q) + "&f=" + sort + (next.nearMe ? "&lf=on" : "");
  }

  function itemTimestampMs(item) {
    if (!item || typeof item !== "object") return 0;
    const numeric = [item.time, item.timestamp, item.createdAtMs, item.created_at_ms];
    for (let i = 0; i < numeric.length; i++) {
      const value = numeric[i];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
      }
      if (typeof value === "string" && /^\d{10,13}$/.test(value.trim())) {
        const n = Number(value.trim());
        if (n > 0) return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
      }
    }
    const stamps = [item.datetime, item.created_at, item.createdAt, item.date];
    for (let i = 0; i < stamps.length; i++) {
      const raw = stamps[i];
      if (raw == null || raw === "") continue;
      if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
        return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
      }
      const parsed = Date.parse(String(raw));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    const id = String(item.postId || item.id || "").split(":")[0];
    try {
      const n = BigInt(id || "0");
      if (n > 0n) return Number((n >> 22n) + 1288834974657n);
    } catch { /* ignore malformed ids */ }
    return 0;
  }

  function timeFilterCutoffMs(time, now) {
    const ms = searchTimeMs(time);
    if (!ms) return 0;
    const stamp = Number(now);
    const base = Number.isFinite(stamp) ? stamp : Date.now();
    return base - ms;
  }

  function itemPassesTimeFilter(item, time, now) {
    if (normalizeSearchTime(time) === "any") return true;
    const stamp = itemTimestampMs(item);
    if (!(stamp > 0)) return false;
    return stamp >= timeFilterCutoffMs(time, now);
  }

  function filterItemsByTime(list, time, now) {
    const items = Array.isArray(list) ? list : [];
    if (normalizeSearchTime(time) === "any") return items.slice();
    return items.filter((item) => itemPassesTimeFilter(item, time, now));
  }

  function searchFiltersEmptyCopy(mode, filters) {
    const next = normalizeSearchFilters(filters);
    const noun = next.liveNow ? "live broadcasts" : mode === "read" ? "posts" : mode === "mosaic" ? "images" : "videos";
    return {
      title: "No " + noun + " match these filters",
      sub: "Try a wider time range or another location, or clear the filters to see this feed again.",
      action: "Clear filters"
    };
  }

  function clearSearchFilters(current) {
    const keyword = current && typeof current === "object" ? displaySearchKeyword(current.keyword) : "";
    return { time: "any", location: "", nearMe: false, liveNow: false, keyword: keyword };
  }

  function broadcastFromHref(href) {
    const raw = String(href || "").trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw, "https://x.com");
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      const host = String(parsed.hostname || "").toLowerCase();
      if (host && host !== "x.com" && !host.endsWith(".x.com") && host !== "twitter.com" && !host.endsWith(".twitter.com")) return null;
      const match = (parsed.pathname || "").match(/\/i\/broadcasts\/([A-Za-z0-9_-]{4,64})(?:\/|$)/i);
      if (!match) return null;
      return { id: match[1], url: "https://x.com/i/broadcasts/" + match[1] };
    } catch {
      return null;
    }
  }

  function liveBadgeText(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return /^(live|live now)$/i.test(text);
  }

  function liveBroadcastSignals(snapshot) {
    const snap = snapshot && typeof snapshot === "object" ? snapshot : {};
    const hrefs = Array.isArray(snap.hrefs) ? snap.hrefs : [];
    const testIds = (Array.isArray(snap.testIds) ? snap.testIds : []).map((id) => String(id || "").toLowerCase());
    const labels = Array.isArray(snap.labels) ? snap.labels : [];
    const texts = Array.isArray(snap.texts) ? snap.texts : [];
    const broadcast = hrefs.map(broadcastFromHref).find(Boolean) || null;
    const hasBroadcastUrl = !!broadcast;
    const hasCardWrapper = testIds.indexOf("card.wrapper") !== -1;
    const hasLiveEvent = testIds.some((id) => id === "broadcast" || id.indexOf("liveevent") !== -1 || id.indexOf("broadcast") !== -1);
    const hasLiveBadge = texts.some(liveBadgeText) || labels.some((label) => liveBadgeText(label) || (/\blive\b/i.test(String(label || "")) && /broadcast|stream|video/i.test(String(label || ""))));
    const ended = texts.some((text) => /^(replay|ended|broadcast ended)$/i.test(String(text || "").trim()))
      || labels.some((label) => /\b(replay|ended)\b/i.test(String(label || "")));
    const hasVideoPlayer = !!snap.hasVideoPlayer || testIds.some((id) => id === "videoplayer" || id === "videocomponent");
    const isBroadcast = hasBroadcastUrl || hasLiveEvent || (hasCardWrapper && (hasLiveBadge || hasBroadcastUrl));
    const isLive = !ended && hasLiveBadge;
    const badge = isLive ? "LIVE" : (isBroadcast ? "BROADCAST" : "");
    return {
      broadcast: broadcast,
      isBroadcast: isBroadcast,
      isLive: isLive,
      ended: ended,
      badge: badge,
      collectable: hasVideoPlayer || isBroadcast || hasLiveBadge
    };
  }

  function broadcastBadgeForItem(signals, datetime, now) {
    const info = signals && typeof signals === "object" ? signals : {};
    if (info.badge === "LIVE") return "LIVE";
    if (!info.isBroadcast && info.badge !== "BROADCAST") return "";
    if (info.ended) return "BROADCAST";
    const stamp = Date.parse(String(datetime || ""));
    const base = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (Number.isFinite(stamp) && stamp > 0 && (base - stamp) <= 6 * 3600000) return "LIVE";
    return "BROADCAST";
  }

  const SS_HOME_SEARCH_CLEAR = "xvt:homeSearchClear";
  const HOME_SEARCH_CLEAR_SETTLE_MS = 1500;
  const HOME_SEARCH_CLEAR_MAX_MS = 8000;

  function homeTabClearsSearch(name) {
    const tab = String(name || "").trim().toLowerCase();
    return tab === "following" || tab === "for you";
  }

  function homeSearchPathname(path) {
    let pathname = "/";
    try {
      pathname = new URL(String(path || "/"), "https://x.com").pathname;
    } catch {
      pathname = String(path || "/");
    }
    if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
    return pathname || "/";
  }

  function homeSearchQueryKey(query) {
    return String(query || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  // After For You / Following, keep the Search box empty while X finishes
  // leaving /search?q=... and while /home settles. A new query or typed edit
  // releases the hold so later searches still fill the field.
  function homeSearchHydrationHold(state) {
    const src = state && typeof state === "object" ? state : {};
    if (!src.held || src.userEdited) return false;
    const now = Number(src.now);
    const at = Number(src.at);
    const stamp = Number.isFinite(now) ? now : Date.now();
    const started = Number.isFinite(at) ? at : 0;
    if (started <= 0) return false;
    const age = stamp - started;
    if (age > HOME_SEARCH_CLEAR_MAX_MS) return false;
    const pathname = homeSearchPathname(src.path || src.pathname || "/");
    if (pathname === "/search" || pathname.indexOf("/search/") === 0) {
      const current = homeSearchQueryKey(src.query);
      const from = homeSearchQueryKey(src.fromQuery);
      if (!current || current === from) return true;
      return false;
    }
    return age < HOME_SEARCH_CLEAR_SETTLE_MS;
  }
  /* SEARCH_FILTERS_END */

  /* WATCH_LENGTH_FILTER_START */
  const WATCH_LENGTH_FILTERS = [
    { id: "all", label: "All" },
    { id: "short", label: "Short <2m" },
    { id: "long", label: "Long 5m+" },
    { id: "full", label: "Full 20m+" }
  ];

  function normalizeWatchLengthFilter(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (raw === "short" || raw === "long" || raw === "full") return raw;
    return "all";
  }

  function watchLengthFilterLabel(value) {
    const id = normalizeWatchLengthFilter(value);
    const found = WATCH_LENGTH_FILTERS.find((row) => row.id === id);
    return found ? found.label : "All";
  }

  function parseWatchDurationSeconds(value) {
    if (value == null || value === "") return null;
    if (typeof value === "object") {
      if (value.duration_millis != null && value.duration_millis !== "") {
        const ms = Number(value.duration_millis);
        if (Number.isFinite(ms) && ms > 0) return ms / 1000;
      }
      if (value.durationMs != null && value.durationMs !== "") {
        const ms = Number(value.durationMs);
        if (Number.isFinite(ms) && ms > 0) return ms / 1000;
      }
      if (Object.prototype.hasOwnProperty.call(value, "duration")) {
        return parseWatchDurationSeconds(value.duration);
      }
      return null;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value <= 0) return null;
      return value;
    }
    const raw = String(value).replace(/\s+/g, " ").trim();
    if (!raw) return null;
    if (/^(gif|video|live|broadcast)$/i.test(raw)) return null;
    const msMatch = raw.match(/^(\d+(?:\.\d+)?)\s*ms$/i);
    if (msMatch) {
      const ms = Number(msMatch[1]);
      return Number.isFinite(ms) && ms > 0 ? ms / 1000 : null;
    }
    const secMatch = raw.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds)$/i);
    if (secMatch) {
      const sec = Number(secMatch[1]);
      return Number.isFinite(sec) && sec > 0 ? sec : null;
    }
    const clock = raw.match(/^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/);
    if (clock) {
      const first = Number(clock[1]);
      const second = Number(clock[2]);
      if (clock[3] != null) return first * 3600 + second * 60 + Number(clock[3]);
      return first * 60 + second;
    }
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    return null;
  }

  function watchItemDurationSeconds(item) {
    if (item == null || item === "") return null;
    if (typeof item !== "object") return parseWatchDurationSeconds(item);
    const fromBadge = parseWatchDurationSeconds(item.duration);
    if (fromBadge != null) return fromBadge;
    return parseWatchDurationSeconds(item);
  }

  function watchLengthFilterMatches(itemOrDuration, filter) {
    const kind = normalizeWatchLengthFilter(filter);
    if (kind === "all") return true;
    const seconds = watchItemDurationSeconds(itemOrDuration);
    if (seconds == null) return false;
    if (kind === "short") return seconds < 120;
    if (kind === "long") return seconds >= 300;
    if (kind === "full") return seconds >= 1200;
    return true;
  }

  function filterWatchItemsByLength(list, filter) {
    const items = Array.isArray(list) ? list : [];
    const kind = normalizeWatchLengthFilter(filter);
    if (kind === "all") return items.slice();
    return items.filter((item) => watchLengthFilterMatches(item, kind));
  }

  function watchLengthEmptyCopy(filter) {
    const kind = normalizeWatchLengthFilter(filter);
    if (kind === "all") {
      return {
        title: "Looking for videos…",
        sub: "Videos from this feed will appear here as X loads them. Try “Load More Videos”, or pick a feed above."
      };
    }
    return {
      title: "No videos match " + watchLengthFilterLabel(kind),
      sub: "Nothing loaded so far fits this length. Show all videos, or load more from this feed."
    };
  }
  /* WATCH_LENGTH_FILTER_END */
  /* XVT_FEATURES_END */

  function ssGet(key) {
    try { const v = sessionStorage.getItem(key); return v ? JSON.parse(v) : null; } catch { return null; }
  }
  function ssSet(key, val) {
    try { sessionStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
  }
  function ssDel(key) {
    try { sessionStorage.removeItem(key); } catch { /* ignore */ }
  }

  // The next document (My Channel, Home, Bookmarks, a topic, a post) is a full
  // load. Tell the document-start cover to hide X before it paints. sessionStorage
  // survives that load; localStorage covers browser Back after that.
  function rememberCoverNext() {
    try { sessionStorage.setItem("xvt:coverNext", "1"); } catch { /* ignore */ }
    try {
      localStorage.setItem("xvtCover", "1");
      localStorage.setItem("xvtEnabled", "1");
    } catch { /* ignore */ }
    try { if (window.__xvtArmAppCover) window.__xvtArmAppCover(); } catch { /* ignore */ }
  }

  function navigateApp(url, method) {
    if (enabled) rememberCoverNext();
    if (method === "replace") location.replace(url);
    else if (method === "href") location.href = url;
    else location.assign(url);
  }

  function pendingWatchEntry() {
    const id = currentStatusId();
    if (!id) return null;
    const pending = ssGet(SS_PENDING);
    if (pending && String(pending.id) === String(id)) return pending;
    try {
      if (new URLSearchParams(location.search).get("xvt") === "theater") {
        return { id: id, url: location.href.split("?")[0], from: null };
      }
    } catch { /* ignore */ }
    return null;
  }

  function isTyping(target) {
    if (!target) return false;
    const t = target.tagName;
    return t === "INPUT" || t === "TEXTAREA" || t === "SELECT" || target.isContentEditable;
  }

  const STATUS_RE = /^\/([^/?#]+)\/status\/(\d+)/;
  function currentStatusId() {
    // Match /<handle>/status/<id> anywhere sensible: ignore query/hash, trailing
    // slash, /photo/1 or /video/1 suffixes.
    let path = location.pathname || "";
    try { path = decodeURIComponent(path); } catch { /* ignore */ }
    const m = path.match(/(?:^|\/)status(?:es)?\/(\d+)(?:\/|$)/) || path.match(STATUS_RE);
    if (!m) return null;
    return m[1] && /^\d+$/.test(m[1]) ? m[1] : m[2];
  }

  /* NATIVE_POST_START */
  const SS_NATIVE_POST = "xvt:nativePost";
  const NATIVE_POST_TTL_MS = 2 * 60 * 1000;

  function isOpenOnXHost(hostname) {
    const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
    return host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com");
  }

  function statusIdFromHref(url) {
    try {
      const parsed = new URL(String(url || ""), "https://x.com");
      const path = parsed.pathname || "";
      const match = path.match(/(?:^|\/)status(?:es)?\/(\d+)(?:\/|$)/);
      return match ? match[1] : "";
    } catch {
      return "";
    }
  }

  function openOnXUrl(url) {
    const raw = String(url == null ? "" : url).trim();
    if (!raw) return "";
    try {
      const parsed = new URL(raw, "https://x.com");
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return raw;
      if (!isOpenOnXHost(parsed.hostname)) return raw;
      parsed.searchParams.set("xvt", "native");
      return parsed.toString();
    } catch {
      return raw;
    }
  }

  function nativePostQuery(search) {
    try {
      return new URLSearchParams(String(search || "").replace(/^\?/, "")).get("xvt") === "native";
    } catch {
      return false;
    }
  }

  function nativePostTheaterQuery(search) {
    try {
      return new URLSearchParams(String(search || "").replace(/^\?/, "")).get("xvt") === "theater";
    } catch {
      return false;
    }
  }

  function nativePostRecordFresh(record, statusId, now) {
    if (!record || typeof record !== "object") return false;
    const id = String(statusId || "");
    if (!/^\d{1,30}$/.test(id) || String(record.id || "") !== id) return false;
    const at = Number(record.at);
    const t = Number(now);
    if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(t)) return false;
    const age = t - at;
    return age >= 0 && age <= NATIVE_POST_TTL_MS;
  }

  function nativePostBypassPlan(input) {
    const src = input && typeof input === "object" ? input : {};
    if (src.pendingTheater || nativePostTheaterQuery(src.search)) return false;
    if (src.popupWindow) return true;
    if (nativePostQuery(src.search)) return true;
    const statusId = String(src.statusId || "");
    if (!/^\d{1,30}$/.test(statusId)) return false;
    return nativePostRecordFresh(src.record, statusId, src.now);
  }

  function nativePostResumePlan(enabledPreference) {
    return {
      clearBypass: true,
      keepEnabled: enabledPreference !== false,
      persistEnabledOff: false
    };
  }
  /* NATIVE_POST_END */

  function readNativePostRecord() {
    const session = ssGet(SS_NATIVE_POST);
    if (session) return session;
    try {
      const raw = localStorage.getItem(SS_NATIVE_POST);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function rememberNativePost(postId) {
    const id = String(postId || "").trim();
    if (!/^\d{1,30}$/.test(id)) return;
    const record = { id: id, at: Date.now() };
    ssSet(SS_NATIVE_POST, record);
    try { localStorage.setItem(SS_NATIVE_POST, JSON.stringify(record)); } catch { /* ignore */ }
  }

  function clearNativePostBypass() {
    ssDel(SS_NATIVE_POST);
    try { localStorage.removeItem(SS_NATIVE_POST); } catch { /* ignore */ }
    try {
      const params = new URLSearchParams(location.search);
      if (params.get("xvt") === "native") {
        params.delete("xvt");
        const query = params.toString();
        const next = location.pathname + (query ? "?" + query : "") + location.hash;
        history.replaceState(history.state, "", next);
        lastPath = location.pathname + location.search;
      }
    } catch { /* ignore */ }
  }

  function openOnXPopupWindow() {
    try { return window.name === "xvt-open-on-x"; } catch { return false; }
  }

  function bookmarkCaptureWindow() {
    try { return window.name === "xvt-bookmarks-capture" || window.name === "xvt-timeline-capture"; } catch { return false; }
  }

  function embeddedGraphqlFrame() {
    try { return !!(window.top && window !== window.top); } catch { return true; }
  }

  function nativePostBypass() {
    const statusId = currentStatusId();
    let pendingTheater = false;
    try {
      const pending = ssGet(SS_PENDING);
      pendingTheater = !!(pending && statusId && String(pending.id) === String(statusId));
    } catch { /* ignore */ }
    return nativePostBypassPlan({
      search: location.search,
      statusId: statusId,
      record: readNativePostRecord(),
      now: Date.now(),
      pendingTheater: pendingTheater,
      popupWindow: openOnXPopupWindow()
    });
  }

  function bindOpenOnXLink(anchor, url) {
    if (!anchor) return "";
    const href = openOnXUrl(url || "");
    if (href) anchor.setAttribute("href", href);
    if (!anchor.__xvtNativeBound) {
      anchor.__xvtNativeBound = true;
      anchor.addEventListener("click", (e) => {
        const next = anchor.getAttribute("href") || href;
        rememberNativePost(statusIdFromHref(next));
        if (openOnXSurface(next)) e.preventDefault();
      });
    }
    return href;
  }

  function openOnXSurface(url) {
    const href = openOnXUrl(url || "");
    if (!/^https?:\/\//i.test(href)) return false;
    const desktop = window.xvtDesktop;
    if (desktop && typeof desktop.openOnXWindow === "function") {
      desktop.openOnXWindow(href);
      return true;
    }
    const android = window.XvtAndroid;
    if (android && typeof android.openExternalWindow === "function") {
      android.openExternalWindow(href);
      return true;
    }
    const width = Math.max(360, Math.min(1100, (window.screen && window.screen.availWidth || 1100) - 48));
    const height = Math.max(480, Math.min(860, (window.screen && window.screen.availHeight || 800) - 48));
    const popup = window.open(href, "xvt-open-on-x", "popup=yes,width=" + width + ",height=" + height);
    return !!popup;
  }

  function signedInChromePresent() {
    if (studioTwidUserId(document.cookie)) return true;
    return !!(
      $('[data-testid="SideNav_AccountSwitcher_Button"]') ||
      $('[data-testid="AppTabBar_Profile_Link"]') ||
      $('[data-testid="DashButton_ProfileIcon_Link"]') ||
      $('a[aria-label="Profile"][href^="/"]') ||
      $('a[href="/i/bookmarks"]') ||
      $('a[href="/notifications"]')
    );
  }

  function loginChromePresent() {
    if ($('[data-testid="loginButton"]')) return true;
    const labels = $$("a, button").slice(0, 80);
    return labels.some((node) => {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      return /^(sign in|log in)$/i.test(text);
    });
  }

  // Pages where an overlay would get in the way (DMs, settings, compose, login).
  function pageAllowed() {
    const p = location.pathname;
    if (/^\/(messages|settings|i\/chat|i\/premium|compose|login|logout|signup|account|i\/flow|jobs|tos|privacy)/.test(p)) return false;
    if (loginChromePresent() && !signedInChromePresent()) return false;
    if (nativePostBypass()) return false;
    return true;
  }

  function tweetArticles(root) {
    const scope = root || document;
    const found = [];
    const seen = new Set();
    const nodes = $$('article[data-testid="tweet"], article', scope);
    for (const article of nodes) {
      if (!article || seen.has(article)) continue;
      if (article.closest("#xvt-overlay, #xvt-studio, #xvt-comments-drawer, #xvt-help-modal")) continue;
      const parentArticle = article.parentElement && article.parentElement.closest("article");
      if (parentArticle) continue;
      if (article.getAttribute("data-testid") !== "tweet" && !permalinkOf(article)) continue;
      seen.add(article);
      found.push(article);
    }
    return found;
  }

  function firstTweetArticle() {
    return tweetArticles()[0] || null;
  }

  // ---------------------------------------------------------------- DOM refs
  let overlay, grid, countBadge, loadMoreBtn, loadMoreStatus, fab, theaterBar, emptyMsg;
  let readList, readDetail, readBackBar, readNavBar, readPager, readPrevBtn, readNextBtn, readNavPos, mosaicList, mosaicBar, mosaicBackBar, mosaicLiveBtn, mosaicPinnedBtn, mosaicCollectionsEl, modeWatchBtn, modeReadBtn, modeMosaicBtn, searchFormEl;
  let chromeToggle, chromeMenus, chromeMenusInner, searchRowEl, topbarEl;
  let chromeMenusOpen = false;
  let chromeMenusExtensionStored = null;
  let chromeMenusTouched = false;
  let bookmarksHideBtn, bookmarksShowBtn;
  let bookmarksSectionOpen = true;
  let bookmarksSectionExtensionStored = null;
  let bookmarksSectionTouched = false;
  const prefTouched = Object.create(null);
  let viewModeExtensionStored = null;
  let readItems = new Map();
  let readRendered = new Set();
  const readMediaOpen = new Set();
  const readFullTextPending = new Set();
  const readFullTextDone = new Set();
  const readFullTextFailed = new Set();
  const readFullTextQueue = [];
  let readFullTextActive = 0;
  let mosaicItems = new Map();
  let mosaicRendered = new Set();
  let mosaicLibrary = emptyMosaicLibrary();
  let mosaicPane = "live";
  let mosaicCollection = "*";
  let mosaicPinMenu = null;
  let mosaicLightbox = null;
  let mosaicReturn = null;
  let readFocusId = "";
  let readFocusPost = null;
  let readFocusScroll = false;
  let readDetailId = "";
  let readDetailPost = null;
  let readListScroll = 0;
  let readListScrollSaved = false;
  let readReplies = [];
  let readRepliesCursor = "";
  let readRepliesLoading = false;
  let readRepliesError = "";
  let readRepliesToken = 0;
  const readActionState = new Map();
  let readReplyDraft = "";
  let readReplyStatus = "";
  let readReplyStatusWarn = false;
  let readReplyPosting = false;
  let readReplyFocusPending = false;
  let readActionBusy = "";
  let theaterTitleText, watchBackdrop, watchMeta, watchAvatar, watchName, watchHandle, watchCaption, soundPill;
  let soundPillWanted = false;
  let watchEmptyTimedOut = false;
  let watchEmptyTimer = null;
  let watchControls = null;
  let watchPlayBtn = null;
  let watchMuteBtn = null;
  let watchVolume = null;
  let watchScrub = null;
  let watchTime = null;
  let watchControlsVideo = null;
  let watchFullCtrl = null;
  let exitFullscreenBtn = null;
  let fullscreenChromeTimer = null;
  let watchSoundGestureDone = false;
  let watchSoundPref = { muted: false, volume: 1 };
  let watchSoundAutoplayBlocked = false;
  let watchSoundSettleUntil = 0;
  let watchSoundKeeper = null;
  let applyingWatchSound = false;
  let stagePlayer = null;
  // v1.4 comments drawer
  let commentsBtn, commentsDrawer, commentsTitle, commentsBody, commentsLoadBtn;
  let commentsOpen = false;
  let comments = new Map();      // key -> reply data
  let commentsScanQueued = false;
  let commentsLoading = false;
  let replyInput, replySendBtn, commentsReplyBar, commentsToast, toastTimer = null;
  let replyPosting = false;
  let helpModal, helpOpen = false;
  let appMenu, appMenuOpen = false, appMenuAnchor = null, gridMenuBtn, watchMenuBtn, watchMenuSection;
  let savedPanel, savedToggle, savedOpen = false;
  let theaterOpenLink;
  // v1.5 pinned channels
  let pinnedChannels = [];
  let pinnedBar, pinnedList, channelPinBtn;
  let channelMatchBar, channelMatchList, channelLead;
  let channelMatchToken = 0;
  let channelLeadToken = 0;
  let channelLeadKey = "";
  let channelLeadProfile = null;
  let channelLeadVideos = [];
  let channelLeadSuggestions = [];
  // v1.5 queue / autoplay
  let watchQueue = [];
  let watchIndex = -1;
  let autoplay = true;
  let autoTranslate = true;
  let autoTranslateItem = null;
  let watchTranslateBtn = null;
  const translateCache = new Map();
  const translateShowing = new Map();
  const translateFallback = new Map();
  const translatePending = new Set();
  let playAll = false;
  let playAllAdvance = true;
  const unavailableIds = new Set();
  let playAllBtn, shuffleBtn, queuePos;
  let sleepBtn, sleepTime, sleepMenu, sleepMenuOpen = false;
  let sleepChoice = "off";
  let sleepActive = false;
  let sleepRunning = "off";
  let sleepDeadline = 0;
  let sleepFade = null;
  let sleepTick = null;
  let prevBtn, nextBtn, autoplayBtn, watchPinBtn;
  let upNextCard, upNextText, upNextTimer = null, upNextLeft = 0, upNextForId = null;
  const autoplayHandled = new Set();
  let autoplayWatchVideo = null;
  const SS_QUEUE = "xvtWatchQueue";
  const SS_SLEEP = "xvtSleep";
  const SS_COMMENTS = "xvt:openComments";   // open drawer after navigating to a permalink
  const SS_RESUME = "xvt:resumePlayback";   // { id, t, paused, muted, at } saved before navigating for comments
  const SS_WATCH_SOUND = "xvt:watchSound";  // { muted, volume } remembered across Watch videos
  const SS_STATS_COMMENTS = "xvt:statsComments"; // lean comment links captured from X's loaded replies
  const RESUME_MAX_AGE_MS = 30000;
  let resumeGuard = null;                   // { video, t, until } keeps the restored position if X resets it
  let soundTimers = [];
  let lastPosterClick = 0;
  let searchField = null;
  let searchFilters = emptySearchFilters();
  let searchFiltersOpen = false;
  let searchFiltersPanel = null;
  let searchFilterChip = null;
  let searchFilterChipText = null;
  let searchTimePills = [];
  let searchLiveNowBtn = null;
  let searchLocationInput = null;
  let searchNearMeBtn = null;
  let searchLocationClear = null;
  let emptyClearFiltersBtn = null;
  let emptyResetLengthBtn = null;
  let emptyLoadMoreBtn = null;
  let watchLengthBar = null;
  let watchLengthButtons = {};
  let library = emptyLibrary();
  let libraryOpen = false;
  let libraryReturn = false;
  let libraryFilter = "all";
  let libraryQuery = "";
  let libraryTagFilter = "";
  let libraryLocalFolder = "";
  let libraryTags = emptyLibraryTags();
  let librarySources = emptyLibrarySources();
  let libraryBookmarks = [];
  let libraryBookmarksStatus = "idle";
  let libraryBookmarksLoad = null;
  let libraryBookmarksReload = false;
  let libraryRoot = null;
  let libraryBody = null;
  let librarySearchField = null;
  let libraryBackBtn = null;
  let libraryImportInput = null;
  let libraryNote = null;
  let libraryHelpBtn = null;
  let libraryHelpCard = null;
  let libraryHelpOpen = false;
  let libraryFolders = null;
  let readBackBtn = null;
  let savedFilter = null;
  let xFolderMode = false;
  let xFolders = [];
  let xFolderView = "";
  let xFolderId = "";
  let xFolderVideos = [];
  let xFolderBanner = "";
  let bookmarksCollapsed = false;
  let bookmarksSection, bookmarksList, bookmarksToggle, bookmarksBanner, bookmarksArrow, bookmarksLeft, bookmarksRight;
  let bookmarkCursor = "";
  let bookmarkLoading = null;
  let bookmarkLoadToken = 0;
  let bookmarkSeenEntries = new Set();
  let bookmarkPagesFetched = 0;
  let bookmarkCache = { timeline: null, folders: new Map() };
  let bookmarkTimelinePending = null;
  let bookmarkListLoading = false;
  let homeItemsBeforeBookmarks = null;
  let homeScrollBeforeBookmarks = 0;
  let homeCursorBeforeBookmarks = "";
  let homeOpBeforeBookmarks = "";
  let bookmarksLoadNote = null;
  let bookmarksToggleLabel = null;
  let bookmarkToast = null;
  let bookmarkToastText = null;
  let bookmarkToastUndo = null;
  let bookmarkToastTimer = null;
  let bookmarkUndo = null;
  const removedBookmarkIds = new Set();
  const addedBookmarkIds = new Set();
  const watchLikedIds = new Map();
  let bookmarkAddBusy = false;
  let folderPicker = null;
  let folderPickerItem = null;
  let folderPickerAnchor = null;
  let folderPickerTimer = null;
  let xFoldersReady = false;
  let xFolderLoad = null;
  let cardMenu = null;
  let cardMenuAnchor = null;
  let updateBanner = null;
  let updateBannerText = null;
  let updateMenuNote = null;
  let updateMenuText = null;
  let updateRemote = "";
  let studioRoot = null;
  let studioBody = null;
  let studioOpen = false;
  let studioToken = 0;
  let studioVideos = [];
  let studioOwnPosts = [];
  let studioFollowers = null;
  let studioHandle = "";
  let studioUserId = "";
  let studioHandleForced = null;
  let studioName = "";
  let studioStatus = "loading";
  let studioError = "";
  let studioDeleteError = "";
  let studioSortKey = "date";
  let studioPage = 1;
  let studioPageSize = 30;
  let studioTab = "content";
  let statsComments = [];
  let statsCommentFilter = "all";
  let statsCommentsScanQueued = false;
  let statsCommentsSig = "";
  let studioCommentsLoading = false;
  let bookmarkDrag = null;
  let savedSig = "";
  let savedList, savedNote, saveMenu, saveMenuItem = null;
  let watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchShareBtn, watchFullLinkBtn;
  let watchShareCopiedTimer = 0;
  const watchFullLinkCache = new Map();
  let watchFullLinkToken = 0;
  let watchFullLinkPending = "";
  let pluginsModal = null;
  let pluginsOpen = false;
  let pluginsCache = [];
  let watchActionsEl = null;
  let pluginActionBusy = false;

  function menuButton() {
    const btn = el("button", {
      class: "xvt-menu-btn", type: "button",
      "aria-label": "Menu", "aria-haspopup": "true", "aria-expanded": "false", title: "Menu"
    }, [
      el("span", { class: "xvt-menu-glyph", "aria-hidden": "true", text: "☰" }),
      el("span", { class: "xvt-update-badge", "aria-hidden": "true" })
    ]);
    btn.addEventListener("click", (e) => { e.stopPropagation(); toggleAppMenu(btn); });
    return btn;
  }

  // Same label, URL, and new-tab behavior as the menu "Leave a tip" link.
  const TIP_LABEL = "Leave a tip";
  function tipHeartButton() {
    const heart = iconHeart();
    heart.setAttribute("aria-hidden", "true");
    const btn = el("a", {
      class: "xvt-tip-heart",
      href: TIP_URL, target: "_blank", rel: "noopener noreferrer",
      title: TIP_LABEL, "aria-label": TIP_LABEL
    }, [heart]);
    btn.addEventListener("click", () => closeAppMenu());
    return btn;
  }

  function menuAction(label, fn) {
    const btn = el("button", { class: "xvt-menu-item", type: "button", role: "menuitem", text: label });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeAppMenu();
      fn();
    });
    return btn;
  }

  function buildAppMenu() {
    autoTranslateItem = el("button", {
      class: "xvt-menu-item", type: "button", role: "menuitemcheckbox",
      "aria-checked": autoTranslate ? "true" : "false",
      text: autoTranslate ? "Auto-translate titles: On" : "Auto-translate titles: Off"
    });
    autoTranslateItem.addEventListener("click", (e) => {
      e.stopPropagation();
      setAutoTranslate(!autoTranslate);
    });
    const tip = el("a", {
      class: "xvt-menu-item xvt-menu-tip", role: "menuitem",
      href: TIP_URL, target: "_blank", rel: "noopener noreferrer", text: TIP_LABEL
    });
    tip.addEventListener("click", () => closeAppMenu());
    const feedback = el("a", {
      class: "xvt-menu-item", role: "menuitem",
      href: "https://github.com/stevel4857/x-video-tube/issues/new/choose",
      target: "_blank", rel: "noopener", text: "Suggestions & bugs"
    });
    feedback.addEventListener("click", () => closeAppMenu());
    const website = el("a", {
      class: "xvt-menu-item", role: "menuitem",
      href: "https://usemorphx.com",
      target: "_blank", rel: "noopener",
      title: "MorphX website",
      text: "Website"
    });
    website.addEventListener("click", () => closeAppMenu());
    const importInput = el("input", {
      class: "xvt-saved-file", type: "file", accept: "application/json,.json",
      hidden: "", "aria-label": "Import saved categories JSON"
    });
    importInput.addEventListener("change", () => importLibraryFile(importInput));
    loadMoreBtn.className = "xvt-menu-item";
    loadMoreBtn.setAttribute("role", "menuitem");
    loadMoreBtn.addEventListener("click", () => closeAppMenu());
    countBadge.className = "xvt-menu-count";
    watchMenuSection = el("div", { class: "xvt-menu-section", hidden: "" }, [
      el("div", { class: "xvt-menu-label", text: "This video" }),
      theaterOpenLink,
      watchPinBtn
    ]);
    updateMenuText = el("p", { class: "xvt-update-text", text: "" });
    const updateStoreMenu = el("a", {
      class: "xvt-update-link", href: UPDATE_STORE_URL, target: "_blank", rel: "noopener noreferrer", text: "Chrome Web Store"
    });
    const updateZipMenu = el("a", {
      class: "xvt-update-link", href: UPDATE_ZIP_URL, target: "_blank", rel: "noopener noreferrer", text: "Download zip"
    });
    const updateDismissMenu = el("button", {
      class: "xvt-update-dismiss", type: "button", text: "Dismiss", "aria-label": "Dismiss update notice"
    });
    updateDismissMenu.addEventListener("click", (e) => { e.stopPropagation(); dismissUpdateNotice(); });
    updateMenuNote = el("div", { class: "xvt-update-menu", hidden: "" }, [
      updateMenuText,
      el("div", { class: "xvt-update-actions" }, [updateStoreMenu, updateZipMenu, updateDismissMenu])
    ]);
    const menu = el("div", {
      id: "xvt-app-menu", class: "xvt-float-panel xvt-app-menu", hidden: "",
      role: "menu", "aria-label": "X Video Tube menu"
    }, [
      updateMenuNote,
      el("div", { class: "xvt-menu-tip-wrap" }, [
        el("div", { class: "xvt-menu-tip-note", text: "Enjoying X Video Tube?" }),
        tip
      ]),
      menuAction("Help / Shortcuts", () => openHelp()),
      menuAction("Library", () => openLibrary()),
      menuAction("Creator Studio", () => openCreatorStudio()),
      desktopPluginBridge() ? menuAction("Plugins", () => openPluginsModal()) : null,
      autoTranslateItem,
      feedback,
      website,
      loadMoreBtn,
      countBadge,
      el("div", { class: "xvt-menu-sep", "aria-hidden": "true" }),
      menuAction("Export Saved", () => downloadLibrary()),
      menuAction("Import Saved", () => importInput.click()),
      importInput,
      watchMenuSection,
      versionLine()
    ]);
    menu.addEventListener("click", (e) => e.stopPropagation());
    return menu;
  }

  function placeFloating(panel, anchor) {
    if (!panel || !anchor) return;
    const margin = 8;
    const width = Math.min(280, Math.max(180, window.innerWidth - margin * 2));
    panel.style.width = width + "px";
    const rect = anchor.getBoundingClientRect();
    let left = rect.right - width;
    if (left < margin) left = margin;
    if (left + width > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - margin - width);
    const top = Math.min(rect.bottom + 6, window.innerHeight - margin - 48);
    panel.style.left = left + "px";
    panel.style.top = top + "px";
    panel.style.maxHeight = Math.max(160, window.innerHeight - top - margin) + "px";
  }

  function syncMenuButtons() {
    for (const btn of [gridMenuBtn, watchMenuBtn]) {
      if (!btn) continue;
      btn.setAttribute("aria-expanded", appMenuOpen && appMenuAnchor === btn ? "true" : "false");
    }
    if (savedToggle) savedToggle.setAttribute("aria-expanded", savedOpen ? "true" : "false");
  }

  function openAppMenu(anchor) {
    closeSavedPanel();
    closeSaveMenu();
    appMenuOpen = true;
    appMenuAnchor = anchor;
    if (watchMenuSection) watchMenuSection.hidden = mode !== "theater";
    if (appMenu) {
      appMenu.hidden = false;
      appMenu.classList.remove("xvt-menu-open");
      placeFloating(appMenu, anchor);
      void appMenu.offsetWidth;
      appMenu.classList.add("xvt-menu-open");
    }
    syncMenuButtons();
  }

  function closeAppMenu() {
    appMenuOpen = false;
    appMenuAnchor = null;
    if (appMenu) {
      appMenu.classList.remove("xvt-menu-open");
      appMenu.hidden = true;
    }
    syncMenuButtons();
  }

  function toggleAppMenu(anchor) {
    if (appMenuOpen && appMenuAnchor === anchor) closeAppMenu();
    else openAppMenu(anchor);
  }

  function openSavedPanel() {
    closeAppMenu();
    closeSaveMenu();
    savedOpen = true;
    if (savedPanel) savedPanel.hidden = false;
    placeFloating(savedPanel, savedToggle);
    syncMenuButtons();
  }

  function closeSavedPanel() {
    savedOpen = false;
    if (savedPanel) savedPanel.hidden = true;
    syncMenuButtons();
  }

  function toggleSavedPanel() {
    if (savedOpen) closeSavedPanel();
    else openSavedPanel();
  }

  function onDocumentDismiss(e) {
    const target = e && e.target;
    const insideSearch = !!(target && target.closest && (target.closest(".xvt-search") || target.closest(".xvt-search-filters")));
    if (searchFiltersOpen && !insideSearch) closeSearchFiltersPanel(false);
    if (appMenuOpen) closeAppMenu();
    if (savedOpen) closeSavedPanel();
    if (libraryHelpOpen) closeLibraryHelp();
    if (sleepMenuOpen) closeSleepMenu();
    closeCardMenu();
    closeFolderMenu();
    closeFolderPicker();
    closePinnedPanel();
    closeMosaicPinMenu();
  }

  function updateSavedToggle() {
    if (!savedToggle) return;
    savedToggle.classList.toggle("xvt-on", !!savedFilter);
    savedToggle.setAttribute("aria-pressed", savedFilter ? "true" : "false");
    const cat = library.categories.find((c) => c.id === savedFilter);
    const name = savedFilter === "*" ? "All saved videos" : cat ? cat.name : "All videos";
    savedToggle.title = savedFilter ? "Showing " + name : "Saved categories";
  }

  function buildUI() {
    if (overlay) return;

    // Top bar. The mark is the #3 corner play badge, and it goes home.
    const logo = homeLogo(false);

    const searchInput = el("input", {
      class: "xvt-search-input", type: "search", placeholder: "Search X videos",
      "aria-label": "Search X videos", autocomplete: "off"
    });
    searchFilterChipText = el("span", { class: "xvt-search-filter-chip-text", text: "" });
    searchFilterChip = el("button", {
      class: "xvt-search-filter-chip", type: "button", hidden: "",
      title: "Clear search filters", "aria-label": "Clear search filters"
    }, [searchFilterChipText, el("span", { class: "xvt-search-filter-chip-x", text: "×", "aria-hidden": "true" })]);
    searchFilterChip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearActiveSearchFilters(true);
    });
    const searchForm = el("form", { class: "xvt-search", role: "search" }, [
      el("div", { class: "xvt-search-bar" }, [
        searchInput,
        searchFilterChip,
        el("button", { class: "xvt-search-btn", type: "submit", title: "Search", "aria-label": "Search" }, [iconSearch()])
      ]),
      buildSearchFiltersPanel()
    ]);
    searchField = searchInput;
    searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      dismissSavedFilter();
      closeSearchFiltersPanel(true);
      runSearchFromFields();
    });
    searchInput.addEventListener("focus", () => openSearchFiltersPanel());
    searchInput.addEventListener("click", () => openSearchFiltersPanel());
    searchInput.addEventListener("input", () => {
      if (String(searchInput.value || "").trim()) releaseHomeSearchClear();
    });
    restoreSearchFilters();
    syncSearchFieldFromLocation();
    syncSearchFiltersPanel();
    renderSearchFilterChip();

    countBadge = el("span", { class: "xvt-count", text: "0 videos", title: "Videos collected so far" });

    harvestText = el("span", { class: "xvt-harvest-text", text: "" });
    const harvestStop = el("button", { class: "xvt-harvest-stop", type: "button", text: "Stop", title: "Stop loading videos" });
    harvestStop.addEventListener("click", () => stopHarvest("Stopped."));
    harvestPill = el("span", { class: "xvt-harvest", role: "status", "aria-live": "polite", hidden: "" }, [
      el("span", { class: "xvt-spinner", "aria-hidden": "true" }), harvestText, harvestStop
    ]);

    loadMoreBtn = el("button", { class: "xvt-btn", type: "button", text: "Load More Videos",
      title: "Scrolls X's feed underneath to collect more videos" });
    loadMoreBtn.addEventListener("click", () => loadMore());

    const normalBtn = el("button", {
      class: "xvt-btn xvt-btn-primary xvt-normal-x", type: "button",
      "aria-label": "Back to Normal X", title: "Turn Video Mode off (Alt+V)"
    }, [
      el("span", { class: "xvt-normal-x-label", text: "Back to Normal X" }),
      el("span", { class: "xvt-normal-x-short", text: "X", "aria-hidden": "true" })
    ]);
    normalBtn.addEventListener("click", () => setEnabled(false));
    const postBtn = el("button", {
      class: "xvt-btn xvt-post-video", type: "button",
      title: "Post a video with X's composer", "aria-label": "Post video"
    }, [
      el("span", { class: "xvt-post-long", text: "+ Post video" }),
      el("span", { class: "xvt-post-short", text: "Post", "aria-hidden": "true" })
    ]);
    postBtn.addEventListener("click", () => openPostComposer());

    const pills = el("div", { class: "xvt-pills" }, [
      pill("Following", () => goHomeTab("Following")),
      pill("For You", () => goHomeTab("For you")),
      pill("Explore Videos", () => {
        dismissSavedFilter();
        beginHomeSearchClear();
        if (viewMode === "read" || viewMode === "mosaic") navigateApp("https://x.com/explore");
        else navigateApp("https://x.com/search?q=" + encodeURIComponent("filter:native_video") + "&f=live");
      }),
      pill("My Channel", () => openMyChannel()),
      pill("Share Channel", (e) => shareChannelLink(e.currentTarget))
    ]);

    gridMenuBtn = menuButton();
    const gridTipBtn = tipHeartButton();
    updateBannerText = el("span", { class: "xvt-update-text", text: "" });
    const updateStore = el("a", {
      class: "xvt-update-link", href: UPDATE_STORE_URL, target: "_blank", rel: "noopener noreferrer", text: "Chrome Web Store"
    });
    const updateZip = el("a", {
      class: "xvt-update-link", href: UPDATE_ZIP_URL, target: "_blank", rel: "noopener noreferrer", text: "Download zip"
    });
    const updateDismiss = el("button", {
      class: "xvt-update-dismiss", type: "button", text: "Dismiss", "aria-label": "Dismiss update notice"
    });
    updateDismiss.addEventListener("click", () => dismissUpdateNotice());
    updateBanner = el("div", { class: "xvt-update", hidden: "", role: "status" }, [
      updateBannerText,
      updateStore,
      updateZip,
      updateDismiss
    ]);
    modeWatchBtn = el("button", {
      class: "xvt-mode-btn", type: "button", text: "Watch",
      title: "Watch videos", "aria-pressed": "true"
    });
    modeReadBtn = el("button", {
      class: "xvt-mode-btn", type: "button", text: "Read",
      title: "Read posts as articles", "aria-pressed": "false"
    });
    modeMosaicBtn = el("button", {
      class: "xvt-mode-btn", type: "button", text: "Mosaic",
      title: "Mosaic image wall", "aria-pressed": "false"
    });
    modeWatchBtn.addEventListener("click", () => setViewMode("watch"));
    modeReadBtn.addEventListener("click", () => setViewMode("read"));
    modeMosaicBtn.addEventListener("click", () => setViewMode("mosaic"));
    const modeSwitch = el("div", {
      class: "xvt-mode-switch", role: "group", "aria-label": "Watch, Read, or Mosaic"
    }, [modeWatchBtn, modeReadBtn, modeMosaicBtn]);
    searchFormEl = searchForm;
    chromeToggle = el("button", {
      class: "xvt-chrome-toggle", type: "button",
      "aria-expanded": "false", "aria-controls": "xvt-chrome-menus",
      title: "Show search, filters, and navigation", "aria-label": "Show menus",
      text: "Menus"
    });
    chromeToggle.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setChromeMenusOpen(!chromeMenusOpen);
    });

    searchRowEl = el("div", { class: "xvt-search-row" }, [
      el("div", { class: "xvt-search-row-inner" }, [searchForm, postBtn, normalBtn, gridTipBtn, gridMenuBtn])
    ]);
    topbarEl = el("div", { class: "xvt-topbar" }, [
      logo,
      modeSwitch,
      chromeToggle,
      searchRowEl
    ]);
    const topbar = topbarEl;
    const statusRow = el("div", { class: "xvt-status-row" }, [harvestPill]);
    const topics = el("div", { class: "xvt-topics", "aria-label": "Video topics" });
    for (const t of TOPICS) {
      const c = el("button", { class: "xvt-chip", type: "button", text: t.label, "data-xvt-topic": t.label });
      c.addEventListener("click", () => { dismissSavedFilter(); navigateApp(topicUrl(t)); });
      topics.append(c);
      topicChips.push({ def: t, node: c });
    }

    const subbar = el("div", { class: "xvt-subbar" }, [pills, el("span", { class: "xvt-subbar-sep", "aria-hidden": "true" }), topics]);

    pinnedList = el("div", { class: "xvt-pinned-list" });
    const pinAddBtn = el("button", { class: "xvt-pin-add", type: "button", title: "Pin any X account's video channel" }, [
      el("span", { class: "xvt-pin-add-long", text: "+ Pin @handle" }),
      el("span", { class: "xvt-pin-add-short", text: "+ Pin", "aria-hidden": "true" })
    ]);
    pinAddBtn.addEventListener("click", () => {
      const entered = window.prompt("Pin a channel. Enter an X @handle:", "");
      if (!entered) return;
      const h = normalizeHandle(entered);
      if (h) pinChannel({ handle: h });
    });
    channelPinBtn = el("button", { class: "xvt-pin-toggle xvt-channel-pin", type: "button", text: "Pin Channel", hidden: "" });
    channelPinBtn.addEventListener("click", () => {
      const h = viewedChannelHandle();
      if (h) togglePin(h);
    });
    pinnedBar = el("div", { class: "xvt-pinned-bar", "aria-label": "Pinned channels" }, [
      el("span", { class: "xvt-pinned-label", text: "Channels:" }),
      pinnedList,
      pinAddBtn,
      channelPinBtn
    ]);
    channelMatchList = el("div", { class: "xvt-channel-match-list" });
    channelMatchBar = el("div", { class: "xvt-channel-matches", hidden: "", "aria-label": "Matching people" }, [
      el("span", { class: "xvt-pinned-label", text: "People:" }),
      channelMatchList
    ]);

    savedList = el("div", { class: "xvt-saved-list" });
    playAllBtn = el("button", {
      class: "xvt-btn xvt-playall-btn", type: "button", text: "Play All",
      title: "Play this list from the start"
    });
    playAllBtn.addEventListener("click", () => startPlayAll(false));
    shuffleBtn = el("button", {
      class: "xvt-btn xvt-shuffle-btn", type: "button", text: "Shuffle",
      title: "Play this list in a random order"
    });
    shuffleBtn.addEventListener("click", () => startPlayAll(true));
    const savedAdd = el("button", { class: "xvt-pin-add", type: "button", text: "+ Category", title: "Create a saved category" });
    savedAdd.addEventListener("click", () => addCategoryFromPrompt());
    savedNote = el("span", { class: "xvt-saved-note", text: "" });
    const savedBar = el("div", { class: "xvt-saved-bar", "aria-label": "Saved categories" }, [
      el("span", { class: "xvt-pinned-label", text: "Saved:" }),
      savedList,
      savedAdd,
      playAllBtn,
      shuffleBtn,
      savedNote
    ]);
    bookmarksArrow = el("span", { class: "xvt-bookmarks-arrow", "aria-hidden": "true", text: "▾" });
    bookmarksToggleLabel = el("span", { text: "Bookmarks" });
    bookmarksToggle = el("button", {
      class: "xvt-chip xvt-bookmarks-toggle", type: "button",
      "aria-expanded": "true", "aria-controls": "xvt-bookmarks-list",
      title: bookmarksToggleTip(true), "aria-label": bookmarksToggleTip(true)
    }, [bookmarksToggleLabel, bookmarksArrow]);
    bookmarksToggle.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plan = bookmarkTapPlan({
        path: location.pathname,
        view: xFolderView,
        folderMode: xFolderMode,
        collapsed: bookmarksCollapsed
      });
      if (plan.navigate) {
        dismissSavedFilter();
        navigateApp("https://x.com/i/bookmarks");
        return;
      }
      if (plan.action === "toggle") {
        toggleBookmarksCollapsed();
        return;
      }
      if (plan.showFolders && bookmarksCollapsed) {
        setBookmarksCollapsed(false);
        persistUserPref(LS_BOOKMARKS_OPEN, true);
      }
      if (plan.loadAll) {
        dismissSavedFilter();
        openBookmarkList("all", "");
      }
    });
    bookmarksLeft = el("button", {
      class: "xvt-bookmark-nudge xvt-bookmark-nudge-left", type: "button", text: "‹",
      title: "Scroll folders left", "aria-label": "Scroll folders left", hidden: ""
    });
    bookmarksRight = el("button", {
      class: "xvt-bookmark-nudge xvt-bookmark-nudge-right", type: "button", text: "›",
      title: "Scroll folders right", "aria-label": "Scroll folders right", hidden: ""
    });
    bookmarksLeft.addEventListener("click", () => scrollBookmarkRow(-1));
    bookmarksRight.addEventListener("click", () => scrollBookmarkRow(1));
    const bookmarksActions = el("div", { class: "xvt-bookmarks-actions" });
    bookmarksList = el("div", { id: "xvt-bookmarks-list", class: "xvt-bookmarks-list" });
    bookmarksList.addEventListener("scroll", () => updateBookmarkScroll(), { passive: true });
    bookmarksList.addEventListener("wheel", (e) => {
      if (bookmarksCollapsed) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      bookmarksList.scrollLeft += e.deltaY;
      updateBookmarkScroll();
      e.preventDefault();
    }, { passive: false });
    bookmarksList.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      bookmarkDrag = { x: e.clientX, left: bookmarksList.scrollLeft, moved: false, pointer: e.pointerId };
    });
    bookmarksList.addEventListener("pointermove", (e) => {
      if (!bookmarkDrag || bookmarkDrag.pointer !== e.pointerId) return;
      const dx = e.clientX - bookmarkDrag.x;
      if (Math.abs(dx) > 4) bookmarkDrag.moved = true;
      bookmarksList.scrollLeft = bookmarkDrag.left - dx;
      updateBookmarkScroll();
    });
    const endBookmarkDrag = (e) => {
      if (!bookmarkDrag || (e && bookmarkDrag.pointer !== e.pointerId)) return;
      const moved = bookmarkDrag.moved;
      bookmarkDrag = null;
      if (moved) bookmarksList.dataset.xvtDragged = "1";
    };
    bookmarksList.addEventListener("pointerup", endBookmarkDrag);
    bookmarksList.addEventListener("pointercancel", endBookmarkDrag);
    bookmarksBanner = el("div", { class: "xvt-bookmarks-banner", hidden: "" });
    bookmarksLoadNote = el("div", { class: "xvt-bookmarks-load", hidden: "", "aria-live": "polite" });
    bookmarksHideBtn = el("button", {
      class: "xvt-bookmarks-hide", type: "button",
      "aria-expanded": "true", "aria-controls": "xvt-bookmarks",
      title: "Hide Bookmarks", "aria-label": "Hide Bookmarks",
      text: bookmarksSectionToggleLabel(true)
    });
    bookmarksHideBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setBookmarksSectionOpen(false);
    });
    bookmarksShowBtn = el("button", {
      class: "xvt-chip xvt-bookmarks-show", type: "button", hidden: "",
      "aria-expanded": "false", "aria-controls": "xvt-bookmarks",
      title: "Show Bookmarks", "aria-label": "Show Bookmarks",
      text: bookmarksSectionToggleLabel(false)
    });
    bookmarksShowBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setBookmarksSectionOpen(true);
      if (bookmarksCollapsed) {
        setBookmarksCollapsed(false);
        prefTouched.xvt_bookmark_folders_open = true;
        persistUserPref(LS_BOOKMARKS_OPEN, true);
      }
      renderBookmarks();
    });
    bookmarksSection = el("section", { id: "xvt-bookmarks", class: "xvt-bookmarks", hidden: "", "aria-label": "Bookmarks" }, [
      bookmarksShowBtn,
      bookmarksBanner,
      el("div", { class: "xvt-bookmarks-row" }, [
        bookmarksToggle,
        bookmarksActions,
        bookmarksHideBtn
      ]),
      el("div", { class: "xvt-bookmarks-folders" }, [bookmarksLeft, bookmarksList, bookmarksRight]),
      bookmarksLoadNote
    ]);
    bookmarksSection._actions = bookmarksActions;

    grid = el("div", { class: "xvt-grid", id: "xvt-grid" });
    readList = el("div", { class: "xvt-read-list", id: "xvt-read-list", hidden: "", "aria-label": "Read" });
    mosaicLiveBtn = el("button", {
      class: "xvt-mosaic-pane-btn xvt-on", type: "button", text: "Live",
      title: "Images from this feed", "aria-pressed": "true"
    });
    mosaicPinnedBtn = el("button", {
      class: "xvt-mosaic-pane-btn", type: "button", text: "Pinned",
      title: "Pinned Mosaic collections", "aria-pressed": "false"
    });
    mosaicLiveBtn.addEventListener("click", () => setMosaicPane("live"));
    mosaicPinnedBtn.addEventListener("click", () => setMosaicPane("pinned"));
    mosaicCollectionsEl = el("div", { class: "xvt-mosaic-collections", hidden: "", "aria-label": "Mosaic collections" });
    const mosaicAdd = el("button", {
      class: "xvt-mosaic-add", type: "button", text: "+ Collection",
      title: "Create a Mosaic collection"
    });
    mosaicAdd.addEventListener("click", () => addMosaicCollectionFromPrompt());
    mosaicBar = el("div", { class: "xvt-mosaic-bar", id: "xvt-mosaic-bar", hidden: "", "aria-label": "Mosaic" }, [
      el("div", { class: "xvt-mosaic-panes", role: "group", "aria-label": "Live or Pinned" }, [mosaicLiveBtn, mosaicPinnedBtn]),
      mosaicCollectionsEl,
      mosaicAdd
    ]);
    mosaicList = el("div", { class: "xvt-mosaic-wall", id: "xvt-mosaic-wall", hidden: "", "aria-label": "Mosaic" });
    const mosaicBackBtn = el("button", {
      class: "xvt-mosaic-back-btn", type: "button", text: "Back to Mosaic",
      title: "Back to Mosaic", "aria-label": "Back to Mosaic"
    });
    mosaicBackBtn.addEventListener("click", (e) => {
      e.preventDefault();
      backToMosaic();
    });
    mosaicBackBar = el("div", {
      class: "xvt-mosaic-back", id: "xvt-mosaic-back", hidden: "", "aria-label": "Back to Mosaic"
    }, [mosaicBackBtn]);
    readBackBtn = el("button", {
      class: "xvt-read-back-btn", type: "button", text: "Back to Read",
      title: "Back to Read", "aria-label": "Back to Read"
    });
    readBackBtn.addEventListener("click", (e) => {
      e.preventDefault();
      backToReadList();
    });
    readBackBar = el("div", {
      class: "xvt-read-back", id: "xvt-read-back", hidden: "", "aria-label": "Back to Read"
    }, [readBackBtn]);
    readPrevBtn = el("button", {
      class: "xvt-read-nav-btn xvt-read-prev-btn", type: "button", text: "Previous",
      title: "Previous post", "aria-label": "Previous post"
    });
    readNextBtn = el("button", {
      class: "xvt-read-nav-btn xvt-read-next-btn", type: "button", text: "Next",
      title: "Next post", "aria-label": "Next post"
    });
    readNavPos = el("div", {
      class: "xvt-read-nav-pos", "aria-live": "polite", text: ""
    });
    readPrevBtn.addEventListener("click", (e) => {
      e.preventDefault();
      goReadDetailNav(-1);
    });
    readNextBtn.addEventListener("click", (e) => {
      e.preventDefault();
      goReadDetailNav(1);
    });
    readPager = el("div", {
      class: "xvt-read-pager", id: "xvt-read-pager", hidden: "", "aria-label": "Read article navigation"
    }, [readPrevBtn, readNavPos, readNextBtn]);
    readNavBar = el("div", { class: "xvt-read-nav", id: "xvt-read-nav", hidden: "" }, [mosaicBackBar, readBackBar, readPager]);
    readDetail = el("div", { class: "xvt-read-detail", id: "xvt-read-detail", hidden: "", "aria-label": "Post and replies" });
    emptyClearFiltersBtn = el("button", {
      class: "xvt-btn xvt-empty-clear", type: "button", hidden: "", text: "Clear filters"
    });
    emptyClearFiltersBtn.addEventListener("click", () => clearActiveSearchFilters(true));
    emptyResetLengthBtn = el("button", {
      class: "xvt-btn xvt-empty-length-reset", type: "button", hidden: "", text: "Show all"
    });
    emptyResetLengthBtn.addEventListener("click", () => setWatchLengthFilter("all"));
    emptyLoadMoreBtn = el("button", {
      class: "xvt-btn xvt-empty-length-more", type: "button", hidden: "", text: "Load more videos"
    });
    emptyLoadMoreBtn.addEventListener("click", () => loadMore());
    emptyMsg = el("div", { class: "xvt-empty" }, [
      el("div", { class: "xvt-empty-title", text: "Looking for videos…" }),
      el("div", { class: "xvt-empty-sub", text: "Videos from this feed will appear here as X loads them. Try “Load More Videos”, or pick a feed above." }),
      emptyClearFiltersBtn,
      el("div", { class: "xvt-empty-length-actions" }, [emptyResetLengthBtn, emptyLoadMoreBtn])
    ]);
    loadMoreStatus = el("div", { class: "xvt-status", "aria-live": "polite" });

    featured = el("div", { class: "xvt-featured", id: "xvt-featured", "aria-label": "Featured videos", hidden: "" });
    channelLead = el("div", { class: "xvt-channel-lead", hidden: "", "aria-label": "This channel" });
    watchLengthBar = buildWatchLengthBar();
    const gridWrap = el("div", { class: "xvt-grid-wrap", id: "xvt-grid-overlay" }, [watchLengthBar, channelLead, emptyMsg, featured, grid, readList, readDetail, mosaicBar, mosaicList, loadMoreStatus]);

    chromeMenusInner = el("div", { class: "xvt-chrome-menus-inner" }, [
      statusRow, subbar, channelMatchBar, pinnedBar, savedBar, bookmarksSection
    ]);
    chromeMenus = el("div", { class: "xvt-chrome-menus", id: "xvt-chrome-menus" }, [chromeMenusInner]);

    overlay = el("div", { id: "xvt-overlay", role: "main", "aria-label": "X Video Tube" }, [topbar, updateBanner, chromeMenus, readNavBar, gridWrap]);
    buildLibraryPanel();
    overlay.append(libraryRoot);

    // Floating toggle shown when Video Mode is off
    fab = el("button", {
      id: "xvt-fab", type: "button",
      title: "Back to Video Tube", "aria-label": "Back to Video Tube"
    }, [logoMark()]);
    fab.addEventListener("click", () => {
      if (nativePostBypass()) clearNativePostBypass();
      setEnabled(true);
    });

    // Theater bar
    const theaterBack = el("button", {
      class: "xvt-btn xvt-btn-primary xvt-back-btn", type: "button", text: "← Back",
      "aria-label": "Back to Video Grid", title: "Back to Video Grid"
    });
    theaterBack.addEventListener("click", () => exitTheater());
    theaterOpenLink = el("a", {
      class: "xvt-menu-item", role: "menuitem", target: "_blank", rel: "noopener",
      text: "Open post on X"
    });
    bindOpenOnXLink(theaterOpenLink, "");
    const theaterFull = el("button", {
      class: "xvt-btn xvt-full-btn", type: "button", text: "Fullscreen",
      "aria-label": "Fullscreen", title: "Play the video fullscreen"
    });
    theaterFull.addEventListener("click", (e) => { e.stopPropagation(); toggleTheaterFullscreen(); });
    theaterTitleText = el("span", { class: "xvt-theater-title-text", text: "Theater" });
    const theaterTitleBtn = el("button", { class: "xvt-theater-title xvt-channel-link", type: "button", title: "Open creator's video channel" }, [
      theaterTitleText
    ]);
    theaterTitleBtn.addEventListener("click", () => {
      if (watchMeta && watchMeta.dataset.handle) openCreatorChannel(watchMeta.dataset.handle);
    });
    commentsBtn = el("button", { class: "xvt-btn xvt-comments-btn", type: "button", title: "Show comments", "aria-pressed": "false" }, [
      iconComment(), el("span", { class: "xvt-comments-btn-label", text: "Comments" })
    ]);
    commentsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleComments();
    });

    watchPinBtn = el("button", {
      class: "xvt-menu-item xvt-pin-toggle xvt-watch-pin", type: "button", role: "menuitem",
      text: "Pin", title: "Pin this creator's channel"
    });
    watchPinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const h = watchMeta && watchMeta.dataset.handle;
      if (h) togglePin(h, watchCreatorInfo());
    });
    prevBtn = el("button", { class: "xvt-btn xvt-nav-btn", type: "button", text: "‹ Prev", title: "Previous video (Shift+P)" });
    prevBtn.addEventListener("click", (e) => { e.stopPropagation(); goQueue(-1); });
    nextBtn = el("button", { class: "xvt-btn xvt-nav-btn", type: "button", text: "Next ›", title: "Next video (Shift+N)" });
    nextBtn.addEventListener("click", (e) => { e.stopPropagation(); goQueue(1); });
    autoplayBtn = el("button", {
      class: "xvt-btn xvt-autoplay-btn", type: "button",
      text: "Autoplay: ON", title: "Autoplay on", "aria-pressed": "true"
    });
    autoplayBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (playAll) {
        playAllAdvance = !playAllAdvance;
        if (!playAllAdvance) cancelUpNext();
        saveQueue();
        updateAutoplayBtn();
        return;
      }
      autoplay = !autoplay;
      prefTouched.xvtAutoplay = true;
      persistUserPref(LS_AUTOPLAY, autoplay);
      updateAutoplayBtn();
      if (!autoplay) cancelUpNext();
    });
    queuePos = el("span", { class: "xvt-queue-pos", hidden: "" });
    sleepTime = el("span", { class: "xvt-sleep-time" });
    sleepBtn = el("button", {
      class: "xvt-btn xvt-sleep-btn", type: "button",
      title: "Sleep timer", "aria-label": "Sleep timer",
      "aria-haspopup": "menu", "aria-expanded": "false", "aria-pressed": "false"
    }, [iconMoon(), sleepTime]);
    sleepBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleSleepMenu(); });
    sleepMenu = buildSleepMenu();

    watchMenuBtn = menuButton();
    const watchTipBtn = tipHeartButton();
    theaterBar = el("div", { id: "xvt-theater-bar" }, [
      el("div", { class: "xvt-theater-scroll" }, [
        homeLogo(true),
        theaterBack,
        theaterTitleBtn,
        el("span", { class: "xvt-bar-spacer" }),
        prevBtn,
        nextBtn,
        queuePos,
        autoplayBtn,
        sleepBtn,
        theaterFull,
        commentsBtn
      ]),
      watchTipBtn,
      watchMenuBtn
    ]);

    // Watch stage (v1.2): opaque backdrop + YouTube-style info bar + sound pill
    watchBackdrop = el("div", { id: "xvt-watch-backdrop", "aria-hidden": "true" });
    watchAvatar = el("img", { class: "xvt-watch-avatar", alt: "", referrerpolicy: "no-referrer" });
    watchName = el("div", { class: "xvt-watch-name" });
    watchHandle = el("div", { class: "xvt-watch-handle" });
    watchCaption = el("div", { class: "xvt-watch-caption" });
    watchCaption.addEventListener("click", (e) => {
      if (e.target && e.target.closest && e.target.closest("a")) return;
      e.preventDefault();
      e.stopPropagation();
      const open = !watchCaption.classList.contains("xvt-watch-caption-open");
      watchCaption.classList.toggle("xvt-watch-caption-open", open);
      watchCaption.setAttribute("aria-expanded", open ? "true" : "false");
    });
    watchTranslateBtn = el("button", {
      class: "xvt-translate xvt-watch-translate", type: "button", hidden: "", text: "Translate"
    });
    watchTranslateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      const item = currentWatchItem();
      if (item) onTranslateClick(item);
    });
    const watchCaptionWrap = el("div", { class: "xvt-watch-caption-wrap" }, [watchCaption, watchTranslateBtn]);
    const watchAuthorBox = el("div", { class: "xvt-watch-author xvt-channel-link" }, [watchName, watchHandle]);
    watchAvatar.classList.add("xvt-channel-link");
    const onWatchChannelClick = () => {
      if (watchMeta && watchMeta.dataset.handle) openCreatorChannel(watchMeta.dataset.handle);
    };
    watchAvatar.addEventListener("click", onWatchChannelClick);
    watchAuthorBox.addEventListener("click", onWatchChannelClick);
    watchLikeBtn = el("button", {
      id: "xvt-watch-like", class: "xvt-watch-action xvt-watch-like", type: "button",
      "aria-pressed": "false", "aria-label": "Like", title: "Like"
    }, [iconHeart(), el("span", { class: "xvt-watch-action-label", text: "Like" })]);
    watchLikeBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleWatchLike(); });
    watchSaveBtn = el("button", {
      id: "xvt-watch-save", class: "xvt-watch-action xvt-watch-save", type: "button",
      "aria-label": "Save to a category", title: "Save to a category"
    }, [iconFolder(), el("span", { class: "xvt-watch-action-label", text: "Save" })]);
    watchSaveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const item = currentWatchItem();
      if (item) openSaveMenu(watchSaveBtn, item);
    });
    watchBookmarkBtn = el("button", {
      id: "xvt-watch-bookmark", class: "xvt-watch-action xvt-watch-bookmark", type: "button",
      "aria-pressed": "false", "aria-label": "Bookmark on X", title: "Bookmark on X"
    }, [iconBookmark(), el("span", { class: "xvt-watch-action-label", text: "Bookmark on X" })]);
    watchBookmarkBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleWatchBookmark(watchBookmarkBtn); });
    watchRemoveBtn = el("button", {
      id: "xvt-watch-remove", class: "xvt-watch-action xvt-watch-remove", type: "button", hidden: "",
      "aria-label": "Remove bookmark", title: "Remove bookmark"
    }, [iconBookmark(), el("span", { class: "xvt-watch-action-label", text: "Remove bookmark" })]);
    watchRemoveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const item = currentWatchItem();
      if (item) removeKnownBookmark(item);
    });
    watchShareBtn = el("button", {
      id: "xvt-watch-share", class: "xvt-watch-action xvt-watch-share", type: "button",
      "aria-label": "Copy link", title: "Copy link"
    }, [iconLink(), el("span", { class: "xvt-watch-action-label", text: "Copy link" })]);
    watchShareBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      copyWatchPostLink();
    });
    watchFullLinkBtn = el("button", {
      id: "xvt-watch-full-link", class: "xvt-watch-action xvt-watch-full-link", type: "button", hidden: "",
      "aria-label": "Full link ↗", title: "Full link ↗"
    }, [
      iconLink(),
      el("span", { class: "xvt-watch-action-label", text: "Full link ↗" }),
      el("span", { class: "xvt-watch-full-link-host", hidden: "" })
    ]);
    watchFullLinkBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openWatchFullLink();
    });
    watchActionsEl = el("div", { class: "xvt-watch-actions" }, [watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchShareBtn, watchFullLinkBtn]);
    const watchActions = watchActionsEl;
    watchMeta = el("div", { id: "xvt-watch-meta" }, [
      watchAvatar,
      watchAuthorBox,
      watchCaptionWrap,
      watchActions
    ]);
    watchPlayBtn = el("button", { class: "xvt-watch-ctrl", type: "button", "aria-label": "Pause", title: "Pause" , text: "Pause" });
    watchMuteBtn = el("button", { class: "xvt-watch-ctrl", type: "button", "aria-label": "Mute", title: "Mute", text: "Mute" });
    watchVolume = el("input", { class: "xvt-watch-volume", type: "range", min: "0", max: "1", step: "0.05", value: "1", "aria-label": "Volume" });
    watchScrub = el("input", { class: "xvt-watch-scrub", type: "range", min: "0", max: "0", step: "0.1", value: "0", "aria-label": "Seek" });
    watchTime = el("span", { class: "xvt-watch-time", text: "0:00 / 0:00" });
    watchFullCtrl = el("button", { class: "xvt-watch-ctrl xvt-watch-full", type: "button", "aria-label": "Fullscreen", title: "Fullscreen", text: "Fullscreen" });
    watchPlayBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleWatchPlayback();
    });
    watchMuteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleWatchMute();
    });
    watchVolume.addEventListener("input", (e) => {
      e.stopPropagation();
      setWatchVolume(Number(watchVolume.value));
    });
    watchScrub.addEventListener("input", (e) => {
      e.stopPropagation();
      seekWatchPlayback(Number(watchScrub.value));
    });
    watchFullCtrl.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleTheaterFullscreen();
    });
    watchControls = el("div", { id: "xvt-watch-controls", hidden: "" }, [
      watchPlayBtn, watchMuteBtn, watchVolume, watchScrub, watchTime, watchFullCtrl
    ]);
    watchControls.addEventListener("pointerdown", (e) => e.stopPropagation());
    watchControls.addEventListener("click", (e) => e.stopPropagation());
    exitFullscreenBtn = el("button", {
      id: "xvt-exit-fullscreen", type: "button", hidden: "",
      text: "Exit fullscreen", "aria-label": "Exit fullscreen", title: "Exit fullscreen"
    });
    exitFullscreenBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      leaveWatchFullscreen();
    });
    soundPill = el("button", { id: "xvt-sound-pill", type: "button", text: "🔊 Click for Sound" });
    soundPill.hidden = true;
    soundPill.addEventListener("click", () => {
      soundPillWanted = false;
      soundPill.hidden = true;
      watchSoundAutoplayBlocked = false;
      watchSoundPref = watchSoundPrefPlan({ muted: false, volume: watchSoundPref.volume });
      saveWatchSoundPref();
      const article = currentTheaterArticle();
      if (article) playWithSound(article, true);
    });

    // Comments drawer (v1.4)
    commentsTitle = el("span", { class: "xvt-comments-title", text: "Comments" });
    commentsLoadBtn = el("button", { class: "xvt-btn xvt-comments-load", type: "button", text: "Load more", title: "Scroll X's replies to load more comments" });
    commentsLoadBtn.addEventListener("click", () => loadMoreComments());
    const commentsReplyBtn = el("a", { class: "xvt-comments-openx", href: "#", target: "_blank", rel: "noopener", text: "Open on X", title: "Open this post on X" });
    commentsReplyBtn.addEventListener("click", (e) => {
      const url = currentPostUrl();
      if (!url) { e.preventDefault(); return; }
      const href = openOnXUrl(url);
      commentsReplyBtn.href = href;
      rememberNativePost(statusIdFromHref(href) || currentStatusId());
    });
    const commentsCloseBtn = el("button", { class: "xvt-comments-close", type: "button", text: "×", title: "Close comments", "aria-label": "Close comments" });
    commentsCloseBtn.addEventListener("click", () => closeComments());
    replyInput = el("textarea", { class: "xvt-reply-input", rows: "1", placeholder: "Write a reply…", "aria-label": "Write a reply" });
    replySendBtn = el("button", { class: "xvt-btn xvt-reply-send", type: "button", text: "Reply" });
    replySendBtn.addEventListener("click", () => postInlineReply());
    replyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); postInlineReply(); }
    });
    replyInput.addEventListener("input", () => {
      replyInput.style.height = "auto";
      replyInput.style.height = Math.min(replyInput.scrollHeight, 120) + "px";
    });
    commentsReplyBar = el("div", { class: "xvt-reply-bar" }, [replyInput, replySendBtn]);
    commentsToast = el("div", { class: "xvt-comments-toast", role: "status", hidden: "" });
    commentsBody = el("div", { class: "xvt-comments-body" });
    commentsDrawer = el("aside", { id: "xvt-comments-drawer", "aria-label": "Comments", "aria-hidden": "true" }, [
      el("div", { class: "xvt-comments-head" }, [commentsTitle, commentsLoadBtn, commentsReplyBtn, commentsCloseBtn]),
      commentsReplyBar,
      commentsToast,
      commentsBody
    ]);

    // Help modal (v1.4.3)
    // Up Next card (v1.5)
    upNextText = el("div", { class: "xvt-upnext-text", text: "Up Next" });
    const upNextPlay = el("button", { class: "xvt-btn xvt-btn-primary", type: "button", text: "Play Now" });
    upNextPlay.addEventListener("click", () => { cancelUpNext(); goQueue(1); });
    const upNextCancel = el("button", { class: "xvt-btn", type: "button", text: "Cancel" });
    upNextCancel.addEventListener("click", () => cancelUpNext());
    upNextCard = el("div", { id: "xvt-upnext", hidden: "" }, [
      el("div", { class: "xvt-upnext-label", text: "UP NEXT" }),
      upNextText,
      el("div", { class: "xvt-upnext-actions" }, [upNextPlay, upNextCancel])
    ]);

    helpModal = buildHelpModal(searchInput, searchForm);
    pluginsModal = desktopPluginBridge() ? buildPluginsModal() : null;
    appMenu = buildAppMenu();
    bookmarkToastText = el("span", { text: "" });
    bookmarkToastUndo = el("button", { class: "xvt-toast-undo", type: "button", text: "Undo" });
    bookmarkToastUndo.addEventListener("click", (e) => {
      e.stopPropagation();
      const job = bookmarkUndo;
      bookmarkUndo = null;
      if (bookmarkToast) bookmarkToast.hidden = true;
      if (bookmarkToastTimer) clearTimeout(bookmarkToastTimer);
      if (job) job();
    });
    bookmarkToast = el("div", { id: "xvt-toast", role: "status", hidden: "" }, [bookmarkToastText, bookmarkToastUndo]);
    document.documentElement.append(helpModal, appMenu, sleepMenu, bookmarkToast);
    if (pluginsModal) document.documentElement.append(pluginsModal);

    document.documentElement.append(upNextCard);
    buildCreatorStudio();
    document.documentElement.append(overlay, fab, watchBackdrop, theaterBar, watchMeta, watchControls, exitFullscreenBtn, soundPill, commentsDrawer, studioRoot);
    document.addEventListener("click", onDocumentDismiss);
    document.addEventListener("click", (e) => {
      const target = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
      if (target && target.closest && target.closest(".xvt-card-caption:not([hidden]), .xvt-card-title")) return;
      collapseCardCaptions();
    });
    window.addEventListener("resize", () => {
      applyChromeMenus();
      renderPinnedBar();
      if (appMenuOpen && appMenuAnchor) placeFloating(appMenu, appMenuAnchor);
      if (savedOpen && savedToggle) placeFloating(savedPanel, savedToggle);
      if (sleepMenuOpen && sleepBtn) placeFloating(sleepMenu, sleepBtn);
      if (folderPicker && !folderPicker.hidden && folderPickerAnchor && folderPickerAnchor.isConnected) {
        placeFloatingMenu(folderPicker, folderPickerAnchor);
      }
      if (viewMode === "mosaic" && mosaicList) {
        mosaicList.style.columnCount = String(mosaicColumnCount(window.innerWidth));
      }
      if (searchFiltersOpen) placeSearchFiltersPanel();
      updateBookmarkScroll();
      markScrollRows();
    });
    for (const row of [pills, topics, pinnedList, bookmarksList, bookmarksActions, savedList]) {
      if (!row) continue;
      row.addEventListener("scroll", () => markScrollRows(), { passive: true });
    }
    markScrollRows();
    requestAnimationFrame(markScrollRows);
    renderSavedBar();
    restoreChromeMenus();
    restoreBookmarksSection();
  }

  // Topic chips: one-click video-only searches on X.
  const TOPICS = [
    { label: "Trending", q: "filter:native_video min_faves:500" },
    { label: "AI & Tech", q: "(AI OR tech OR robotics) filter:native_video min_faves:100" },
    { label: "Film & VFX", q: '(cinema OR filmmaking OR VFX OR "short film" OR blender) filter:native_video min_faves:50' },
    { label: "Music", q: "(music OR guitar OR live performance OR studio) filter:native_video min_faves:100" },
    { label: "Space & Science", q: "(space OR NASA OR SpaceX OR science) filter:native_video min_faves:100" },
    { label: "Funny", q: "(funny OR comedy) filter:native_video min_faves:500" },
    { label: "Documentary", q: "(documentary OR history OR nature) filter:native_video min_faves:100" }
  ];

  function topicUrl(t) {
    let q = String(t.q || "");
    if (viewMode === "mosaic") q = q.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim() + " filter:images";
    else if (viewMode === "read") q = q.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
    return `https://x.com/search?q=${encodeURIComponent(q.trim())}&src=typed_query`;
  }

  function normQuery(q) {
    return String(q || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function updateActiveChips() {
    const onSearch = location.pathname === "/search";
    const q = onSearch ? normQuery(new URLSearchParams(location.search).get("q")) : "";
    for (const { def, node } of topicChips) {
      let topicQ = String(def.q || "");
      if (viewMode === "mosaic") topicQ = topicQ.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim() + " filter:images";
      else if (viewMode === "read") topicQ = topicQ.replace(/\s*filter:native_video\b/ig, " ").replace(/\s+/g, " ").trim();
      const active = onSearch && q === normQuery(topicQ);
      node.classList.toggle("xvt-chip-active", active);
      if (active) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current");
    }
  }

  function pill(label, fn) {
    const b = el("button", { class: "xvt-pill", type: "button", text: label });
    b.addEventListener("click", fn);
    return b;
  }

  // Switch between X home tabs. If we're not on /home, go there and finish after load.
  function restoreHomeViewFromBookmarks(reason) {
    const saved = typeof homeItemsBeforeBookmarks !== "undefined" && homeItemsBeforeBookmarks;
    const viewing = typeof xFolderView !== "undefined" && !!xFolderView;
    if (!saved && !viewing) return false;
    if (typeof dismissSavedFilter === "function") dismissSavedFilter();
    homeRestoreHoldUntil = Date.now() + 15000;
    if (typeof renderGrid === "function") renderGrid();
    const wrap = typeof overlay !== "undefined" && overlay && overlay.querySelector(".xvt-grid-wrap");
    if (wrap && typeof homeScrollBeforeBookmarks !== "undefined") {
      wrap.scrollTop = homeScrollBeforeBookmarks;
    }
    mxdbg("home view switch " + reason + " items " + items.size + " path " + location.pathname + " cursor " + (homeTimelineCursor ? "yes" : "no"));
    return items.size > 0;
  }

  function goHomeTab(name) {
    if (typeof restoreHomeViewFromBookmarks === "function" && restoreHomeViewFromBookmarks("tab " + name)) return;
    dismissSavedFilter();
    if (homeTabClearsSearch(name)) beginHomeSearchClear();
    const tabs = $$('[role="tablist"] [role="tab"]');
    const tab = tabs.find((t) => t.textContent.trim().toLowerCase() === name.toLowerCase());
    if (location.pathname === "/home" && tab) {
      stopHarvest();
      tab.click();
      resetCollection();
      setTimeout(scan, 800);
      scheduleAutoFill(2500);
      return;
    }
    ssSet("xvt:homeTab", name);
    navigateApp("https://x.com/home");
  }

  function applyPendingHomeTab() {
    const name = ssGet("xvt:homeTab");
    if (!name || location.pathname !== "/home") return;
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      const tab = $$('[role="tablist"] [role="tab"]').find((t) => t.textContent.trim().toLowerCase() === String(name).toLowerCase());
      if (tab) {
        clearInterval(timer);
        ssDel("xvt:homeTab");
        if (tab.getAttribute("aria-selected") !== "true") { tab.click(); resetCollection(); scheduleAutoFill(2500); }
      } else if (tries > 20) {
        clearInterval(timer);
        ssDel("xvt:homeTab");
      }
    }, 300);
  }

  // ---------------------------------------------------------------- scraping
  const VIDEO_SEL = '[data-testid="videoPlayer"], [data-testid="videoComponent"], video, [data-testid="previewInterstitial"], [aria-label="Video"]';
  const THUMB_SEL = 'img[src*="video_thumb"], img[src*="amplify_video_thumb"], img[src*="ext_tw_video_thumb"], img[src*="tweet_video_thumb"]';

  function isPromoted(article) {
    if (article.closest('[data-testid="placementTracking"]')) return true;
    // "Ad" / "Promoted" label near the header
    return $$("span", article).some((s) => {
      if (s.closest('[data-testid="tweetText"], .whitespace-pre-wrap')) return false;
      const t = s.textContent.trim();
      return t === "Ad" || t === "Promoted";
    });
  }

  function tweetTextNodes(article, skipQuote) {
    const quoteRoot = skipQuote ? quoteRootOf(article) : null;
    const legacy = $$('[data-testid="tweetText"]', article).filter((node) => !skipQuote || !inQuote(node, quoteRoot));
    if (legacy.length) return legacy;
    return $$('.whitespace-pre-wrap[dir="auto"], [id$="-text"]', article).filter((node) => {
      if (skipQuote && inQuote(node, quoteRoot)) return false;
      if (node.closest("article") !== article) return false;
      return true;
    });
  }

  function ownTweetNode(article, selector) {
    const quote = typeof quoteRootOf === "function" ? quoteRootOf(article) : null;
    return $$(selector, article).find((node) => !(quote && quote !== article && quote.contains(node))) || null;
  }

  function tweetUserBits(article, fallbackHandle) {
    let name = "", handle = fallbackHandle ? "@" + String(fallbackHandle).replace(/^@+/, "") : "", avatar = "";
    const userBlock = ownTweetNode(article, '[data-testid="User-Name"]') || ownTweetNode(article, ".x-middot-group");
    if (userBlock) {
      const texts = [];
      for (const node of $$("span, a, div", userBlock)) {
        if (node.querySelector("span, a, div")) continue;
        const text = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (text && text !== "·") texts.push(text);
      }
      const at = texts.find((text) => text.startsWith("@"));
      if (at) handle = at.split(/\s/)[0];
      const plain = texts.find((text) => readAuthorNameOk(text, handle) && !/\breposted\b/i.test(text));
      name = plain || "";
    }
    const avatarImg = ownTweetNode(article, '[data-testid^="UserAvatar-Container"] img')
      || ownTweetNode(article, '[data-post-avatar="true"] img')
      || ownTweetNode(article, 'img[src*="profile_images"]');
    if (avatarImg) avatar = avatarImg.currentSrc || avatarImg.src;
    if (!name && avatarImg) {
      const alt = String(avatarImg.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
      if (readAuthorNameOk(alt, handle) && !/\breposted\b/i.test(alt)) name = alt;
    }
    return { name, handle, avatar };
  }

  function reactTweetNode(article, statusId) {
    if (!article) return null;
    const keys = Object.keys(article);
    let fiber = null;
    for (const key of keys) {
      if (key.indexOf("__reactFiber$") === 0 || key.indexOf("__reactProps$") === 0) {
        fiber = article[key];
        break;
      }
    }
    if (!fiber) return null;
    const wantId = String(statusId || "");
    const seen = new Set();
    const stack = [fiber];
    let steps = 0;
    while (stack.length && steps < 160) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      const props = node.memoizedProps || node;
      const tweet = props && (props.tweet || props.tweetResult || (props.tweet_results && props.tweet_results.result));
      const result = tweet && typeof tweet === "object" ? tweet : null;
      if (result && wantId && readTweetRecordIds(result).indexOf(wantId) !== -1) return result;
      if (node.child) stack.push(node.child);
      if (node.sibling) stack.push(node.sibling);
      if (node.return && steps < 8) stack.push(node.return);
    }
    return null;
  }

  function reactUserBits(user) {
    return readUserBitsFromResult(user);
  }

  function reactTweetAuthor(article, statusId) {
    const tweet = reactTweetNode(article, statusId);
    if (!tweet) return null;
    return readTweetUserBits(readDisplayedTweet(tweet));
  }

  function reactReposter(article, statusId) {
    const tweet = reactTweetNode(article, statusId);
    if (!tweet || !readRetweetedTweet(tweet)) return null;
    return readTweetUserBits(tweet);
  }

  function reactQuotedAuthor(article, statusId) {
    const tweet = reactTweetNode(article, statusId);
    const quote = tweet ? readQuoteFromTweetRecord(tweet) : null;
    if (!quote) return null;
    return { name: quote.name, handle: quote.handle, avatar: quote.avatar };
  }

  function reactTweetFullText(article, statusId) {
    const tweet = reactTweetNode(article, statusId);
    if (!tweet || typeof tweetFullText !== "function") return "";
    const source = readDisplayedTweet(tweet) || tweet;
    return String(tweetFullText(source) || "").replace(/\s*Show more\s*$/i, "").trim();
  }

  function reactTweetCounts(article, statusId) {
    if (!article) return null;
    const keys = Object.keys(article);
    let fiber = null;
    for (const key of keys) {
      if (key.indexOf("__reactFiber$") === 0 || key.indexOf("__reactProps$") === 0) {
        fiber = article[key];
        break;
      }
    }
    if (!fiber) return null;
    const seen = new Set();
    const stack = [fiber];
    let steps = 0;
    while (stack.length && steps < 160) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      const props = node.memoizedProps || node;
      const tweet = props && (props.tweet || props.tweetResult || (props.tweet_results && props.tweet_results.result));
      const result = tweet && typeof tweet === "object" ? tweet : null;
      const wantId = String(statusId || "");
      if (result && wantId) {
        const matched = readCountsFromTweetRecord(result, wantId);
        if (matched) return matched;
      }
      if (node.child) stack.push(node.child);
      if (node.sibling) stack.push(node.sibling);
      if (node.return && steps < 8) stack.push(node.return);
    }
    return null;
  }

  function engagementNode(article, kind) {
    const legacy = {
      like: '[data-testid="like"], [data-testid="unlike"]',
      reply: '[data-testid="reply"]',
      retweet: '[data-testid="retweet"], [data-testid="unretweet"]',
      views: 'a[href*="/analytics"]'
    };
    const found = ownTweetNode(article, legacy[kind] || "none") || ownTweetNode(article, '[data-engagement-action="' + (kind === "views" ? "generic" : kind) + '"]');
    if (found && !(found.closest && found.closest("#xvt-overlay, #xvt-watch-meta, .xvt-read-article"))) return found;
    if (kind !== "views" || !article) return null;
    const labeled = $$("[aria-label]", article).find((node) => /\bviews?\b/i.test(node.getAttribute("aria-label") || ""));
    if (labeled) return labeled;
    return $$("a, span, div", article).find((node) => {
      if (node.childElementCount > 3) return false;
      return /\b\d[\d,.]*\s*[KMB]?\s+views?\b/i.test(String(node.textContent || "").replace(/\s+/g, " ").trim());
    }) || null;
  }

  function permalinkOf(article) {
    if (!article) return null;
    const timeEl = $("time", article) || $('[id$="-time"]', article);
    const wrap = article.closest("[data-href]");
    const hrefs = [];
    if (wrap) hrefs.push(wrap.getAttribute("data-href") || "");
    if (timeEl) {
      const timed = timeEl.closest("a[href]") || (timeEl.matches && timeEl.matches("a[href]") ? timeEl : null);
      if (timed) hrefs.push(timed.getAttribute("href") || "");
      if (timeEl.getAttribute) hrefs.push(timeEl.getAttribute("href") || "");
    }
    for (const a of $$('a[href*="/status/"]', article)) hrefs.push(a.getAttribute("href") || "");
    for (const href of hrefs) {
      const parsed = statusFromHref(href);
      if (parsed) return { handle: parsed.handle, id: parsed.id, url: parsed.url, timeEl };
    }
    const nested = $$("article", article).find((node) => node !== article);
    if (nested) {
      const innerTime = $("time", nested);
      const innerLink = innerTime && (innerTime.closest("a[href]") || null);
      const innerHref = (innerLink && innerLink.getAttribute("href")) || "";
      const innerParsed = statusFromHref(innerHref);
      if (innerParsed) return { handle: innerParsed.handle, id: innerParsed.id, url: innerParsed.url, timeEl: innerTime || timeEl };
    }
    for (const a of $$('a[href*="/i/broadcasts/"]', article)) hrefs.push(a.getAttribute("href") || "");
    for (const href of hrefs) {
      const broadcast = broadcastFromHref(href);
      if (!broadcast) continue;
      const author = tweetUserBits(article, "");
      const handle = String(author.handle || "").replace(/^@+/, "") || "i";
      return { handle: handle, id: broadcast.id, url: broadcast.url, timeEl: timeEl, live: true };
    }
    return null;
  }

  function liveBroadcastSnapshot(article) {
    if (!article) return { hrefs: [], testIds: [], labels: [], texts: [], hasVideoPlayer: false };
    const hrefs = [];
    for (const node of $$("a[href], [href], [data-href]", article)) {
      hrefs.push(node.getAttribute("href") || "");
      hrefs.push(node.getAttribute("data-href") || "");
    }
    const text = String(article.textContent || "");
    const broadcastHits = text.match(/\/i\/broadcasts\/[A-Za-z0-9_-]{4,64}/ig) || [];
    for (const hit of broadcastHits) hrefs.push(hit);
    const testIds = $$("[data-testid]", article).map((node) => node.getAttribute("data-testid") || "");
    const labels = $$("[aria-label]", article).map((node) => node.getAttribute("aria-label") || "");
    const texts = $$("span, div, p", article)
      .filter((node) => node.childElementCount === 0)
      .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
      .filter((text) => text && text.length <= 24);
    return {
      hrefs: hrefs,
      testIds: testIds,
      labels: labels,
      texts: texts,
      hasVideoPlayer: !!article.querySelector(VIDEO_SEL)
    };
  }

  function articleLiveBroadcast(article) {
    return liveBroadcastSignals(liveBroadcastSnapshot(article));
  }

  function extract(article) {
    const liveInfo = articleLiveBroadcast(article);
    if (!article.querySelector(VIDEO_SEL) && !liveInfo.collectable) return null;
    if (isPromoted(article)) return null;
    const link = permalinkOf(article);
    if (!link) return null;

    // Author. A parent span's text includes the @handle, so only leaf text counts.
    // The handle is not copied into the name; the card shows it once when there
    // is no separate display name.
    const author = tweetUserBits(article, link.handle);
    const fiberAuthor = reactTweetAuthor(article, link.id);
    let name = (fiberAuthor && readAuthorNameOk(fiberAuthor.name, fiberAuthor.handle) && fiberAuthor.name) || (readAuthorNameOk(author.name, author.handle) && author.name) || "";
    let handle = (fiberAuthor && fiberAuthor.handle) || author.handle;
    let avatar = (fiberAuthor && fiberAuthor.avatar) || author.avatar;
    const knownUser = capturedUserByHandle(handle || link.handle);
    if (knownUser) {
      if (!readAuthorNameOk(name, handle) && readAuthorNameOk(knownUser.name, knownUser.handle || handle)) name = knownUser.name;
      if (!avatar && knownUser.avatar) avatar = knownUser.avatar;
      if (knownUser.handle) handle = knownUser.handle;
    }
    const capturedAuthor = fillCapturedAuthor(capturedPostBits(link.id) || {}, handle || link.handle);
    if (capturedAuthor.name && readAuthorNameOk(capturedAuthor.name, capturedAuthor.handle || handle)) name = capturedAuthor.name;
    if (capturedAuthor.handle) handle = capturedAuthor.handle;
    if (capturedAuthor.avatar) avatar = capturedAuthor.avatar;

    // Timestamp
    let timeText = "", datetime = "";
    if (link.timeEl) {
      timeText = link.timeEl.textContent.trim();
      datetime = link.timeEl.getAttribute("datetime") || link.timeEl.getAttribute("title") || "";
    }

    // Caption: this post's own text; fall back to a quoted post's text.
    let caption = "";
    let postLang = article.getAttribute("lang") || "";
    const texts = tweetTextNodes(article, false);
    if (texts.length) {
      postLang = texts.map((t) => t.getAttribute("lang") || "").find(Boolean) || postLang;
    }
    const captionChunks = uniquePostTextChunks(texts.map((t) => readPlainTextFromNode(t) || ""));
    caption = captionChunks.join(" ").replace(/\s+/g, " ").replace(/\s*Show more\s*$/i, "").trim();
    const fiberCaption = reactTweetFullText(article, link.id);
    const captionFull = watchCommentsCaptionText((fiberCaption || (captionChunks.length ? captionChunks.join("\n") : caption)).replace(/\s*Show more\s*$/i, ""));
    if (captionFull) caption = captionFull.replace(/\s+/g, " ").trim() || caption;
    const captionNode = texts.slice().sort((a, b) => String(b.innerText || "").length - String(a.innerText || "").length)[0] || texts[0];
    const captionParts = fiberCaption ? linkifyPlain(fiberCaption) : (captionNode ? partsFromTweetText(captionNode) : linkifyPlain(caption));

    // Thumbnail
    let poster = "";
    const v = $("video[poster]", article);
    if (v && v.poster && !v.poster.startsWith("blob:")) poster = v.poster;
    if (!poster) {
      const img = $(THUMB_SEL, article);
      if (img) poster = img.src;
    }
    if (!poster && liveInfo.collectable) {
      const cardImg = $('[data-testid="card.wrapper"] img, [data-testid="broadcast"] img, [data-testid="liveEvent"] img, a[href*="/i/broadcasts/"] img', article);
      if (cardImg) {
        const src = String(cardImg.currentSrc || cardImg.src || cardImg.getAttribute("src") || "").trim();
        if (/^https?:\/\//i.test(src) && !/profile_images/i.test(src)) poster = src;
      }
    }

    // Duration / GIF badge
    let duration = "";
    const player = $('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"]', article) || article;
    const durMatch = $$("span, div", player).map((n) => n.childElementCount === 0 ? n.textContent.trim() : "")
      .find((t) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(t) || t === "GIF");
    if (durMatch) duration = durMatch;

    // Engagement (for the "Most Popular" featured card)
    const likes = readCount(engagementNode(article, "like"));
    const views = readCount(engagementNode(article, "views"));
    const replies = readCount(engagementNode(article, "reply"));

    return {
      likes, views, replies,
      id: link.id, url: link.url, handle, name,
      avatar, timeText, datetime, caption, captionFull, captionParts, poster, duration,
      live: broadcastBadgeForItem(liveInfo, datetime) === "LIVE",
      broadcastBadge: broadcastBadgeForItem(liveInfo, datetime) || (link.live ? "LIVE" : ""),
      lang: languagePrimary(postLang) || scriptLanguage(caption)
    };
  }

  function readReposterFromDom(article) {
    if (!article) return null;
    const context = $('[data-testid="socialContext"]', article);
    const label = context ? String(context.textContent || "").replace(/\s+/g, " ").trim() : "";
    if (!/\breposted\b/i.test(label)) return null;
    const link = context && context.closest("a[href]") || (context && $("a[href]", context));
    const href = link ? String(link.getAttribute("href") || "") : "";
    const handleMatch = href.match(/^\/([A-Za-z0-9_]{1,15})\/?$/) || label.match(/@([A-Za-z0-9_]{1,15})/);
    const handle = handleMatch ? "@" + handleMatch[1] : "";
    const name = label.replace(/\s+reposted\b.*$/i, "").replace(/^@/, "").trim();
    const img = (context && $("img", context)) || null;
    const avatar = img ? String(img.currentSrc || img.src || "").trim() : "";
    if (!name && !handle && !avatar) return null;
    return {
      name: readAuthorNameOk(name, handle) ? name : "",
      handle: handle,
      avatar: avatar
    };
  }

  function articleIsRepost(article) {
    if (!article) return false;
    const context = $('[data-testid="socialContext"]', article);
    const label = context ? String(context.textContent || "") : "";
    if (/\breposted\b/i.test(label)) return true;
    const link = permalinkOf(article);
    const tweet = link && reactTweetNode(article, link.id);
    return !!(tweet && readRetweetedTweet(tweet));
  }

  function quoteRootIn(scope, article) {
    if (!scope) return null;
    return $('[data-testid="quoteTweet"]', scope)
      || $('[data-slot="embedded-tweet-frame"]', scope)
      || $$("article", scope).find((node) => node !== scope && node !== article)
      || $$('div[role="link"]', scope).find((node) => node !== scope && node !== article && ($('[data-testid="User-Name"]', node) || $(".x-middot-group", node)) && ($('[data-testid="tweetText"]', node) || $(".whitespace-pre-wrap", node) || $("time", node) || node.getAttribute("data-href")))
      || null;
  }

  function quoteRootOf(article) {
    const found = quoteRootIn(article, article);
    if (!found) return null;
    // A repost wraps the original post. That original is the card body, and a
    // quote inside it is the only nested quote.
    if (articleIsRepost(article) && found !== article) return quoteRootIn(found, article);
    return found;
  }

  function inQuote(node, quoteRoot) {
    return !!(quoteRoot && node && quoteRoot.contains(node));
  }

  function partsFromReadText(root) {
    return readPartsFromNode(root);
  }

  function photoUrls(root, quoteRoot, skipQuote) {
    const urls = [];
    const seen = new Set();
    for (const img of $$('[data-testid="tweetPhoto"] img, a[data-engagement-action="media"] img, img[src*="pbs.twimg.com/media"]', root)) {
      if (skipQuote && inQuote(img, quoteRoot)) continue;
      if (!skipQuote && quoteRoot && !quoteRoot.contains(img) && root !== quoteRoot) continue;
      if (img.closest && img.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"]')) continue;
      let src = String(img.currentSrc || img.src || img.getAttribute("src") || "").trim();
      if (!/^https?:\/\//i.test(src)) {
        const srcset = String(img.getAttribute("srcset") || "").split(",")[0] || "";
        src = srcset.trim().split(/\s+/)[0] || "";
      }
      if (!/^https?:\/\//i.test(src) || isVideoThumbUrl(src) || seen.has(src)) continue;
      seen.add(src);
      urls.push(src);
    }
    return urls;
  }

  function replyMeta(article) {
    let replyToId = "", conversationId = "", replyingTo = "";
    const replyLine = $$("div, span", article).find((node) => {
      if (node.closest('[data-testid="tweetText"]')) return false;
      const t = (node.textContent || "").replace(/\s+/g, " ").trim();
      return /^Replying to @/i.test(t) && t.length < 80;
    });
    if (replyLine) {
      const a = $("a[href^='/']", replyLine);
      const href = a ? (a.getAttribute("href") || "") : "";
      const m = href.match(/^\/([A-Za-z0-9_]{1,15})/);
      if (m) replyingTo = "@" + m[1];
      else {
        const named = (replyLine.textContent || "").match(/@([A-Za-z0-9_]{1,15})/);
        if (named) replyingTo = "@" + named[1];
      }
    }
    return { replyToId, conversationId, replyingTo };
  }

  function extractRead(article) {
    if (!article || isPromoted(article)) return null;
    const link = permalinkOf(article);
    if (!link) return null;

    const author = tweetUserBits(article, link.handle);
    const fiberAuthor = reactTweetAuthor(article, link.id);
    const fiberName = fiberAuthor && readAuthorNameOk(fiberAuthor.name, fiberAuthor.handle) ? fiberAuthor.name : "";
    const domName = readAuthorNameOk(author.name, author.handle) ? author.name : "";
    let name = fiberName || domName;
    let handle = (fiberAuthor && fiberAuthor.handle) || author.handle;
    let avatar = (fiberAuthor && fiberAuthor.avatar) || author.avatar;
    const knownUser = capturedUserByHandle(handle || link.handle);
    if (knownUser) {
      if (!readAuthorNameOk(name, handle) && readAuthorNameOk(knownUser.name, knownUser.handle || handle)) name = knownUser.name;
      if (!avatar && knownUser.avatar) avatar = knownUser.avatar;
      if (knownUser.handle) handle = knownUser.handle;
    }
    const fiberReposter = reactReposter(article, link.id);
    const repostedBy = fiberReposter && (fiberReposter.name || fiberReposter.handle || fiberReposter.avatar) ? fiberReposter : readReposterFromDom(article);

    let timeText = "", datetime = "";
    if (link.timeEl) {
      timeText = link.timeEl.textContent.trim();
      datetime = link.timeEl.getAttribute("datetime") || "";
    }

    const quoteRoot = quoteRootOf(article);
    const titleEl = $('[data-testid="twitter-article-title"]', article) || (article.querySelector("h1") && $('[data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"], [data-testid="twitterArticleReadView"]', article) ? article.querySelector("h1") : null);
    const longBody = $('[data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"], [data-testid="twitterArticleReadView"]', article);
    const texts = tweetTextNodes(article, true);
    let text = "";
    let parts = [];
    if (longBody) {
      parts = partsFromReadText(longBody);
      text = readPlainTextFromNode(longBody);
    } else if (texts.length) {
      const rawChunks = texts.map((node) => ({ node: node, text: readPlainTextFromNode(node) }));
      const chunks = uniquePostTextChunks(rawChunks.map((row) => row.text));
      const used = new Set();
      for (const chunk of chunks) {
        const row = rawChunks.find((item) => !used.has(item.node) && item.text && (item.text === chunk || chunk.indexOf(item.text) !== -1 || item.text.indexOf(chunk) !== -1));
        if (!row) continue;
        used.add(row.node);
        const nodeParts = partsFromReadText(row.node);
        if (parts.length && nodeParts.length) parts.push({ kind: "text", text: "\n\n" });
        parts = parts.concat(nodeParts);
      }
      text = preservePostText(chunks.join("\n\n"));
    }
    const title = titleEl ? preservePostText(readInlineText(titleEl) || titleEl.textContent || "") : "";

    const photos = photoUrls(article, quoteRoot, true);
    const videoRoot = $('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"], video', article);
    const hasVideo = !!(videoRoot && !inQuote(videoRoot, quoteRoot));
    let videoPoster = "";
    const v = $("video[poster]", article);
    if (hasVideo && v && v.poster && !v.poster.startsWith("blob:")) videoPoster = v.poster;
    if (hasVideo && !videoPoster) {
      const img = $(THUMB_SEL, article);
      if (img) videoPoster = img.src;
    }
    let duration = "";
    if (hasVideo) {
      const player = $('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"]', article) || article;
      const durMatch = $$("span, div", player).map((n) => n.childElementCount === 0 ? n.textContent.trim() : "")
        .find((t) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(t) || t === "GIF");
      if (durMatch) duration = durMatch;
    }

    const fiberTweet = reactTweetNode(article, link.id);
    const fiberQuote = fiberTweet ? readQuoteFromTweetRecord(fiberTweet) : null;
    let quote = null;
    if (quoteRoot || fiberQuote) {
      const qBits = quoteRoot ? tweetUserBits(quoteRoot, "") : { name: "", handle: "", avatar: "" };
      const qFiber = fiberQuote || reactQuotedAuthor(article, link.id);
      const qHandle = (qFiber && qFiber.handle) || qBits.handle || "";
      const qName = (qFiber && readAuthorNameOk(qFiber.name, qHandle) && qFiber.name) || (readAuthorNameOk(qBits.name, qBits.handle) && qBits.name) || "";
      const qAvatar = (qFiber && qFiber.avatar) || qBits.avatar || "";
      const qTextEl = quoteRoot ? (tweetTextNodes(quoteRoot, false)[0] || null) : null;
      const qDomText = qTextEl ? readPlainTextFromNode(qTextEl) : "";
      const qPhotos = quoteRoot ? photoUrls(quoteRoot, quoteRoot, false) : [];
      quote = {
        name: qName,
        handle: qHandle,
        avatar: qAvatar,
        text: (fiberQuote && fiberQuote.text) || qDomText,
        photos: (fiberQuote && fiberQuote.photos && fiberQuote.photos.length) ? fiberQuote.photos : qPhotos,
        hasVideo: !!((fiberQuote && fiberQuote.hasVideo) || (quoteRoot && $(VIDEO_SEL, quoteRoot))),
        videoPoster: (fiberQuote && fiberQuote.videoPoster) || ""
      };
    }

    const structured = reactTweetCounts(article, link.id);
    const kept = rememberReadCounts(link.id, structured) || { replies: null, reposts: null, likes: null, known: false };
    const replies = kept.known ? kept.replies : null;
    const reposts = kept.known ? kept.reposts : null;
    const likes = kept.known ? kept.likes : null;
    const reply = replyMeta(article);
    const postLang = (texts[0] && texts[0].getAttribute("lang")) || article.getAttribute("lang") || "";

    const captured = fillCapturedAuthor(capturedPostBits(link.id) || {}, handle);
    if (captured.name && readAuthorNameOk(captured.name, captured.handle || handle)) name = captured.name;
    const knownName = capturedUserByHandle(handle || link.handle);
    if (knownName && readAuthorNameOk(knownName.name, knownName.handle || handle) && (!readAuthorNameOk(name, handle) || String(name).replace(/^@+/, "").toLowerCase() === String(handle || "").replace(/^@+/, "").toLowerCase())) {
      name = knownName.name;
    }
    const mineName = typeof signedInDisplayName === "function" ? signedInDisplayName(handle || link.handle) : "";
    if (mineName && (!readAuthorNameOk(name, handle) || String(name).replace(/^@+/, "").toLowerCase() === String(handle || "").replace(/^@+/, "").toLowerCase())) name = mineName;
    if (captured.handle) handle = captured.handle;
    if (captured.avatar) avatar = captured.avatar;
    if (captured.repostedBy) {
      repostedBy = fillCapturedAuthor(Object.assign({}, captured.repostedBy), captured.repostedBy.handle);
      quote = captured.quote || null;
    } else if (captured.quote && (captured.quote.text || captured.quote.name || captured.quote.avatar || (captured.quote.photos && captured.quote.photos.length))) {
      quote = captured.quote;
    }
    if ((repostedBy || articleIsRepost(article)) && quote && (!text || String(quote.text || "") === String(text || "") || /^RT @/i.test(text))) {
      if (!text && quote.text) text = quote.text;
      quote = captured.repostedBy ? (captured.quote || null) : null;
    }
    if (captured.text && (!text || /^RT @/i.test(text))) {
      text = captured.text;
      parts = linkifyPlain(captured.text);
    }
    if (captured.counts) {
      rememberReadCounts(link.id, captured.counts);
    }
    const capturedKept = readCountById.get(link.id);
    const countsKnown = !!(capturedKept && capturedKept.known);
    const snap = snapshotReadPost({
      id: link.id, url: link.url, handle, name, avatar, timeText, datetime,
      text, title, longform: !!(title || longBody),
      photos, hasVideo, videoPoster, duration, quote, repostedBy,
      replyToId: reply.replyToId, conversationId: reply.conversationId, replyingTo: reply.replyingTo,
      replies: countsKnown ? capturedKept.replies : null,
      reposts: countsKnown ? capturedKept.reposts : null,
      likes: countsKnown ? capturedKept.likes : null,
      countsKnown: countsKnown,
      lang: languagePrimary(postLang) || scriptLanguage(text)
    });
    if (snap) {
      snap.countsKnown = countsKnown;
      snap.parts = parts;
      snap.truncated = articleReadTruncated(article);
      const likeControl = $('[data-testid="unlike"], [data-testid="like"], [data-engagement-action="like"]', article);
      const repostControl = $('[data-testid="unretweet"], [data-testid="retweet"], [data-engagement-action="retweet"]', article);
      snap.liked = likeControl ? !!$('[data-testid="unlike"]', article) : null;
      snap.reposted = repostControl ? !!$('[data-testid="unretweet"]', article) : null;
      const perspective = fiberTweet && (tweetDisplayed(fiberTweet) || fiberTweet).perspective;
      if (perspective && typeof perspective === "object") {
        if (perspective.favorited != null) snap.liked = !!perspective.favorited;
        if (perspective.retweeted != null) snap.reposted = !!perspective.retweeted;
      }
    }
    return snap;
  }

  function applyReadFullText(id, text, parts) {
    const key = String(id || "");
    const clean = preservePostText(text).slice(0, 12000);
    if (!/^\d{1,30}$/.test(key) || !clean) return false;
    let changed = false;
    const live = readItems.get(key);
    if (live && clean.length >= String(live.text || "").length && (live.text !== clean || live.truncated)) {
      live.text = clean;
      live.parts = Array.isArray(parts) && parts.length ? parts : linkifyPlain(clean);
      live.truncated = false;
      readRendered.delete(key);
      changed = true;
    }
    if (readDetailPost && readDetailPost.id === key && clean.length >= String(readDetailPost.text || "").length && readDetailPost.text !== clean) {
      const next = snapshotReadPost(Object.assign({}, readDetailPost, { text: clean })) || readDetailPost;
      next.parts = Array.isArray(parts) && parts.length ? parts : linkifyPlain(clean);
      next.truncated = false;
      readDetailPost = next;
      changed = true;
    }
    if (readFocusPost && readFocusPost.id === key && clean.length >= String(readFocusPost.text || "").length && readFocusPost.text !== clean) {
      readFocusPost = Object.assign({}, readFocusPost, {
        text: clean,
        parts: Array.isArray(parts) && parts.length ? parts : linkifyPlain(clean),
        truncated: false
      });
      changed = true;
    }
    return changed;
  }

  function pumpReadFullText() {
    while (readFullTextActive < 2 && readFullTextQueue.length) {
      const id = readFullTextQueue.shift();
      if (!id || readFullTextDone.has(id) || readFullTextFailed.has(id) || readFullTextPending.has(id)) continue;
      readFullTextActive++;
      hydrateReadPostText(id).finally(() => {
        readFullTextActive--;
        pumpReadFullText();
      });
    }
  }

  function queueReadFullText(id) {
    const key = String(id || "");
    if (!/^\d{1,30}$/.test(key) || readFullTextDone.has(key) || readFullTextFailed.has(key) || readFullTextPending.has(key)) return;
    if (readFullTextQueue.indexOf(key) !== -1) return;
    readFullTextQueue.push(key);
    pumpReadFullText();
  }

  async function hydrateReadPostText(id, force) {
    const key = String(id || "");
    if (!/^\d{1,30}$/.test(key)) return false;
    if (!force && readFullTextDone.has(key)) return false;
    if (readFullTextFailed.has(key) || readFullTextPending.has(key)) return false;
    readFullTextPending.add(key);
    drainGraphqlCaptures();
    let focal = null;
    for (let i = capturedTweetBodies.length - 1; i >= 0 && !focal; i--) {
      focal = readFocalFromTweetDetail(capturedTweetBodies[i], key);
    }
    if ((!focal || !focal.text) && typeof requestTweetDetailCapture === "function") {
      requestTweetDetailCapture(key, "https://x.com/i/status/" + key);
      for (let attempt = 0; attempt < 16 && (!focal || !focal.text); attempt++) {
        await waitMs(250);
        drainGraphqlCaptures();
        focal = null;
        for (let i = capturedTweetBodies.length - 1; i >= 0 && !focal; i--) {
          focal = readFocalFromTweetDetail(capturedTweetBodies[i], key);
        }
      }
    }
    readFullTextPending.delete(key);
    if (!focal || !focal.text) {
      readFullTextFailed.add(key);
      return false;
    }
    if (!focal || !focal.text) return false;
    readFullTextDone.add(key);
    const changed = applyReadFullText(key, focal.text, focal.parts);
    if (changed && viewMode === "read") {
      if (readDetailId === key) renderReadDetail(true);
      else scheduleRender();
    }
    return changed;
  }

  // Reads a count from a button/link's aria-label or text: "1,234", "12.5K", "3M".
  function readCount(node) {
    if (!node) return null;
    if (node.closest && node.closest("#xvt-overlay, #xvt-watch-meta, .xvt-read-article, .xvt-read-like, .xvt-read-repost")) return null;
    const label = node.getAttribute("aria-label") || "";
    const fromLabel = parseEngagementCount(label);
    return fromLabel != null ? fromLabel : null;
  }

  function readItemAlreadyListed(post) {
    if (!post || !post.id) return true;
    if (readItems.has(post.id)) return true;
    for (const existing of readItems.values()) {
      if (!existing) continue;
      if (existing.url && post.url && existing.url === post.url) return true;
      if (existing.handle && post.handle && existing.handle === post.handle && existing.text && post.text && existing.text === post.text) return true;
    }
    return false;
  }

  function seedMosaicFromReadItems() {
    let added = false;
    for (const post of readItems.values()) {
      let cards = [];
      try { cards = mosaicCardsFromPost(post); } catch { cards = []; }
      for (const card of cards) {
        if (!card || mosaicItems.has(card.id) || mosaicItems.size >= MAX_ITEMS) continue;
        const mediaId = mosaicMediaId(card.image);
        const duplicate = mediaId && Array.from(mosaicItems.values()).some((prev) => mosaicMediaId(prev.image) === mediaId);
        if (duplicate) continue;
        mosaicItems.set(card.id, card);
        added = true;
      }
    }
    return added;
  }

  function mergeCapturedReadPosts() {
    drainGraphqlCaptures();
    let changed = false;
    for (let i = 0; i < capturedTweetBodies.length; i++) {
      const posts = typeof readPostsFromTimeline === "function" ? readPostsFromTimeline(capturedTweetBodies[i]) : [];
      const profileBody = profileTimelineKinds([capturedTweetBodies[i]]);
      if (channelReadHandle && !profileBody.originals && !profileBody.reposts) continue;
      for (const post of posts) {
        if (!post) continue;
        if (channelReadHandle) {
          const author = String(post.handle || "").replace(/^@+/, "").toLowerCase();
          const reposter = String(post.repostedBy && post.repostedBy.handle || "").replace(/^@+/, "").toLowerCase();
          const mine = String(channelReadHandle).replace(/^@+/, "").toLowerCase();
          if (author !== mine && reposter !== mine) continue;
        }
        const prev = readItems.get(post.id);
        if (prev) {
          if (post.repostedBy) { prev.repostedBy = post.repostedBy; changed = true; }
          if (post.repostedBy) { prev.quote = post.quote || null; changed = true; }
          if (post.name && readAuthorNameOk(post.name, post.handle) && (!readAuthorNameOk(prev.name, prev.handle) || String(prev.name).replace(/^@+/, "").toLowerCase() === String(prev.handle || "").replace(/^@+/, "").toLowerCase())) { prev.name = post.name; changed = true; }
          if (post.avatar && !prev.avatar) { prev.avatar = post.avatar; changed = true; }
          if (post.text && (!prev.text || /^RT @/i.test(prev.text))) { prev.text = post.text; changed = true; }
          const known = capturedUserByHandle(prev.handle || post.handle);
          if (known && !readAuthorNameOk(prev.name, prev.handle) && readAuthorNameOk(known.name, known.handle || prev.handle)) {
            prev.name = known.name;
            changed = true;
          }
          if (known && !prev.avatar && known.avatar) { prev.avatar = known.avatar; changed = true; }
          if (post.countsKnown) {
            const newer = !prev.countsKnown
              || Number(post.replies) !== Number(prev.replies)
              || Number(post.reposts) !== Number(prev.reposts)
              || Number(post.likes) !== Number(prev.likes);
            if (newer) {
              prev.countsKnown = true;
              prev.replies = post.replies;
              prev.reposts = post.reposts;
              prev.likes = post.likes;
              rememberReadCounts(post.id, {
                structured: true,
                matched: true,
                restId: post.id,
                replies: post.replies,
                reposts: post.reposts,
                likes: post.likes
              });
              changed = true;
            }
          }
          continue;
        }
        if (readItemAlreadyListed(post) || readItems.size >= MAX_ITEMS) continue;
        readItems.set(post.id, post);
        changed = true;
      }
    }
    return changed;
  }

  function scan() {
    scanQueued = false;
    let added = 0;
    let readAdded = 0;
    let mosaicAdded = 0;
    for (const article of tweetArticles()) {
      let data;
      try { data = extract(article); } catch { data = null; }
      if (data) {
        const prev = items.get(data.id);
        if (!prev) {
          if (items.size < MAX_ITEMS) {
            items.set(data.id, data);
            added++;
          }
        } else {
          // Fill in details that load lazily (poster, duration).
          let changed = false;
          for (const k of ["poster", "duration", "avatar", "caption", "captionParts", "datetime", "lang"]) {
            if (!prev[k] && data[k]) { prev[k] = data[k]; changed = true; }
          }
          if (!readAuthorNameOk(prev.name, prev.handle) && readAuthorNameOk(data.name, data.handle || prev.handle)) {
            prev.name = data.name;
            changed = true;
          }
          if (data.caption && String(data.caption).length > String(prev.caption || "").length) {
            prev.caption = data.caption;
            changed = true;
          }
          if (data.captionFull && String(data.captionFull).length > String(prev.captionFull || "").length) {
            prev.captionFull = data.captionFull;
            changed = true;
          }
          if (data.broadcastBadge && data.broadcastBadge !== prev.broadcastBadge) {
            prev.broadcastBadge = data.broadcastBadge;
            prev.live = data.broadcastBadge === "LIVE";
            changed = true;
          } else if (data.live && !prev.live) { prev.live = true; changed = true; }
          for (const k of ["likes", "views"]) {
            if ((data[k] || 0) > (prev[k] || 0)) { prev[k] = data[k]; changed = true; }
          }
          if (changed) featuredDirty = true;
          if (changed && renderedIds.has(data.id)) updateCard(prev);
        }
      }
      let read;
      try { read = (channelCaptureFailed || (channelReadHandle && !profileTimelineKinds(capturedTweetBodies).originals && !profileTimelineKinds(capturedTweetBodies).reposts)) ? null : extractRead(article); } catch { read = null; }
      if (!read) continue;
      if (channelReadHandle) {
        const mine = String(channelReadHandle).replace(/^@+/, "").toLowerCase();
        const author = String(read.handle || "").replace(/^@+/, "").toLowerCase();
        const reposter = String(read.repostedBy && read.repostedBy.handle || "").replace(/^@+/, "").toLowerCase();
        if (author !== mine && reposter !== mine) continue;
      }
      const prevRead = readItems.get(read.id);
      if (!prevRead) {
        if (readItems.size >= MAX_ITEMS) continue;
        readItems.set(read.id, read);
        readAdded++;
      } else {
        let changed = false;
        for (const k of ["avatar", "title", "datetime", "videoPoster", "duration", "lang"]) {
          if (!prevRead[k] && read[k]) { prevRead[k] = read[k]; changed = true; }
        }
        if (read.text && String(read.text).length > String(prevRead.text || "").length) {
          prevRead.text = read.text;
          if (read.parts) prevRead.parts = read.parts;
          prevRead.truncated = !!read.truncated;
          changed = true;
        } else if (!prevRead.text && read.text) {
          prevRead.text = read.text;
          changed = true;
        }
        if (read.photos && read.photos.length > ((prevRead.photos && prevRead.photos.length) || 0)) {
          prevRead.photos = read.photos;
          changed = true;
        }
        if (read.quote && (!prevRead.quote || (!prevRead.quote.text && read.quote.text) || (!prevRead.quote.name && read.quote.name) || (!prevRead.quote.avatar && read.quote.avatar) || (!(prevRead.quote.photos && prevRead.quote.photos.length) && read.quote.photos && read.quote.photos.length) || (!prevRead.quote.videoPoster && read.quote.videoPoster))) {
          prevRead.quote = read.quote;
          changed = true;
        }
        if (read.repostedBy && (!prevRead.repostedBy || (!prevRead.repostedBy.avatar && read.repostedBy.avatar) || (!readAuthorNameOk(prevRead.repostedBy.name, prevRead.repostedBy.handle) && readAuthorNameOk(read.repostedBy.name, read.repostedBy.handle)))) {
          prevRead.repostedBy = read.repostedBy;
          changed = true;
        }
        if ((!prevRead.parts || !prevRead.parts.length) && read.parts) { prevRead.parts = read.parts; changed = true; }
        if (read.truncated && !prevRead.truncated && String(prevRead.text || "").length <= String(read.text || "").length) {
          prevRead.truncated = true;
        }
        if (read.hasVideo && !prevRead.hasVideo) { prevRead.hasVideo = true; changed = true; }
        const actionLock = readActionState.get(read.id);
        const keptCounts = readCountById.get(read.id);
        if (keptCounts && keptCounts.known) {
          if (!prevRead.countsKnown) { prevRead.countsKnown = true; changed = true; }
          for (const k of ["likes", "replies", "reposts"]) {
            if (actionLock && (k === "likes" || k === "reposts") && actionLock[k] != null) continue;
            const nextCount = keptCounts[k];
            if (nextCount !== prevRead[k] && !readCountLooksConcatenated(prevRead[k], nextCount)) {
              prevRead[k] = Math.max(0, Number(nextCount) || 0);
              changed = true;
            }
          }
        }
        if (!readAuthorNameOk(prevRead.name, prevRead.handle) && readAuthorNameOk(read.name, read.handle)) {
          prevRead.name = read.name;
          changed = true;
        }
        if ((!prevRead.handle || prevRead.handle === "@") && read.handle) {
          prevRead.handle = read.handle;
          changed = true;
        }
        if (!(actionLock && actionLock.liked != null) && read.liked != null && !!read.liked !== !!prevRead.liked) { prevRead.liked = !!read.liked; changed = true; }
        if (!(actionLock && actionLock.reposted != null) && read.reposted != null && !!read.reposted !== !!prevRead.reposted) { prevRead.reposted = !!read.reposted; changed = true; }
        if (changed && viewMode === "read") readRendered.delete(read.id);
      }
      if (read.truncated || readTextLooksTruncated(read.text)) queueReadFullText(read.id);
      let cards = [];
      try { cards = mosaicCardsFromPost(read); } catch { cards = []; }
      for (const card of cards) {
        const mediaId = mosaicMediaId(card.image);
        const duplicate = mediaId && Array.from(mosaicItems.values()).some((prev) => mosaicMediaId(prev.image) === mediaId);
        const prevCard = mosaicItems.get(card.id);
        if (!prevCard && duplicate) continue;
        if (!prevCard) {
          if (mosaicItems.size >= MAX_ITEMS) continue;
          mosaicItems.set(card.id, card);
          mosaicAdded++;
        } else {
          let cardChanged = false;
          for (const k of ["avatar", "caption", "name", "handle", "timeText", "url", "datetime"]) {
            if (!prevCard[k] && card[k]) { prevCard[k] = card[k]; cardChanged = true; }
          }
          if (cardChanged && viewMode === "mosaic") mosaicRendered.delete(card.id);
        }
      }
    }
    if (mergeCapturedReadPosts()) readAdded++;
    if (seedWatchFromCaptures()) added++;
    if (viewMode === "mosaic" && seedMosaicFromReadItems()) mosaicAdded++;
    if (added || featuredDirty || readAdded || mosaicAdded || (viewMode === "read" && readRendered.size !== readItems.size) || (viewMode === "mosaic" && mosaicPane === "live" && mosaicRendered.size !== mosaicItems.size)) scheduleRender();
    scheduleStatsCommentsScan();
    if (mode === "theater") {
      refreshTheaterTarget();
      bindFullscreenPauseGuard(stageVideo());
      if (fullscreenGuard) applyFullscreenGuard();
      syncWatchActions();
      scheduleWatchFullLinkLookup();
      if (watchMeta && !watchMeta.isConnected) document.documentElement.append(watchMeta);
      syncWatchMetaFullscreen();
    }
    syncCardActions();
    syncAppCover(enabled && pageAllowed() && mode === "grid");
  }

  function watchVideoItemFromCapture(video) {
    if (!video || !video.id) return null;
    return {
      id: video.id,
      url: video.url,
      handle: video.handle || "",
      name: video.name || "",
      avatar: video.avatar || "",
      timeText: video.timeText || "",
      datetime: video.postedAt || video.datetime || "",
      caption: video.caption || "",
      captionFull: video.caption || "",
      poster: video.poster || "",
      duration: video.duration || "",
      likes: video.likes || 0,
      views: video.views || 0,
      live: false,
      broadcastBadge: "",
      lang: video.lang || ""
    };
  }

  function ingestWatchVideosFromCapture(body) {
    if (!body || typeof bookmarkVideosFromTimeline !== "function") return 0;
    if (typeof captureBodyLooksLikeBookmarks === "function" && captureBodyLooksLikeBookmarks(body)) return 0;
    if (xFolderView) return 0;
    let added = 0;
    let videos = [];
    try { videos = bookmarkVideosFromTimeline(body) || []; } catch { videos = []; }
    for (const video of videos) {
      const item = watchVideoItemFromCapture(video);
      if (!item || items.has(item.id) || items.size >= MAX_ITEMS) continue;
      items.set(item.id, item);
      added++;
    }
    if (added && typeof scheduleRender === "function") scheduleRender();
    return added;
  }

  function seedWatchFromCaptures() {
    if (typeof capturedTweetBodies === "undefined" || !Array.isArray(capturedTweetBodies)) return 0;
    let added = 0;
    for (const body of capturedTweetBodies) added += ingestWatchVideosFromCapture(body);
    return added;
  }

  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(scan, 250);
  }

  function resetCollection() {
    if (typeof homeRestoreHoldUntil !== "undefined" && Date.now() < homeRestoreHoldUntil) {
      mxdbg("reset skipped during home restore");
      return;
    }
    stopHarvest();
    items = new Map();
    renderedIds = new Set();
    readItems = new Map();
    readCountById.clear();
    readRendered = new Set();
    readMediaOpen.clear();
    readFullTextPending.clear();
    readFullTextDone.clear();
    readFullTextFailed.clear();
    readFullTextQueue.length = 0;
    mosaicItems = new Map();
    mosaicRendered = new Set();
    if (grid) grid.replaceChildren();
    if (readList) readList.replaceChildren();
    if (mosaicList) {
      mosaicList.replaceChildren();
      mosaicList.dataset.sig = "";
      mosaicList.dataset.ids = "";
      mosaicList.dataset.meta = "";
    }
    if (featured) { featured.replaceChildren(); featured.hidden = true; }
    featuredKey = "";
    featuredDirty = true;
    updateCount();
  }

  // ---------------------------------------------------------------- rendering
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (libraryOpen) renderLibrary();
      else if (viewMode === "read") renderReadList();
      else if (viewMode === "mosaic") renderMosaic();
      else renderGrid();
    });
  }

  function updateCount() {
    syncPlayButtons();
    if (libraryOpen) {
      const n = libraryLocalCount(collectLibraryItems({
        library: library,
        mosaicLibrary: mosaicLibrary,
        tags: libraryTags,
        sources: librarySources
      }));
      if (countBadge) countBadge.textContent = n === 1 ? "1 item" : n + " items";
      return;
    }
    if (xFolderView) {
      const n = filterWatchItemsByLength(xFolderVideos, watchLengthFilter).length;
      if (countBadge) countBadge.textContent = n === 1 ? "1 video" : n + " videos";
      if (emptyMsg) emptyMsg.hidden = n > 0;
      setEmptyCopy(n === 0 && watchLengthFilterOn() ? "length" : "bookmarks");
      return;
    }
    if (savedFilter) {
      const n = filterWatchItemsByLength(videosForFilter(library, savedFilter), watchLengthFilter).length;
      if (countBadge) countBadge.textContent = n === 1 ? "1 saved" : `${n} saved`;
      if (emptyMsg) emptyMsg.hidden = n > 0;
      setEmptyCopy(n === 0 && watchLengthFilterOn() ? "length" : "saved");
      return;
    }
    if (viewMode === "read") {
      const n = currentReadPosts().length;
      if (countBadge) countBadge.textContent = n === 1 ? "1 post" : n + " posts";
      if (emptyMsg) emptyMsg.hidden = n > 0;
      setEmptyCopy(n === 0 && filteredSearchActive() ? "filters" : "read");
      return;
    }
    if (viewMode === "mosaic") {
      const n = currentMosaicCards().length;
      if (countBadge) countBadge.textContent = n === 1 ? "1 image" : n + " images";
      if (emptyMsg) emptyMsg.hidden = n > 0;
      if (n > 0 && harvestPill) harvestPill.hidden = true;
      const mosaicKind = mosaicPane === "pinned" ? (mosaicCollection === "*" ? "mosaic-pinned" : "mosaic-collection") : "mosaic";
      setEmptyCopy(n === 0 && mosaicPane !== "pinned" && filteredSearchActive() ? "filters" : mosaicKind);
      return;
    }
    const visible = visibleWatchItems(Array.from(items.values())).length;
    if (countBadge) countBadge.textContent = `${visible} video${visible === 1 ? "" : "s"}`;
    if (emptyMsg) emptyMsg.hidden = visible > 0 || !!(channelLead && !channelLead.hidden);
    if (visible === 0 && watchLengthFilterOn()) setEmptyCopy("length");
    else if (visible === 0 && filteredSearchActive()) setEmptyCopy("filters");
    else if (visible === 0 && watchEmptyTimedOut) setEmptyCopy("none");
    else setEmptyCopy("live");
  }

  let featured, featuredKey = "", featuredDirty = true;

  // Picks the Most Popular (highest views, then likes; falls back to the first
  // video) and Most Recent (newest timestamp, different from Most Popular).
  function pickFeatured() {
    const all = visibleWatchItems(Array.from(items.values()));
    if (all.length < 2) return null;
    const score = (it) => (it.views || 0) > 0 ? it.views : (it.likes || 0);
    let popular = all[0];
    for (const it of all) if (score(it) > score(popular)) popular = it;
    const time = (it) => { const t = Date.parse(it.datetime || ""); return Number.isNaN(t) ? -Infinity : t; };
    let recent = null;
    for (const it of all) {
      if (it.id === popular.id) continue;
      if (!recent || time(it) > time(recent)) recent = it;
    }
    if (!recent) return null;
    return { popular, recent };
  }

  function updateFeatured() {
    if (!featured) return;
    const pick = pickFeatured();
    if (!pick) {
      featured.hidden = true;
      featured.replaceChildren();
      featuredKey = "";
      grid.querySelectorAll(".xvt-in-featured").forEach((c) => c.classList.remove("xvt-in-featured"));
      featuredDirty = false;
      return;
    }
    const sig = (it) => [it.id, it.poster, it.duration, it.avatar, it.caption, it.views, it.likes].join("|");
    const key = sig(pick.popular) + "##" + sig(pick.recent);
    if (key !== featuredKey) {
      featuredKey = key;
      featured.replaceChildren(
        buildCard(pick.popular, "MOST POPULAR"),
        buildCard(pick.recent, "MOST RECENT")
      );
    }
    featured.hidden = false;
    const ids = new Set([pick.popular.id, pick.recent.id]);
    for (const c of grid.querySelectorAll(".xvt-card")) {
      c.classList.toggle("xvt-in-featured", ids.has(c.dataset.xvtId));
    }
    featuredDirty = false;
  }

  function renderGrid() {
    if (!grid) return;
    if (viewMode === "read") { renderReadList(); return; }
    if (viewMode === "mosaic") { renderMosaic(); return; }
    if (readList) readList.hidden = true;
    if (mosaicList) mosaicList.hidden = true;
    if (mosaicBar) mosaicBar.hidden = true;
    grid.hidden = false;
    if (xFolderView) { renderXFolderGrid(); maybeAutoTranslate(); return; }
    if (savedFilter) { renderSavedView(); maybeAutoTranslate(); return; }
    const loaded = visibleFeedItems(Array.from(items.values()));
    const visible = visibleWatchItems(loaded);
    setEmptyCopy(visible.length === 0 && watchLengthFilterOn()
      ? "length"
      : (filteredSearchActive() && loaded.length === 0 ? "filters" : (visible.length === 0 && watchEmptyTimedOut ? "none" : "live")));
    const visibleIds = new Set(visible.map((item) => item.id));
    if (liveTimeFilterOn() || watchLengthFilterOn()) {
      for (const card of Array.from(grid.querySelectorAll(".xvt-card"))) {
        if (!visibleIds.has(card.dataset.xvtId)) card.remove();
      }
      renderedIds = new Set(Array.from(renderedIds).filter((id) => visibleIds.has(id)));
    }
    for (const item of visible) {
      if (renderedIds.has(item.id)) continue;
      grid.append(buildCard(item));
      renderedIds.add(item.id);
    }
    updateCount();
    paintChannelLead();
    placeLeadVideos();
    if (channelLead && !channelLead.hidden) {
      if (featured) {
        featured.hidden = true;
        featured.replaceChildren();
        featuredKey = "";
      }
    } else if (featuredDirty) updateFeatured();
    maybeAutoTranslate();
  }

  function videoToReadPost(video) {
    if (!video) return null;
    return snapshotReadPost({
      id: video.id,
      url: video.url,
      handle: video.handle,
      name: video.name,
      avatar: video.avatar,
      timeText: video.timeText,
      text: video.caption || "",
      datetime: video.datetime || "",
      photos: [],
      hasVideo: !!video.duration || !!video.poster,
      videoPoster: video.poster || "",
      duration: video.duration || "",
      likes: video.likes || 0
    });
  }

  function currentReadPosts() {
    if (xFolderView) return mosaicReadPosts((xFolderVideos || []).map(videoToReadPost).filter(Boolean), readFocusPost);
    if (savedFilter) return mosaicReadPosts(videosForFilter(library, savedFilter).map(videoToReadPost).filter(Boolean), readFocusPost);
    const posts = visibleFeedItems(Array.from(readItems.values()));
    const ordered = channelReadHandle && typeof sortReadPostsByTime === "function" ? sortReadPostsByTime(posts) : posts;
    return mosaicReadPosts(ordered, readFocusPost);
  }

  function fillReadText(container, post, parts) {
    if (!container) return;
    const text = preservePostText(post && post.text || "");
    const list = Array.isArray(parts) && parts.length ? parts : linkifyPlain(text);
    fillRichText(container, list);
    container.style.whiteSpace = "pre-wrap";
  }

  function buildReadMedia(post) {
    const counts = mediaCounts(post);
    if (!counts.photos && !counts.videos) return null;
    const open = readMediaOpen.has(post.id);
    const wrap = el("div", { class: "xvt-read-media" + (open ? " xvt-read-media-open" : "") });
    const toggle = el("button", {
      class: "xvt-read-media-toggle", type: "button",
      text: mediaToggleLabel(counts, open),
      "aria-expanded": open ? "true" : "false"
    });
    toggle.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (readMediaOpen.has(post.id)) readMediaOpen.delete(post.id);
      else readMediaOpen.add(post.id);
      readRendered.delete(post.id);
      renderReadList(true);
    });
    wrap.append(toggle);
    if (!open) return wrap;
    const gallery = el("div", { class: "xvt-read-gallery" });
    for (const src of readGalleryPhotos(post)) {
      gallery.append(el("img", {
        class: "xvt-read-photo", src: src, alt: "", loading: "lazy", referrerpolicy: "no-referrer"
      }));
    }
    if (post.hasVideo) {
      const videoBox = el("div", { class: "xvt-read-video" });
      if (post.videoPoster) {
        videoBox.append(el("img", {
          class: "xvt-read-photo", src: post.videoPoster, alt: "", loading: "lazy", referrerpolicy: "no-referrer"
        }));
      }
      const play = el("button", {
        class: "xvt-btn xvt-read-play", type: "button",
        text: post.duration ? "Play video · " + post.duration : "Play video"
      });
      play.addEventListener("click", (e) => {
        e.preventDefault();
        const item = items.get(post.id) || readSaveSnapshot(post);
        if (item) openTheater(item);
      });
      videoBox.append(play);
      gallery.append(videoBox);
    }
    wrap.append(gallery);
    return wrap;
  }

  function buildQuoteCard(quote) {
    if (!quote) return null;
    const card = el("blockquote", { class: "xvt-read-quote" });
    const who = [quote.name, quote.handle].filter(Boolean).join(" ");
    const authorRow = el("div", { class: "xvt-read-quote-author" });
    if (quote.avatar) {
      const face = el("img", { class: "xvt-read-quote-avatar", alt: "", referrerpolicy: "no-referrer" });
      face.src = quote.avatar;
      authorRow.append(face);
    }
    if (who) authorRow.append(el("span", { text: who }));
    if (who || quote.avatar) card.append(authorRow);
    if (quote.text) {
      const body = el("div", { class: "xvt-read-quote-text" });
      fillReadText(body, { text: quote.text }, null);
      card.append(body);
    }
    const thumb = (quote.photos && quote.photos[0]) || quote.videoPoster || "";
    if (thumb) {
      card.append(el("img", {
        class: "xvt-read-quote-thumb", src: thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer"
      }));
    }
    const counts = mediaCounts(quote);
    if (!thumb && (counts.photos || counts.videos)) {
      card.append(el("div", {
        class: "xvt-read-quote-media",
        text: mediaToggleLabel(counts, false).replace(/^Show /, "") + " in quoted post"
      }));
    }
    return card;
  }

  function readClickIsInteractive(target) {
    if (!target || !target.closest) return false;
    return !!target.closest("a, button, input, textarea, select, label, .xvt-text-link, .xvt-read-media, .xvt-read-photo, .xvt-read-open, .xvt-read-action");
  }

  function readHasTextSelection() {
    try {
      const sel = window.getSelection && window.getSelection();
      return !!(sel && String(sel).trim());
    } catch {
      return false;
    }
  }

  function readArticleRenderKey(post) {
    const snap = post || {};
    return [
      snap.id, snap.name, snap.handle, snap.avatar, snap.timeText, snap.text, snap.title,
      snap.likes, snap.replies, snap.reposts, snap.countsKnown === false ? "0" : "1", snap.liked ? "1" : "0", snap.reposted ? "1" : "0",
      snap.quote && (snap.quote.text || snap.quote.name || snap.quote.avatar) || "",
      snap.repostedBy && (snap.repostedBy.name || snap.repostedBy.handle || snap.repostedBy.avatar) || "",
      readMediaOpen.has(snap.id) ? "1" : "0"
    ].join("|");
  }

  function buildReadArticle(post, threadIndex, threadSize, opts) {
    const detail = !!(opts && opts.detail);
    const article = el("article", {
      class: "xvt-read-article" + (threadSize > 1 ? " xvt-read-thread-item" : "") + (readFocusId && post.id === readFocusId ? " xvt-read-focus" : "") + (detail ? " xvt-read-detail-post" : " xvt-read-clickable"),
      "data-xvt-read-id": post.id
    });
    const avatar = el("img", { class: "xvt-read-avatar", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    if (post.avatar) avatar.src = post.avatar;
    else avatar.hidden = true;
    const name = el("div", { class: "xvt-read-name", text: post.name || post.handle || "Post" });
    const metaBits = [post.handle, post.timeText].filter(Boolean).join(" · ");
    const meta = el("div", { class: "xvt-read-meta", text: metaBits });
    const head = el("header", { class: "xvt-read-head" }, [avatar, el("div", { class: "xvt-read-who" }, [name, meta])]);
    article.append(head);
    if (post.repostedBy && (post.repostedBy.name || post.repostedBy.handle || post.repostedBy.avatar)) {
      const repostHead = el("div", { class: "xvt-read-repost-head" });
      if (post.repostedBy.avatar) {
        const face = el("img", { class: "xvt-read-repost-avatar", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
        face.src = post.repostedBy.avatar;
        repostHead.append(face);
      }
      const who = post.repostedBy.name || post.repostedBy.handle || "";
      const handleBit = post.repostedBy.name && post.repostedBy.handle ? " " + post.repostedBy.handle : "";
      repostHead.append(el("span", { text: (who + handleBit + " reposted").trim() }));
      article.insertBefore(repostHead, head);
    }
    if (threadSize > 1) {
      article.append(el("div", { class: "xvt-read-thread-kicker", text: "Thread · " + (threadIndex + 1) + " of " + threadSize }));
    }
    if (post.longform && post.title) {
      article.append(el("h2", { class: "xvt-read-title", text: post.title }));
    }
    if (post.text) {
      const body = el("div", { class: "xvt-read-body" });
      fillReadText(body, post, post.parts);
      article.append(body);
    }
    const quote = buildQuoteCard(post.quote);
    if (quote) article.append(quote);
    const media = buildReadMedia(post);
    if (media) article.append(media);

    const metrics = el("div", { class: "xvt-read-metrics", text: readMetricLine(post) });
    const open = el("a", {
      class: "xvt-read-open", href: post.url || ("https://x.com/i/status/" + post.id),
      target: "_blank", rel: "noopener noreferrer", text: "Open on X"
    });
    bindOpenOnXLink(open, post.url || ("https://x.com/i/status/" + post.id));
    const saveItem = readSaveSnapshot(post);
    const saveBtn = el("button", {
      class: "xvt-read-action xvt-card-save", type: "button", text: "Save",
      title: "Save to a category", "aria-label": "Save to a category"
    });
    saveBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (saveItem) openSaveMenu(saveBtn, saveItem);
    });
    const markPlan = bookmarkControlPlan(bookmarkFlagsFor(post.id, null));
    const markBtn = el("button", {
      class: "xvt-read-action xvt-card-xbookmark", type: "button", text: markPlan.bookmarked ? "Bookmarked" : "Bookmark",
      title: "Bookmark on X", "aria-label": "Bookmark on X"
    });
    markBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (saveItem) bookmarkItem(saveItem, markBtn);
    });
    const repliesBtn = el("button", {
      class: "xvt-read-action xvt-read-replies-btn", type: "button",
      text: "View replies", title: "View replies", "aria-label": "View replies"
    });
    repliesBtn.addEventListener("pointerdown", () => {
      const wrap = mosaicGridWrap();
      if (!readDetailId && wrap) {
        readListScroll = wrap.scrollTop;
        readListScrollSaved = true;
      }
    });
    repliesBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (readArticleClickOpensDetail({ fromRepliesButton: true })) openReadDetail(post);
    });
    const likeBtn = el("button", {
      class: "xvt-read-action xvt-read-like", type: "button",
      text: "Like", title: "Like", "aria-label": "Like", "aria-pressed": "false"
    });
    likeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plan = readCardActionClickPlan("like");
      if (plan.stopCardOpen) toggleReadLike(post, likeBtn);
    });
    const repostBtn = el("button", {
      class: "xvt-read-action xvt-read-repost", type: "button",
      text: "Repost", title: "Repost", "aria-label": "Repost", "aria-pressed": "false"
    });
    repostBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plan = readCardActionClickPlan("repost");
      if (plan.stopCardOpen) toggleReadRepost(post, repostBtn);
    });
    const replyBtn = el("button", {
      class: "xvt-read-action xvt-read-reply-btn", type: "button",
      text: "Reply", title: "Reply", "aria-label": "Reply"
    });
    replyBtn.addEventListener("pointerdown", () => {
      const wrap = mosaicGridWrap();
      if (!readDetailId && wrap) {
        readListScroll = wrap.scrollTop;
        readListScrollSaved = true;
      }
    });
    replyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plan = readCardActionClickPlan("reply");
      if (detail) {
        focusReadReplyComposer();
        return;
      }
      if (plan.openDetail) openReadDetail(post, { focusReply: plan.focusComposer });
    });
    const footKids = detail
      ? [metrics, likeBtn, repostBtn, replyBtn, open, saveBtn, markBtn]
      : [metrics, likeBtn, repostBtn, replyBtn, repliesBtn, open, saveBtn, markBtn];
    footKids.push(...pluginSurfaceButtons("read-card", pluginReadCardPayload(post), "xvt-read-action"));
    const foot = el("footer", { class: "xvt-read-foot" }, footKids);
    article.append(foot);
    if (!detail) {
      article.addEventListener("pointerdown", () => {
        const wrap = mosaicGridWrap();
        if (!readDetailId && wrap) {
          readListScroll = wrap.scrollTop;
          readListScrollSaved = true;
        }
      });
      article.addEventListener("click", (e) => {
        if (!readArticleClickOpensDetail({
          selecting: readHasTextSelection(),
          interactive: readClickIsInteractive(e.target)
        })) return;
        openReadDetail(post);
      });
    }
    return article;
  }

  function renderReadList(force) {
    if (!readList) return;
    if (readDetailId) {
      renderReadDetail(force);
      return;
    }
    if (grid) grid.hidden = true;
    if (mosaicList) mosaicList.hidden = true;
    if (mosaicBar) mosaicBar.hidden = true;
    if (readDetail) readDetail.hidden = true;
    if (featured) featured.hidden = true;
    if (channelLead) channelLead.hidden = true;
    readList.hidden = false;
    if (channelReadHandle && channelCaptureFailed) {
      if (emptyMsg) emptyMsg.hidden = true;
      readList.replaceChildren(el("div", { class: "xvt-read-empty" }, [
        el("div", { class: "xvt-empty-title", text: "Couldn't load your posts" }),
        el("div", { class: "xvt-empty-sub", text: "Open on X to see this channel." }),
        el("a", {
          class: "xvt-read-open",
          href: "https://x.com/" + String(channelReadHandle).replace(/^@+/, ""),
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Open on X"
        })
      ]));
      return;
    }
    const posts = currentReadPosts();
    const groups = groupReadThreads(posts);
    const ids = posts.map((p) => p.id).join(",");
    const openKey = Array.from(readMediaOpen).sort().join(",");
    const sig = ids + "##" + openKey + "##" + (savedFilter || "") + "##" + (xFolderView || "") + "##" + (readFocusId || "");
    if (!force && readList.dataset.sig === sig && readRendered.size === posts.length) {
      updateCount();
      applyViewChrome();
      applyReadFocus();
      return;
    }
    readList.dataset.sig = sig;
    const sameIds = readList.dataset.ids === ids && readList.childElementCount > 0;
    readList.dataset.ids = ids;
    if (!sameIds) readList.replaceChildren();
    readRendered = new Set();
    let groupIndex = 0;
    for (const group of groups) {
      let section = sameIds ? readList.children[groupIndex] : null;
      if (!section) {
        section = el("section", {
          class: "xvt-read-group" + (group.kind === "thread" ? " xvt-read-thread" : "") + (group.kind === "longform" ? " xvt-read-longform" : "")
        });
        readList.append(section);
      }
      group.posts.forEach((post, index) => {
        const current = section.querySelector(':scope > .xvt-read-article[data-xvt-read-id="' + post.id + '"]');
        const key = readArticleRenderKey(post);
        if (current && current.dataset.xvtReadKey === key) {
          readRendered.add(post.id);
          return;
        }
        const article = buildReadArticle(applyReadActionOverride(post), index, group.posts.length);
        article.dataset.xvtReadKey = key;
        if (current) current.replaceWith(article);
        else section.append(article);
        readRendered.add(post.id);
      });
      groupIndex++;
    }
    updateCount();
    applyViewChrome();
    syncReadActions();
    applyReadFocus();
  }

  function currentReadDetailPost() {
    if (readDetailPost && readDetailPost.id === readDetailId) return readDetailPost;
    const live = readItems.get(readDetailId);
    if (live) return snapshotReadPost(live) || live;
    if (readFocusPost && readFocusPost.id === readDetailId) return readFocusPost;
    return currentReadPosts().find((post) => post && post.id === readDetailId) || null;
  }

  function buildReadReply(reply) {
    const row = snapshotReadReply(reply);
    if (!row) return null;
    const item = el("article", { class: "xvt-read-reply", "data-xvt-reply-id": row.id });
    const avatar = el("img", { class: "xvt-read-avatar", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    if (row.avatar) avatar.src = row.avatar;
    else avatar.hidden = true;
    const name = el("div", { class: "xvt-read-name", text: row.name || row.handle || "Reply" });
    const meta = el("div", { class: "xvt-read-meta", text: [row.handle, row.timeText].filter(Boolean).join(" · ") });
    item.append(el("header", { class: "xvt-read-head" }, [avatar, el("div", { class: "xvt-read-who" }, [name, meta])]));
    if (row.text) item.append(el("div", { class: "xvt-read-reply-text", text: row.text }));
    const bits = [];
    if (row.replies) bits.push(countNoun(row.replies, "reply"));
    if (row.likes) bits.push(countNoun(row.likes, "like"));
    const open = el("a", {
      class: "xvt-read-open", href: row.url, target: "_blank", rel: "noopener noreferrer", text: "Open on X"
    });
    bindOpenOnXLink(open, row.url);
    item.append(el("footer", { class: "xvt-read-foot" }, [
      bits.length ? el("div", { class: "xvt-read-metrics", text: bits.join(" · ") }) : null,
      open
    ]));
    return item;
  }

  function renderReadReplies() {
    const wrap = el("section", { class: "xvt-read-replies", "aria-label": "Replies" });
    const count = readReplies.length;
    wrap.append(el("h3", { class: "xvt-read-replies-title", text: count ? "Replies (" + count + ")" : "Replies" }));
    if (readRepliesLoading && !count) {
      const copy = readRepliesCopy("loading");
      wrap.append(el("div", { class: "xvt-read-replies-status", text: copy.title }));
      wrap.append(el("div", { class: "xvt-read-replies-sub", text: copy.sub }));
      return wrap;
    }
    if (readRepliesError && !count) {
      const copy = readRepliesCopy("error");
      wrap.append(el("div", { class: "xvt-read-replies-status", text: copy.title }));
      wrap.append(el("div", { class: "xvt-read-replies-sub", text: copy.sub }));
      const post = currentReadDetailPost();
      const url = post && (post.url || ("https://x.com/i/status/" + post.id));
      if (url) {
        const open = el("a", {
          class: "xvt-read-open", href: url, target: "_blank", rel: "noopener noreferrer", text: "Open on X"
        });
        bindOpenOnXLink(open, url);
        wrap.append(open);
      }
      return wrap;
    }
    if (!count) {
      const copy = readRepliesCopy("empty");
      wrap.append(el("div", { class: "xvt-read-replies-status", text: copy.title }));
      wrap.append(el("div", { class: "xvt-read-replies-sub", text: copy.sub }));
      return wrap;
    }
    for (const reply of readReplies) {
      const node = buildReadReply(reply);
      if (node) wrap.append(node);
    }
    if (readRepliesCursor) {
      const more = el("button", {
        class: "xvt-btn xvt-read-replies-more", type: "button",
        text: readRepliesLoading ? "Loading replies…" : "Load more",
        title: "Load more replies"
      });
      more.disabled = !!readRepliesLoading;
      more.addEventListener("click", (e) => {
        e.preventDefault();
        loadReadReplies(false);
      });
      wrap.append(more);
    }
    return wrap;
  }

  function renderReadDetail(force) {
    if (!readDetail) return;
    if (grid) grid.hidden = true;
    if (readList) readList.hidden = true;
    if (mosaicList) mosaicList.hidden = true;
    if (mosaicBar) mosaicBar.hidden = true;
    if (featured) featured.hidden = true;
    if (channelLead) channelLead.hidden = true;
    if (emptyMsg) emptyMsg.hidden = true;
    readDetail.hidden = false;
    const post = applyReadActionOverride(currentReadDetailPost());
    if (!post) {
      readDetail.replaceChildren(el("div", { class: "xvt-read-replies-status", text: "This post isn't available in Read right now." }));
      applyViewChrome();
      return;
    }
    readDetailPost = snapshotReadPost(post) || post;
    const nav = currentReadDetailNav();
    const sig = [
      readDetailPost.id,
      Array.from(readMediaOpen).sort().join(","),
      readReplies.map((row) => row.id).join(","),
      readRepliesLoading ? "1" : "0",
      readRepliesError || "",
      readRepliesCursor || "",
      nav.label,
      nav.canPrev ? "1" : "0",
      nav.canNext ? "1" : "0"
    ].join("##");
    if (!force && readDetail.dataset.sig === sig) {
      applyViewChrome();
      syncReadActions();
      if (readReplyFocusPending) focusReadReplyComposer();
      return;
    }
    captureReadReplyDraft();
    readDetail.dataset.sig = sig;
    readDetail.replaceChildren();
    readDetail.append(buildReadArticle(readDetailPost, 0, 1, { detail: true }));
    const footPager = buildReadDetailPager();
    if (footPager) readDetail.append(footPager);
    readDetail.append(buildReadReplyComposer());
    readDetail.append(renderReadReplies());
    applyViewChrome();
    syncReadActions();
    syncReadDetailNav();
    if (readReplyFocusPending) focusReadReplyComposer();
  }

  function currentReadDetailNav() {
    return readDetailNavPlan(currentReadPosts(), readDetailId);
  }

  function readDetailModalOpen() {
    return !!(
      mosaicLightbox ||
      mosaicPinMenu ||
      helpOpen ||
      (saveMenu && !saveMenu.hidden) ||
      (folderMenu && !folderMenu.hidden) ||
      (folderPicker && !folderPicker.hidden)
    );
  }

  function goReadDetailNav(step) {
    const plan = currentReadDetailNav();
    const id = Number(step) < 0 ? plan.prevId : plan.nextId;
    if (!id) return false;
    const post = currentReadPosts().find((row) => row && String(row.id) === id);
    if (!post) return false;
    openReadDetail(post);
    return true;
  }

  function syncReadDetailNav() {
    const plan = currentReadDetailNav();
    const show = !!(readDetailId && plan.inList);
    if (readPager) readPager.hidden = !show;
    if (readPrevBtn) {
      readPrevBtn.disabled = !plan.canPrev;
      readPrevBtn.setAttribute("aria-disabled", plan.canPrev ? "false" : "true");
    }
    if (readNextBtn) {
      readNextBtn.disabled = !plan.canNext;
      readNextBtn.setAttribute("aria-disabled", plan.canNext ? "false" : "true");
    }
    if (readNavPos) readNavPos.textContent = show ? plan.label : "";
    if (readDetail) {
      for (const btn of readDetail.querySelectorAll(".xvt-read-prev-btn")) {
        btn.disabled = !plan.canPrev;
        btn.setAttribute("aria-disabled", plan.canPrev ? "false" : "true");
      }
      for (const btn of readDetail.querySelectorAll(".xvt-read-next-btn")) {
        btn.disabled = !plan.canNext;
        btn.setAttribute("aria-disabled", plan.canNext ? "false" : "true");
      }
      for (const pos of readDetail.querySelectorAll(".xvt-read-nav-pos")) {
        pos.textContent = show ? plan.label : "";
      }
    }
  }

  function buildReadDetailPager() {
    const plan = currentReadDetailNav();
    if (!plan.inList) return null;
    const prev = el("button", {
      class: "xvt-read-nav-btn xvt-read-prev-btn", type: "button", text: "Previous",
      title: "Previous post", "aria-label": "Previous post"
    });
    const next = el("button", {
      class: "xvt-read-nav-btn xvt-read-next-btn", type: "button", text: "Next",
      title: "Next post", "aria-label": "Next post"
    });
    prev.disabled = !plan.canPrev;
    next.disabled = !plan.canNext;
    prev.addEventListener("click", (e) => {
      e.preventDefault();
      goReadDetailNav(-1);
    });
    next.addEventListener("click", (e) => {
      e.preventDefault();
      goReadDetailNav(1);
    });
    return el("div", { class: "xvt-read-detail-pager", "aria-label": "Read article navigation" }, [
      prev,
      el("div", { class: "xvt-read-nav-pos", text: plan.label }),
      next
    ]);
  }

  function mergeReadReplies(existing, incoming) {
    const out = [];
    const seen = new Set();
    for (const row of [].concat(existing || [], incoming || [])) {
      const snap = snapshotReadReply(row);
      if (!snap || seen.has(snap.id)) continue;
      seen.add(snap.id);
      out.push(snap);
    }
    return out;
  }

  function capturedTweetDetail(id) {
    const key = String(id || "");
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      if (readFocalFromTweetDetail(capturedTweetBodies[i], key) || readRepliesFromTweetDetail(capturedTweetBodies[i], key).replies.length) return capturedTweetBodies[i];
    }
    return null;
  }

  function requestTweetDetailCapture(id, url) {
    const key = String(id || "");
    if (!/^\d{1,30}$/.test(key) || capturedTweetDetail(key)) return;
    if (String(currentStatusId() || "") === key) return;
    let frame = document.getElementById("xvt-status-capture");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.id = "xvt-status-capture";
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0;left:0;bottom:0";
      document.documentElement.append(frame);
    }
    if (frame.dataset.id === key) return;
    frame.dataset.id = key;
    frame.src = url || ("https://x.com/i/status/" + key);
  }

  async function waitForTweetDetail(id, token) {
    requestTweetDetailCapture(id, readDetailPost && readDetailPost.url);
    for (let i = 0; i < 16; i++) {
      drainGraphqlCaptures();
      if (token !== readRepliesToken) return false;
      if (capturedTweetDetail(id)) return true;
      await waitMs(400);
    }
    return !!capturedTweetDetail(id);
  }

  function signedInDisplayName(handle) {
    const want = String(handle || "").replace(/^@+/, "").trim().toLowerCase();
    const switcherText = (() => {
      const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
      return switcher ? String(switcher.textContent || "").replace(/\s+/g, " ").trim() : "";
    })();
    const switcherHandle = (switcherText.match(/@([A-Za-z0-9_]{1,15})/) || [])[1] || "";
    const mine = String((typeof detectMyHandle === "function" && detectMyHandle()) || switcherHandle || (typeof storedMyHandle === "function" && storedMyHandle()) || "").replace(/^@+/, "").trim().toLowerCase();
    if (!want || !mine || want !== mine) return "";
    const known = capturedUserByHandle(mine);
    if (known && readAuthorNameOk(known.name, known.handle || mine)) return known.name;
    try {
      const cached = localStorage.getItem("xvt:displayName:" + mine);
      if (readAuthorNameOk(cached, mine)) return cached;
    } catch { /* ignore */ }
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    const text = switcher ? String(switcher.textContent || "").replace(/\s+/g, " ").trim() : "";
    const name = text.replace(/@([A-Za-z0-9_]{1,15}).*$/, "").trim();
    if (readAuthorNameOk(name, mine)) return name;
    const fromState = signedInNameFromInitialState(mine);
    return readAuthorNameOk(fromState, mine) ? fromState : "";
  }

  function signedInNameFromInitialState(handle) {
    const want = String(handle || "").replace(/^@+/, "").trim().toLowerCase();
    if (!want) return "";
    const blobs = [];
    try {
      if (window.__INITIAL_STATE__) blobs.push(JSON.stringify(window.__INITIAL_STATE__));
    } catch { /* ignore */ }
    const scripts = document.querySelectorAll("script");
    for (const script of scripts) {
      const text = String(script.textContent || "");
      if (text.indexOf(want) !== -1 && text.indexOf("screen_name") !== -1) blobs.push(text);
      if (blobs.length > 4) break;
    }
    for (const blob of blobs) {
      const pattern = new RegExp("\"screen_name\"\\s*:\\s*\"" + want + "\"[\\s\\S]{0,180}\"name\"\\s*:\\s*\"([^\"]+)\"|\"name\"\\s*:\\s*\"([^\"]+)\"[\\s\\S]{0,180}\"screen_name\"\\s*:\\s*\"" + want + "\"", "i");
      const match = blob.match(pattern);
      const name = match && (match[1] || match[2]) || "";
      if (readAuthorNameOk(name, want)) return name;
    }
    return "";
  }

  function applyCapturedReadAuthor(post) {
    if (!post) return post;
    const known = capturedUserByHandle(post.handle);
    if (known && !readAuthorNameOk(post.name, post.handle) && readAuthorNameOk(known.name, known.handle || post.handle)) post.name = known.name;
    if (known && !post.avatar && known.avatar) post.avatar = known.avatar;
    const bits = capturedPostBits(post.id);
    if (bits && bits.name && readAuthorNameOk(bits.name, bits.handle || post.handle)) post.name = bits.name;
    if (bits && bits.avatar && !post.avatar) post.avatar = bits.avatar;
    const mine = signedInDisplayName(post.handle);
    if (mine && !readAuthorNameOk(post.name, post.handle)) post.name = mine;
    return post;
  }

  async function loadReadReplies(reset) {
    const id = readDetailId;
    if (!id) return;
    const token = ++readRepliesToken;
    if (reset) {
      readReplies = [];
      readRepliesCursor = "";
      readRepliesError = "";
    }
    readRepliesLoading = true;
    renderReadDetail(true);
    const plan = statsCommentTweetDetailPlan(id);
    if (plan && readRepliesCursor) plan.cursor = readRepliesCursor;
    let parsed = { replies: [], cursor: "" };
    let failed = false;
    drainGraphqlCaptures();
    if (token !== readRepliesToken) return;
    let knownReplies = readDetailPost && readDetailPost.countsKnown ? Number(readDetailPost.replies) : null;
    if (knownReplies !== 0) {
      for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
        const counted = readFocalReplyCount(capturedTweetBodies[i], id);
        if (counted != null) { knownReplies = counted; break; }
      }
    }
    if (knownReplies === 0) {
      readRepliesLoading = false;
      renderReadDetail(true);
    } else if (!capturedTweetDetail(id)) {
      await waitForTweetDetail(id, token);
    }
    if (token !== readRepliesToken) return;
    if (readDetailPost) applyCapturedReadAuthor(readDetailPost);
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      const counted = readFocalReplyCount(capturedTweetBodies[i], id);
      if (counted === 0) {
        parsed = { replies: [], cursor: "" };
        break;
      }
      const next = readRepliesFromTweetDetail(capturedTweetBodies[i], id);
      if (next.replies.length) {
        parsed = next;
        failed = false;
        break;
      }
      const focal = readFocalFromTweetDetail(capturedTweetBodies[i], id);
      if (focal && focal.text) {
        readFullTextDone.add(id);
        applyReadFullText(id, focal.text, focal.parts);
      }
    }
    if (!parsed.replies.length) failed = false;
    if (token !== readRepliesToken) return;
    readReplies = mergeReadReplies(reset ? [] : readReplies, parsed.replies);
    readRepliesCursor = parsed.cursor && parsed.cursor !== readRepliesCursor ? parsed.cursor : "";
    readRepliesError = failed && !readReplies.length ? "error" : "";
    readRepliesLoading = false;
    renderReadDetail(true);
    if (readReplyFocusPending) {
      focusReadReplyComposer();
      requestAnimationFrame(() => {
        focusReadReplyComposer();
        readReplyFocusPending = false;
      });
    }
  }

  function openReadDetail(post, opts) {
    const snap = snapshotReadPost(post) || post;
    if (!snap || !snap.id) return;
    if (opts && opts.focusReply) readReplyFocusPending = true;
    if (readDetailId && readDetailId !== snap.id) {
      readReplyDraft = "";
      readReplyStatus = "";
      readReplyStatusWarn = false;
    }
    const wrap = mosaicGridWrap();
    if (!readDetailId && wrap && !readListScrollSaved) {
      readListScroll = wrap.scrollTop;
      readListScrollSaved = true;
    }
    readDetailId = snap.id;
    if (post && post.parts) snap.parts = post.parts;
    if (post && post.truncated) snap.truncated = true;
    readDetailPost = snap;
    readFocusId = snap.id;
    if (viewMode !== "read") setViewMode("read", true, { keepReturn: !!mosaicReturn });
    else renderReadDetail(true);
    if (wrap) wrap.scrollTop = 0;
    applyCapturedReadAuthor(readDetailPost);
    requestTweetDetailCapture(snap.id, snap.url);
    loadReadReplies(true);
    if (snap.truncated || readTextLooksTruncated(snap.text)) hydrateReadPostText(snap.id, true);
  }

  function backToReadList() {
    if (libraryReturn) {
      libraryReturn = false;
      clearReadDetail();
      openLibrary();
      return;
    }
    const saved = readDetailBackState(readListScroll);
    readDetailId = "";
    readDetailPost = null;
    readReplies = [];
    readRepliesCursor = "";
    readRepliesLoading = false;
    readRepliesError = "";
    readRepliesToken++;
    readReplyDraft = "";
    readReplyStatus = "";
    readReplyStatusWarn = false;
    readReplyFocusPending = false;
    if (readDetail) {
      readDetail.hidden = true;
      readDetail.replaceChildren();
      readDetail.dataset.sig = "";
    }
    readListScrollSaved = false;
    renderReadList(true);
    const wrap = mosaicGridWrap();
    if (wrap) {
      wrap.scrollTop = saved.scrollTop;
      requestAnimationFrame(() => { wrap.scrollTop = saved.scrollTop; });
    }
  }

  function clearReadDetail() {
    readDetailId = "";
    readDetailPost = null;
    readReplies = [];
    readRepliesCursor = "";
    readRepliesLoading = false;
    readRepliesError = "";
    readRepliesToken++;
    readReplyDraft = "";
    readReplyStatus = "";
    readReplyStatusWarn = false;
    readReplyFocusPending = false;
    if (readDetail) {
      readDetail.hidden = true;
      readDetail.replaceChildren();
    }
    if (readBackBar) readBackBar.hidden = true;
    if (readPager) readPager.hidden = true;
  }

  function currentMosaicCards() {
    if (mosaicPane === "pinned") return mosaicPinsForFilter(mosaicLibrary, mosaicCollection);
    return visibleFeedItems(Array.from(mosaicItems.values()));
  }

  function setMosaicPane(next) {
    mosaicPane = next === "pinned" ? "pinned" : "live";
    if (mosaicPane === "live") mosaicCollection = "*";
    mosaicRendered = new Set();
    if (mosaicList) mosaicList.dataset.sig = "";
    renderMosaic(true);
  }

  function setMosaicCollection(id) {
    mosaicPane = "pinned";
    mosaicCollection = id || "*";
    mosaicRendered = new Set();
    if (mosaicList) mosaicList.dataset.sig = "";
    renderMosaic(true);
  }

  function persistMosaicLibrary(next) {
    mosaicLibrary = normalizeMosaicLibrary(next);
    try { chrome.storage.local.set({ [MOSAIC_STORE]: mosaicLibrary }); } catch { /* ignore */ }
    try { localStorage.setItem(MOSAIC_STORE, JSON.stringify(mosaicLibrary)); } catch { /* ignore */ }
    if (viewMode === "mosaic") renderMosaic(true);
    else syncMosaicBar();
    if (libraryOpen) renderLibrary(true);
  }

  function applyMosaicLibrary(raw) {
    mosaicLibrary = normalizeMosaicLibrary(raw);
    if (mosaicCollection !== "*" && !mosaicLibrary.collections.some((c) => c.id === mosaicCollection)) {
      mosaicCollection = "*";
    }
    syncMosaicBar();
    if (viewMode === "mosaic") renderMosaic(true);
    if (libraryOpen) renderLibrary(true);
  }

  function loadMosaicLibrary() {
    try {
      const localRaw = JSON.parse(localStorage.getItem(MOSAIC_STORE) || "null");
      if (localRaw) applyMosaicLibrary(localRaw);
    } catch { /* ignore */ }
    try {
      chrome.storage.local.get({ [MOSAIC_STORE]: null }, (stored) => {
        let raw = stored && stored[MOSAIC_STORE];
        if (!raw) {
          try { raw = JSON.parse(localStorage.getItem(MOSAIC_STORE) || "null"); } catch { raw = null; }
        }
        applyMosaicLibrary(raw);
      });
    } catch {
      mosaicLibrary = emptyMosaicLibrary();
    }
  }

  function addMosaicCollectionFromPrompt() {
    const entered = window.prompt("New Mosaic collection name:", "");
    if (entered == null) return null;
    const res = createMosaicCollection(mosaicLibrary, entered, makeCategoryId(), Date.now());
    if (res.error) { window.alert(res.error); return null; }
    persistMosaicLibrary(res.library);
    setMosaicCollection(res.collection.id);
    return res.collection;
  }

  function syncMosaicBar() {
    if (!mosaicBar) return;
    const pinned = mosaicPane === "pinned";
    if (mosaicLiveBtn) {
      mosaicLiveBtn.classList.toggle("xvt-on", !pinned);
      mosaicLiveBtn.setAttribute("aria-pressed", pinned ? "false" : "true");
    }
    if (mosaicPinnedBtn) {
      mosaicPinnedBtn.classList.toggle("xvt-on", pinned);
      mosaicPinnedBtn.setAttribute("aria-pressed", pinned ? "true" : "false");
    }
    if (!mosaicCollectionsEl) return;
    mosaicCollectionsEl.hidden = !pinned;
    mosaicCollectionsEl.replaceChildren();
    if (!pinned) return;
    const all = el("button", {
      class: "xvt-mosaic-chip" + (mosaicCollection === "*" ? " xvt-on" : ""),
      type: "button", text: "All pinned"
    });
    all.addEventListener("click", () => setMosaicCollection("*"));
    mosaicCollectionsEl.append(all);
    for (const col of mosaicLibrary.collections) {
      const chip = el("button", {
        class: "xvt-mosaic-chip" + (mosaicCollection === col.id ? " xvt-on" : ""),
        type: "button", text: col.name, title: col.name
      });
      chip.addEventListener("click", () => setMosaicCollection(col.id));
      mosaicCollectionsEl.append(chip);
    }
  }

  function closeMosaicPinMenu() {
    if (mosaicPinMenu) {
      mosaicPinMenu.remove();
      mosaicPinMenu = null;
    }
  }

  function closeMosaicLightbox() {
    if (mosaicLightbox) {
      mosaicLightbox.remove();
      mosaicLightbox = null;
    }
  }

  function mosaicGridWrap() {
    return overlay ? overlay.querySelector(".xvt-grid-wrap") : null;
  }

  function captureMosaicReturn() {
    const wrap = mosaicGridWrap();
    mosaicReturn = mosaicReturnState(mosaicPane, mosaicCollection, wrap ? wrap.scrollTop : 0);
  }

  function clearMosaicReadReturn() {
    mosaicReturn = null;
    readFocusId = "";
    readFocusPost = null;
    readFocusScroll = false;
    if (mosaicBackBar) mosaicBackBar.hidden = true;
  }

  function restoreMosaicScroll(top) {
    const wrap = mosaicGridWrap();
    if (!wrap) return;
    const y = Math.max(0, Number(top) || 0);
    wrap.scrollTop = y;
    requestAnimationFrame(() => { wrap.scrollTop = y; });
    setTimeout(() => { wrap.scrollTop = y; }, 60);
    setTimeout(() => { wrap.scrollTop = y; }, 180);
  }

  function applyReadFocus() {
    if (!readList || !readFocusId) return;
    const article = readList.querySelector('[data-xvt-read-id="' + readFocusId + '"]');
    if (!article) return;
    article.classList.add("xvt-read-focus");
    article.setAttribute("tabindex", "-1");
    if (!readFocusScroll) return;
    readFocusScroll = false;
    const wrap = mosaicGridWrap();
    if (wrap) {
      const wrapBox = wrap.getBoundingClientRect();
      const articleBox = article.getBoundingClientRect();
      wrap.scrollTop += articleBox.top - wrapBox.top - 12;
    } else {
      try { article.scrollIntoView({ block: "start" }); } catch { article.scrollIntoView(); }
    }
    try { article.focus({ preventScroll: true }); } catch { try { article.focus(); } catch { /* ignore */ } }
  }

  function openReadFromMosaic(card) {
    const pin = snapshotMosaicPin(card);
    if (!pin) return;
    if (viewMode === "mosaic" || mosaicLightbox) captureMosaicReturn();
    closeMosaicLightbox();
    closeMosaicPinMenu();
    const live = readItems.get(pin.postId) || null;
    readFocusPost = readPostFromMosaicCard(pin, live);
    readFocusId = readFocusPost ? readFocusPost.id : pin.postId;
    readFocusScroll = true;
    if (readFocusId) readMediaOpen.add(readFocusId);
    setViewMode("read", true, { keepReturn: true });
    applyReadFocus();
    if (readFocusPost) openReadDetail(readFocusPost);
  }

  function backToMosaic() {
    const saved = mosaicReturn ? mosaicReturnState(mosaicReturn.pane, mosaicReturn.collection, mosaicReturn.scrollTop) : mosaicReturnState(mosaicPane, mosaicCollection, 0);
    clearReadDetail();
    clearMosaicReadReturn();
    mosaicPane = saved.pane;
    mosaicCollection = saved.collection;
    mosaicRendered = new Set();
    if (mosaicList) mosaicList.dataset.sig = "";
    setViewMode("mosaic");
    restoreMosaicScroll(saved.scrollTop);
  }

  function openMosaicLightbox(card) {
    closeMosaicLightbox();
    const pin = snapshotMosaicPin(card);
    if (!pin) return;
    const img = el("img", {
      class: "xvt-mosaic-lightbox-img",
      src: mosaicFullImageUrl(pin.image),
      alt: pin.caption || pin.name || "Image",
      referrerpolicy: "no-referrer"
    });
    const mosaicBtn = el("button", {
      class: "xvt-mosaic-lightbox-close", type: "button",
      text: libraryReturn ? "Library" : "Mosaic",
      title: libraryReturn ? "Back to Library" : "Back to Mosaic",
      "aria-label": libraryReturn ? "Back to Library" : "Back to Mosaic"
    });
    mosaicBtn.addEventListener("click", (e) => {
      e.preventDefault();
      closeMosaicLightbox();
    });
    const readBtn = el("button", {
      class: "xvt-mosaic-lightbox-read", type: "button", text: "Read",
      title: "Read this post", "aria-label": "Read this post"
    });
    readBtn.addEventListener("click", (e) => {
      e.preventDefault();
      openReadFromMosaic(pin);
    });
    const open = el("a", {
      class: "xvt-mosaic-open", href: pin.url, target: "_blank", rel: "noopener noreferrer", text: "Open on X"
    });
    bindOpenOnXLink(open, pin.url);
    const meta = el("div", { class: "xvt-mosaic-lightbox-meta" }, [
      el("div", { class: "xvt-mosaic-name", text: pin.name || pin.handle || "Post" }),
      el("div", { class: "xvt-mosaic-handle", text: [pin.handle, pin.timeText].filter(Boolean).join(" · ") }),
      mosaicBtn,
      readBtn,
      open
    ]);
    mosaicLightbox = el("div", {
      id: "xvt-mosaic-lightbox", class: "xvt-mosaic-lightbox", role: "dialog", "aria-modal": "true", "aria-label": "Full image"
    }, [img, meta]);
    mosaicLightbox.addEventListener("click", (e) => {
      if (e.target === mosaicLightbox) closeMosaicLightbox();
    });
    document.documentElement.append(mosaicLightbox);
  }

  function pinCardToCollection(card, collectionId) {
    const res = pinMosaicItem(mosaicLibrary, card, collectionId, Date.now());
    if (res.error) { window.alert(res.error); return; }
    persistMosaicLibrary(res.library);
    closeMosaicPinMenu();
  }

  function openMosaicPinMenu(anchor, card) {
    closeMosaicPinMenu();
    const pin = snapshotMosaicPin(card);
    if (!pin) return;
    let lib = mosaicLibrary;
    if (!lib.collections.length) {
      const ensured = ensureDefaultMosaicCollection(lib, makeCategoryId(), Date.now());
      if (ensured.error) { window.alert(ensured.error); return; }
      lib = ensured.library;
      mosaicLibrary = normalizeMosaicLibrary(lib);
      try { chrome.storage.local.set({ [MOSAIC_STORE]: mosaicLibrary }); } catch { /* ignore */ }
    }
    const pinnedIds = collectionIdsForPin(mosaicLibrary, pin.id);
    const list = el("div", { class: "xvt-mosaic-pin-list" });
    for (const col of mosaicLibrary.collections) {
      const on = pinnedIds.indexOf(col.id) !== -1;
      const btn = el("button", {
        class: "xvt-mosaic-pin-choice" + (on ? " xvt-on" : ""),
        type: "button",
        text: on ? col.name + " ✓" : col.name
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (on) {
          persistMosaicLibrary(unpinMosaicItem(mosaicLibrary, pin.id, col.id, Date.now()).library);
          closeMosaicPinMenu();
        } else {
          pinCardToCollection(pin, col.id);
        }
      });
      list.append(btn);
    }
    const create = el("button", {
      class: "xvt-mosaic-pin-choice", type: "button", text: "+ New collection"
    });
    create.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const created = addMosaicCollectionFromPrompt();
      if (created) pinCardToCollection(pin, created.id);
    });
    list.append(create);
    if (pinnedIds.length) {
      const unpin = el("button", {
        class: "xvt-mosaic-pin-choice xvt-mosaic-unpin", type: "button", text: "Unpin"
      });
      unpin.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        persistMosaicLibrary(unpinMosaicItem(mosaicLibrary, pin.id, mosaicPane === "pinned" ? mosaicCollection : "*", Date.now()).library);
        closeMosaicPinMenu();
      });
      list.append(unpin);
    }
    mosaicPinMenu = el("div", {
      id: "xvt-mosaic-pin-menu", class: "xvt-mosaic-pin-menu", role: "dialog", "aria-label": "Pin to Mosaic"
    }, [
      el("div", { class: "xvt-mosaic-pin-title", text: "Pin to Mosaic" }),
      list
    ]);
    mosaicPinMenu.addEventListener("click", (e) => e.stopPropagation());
    document.documentElement.append(mosaicPinMenu);
    placeFloating(mosaicPinMenu, anchor);
  }

  function buildMosaicCard(card) {
    const pin = snapshotMosaicPin(card);
    const node = el("article", { class: "xvt-mosaic-card", "data-xvt-mosaic-id": pin.id });
    const img = el("img", {
      class: "xvt-mosaic-photo",
      src: pin.image,
      alt: pin.caption || "",
      loading: mosaicPhotoLoading(mosaicRendered.size),
      decoding: "async",
      referrerpolicy: "no-referrer"
    });
    img.addEventListener("click", (e) => {
      e.preventDefault();
      if (mosaicImageClickAction() === "read") openReadFromMosaic(pin);
    });
    const zoom = el("button", {
      class: "xvt-mosaic-zoom", type: "button",
      title: "View full-size image", "aria-label": "View full-size image"
    }, [iconSearch()]);
    zoom.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (mosaicZoomClickAction() === "lightbox") openMosaicLightbox(pin);
    });
    const media = el("div", { class: "xvt-mosaic-media" }, [img, zoom]);
    const name = el("div", { class: "xvt-mosaic-name", text: pin.name || pin.handle || "Post" });
    const handle = el("div", { class: "xvt-mosaic-handle", text: pin.handle || "" });
    const open = el("a", {
      class: "xvt-mosaic-open", href: pin.url, target: "_blank", rel: "noopener noreferrer", text: "Open on X"
    });
    bindOpenOnXLink(open, pin.url);
    const pinned = collectionIdsForPin(mosaicLibrary, pin.id).length > 0;
    const pinBtn = el("button", {
      class: "xvt-mosaic-pin" + (pinned ? " xvt-on" : ""),
      type: "button",
      text: pinned ? "Pinned" : "Pin to Mosaic",
      title: pinned ? "Pinned in Mosaic" : "Pin to Mosaic",
      "aria-label": pinned ? "Pinned in Mosaic" : "Pin to Mosaic"
    });
    pinBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (mosaicPane === "pinned") {
        persistMosaicLibrary(unpinMosaicItem(mosaicLibrary, pin.id, mosaicCollection, Date.now()).library);
        return;
      }
      openMosaicPinMenu(pinBtn, pin);
    });
    const mosaicActions = [open, pinBtn];
    mosaicActions.push(...pluginSurfaceButtons("mosaic-card", pluginMosaicCardPayload(pin), "xvt-mosaic-plugin"));
    const meta = el("div", { class: "xvt-mosaic-meta" }, [name, handle, el("div", { class: "xvt-mosaic-actions" }, mosaicActions)]);
    node.append(media, meta);
    return node;
  }

  function renderMosaic(force) {
    if (!mosaicList) return;
    if (grid) grid.hidden = true;
    if (readList) readList.hidden = true;
    if (readDetail) readDetail.hidden = true;
    if (mosaicBackBar) mosaicBackBar.hidden = true;
    if (readBackBar) readBackBar.hidden = true;
    if (featured) featured.hidden = true;
    if (channelLead) channelLead.hidden = true;
    mosaicList.hidden = false;
    if (mosaicBar) mosaicBar.hidden = false;
    mosaicList.style.columnCount = String(mosaicColumnCount(window.innerWidth));
    const cards = currentMosaicCards();
    const ids = cards.map((c) => c.id);
    const pinKey = Object.keys(mosaicLibrary.items).sort().join(",");
    const meta = mosaicPane + "##" + mosaicCollection + "##" + pinKey + "##" + mosaicColumnCount(window.innerWidth);
    const prevIds = String(mosaicList.dataset.ids || "").split(",").filter(Boolean);
    const plan = mosaicWallRenderPlan(prevIds, ids, !!force, mosaicList.dataset.meta || "", meta);
    const sig = ids.join(",") + "##" + meta;
    if (!plan.rebuild && !plan.append.length && mosaicList.dataset.sig === sig && mosaicRendered.size === cards.length) {
      updateCount();
      applyViewChrome();
      if (cards.length && harvestPill && !harvesting) harvestPill.hidden = true;
      return;
    }
    mosaicList.dataset.sig = sig;
    mosaicList.dataset.ids = ids.join(",");
    mosaicList.dataset.meta = meta;
    if (plan.rebuild) {
      mosaicList.replaceChildren();
      mosaicRendered = new Set();
      for (const card of cards) {
        mosaicList.append(buildMosaicCard(card));
        mosaicRendered.add(card.id);
      }
    } else {
      const byId = new Map(cards.map((card) => [card.id, card]));
      for (const id of plan.append) {
        const card = byId.get(id);
        if (!card || mosaicRendered.has(id)) continue;
        mosaicList.append(buildMosaicCard(card));
        mosaicRendered.add(id);
      }
    }
    updateCount();
    applyViewChrome();
  }

  function readLivePost(id) {
    const key = String(id || "");
    return readItems.get(key) || (readDetailPost && readDetailPost.id === key ? readDetailPost : null) || currentReadPosts().find((post) => post && post.id === key) || null;
  }

  function readActionOverride(id) {
    return readActionState.get(String(id || "")) || null;
  }

  function applyReadActionOverride(post) {
    if (!post || !post.id) return post;
    const over = readActionOverride(post.id);
    if (!over) return post;
    if (over.liked != null) post.liked = !!over.liked;
    if (over.reposted != null) post.reposted = !!over.reposted;
    if (over.likes != null) post.likes = Math.max(0, Number(over.likes) || 0);
    if (over.reposts != null) post.reposts = Math.max(0, Number(over.reposts) || 0);
    return post;
  }

  function rememberReadAction(id, patch) {
    const key = String(id || "");
    if (!/^\d{1,30}$/.test(key)) return;
    const prev = readActionState.get(key) || {};
    readActionState.set(key, Object.assign({}, prev, patch || {}));
    const live = readItems.get(key);
    if (live) {
      if (patch && patch.liked != null) live.liked = !!patch.liked;
      if (patch && patch.reposted != null) live.reposted = !!patch.reposted;
      if (patch && patch.likes != null) live.likes = Math.max(0, Number(patch.likes) || 0);
      if (patch && patch.reposts != null) live.reposts = Math.max(0, Number(patch.reposts) || 0);
    }
    if (readDetailPost && readDetailPost.id === key) {
      if (patch && patch.liked != null) readDetailPost.liked = !!patch.liked;
      if (patch && patch.reposted != null) readDetailPost.reposted = !!patch.reposted;
      if (patch && patch.likes != null) readDetailPost.likes = Math.max(0, Number(patch.likes) || 0);
      if (patch && patch.reposts != null) readDetailPost.reposts = Math.max(0, Number(patch.reposts) || 0);
    }
  }

  function readLikeFlagsFor(id, article) {
    const unlike = article && $('[data-testid="unlike"]', article);
    const like = article && ($('[data-testid="like"]', article) || $('[data-engagement-action="like"]', article));
    const over = readActionOverride(id);
    const post = readLivePost(id);
    return {
      hasUnlike: !!unlike,
      hasLike: !!like && !unlike,
      liked: over && over.liked != null ? !!over.liked : !!(unlike || (post && post.liked)),
      graphql: true,
      count: Math.max(0, Number(over && over.likes != null ? over.likes : (post && post.likes) || 0) || 0)
    };
  }

  function readRepostFlagsFor(id, article) {
    const unretweet = article && $('[data-testid="unretweet"]', article);
    const retweet = article && $('[data-testid="retweet"]', article);
    const over = readActionOverride(id);
    const post = readLivePost(id);
    return {
      hasUnretweet: !!unretweet,
      hasRetweet: !!retweet && !unretweet,
      reposted: over && over.reposted != null ? !!over.reposted : !!(unretweet || (post && post.reposted)),
      graphql: true,
      count: over && over.reposts != null ? over.reposts : (post && post.reposts) || 0
    };
  }

  function paintReadActionButton(btn, view, kind) {
    if (!btn || !view) return;
    const on = kind === "repost" ? !!view.reposted : !!view.liked;
    btn.classList.toggle("xvt-on", on);
    btn.classList.toggle("xvt-liked", kind === "like" && on);
    btn.classList.toggle("xvt-reposted", kind === "repost" && on);
    btn.classList.toggle("xvt-unavailable", view.available === false);
    btn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
    btn.setAttribute("aria-label", view.ariaLabel || view.label);
    btn.title = view.ariaLabel || view.label;
    btn.textContent = view.label;
  }

  function paintReadSocialActions(article, id, liveArticle) {
    if (!article) return;
    const likeFlags = readLikeFlagsFor(id, liveArticle);
    paintReadActionButton(article.querySelector(".xvt-read-like"), readLikeButtonView(likeFlags.liked, true, likeFlags.count), "like");
    const repostFlags = readRepostFlagsFor(id, liveArticle);
    const repostPlan = readRepostControlPlan(repostFlags);
    paintReadActionButton(article.querySelector(".xvt-read-repost"), readRepostButtonView(repostPlan.reposted, true, repostFlags.count), "repost");
    const metrics = article.querySelector(".xvt-read-metrics");
    const post = readLivePost(id);
    const kept = readCountById.get(String(id || ""));
    if (metrics && post) {
      metrics.textContent = readMetricLine({
        id: post.id,
        replies: kept ? kept.replies : post.replies,
        reposts: kept ? kept.reposts : post.reposts,
        likes: kept ? kept.likes : post.likes
      });
    }
  }

  function readSessionReady() {
    return !!(typeof librarySignedIn === "function" ? librarySignedIn() : (signedInChromePresent() || readCt0()));
  }

  function findReadRepostMenuItem(wantReposted) {
    const items = $$('[role="menuitem"], [data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]');
    for (const item of items) {
      const testid = item.getAttribute("data-testid") || "";
      const label = String(item.textContent || "").replace(/\s+/g, " ").trim();
      if (wantReposted && (testid === "retweetConfirm" || /^repost$/i.test(label))) return item;
      if (!wantReposted && (testid === "unretweetConfirm" || /undo repost/i.test(label))) return item;
    }
    return null;
  }

  async function clickNativeReadLike(article) {
    const info = article ? likeInfo(article) : null;
    const plan = likeControlPlan({ hasUnlike: !!(info && info.liked), hasLike: !!(info && !info.liked) });
    if (plan.action !== "click" || !info) return false;
    try { info.button.click(); return true; } catch { return false; }
  }

  async function clickNativeReadRepost(article, currentlyReposted) {
    if (!article) return false;
    const flags = readRepostFlagsFor("", article);
    const plan = readRepostControlPlan(flags);
    if (plan.action !== "click") return false;
    const node = plan.testid ? $('[data-testid="' + plan.testid + '"]', article) : null;
    if (!node) return false;
    try { node.click(); } catch { return false; }
    await waitMs(180);
    const confirm = findReadRepostMenuItem(!currentlyReposted);
    if (!confirm) return false;
    try { confirm.click(); return true; } catch { return false; }
  }

  async function runReadGraphqlAction(plan) {
    try { await discoverXOpsFromBundles(); } catch { /* ignore */ }
    const features = plan.operation === "CreateTweet" ? featuresForOperation("CreateTweet") : null;
    return runReadActionMutation(plan, async (request) => {
      try { return await gql(request.operation, request.variables, request.method, features); }
      catch { return { httpStatus: 0, body: null }; }
    });
  }

  async function toggleReadLike(post, btn) {
    const id = String(post && post.id || "");
    if (!id || readActionBusy === "like:" + id) return;
    if (!readSessionReady()) {
      showBookmarkToast(readSignedOutMessage("like"));
      return;
    }
    const article = findArticleById(id);
    const flags = readLikeFlagsFor(id, article);
    const next = toggleReadLikeState(flags);
    const prev = { liked: !!flags.liked, likes: flags.count };
    rememberReadAction(id, { liked: next.liked, likes: next.count });
    syncReadActions();
    readActionBusy = "like:" + id;
    if (btn) btn.disabled = true;
    let ok = false;
    try {
      const result = await runReadGraphqlAction(readLikeMutationPlan(id, prev.liked));
      ok = !!result.ok;
      if (!ok && article) ok = await clickNativeReadLike(article);
    } catch {
      ok = false;
    }
    readActionBusy = "";
    if (btn) btn.disabled = false;
    if (!ok) {
      rememberReadAction(id, prev);
      syncReadActions();
      showBookmarkToast("Couldn't update that like. Try again.");
      return;
    }
    rememberReadAction(id, { liked: next.liked, likes: next.count });
    syncReadActions();
  }

  async function toggleReadRepost(post, btn) {
    const id = String(post && post.id || "");
    if (!id || readActionBusy === "repost:" + id) return;
    if (!readSessionReady()) {
      showBookmarkToast(readSignedOutMessage("repost"));
      return;
    }
    const live = readLivePost(id) || post;
    const url = (live && live.url) || ("https://x.com/i/status/" + id);
    readActionBusy = "repost:" + id;
    if (btn) btn.disabled = true;
    const opened = openOnXSurface(url);
    readActionBusy = "";
    if (btn) btn.disabled = false;
    showBookmarkToast(opened ? "Repost or undo the repost on X." : "Couldn't open that post on X.");
  }

  function captureReadReplyDraft() {
    if (!readDetail) return;
    const input = readDetail.querySelector(".xvt-read-reply-input");
    if (input) readReplyDraft = input.value;
  }

  function setReadReplyStatus(message, warn) {
    readReplyStatus = String(message || "");
    readReplyStatusWarn = !!warn;
    if (!readDetail) return;
    const status = readDetail.querySelector(".xvt-read-reply-status");
    if (!status) return;
    status.textContent = readReplyStatus;
    status.hidden = !readReplyStatus;
    status.classList.toggle("xvt-warn", readReplyStatusWarn);
  }

  function focusReadReplyComposer() {
    if (!readDetail) return;
    const input = readDetail.querySelector(".xvt-read-reply-input");
    if (!input) return;
    try { input.focus({ preventScroll: false }); } catch {
      try { input.focus(); } catch { /* ignore */ }
    }
    try { input.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ }
  }

  function buildReadReplyComposer() {
    const wrap = el("section", { class: "xvt-read-reply-box", "aria-label": "Reply" });
    const input = el("textarea", {
      class: "xvt-read-reply-input",
      rows: "2",
      placeholder: "Write a reply…",
      "aria-label": "Write a reply"
    });
    input.value = readReplyDraft;
    const send = el("button", {
      class: "xvt-btn xvt-read-reply-send",
      type: "button",
      text: readReplyPosting ? "Sending…" : "Reply"
    });
    send.disabled = !!readReplyPosting;
    const status = el("div", {
      class: "xvt-read-reply-status" + (readReplyStatusWarn ? " xvt-warn" : ""),
      role: "status",
      text: readReplyStatus
    });
    status.hidden = !readReplyStatus;
    input.addEventListener("input", () => {
      readReplyDraft = input.value;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submitReadReply();
      }
    });
    send.addEventListener("click", (e) => {
      e.preventDefault();
      submitReadReply();
    });
    wrap.append(input, el("div", { class: "xvt-read-reply-actions" }, [send]), status);
    return wrap;
  }

  async function postReadReplyViaComposer(text, postId) {
    if (!readStatusPathMatchesPost(location.pathname, postId || readDetailId)) return false;
    let editor = typeof findComposer === "function" ? findComposer() : null;
    if (!editor) return false;
    try { editor.click(); editor.focus(); } catch { /* ignore */ }
    await waitMs(150);
    editor = findComposer() || editor;
    insertIntoEditor(editor, text);
    let btn = null;
    for (let i = 0; i < 15; i++) {
      await waitMs(200);
      btn = composerButton();
      if (!buttonDisabled(btn)) break;
    }
    if (buttonDisabled(btn)) return false;
    try { btn.click(); return true; } catch { return false; }
  }

  function appendLocalReadReply(text) {
    const handle = (typeof detectMyHandle === "function" && detectMyHandle()) || (typeof storedMyHandle === "function" && storedMyHandle()) || "";
    const row = snapshotReadReply({
      id: String(Date.now()),
      handle: handle ? (handle.startsWith("@") ? handle : "@" + handle) : "",
      name: handle || "You",
      text: text,
      timeText: "now",
      url: "https://x.com/i/status/" + (readDetailId || "0")
    });
    if (row) readReplies = mergeReadReplies([row], readReplies);
  }

  async function submitReadReply() {
    captureReadReplyDraft();
    const plan = readReplyComposerPlan({
      text: readReplyDraft,
      posting: readReplyPosting,
      signedIn: readSessionReady()
    });
    if (!plan.ok) {
      setReadReplyStatus(plan.message, plan.reason !== "busy");
      if (plan.reason === "empty" || plan.reason === "signed-out") focusReadReplyComposer();
      if (plan.reason === "signed-out") showBookmarkToast(plan.message);
      return;
    }
    const id = readDetailId;
    if (!id) return;
    readReplyPosting = true;
    setReadReplyStatus("Opening the X composer…", false);
    const send = readDetail && readDetail.querySelector(".xvt-read-reply-send");
    if (send) {
      send.disabled = true;
      send.textContent = "Sending…";
    }
    let ok = false;
    try {
      const submit = readReplySubmitPlan({
        text: plan.text,
        posting: false,
        signedIn: true,
        postId: id,
        pathname: location.pathname
      });
      ok = !!(submit.url && openOnXSurface(submit.url));
    } catch {
      ok = false;
    }
    readReplyPosting = false;
    if (!ok) {
      setReadReplyStatus("Couldn't open the X reply composer. Try again, or use Open on X.", true);
      showBookmarkToast("Couldn't open the X reply composer.");
      const again = readDetail && readDetail.querySelector(".xvt-read-reply-send");
      if (again) {
        again.disabled = false;
        again.textContent = "Reply";
      }
      return;
    }
    setReadReplyStatus("Finish the reply in the X composer.", false);
    showBookmarkToast("Finish the reply in the X composer.");
    const again = readDetail && readDetail.querySelector(".xvt-read-reply-send");
    if (again) {
      again.disabled = false;
      again.textContent = "Reply";
    }
  }

  function syncReadActions() {
    if (!readList && !readDetail) return;
    const map = articleByIdMap();
    const roots = [readList, readDetail].filter(Boolean);
    const articles = [];
    for (const root of roots) {
      for (const article of root.querySelectorAll(".xvt-read-article")) articles.push(article);
    }
    for (const article of articles) {
      const id = article.getAttribute("data-xvt-read-id");
      const saveBtn = article.querySelector(".xvt-card-save");
      if (saveBtn) {
        const on = categoryIdsForVideo(library, id).length > 0;
        saveBtn.classList.toggle("xvt-on", on);
        saveBtn.textContent = on ? "Saved" : "Save";
      }
      const plan = bookmarkControlPlan(bookmarkFlagsFor(id, map.get(id) || null));
      const view = bookmarkButtonView(plan.bookmarked, plan.available);
      const btn = article.querySelector(".xvt-card-xbookmark");
      if (btn) {
        btn.classList.toggle("xvt-on", view.bookmarked);
        btn.textContent = view.bookmarked ? "Bookmarked" : "Bookmark";
      }
      paintReadSocialActions(article, id, map.get(id) || null);
    }
  }

  function applyViewChrome() {
    if (!overlay) return;
    const read = viewMode === "read";
    const mosaic = viewMode === "mosaic";
    const posts = read || mosaic;
    overlay.classList.toggle("xvt-view-read", read);
    overlay.classList.toggle("xvt-view-mosaic", mosaic);
    overlay.classList.toggle("xvt-view-watch", !posts);
    overlay.classList.toggle("xvt-view-library", !!libraryOpen);
    if (libraryRoot) libraryRoot.hidden = !libraryOpen;
    if (modeWatchBtn) {
      modeWatchBtn.classList.toggle("xvt-on", !posts);
      modeWatchBtn.setAttribute("aria-pressed", posts ? "false" : "true");
    }
    if (modeReadBtn) {
      modeReadBtn.classList.toggle("xvt-on", read);
      modeReadBtn.setAttribute("aria-pressed", read ? "true" : "false");
    }
    if (modeMosaicBtn) {
      modeMosaicBtn.classList.toggle("xvt-on", mosaic);
      modeMosaicBtn.setAttribute("aria-pressed", mosaic ? "true" : "false");
    }
    if (searchField) {
      searchField.placeholder = mosaic ? "Search X images" : read ? "Search X posts" : "Search X videos";
      searchField.setAttribute("aria-label", mosaic ? "Search X images" : read ? "Search X posts" : "Search X videos");
    }
    if (loadMoreBtn) {
      loadMoreBtn.textContent = mosaic ? "Load More Images" : read ? "Load More Posts" : "Load More Videos";
      loadMoreBtn.title = mosaic
        ? "Scrolls X's feed underneath to collect more images"
        : read ? "Scrolls X's feed underneath to collect more posts" : "Scrolls X's feed underneath to collect more videos";
    }
    const gridWrap = overlay.querySelector(".xvt-grid-wrap");
    if (gridWrap) gridWrap.hidden = !!libraryOpen;
    if (chromeMenus) chromeMenus.hidden = !!libraryOpen;
    if (grid) grid.hidden = posts;
    if (readList) readList.hidden = !read || !!readDetailId;
    if (readDetail) readDetail.hidden = !(read && readDetailId);
    if (mosaicList) mosaicList.hidden = !mosaic;
    if (mosaicBar) mosaicBar.hidden = !mosaic;
    if (watchLengthBar) watchLengthBar.hidden = posts || !!libraryOpen;
    syncWatchLengthBar();
    if (mosaicBackBar) mosaicBackBar.hidden = !(read && mosaicReturn);
    if (readBackBar) readBackBar.hidden = !(read && readDetailId);
    if (readNavBar) readNavBar.hidden = !(read && (mosaicReturn || readDetailId || libraryReturn));
    if (readBackBtn && read && readDetailId) {
      const label = libraryReturn ? "Back to Library" : "Back to Read";
      readBackBtn.textContent = label;
      readBackBtn.title = label;
      readBackBtn.setAttribute("aria-label", label);
    }
    syncReadDetailNav();
    if (featured && posts) featured.hidden = true;
    const topics = overlay.querySelector(".xvt-topics");
    if (topics) topics.hidden = false;
    const pinned = overlay.querySelector(".xvt-pinned-bar");
    if (pinned) pinned.hidden = posts;
    if (playAllBtn) playAllBtn.hidden = posts;
    if (shuffleBtn) shuffleBtn.hidden = posts;
    const explore = overlay.querySelector(".xvt-pills .xvt-pill:nth-child(3)");
    if (explore) explore.textContent = posts ? "Explore" : "Explore Videos";
    syncMosaicBar();
  }

  function setViewMode(next, persistSession = true, opts) {
    const modeName = normalizeViewMode(next);
    const keepReturn = !!(opts && opts.keepReturn);
    if (libraryOpen) closeLibraryPanel(false);
    if (!keepReturn) {
      libraryReturn = false;
      clearMosaicReadReturn();
      clearReadDetail();
    }
    if (viewMode === modeName) {
      applyViewChrome();
      if (viewMode === "read") renderReadList(true);
      else if (viewMode === "mosaic") renderMosaic(true);
      else renderGrid();
      return;
    }
    viewMode = modeName;
    if (persistSession) {
      prefTouched.xvtViewMode = true;
      persistViewMode(viewMode);
    }
    stopHarvest();
    closeMosaicLightbox();
    closeMosaicPinMenu();
    const channelUrl = modeSwitchChannelUrl(location.href, viewMode);
    if (channelUrl) {
      navigateApp(channelUrl);
      return;
    }
    const searchUrl = modeSwitchSearchUrl(location.href, viewMode);
    if (searchUrl) {
      if (viewMode === "mosaic" && searchField) searchField.value = "";
      navigateApp(searchUrl);
      return;
    }
    if (viewMode === "mosaic" && searchField) {
      const shown = String(searchField.value || "").replace(/\s+/g, " ").trim();
      if (shown && !/^filter:images$/i.test(shown)) searchField.value = "";
    }
    scan();
    applyViewChrome();
    if (viewMode === "read") renderReadList(true);
    else if (viewMode === "mosaic") renderMosaic();
    else {
      if (readList) readList.hidden = true;
      if (readDetail) readDetail.hidden = true;
      if (mosaicList) mosaicList.hidden = true;
      if (mosaicBar) mosaicBar.hidden = true;
      if (mosaicBackBar) mosaicBackBar.hidden = true;
      if (readBackBar) readBackBar.hidden = true;
      if (grid) grid.hidden = false;
      renderGrid();
    }
    updateCount();
    if (mode === "grid") scheduleAutoFill(viewMode === "mosaic" ? 200 : 400);
  }

  function persistViewMode(mode) {
    const next = normalizeViewMode(mode);
    ssSet(SS_VIEW_MODE, next);
    try { localStorage.setItem(LS_VIEW_MODE, next); } catch { /* ignore */ }
    try { chrome.storage.local.set({ xvtViewMode: next }); } catch { /* ignore */ }
  }

  function readViewModeStored() {
    let localValue = null;
    try { localValue = localStorage.getItem(LS_VIEW_MODE); } catch { localValue = null; }
    return prefPick(localValue, ssGet(SS_VIEW_MODE), viewModeExtensionStored);
  }

  function restoreViewMode() {
    if (prefTouched.xvtViewMode) {
      applyViewChrome();
      return;
    }
    viewMode = normalizeViewMode(readViewModeStored());
    applyViewChrome();
  }

  function chromeMenusPhoneNow() {
    return chromeMenusPhoneViewport(window.innerWidth, window.innerHeight);
  }

  function applyChromeMenus() {
    if (!overlay) return;
    const phone = chromeMenusPhoneNow();
    const open = !!chromeMenusOpen;
    overlay.classList.toggle("xvt-chrome-phone", phone);
    overlay.classList.toggle("xvt-chrome-open", open);
    overlay.classList.toggle("xvt-chrome-collapsed", !open);
    if (chromeToggle) {
      chromeToggle.hidden = false;
      chromeToggle.textContent = chromeMenusToggleLabel(open);
      chromeToggle.setAttribute("aria-expanded", open ? "true" : "false");
      chromeToggle.setAttribute("aria-label", open ? "Hide menus" : "Show menus");
      chromeToggle.title = open ? "Hide search, filters, and navigation" : "Show search, filters, and navigation";
    }
    if (chromeMenus) {
      chromeMenus.setAttribute("aria-hidden", !open ? "true" : "false");
      chromeMenus.inert = !open;
    }
    if (searchRowEl) {
      searchRowEl.setAttribute("aria-hidden", !open ? "true" : "false");
      searchRowEl.inert = !open;
    }
  }

  function persistChromeMenusOpen(open) {
    const flag = open ? "1" : "0";
    try { localStorage.setItem(LS_CHROME_MENUS, flag); } catch { /* ignore */ }
    ssSet(SS_CHROME_MENUS, !!open);
    try { chrome.storage.local.set({ xvtChromeMenus: !!open }); } catch { /* ignore */ }
  }

  function mirrorChromeMenusOpen(open) {
    const flag = open ? "1" : "0";
    try { localStorage.setItem(LS_CHROME_MENUS, flag); } catch { /* ignore */ }
    ssSet(SS_CHROME_MENUS, !!open);
  }

  function readChromeMenusStored() {
    let localValue = null;
    try { localValue = localStorage.getItem(LS_CHROME_MENUS); } catch { localValue = null; }
    return chromeMenusReadStored(localValue, ssGet(SS_CHROME_MENUS), chromeMenusExtensionStored);
  }

  function setChromeMenusOpen(open, persistSession = true) {
    chromeMenusOpen = !!open;
    if (persistSession) {
      chromeMenusTouched = true;
      persistChromeMenusOpen(chromeMenusOpen);
    }
    applyChromeMenus();
  }

  function restoreChromeMenus() {
    if (chromeMenusTouched) {
      applyChromeMenus();
      return;
    }
    chromeMenusOpen = chromeMenusStartOpen(chromeMenusPhoneNow(), readChromeMenusStored());
    applyChromeMenus();
  }

  function applyBookmarksSection() {
    const open = !!bookmarksSectionOpen;
    if (bookmarksSection) {
      bookmarksSection.classList.toggle("xvt-bookmarks-section-closed", !open);
      bookmarksSection.setAttribute("aria-expanded", open ? "true" : "false");
    }
    if (bookmarksHideBtn) {
      bookmarksHideBtn.hidden = !open;
      bookmarksHideBtn.textContent = bookmarksSectionToggleLabel(true);
      bookmarksHideBtn.setAttribute("aria-expanded", open ? "true" : "false");
      bookmarksHideBtn.setAttribute("aria-label", bookmarksSectionToggleAria(true));
      bookmarksHideBtn.title = bookmarksSectionToggleAria(true);
    }
    if (bookmarksShowBtn) {
      bookmarksShowBtn.hidden = open;
      bookmarksShowBtn.textContent = bookmarksSectionToggleLabel(false);
      bookmarksShowBtn.setAttribute("aria-expanded", open ? "true" : "false");
      bookmarksShowBtn.setAttribute("aria-label", bookmarksSectionToggleAria(false));
      bookmarksShowBtn.title = bookmarksSectionToggleAria(false);
    }
  }

  function persistBookmarksSectionOpen(open) {
    const flag = open ? "1" : "0";
    try { localStorage.setItem(LS_BOOKMARKS_SECTION, flag); } catch { /* ignore */ }
    ssSet(SS_BOOKMARKS_SECTION, !!open);
    try { chrome.storage.local.set({ xvtBookmarksSectionOpen: !!open }); } catch { /* ignore */ }
  }

  function mirrorBookmarksSectionOpen(open) {
    const flag = open ? "1" : "0";
    try { localStorage.setItem(LS_BOOKMARKS_SECTION, flag); } catch { /* ignore */ }
    ssSet(SS_BOOKMARKS_SECTION, !!open);
  }

  function readBookmarksSectionStored() {
    let localValue = null;
    try { localValue = localStorage.getItem(LS_BOOKMARKS_SECTION); } catch { localValue = null; }
    return bookmarksSectionReadStored(localValue, ssGet(SS_BOOKMARKS_SECTION), bookmarksSectionExtensionStored);
  }

  function focusBookmarksSectionToggle() {
    const target = bookmarksSectionOpen ? bookmarksHideBtn : bookmarksShowBtn;
    if (!target || target.hidden) return;
    try { target.focus(); } catch { /* ignore */ }
  }

  function setBookmarksSectionOpen(open, persistSession = true) {
    bookmarksSectionOpen = !!open;
    if (persistSession) {
      bookmarksSectionTouched = true;
      persistBookmarksSectionOpen(bookmarksSectionOpen);
    }
    applyBookmarksSection();
    if (persistSession) focusBookmarksSectionToggle();
  }

  function restoreBookmarksSection() {
    if (bookmarksSectionTouched) {
      applyBookmarksSection();
      return;
    }
    bookmarksSectionOpen = bookmarksSectionStartOpen(readBookmarksSectionStored());
    applyBookmarksSection();
  }

  function rememberMyHandle(handle) {
    const clean = studioHandleNormalize(handle);
    if (!studioHandleValid(clean)) return "";
    try { localStorage.setItem("xvt_my_handle", clean); } catch { /* ignore */ }
    return clean;
  }

  function storedMyHandle() {
    try { return studioHandleNormalize(localStorage.getItem("xvt_my_handle") || ""); } catch { return ""; }
  }

  function studioHandleOverrideActive() {
    try { return localStorage.getItem("xvt_my_handle_override") === "1"; } catch { return false; }
  }

  function studioHandleOverrideWrite(handle) {
    const clean = rememberMyHandle(handle);
    if (!clean) return "";
    try { localStorage.setItem("xvt_my_handle_override", "1"); } catch { /* ignore */ }
    studioHandleForced = clean;
    return clean;
  }

  function studioHandleOverrideClear() {
    studioHandleForced = null;
    try { localStorage.removeItem("xvt_my_handle_override"); } catch { /* ignore */ }
  }

  function detectMyHandleFromDom() {
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')
      || document.querySelector('a[data-testid="DashButton_ProfileIcon_Link"]')
      || document.querySelector('a[aria-label="Profile"][href^="/"]')
      || document.querySelector('[data-post-avatar="true"] a[href^="/"]');
    if (profileLink) {
      const handle = studioDomHandleFromProfileHref(profileLink.getAttribute("href") || "");
      if (handle) return rememberMyHandle(handle);
    }
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) {
      const m = (switcher.textContent || "").match(/@([A-Za-z0-9_]{1,15})/);
      if (m) return rememberMyHandle(m[1]);
    }
    return "";
  }

  function detectMyHandle() {
    return detectMyHandleFromDom() || storedMyHandle();
  }

  function xAccountHeaders() {
    return {
      authorization: "Bearer " + (xBearer || X_WEB_BEARER),
      "x-csrf-token": readCt0(),
      "x-twitter-auth-type": "OAuth2Session",
      "x-twitter-active-user": "yes",
      accept: "application/json"
    };
  }

  async function fetchXAccountJson(path) {
    const urls = ["https://x.com" + path];
    if (path.indexOf("/i/api/") === 0) urls.push("https://api.x.com" + path.replace(/^\/i\/api/, ""));
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          credentials: "include",
          headers: xAccountHeaders()
        });
        if (!res.ok) continue;
        try { return await res.json(); } catch { return null; }
      } catch { /* try the other host */ }
    }
    return null;
  }

  async function fetchSignedInHandle() {
    try { discoverXFolderOps(); } catch { /* ignore */ }
    try {
      const settings = studioHandleFromAccountBody(await fetchXAccountJson("/i/api/1.1/account/settings.json"));
      if (settings) return rememberMyHandle(settings);
    } catch { /* ignore */ }
    try {
      const credentials = studioHandleFromAccountBody(await fetchXAccountJson("/i/api/1.1/account/verify_credentials.json?skip_status=true&include_email=false"));
      if (credentials) return rememberMyHandle(credentials);
    } catch { /* ignore */ }
    let userId = "";
    try { userId = studioTwidUserId(document.cookie); } catch { userId = ""; }
    if (!userId) return "";
    try {
      const res = await gql("UserByRestId", { userId: userId, withSafetyModeUserFields: true }, "GET");
      const profile = studioProfileFromBody(res && res.body);
      if (studioHandleValid(profile.handle)) return rememberMyHandle(profile.handle);
    } catch { /* ignore */ }
    return "";
  }

  async function resolveMyHandle() {
    if (studioHandleOverrideActive()) {
      const forced = storedMyHandle();
      if (studioHandleValid(forced)) {
        studioHandleForced = forced;
        return forced;
      }
    }
    const detected = studioResolvedSignedInHandle({
      dom: detectMyHandleFromDom(),
      settings: "",
      credentials: "",
      restId: "",
      stored: ""
    });
    if (detected) return detected;
    const remote = await fetchSignedInHandle();
    return studioResolvedSignedInHandle({
      settings: remote,
      stored: storedMyHandle()
    });
  }

  function profileCaptureHandle() {
    try { return String(localStorage.getItem("xvtTimelineCaptureHandle") || "").replace(/^@+/, "").trim(); } catch { return ""; }
  }

  function navigateProfileInApp(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    if (!clean) return false;
    const want = "/" + clean.toLowerCase();
    const links = $$('a[href="' + "/" + clean + '"], a[data-testid="AppTabBar_Profile_Link"]');
    const link = links.find((node) => String(node.getAttribute("href") || "").split("?")[0].toLowerCase() === want) || links[0];
    if (link) {
      try { link.click(); return true; } catch { /* fall through to the in-app history change */ }
    }
    try {
      history.pushState({}, "", "/" + clean);
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      return true;
    } catch {
      return false;
    }
  }

  function clickProfileRepostsTab() {
    const nodes = $$('[role="tab"], a, button, [role="link"]');
    for (const node of nodes) {
      const label = String(node.textContent || node.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (!/^reposts$/i.test(label)) continue;
      try { node.click(); return true; } catch { return false; }
    }
    return false;
  }

  async function runProfileCaptureWindow(deadline) {
    const handle = profileCaptureHandle();
    const until = Number(deadline) || (Date.now() + 15000);
    while (Date.now() < until && !document.querySelector('a[data-testid="AppTabBar_Profile_Link"], [data-testid="primaryColumn"]')) {
      await waitMs(200);
    }
    if (handle) navigateProfileInApp(handle);
    let clickedReposts = false;
    let scrolled = false;
    let lastNav = Date.now();
    while (Date.now() < until) {
      drainGraphqlCaptures();
      const column = document.querySelector('[data-testid="primaryColumn"]');
      if (column && !scrolled) {
        try { window.scrollTo(0, Math.max(600, document.documentElement.scrollHeight / 3)); } catch { /* ignore */ }
        scrolled = true;
      }
      const kinds = profileTimelineKinds(capturedTweetBodies);
      const path = String(location.pathname || "").toLowerCase();
      if (handle && !kinds.originals && path !== "/" + handle.toLowerCase() && Date.now() - lastNav > 1200) {
        navigateProfileInApp(handle);
        lastNav = Date.now();
      }
      if (kinds.originals && !clickedReposts) clickedReposts = clickProfileRepostsTab();
      if (kinds.originals && kinds.reposts) return true;
      if (graphqlRateLimitedUntil > Date.now()) return false;
      await waitMs(300);
    }
    return false;
  }

  async function captureChannelFromX(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    if (!clean) return false;
    if (captureWindowBusy || graphqlRateLimitedUntil > Date.now()) return false;
    captureWindowBusy = true;
    let popup = null;
    try { localStorage.setItem("xvtTimelineCaptureHandle", clean); } catch { /* ignore */ }
    try {
      popup = window.open("https://x.com/home", "xvt-timeline-capture", "popup=yes,width=520,height=760");
    } catch { popup = null; }
    const started = Date.now();
    const seenOps = [];
    try {
      while (Date.now() - started < 15000) {
        drainGraphqlCaptures();
        if (typeof mergeCapturedReadPosts === "function") mergeCapturedReadPosts();
        const kinds = profileTimelineKinds(capturedTweetBodies);
        if (kinds.originals && kinds.reposts) break;
        if (graphqlRateLimitedUntil > Date.now()) break;
        await waitMs(400);
      }
    } finally {
      try { if (popup && !popup.closed) popup.close(); } catch { /* ignore */ }
      captureWindowBusy = false;
    }
    const kinds = profileTimelineKinds(capturedTweetBodies);
    channelCaptureFailed = !(kinds.originals || kinds.reposts);
    try {
      console.info("MorphX profile capture ops", capturedGraphqlOps.slice(), {
        originals: kinds.originals,
        reposts: kinds.reposts,
        bodies: capturedTweetBodies.length,
        failed: channelCaptureFailed
      });
    } catch { /* ignore */ }
    void seenOps;
    if (channelCaptureFailed) readItems = new Map();
    if (viewMode === "read" && typeof renderReadList === "function") renderReadList(true);
    return !channelCaptureFailed;
  }

  async function openMyChannel() {
    let handle = detectMyHandleFromDom() || await fetchSignedInHandle() || storedMyHandle();
    if (!handle) {
      const promptText = viewMode === "mosaic"
        ? "Enter your X @handle to view your image channel:"
        : viewMode === "read"
          ? "Enter your X @handle to view your posts:"
          : "Enter your X @handle to view your video channel:";
      const entered = window.prompt(promptText, "");
      if (!entered) return;
      handle = entered.replace(/^@+/, "").trim();
      if (handle) { try { localStorage.setItem("xvt_my_handle", handle); } catch {} }
    }
    if (!handle) return;
    beginHomeSearchClear();
    if (viewMode === "watch") {
      openCreatorChannel(handle);
      return;
    }
    channelReadHandle = handle;
    channelCaptureFailed = false;
    try { sessionStorage.setItem("xvtChannelCapture", JSON.stringify({ handle: handle, at: Date.now() })); } catch { /* ignore */ }
    captureChannelFromX(handle);
    const url = myChannelUrl(handle, viewMode);
    if (url) navigateApp(url);
  }

  function resumeChannelCapture() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem("xvtChannelCapture") || "null"); } catch { saved = null; }
    const fromUrl = currentChannelHandle();
    const handle = saved && saved.handle ? String(saved.handle) : "";
    if (!handle || !fromUrl || handle.toLowerCase() !== String(fromUrl).toLowerCase()) return;
    if (saved.at && Date.now() - Number(saved.at) > 60000) return;
    channelReadHandle = handle;
    channelCaptureFailed = false;
    const started = Date.now();
    const tick = () => {
      drainGraphqlCaptures();
      mergeCapturedReadPosts();
      const kinds = profileTimelineKinds(capturedTweetBodies);
      if (kinds.originals || kinds.reposts) {
        channelCaptureFailed = false;
        try { console.info("MorphX profile capture ops", capturedGraphqlOps.slice(), kinds); } catch { /* ignore */ }
        if (viewMode === "read") renderReadList(true);
        return;
      }
      if (Date.now() - started < 15000) {
        setTimeout(tick, 400);
        return;
      }
      channelCaptureFailed = true;
      readItems = new Map();
      try { console.info("MorphX profile capture ops", capturedGraphqlOps.slice(), { originals: false, reposts: false, failed: true }); } catch { /* ignore */ }
      if (viewMode === "read") renderReadList(true);
    };
    tick();
  }

  function currentChannelHandle() {
    try {
      const u = new URL(location.href);
      if (u.pathname.startsWith("/search")) {
        const q = u.searchParams.get("q") || "";
        const m = q.match(/(?:^|\s)from:@?([A-Za-z0-9_]{1,15})(?:\s|$)/i);
        if (m) return m[1];
      }
      const pm = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
      if (pm && !["home", "explore", "notifications", "messages", "i", "search", "settings", "compose"].includes(pm[1].toLowerCase())) {
        return pm[1];
      }
    } catch {}
    return detectMyHandle();
  }

  function shareChannelLink(btn) {
    let handle = currentChannelHandle();
    if (!handle) {
      const entered = window.prompt("Enter your X @handle to copy a shareable channel link:", "");
      if (!entered) return;
      handle = entered.replace(/^@+/, "").trim();
      if (handle) { try { localStorage.setItem("xvt_my_handle", handle); } catch {} }
    }
    if (!handle) return;
    const url = `https://x.com/search?q=${encodeURIComponent("from:" + handle + " filter:native_video")}&f=live`;
    const flash = (msg) => {
      if (!btn) return;
      const prev = btn.textContent;
      btn.textContent = msg;
      setTimeout(() => { btn.textContent = prev; }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => flash("Copied @" + handle + " link!")).catch(() => {
        window.prompt("Copy channel link:", url);
      });
    } else {
      window.prompt("Copy channel link:", url);
    }
  }

  function openCreatorChannel(handle, opts) {
    dismissSavedFilter();
    const clean = String(handle || "").replace(/^@+/, "").trim();
    if (!clean || !/^[A-Za-z0-9_]{1,15}$/.test(clean)) return;
    // If the Watch Stage is open, close it without going back in history,
    // then navigate to the creator's video-only channel.
    if (mode === "theater") {
      leaveTheaterUI();
      theaterFrom = null;
      applyVisibility();
    }
    // A search for this person opens one list: their channel first, then
    // videos other people posted. Opening a video's author stays on their own videos.
    openChannelView(clean, opts && opts.fromSearch ? "mentions" : "from", opts);
  }

  function openChannelView(handle, mode, opts) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(clean)) return;
    if (opts && opts.fromSearch && searchField) searchField.value = "@" + clean;
    const queries = channelViewQueries(clean);
    const q = mode === "mentions" ? queries.mentions : queries.from;
    const feed = mode === "mentions" ? queries.mentionsFeed : queries.fromFeed;
    navigateApp("https://x.com/search?q=" + encodeURIComponent(q) + "&f=" + feed, "href");
  }

  /* GRAPHQL_READ_POLICY_START */
  const GRAPHQL_READ_MAX_ATTEMPTS = 3;
  const GRAPHQL_FEATURE_MAX_ATTEMPTS = 4;
  const TWEET_DETAIL_MAX_CONCURRENT = 2;
  const TWEET_DETAIL_MAX_PER_MINUTE = 12;

  function createGraphqlReadSession() {
    return { blockedOps: {}, blockedTweets: {}, minute: [] };
  }

  function graphqlBackoffMs(attempt) {
    const n = Math.max(0, Math.min(6, Number(attempt) || 0));
    return Math.min(8000, 400 * Math.pow(2, n));
  }

  function tweetDetailCacheKey(variables) {
    const vars = variables && typeof variables === "object" ? variables : {};
    return String(vars.focalTweetId || "") + "|" + String(vars.cursor || "");
  }

  function graphqlReadAttemptPlan(state) {
    const status = Number(state && state.status) || 0;
    const attempt = Number(state && state.attempt) || 0;
    const added = !!(state && state.added);
    if (status === 401 || status === 403) return { action: "block", backoffMs: 0 };
    if (added && attempt + 1 < GRAPHQL_FEATURE_MAX_ATTEMPTS) return { action: "retry-features", backoffMs: 0 };
    if (status >= 200 && status < 300) return { action: "done", backoffMs: 0 };
    if ((status === 0 || status === 429 || status >= 500) && attempt + 1 < GRAPHQL_READ_MAX_ATTEMPTS) {
      return { action: "backoff", backoffMs: graphqlBackoffMs(attempt) };
    }
    if (status === 404 || status === 400 || status === 422) return { action: "next-query", backoffMs: 0 };
    return { action: "stop", backoffMs: 0 };
  }

  function pruneTweetDetailMinute(session, now) {
    const cutoff = (Number(now) || 0) - 60000;
    session.minute = (session.minute || []).filter((stamp) => stamp > cutoff);
  }

  function graphqlReadGatePlan(session, state) {
    const name = String(state && state.name || "");
    const tweetId = String(state && state.tweetId || "");
    const now = Number(state && state.now) || 0;
    if (!session) return { fetch: true, reason: "" };
    if (graphqlReadOpBlocked(session, name)) return { fetch: false, reason: "blocked" };
    if (name === "TweetDetail" && tweetId && session.blockedTweets && session.blockedTweets[tweetId]) {
      return { fetch: false, reason: "blocked" };
    }
    if (name === "TweetDetail") {
      pruneTweetDetailMinute(session, now);
      if (session.minute.length >= TWEET_DETAIL_MAX_PER_MINUTE) return { fetch: false, reason: "throttled" };
    }
    return { fetch: true, reason: "" };
  }

  function noteGraphqlReadRequest(session, state) {
    if (!session || String(state && state.name || "") !== "TweetDetail") return;
    const now = Number(state && state.now) || 0;
    pruneTweetDetailMinute(session, now);
    session.minute.push(now);
  }

  function noteGraphqlReadResult(session, state) {
    if (!session) return;
    const status = Number(state && state.status) || 0;
    if (status !== 401 && status !== 403) return;
    const name = String(state && state.name || "");
    const tweetId = String(state && state.tweetId || "");
    if (name) session.blockedOps[name] = status;
    if (tweetId && name === "TweetDetail") session.blockedTweets[tweetId] = status;
  }

  function graphqlFolderReadOp(name) {
    return name === "BookmarkFoldersSlice" || name === "bookmarksAddToFolderFoldersQuery" || name === "BookmarkFolderTimeline";
  }

  function graphqlReadOpBlocked(session, name) {
    const op = String(name || "");
    if (!session || !session.blockedOps || !op) return false;
    return !!session.blockedOps[op];
  }

  function parseGraphqlRequestUrl(url) {
    const text = String(url || "");
    const match = text.match(/^https:\/\/((?:api\.x\.com\/graphql)|(?:x\.com\/i\/api\/graphql)|(?:twitter\.com\/i\/api\/graphql))\/([A-Za-z0-9_-]{8,})\/([A-Za-z0-9_]+)/i);
    if (!match) return null;
    let hasFeatures = false;
    try { hasFeatures = new URL(text).searchParams.has("features"); } catch { hasFeatures = /[?&]features=/.test(text); }
    return {
      host: "https://" + match[1] + "/",
      queryId: match[2],
      operation: match[3],
      hasFeatures: hasFeatures
    };
  }
  /* GRAPHQL_READ_POLICY_END */

  const graphqlReadSession = createGraphqlReadSession();
  const tweetDetailCache = new Map();
  const tweetDetailInflight = new Map();
  let tweetDetailActive = 0;
  const tweetDetailWaiters = [];

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function acquireTweetDetailSlot() {
    if (tweetDetailActive < TWEET_DETAIL_MAX_CONCURRENT) {
      tweetDetailActive++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      tweetDetailWaiters.push(() => {
        tweetDetailActive++;
        resolve();
      });
    });
  }

  function releaseTweetDetailSlot() {
    tweetDetailActive = Math.max(0, tweetDetailActive - 1);
    const next = tweetDetailWaiters.shift();
    if (next) next();
  }

  async function waitForTweetDetailBudget(tweetId) {
    for (let i = 0; i < 8; i++) {
      const gate = graphqlReadGatePlan(graphqlReadSession, { name: "TweetDetail", tweetId: tweetId, now: Date.now() });
      if (gate.fetch) return true;
      if (gate.reason === "blocked") return false;
      await waitMs(1000);
    }
    return false;
  }

  async function gqlTimelineRequest(name, variables) {
    try { await discoverXOpsFromBundles(); } catch { /* use fallback ids */ }
    let features = featuresForOperation(name) || channelTimelineFeatures();
    const toggles = togglesForOperation(name) || { withArticlePlainText: false };
    let vars = (name === "TweetDetail" || name === "SearchByRawQuery" || name === "SearchTimeline")
      ? relayProvidersForOperation(name, Object.assign({}, variables || {}))
      : Object.assign({}, variables || {});
    let last = { httpStatus: 0, body: null };
    const tweetId = name === "TweetDetail" ? String(vars.focalTweetId || "") : "";
    for (const id of opIds(name)) {
      for (let attempt = 0; attempt < GRAPHQL_FEATURE_MAX_ATTEMPTS; attempt++) {
        if (name === "TweetDetail") noteGraphqlReadRequest(graphqlReadSession, { name: name, now: Date.now() });
        try { last = await gqlOnce(id, name, vars, "GET", features, toggles); }
        catch { last = { httpStatus: 0, body: null }; }
        const status = last && last.httpStatus;
        let added = false;
        if (status !== 401 && status !== 403) {
          const missing = missingFeatureNames(last.body);
          for (const flag of missing) {
            if (!Object.prototype.hasOwnProperty.call(features, flag)) {
              features[flag] = false;
              added = true;
            }
          }
          const missingVars = missingVariableNames(last.body);
          for (const key of missingVars) {
            if (!Object.prototype.hasOwnProperty.call(vars, key)) {
              vars[key] = fillMissingGraphqlVariable(key);
              added = true;
            }
          }
        }
        const plan = graphqlReadAttemptPlan({ status: status, attempt: attempt, added: added });
        if (plan.action === "retry-features") continue;
        if (plan.action === "backoff") {
          await waitMs(plan.backoffMs);
          continue;
        }
        if (plan.action === "block") break;
        if (plan.action === "done") return last;
        if (plan.action === "next-query") break;
        return last;
      }
    }
    if (last && (last.httpStatus === 401 || last.httpStatus === 403)) {
      noteGraphqlReadResult(graphqlReadSession, { name: name, tweetId: tweetId, status: last.httpStatus });
    }
    return last;
  }

  async function gqlTimeline(name, variables) {
    const tweetId = name === "TweetDetail" ? String(variables && variables.focalTweetId || "") : "";
    const cacheKey = name === "TweetDetail" ? tweetDetailCacheKey(variables) : "";
    if (name === "TweetDetail" && cacheKey !== "|") {
      if (tweetDetailCache.has(cacheKey)) return tweetDetailCache.get(cacheKey);
      if (tweetDetailInflight.has(cacheKey)) return tweetDetailInflight.get(cacheKey);
    }
    const gate = graphqlReadGatePlan(graphqlReadSession, { name: name, tweetId: tweetId, now: Date.now() });
    if (!gate.fetch && gate.reason === "blocked") return { httpStatus: graphqlReadSession.blockedOps[name] || 401, body: null };
    const run = (async () => {
      if (name === "TweetDetail") {
        const allowed = await waitForTweetDetailBudget(tweetId);
        if (!allowed) return { httpStatus: graphqlReadSession.blockedOps.TweetDetail || 429, body: null };
        await acquireTweetDetailSlot();
      }
      try {
        const result = await gqlTimelineRequest(name, variables);
        if (name === "TweetDetail" && cacheKey !== "|" && result && result.httpStatus >= 200 && result.httpStatus < 300) {
          tweetDetailCache.set(cacheKey, result);
        }
        return result;
      } finally {
        if (name === "TweetDetail") releaseTweetDetailSlot();
      }
    })();
    if (name === "TweetDetail" && cacheKey !== "|") tweetDetailInflight.set(cacheKey, run);
    try {
      return await run;
    } finally {
      if (name === "TweetDetail" && cacheKey !== "|") tweetDetailInflight.delete(cacheKey);
    }
  }

  async function loadOwnChannelVideos(profile) {
    const handle = profile.handle;
    const variables = {
      userId: profile.userId,
      count: 20,
      includePromotedContent: false,
      withClientEventToken: false,
      withBirdwatchNotes: false,
      withVoice: true
    };
    for (const name of ["UserMedia", "UserTweets", "UserOriginalsTimeline"]) {
      const res = await gqlTimeline(name, variables);
      const videos = studioVideosFromTimeline(res && res.body, handle);
      if (videos.length) return videos;
    }
    const search = await gqlTimeline("SearchTimeline", {
      rawQuery: "from:" + handle + " filter:native_video",
      count: 20,
      querySource: "typed_query",
      product: "Latest"
    });
    return studioVideosFromTimeline(search && search.body, handle);
  }

  // "yes" has a video, "no" is an empty timeline, "unknown" is a failed request.
  async function channelVideoVerdict(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    let res = null;
    try {
      res = await gql("UserByScreenName", { screen_name: clean, withSafetyModeUserFields: true }, "GET");
    } catch { return "unknown"; }
    const profile = channelProfileFromBody(res && res.body);
    if (!profile.userId || !profile.handle || profile.handle.toLowerCase() !== clean.toLowerCase()) return "unknown";
    const media = await gqlTimeline("UserMedia", {
      userId: profile.userId,
      count: 20,
      includePromotedContent: false,
      withClientEventToken: false,
      withBirdwatchNotes: false,
      withVoice: true
    });
    const status = media && media.httpStatus;
    if (!status || status < 200 || status >= 300) return "unknown";
    const videos = studioVideosFromTimeline(media.body, profile.handle);
    return videos.length ? "yes" : "no";
  }

  async function loadChannelSuggestions(profile, videos) {
    if ((videos || []).filter((video) => video && video.id).length >= 2) return [];
    const term = channelSuggestionTerm(profile);
    let people = [];
    try { people = await fetchChannelMatches(term); } catch { people = []; }
    const candidates = channelSuggestionPlan(profile, videos, people);
    const kept = [];
    for (const person of candidates) {
      let verdict = "unknown";
      try { verdict = await channelVideoVerdict(person.handle); } catch { verdict = "unknown"; }
      if (verdict === "no") continue;
      kept.push(person);
      if (kept.length >= 4) break;
    }
    return kept;
  }

  async function loadChannelLead(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    let profile = { handle: clean, name: "", avatar: "", userId: "" };
    try { discoverXFolderOps(); } catch { /* ignore */ }
    let res = null;
    try {
      res = await gql("UserByScreenName", { screen_name: clean, withSafetyModeUserFields: true }, "GET");
    } catch { res = null; }
    const parsed = channelProfileFromBody(res && res.body);
    if (parsed.userId && parsed.handle && parsed.handle.toLowerCase() === clean.toLowerCase()) profile = parsed;
    let videos = [];
    if (profile.userId) {
      try { videos = await loadOwnChannelVideos(profile); } catch { videos = []; }
    }
    return channelLeadPlan(profile, videos);
  }

  async function refreshChannelLead() {
    const token = ++channelLeadToken;
    const plan = channelViewPlan(searchQueryFromLocation());
    if (!plan.show || plan.mode !== "mentions") {
      channelLeadProfile = null;
      channelLeadVideos = [];
      channelLeadSuggestions = [];
      paintChannelLead();
      return;
    }
    if (searchField && !String(searchField.value || "").trim()) searchField.value = "@" + plan.handle;
    const loaded = await loadChannelLead(plan.handle);
    if (token !== channelLeadToken) return;
    channelLeadProfile = loaded.channel;
    channelLeadVideos = loaded.videos || [];
    channelLeadSuggestions = [];
    if (searchField && loaded.channel && loaded.channel.handle) {
      const typed = String(searchField.value || "").replace(/^@+/, "").trim();
      if (!typed || typed.toLowerCase() === loaded.channel.handle.toLowerCase()) {
        searchField.value = "@" + loaded.channel.handle;
      }
    }
    paintChannelLead();
    if ((loaded.videos || []).length >= 2 || !loaded.channel) return;
    let suggestions = [];
    try { suggestions = await loadChannelSuggestions(loaded.channel, loaded.videos || []); }
    catch { suggestions = []; }
    if (token !== channelLeadToken) return;
    channelLeadSuggestions = suggestions;
    paintChannelLead();
  }

  function paintChannelLead() {
    if (!channelLead) return;
    const live = !savedFilter && !xFolderView;
    const plan = live ? channelLeadPlan(channelLeadProfile, channelLeadVideos) : { show: false, channel: null, videos: [] };
    const pinned = !!(plan.show && plan.channel && isPinned(plan.channel.handle));
    const videoKey = (plan.videos || []).map((video) => video.id).join(",");
    const suggestKey = (live ? channelLeadSuggestions : []).map((person) => person.handle).join(",");
    const key = plan.show && plan.channel
      ? [plan.channel.handle, plan.channel.name, plan.channel.avatar, videoKey, suggestKey, pinned ? "1" : "0"].join("|")
      : "";
    if (key === channelLeadKey && (key || channelLead.hidden)) return;
    channelLeadKey = key;
    channelLead.replaceChildren();
    if (!plan.show || !plan.channel) {
      channelLead.hidden = true;
      return;
    }
    const channel = plan.channel;
    const pin = el("button", {
      class: "xvt-btn xvt-pin-toggle xvt-channel-lead-pin" + (pinned ? " xvt-pinned-on" : ""),
      type: "button",
      text: pinned ? "Pinned ✓" : "Pin @" + channel.handle,
      title: pinned ? "Unpin @" + channel.handle : "Pin @" + channel.handle + "'s channel",
      "aria-pressed": pinned ? "true" : "false"
    });
    pin.addEventListener("click", () => {
      togglePin(channel.handle, { name: channel.name, avatar: channel.avatar });
    });
    const avatar = el("img", { class: "xvt-channel-lead-avatar", alt: "", referrerpolicy: "no-referrer" });
    if (channel.avatar) avatar.src = channel.avatar;
    else avatar.hidden = true;
    const shownName = channel.name && channel.name.toLowerCase() !== channel.handle.toLowerCase() ? channel.name : "";
    channelLead.append(el("div", { class: "xvt-channel-lead-card" }, [
      avatar,
      el("div", { class: "xvt-channel-lead-copy" }, [
        shownName ? el("div", { class: "xvt-channel-lead-name", text: shownName }) : null,
        el("div", { class: "xvt-channel-lead-handle", text: "@" + channel.handle })
      ]),
      pin
    ]));
    if (!plan.videos || !plan.videos.length) {
      channelLead.append(el("p", {
        class: "xvt-channel-lead-empty",
        text: "No videos from this account yet."
      }));
    }
    const suggestions = live ? channelLeadSuggestions : [];
    if (suggestions.length) {
      const list = el("div", { class: "xvt-channel-suggest-list" });
      for (const person of suggestions) {
        const face = el("img", { class: "xvt-channel-match-avatar", alt: "", referrerpolicy: "no-referrer" });
        if (person.avatar) face.src = person.avatar;
        else face.hidden = true;
        const label = person.name && person.name.toLowerCase() !== person.handle.toLowerCase()
          ? person.name
          : "@" + person.handle;
        const btn = el("button", {
          class: "xvt-channel-match",
          type: "button",
          title: "Videos from @" + person.handle
        }, [
          face,
          el("span", { class: "xvt-channel-match-copy" }, [
            el("span", { class: "xvt-channel-match-name", text: label }),
            el("span", { class: "xvt-channel-match-handle", text: "@" + person.handle })
          ])
        ]);
        if (!person.name || person.name.toLowerCase() === person.handle.toLowerCase()) {
          const handleLine = btn.querySelector(".xvt-channel-match-handle");
          if (handleLine) handleLine.hidden = true;
        }
        btn.addEventListener("click", () => openCreatorChannel(person.handle, { fromSearch: true }));
        list.append(btn);
      }
      channelLead.append(el("div", { class: "xvt-channel-suggest", "aria-label": "Did you mean" }, [
        el("span", { class: "xvt-channel-suggest-label", text: "Did you mean" }),
        list
      ]));
    }
    channelLead.hidden = false;
    if (featured) {
      featured.hidden = true;
      featured.replaceChildren();
      featuredKey = "";
    }
    if (emptyMsg) emptyMsg.hidden = true;
    placeLeadVideos();
  }

  function placeLeadVideos() {
    if (!grid) return;
    const show = channelLead && !channelLead.hidden && !savedFilter && !xFolderView;
    const videos = show ? filterWatchItemsByLength(channelLeadVideos, watchLengthFilter) : [];
    const existing = Array.from(grid.querySelectorAll(":scope > .xvt-lead-video"));
    const want = videos.map((video) => String(video.id));
    const have = existing.map((node) => node.dataset.xvtId);
    if (have.length === want.length && have.every((id, index) => id === want[index])) {
      for (let i = existing.length - 1; i >= 0; i--) grid.prepend(existing[i]);
      for (const id of want) renderedIds.add(id);
      return;
    }
    for (const node of existing) {
      renderedIds.delete(node.dataset.xvtId);
      node.remove();
    }
    for (let i = videos.length - 1; i >= 0; i--) {
      const card = buildCard(videos[i], i === 0 ? "LATEST" : "");
      card.classList.add("xvt-lead-video");
      grid.prepend(card);
      renderedIds.add(String(videos[i].id));
    }
  }

  async function lookupScreenName(handle) {
    const wanted = String(handle || "").replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(wanted)) return "";
    try { discoverXFolderOps(); } catch { /* ignore */ }
    let res = null;
    try {
      res = await gql("UserByScreenName", { screen_name: wanted, withSafetyModeUserFields: true }, "GET");
    } catch { return ""; }
    const profile = studioProfileFromBody(res && res.body);
    if (!profile.userId || !profile.handle) return "";
    if (profile.handle.toLowerCase() !== wanted.toLowerCase()) return "";
    return profile.handle;
  }

  function buildSearchFiltersPanel() {
    searchTimePills = [];
    const timeRow = el("div", { class: "xvt-search-filter-pills", role: "group", "aria-label": "Time" });
    for (const value of ["any", "live", "1h", "24h", "7d"]) {
      if (value === "live") {
        searchLiveNowBtn = el("button", {
          class: "xvt-search-filter-pill xvt-search-live-now", type: "button",
          title: "Search live broadcasts", "aria-label": "Live now", "aria-pressed": "false"
        }, [
          el("span", { class: "xvt-search-live-dot", "aria-hidden": "true" }),
          el("span", { text: "Live now" })
        ]);
        searchLiveNowBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const on = !searchLiveNowBtn.classList.contains("xvt-on");
          searchLiveNowBtn.classList.toggle("xvt-on", on);
          searchLiveNowBtn.setAttribute("aria-pressed", on ? "true" : "false");
          searchFilters = normalizeSearchFilters(Object.assign({}, searchFilters, { liveNow: on }));
          persistSearchFilters();
          renderSearchFilterChip();
        });
        timeRow.append(searchLiveNowBtn);
        continue;
      }
      const label = value === "any" ? "Any" : value;
      const btn = el("button", {
        class: "xvt-search-filter-pill", type: "button", text: label,
        "data-time": value, "aria-pressed": value === "any" ? "true" : "false"
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        for (const pill of searchTimePills) {
          const on = pill.value === value;
          pill.node.classList.toggle("xvt-on", on);
          pill.node.setAttribute("aria-pressed", on ? "true" : "false");
        }
      });
      searchTimePills.push({ value: value, node: btn });
      timeRow.append(btn);
    }
    searchLocationInput = el("input", {
      class: "xvt-search-location", type: "text",
      placeholder: "City or state (e.g. Denver, CO)",
      "aria-label": "Location", autocomplete: "off"
    });
    searchLocationInput.addEventListener("input", () => {
      if (sanitizeSearchLocation(searchLocationInput.value) && searchNearMeBtn) {
        searchNearMeBtn.classList.remove("xvt-on");
        searchNearMeBtn.setAttribute("aria-pressed", "false");
      }
    });
    searchLocationInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        closeSearchFiltersPanel(true);
        runSearchFromFields();
      }
    });
    searchLocationClear = el("button", {
      class: "xvt-search-location-clear", type: "button",
      title: "Clear location", "aria-label": "Clear location", text: "×"
    });
    searchLocationClear.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (searchLocationInput) searchLocationInput.value = "";
      searchLocationInput && searchLocationInput.focus();
    });
    searchNearMeBtn = el("button", {
      class: "xvt-search-filter-pill xvt-search-near-me", type: "button", text: "Near me",
      title: "Search posts near your current location", "aria-label": "Near me", "aria-pressed": "false"
    });
    searchNearMeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const on = !searchNearMeBtn.classList.contains("xvt-on");
      searchNearMeBtn.classList.toggle("xvt-on", on);
      searchNearMeBtn.setAttribute("aria-pressed", on ? "true" : "false");
      if (on && searchLocationInput) searchLocationInput.value = "";
    });
    const locationRow = el("div", { class: "xvt-search-location-row" }, [
      searchNearMeBtn,
      searchLocationInput,
      searchLocationClear
    ]);
    const clearBtn = el("button", { class: "xvt-btn xvt-search-filter-clear", type: "button", text: "Clear" });
    const applyBtn = el("button", { class: "xvt-btn xvt-btn-primary xvt-search-filter-apply", type: "button", text: "Apply" });
    clearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearActiveSearchFilters(true);
    });
    applyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeSearchFiltersPanel(true);
      runSearchFromFields();
    });
    searchFiltersPanel = el("div", {
      class: "xvt-search-filters", hidden: "", role: "dialog", "aria-label": "Search filters"
    }, [
      el("div", { class: "xvt-search-filter-label", text: "Time" }),
      timeRow,
      el("div", { class: "xvt-search-filter-label", text: "Location" }),
      locationRow,
      el("div", { class: "xvt-search-filter-actions" }, [clearBtn, applyBtn])
    ]);
    searchFiltersPanel.addEventListener("click", (e) => e.stopPropagation());
    searchFiltersPanel.addEventListener("mousedown", (e) => e.stopPropagation());
    return searchFiltersPanel;
  }

  function syncSearchFiltersPanel() {
    const next = normalizeSearchFilters(searchFilters);
    for (const pill of searchTimePills) {
      const on = pill.value === next.time;
      pill.node.classList.toggle("xvt-on", on);
      pill.node.setAttribute("aria-pressed", on ? "true" : "false");
    }
    if (searchLocationInput) searchLocationInput.value = next.location;
    if (searchNearMeBtn) {
      searchNearMeBtn.classList.toggle("xvt-on", !!next.nearMe);
      searchNearMeBtn.setAttribute("aria-pressed", next.nearMe ? "true" : "false");
    }
    if (searchLiveNowBtn) {
      searchLiveNowBtn.classList.toggle("xvt-on", !!next.liveNow);
      searchLiveNowBtn.setAttribute("aria-pressed", next.liveNow ? "true" : "false");
    }
    if (searchLocationClear) searchLocationClear.hidden = false;
  }

  function placeSearchFiltersPanel() {
    if (!searchFiltersPanel || !searchFormEl) return;
    const margin = 8;
    const rect = searchFormEl.getBoundingClientRect();
    const maxWidth = window.innerWidth - margin * 2;
    const preferred = window.innerWidth < 600 ? maxWidth : Math.max(rect.width, 280);
    const width = Math.min(preferred, maxWidth);
    let left = window.innerWidth < 600 ? margin : rect.left;
    if (left < margin) left = margin;
    if (left + width > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - margin - width);
    const top = Math.min(rect.bottom + 6, window.innerHeight - margin - 48);
    searchFiltersPanel.style.position = "fixed";
    searchFiltersPanel.style.left = left + "px";
    searchFiltersPanel.style.top = top + "px";
    searchFiltersPanel.style.width = width + "px";
    searchFiltersPanel.style.right = "auto";
    searchFiltersPanel.style.maxHeight = Math.max(180, window.innerHeight - top - margin) + "px";
  }

  function openSearchFiltersPanel() {
    if (!searchFiltersPanel) return;
    searchFiltersOpen = true;
    syncSearchFiltersPanel();
    searchFiltersPanel.hidden = false;
    if (searchFormEl) searchFormEl.classList.add("xvt-search-open");
    placeSearchFiltersPanel();
  }

  function closeSearchFiltersPanel(commit) {
    if (commit) applySearchFiltersFromPanel();
    searchFiltersOpen = false;
    if (searchFiltersPanel) searchFiltersPanel.hidden = true;
    if (searchFormEl) searchFormEl.classList.remove("xvt-search-open");
  }

  function renderSearchFilterChip() {
    if (!searchFilterChip) return;
    const label = searchFilterChipLabel(searchFilters);
    const on = !!label;
    searchFilterChip.hidden = !on;
    if (searchFilterChipText) searchFilterChipText.textContent = label;
    if (searchFormEl) searchFormEl.classList.toggle("xvt-search-filtered", on);
    if (searchField) {
      searchField.title = on ? "Filters: " + label : "";
    }
  }

  function visibleFeedItems(list) {
    return filterItemsByTime(list, searchFilters.time);
  }

  function visibleWatchItems(list) {
    return filterWatchItemsByLength(visibleFeedItems(list), watchLengthFilter);
  }

  function liveTimeFilterOn() {
    return normalizeSearchTime(searchFilters.time) !== "any";
  }

  function watchLengthFilterOn() {
    return normalizeWatchLengthFilter(watchLengthFilter) !== "all";
  }

  function buildWatchLengthBar() {
    const group = el("div", { class: "xvt-watch-length-group", role: "group", "aria-label": "Video length" });
    watchLengthButtons = {};
    for (const option of WATCH_LENGTH_FILTERS) {
      const btn = el("button", {
        class: "xvt-watch-length-btn" + (option.id === "all" ? " xvt-on" : ""),
        type: "button",
        text: option.label,
        "aria-pressed": option.id === "all" ? "true" : "false",
        "data-length": option.id
      });
      btn.addEventListener("click", () => setWatchLengthFilter(option.id));
      watchLengthButtons[option.id] = btn;
      group.append(btn);
    }
    return el("div", {
      class: "xvt-watch-length",
      id: "xvt-watch-length",
      "aria-label": "Video length"
    }, [group]);
  }

  function syncWatchLengthBar() {
    const active = normalizeWatchLengthFilter(watchLengthFilter);
    for (const option of WATCH_LENGTH_FILTERS) {
      const btn = watchLengthButtons[option.id];
      if (!btn) continue;
      const on = option.id === active;
      btn.classList.toggle("xvt-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function setWatchLengthFilter(next) {
    const kind = normalizeWatchLengthFilter(next);
    watchLengthFilter = kind;
    syncWatchLengthBar();
    renderedIds = new Set();
    if (grid) grid.replaceChildren();
    featuredDirty = true;
    savedSig = "";
    scheduleRender();
  }

  function clearActiveSearchFilters(rerun) {
    const keyword = searchField ? displaySearchKeyword(searchField.value) : searchFilters.keyword;
    searchFilters = clearSearchFilters({ keyword: keyword });
    persistSearchFilters();
    renderSearchFilterChip();
    syncSearchFiltersPanel();
    closeSearchFiltersPanel(false);
    if (searchField) searchField.value = keyword;
    renderedIds = new Set();
    if (grid) grid.replaceChildren();
    featuredDirty = true;
    if (rerun && location.pathname.indexOf("/search") === 0) runSearchFromFields();
    else scheduleRender();
  }

  function persistSearchFilters() {
    if (homeSearchClearActive()) {
      searchFilters = emptySearchFilters();
      if (searchField) searchField.value = "";
      ssSet(SEARCH_FILTERS_STORE, searchFilters);
      return;
    }
    const keyword = searchField ? displaySearchKeyword(searchField.value) : displaySearchKeyword(searchFilters.keyword);
    searchFilters = normalizeSearchFilters(Object.assign({}, searchFilters, { keyword: keyword }));
    ssSet(SEARCH_FILTERS_STORE, searchFilters);
  }

  function restoreSearchFilters() {
    if (homeSearchClearActive()) {
      searchFilters = emptySearchFilters();
      if (searchField) searchField.value = "";
      ssSet(SEARCH_FILTERS_STORE, searchFilters);
      return;
    }
    const stored = ssGet(SEARCH_FILTERS_STORE);
    searchFilters = normalizeSearchFilters(stored || emptySearchFilters());
    const fromUrl = parseSearchFiltersFromQuery(searchQueryFromLocation());
    if (fromUrl.nearMe) {
      searchFilters.nearMe = true;
      searchFilters.location = "";
    } else if (fromUrl.location) {
      searchFilters.location = fromUrl.location;
      searchFilters.nearMe = false;
    }
    if (fromUrl.time !== "any" && searchFilters.time === "any") searchFilters.time = fromUrl.time;
    if (fromUrl.liveNow) searchFilters.liveNow = true;
    if (!searchFilters.keyword) {
      const rawKeyword = fromUrl.keyword || displaySearchKeyword(searchQueryFromLocation());
      searchFilters.keyword = stripSearchPlaceTerm(rawKeyword, searchFilters.location);
    }
    const mosaicKeyword = displaySearchKeyword(searchQueryFromLocation()).replace(/\bmin_faves:\d+\b/ig, "").replace(/\bmin_retweets:\d+\b/ig, "").trim();
    if (typeof viewMode !== "undefined" && viewMode === "mosaic" && !mosaicKeyword) {
      searchFilters.keyword = "";
      if (searchField) searchField.value = "";
    }
  }

  function syncSearchFieldFromLocation() {
    if (!searchField) return;
    if (homeSearchClearActive()) {
      searchField.value = "";
      return;
    }
    const typed = displaySearchKeyword(searchField.value);
    if (typed) return;
    const fromUrl = stripSearchPlaceTerm(displaySearchKeyword(searchQueryFromLocation()), searchFilters.location);
    const keyword = searchFilters.keyword || fromUrl;
    if (keyword) searchField.value = keyword;
  }

  function readHomeSearchClearHold() {
    const stored = ssGet(SS_HOME_SEARCH_CLEAR);
    return stored && typeof stored === "object" ? stored : null;
  }

  function homeSearchClearActive() {
    const stored = readHomeSearchClearHold();
    const held = homeSearchHydrationHold({
      held: !!(stored && stored.at),
      at: stored && stored.at,
      now: Date.now(),
      path: location.pathname + location.search,
      pathname: location.pathname,
      query: searchQueryFromLocation(),
      fromQuery: stored && stored.fromQuery,
      userEdited: !!(stored && stored.userEdited)
    });
    if (!held && stored) ssDel(SS_HOME_SEARCH_CLEAR);
    return held;
  }

  function beginHomeSearchClear() {
    const fromQuery = searchQueryFromLocation() || (searchField ? displaySearchKeyword(searchField.value) : "") || (searchFilters && searchFilters.keyword) || "";
    ssSet(SS_HOME_SEARCH_CLEAR, { at: Date.now(), fromQuery: fromQuery });
    if (searchField) searchField.value = "";
    searchFilters = emptySearchFilters();
    persistSearchFilters();
    renderSearchFilterChip();
    syncSearchFiltersPanel();
    closeSearchFiltersPanel(false);
  }

  function releaseHomeSearchClear() {
    ssDel(SS_HOME_SEARCH_CLEAR);
  }

  function readSearchFiltersFromPanel() {
    const location = searchLocationInput ? sanitizeSearchLocation(searchLocationInput.value) : searchFilters.location;
    const nearMe = !!(searchNearMeBtn && searchNearMeBtn.classList.contains("xvt-on")) && !location;
    let time = searchFilters.time;
    for (const pill of searchTimePills) {
      if (pill.node.classList.contains("xvt-on")) time = pill.value;
    }
    return normalizeSearchFilters({
      time: time,
      location: nearMe ? "" : location,
      nearMe: nearMe,
      liveNow: searchLiveNowBtn ? searchLiveNowBtn.classList.contains("xvt-on") : !!searchFilters.liveNow,
      keyword: searchField ? searchField.value : searchFilters.keyword
    });
  }

  function applySearchFiltersFromPanel() {
    if (searchFiltersOpen) searchFilters = readSearchFiltersFromPanel();
    persistSearchFilters();
    renderSearchFilterChip();
    syncSearchFiltersPanel();
  }

  function runSearchFromFields() {
    releaseHomeSearchClear();
    applySearchFiltersFromPanel();
    const raw = searchField ? searchField.value : "";
    if (viewMode === "mosaic") submitMosaicSearch(raw);
    else if (viewMode === "read") submitReadSearch(raw);
    else submitVideoSearch(raw);
  }

  function filteredSearchActive() {
    return searchFiltersActive(searchFilters);
  }

  function navigateFilteredSearch(raw, mode) {
    if (searchFiltersOpen) searchFilters = readSearchFiltersFromPanel();
    persistSearchFilters();
    const liveNow = !!searchFilters.liveNow || !!(searchLiveNowBtn && searchLiveNowBtn.classList.contains("xvt-on"));
    if (liveNow && !searchFilters.liveNow) {
      searchFilters = normalizeSearchFilters(Object.assign({}, searchFilters, { liveNow: true }));
      persistSearchFilters();
    }
    const query = buildFilteredSearchQuery({
      keyword: raw,
      time: searchFilters.time,
      location: searchFilters.location,
      nearMe: searchFilters.nearMe,
      liveNow: liveNow,
      mode: mode,
      now: Date.now()
    });
    if (!query) {
      navigateApp("https://x.com/home");
      return;
    }
    navigateApp(searchFilterUrl(query, searchFilters, "live"));
  }

  async function submitVideoSearch(raw) {
    if (filteredSearchActive()) {
      navigateFilteredSearch(raw, "watch");
      return;
    }
    const plan = videoSearchPlan(raw);
    if (plan.kind === "videos") {
      navigateApp("https://x.com/search?q=" + encodeURIComponent(plan.query) + "&f=live");
      return;
    }
    const found = await lookupScreenName(plan.handle);
    if (plan.kind === "maybe-channel" && !found) {
      navigateApp("https://x.com/search?q=" + encodeURIComponent(plan.query) + "&f=live");
      return;
    }
    openCreatorChannel(found || plan.handle, { fromSearch: true });
  }

  function submitReadSearch(raw) {
    if (filteredSearchActive()) {
      navigateFilteredSearch(raw, "read");
      return;
    }
    const plan = readSearchPlan(raw);
    if (plan.kind === "profile") {
      navigateApp("https://x.com/" + encodeURIComponent(plan.handle));
      return;
    }
    if (plan.kind === "home") {
      navigateApp("https://x.com/home");
      return;
    }
    navigateApp("https://x.com/search?q=" + encodeURIComponent(plan.query) + "&f=live");
  }

  function submitMosaicSearch(raw) {
    if (filteredSearchActive()) {
      navigateFilteredSearch(raw, "mosaic");
      return;
    }
    submitReadSearch(raw);
  }

  function searchQueryFromLocation() {
    try {
      const url = new URL(location.href);
      if (!url.pathname.startsWith("/search")) return "";
      return url.searchParams.get("q") || "";
    } catch { return ""; }
  }

  function renderChannelMatchBar(users) {
    if (!channelMatchBar || !channelMatchList) return;
    const list = Array.isArray(users) ? users : [];
    channelMatchList.replaceChildren();
    if (!list.length) {
      channelMatchBar.hidden = true;
      return;
    }
    for (const user of list) {
      const avatar = el("img", { class: "xvt-channel-match-avatar", alt: "", referrerpolicy: "no-referrer" });
      if (user.avatar) avatar.src = user.avatar;
      else avatar.hidden = true;
      const label = user.name && user.name.toLowerCase() !== user.handle.toLowerCase()
        ? user.name
        : "@" + user.handle;
      const btn = el("button", {
        class: "xvt-channel-match",
        type: "button",
        title: "Videos from @" + user.handle
      }, [
        avatar,
        el("span", { class: "xvt-channel-match-copy" }, [
          el("span", { class: "xvt-channel-match-name", text: label }),
          el("span", { class: "xvt-channel-match-handle", text: "@" + user.handle })
        ])
      ]);
      if (!user.name || user.name.toLowerCase() === user.handle.toLowerCase()) {
        const handleLine = btn.querySelector(".xvt-channel-match-handle");
        if (handleLine) handleLine.hidden = true;
      }
      btn.addEventListener("click", () => openCreatorChannel(user.handle, { fromSearch: true }));
      channelMatchList.append(btn);
    }
    channelMatchBar.hidden = false;
    markScrollRows();
  }

  async function fetchChannelMatches(term) {
    const q = String(term || "").trim();
    if (!q) return [];
    try { discoverXFolderOps(); } catch { /* ignore */ }
    const query = new URLSearchParams({
      q: q,
      src: "search_box",
      result_type: "users"
    });
    const headers = {
      authorization: "Bearer " + (xBearer || X_WEB_BEARER),
      "x-csrf-token": readCt0(),
      "x-twitter-auth-type": "OAuth2Session",
      "x-twitter-active-user": "yes",
      accept: "application/json"
    };
    let res = null;
    for (const url of [
      "https://x.com/i/api/1.1/search/typeahead.json?" + query,
      "https://api.x.com/1.1/search/typeahead.json?" + query
    ]) {
      try { res = await fetch(url, { method: "GET", credentials: "include", headers }); }
      catch { res = null; }
      if (res && res.ok) break;
    }
    if (!res || !res.ok) return [];
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return channelMatchesFromTypeahead(body);
  }

  async function refreshChannelMatches() {
    const token = ++channelMatchToken;
    const query = searchQueryFromLocation();
    refreshChannelLead();
    const plan = videoSearchPlan(query);
    if (!query || plan.kind === "channel" || channelViewPlan(query).show) {
      renderChannelMatchBar([]);
      return;
    }
    const term = displaySearchKeyword(query);
    let users = [];
    try { users = await fetchChannelMatches(term); } catch { users = []; }
    if (token !== channelMatchToken) return;
    renderChannelMatchBar(users);
  }

  function buildCard(item, badge) {
    const thumbImg = el("img", { class: "xvt-thumb-img", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    if (item.poster) thumbImg.src = item.poster;
    else thumbImg.hidden = true;
    const liveFallback = el("span", { class: "xvt-thumb-live-fallback", text: "Live, open on X" });
    if (item.poster || !(item.live || item.broadcastBadge === "LIVE")) liveFallback.hidden = true;
    const dur = el("span", { class: "xvt-duration", text: item.duration || "" });
    if (!item.duration) dur.hidden = true;
    const badgeText = item.broadcastBadge || (item.live ? "LIVE" : "");
    const liveBadge = el("span", { class: "xvt-live-badge" + (badgeText === "BROADCAST" ? " xvt-broadcast-badge" : ""), text: badgeText || "LIVE" });
    if (!badgeText) liveBadge.hidden = true;
    if (badgeText === "LIVE") liveBadge.textContent = "Live, open on X";
    const captionPanel = el("div", {
      class: "xvt-card-caption",
      hidden: "",
      text: String(item.captionFull || item.caption || "").trim()
    });
    const thumb = el("div", { class: "xvt-thumb" }, [
      thumbImg,
      liveFallback,
      el("span", { class: "xvt-thumb-play" }, [iconPlay()]),
      liveBadge,
      dur,
      badge ? el("span", { class: "xvt-feature-badge" + (badge === "MOST RECENT" || badge === "LATEST" ? " xvt-feature-badge-recent" : ""), text: badge }) : null,
      captionPanel
    ]);

    const av = el("img", { class: "xvt-avatar", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    if (item.avatar) av.src = item.avatar;

    const authorLines = cardAuthorLines(item);
    const authorEl = el("div", { class: "xvt-card-author", text: authorLines.author });
    if (!authorLines.author) authorEl.hidden = true;
    if (item.handle) {
      const channelTitle = `More videos from ${item.handle}`;
      av.classList.add("xvt-channel-link");
      av.title = channelTitle;
      authorEl.classList.add("xvt-channel-link");
      authorEl.title = channelTitle;
      const onChannelClick = (e) => { e.stopPropagation(); openCreatorChannel(item.handle); };
      av.addEventListener("click", onChannelClick);
      authorEl.addEventListener("click", onChannelClick);
    }

    const fullCaption = String(item.captionFull || item.caption || "").trim();
    const title = el("div", {
      class: "xvt-card-title",
      text: item.caption || `Video from ${authorLines.author || item.handle || "this post"}`,
      title: fullCaption || ""
    });
    const translateBtn = el("button", {
      class: "xvt-translate", type: "button", hidden: "", text: "Translate"
    });
    translateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      onTranslateClick(item);
    });
    const meta = el("div", { class: "xvt-meta" }, [
      title,
      translateBtn,
      authorEl,
      el("div", { class: "xvt-card-sub", text: authorLines.sub, hidden: authorLines.sub ? null : "" })
    ]);

    const saveBtn = el("button", {
      class: "xvt-card-action xvt-card-save", type: "button",
      title: "Save to a category", "aria-label": "Save to a category"
    }, [iconFolder()]);
    saveBtn.addEventListener("click", (e) => { e.stopPropagation(); openSaveMenu(saveBtn, item); });
    const markBtn = el("button", {
      class: "xvt-card-action xvt-card-xbookmark", type: "button",
      title: "Bookmark on X", "aria-label": "Bookmark on X", "aria-pressed": "false"
    }, [iconBookmark()]);
    markBtn.addEventListener("click", (e) => { e.stopPropagation(); bookmarkItem(item, markBtn); });
    const moreBtn = el("button", {
      class: "xvt-card-action xvt-card-more", type: "button", hidden: "",
      title: "More actions", "aria-label": "More actions", "aria-haspopup": "menu"
    }, [el("span", { class: "xvt-more-dots", text: "⋮", "aria-hidden": "true" })]);
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openCardMenu(moreBtn, item);
    });
    thumb.append(el("div", { class: "xvt-card-actions" }, [saveBtn, markBtn, moreBtn]));

    const liveCard = !!(item.live || item.broadcastBadge === "LIVE");
    const card = el("div", {
      class: "xvt-card" + (badge ? " xvt-card-featured" : "") + (liveCard ? " xvt-card-live" : ""), role: "button", tabindex: "0", "data-xvt-id": item.id,
      title: liveCard ? "Live, open on X" : "Watch in Theater"
    }, [thumb, el("div", { class: "xvt-card-body" }, [av, meta])]);

    title.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const panel = card.querySelector(".xvt-card-caption");
      if (panel && !String(panel.textContent || "").trim()) {
        panel.textContent = String(item.captionFull || item.caption || title.textContent || "").trim();
      }
      toggleCardCaption(card);
    });
    captionPanel.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      captionPanel.hidden = true;
      collapseCardCaptions();
    });
    card.addEventListener("click", (e) => {
      const target = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
      if (target && target.closest && target.closest(".xvt-card-title, .xvt-card-caption:not([hidden]), .xvt-card-action, .xvt-translate, .xvt-channel-link")) return;
      if (item.live || item.broadcastBadge === "LIVE") {
        window.open(openOnXUrl(item.url), "xvt-open-on-x");
        return;
      }
      openTheater(item);
    });
    card.addEventListener("keydown", (e) => {
      if (e.target !== card) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (item.live || item.broadcastBadge === "LIVE") window.open(openOnXUrl(item.url), "xvt-open-on-x");
        else openTheater(item);
      }
    });
    paintCardSave(card, item.id);
    syncTranslateControl(card, item);
    return card;
  }

  function updateCard(item) {
    const card = grid && grid.querySelector(`.xvt-card[data-xvt-id="${CSS.escape(item.id)}"]`);
    if (!card) return;
    const img = $(".xvt-thumb-img", card);
    if (item.poster && img && img.src !== item.poster) { img.src = item.poster; img.hidden = false; }
    const liveFallback = $(".xvt-thumb-live-fallback", card);
    if (liveFallback) liveFallback.hidden = !!item.poster || !(item.live || item.broadcastBadge === "LIVE");
    const dur = $(".xvt-duration", card);
    if (item.duration && dur) { dur.textContent = item.duration; dur.hidden = false; }
    const liveBadge = $(".xvt-live-badge", card);
    if (liveBadge) {
      const badgeText = item.broadcastBadge || (item.live ? "LIVE" : "");
      liveBadge.hidden = !badgeText;
      if (badgeText) liveBadge.textContent = badgeText;
      liveBadge.classList.toggle("xvt-broadcast-badge", badgeText === "BROADCAST");
    }
    const av = $(".xvt-avatar", card);
    if (item.avatar && av && !av.src) av.src = item.avatar;
    const title = $(".xvt-card-title", card);
    const fullCaption = String(item.captionFull || item.caption || "").trim();
    if (item.caption && title && !translateShowing.get(item.id)) title.textContent = item.caption;
    if (title && fullCaption) title.title = fullCaption;
    const captionPanel = $(".xvt-card-caption", card);
    if (captionPanel && fullCaption) captionPanel.textContent = fullCaption;
    syncTranslateControl(card, item);
  }

  function collapseCardCaptions(except) {
    const root = overlay || grid;
    if (!root) return;
    for (const panel of root.querySelectorAll(".xvt-card-caption")) {
      if (except && except.contains(panel)) continue;
      panel.hidden = true;
      const owner = panel.closest(".xvt-card");
      if (owner) owner.classList.remove("xvt-caption-open");
    }
  }

  function toggleCardCaption(card) {
    const panel = card && card.querySelector(".xvt-card-caption");
    if (!panel || !String(panel.textContent || "").trim()) return;
    const open = panel.hidden;
    collapseCardCaptions(open ? card : null);
    panel.hidden = !open;
    card.classList.toggle("xvt-caption-open", open);
  }

  function userLanguage() {
    const htmlLang = document.documentElement && document.documentElement.lang;
    return languagePrimary(htmlLang) || languagePrimary(navigator.language) || "en";
  }

  function translationKey(item) {
    return String(item && item.id || "") + ":" + userLanguage();
  }

  function translateButtonLabel(item) {
    if (translatePending.has(item.id)) return "Translating...";
    if (translateShowing.has(item.id)) return "Show original";
    if (translateFallback.has(item.id)) return "Translate on X";
    return "Translate";
  }

  function syncTranslateControl(card, item) {
    if (!card || !item) return;
    const btn = $(".xvt-translate", card);
    if (!btn) return;
    const offer = translationOffer({ postLang: item.lang, userLang: userLanguage(), text: item.caption });
    const active = translateShowing.has(item.id) || translateFallback.has(item.id) || translatePending.has(item.id);
    btn.hidden = !(offer.show || active);
    btn.textContent = translateButtonLabel(item);
    const title = $(".xvt-card-title", card);
    if (title) {
      const shown = translateShowing.get(item.id);
      title.textContent = shown || item.caption || title.textContent;
    }
    if (theaterId && item.id === theaterId) syncWatchTranslate(item);
  }

  function syncWatchTranslate(item) {
    if (!watchTranslateBtn) return;
    if (!item || !item.caption) {
      watchTranslateBtn.hidden = true;
      return;
    }
    const offer = translationOffer({ postLang: item.lang, userLang: userLanguage(), text: item.caption });
    const active = translateShowing.has(item.id) || translateFallback.has(item.id) || translatePending.has(item.id);
    watchTranslateBtn.hidden = !(offer.show || active);
    watchTranslateBtn.textContent = translateButtonLabel(item);
  }

  function paintTranslated(item) {
    if (!item) return;
    for (const card of $$(`.xvt-card[data-xvt-id="${CSS.escape(item.id)}"]`)) syncTranslateControl(card, item);
    if (watchCaption && theaterId === item.id) {
      paintWatchCaption(item);
      syncWatchTranslate(item);
    }
  }

  async function fetchXTranslation(item, destination) {
    const path = xTranslationPath(item && item.id, destination);
    let token = "";
    try { token = readCt0(); } catch { token = ""; }
    if (!path || !token) return "";
    try {
      const res = await fetch("https://x.com" + path, {
        method: "GET",
        credentials: "include",
        headers: {
          authorization: "Bearer " + (xBearer || X_WEB_BEARER),
          "x-csrf-token": token,
          "x-twitter-auth-type": "OAuth2Session",
          "x-twitter-active-user": "yes",
          "x-twitter-client-language": destination,
          accept: "application/json"
        }
      });
      if (!res.ok) return "";
      const text = parseXTranslation(await res.json());
      if (!text || text === String(item.caption || "").trim()) return "";
      return text;
    } catch {
      return "";
    }
  }

  async function fetchBrowserTranslation(text, source, target, gesture) {
    const api = typeof Translator !== "undefined" ? Translator : null;
    if (!api || typeof api.availability !== "function" || typeof api.create !== "function") return "";
    const options = { sourceLanguage: source, targetLanguage: target };
    let availability = "unavailable";
    try { availability = await api.availability(options); } catch { return ""; }
    if (availability === "unavailable") return "";
    if (!gesture && availability !== "available") return "";
    try {
      const translator = await api.create(options);
      const out = await translator.translate(text);
      const translated = String(out || "").replace(/\s+/g, " ").trim();
      if (!translated || translated === text) return "";
      return translated;
    } catch {
      return "";
    }
  }

  async function translateCaption(item, gesture) {
    const offer = translationOffer({ postLang: item.lang, userLang: userLanguage(), text: item.caption });
    if (!offer.show) return { text: "", method: "" };
    const cached = translateCache.get(translationKey(item));
    if (cached) return { text: cached, method: "cache" };
    const fromX = await fetchXTranslation(item, offer.userLang);
    if (fromX) return { text: fromX, method: "x" };
    const fromBrowser = await fetchBrowserTranslation(item.caption, offer.sourceLang, offer.userLang, gesture);
    if (fromBrowser) return { text: fromBrowser, method: "browser" };
    return { text: "", method: "fallback" };
  }

  async function onTranslateClick(item) {
    if (!item || !item.id) return;
    if (translateShowing.has(item.id)) {
      translateShowing.delete(item.id);
      paintTranslated(item);
      return;
    }
    if (translateFallback.has(item.id)) {
      if (item.url) navigateApp(item.url);
      return;
    }
    if (translatePending.has(item.id)) return;
    translatePending.add(item.id);
    paintTranslated(item);
    let result = { text: "", method: "fallback" };
    try { result = await translateCaption(item, true); }
    catch { result = { text: "", method: "fallback" }; }
    translatePending.delete(item.id);
    if (result.text) {
      translateCache.set(translationKey(item), result.text);
      translateShowing.set(item.id, result.text);
      translateFallback.delete(item.id);
    } else {
      translateFallback.set(item.id, true);
    }
    paintTranslated(item);
  }

  function persistAutoTranslate(on) {
    const flag = on ? "1" : "0";
    try { localStorage.setItem(LS_AUTO_TRANSLATE, flag); } catch { /* ignore */ }
    try { localStorage.setItem(LS_AUTO_TRANSLATE_SET, "1"); } catch { /* ignore */ }
    try { chrome.storage.local.set({ xvtAutoTranslate: !!on, xvtAutoTranslateUserSet: true }); } catch { /* ignore */ }
  }

  function applyAutoTranslate(on) {
    autoTranslate = !!on;
    if (autoTranslateItem) {
      autoTranslateItem.textContent = autoTranslate ? "Auto-translate titles: On" : "Auto-translate titles: Off";
      autoTranslateItem.setAttribute("aria-checked", autoTranslate ? "true" : "false");
    }
    if (autoTranslate) maybeAutoTranslate();
  }

  function setAutoTranslate(on) {
    prefTouched.xvtAutoTranslate = true;
    applyAutoTranslate(on);
    persistAutoTranslate(autoTranslate);
  }

  function readAutoTranslateStored(extensionValue, extensionUserSet) {
    let localValue = null;
    let localSet = null;
    try { localValue = localStorage.getItem(LS_AUTO_TRANSLATE); } catch { localValue = null; }
    try { localSet = localStorage.getItem(LS_AUTO_TRANSLATE_SET); } catch { localSet = null; }
    return autoTranslatePlan(prefReadStored(localValue, extensionValue), prefReadStored(localSet, extensionUserSet));
  }

  async function maybeAutoTranslate() {
    if (!autoTranslate || !grid) return;
    const cards = $$(".xvt-card[data-xvt-id]", grid).slice(0, 12);
    for (const card of cards) {
      const item = items.get(card.getAttribute("data-xvt-id"));
      if (!item || translateShowing.has(item.id) || translatePending.has(item.id) || translateFallback.has(item.id)) continue;
      const offer = translationOffer({ postLang: item.lang, userLang: userLanguage(), text: item.caption });
      if (!offer.show) continue;
      translatePending.add(item.id);
      paintTranslated(item);
      const result = await translateCaption(item, false);
      translatePending.delete(item.id);
      if (result.text) {
        translateCache.set(translationKey(item), result.text);
        translateShowing.set(item.id, result.text);
      }
      paintTranslated(item);
    }
  }

  // ---------------------------------------------------------------- modes
  function applyVisibility() {
    if (!overlay) return;
    const bypass = nativePostBypass();
    const allowed = pageAllowed();
    const showOverlay = enabled && allowed && mode === "grid";
    overlay.classList.toggle("xvt-visible", showOverlay);
    fab.classList.toggle("xvt-visible", !openOnXPopupWindow() && (bypass || (!enabled && allowed)));
    theaterBar.classList.toggle("xvt-visible", mode === "theater");
    watchBackdrop.classList.toggle("xvt-visible", mode === "theater");
    watchMeta.classList.toggle("xvt-visible", mode === "theater");
    if (watchControls) watchControls.hidden = mode !== "theater";
    if (mode !== "theater") syncWatchMetaFullscreen();
    if (mode !== "theater") { soundPill.hidden = true; soundPillWanted = false; }
    else soundPill.hidden = !soundPillWanted;
    if (mode === "theater") syncWatchControls();
    if (mode === "grid") scheduleWatchEmptyState();
    syncSoundPillFullscreen();
    document.documentElement.classList.toggle("xvt-overlay-on", showOverlay);
    document.documentElement.classList.toggle("xvt-theater", mode === "theater");
    document.documentElement.classList.toggle("xvt-theater-active", mode === "theater");
    if (mode !== "theater" && document.fullscreenElement) { try { document.exitFullscreen().catch(() => {}); } catch { /* ignore */ } }
    syncAppCover(showOverlay);
  }

  // Keep X hidden until the grid or Watch Stage is actually up, and remember
  // that choice for the next full navigation. Release the cover when this page
  // should show normal X (Video Mode off, Messages, Settings, login).
  function syncAppCover(showOverlay) {
    const root = document.documentElement;
    if (!root) return;
    const showWatch = mode === "theater";
    if (showOverlay || showWatch) {
      if (showWatch) root.dataset.xvtWatchLive = "1";
      else delete root.dataset.xvtWatchLive;
      if (showOverlay) root.dataset.xvtGridLive = "1";
      else delete root.dataset.xvtGridLive;
      try {
        localStorage.setItem("xvtEnabled", "1");
        // Only a signed-in page should keep covering later navigations.
        // The account switcher is absent on the logged-out login screen.
        if (signedInChromePresent()) localStorage.setItem("xvtCover", "1");
      } catch { /* ignore */ }
      try { if (window.__xvtArmAppCover) window.__xvtArmAppCover(); } catch { /* ignore */ }
      return;
    }
    delete root.dataset.xvtWatchLive;
    delete root.dataset.xvtGridLive;
    try { localStorage.setItem("xvtEnabled", enabled ? "1" : "0"); } catch { /* ignore */ }
    const loginScreen = !pageAllowed() && (
      /^\/(login|logout|signup|i\/flow|account)/.test(location.pathname) ||
      (loginChromePresent() && !signedInChromePresent())
    );
    if (loginScreen) {
      try { localStorage.removeItem("xvtCover"); } catch { /* ignore */ }
      try { sessionStorage.removeItem("xvt:coverNext"); } catch { /* ignore */ }
    }
    try { if (window.__xvtReleaseAppCover) window.__xvtReleaseAppCover(); } catch { /* ignore */ }
  }

  let postComposerTimer = null;

  function watchPostComposer(popup) {
    if (postComposerTimer) clearInterval(postComposerTimer);
    let sawComposer = false;
    postComposerTimer = setInterval(() => {
      if (!popup || popup.closed) {
        clearInterval(postComposerTimer);
        postComposerTimer = null;
        return;
      }
      let href = "";
      try { href = popup.location.href; } catch { return; }
      if (postComposerStillOpen(href)) {
        sawComposer = true;
        return;
      }
      if (sawComposer && postComposerSent(href)) {
        clearInterval(postComposerTimer);
        postComposerTimer = null;
        try { popup.close(); } catch { /* the window may already be gone */ }
      }
    }, 500);
  }

  function openPostComposer() {
    closeAppMenu();
    closeSavedPanel();
    const plan = postComposerPopupPlan({
      screenX: window.screenX,
      screenY: window.screenY,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight
    });
    const desktop = window.xvtDesktop;
    if (desktop && typeof desktop.openComposer === "function") {
      desktop.openComposer(plan.url);
      return;
    }
    const android = window.XvtAndroid;
    if (android && typeof android.openComposer === "function") {
      android.openComposer(plan.url);
      return;
    }
    const popup = window.open(plan.url, "xvt-post-video", plan.features);
    if (!popup) {
      showBookmarkToast("Could not open the post window. Allow popups for x.com and try again.");
      return;
    }
    try { popup.focus(); } catch { /* ignore */ }
    watchPostComposer(popup);
  }

  function setEnabled(value, persist = true) {
    closeAppMenu();
    closeSavedPanel();
    enabled = !!value;
    if (persist) chrome.storage.local.set({ xvtEnabled: enabled });
    if (!enabled) { stopHarvest(); closeHelp(); closeCreatorStudio(); closePluginsModal(); }
    if (!enabled && mode === "theater") leaveTheaterUI();
    if (enabled) {
      mode = "grid";
      // Make sure X's feed starts at the top so early videos get collected.
      try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
      scan(); scheduleRender();
      scheduleAutoFill(2500);
    }
    applyVisibility();
  }

  function toggle() { setEnabled(!enabled); }

  // ---------------------------------------------------------------- pinned channels (v1.5)
  function normalizeHandle(h) {
    const clean = String(h || "").trim().replace(/^@+/, "").replace(/^https?:\/\/(x|twitter)\.com\//i, "").split(/[/?#]/)[0];
    return /^[A-Za-z0-9_]{1,15}$/.test(clean) ? clean : "";
  }

  function normalizePinned(list) {
    const out = [];
    const seen = new Set();
    for (const c of Array.isArray(list) ? list : []) {
      const h = normalizeHandle(typeof c === "string" ? c : c && c.handle);
      if (!h || seen.has(h.toLowerCase())) continue;
      seen.add(h.toLowerCase());
      out.push({
        handle: h,
        name: String(c && c.name || "").replace(/\s+/g, " ").trim(),
        avatar: pinnedAvatarUrl(c && c.avatar)
      });
    }
    return out;
  }

  function isPinned(handle) {
    const h = normalizeHandle(handle).toLowerCase();
    return !!h && pinnedChannels.some((c) => c.handle.toLowerCase() === h);
  }

  function savePinned() {
    prefTouched.xvtPinnedChannels = true;
    persistUserPref(LS_PINNED, pinnedChannels);
    renderPinnedBar();
    updateWatchPinBtn();
    paintChannelLead();
  }

  function pinChannel(info) {
    const h = normalizeHandle(info && info.handle);
    if (!h || isPinned(h)) return;
    pinnedChannels = pinnedInsert(pinnedChannels, pinnedProfileMerge(
      { handle: h, name: "", avatar: "" },
      { name: info && info.name, avatar: info && info.avatar }
    ));
    savePinned();
    backfillPinnedProfiles();
  }

  async function fetchPinnedProfile(handle) {
    const clean = String(handle || "").replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(clean)) return null;
    let res = null;
    try {
      res = await gql("UserByScreenName", { screen_name: clean, withSafetyModeUserFields: true }, "GET");
    } catch { return null; }
    const parsed = channelProfileFromBody(res && res.body);
    if (!parsed.userId || !parsed.handle || parsed.handle.toLowerCase() !== clean.toLowerCase()) return null;
    return { handle: parsed.handle, name: parsed.name, avatar: parsed.avatar };
  }

  let pinnedFillToken = 0;
  async function backfillPinnedProfiles() {
    const token = ++pinnedFillToken;
    const todo = pinnedChannels.filter(pinnedNeedsProfile);
    let changed = false;
    for (const channel of todo) {
      if (token !== pinnedFillToken) return;
      let profile = null;
      try { profile = await fetchPinnedProfile(channel.handle); } catch { profile = null; }
      if (token !== pinnedFillToken || !profile) continue;
      const index = pinnedChannels.findIndex((item) => item.handle.toLowerCase() === channel.handle.toLowerCase());
      if (index < 0) continue;
      const next = pinnedProfileMerge(pinnedChannels[index], profile);
      const prev = pinnedChannels[index];
      if (next.name === prev.name && next.avatar === prev.avatar) continue;
      pinnedChannels[index] = next;
      changed = true;
    }
    if (changed && token === pinnedFillToken) savePinned();
  }

  function unpinChannel(handle) {
    const h = normalizeHandle(handle).toLowerCase();
    pinnedChannels = pinnedChannels.filter((c) => c.handle.toLowerCase() !== h);
    savePinned();
  }

  function togglePin(handle, info) {
    if (isPinned(handle)) unpinChannel(handle);
    else pinChannel({ handle, ...(info || {}) });
  }

  // Only a real creator channel: search with from:<handle>, or a profile page.
  function viewedChannelHandle() {
    try {
      const u = new URL(location.href);
      if (u.pathname.startsWith("/search")) {
        const q = u.searchParams.get("q") || "";
        const m = q.match(/(?:^|\s)from:@?([A-Za-z0-9_]{1,15})(?:\s|$)/i);
        return m ? m[1] : "";
      }
      if (currentStatusId()) return "";
      const pm = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
      const reserved = ["home", "explore", "notifications", "messages", "i", "search", "settings", "compose", "jobs", "login", "logout", "signup", "tos", "privacy", "about"];
      if (pm && !reserved.includes(pm[1].toLowerCase())) return pm[1];
    } catch { /* ignore */ }
    return "";
  }

  function watchCreatorInfo() {
    const item = theaterId && items.get(theaterId);
    if (item) return { name: item.name || "", avatar: item.avatar || "" };
    return { name: watchName ? watchName.textContent : "", avatar: watchAvatar && !watchAvatar.hidden ? watchAvatar.src : "" };
  }

  function pinnedInitialEl(channel) {
    return el("span", {
      class: "xvt-pinned-avatar xvt-pinned-initial",
      text: pinnedInitial(channel),
      "aria-hidden": "true"
    });
  }

  function pinnedFace(channel) {
    const url = pinnedAvatarUrl(channel && channel.avatar);
    if (!url) return pinnedInitialEl(channel);
    const av = el("img", { class: "xvt-pinned-avatar", alt: "", referrerpolicy: "no-referrer" });
    av.addEventListener("error", () => {
      if (av.isConnected) av.replaceWith(pinnedInitialEl(channel));
    });
    av.src = url;
    return av;
  }

  function pinnedPill(channel) {
    const shown = pinnedLabel(channel);
    const open = el("button", { class: "xvt-pinned-open", type: "button", title: shown.tip }, [
      pinnedFace(channel), el("span", { text: shown.label })
    ]);
    open.addEventListener("click", () => openCreatorChannel(channel.handle));
    const pillEl = el("span", { class: "xvt-pinned-pill", title: shown.tip }, [open]);
    const viewed = viewedChannelHandle();
    if (viewed && viewed.toLowerCase() === channel.handle.toLowerCase()) pillEl.classList.add("xvt-pinned-current");
    return pillEl;
  }

  let pinnedPanel = null;
  let pinnedPanelOpen = false;
  let pinnedPanelQuery = "";
  let pinnedMoreBtn = null;

  function placePinnedPanel(anchor) {
    placeFloatingMenu(pinnedPanel, anchor);
    if (!pinnedPanel || pinnedPanel.classList.contains("xvt-menu-sheet")) return;
    const rect = anchor.getBoundingClientRect();
    const margin = 8;
    const below = window.innerHeight - rect.bottom - margin - 6;
    if (below < 180) return;
    const width = pinnedPanel.offsetWidth || 380;
    let left = rect.left;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
    if (left < margin) left = margin;
    pinnedPanel.style.top = (rect.bottom + 6) + "px";
    pinnedPanel.style.left = left + "px";
    pinnedPanel.style.bottom = "auto";
    pinnedPanel.style.maxHeight = below + "px";
  }

  function closePinnedPanel() {
    closePinMenu();
    pinnedPanelOpen = false;
    if (pinnedPanel) pinnedPanel.hidden = true;
    if (pinnedMoreBtn) {
      pinnedMoreBtn.classList.remove("xvt-chip-active");
      pinnedMoreBtn.setAttribute("aria-expanded", "false");
    }
  }

  function openPinnedPanel() {
    pinnedPanelOpen = true;
    pinnedPanelQuery = "";
    ensurePinnedPanel();
    const input = pinnedPanel.querySelector(".xvt-pinned-search");
    if (input) input.value = "";
    renderPinnedBar();
  }

  function ensurePinnedPanel() {
    if (pinnedPanel) return;
    const input = el("input", {
      class: "xvt-pinned-search", type: "search", placeholder: "Search pinned channels",
      "aria-label": "Search pinned channels", autocomplete: "off"
    });
    input.addEventListener("input", () => {
      pinnedPanelQuery = input.value;
      renderPinnedPanelList();
    });
    input.addEventListener("click", (e) => e.stopPropagation());
    const close = el("button", { class: "xvt-btn", type: "button", text: "Close", "aria-label": "Close pinned channels" });
    close.addEventListener("click", (e) => { e.stopPropagation(); closePinnedPanel(); });
    pinnedPanel = el("div", {
      id: "xvt-pinned-panel", class: "xvt-float-panel xvt-pinned-panel", hidden: "",
      role: "dialog", "aria-label": "Pinned channels"
    }, [
      el("div", { class: "xvt-pinned-panel-head" }, [
        el("span", { class: "xvt-pinned-panel-title", text: "Pinned channels" }),
        close
      ]),
      input,
      el("p", { class: "xvt-pinned-panel-hint", text: "Drag above the line to show a channel on the bar. Right-click or hold to move or unpin." }),
      el("div", { class: "xvt-pinned-panel-list" })
    ]);
    pinnedPanel.addEventListener("click", (e) => e.stopPropagation());
    document.documentElement.append(pinnedPanel);
  }

  function renderPinnedPanelList() {
    if (!pinnedPanel) return;
    const list = pinnedPanel.querySelector(".xvt-pinned-panel-list");
    if (!list) return;
    closePinMenu();
    const groups = pinnedPanelGroups(pinnedChannels, pinnedBarLimit(window.innerWidth), pinnedPanelQuery);
    list.replaceChildren();
    if (!groups.onBar.length && !groups.more.length) {
      list.append(el("p", {
        class: "xvt-pinned-panel-empty",
        text: pinnedPanelQuery ? "No pinned channels match." : "No pinned channels yet."
      }));
      return;
    }
    if (groups.onBar.length) {
      list.append(el("div", { class: "xvt-pin-section", text: "On the bar" }));
      for (const channel of groups.onBar) list.append(pinnedPanelRow(channel));
    }
    if (groups.more.length) {
      list.append(el("div", {
        class: "xvt-pin-section xvt-pin-line",
        text: "In More",
        "data-xvt-pin-line": "1"
      }));
      for (const channel of groups.more) list.append(pinnedPanelRow(channel));
    }
  }

  function renderPinnedPanel() {
    ensurePinnedPanel();
    const input = pinnedPanel.querySelector(".xvt-pinned-search");
    if (input && document.activeElement !== input) input.value = pinnedPanelQuery;
    renderPinnedPanelList();
  }

  function pinnedPanelRow(channel) {
    const row = el("div", { class: "xvt-pin-row", "data-xvt-pin": channel.handle });
    const grip = el("button", {
      class: "xvt-pin-grip", type: "button", text: "⋮⋮",
      title: "Drag to reorder", "aria-label": "Drag @" + channel.handle
    });
    const shown = pinnedLabel(channel);
    const open = el("button", { class: "xvt-pin-row-open", type: "button", title: shown.tip }, [
      pinnedFace(channel),
      el("span", { class: "xvt-pin-row-name", text: shown.label })
    ]);
    open.addEventListener("click", (e) => {
      if (row.dataset.xvtLongPress === "1") {
        delete row.dataset.xvtLongPress;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      closePinnedPanel();
      openCreatorChannel(channel.handle);
    });
    armPinDrag(grip, channel.handle);
    armPinMenu(row, channel);
    row.append(grip, open);
    return row;
  }

  function armPinDrag(grip, handle) {
    grip.addEventListener("pointerdown", (e) => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      let over = handle;
      let onLine = false;
      const move = (ev) => {
        const node = document.elementFromPoint(ev.clientX, ev.clientY);
        const line = node && node.closest ? node.closest("[data-xvt-pin-line]") : null;
        const row = !line && node && node.closest ? node.closest("[data-xvt-pin]") : null;
        onLine = !!line;
        over = row ? row.getAttribute("data-xvt-pin") : over;
        if (!pinnedPanel) return;
        const lineEl = pinnedPanel.querySelector("[data-xvt-pin-line]");
        if (lineEl) lineEl.classList.toggle("xvt-pin-drop", onLine);
        for (const item of pinnedPanel.querySelectorAll("[data-xvt-pin]")) {
          item.classList.toggle("xvt-pin-drop", !onLine && item.getAttribute("data-xvt-pin") === over && over !== handle);
        }
      };
      const finish = () => {
        grip.removeEventListener("pointermove", move);
        if (onLine) {
          const limit = pinnedBarLimit(window.innerWidth);
          pinnedChannels = pinnedPlace(pinnedChannels, handle, Math.max(0, limit - 1));
          savePinned();
        } else if (over && over.toLowerCase() !== String(handle).toLowerCase()) {
          pinnedChannels = pinnedMove(pinnedChannels, handle, over);
          savePinned();
        } else if (pinnedPanel) {
          for (const item of pinnedPanel.querySelectorAll(".xvt-pin-drop")) item.classList.remove("xvt-pin-drop");
        }
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", finish, { once: true });
      grip.addEventListener("pointercancel", finish, { once: true });
    });
  }

  function closePinMenu() {
    const menu = document.getElementById("xvt-pin-menu");
    if (menu) menu.remove();
  }

  function openPinMenu(channel, x, y) {
    closePinMenu();
    const moveBtn = el("button", { type: "button", role: "menuitem", text: "Move to bar" });
    const unpinBtn = el("button", { type: "button", role: "menuitem", text: "Unpin" });
    const menu = el("div", { id: "xvt-pin-menu", class: "xvt-pin-menu", role: "menu" }, [moveBtn, unpinBtn]);
    moveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closePinMenu();
      const key = String(channel.handle || "").toLowerCase();
      if (pinnedChannels[0] && pinnedChannels[0].handle.toLowerCase() === key) return;
      pinnedChannels = pinnedInsert(pinnedChannels, channel);
      savePinned();
    });
    unpinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closePinMenu();
      confirmUnpinChannel(channel);
    });
    document.documentElement.append(menu);
    const box = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(Number(x) || 8, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(Number(y) || 8, window.innerHeight - box.height - 8));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  function armPinMenu(row, channel) {
    const open = (e) => {
      if (e && e.target && e.target.closest && e.target.closest(".xvt-pin-grip")) return;
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      row.dataset.xvtLongPress = "1";
      const point = e && e.clientX != null
        ? { x: e.clientX, y: e.clientY }
        : row.getBoundingClientRect();
      openPinMenu(channel, point.x, point.y);
    };
    row.addEventListener("contextmenu", open);
    let press = null;
    const clearPress = () => {
      if (!press) return;
      clearTimeout(press.timer);
      press = null;
    };
    row.addEventListener("pointerdown", (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest(".xvt-pin-grip")) return;
      if (e.pointerType === "mouse") return;
      press = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          press = null;
          open(null);
        }, 500)
      };
    });
    row.addEventListener("pointermove", (e) => {
      if (!press) return;
      if (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10) clearPress();
    });
    row.addEventListener("pointerup", clearPress);
    row.addEventListener("pointercancel", clearPress);
  }

  function confirmUnpinChannel(channel) {
    const existing = document.getElementById("xvt-pin-confirm");
    if (existing) existing.remove();
    const copy = unpinChannelConfirm(channel);
    const cancel = el("button", { class: "xvt-btn", type: "button", text: copy.cancel });
    const ok = el("button", { class: "xvt-btn xvt-studio-delete-confirm", type: "button", text: copy.confirm });
    const dialog = el("div", {
      class: "xvt-studio-confirm", role: "dialog", "aria-modal": "true", "aria-label": copy.title
    }, [
      el("p", { class: "xvt-folder-confirm-title", text: copy.title }),
      el("p", { text: copy.detail }),
      el("div", { class: "xvt-studio-confirm-actions" }, [cancel, ok])
    ]);
    const backdrop = el("div", { id: "xvt-pin-confirm", class: "xvt-folder-confirm-backdrop" }, [dialog]);
    const close = () => backdrop.remove();
    cancel.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    ok.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
      unpinChannel(channel.handle);
    });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    document.documentElement.append(backdrop);
    cancel.focus();
  }

  function renderPinnedBar() {
    if (!pinnedList) return;
    pinnedList.replaceChildren();
    if (pinnedMoreBtn) pinnedMoreBtn.remove();
    pinnedMoreBtn = null;
    const slice = pinnedBarSlice(pinnedChannels, pinnedBarLimit(window.innerWidth));
    if (!pinnedChannels.length) {
      pinnedList.append(el("span", { class: "xvt-pinned-empty", text: "No pinned channels yet" }));
    }
    for (const channel of slice.shown) pinnedList.append(pinnedPill(channel));
    if (slice.more) {
      const more = el("button", {
        class: "xvt-chip xvt-pinned-more" + (pinnedPanelOpen ? " xvt-chip-active" : ""),
        type: "button",
        text: "More",
        title: slice.hidden + " more pinned channels",
        "aria-expanded": pinnedPanelOpen ? "true" : "false",
        "aria-haspopup": "dialog"
      });
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        if (pinnedPanelOpen) closePinnedPanel();
        else openPinnedPanel();
      });
      const addBtn = pinnedBar && pinnedBar.querySelector(".xvt-pin-add");
      if (addBtn) addBtn.before(more);
      else pinnedList.after(more);
      pinnedMoreBtn = more;
    } else if (pinnedPanelOpen && pinnedChannels.length === 0) {
      closePinnedPanel();
    }
    if (pinnedPanelOpen) {
      renderPinnedPanel();
      if (pinnedMoreBtn) placePinnedPanel(pinnedMoreBtn);
    }
    const viewed = viewedChannelHandle();
    if (channelPinBtn) {
      channelPinBtn.hidden = !viewed;
      if (viewed) {
        const p = isPinned(viewed);
        channelPinBtn.textContent = p ? "Pinned ✓" : `Pin @${viewed}`;
        channelPinBtn.classList.toggle("xvt-pinned-on", p);
        channelPinBtn.title = p ? `Unpin @${viewed}` : `Pin @${viewed}'s channel`;
      }
    }
    if ((viewMode === "read" || viewMode === "mosaic") && pinnedBar) pinnedBar.hidden = true;
  }

  function updateWatchPinBtn() {
    if (!watchPinBtn) return;
    const h = watchMeta && watchMeta.dataset.handle;
    watchPinBtn.hidden = !h;
    if (!h) return;
    const p = isPinned(h);
    watchPinBtn.textContent = p ? "Pinned ✓" : "Pin";
    watchPinBtn.classList.toggle("xvt-pinned-on", p);
    watchPinBtn.title = p ? `Unpin ${h}` : `Pin ${h}'s channel`;
  }

  // ---------------------------------------------------------------- queue + autoplay (v1.5)
  function queueEntry(it) {
    return { id: String(it.id), url: it.url, handle: it.handle || "", name: it.name || "", text: it.caption || "" };
  }

  function saveQueue() {
    ssSet(SS_QUEUE, {
      queue: watchQueue,
      index: watchIndex,
      playAll,
      advance: playAllAdvance,
      unavailable: Array.from(unavailableIds)
    });
  }

  function buildQueueFromGrid(currentId) {
    const ids = [];
    // Visual order: featured cards first, then the grid.
    for (const c of $$(".xvt-card")) {
      const id = c.dataset.xvtId;
      if (id && items.has(id) && !ids.includes(id)) ids.push(id);
    }
    for (const id of items.keys()) if (!ids.includes(id)) ids.push(id);
    watchQueue = ids.map((id) => queueEntry(items.get(id)));
    watchIndex = watchQueue.findIndex((q) => q.id === String(currentId));
    if (watchIndex < 0 && items.has(currentId)) {
      watchQueue.push(queueEntry(items.get(currentId)));
      watchIndex = watchQueue.length - 1;
    }
    autoplayHandled.clear();
    saveQueue();
    updateNavButtons();
  }

  function restoreQueue(id) {
    const saved = ssGet(SS_QUEUE);
    if (saved && Array.isArray(saved.queue) && saved.queue.length) {
      watchQueue = saved.queue;
      const idx = watchQueue.findIndex((q) => q.id === String(id));
      watchIndex = idx >= 0 ? idx : (typeof saved.index === "number" ? saved.index : -1);
      playAll = !!saved.playAll;
      playAllAdvance = saved.advance !== false;
      unavailableIds.clear();
      for (const bad of saved.unavailable || []) unavailableIds.add(String(bad));
    } else if (!watchQueue.length) {
      watchIndex = -1;
    }
    saveQueue();
    updateNavButtons();
  }

  function syncQueueIndex() {
    if (!theaterId || !watchQueue.length) { updateNavButtons(); return; }
    const idx = watchQueue.findIndex((q) => q.id === String(theaterId));
    if (idx >= 0 && idx !== watchIndex) { watchIndex = idx; saveQueue(); }
    updateNavButtons();
  }

  function updateNavButtons() {
    if (!prevBtn || !nextBtn) return;
    const has = watchQueue.length > 0 && watchIndex >= 0;
    const back = queueStepPlan(queueStepState(-1, true));
    const forward = queueStepPlan(queueStepState(1, true));
    prevBtn.disabled = !(has && back.action === "go");
    nextBtn.disabled = !(has && forward.action === "go");
    prevBtn.title = prevBtn.disabled ? "No previous video" : "Previous video (Shift+P)";
    nextBtn.title = nextBtn.disabled ? "No next video" : "Next video (Shift+N)";
    updatePosition();
  }

  function updatePosition() {
    if (!queuePos) return;
    const label = playAll ? positionLabel(watchIndex, watchQueue.length) : "";
    queuePos.textContent = label;
    queuePos.hidden = !label;
  }

  function willAdvance() {
    return advanceEnabled({ playAll, advance: playAllAdvance, autoplay });
  }

  function queueStepState(delta, manual) {
    return {
      index: watchIndex,
      ids: watchQueue.map((q) => q.id),
      unavailable: Array.from(unavailableIds),
      delta,
      manual,
      playAll,
      advance: playAllAdvance,
      autoplay
    };
  }

  function updateAutoplayBtn() {
    if (!autoplayBtn) return;
    const on = willAdvance();
    autoplayBtn.textContent = on ? "Autoplay: ON" : "Autoplay: OFF";
    autoplayBtn.classList.toggle("xvt-active", on);
    autoplayBtn.setAttribute("aria-pressed", on ? "true" : "false");
    autoplayBtn.title = on ? "Autoplay on" : "Autoplay off";
  }

  function endPlayAll() {
    playAll = false;
    playAllAdvance = false;
    saveQueue();
    updateAutoplayBtn();
    updatePosition();
  }

  function goQueue(delta) {
    if (mode !== "theater" || !watchQueue.length || watchIndex < 0) return;
    const plan = queueStepPlan(queueStepState(delta, true));
    if (plan.action !== "go") {
      if (plan.action === "stop" && playAll) endPlayAll();
      updateNavButtons();
      return;
    }
    moveToQueueIndex(plan.index);
  }

  function moveToQueueIndex(index) {
    if (mode !== "theater" || !watchQueue[index]) return;
    cancelUpNext();
    closeComments();
    captureWatchSoundFromVideo(stageVideo());
    saveWatchSoundPref();
    const entry = watchQueue[index];
    watchIndex = index;
    saveQueue();

    const article = findArticleById(entry.id);
    if (article) {
      // Same page and the post is still in X's DOM: switch in place.
      switchWatchTo(entry, article);
      return;
    }
    // Next post isn't mounted. Replace the current watch page when we are
    // already on a permalink so Autoplay doesn't stack a history entry per video.
    openWatchPermalink(entry.url, { id: entry.id, queueHop: true });
  }

  function openWatchPermalink(targetUrl, opts) {
    const plan = queuePermalinkPlan({
      theaterFrom,
      pageUrl: location.href,
      onStatusPage: !!currentStatusId(),
      targetUrl,
      queueHop: !!(opts && opts.queueHop)
    });
    ssSet(SS_PENDING, { id: opts.id, url: targetUrl, from: plan.from });
    if (opts.comments) ssSet(SS_COMMENTS, true);
    if (plan.saveGrid) saveGridForReturn();
    if (opts.resume) savePlaybackForResume();
    captureWatchSoundFromVideo(stageVideo());
    saveWatchSoundPref();
    saveSleepHandoff();
    if (plan.method === "replace") navigateApp(plan.url, "replace");
    else navigateApp(plan.url);
  }

  function switchWatchTo(entry, article) {
    try {
      const v = stagePlayer ? $("video", stagePlayer) : null;
      if (v && !v.paused) v.pause();
    } catch { /* ignore */ }
    theaterId = entry.id;
    if (!items.has(entry.id)) {
      items.set(entry.id, { id: entry.id, url: entry.url, handle: entry.handle, name: entry.name, caption: entry.text });
    }
    resetComments();
    lastPosterClick = 0;
    const live = revealTheaterArticle(article);
    if (!live || !live.isConnected) {
      openWatchPermalink(entry.url, { id: entry.id, queueHop: true });
      return;
    }
    markTheaterTarget(live);
    if (theaterOpenLink) bindOpenOnXLink(theaterOpenLink, entry.url);
    updateNavButtons();
    soundPillWanted = false;
    beginWatchSoundSettle();
    handoffWatchFullscreen(live);
    playWithSound(live, true);
    scheduleSoundRetries(() => currentTheaterArticle(), [250, 700, 1500]);
    // If the player hasn't rendered yet, retry shortly.
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      const a = findArticleById(entry.id);
      if (!a) {
        if (noteIfUnavailable(null, tries)) clearInterval(t);
        else if (tries > 20) clearInterval(t);
        return;
      }
      if (noteIfUnavailable(a, tries)) { clearInterval(t); return; }
      markTheaterTarget(a);
      if ($("video", a)) {
        clearInterval(t);
        attachAutoplayWatcher();
        handoffWatchFullscreen(a);
        playWithSound(a, false);
      } else if (tries > 20) clearInterval(t);
      else clickPosterPlay(a);
    }, 250);
  }

  function attachAutoplayWatcher() {
    if (mode !== "theater") return;
    const v = stageVideo();
    if (!v || v === autoplayWatchVideo) return;
    autoplayWatchVideo = v;
    bindWatchSoundVideo(v);
    bindWatchControlsVideo(v);
    syncWatchControls();
    v.addEventListener("ended", () => onVideoFinished(v));
    v.addEventListener("timeupdate", () => {
      maybeStartSleepFade();
      if (!willAdvance() || mode !== "theater") return;
      const d = v.duration;
      if (!Number.isFinite(d) || d <= 3) return;
      if (v.loop) v.loop = false;
      if (v.currentTime >= d - 0.35) onVideoFinished(v);
    });
  }

  function hasNextInQueue() {
    return watchQueue.length > 0 && watchIndex >= 0 && watchIndex < watchQueue.length - 1;
  }

  function onVideoFinished(v) {
    if (mode !== "theater" || helpOpen) return;
    if (v !== stageVideo()) return;
    if (sleepActive && sleepRunning === "end") { beginSleepFade(); return; }
    if (!willAdvance()) return;
    const plan = queueStepPlan(queueStepState(1, false));
    if (plan.action !== "go") {
      if (playAll) endPlayAll();
      return;
    }
    const key = String(theaterId);
    if (autoplayHandled.has(key) || upNextForId === key) return;
    autoplayHandled.add(key);
    captureWatchSoundFromVideo(v);
    saveWatchSoundPref();
    try { v.loop = false; v.pause(); } catch { /* ignore */ }
    showUpNext(key);
  }

  function showUpNext(forId) {
    const next = watchQueue[watchIndex + 1];
    if (!next || !upNextCard) return;
    upNextForId = forId;
    upNextLeft = 3;
    const label = next.name || next.handle || "video";
    const snippet = next.text ? ` – ${next.text.slice(0, 60)}${next.text.length > 60 ? "…" : ""}` : "";
    const render = () => { upNextText.textContent = `${label}${snippet} · playing in ${upNextLeft}s`; };
    render();
    upNextCard.hidden = false;
    if (upNextTimer) clearInterval(upNextTimer);
    upNextTimer = setInterval(() => {
      upNextLeft--;
      if (upNextLeft <= 0) {
        cancelUpNext();
        goQueue(1);
        return;
      }
      render();
    }, 1000);
  }

  function cancelUpNext() {
    if (upNextTimer) { clearInterval(upNextTimer); upNextTimer = null; }
    upNextForId = null;
    if (upNextCard) upNextCard.hidden = true;
  }

  function currentPlayList() {
    if (xFolderView) return filterWatchItemsByLength(xFolderVideos, watchLengthFilter);
    if (savedFilter) return filterWatchItemsByLength(videosForFilter(library, savedFilter), watchLengthFilter);
    const ids = [];
    const out = [];
    for (const card of $$(".xvt-card")) {
      const id = card.dataset.xvtId;
      if (id && items.has(id) && !ids.includes(id)) {
        ids.push(id);
        out.push(items.get(id));
      }
    }
    for (const [id, item] of items) {
      if (!ids.includes(id)) out.push(item);
    }
    return filterWatchItemsByLength(visibleFeedItems(out), watchLengthFilter);
  }

  function syncPlayButtons() {
    const empty = currentPlayList().length === 0;
    for (const btn of [playAllBtn, shuffleBtn]) {
      if (!btn) continue;
      btn.disabled = empty;
      btn.title = empty
        ? (bookmarkListLoading ? "Loading bookmarks..." : "No videos in this list")
        : (btn === shuffleBtn ? "Play this list in a random order" : "Play this list from the start");
    }
  }

  async function startPlayAll(shuffle) {
    if (xFolderView && bookmarkCursor) {
      try { await continueBookmarkPages(); } catch { /* ignore */ }
    }
    const plan = playAllPlan(currentPlayList(), { shuffle, seed: Date.now() });
    if (!plan.playAll) return;
    playAll = true;
    playAllAdvance = true;
    unavailableIds.clear();
    autoplayHandled.clear();
    watchQueue = plan.queue.map((row) => ({
      id: row.id,
      url: row.url,
      handle: row.handle,
      name: row.name,
      text: row.caption
    }));
    watchIndex = 0;
    saveQueue();
    updateAutoplayBtn();
    updatePosition();
    const entry = watchQueue[0];
    if (!items.has(entry.id)) {
      items.set(entry.id, { id: entry.id, url: entry.url, handle: entry.handle, name: entry.name, caption: entry.text });
    }
    stopHarvest();
    theaterId = entry.id;
    const article = findArticleById(entry.id);
    if (article) {
      theaterFrom = null;
      const live = enterTheaterHere(article);
      if (live) {
        soundPillWanted = false;
        beginWatchSoundSettle();
        playWithSound(live, true);
        scheduleSoundRetries(() => currentTheaterArticle(), [250, 700, 1500]);
        return;
      }
    }
    openWatchPermalink(entry.url, { id: entry.id, queueHop: false });
  }

  function skipUnavailable(id) {
    const key = String(id || theaterId || "");
    if (!key || unavailableIds.has(key) || !willAdvance()) return;
    unavailableIds.add(key);
    const plan = queueStepPlan(queueStepState(1, true));
    saveQueue();
    if (plan.action !== "go") {
      if (playAll) endPlayAll();
      updateNavButtons();
      return;
    }
    moveToQueueIndex(plan.index);
  }

  function noteIfUnavailable(article, tries) {
    if (!willAdvance()) return false;
    if (article && $("video", article)) return false;
    const text = article && article.innerText ? article.innerText : "";
    const page = !article && document.body ? document.body.innerText.slice(0, 2500) : "";
    const flagged = postLooksUnavailable(text) || postLooksUnavailable(page) || !!(article && article.querySelector && article.querySelector('[data-testid="error-detail"]'));
    if (!flagged) return false;
    if (!article && tries < 8) return false;
    skipUnavailable(theaterId);
    return true;
  }

  function buildSleepMenu() {
    const menu = el("div", {
      id: "xvt-sleep-menu", class: "xvt-float-panel xvt-sleep-menu", hidden: "",
      role: "menu", "aria-label": "Sleep timer"
    });
    const choices = [
      ["off", "Off"],
      ["15", "15 minutes"],
      ["30", "30 minutes"],
      ["45", "45 minutes"],
      ["60", "60 minutes"],
      ["end", "End of current video"]
    ];
    for (const [value, label] of choices) {
      const btn = el("button", {
        class: "xvt-menu-item", type: "button", role: "menuitemradio",
        text: label, "data-xvt-sleep": value
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeSleepMenu();
        startSleep(value);
      });
      menu.append(btn);
    }
    menu.addEventListener("click", (e) => e.stopPropagation());
    return menu;
  }

  function updateSleepBtn() {
    if (!sleepBtn) return;
    const view = sleepButtonView({
      active: sleepActive || !!sleepFade,
      running: sleepFade ? sleepRunning : sleepRunning,
      deadline: sleepDeadline,
      now: Date.now()
    });
    if (sleepFade) {
      sleepTime.textContent = view.label || "0:00";
      sleepBtn.title = "Sleep timer, turning down";
      sleepBtn.setAttribute("aria-pressed", "true");
      sleepBtn.classList.add("xvt-on");
    } else {
      sleepTime.textContent = view.label;
      sleepBtn.title = view.title;
      sleepBtn.setAttribute("aria-label", view.title);
      sleepBtn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
      sleepBtn.classList.toggle("xvt-on", view.active);
    }
    if (sleepMenu) {
      const mark = sleepActive ? sleepRunning : sleepChoice;
      for (const btn of $$("[data-xvt-sleep]", sleepMenu)) {
        btn.classList.toggle("xvt-on", btn.getAttribute("data-xvt-sleep") === mark);
        btn.setAttribute("aria-checked", btn.getAttribute("data-xvt-sleep") === mark ? "true" : "false");
      }
    }
  }

  function closeSleepMenu() {
    sleepMenuOpen = false;
    if (sleepMenu) sleepMenu.hidden = true;
    if (sleepBtn) sleepBtn.setAttribute("aria-expanded", "false");
  }

  function toggleSleepMenu() {
    if (sleepMenuOpen) { closeSleepMenu(); return; }
    closeAppMenu();
    closeSavedPanel();
    closeSaveMenu();
    sleepMenuOpen = true;
    if (sleepMenu) sleepMenu.hidden = false;
    if (sleepBtn) sleepBtn.setAttribute("aria-expanded", "true");
    placeFloating(sleepMenu, sleepBtn);
    updateSleepBtn();
  }

  function saveSleepHandoff() {
    if (!sleepActive && !sleepFade) { ssDel(SS_SLEEP); return; }
    ssSet(SS_SLEEP, {
      choice: sleepRunning,
      deadline: sleepDeadline,
      handoff: true,
      active: !!sleepActive
    });
  }

  function takeSleepHandoff() {
    const plan = sleepHandoffPlan(ssGet(SS_SLEEP));
    const saved = ssGet(SS_SLEEP);
    if (saved) ssSet(SS_SLEEP, Object.assign({}, saved, { handoff: false, active: plan.resume }));
    return plan;
  }

  function ensureSleepTick() {
    if (sleepTick) return;
    sleepTick = setInterval(onSleepTick, 250);
  }

  function startSleep(choice) {
    const clean = sleepChoicePlan(choice);
    sleepChoice = clean;
    prefTouched.xvtSleepChoice = true;
    persistUserPref(LS_SLEEP_CHOICE, clean);
    sleepFade = null;
    if (clean === "off") {
      sleepActive = false;
      sleepRunning = "off";
      sleepDeadline = 0;
      ssDel(SS_SLEEP);
      updateSleepBtn();
      return;
    }
    sleepActive = true;
    sleepRunning = clean;
    sleepDeadline = clean === "end" ? 0 : Date.now() + Number(clean) * 60 * 1000;
    updateSleepBtn();
    ensureSleepTick();
    maybeStartSleepFade();
  }

  function maybeStartSleepFade() {
    if (!sleepActive || sleepFade) return;
    const video = stageVideo();
    const remainingMs = sleepRunning === "end" ? null : sleepDeadline - Date.now();
    const fire = sleepShouldStartFade({
      active: true,
      fading: false,
      choice: sleepRunning,
      ended: !!(video && video.ended),
      duration: video ? video.duration : NaN,
      currentTime: video ? video.currentTime : NaN,
      remainingMs
    });
    if (fire) beginSleepFade();
  }

  function beginSleepFade() {
    if (sleepFade) return;
    const video = stageVideo();
    let from = 1;
    try { if (video && typeof video.volume === "number") from = video.volume; } catch { from = 1; }
    sleepFade = { startedAt: Date.now(), fromVolume: from };
    sleepActive = false;
    updateSleepBtn();
    ensureSleepTick();
  }

  function finishSleep() {
    const video = stageVideo();
    const from = sleepFade ? sleepFade.fromVolume : 1;
    if (video) {
      try {
        video.pause();
        video.volume = from;
      } catch { /* ignore */ }
    }
    sleepFade = null;
    sleepActive = false;
    sleepRunning = "off";
    sleepDeadline = 0;
    ssDel(SS_SLEEP);
    playAllAdvance = false;
    playAll = false;
    autoplay = false;
    persistUserPref(LS_AUTOPLAY, false);
    cancelUpNext();
    saveQueue();
    updateAutoplayBtn();
    updateSleepBtn();
    updateNavButtons();
  }

  function onSleepTick() {
    maybeStartSleepFade();
    if (sleepFade) {
      const plan = sleepFadePlan({
        now: Date.now(),
        startedAt: sleepFade.startedAt,
        fromVolume: sleepFade.fromVolume,
        durationMs: 10000
      });
      const video = stageVideo();
      if (video) {
        try { video.volume = plan.volume; } catch { /* ignore */ }
      }
      updateSleepBtn();
      if (plan.done) finishSleep();
      return;
    }
    if (!sleepActive) {
      if (sleepTick) { clearInterval(sleepTick); sleepTick = null; }
      return;
    }
    updateSleepBtn();
  }

  // ---------------------------------------------------------------- help (v1.4.3)
  const HELP_SEARCHES = [
    { q: "#fullvideo", tip: "Full-length video uploads" },
    { q: '#fullmovie OR "full movie"', tip: "Full movies on X" },
    { q: '#musicvideo OR "official music video"', tip: "Music videos" },
    { q: "#shortfilm OR #indiefilm", tip: "Short & indie films" },
    { q: "min_faves:100", tip: "Higher-engagement videos (tip: combine with any topic, e.g. music video min_faves:100)" },
    { q: "from:username", tip: "All videos from a specific account", prefill: "from:" }
  ];

  function buildHelpModal(searchInput, searchForm) {
    const closeBtn = el("button", { class: "xvt-help-close", type: "button", text: "×", title: "Close help", "aria-label": "Close help" });
    closeBtn.addEventListener("click", () => closeHelp());

    const searchList = el("div", { class: "xvt-help-list" });
    for (const item of HELP_SEARCHES) {
      const pill = el("button", { class: "xvt-help-pill", type: "button", text: item.q, title: item.prefill ? "Fill the search bar with from:" : `Search X videos for ${item.q}` });
      pill.addEventListener("click", () => {
        closeHelp();
        if (item.prefill) {
          searchInput.value = item.prefill;
          searchInput.focus();
          return;
        }
        searchInput.value = item.q;
        if (typeof searchForm.requestSubmit === "function") searchForm.requestSubmit();
        else searchForm.dispatchEvent(new Event("submit", { cancelable: true }));
      });
      searchList.append(el("div", { class: "xvt-help-row" }, [pill, el("span", { class: "xvt-help-desc", text: item.tip })]));
    }

    const kbd = (t) => el("kbd", { text: t });
    const tips = el("div", { class: "xvt-help-list" }, [
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key" }, [kbd("Alt+V")]), el("span", { class: "xvt-help-desc", text: "Toggle X Video Tube on/off" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Watch / Read / Mosaic" }), el("span", { class: "xvt-help-desc", text: "Watch is the video grid. Read shows posts as a scrolling article list. Click a post or View replies to open it with comments in the app. Mosaic is a photo wall: click an image to read the post and its replies, or use the magnifying glass for a full-size view. Pin to Mosaic saves collections. Your choice is remembered after reload and restart." })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Menus" }), el("span", { class: "xvt-help-desc", text: "Menus slides search, filters, and navigation down. Hide slides them up so the feed has more room. Menus start hidden on phone, tablet, and desktop." })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key" }, [kbd("Esc")]), el("span", { class: "xvt-help-desc", text: "Close Help, comments, or Add to folder, then exit Watch Stage" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Creator" }), el("span", { class: "xvt-help-desc", text: "Click any creator's name or avatar anywhere to browse all of their videos" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Comments" }), el("span", { class: "xvt-help-desc", text: "In Watch Stage, opens a slide-out panel to read, like, and reply without leaving the video" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Share Channel" }), el("span", { class: "xvt-help-desc", text: "Copies a direct link to your own video channel" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Pinned Channels" }), el("span", { class: "xvt-help-desc", text: "Pin creators with Pin Channel, the Pin button in Watch Stage, or + Pin @handle. Click a pinned pill to open that channel; × unpins" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key" }, [kbd("Shift+N"), el("span", { text: " / " }), kbd("Shift+P")]), el("span", { class: "xvt-help-desc", text: "Next / Previous video in Watch Stage (or the ‹ Prev and Next › buttons)" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Autoplay" }), el("span", { class: "xvt-help-desc", text: "When Autoplay is ON, an Up Next card appears at the end of a video and plays the next one after 3 seconds" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Home" }), el("span", { class: "xvt-help-desc", text: "The top-left logo returns to the Home video grid and clears Watch Stage, search, and a saved category" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Like" }), el("span", { class: "xvt-help-desc", text: "In Watch Stage, Like uses X's own like button. The heart turns red while the post is liked" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Copy link" }), el("span", { class: "xvt-help-desc", text: "In Watch Stage, Copy link copies the current video's X post URL. The label briefly changes to Copied" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Full link ↗" }), el("span", { class: "xvt-help-desc", text: "In Watch Stage, Full link ↗ appears when the same creator posted a link in their first reply. It opens that page without leaving your place in the video." })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Saved" }), el("span", { class: "xvt-help-desc", text: "Create categories, save a video into one or more of them, and filter the grid. Export and Import keep a JSON backup" })]),
      el("div", { class: "xvt-help-row" }, [el("span", { class: "xvt-help-key", text: "Bookmark on X" }), el("span", { class: "xvt-help-desc", text: "Bookmarks the video on X. After it lands, Add to folder lists your Bookmarks folders. Not now leaves it bookmarked" })])
    ]);

    const dialog = el("div", { class: "xvt-help-dialog", role: "dialog", "aria-modal": "true", "aria-label": "X Video Tube Help" }, [
      el("div", { class: "xvt-help-head" }, [el("span", { class: "xvt-help-title", text: "X Video Tube Help" }), closeBtn]),
      el("div", { class: "xvt-help-body" }, [
        el("h3", { class: "xvt-help-section", text: "Search Tips" }),
        el("p", { class: "xvt-help-note", text: "X Video Tube automatically adds filter:native_video, so every search shows videos only. An @handle puts that channel first, with a pin and their latest videos, then videos other people posted about them. Click an example to try it:" }),
        searchList,
        el("h3", { class: "xvt-help-section", text: "Quick Tips & Shortcuts" }),
        tips
      ]),
      el("div", { class: "xvt-help-footer" }, [
        el("span", { text: "Built by Steve Luiting · Enjoying X Video Tube?" }),
        el("a", { class: "xvt-tip-link", href: TIP_URL, target: "_blank", rel: "noopener noreferrer", text: TIP_LABEL })
      ])
    ]);
    dialog.addEventListener("click", (e) => e.stopPropagation());
    const modal = el("div", { id: "xvt-help-modal", hidden: "" }, [dialog]);
    modal.addEventListener("click", () => closeHelp());
    return modal;
  }

  function openHelp() {
    if (!helpModal) return;
    helpOpen = true;
    helpModal.hidden = false;
  }

  function closeHelp() {
    helpOpen = false;
    if (helpModal) helpModal.hidden = true;
  }

  // ---------------------------------------------------------------- comments (v1.4)
  function currentPostUrl() {
    const item = theaterId && items.get(theaterId);
    if (item && item.url) return item.url;
    const href = theaterOpenLink ? theaterOpenLink.getAttribute("href") : "";
    if (href && STATUS_RE.test(new URL(href, location.href).pathname)) return href.split("?")[0];
    if (currentStatusId()) return location.href.split("?")[0];
    return null;
  }

  function onStatusPageForTheater() {
    if (!theaterId) return false;
    const want = String(theaterId);
    if (String(currentStatusId() || "") === want) return true;
    // Fallback: the post shown in Watch Stage is the focal post of this page.
    const focal = firstTweetArticle();
    if (focal && currentStatusId()) {
      const link = permalinkOf(focal);
      if (link && String(link.id) === want) return true;
    }
    return false;
  }

  // ---- keep playback position when Comments has to open the post's page ----
  function stageVideo() {
    if (stagePlayer && stagePlayer.isConnected) {
      const v = $("video", stagePlayer);
      if (v) return v;
    }
    const a = currentTheaterArticle();
    return a ? $("video", a) : null;
  }

  function formatWatchClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const min = Math.floor(total / 60);
    const sec = total % 60;
    return min + ":" + String(sec).padStart(2, "0");
  }

  function scheduleWatchEmptyState() {
    if (watchEmptyTimer || watchEmptyTimedOut) return;
    watchEmptyTimer = setTimeout(() => {
      watchEmptyTimer = null;
      if (viewMode !== "watch" || items.size > 0) return;
      watchEmptyTimedOut = true;
      if (typeof renderGrid === "function") renderGrid();
    }, 15000);
  }

  function syncWatchControls() {
    if (!watchControls) return;
    watchControls.hidden = mode !== "theater";
    const video = stageVideo();
    if (video) bindWatchControlsVideo(video);
    const paused = !video || video.paused;
    const muted = !video || video.muted || video.volume <= 0 || watchSoundPref.muted;
    if (watchPlayBtn) {
      watchPlayBtn.textContent = paused ? "Play" : "Pause";
      watchPlayBtn.setAttribute("aria-label", paused ? "Play" : "Pause");
      watchPlayBtn.title = paused ? "Play" : "Pause";
    }
    if (watchMuteBtn) {
      watchMuteBtn.textContent = muted ? "Unmute" : "Mute";
      watchMuteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
      watchMuteBtn.title = muted ? "Unmute" : "Mute";
    }
    if (watchVolume && video && document.activeElement !== watchVolume) {
      watchVolume.value = String(muted ? 0 : (video.volume || watchSoundPref.volume || 1));
    }
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    const current = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (watchScrub && document.activeElement !== watchScrub) {
      watchScrub.max = String(duration || 0);
      watchScrub.value = String(current);
    }
    if (watchTime) watchTime.textContent = formatWatchClock(current) + " / " + formatWatchClock(duration);
  }

  function bindWatchControlsVideo(video) {
    if (!video || video === watchControlsVideo) return;
    watchControlsVideo = video;
    const sync = () => syncWatchControls();
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("timeupdate", sync);
    video.addEventListener("durationchange", sync);
    video.addEventListener("volumechange", sync);
  }

  function toggleWatchPlayback() {
    const video = stageVideo();
    if (!video) {
      const article = currentTheaterArticle();
      if (article) clickPosterPlay(article);
      return;
    }
    if (video.paused) {
      const play = video.play();
      if (play && typeof play.catch === "function") play.catch(() => {});
    } else {
      video.pause();
    }
    syncWatchControls();
  }

  function toggleWatchMute() {
    const video = stageVideo();
    const currentlyMuted = !!(watchSoundPref.muted || (video && (video.muted || video.volume <= 0)));
    const nextMuted = !currentlyMuted;
    watchSoundGestureDone = true;
    rememberWatchSound({ muted: nextMuted, volume: watchSoundPref.volume || 1 });
    watchSoundAutoplayBlocked = false;
    soundPillWanted = false;
    syncSoundPill();
    if (video) {
      applyingWatchSound = true;
      try {
        video.muted = nextMuted;
        if (!nextMuted) video.volume = watchSoundPref.volume > 0 ? watchSoundPref.volume : 1;
      } catch { /* ignore */ }
      applyingWatchSound = false;
    }
    syncWatchControls();
  }

  function setWatchVolume(value) {
    const volume = Math.max(0, Math.min(1, Number(value) || 0));
    const video = stageVideo();
    rememberWatchSound({ muted: volume <= 0, volume: volume > 0 ? volume : (watchSoundPref.volume || 1) });
    watchSoundAutoplayBlocked = false;
    soundPillWanted = false;
    syncSoundPill();
    if (video) {
      applyingWatchSound = true;
      try {
        video.volume = volume > 0 ? volume : 0;
        video.muted = volume <= 0;
      } catch { /* ignore */ }
      applyingWatchSound = false;
    }
    syncWatchControls();
  }

  function seekWatchPlayback(value) {
    const video = stageVideo();
    if (!video || !Number.isFinite(video.duration)) return;
    try { video.currentTime = Math.max(0, Math.min(video.duration, Number(value) || 0)); } catch { /* ignore */ }
    syncWatchControls();
  }

  function savePlaybackForResume() {
    try {
      const v = stageVideo();
      if (!v || !theaterId) return;
      ssSet(SS_RESUME, {
        id: String(theaterId),
        t: Number.isFinite(v.currentTime) ? v.currentTime : 0,
        paused: !!v.paused,
        muted: !!v.muted,
        at: Date.now()
      });
    } catch { /* ignore */ }
  }

  function takeResumeState(id) {
    const r = ssGet(SS_RESUME);
    if (!r) return null;
    ssDel(SS_RESUME);
    if (String(r.id) !== String(id)) return null;
    if (!r.at || Date.now() - r.at > RESUME_MAX_AGE_MS) return null;
    return r;
  }

  function resumePlayback(state) {
    if (!state) return;
    let tries = 0;
    const attempt = () => {
      if (mode !== "theater" || String(theaterId) !== String(state.id)) return;
      const v = stageVideo();
      if (!v) { if (++tries < 60) setTimeout(attempt, 250); return; }
      const apply = () => {
        try {
          applyingWatchSound = true;
          if (state.t > 0 && Math.abs(v.currentTime - state.t) > 0.5) v.currentTime = state.t;
          if (state.muted) {
            v.muted = true;
            rememberWatchSound({ muted: true, volume: watchSoundPref.volume });
          } else if (!watchSoundPref.muted) {
            v.muted = false;
            if (watchSoundPref.volume > 0) v.volume = watchSoundPref.volume;
          }
          if (!state.paused && v.paused) {
            const p = v.play();
            if (p && typeof p.catch === "function") p.catch(() => {});
          }
          if (state.paused && !v.paused) v.pause();
        } catch { /* ignore */ }
        applyingWatchSound = false;
      };
      if (v.readyState >= 1) apply();
      else {
        v.addEventListener("loadedmetadata", apply, { once: true });
        v.addEventListener("canplay", apply, { once: true });
      }
      // X sometimes seeks back to 0 shortly after loading; hold the position briefly.
      resumeGuard = { video: v, t: state.t, until: Date.now() + 4000, paused: state.paused };
      const guard = () => {
        if (!resumeGuard || Date.now() > resumeGuard.until || mode !== "theater") { resumeGuard = null; return; }
        const vid = stageVideo() || resumeGuard.video;
        if (vid && resumeGuard.t > 0 && vid.currentTime < resumeGuard.t - 1.5 && !vid.seeking) {
          try { vid.currentTime = resumeGuard.t; } catch { /* ignore */ }
        }
        setTimeout(guard, 300);
      };
      setTimeout(guard, 300);
    };
    attempt();
  }

  function updateCommentsButton() {
    if (commentsBtn) {
      const n = comments.size;
      commentsBtn.querySelector(".xvt-comments-btn-label").textContent = n ? `Comments (${n})` : "Comments";
      commentsBtn.classList.toggle("xvt-active", commentsOpen);
      commentsBtn.setAttribute("aria-pressed", commentsOpen ? "true" : "false");
      if (commentsTitle) commentsTitle.textContent = n ? `Comments (${n})` : "Comments";
    }
  }

  function toggleComments() {
    if (commentsOpen) closeComments(); else openComments();
  }

  function openComments() {
    if (mode !== "theater") return;
    // Replies only exist on the post's own page. If we're watching from a feed,
    // open the post's permalink in Watch Stage and open the drawer there.
    if (!onStatusPageForTheater()) {
      const url = currentPostUrl();
      if (!url) return;
      openWatchPermalink(url, { id: theaterId, queueHop: false, comments: true, resume: true });
      return;
    }
    commentsOpen = true;
    commentsDrawer.classList.add("xvt-open");
    commentsDrawer.setAttribute("aria-hidden", "false");
    scanComments();
    renderComments();
    updateCommentsButton();
    // Pull in a few more replies if X hasn't rendered any yet.
    if (!comments.size) setTimeout(() => { if (commentsOpen && !comments.size) loadMoreComments(); }, 1500);
  }

  function closeComments() {
    commentsOpen = false;
    if (commentsDrawer) {
      commentsDrawer.classList.remove("xvt-open");
      commentsDrawer.setAttribute("aria-hidden", "true");
    }
    updateCommentsButton();
  }

  function resetComments() {
    comments = new Map();
    if (commentsBody) commentsBody.replaceChildren();
    updateCommentsButton();
  }

  function partsFromTweetText(root) {
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.textContent) parts.push({ kind: "text", text: node.textContent });
        return;
      }
      if (node.nodeType !== 1) return;
      const showMore = String(node.textContent || "").replace(/\s+/g, " ").trim();
      if (/^(Show more|Show less)$/i.test(showMore) || (node.getAttribute && node.getAttribute("data-testid") === "tweet-text-show-more-link")) return;
      if (node.tagName === "A") {
        const expanded = node.getAttribute("data-expanded-url") || node.getAttribute("title") || "";
        parts.push(linkPlan(node.getAttribute("href") || "", node.innerText || "", expanded));
        return;
      }
      if (node.tagName === "IMG" && node.alt) {
        parts.push({ kind: "text", text: node.alt });
        return;
      }
      for (const child of node.childNodes) walk(child);
    };
    walk(root);
    return parts.filter((part) => part && (part.text || part.url || part.handle || part.tag));
  }

  function fillRichText(container, parts) {
    if (!container) return;
    container.replaceChildren();
    const list = Array.isArray(parts) ? parts : [];
    for (const part of list) {
      if (!part || part.kind === "text" || !part.kind) {
        container.append(document.createTextNode(part && part.text || ""));
        continue;
      }
      if (part.kind === "url" && /^https?:\/\//i.test(part.url || "")) {
        const link = el("a", {
          class: "xvt-text-link", href: part.url, target: "_blank", rel: "noopener noreferrer",
          text: part.text || part.url
        });
        link.addEventListener("click", (e) => e.stopPropagation());
        container.append(link);
        continue;
      }
      if (part.kind === "mention" && part.handle) {
        const button = el("button", { class: "xvt-text-link", type: "button", text: part.text || "@" + part.handle });
        button.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openCreatorChannel(part.handle);
        });
        container.append(button);
        continue;
      }
      if (part.kind === "hashtag" && part.tag) {
        const button = el("button", { class: "xvt-text-link", type: "button", text: part.text || "#" + part.tag });
        button.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          submitVideoSearch("#" + part.tag);
        });
        container.append(button);
        continue;
      }
      container.append(document.createTextNode(part.text || ""));
    }
  }

  function paintWatchCaption(item, shown) {
    if (!watchCaption) return;
    const translated = shown || (item && item.id && translateShowing.get(item.id));
    const parts = translated
      ? linkifyPlain(translated)
      : (item && item.captionParts && item.captionParts.length ? item.captionParts : linkifyPlain(item && item.caption || ""));
    fillRichText(watchCaption, parts);
    watchCaption.title = parts.map((part) => part && part.text || "").join("");
  }

  function extractReply(article) {
    const link = permalinkOf(article);
    if (!link) return null;
    if (link.id === theaterId) return null;            // the focal post itself
    if (isPromoted(article)) return null;
    const bits = tweetUserBits(article, link.handle);
    let name = bits.name || link.handle, handle = bits.handle || ("@" + link.handle), avatar = bits.avatar;
    const timeText = link.timeEl ? link.timeEl.textContent.trim() : "";
    const textEl = tweetTextNodes(article, true)[0] || null;
    const parts = textEl ? partsFromTweetText(textEl) : [];
    const text = parts.length
      ? parts.map((part) => part.text || "").join("").replace(/\n{3,}/g, "\n\n").trim()
      : (textEl ? textEl.innerText.replace(/\n{3,}/g, "\n\n").trim() : "");
    const hasMedia = !!article.querySelector('video, [data-testid="videoPlayer"], [data-testid="tweetPhoto"], [aria-label="Video"], a[data-engagement-action="media"]');
    const count = (sel) => {
      const n = $(sel, article);
      if (!n) return "";
      const label = n.getAttribute("aria-label") || "";
      const m = label.match(/([\d.,]+\s*[KMB]?)/i);
      const t = m ? m[1].trim() : (n.textContent || "").trim();
      return /^0?$/.test(t) ? "" : t;
    };
    return {
      key: link.id || `${handle}|${text}`,
      id: link.id, url: link.url, handle: link.handle,
      name, displayHandle: handle, avatar, timeText, text, parts, hasMedia,
      likes: count('[data-testid="like"], [data-testid="unlike"], [data-engagement-action="like"]'),
      replies: count('[data-testid="reply"], [data-engagement-action="reply"]')
    };
  }

  function scanComments() {
    commentsScanQueued = false;
    if (mode !== "theater" || !onStatusPageForTheater()) { updateCommentsButton(); return; }
    let added = 0;
    const articles = tweetArticles();
    // Skip the focal article (the one holding the Watch Stage player) as well.
    const focal = currentTheaterArticle();
    for (const article of articles) {
      if (focal && article === focal) continue;
      let r;
      try { r = extractReply(article); } catch { r = null; }
      if (!r) continue;
      const prev = comments.get(r.key);
      if (!prev) { comments.set(r.key, r); added++; }
      else {
        for (const k of ["avatar", "text", "parts", "likes", "replies", "timeText"]) if (!prev[k] && r[k]) prev[k] = r[k];
      }
      rememberStatsComment({
        id: r.id,
        url: r.url,
        handle: r.handle,
        name: r.name,
        text: r.text,
        timeText: r.timeText,
        likes: r.likes,
        parentId: theaterId,
        seenAt: Date.now()
      });
    }
    if (added || (commentsOpen && commentsBody && commentsBody.childElementCount !== comments.size)) renderComments();
    else {
      if (commentsOpen) refreshLikeButtons();
      updateCommentsButton();
    }
  }

  function scheduleCommentsScan() {
    if (commentsScanQueued || mode !== "theater") return;
    commentsScanQueued = true;
    setTimeout(scanComments, 300);
  }

  function restoreStatsComments() {
    statsComments = mergeStatsComments([], ssGet(SS_STATS_COMMENTS) || []);
    statsCommentsSig = statsComments.map((row) => row.id + ":" + (row.likes || "") + ":" + (row.text || "")).join(",");
  }

  function persistStatsComments() {
    ssSet(SS_STATS_COMMENTS, statsComments);
  }

  function rememberStatsComment(raw) {
    const next = mergeStatsComments(statsComments, raw);
    const sig = next.map((row) => row.id + ":" + (row.likes || "") + ":" + (row.text || "")).join(",");
    if (sig === statsCommentsSig && next.length === statsComments.length) return false;
    statsComments = next;
    statsCommentsSig = sig;
    persistStatsComments();
    refreshStudioComments();
    return true;
  }

  function articleReplyingTo(article) {
    if (!article) return false;
    for (const node of $$("span, div, a", article)) {
      if (node.closest('[data-testid="tweetText"]')) continue;
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (/^Replying to\b/i.test(text) && text.length < 90) return true;
    }
    return false;
  }

  function creatorStudioCommentHandle() {
    const forced = studioHandleForced && studioHandleValid(studioHandleForced) ? studioHandleForced : "";
    return studioHandleNormalize(forced || studioHandle || detectMyHandle() || storedMyHandle());
  }

  function extractStatsComment(article, parentId, extra) {
    const link = permalinkOf(article);
    if (!link) return null;
    let name = link.handle;
    let handle = link.handle;
    const bits = tweetUserBits(article, link.handle);
    name = bits.name || link.handle;
    handle = bits.handle || handle;
    const timeText = link.timeEl ? link.timeEl.textContent.trim() : "";
    const textEl = tweetTextNodes(article, true)[0] || null;
    const text = textEl ? textEl.innerText.replace(/\n{3,}/g, "\n\n").trim() : "";
    const likeNode = engagementNode(article, "like");
    let likes = "";
    if (likeNode) {
      const label = likeNode.getAttribute("aria-label") || "";
      const match = label.match(/([\d.,]+\s*[KMB]?)/i);
      const value = match ? match[1].trim() : (likeNode.textContent || "").trim();
      likes = /^0?$/.test(value) ? "" : value;
    }
    const meta = extra && typeof extra === "object" ? extra : {};
    return leanStatsComment({
      id: link.id,
      url: link.url,
      handle,
      name,
      text: text || (article.querySelector('video, [data-testid="videoPlayer"], [data-testid="tweetPhoto"]') ? "(media reply)" : ""),
      timeText,
      likes,
      parentId,
      parentHandle: meta.parentHandle || "",
      replyToHandle: meta.replyToHandle || "",
      seenAt: Date.now()
    });
  }

  function scanStatsComments() {
    statsCommentsScanQueued = false;
    const studioKey = creatorStudioCommentHandle();
    if (!studioKey) return;
    const articles = tweetArticles();
    if (!articles.length) return;
    const focalId = currentStatusId() || (mode === "theater" ? String(theaterId || "") : "");
    let focalIndex = -1;
    let focalHandle = "";
    if (focalId) {
      focalIndex = articles.findIndex((article) => {
        const link = permalinkOf(article);
        return link && String(link.id) === String(focalId);
      });
      if (focalIndex >= 0) {
        const focalLink = permalinkOf(articles[focalIndex]);
        focalHandle = focalLink && focalLink.handle || "";
        if (!focalHandle) {
          try { focalHandle = tweetUserBits(articles[focalIndex], "").handle || ""; } catch { focalHandle = ""; }
        }
      }
      if (!focalHandle) {
        const pathHandle = String(location.pathname || "").match(/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\//);
        if (pathHandle && pathHandle[1].toLowerCase() !== "i") focalHandle = pathHandle[1];
      }
    }
    const incoming = [];
    articles.forEach((article, index) => {
      let link;
      try { link = permalinkOf(article); } catch { link = null; }
      if (!link) return;
      const afterFocal = focalIndex >= 0 && index > focalIndex;
      let replyToHandle = "";
      try { replyToHandle = replyMeta(article).replyingTo || ""; } catch { replyToHandle = ""; }
      const replyState = {
        id: link.id,
        focalId,
        promoted: isPromoted(article),
        replyingTo: !!replyToHandle || articleReplyingTo(article),
        afterFocal,
        focalHandle,
        replyToHandle,
        studioHandle: studioKey
      };
      if (!statsCommentShouldCapture(replyState)) return;
      const parentId = afterFocal && focalId ? focalId : "";
      let row;
      try {
        row = extractStatsComment(article, parentId, {
          parentHandle: afterFocal ? focalHandle : "",
          replyToHandle
        });
      } catch { row = null; }
      if (row) incoming.push(row);
    });
    if (incoming.length) rememberStatsComment(incoming);
  }

  function scheduleStatsCommentsScan() {
    if (statsCommentsScanQueued) return;
    statsCommentsScanQueued = true;
    setTimeout(scanStatsComments, 300);
  }

  function refreshStudioComments() {
    if (!studioOpen || studioTab !== "analytics" || !studioBody) return;
    const current = studioBody.querySelector(".xvt-studio-comments");
    if (!current) return;
    current.replaceWith(renderStudioComments());
  }

  function renderStudioComments() {
    const studioKey = creatorStudioCommentHandle();
    const ownVideos = studioVideosForHandle(studioVideos, studioKey);
    const ownPosts = ownVideos.concat(studioOwnPosts);
    const ownComments = statsCommentsForStudio(statsComments, studioKey, ownPosts);
    const options = statsCommentFilterPlan(ownPosts, ownComments, studioKey);
    statsCommentFilter = statsCommentFilterValue(statsCommentFilter, options);
    const visible = statsCommentsForFilter(ownComments, statsCommentFilter);
    const filter = el("select", {
      class: "xvt-studio-sort xvt-studio-comment-filter",
      "aria-label": "Filter comments by post"
    }, options.map((option) => el("option", { value: option.id, text: option.label })));
    filter.value = statsCommentFilter;
    filter.addEventListener("change", () => {
      statsCommentFilter = statsCommentFilterValue(filter.value, options);
      refreshStudioComments();
    });
    const head = el("div", { class: "xvt-studio-comment-head" }, [
      el("h3", { class: "xvt-studio-heading", text: visible.length ? "Comments (" + visible.length + ")" : "Comments" }),
      filter
    ]);
    const section = el("section", {
      class: "xvt-studio-comments",
      "aria-label": "Comments"
    }, [
      head,
      el("p", { class: "xvt-studio-note", text: "Recent replies to this account, with a direct link to each comment." })
    ]);
    if (!visible.length) {
      section.append(el("p", {
        class: "xvt-studio-note xvt-studio-comments-empty",
        text: studioCommentsLoading
          ? "Loading recent replies…"
          : (ownComments.length && statsCommentFilter !== "all"
            ? "No comments captured for this post yet."
            : "No comments captured yet.")
      }));
      return section;
    }
    const list = el("ol", { class: "xvt-studio-comment-list" });
    for (const row of visible) {
      const meta = [row.handle, row.timeText, row.likes ? countNoun(row.likes, "like") : ""].filter(Boolean).join(" · ");
      const link = el("a", {
        class: "xvt-studio-comment-link",
        href: row.url,
        target: "_blank",
        rel: "noopener noreferrer",
        text: "Open on X"
      });
      bindOpenOnXLink(link, row.url);
      const item = el("li", { class: "xvt-studio-comment" }, [
        el("div", { class: "xvt-studio-comment-main" }, [
          el("div", { class: "xvt-studio-comment-author", text: row.name || row.handle || "Comment" }),
          meta ? el("div", { class: "xvt-studio-comment-meta", text: meta }) : null,
          el("p", { class: "xvt-studio-comment-text", text: row.text || "Open this comment on X." })
        ]),
        link
      ]);
      list.append(item);
    }
    section.append(list);
    return section;
  }

  function renderComments() {
    if (!commentsBody) return;
    commentsBody.replaceChildren();
    if (!comments.size) {
      commentsBody.append(el("div", { class: "xvt-comments-empty" }, [
        el("div", { class: "xvt-comments-empty-title", text: "No comments loaded yet" }),
        el("div", { text: "Click Load more, or open the post on X." })
      ]));
    } else {
      for (const r of comments.values()) commentsBody.append(buildComment(r));
    }
    updateCommentsButton();
  }

  function buildComment(r) {
    const av = el("img", { class: "xvt-comment-avatar xvt-channel-link", alt: "", loading: "lazy", referrerpolicy: "no-referrer", title: `More videos from ${r.displayHandle}` });
    if (r.avatar) av.src = r.avatar;
    const name = el("span", { class: "xvt-comment-name xvt-channel-link", text: r.name, title: `More videos from ${r.displayHandle}` });
    const goChannel = (e) => { e.stopPropagation(); if (r.handle) openCreatorChannel(r.handle); };
    av.addEventListener("click", goChannel);
    name.addEventListener("click", goChannel);
    const head = el("div", { class: "xvt-comment-head" }, [
      name,
      el("span", { class: "xvt-comment-handle", text: r.displayHandle }),
      r.timeText ? el("span", { class: "xvt-comment-time", text: "· " + r.timeText }) : null
    ]);
    const body = el("div", { class: "xvt-comment-text" });
    if (r.text || (r.parts && r.parts.length)) fillRichText(body, r.parts && r.parts.length ? r.parts : linkifyPlain(r.text));
    else if (r.hasMedia) { body.textContent = "(media reply)"; body.classList.add("xvt-comment-muted"); }
    const replyBtn = el("button", { class: "xvt-comment-action xvt-comment-reply", type: "button", title: `Reply to ${r.displayHandle}` }, [
      iconReply(), el("span", { class: "xvt-comment-count", text: r.replies || "" })
    ]);
    replyBtn.addEventListener("click", (e) => { e.stopPropagation(); replyToComment(r); });
    const likeBtn = el("button", { class: "xvt-comment-action xvt-comment-like", type: "button", title: "Like" }, [
      iconHeart(), el("span", { class: "xvt-comment-count", text: r.likes || "" })
    ]);
    likeBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleCommentLike(r, likeBtn); });
    const open = el("a", { class: "xvt-comment-open", href: r.url, target: "_blank", rel: "noopener", text: "Open on X" });
    bindOpenOnXLink(open, r.url);
    const foot = el("div", { class: "xvt-comment-foot" }, [replyBtn, likeBtn, open]);
    const node = el("div", { class: "xvt-comment", "data-xvt-comment": r.key }, [
      av,
      el("div", { class: "xvt-comment-main" }, [head, body, foot])
    ]);
    syncLikeButton(r, likeBtn);
    return node;
  }

  // Find the live X article for a comment (X recycles articles while scrolling).
  function refreshLikeButtons() {
    if (!commentsBody) return;
    for (const c of commentsBody.querySelectorAll(".xvt-comment")) {
      const r = comments.get(c.dataset.xvtComment);
      const btn = c.querySelector(".xvt-comment-like");
      if (r && btn) syncLikeButton(r, btn);
    }
  }

  function findCommentArticle(r) {
    if (!r || !r.id) return null;
    for (const article of tweetArticles()) {
      const link = permalinkOf(article);
      if (link && String(link.id) === String(r.id)) return article;
    }
    return null;
  }

  function engagementControl(article, kind) {
    if (!article) return null;
    const legacy = kind === "like"
      ? ($('[data-testid="unlike"]', article) || $('[data-testid="like"]', article))
      : null;
    const node = legacy || $('[data-engagement-action="' + kind + '"]', article);
    if (!node) return null;
    if (node.matches && node.matches('button, [role="button"]')) return node;
    return (node.querySelector && node.querySelector('button, [role="button"]')) || node;
  }

  function likeInfo(article) {
    const like = engagementControl(article, "like");
    if (!like) return null;
    const label = like.getAttribute("aria-label") || "";
    const wrap = article.querySelector('[data-engagement-action="like"]');
    const pressed = like.getAttribute("aria-pressed") === "true"
      || !!(wrap && wrap.getAttribute("aria-pressed") === "true")
      || /\bunlike\b|\bliked\b/i.test(label)
      || !!$('[data-testid="unlike"]', article);
    const m = label.match(/([\d.,]+\s*[KMB]?)/i);
    let count = m ? m[1].trim() : (like.textContent || "").trim();
    if (/^0$/.test(count)) count = "";
    return { button: like, liked: pressed, count };
  }

  function syncLikeButton(r, likeBtn) {
    const article = findCommentArticle(r);
    const info = article ? likeInfo(article) : null;
    const liked = info ? info.liked : !!r.liked;
    const count = info ? info.count : (r.likes || "");
    if (info) { r.liked = liked; r.likes = count; }
    likeBtn.classList.toggle("xvt-liked", liked);
    likeBtn.title = liked ? "Unlike" : "Like";
    likeBtn.setAttribute("aria-pressed", liked ? "true" : "false");
    likeBtn.querySelector(".xvt-comment-count").textContent = count || "";
    const missing = !article || !info;
    likeBtn.classList.toggle("xvt-unavailable", missing);
    if (missing) likeBtn.title = "Scroll to load this comment on X, then try again";
  }

  function toggleCommentLike(r, likeBtn) {
    const article = findCommentArticle(r);
    const info = article ? likeInfo(article) : null;
    if (!info) {
      showCommentsToast("This comment isn't loaded on X right now. Click Load more, then try again.", true);
      syncLikeButton(r, likeBtn);
      return;
    }
    try { info.button.click(); } catch { /* ignore */ }
    setTimeout(() => syncLikeButton(r, likeBtn), 250);
    setTimeout(() => syncLikeButton(r, likeBtn), 900);
  }

  function replyToComment(r) {
    if (!replyInput) return;
    const mention = `${r.displayHandle || "@" + r.handle} `;
    if (!replyInput.value.startsWith(mention)) replyInput.value = mention + replyInput.value;
    replyInput.placeholder = `Reply to ${r.displayHandle}…`;
    replyInput.focus();
    replyInput.setSelectionRange(replyInput.value.length, replyInput.value.length);
  }

  function showCommentsToast(msg, warn) {
    if (!commentsToast) return;
    commentsToast.textContent = msg;
    commentsToast.classList.toggle("xvt-toast-warn", !!warn);
    commentsToast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { commentsToast.hidden = true; }, warn ? 4500 : 2500);
  }

  function findComposer() {
    // X's inline reply composer on the status page (not inside our drawer).
    const boxes = $$('[data-testid="tweetTextarea_0"]').filter((n) => !n.closest("#xvt-comments-drawer"));
    return boxes[0] || null;
  }

  function composerButton() {
    const btns = $$('[data-testid="tweetButtonInline"]').filter((n) => !n.closest("#xvt-comments-drawer"));
    return btns[0] || null;
  }

  function buttonDisabled(btn) {
    return !btn || btn.disabled || btn.getAttribute("aria-disabled") === "true";
  }

  function insertIntoEditor(editor, text) {
    try { editor.focus(); } catch { /* ignore */ }
    let ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch { ok = false; }
    const current = (editor.innerText || editor.textContent || "").trim();
    if (!ok || !current) {
      try {
        editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: text }));
        editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      } catch { /* ignore */ }
    }
  }

  async function postInlineReply() {
    if (replyPosting || !replyInput) return;
    const text = replyInput.value.trim();
    if (!text) { replyInput.focus(); return; }
    replyPosting = true;
    replySendBtn.disabled = true;
    try {
      let editor = findComposer();
      if (!editor) {
        showCommentsToast("Couldn't find X's reply box. Use Open on X to reply.", true);
        return;
      }
      // Expand X's inline composer if needed.
      try { editor.click(); editor.focus(); } catch { /* ignore */ }
      await new Promise((res) => setTimeout(res, 150));
      editor = findComposer() || editor;
      insertIntoEditor(editor, text);

      let btn = null;
      for (let i = 0; i < 15; i++) {
        await new Promise((res) => setTimeout(res, 200));
        btn = composerButton();
        if (!buttonDisabled(btn)) break;
      }
      if (buttonDisabled(btn)) {
        showCommentsToast("X didn't accept the reply text. Use Open on X to reply.", true);
        return;
      }
      btn.click();
      replyInput.value = "";
      replyInput.style.height = "auto";
      replyInput.placeholder = "Write a reply…";
      showCommentsToast("Reply posted!");
      setTimeout(() => { scanComments(); renderComments(); }, 1200);
      setTimeout(() => { scanComments(); renderComments(); }, 3000);
    } finally {
      replyPosting = false;
      replySendBtn.disabled = false;
    }
  }

  async function loadMoreComments() {
    if (commentsLoading || mode !== "theater") return;
    if (!onStatusPageForTheater()) { openComments(); return; }
    commentsLoading = true;
    commentsLoadBtn.disabled = true;
    commentsLoadBtn.textContent = "Loading…";
    const before = comments.size;
    // Remember playback so scrolling the replies can't restart the video.
    const vBefore = stageVideo();
    const keep = vBefore ? { t: vBefore.currentTime, paused: vBefore.paused } : null;
    // Gentle scroll of X's underlying replies page in small steps.
    for (let i = 0; i < 4; i++) {
      window.scrollBy({ top: 700, behavior: "auto" });
      await new Promise((r) => setTimeout(r, 600));
      scanComments();
    }
    await new Promise((r) => setTimeout(r, 600));
    scanComments();
    renderComments();
    if (keep && keep.t > 0 && mode === "theater") {
      const v = stageVideo();
      if (v && v.currentTime < keep.t - 1.5) {
        try {
          v.currentTime = keep.t;
          if (!keep.paused && v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
        } catch { /* ignore */ }
      }
    }
    commentsLoadBtn.disabled = false;
    const gained = comments.size - before;
    commentsLoadBtn.textContent = gained > 0 ? `+${gained} loaded` : "Load more";
    setTimeout(() => { if (!commentsLoading) commentsLoadBtn.textContent = "Load more"; }, 2500);
    commentsLoading = false;
  }

  function replyOnX() {
    const url = currentPostUrl();
    const alreadyThere = onStatusPageForTheater();
    closeComments();
    leaveTheaterUI();
    theaterFrom = null;
    ssDel(SS_RESTORE);
    applyVisibility();
    if (!alreadyThere && url) navigateApp(url);
  }

  // ---------------------------------------------------------------- home, likes, saved categories
  let saveAnchor = null;

  function homeLogo(compact) {
    const btn = el("button", {
      class: "xvt-logo" + (compact ? " xvt-logo-compact" : ""),
      type: "button",
      title: "X Video Tube home",
      "aria-label": "X Video Tube home"
    }, [
      logoMark(),
      el("span", { class: "xvt-logo-text", text: "Video Tube" })
    ]);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      goHome();
    });
    return btn;
  }

  function goHome() {
    closeSaveMenu();
    closeAppMenu();
    closeSavedPanel();
    closeHelp();
    closeLibraryHelp();
    if (libraryOpen) closeLibraryPanel(false);
    const plan = homeClickPlan({ path: location.pathname + location.search, mode });
    beginHomeSearchClear();
    if (plan.exitTheater && mode === "theater") {
      leaveTheaterUI();
      theaterFrom = null;
    }
    if (xFolderView || homeItemsBeforeBookmarks) {
      restoreHomeViewFromBookmarks("logo");
      return;
    }
    if (savedFilter) setSavedFilter(null);
    else renderSavedBar();
    if (plan.navigateHome) {
      navigateApp(plan.url);
      return;
    }
    if (!enabled) setEnabled(true);
    else {
      mode = "grid";
      applyVisibility();
      scan();
      scheduleRender();
    }
  }

  function setEmptyCopy(kind) {
    if (!emptyMsg) return;
    const title = emptyMsg.querySelector(".xvt-empty-title");
    const sub = emptyMsg.querySelector(".xvt-empty-sub");
    if (!title || !sub) return;
    if (kind === "saved") {
      title.textContent = "Nothing saved here yet";
      sub.textContent = "Use Save on a video card or in Watch Stage to file videos into this category.";
    } else if (kind === "bookmarks-loading") {
      title.textContent = "Loading bookmarks...";
      sub.textContent = "Fetching your bookmarked videos from X.";
    } else if (kind === "bookmarks") {
      title.textContent = "No videos in this list";
      sub.textContent = "Text posts and image-only bookmarks stay on X. This grid shows videos only.";
    } else if (kind === "read") {
      title.textContent = "Looking for posts…";
      sub.textContent = "Posts from this feed will appear here as X loads them. Try “Load More Posts”, or pick a feed above.";
    } else if (kind === "filters") {
      const copy = searchFiltersEmptyCopy(viewMode, searchFilters);
      title.textContent = copy.title;
      sub.textContent = copy.sub;
    } else if (kind === "mosaic" || kind === "mosaic-pinned" || kind === "mosaic-collection") {
      const copy = mosaicEmptyCopy(kind === "mosaic-collection" ? "collection" : kind === "mosaic-pinned" ? "pinned" : "live");
      title.textContent = copy.title;
      sub.textContent = copy.sub;
    } else if (kind === "length") {
      const copy = watchLengthEmptyCopy(watchLengthFilter);
      title.textContent = copy.title;
      sub.textContent = copy.sub;
    } else if (kind === "none") {
      title.textContent = "No videos found";
      sub.textContent = "This feed did not load any videos. Try Load More Videos, or pick another feed above.";
    } else {
      title.textContent = "Looking for videos…";
      sub.textContent = "Videos from this feed will appear here as X loads them. Try “Load More Videos”, or pick a feed above.";
    }
    if (emptyClearFiltersBtn) emptyClearFiltersBtn.hidden = kind !== "filters";
    if (emptyResetLengthBtn) emptyResetLengthBtn.hidden = kind !== "length";
    if (emptyLoadMoreBtn) emptyLoadMoreBtn.hidden = kind !== "length";
  }

  function dismissSavedFilter() {
    if (xFolderView) clearXFolderView();
    if (!savedFilter) return;
    savedFilter = null;
    savedSig = "";
    featuredDirty = true;
    if (grid) {
      grid.replaceChildren();
      renderedIds = new Set();
    }
    renderSavedBar();
  }

  function setSavedFilter(id) {
    closeSavedPanel();
    savedFilter = id || null;
    savedSig = "";
    featuredDirty = true;
    closeSaveMenu();
    if (grid) {
      grid.replaceChildren();
      renderedIds = new Set();
    }
    if (featured) featuredKey = "";
    renderSavedBar();
    if (savedFilter) renderSavedView();
    else {
      setEmptyCopy("live");
      scheduleRender();
    }
  }

  function renderSavedView() {
    paintChannelLead();
    if (!grid || !savedFilter) return;
    const videos = filterWatchItemsByLength(videosForFilter(library, savedFilter), watchLengthFilter);
    const sig = savedFilter + "\n" + watchLengthFilter + "\n" + videos.map((v) => [v.id, v.poster, v.caption, v.duration, categoryIdsForVideo(library, v.id).join(".")].join("|")).join("\n");
    updateCount();
    if (sig === savedSig && grid.childElementCount === videos.length) return;
    savedSig = sig;
    grid.replaceChildren();
    renderedIds = new Set();
    if (featured) {
      featured.hidden = true;
      featured.replaceChildren();
      featuredKey = "";
    }
    setEmptyCopy(videos.length === 0 && watchLengthFilterOn() ? "length" : "saved");
    if (emptyMsg) emptyMsg.hidden = videos.length > 0;
    for (const video of videos) grid.append(buildCard(video));
    syncCardActions();
  }

  const X_FOLDER_OPS = {
    BookmarkFoldersSlice: ["i78YDd0Tza-dV4SYs58kRg"],
    bookmarksAddToFolderFoldersQuery: ["dtlRz5MqxjwWNFevJierMw"],
    BookmarkFolderTimeline: ["hNY7X2xE2N7HVF6Qb_mu6w", "g5l-N4fpbp7B-1OAbOdGzw"],
    Bookmarks: ["fjf5b5Lu82lYMSBRhppK2g", "qToeLeMs43Q8cr7tRYXmaQ", "uKP9v_I31k0_VSBmlpq2Xg"],
    BookmarkTimeline: ["eeBBrB2i_geJHTeK61GYxQ"],
    HomeLatestTimelineQuery: ["uhqU1LgXtM79WF6kDe3t6g"],
    UserByScreenName: ["AMIBMjtxEEATh4z8V9GtRg", "Gb-d6r0vxPOADdG62OEBpQ", "G3KGOASz96M-Qu0nwmGXNg"],
    UserByRestId: ["mxaYWwt52eAb6OAzYHMVzg", "tD8zKvQzwY3kdx5yz6YmOw", "GazOglcBZj37aC2iLjJ5hg", "xf3jd90KKBCUxdlI_tNHZw"],
    UserMedia: ["QWOimofaocjeRda7Tm5pNA", "VyudDWQnr9vJNw7GasFz2g", "Ma9mPDLfvU0FIg-USZPX2w", "FjGqmSbAmWrp4U33SysuuQ"],
    UserTweets: ["7_KBXBpG0zBPRN6UCIV0-w", "D6z-FJI2pKuwEeYYxVIGbg", "V7H0Ap3_Hh2FyS75OCDO3Q", "OdBLACRZ0-9NikpJotaT7g"],
    UserOriginalsTimeline: ["Rf7jALCjMzGchW8lPvEIEw", "F3G579cN5xm0xa_j76q08Q", "xVdXIBtRqlmSdNtJFJv-Ug"],
    SearchTimeline: ["sWZ1gDRWJeyq091NSuyu8A"],
    SearchByRawQuery: ["cYV_uJTpW2nt6m4PSKKRsQ"],
    TweetDetail: ["4JZY_uKkLE8UD637ceBc-A", "JSFuBgYJEe9FMyB4P9XwwA", "lAupyVZsL-_LtGuRfwzAaQ"],
    NotificationsTimeline: ["RCtPKym4fKYKfBr2M4ULbg", "XANkUc-HLIcCl8q85rGC2A", "Dq3rS49hDF4W-3cNQyTxUg"],
    DeleteTweet: ["nxpZCY2K-I6QoFHAHeojFQ"],
    createBookmarkFolder: ["6Xxqpq8TM_CREYiuof_h5w"],
    bookmarkTweetToFolder: ["4KHZvvNbHNf07bsgnL9gWA"],
    CreateBookmark: ["aoDbu3RHznuiSkQ9aNM67Q", "9559L3Eb62SZndMSVHIeNw"],
    DeleteBookmark: ["Wlmlj2-xzyS1GN3a6cj-mQ", "jTTS9lZmxUq-eYwmY8pHiA"],
    DeleteBookmarkFolder: ["2UTTsO-6zs93XqlEUZPsSg"],
    FavoriteTweet: ["lI07N6Otwv1PhnEgXILM7A", "gWHQmsY1Atd_XuOoMR2v5A"],
    UnfavoriteTweet: ["ZYKSe-w7KEslx3JhSIk5LA", "jd_5MSDRzKH4MJ3c4BmrqQ"],
    CreateRetweet: ["mbRO74GrOvSfRcJnlMapnQ", "lBRHQaQKWQwF0eaGzH209w"],
    DeleteRetweet: ["ZyZigVsNiFO6v1dEks1eWg", "TSIYEnua4u_yleM5nrWzFw"],
    CreateTweet: ["XDnXQiTvqHPuGYj-cyt0dQ", "I71RcOCR-8JJZwrAEM1ylQ", "l4hk8uVGvR-a8kzQ4nOhPA"]
  };
  // X's rebuilt web app renamed several write operations. The request path and
  // the query id both have to use the name the current bundle publishes.
  const X_OP_WIRE = {
    CreateBookmark: "BookmarkAdd",
    DeleteBookmark: "BookmarkDelete",
    UnfavoriteTweet: "likeButtonControlUnfavoriteMutation",
    DeleteRetweet: "retweetButtonUnretweetMutation"
  };
  const X_OP_FROM_WIRE = {
    BookmarkAdd: "CreateBookmark",
    BookmarkDelete: "DeleteBookmark",
    likeButtonControlUnfavoriteMutation: "UnfavoriteTweet",
    retweetButtonUnretweetMutation: "DeleteRetweet"
  };
  const X_OP_LEGACY_WIRE = {
    CreateBookmark: "CreateBookmark",
    DeleteBookmark: "DeleteBookmark",
    UnfavoriteTweet: "UnfavoriteTweet",
    DeleteRetweet: "DeleteRetweet"
  };
  const X_OP_LEGACY_IDS = {
    CreateBookmark: "aoDbu3RHznuiSkQ9aNM67Q",
    DeleteBookmark: "Wlmlj2-xzyS1GN3a6cj-mQ",
    FavoriteTweet: "lI07N6Otwv1PhnEgXILM7A",
    UnfavoriteTweet: "ZYKSe-w7KEslx3JhSIk5LA",
    CreateRetweet: "mbRO74GrOvSfRcJnlMapnQ",
    DeleteRetweet: "ZyZigVsNiFO6v1dEks1eWg",
    CreateTweet: "l4hk8uVGvR-a8kzQ4nOhPA"
  };
  const X_RELAY_PROVIDERS = {
    __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: true,
    __relay_internal__pv__replydownvoteenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: true,
    __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
    __relay_internal__pv__brandpartnerreviewenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
    __relay_internal__pv__brandpartnertaggingenabledrelayprovider: false,
    __relay_internal__pv__composerv2enabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: true,
    __relay_internal__pv__xclientsfeaturestweetcomponentssupplementaryframeenabledrelayprovider: false,
    __relay_internal__pv__timelineuserbioautotranslationrelayprovider: false
  };
  const X_CREATE_TWEET_FEATURE_NAMES = [
    "premium_content_api_read_enabled",
    "communities_web_enable_tweet_community_results_fetch",
    "c9s_tweet_anatomy_moderator_badge_enabled",
    "responsive_web_grok_analyze_button_fetch_trends_enabled",
    "responsive_web_grok_analyze_post_followups_enabled",
    "rweb_cashtags_composer_attachment_enabled",
    "responsive_web_jetfuel_frame",
    "rweb_sports_post_context_enabled",
    "x_elections_post_context_enabled",
    "responsive_web_grok_share_attachment_enabled",
    "responsive_web_grok_annotations_enabled",
    "responsive_web_edit_tweet_api_enabled",
    "rweb_conversational_replies_downvote_enabled",
    "graphql_is_translatable_rweb_tweet_is_translatable_enabled",
    "view_counts_everywhere_api_enabled",
    "longform_notetweets_consumption_enabled",
    "responsive_web_twitter_article_tweet_consumption_enabled",
    "content_disclosure_indicator_enabled",
    "content_disclosure_ai_generated_indicator_enabled",
    "responsive_web_grok_show_grok_translated_post",
    "responsive_web_grok_analysis_button_from_backend",
    "post_ctas_fetch_enabled",
    "longform_notetweets_rich_text_read_enabled",
    "longform_notetweets_inline_media_enabled",
    "profile_label_improvements_pcf_label_in_post_enabled",
    "responsive_web_profile_redirect_enabled",
    "rweb_tipjar_consumption_enabled",
    "verified_phone_label_enabled",
    "responsive_web_nested_quote_preview_enabled",
    "articles_preview_enabled",
    "rweb_cashtags_enabled",
    "responsive_web_grok_community_note_auto_translation_is_enabled",
    "freedom_of_speech_not_reach_fetch_enabled",
    "standardized_nudges_misinfo",
    "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled",
    "responsive_web_grok_image_annotation_enabled",
    "responsive_web_grok_imagine_annotation_enabled",
    "responsive_web_made_on_x_label_enabled",
    "responsive_web_graphql_timeline_navigation_enabled"
  ];
  const X_CREATE_TWEET_TOGGLES = [
    "withArticleRichContentState", "withArticlePlainText", "withArticleSummaryText", "withArticleVoiceOver",
    "withGrokAnalyze", "withDisallowedReplyControls", "withPayments", "withDmBlocks", "withAuxiliaryUserLabels"
  ];
  const X_FEATURE_DEFAULTS = {
    premium_content_api_read_enabled: false,
    communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: false,
    rweb_cashtags_composer_attachment_enabled: true,
    responsive_web_jetfuel_frame: true,
    rweb_sports_post_context_enabled: true,
    x_elections_post_context_enabled: true,
    responsive_web_grok_share_attachment_enabled: true,
    responsive_web_grok_annotations_enabled: true,
    responsive_web_edit_tweet_api_enabled: true,
    rweb_conversational_replies_downvote_enabled: false,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    content_disclosure_indicator_enabled: true,
    content_disclosure_ai_generated_indicator_enabled: true,
    responsive_web_grok_show_grok_translated_post: true,
    responsive_web_grok_analysis_button_from_backend: true,
    post_ctas_fetch_enabled: false,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: false,
    profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: true,
    rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false,
    responsive_web_nested_quote_preview_enabled: true,
    articles_preview_enabled: true,
    rweb_cashtags_enabled: true,
    responsive_web_grok_community_note_auto_translation_is_enabled: true,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    responsive_web_grok_image_annotation_enabled: true,
    responsive_web_grok_imagine_annotation_enabled: true,
    responsive_web_made_on_x_label_enabled: false,
    responsive_web_graphql_timeline_navigation_enabled: true,
    rweb_video_screen_enabled: false,
    responsive_web_jetfuel_supplementary_frame_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_enhance_cards_enabled: false
  };
  const X_WEB_BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
  const X_GQL_FEATURES = {
    responsive_web_graphql_timeline_navigation_enabled: true,
    verified_phone_label_enabled: false,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: true,
    responsive_web_enhance_cards_enabled: false
  };
  let xFolderOps = {};
  let xOpFeatures = {};
  let xOpToggles = {};
  let xOpProviders = {};
  let xBearer = "";
  let xFeatureValues = null;
  let xClassicMainChecked = false;
  let xGraphqlHost = "";
  const xLearnedOps = {};

  function logXFolderFallback(reason) {
    try { console.info("X Video Tube: bookmark folders unavailable (" + reason + "). Using saved categories."); } catch { /* ignore */ }
  }

  function absorbXOps(text) {
    if (!text) return;
    const bearer = text.match(/AAAA[A-Za-z0-9%]{30,}/);
    if (bearer) xBearer = bearer[0];
    const patterns = [
      /queryId:"([A-Za-z0-9_-]{10,})",operationName:"([A-Za-z0-9_]+)"/g,
      /operationName:"([A-Za-z0-9_]+)",queryId:"([A-Za-z0-9_-]{10,})"/g,
      /"queryId":"([A-Za-z0-9_-]{10,})","operationName":"([A-Za-z0-9_]+)"/g,
      /"operationName":"([A-Za-z0-9_]+)","queryId":"([A-Za-z0-9_-]{10,})"/g,
      /params:\{id:`([A-Za-z0-9_-]{10,})`,metadata:\{\},name:`([A-Za-z0-9_]+)`/g,
      /id:`([A-Za-z0-9_-]{10,})`,metadata:\{\},name:`([A-Za-z0-9_]+)`/g
    ];
    for (let p = 0; p < patterns.length; p++) {
      const re = patterns[p];
      const idFirst = p === 0 || p === 2 || p === 4 || p === 5;
      let match;
      while ((match = re.exec(text))) {
        const id = idFirst ? match[1] : match[2];
        const wire = idFirst ? match[2] : match[1];
        const name = X_OP_FROM_WIRE[wire] || wire;
        if (X_FOLDER_OPS[name]) xFolderOps[name] = id;
      }
    }
    const records = String(text).matchAll(/queryId:"([A-Za-z0-9_-]{10,})",operationName:"([A-Za-z0-9_]+)",operationType:"(?:query|mutation)",metadata:\{featureSwitches:\[(.*?)\],fieldToggles:\[(.*?)\]\}/g);
    for (const record of records) {
      const name = X_OP_FROM_WIRE[record[2]] || record[2];
      if (!X_FOLDER_OPS[name] && name !== "CreateTweet") continue;
      xFolderOps[name] = record[1];
      xOpFeatures[name] = record[3].split(",").map((part) => part.replace(/"/g, "").trim()).filter(Boolean);
      xOpToggles[name] = record[4].split(",").map((part) => part.replace(/"/g, "").trim()).filter(Boolean);
    }
    const provided = String(text).matchAll(/name:`([A-Za-z0-9_]+)`[\s\S]{0,180}providedVariables:\{([^}]*)\}/g);
    for (const record of provided) {
      const name = X_OP_FROM_WIRE[record[1]] || record[1];
      const keys = record[2].match(/__relay_internal__pv__[A-Za-z0-9_]+/g) || [];
      if (keys.length) xOpProviders[name] = keys;
    }
    const created = String(text).match(/id:`([A-Za-z0-9_-]{10,})`,metadata:\{\},name:`CreateTweet`/);
    if (created && created[1]) xFolderOps.CreateTweet = created[1];
  }

  function readXFeatureValues() {
    if (xFeatureValues) return xFeatureValues;
    const values = Object.assign({}, X_FEATURE_DEFAULTS);
    const blobs = [];
    try {
      for (const node of document.querySelectorAll("script")) {
        const text = node.textContent || "";
        if (text.indexOf('":{"value":') !== -1) blobs.push(text);
      }
    } catch { /* ignore */ }
    for (const blob of blobs) {
      const re = /"([A-Za-z0-9_]+)":\{"value":(true|false)\}/g;
      let match;
      while ((match = re.exec(blob))) values[match[1]] = match[2] === "true";
    }
    xFeatureValues = values;
    return values;
  }

  function featuresForOperation(name) {
    const values = readXFeatureValues();
    const names = (xOpFeatures[name] && xOpFeatures[name].length)
      ? xOpFeatures[name]
      : (name === "CreateTweet" || name === "TweetDetail" || name === "SearchTimeline" || name === "SearchByRawQuery" ? X_CREATE_TWEET_FEATURE_NAMES.concat(["rweb_video_screen_enabled", "responsive_web_jetfuel_supplementary_frame_enabled", "creator_subscriptions_tweet_preview_api_enabled", "responsive_web_enhance_cards_enabled"]) : null);
    if (!names) return null;
    const features = {};
    for (const flag of names) features[flag] = values[flag] === true;
    return features;
  }

  function togglesForOperation(name) {
    const names = (xOpToggles[name] && xOpToggles[name].length)
      ? xOpToggles[name]
      : (name === "CreateTweet" || name === "TweetDetail" || name === "SearchTimeline" ? X_CREATE_TWEET_TOGGLES : null);
    if (!names) return null;
    const toggles = {};
    for (const flag of names) toggles[flag] = false;
    return toggles;
  }

  function relayProvidersForOperation(name, variables) {
    const keys = xOpProviders[name] || (name === "CreateTweet" || name === "TweetDetail" || name === "SearchByRawQuery" || name === "BookmarkTimeline" || name === "Bookmarks" || name === "HomeLatestTimelineQuery" ? Object.keys(X_RELAY_PROVIDERS) : []);
    if (!keys.length) return variables || {};
    const next = Object.assign({}, variables || {});
    const values = readXFeatureValues();
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(next, key)) continue;
      if (key.indexOf("appviewerisloggedin") !== -1) next[key] = true;
      else if (key.indexOf("groktranslatedpost") !== -1) next[key] = values.responsive_web_grok_show_grok_translated_post === true;
      else if (key.indexOf("replydownvote") !== -1) next[key] = values.rweb_conversational_replies_downvote_enabled === true;
      else if (key.indexOf("postcta") !== -1) next[key] = values.post_ctas_fetch_enabled === true;
      else if (key.indexOf("grokanalyzepost") !== -1) next[key] = values.responsive_web_grok_analyze_post_followups_enabled === true;
      else if (key.indexOf("noteautotranslation") !== -1) next[key] = values.responsive_web_grok_community_note_auto_translation_is_enabled === true;
      else if (key.indexOf("sportspostcontext") !== -1) next[key] = values.rweb_sports_post_context_enabled === true;
      else if (key.indexOf("liveeventpostcontext") !== -1) next[key] = values.x_elections_post_context_enabled === true;
      else next[key] = X_RELAY_PROVIDERS[key] === true;
    }
    return next;
  }

  function pageUsesClassicClient() {
    try {
      for (const node of document.querySelectorAll("script[src]")) {
        if (/responsive-web\/client-web\/main\./i.test(node.src || "")) return true;
      }
    } catch { /* ignore */ }
    return false;
  }

  function discoverXFolderOps() {
    const scripts = document.querySelectorAll("script");
    for (const node of scripts) {
      if (node.src) continue;
      const text = node.textContent || "";
      if (!text || text.length > 400000) continue;
      absorbXOps(text);
    }
  }

  function xBundleUrls() {
    const urls = [];
    const add = (value) => {
      const src = String(value || "");
      if (!/abs\.twimg\.com\/(?:x-web\/.+\.js|responsive-web\/client-web\/main\.[^/?]+\.js)(?:$|\?)/i.test(src)) return;
      if (urls.indexOf(src) === -1) urls.push(src);
    };
    try {
      for (const node of document.querySelectorAll("script[src]")) add(node.src);
    } catch { /* ignore */ }
    return urls.slice(0, 12);
  }

  function noteBundleImports(text, baseUrl) {
    const found = [];
    const re = /(?:from|import)\s*\(?\s*[`'"](\.\/[^`'"]+\.js)[`'"]/g;
    let match;
    while ((match = re.exec(String(text || "")))) {
      try {
        let url = new URL(match[1], baseUrl).href;
        url = url.replace("/x-web/x-web/", "/x-web/");
        if (found.indexOf(url) === -1) found.push(url);
      } catch { /* ignore a bad relative chunk */ }
    }
    return found;
  }

  const xBundleSeen = new Set();
  let xBundleFailures = 0;
  let xBundleDiscoveryDone = false;

  async function discoverXOpsFromBundles() {
    if (xBundleDiscoveryDone || xBundleFailures >= 3) return;
    try { discoverXFolderOps(); } catch { /* ignore */ }
    const urls = xBundleUrls().filter((url) => !xBundleSeen.has(url));
    if (!xClassicMainChecked && !urls.some((url) => /responsive-web\/client-web\/main\./i.test(url))) {
      xClassicMainChecked = true;
      try {
        const page = await fetch("https://x.com/i/jf/", { credentials: "omit" });
        const html = page.ok ? await page.text() : "";
        const main = html.match(/https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main\.[^"'\\\s]+\.js/);
        if (main && urls.indexOf(main[0]) === -1) urls.push(main[0]);
      } catch { /* classic bundle stays optional */ }
    }
    for (let i = 0; i < urls.length && i < 12; i++) {
      const url = urls[i];
      if (xBundleSeen.has(url)) continue;
      xBundleSeen.add(url);
      try {
        const res = await fetch(url, { credentials: "omit" });
        if (!res.ok) {
          xBundleFailures++;
          if (xBundleFailures >= 3) {
            xBundleDiscoveryDone = true;
            break;
          }
          continue;
        }
        const text = await res.text();
        if (!text || text.length >= 2500000) continue;
        absorbXOps(text);
        for (const next of noteBundleImports(text, url)) {
          if (xBundleSeen.has(next) || !/abs\.twimg\.com\/(?:x-web\/.+\.js|responsive-web\/client-web\/main\.[^/?]+\.js)(?:$|\?)/i.test(next)) continue;
          urls.push(next);
        }
      } catch {
        xBundleFailures++;
        if (xBundleFailures >= 3) {
          xBundleDiscoveryDone = true;
          break;
        }
      }
    }
    xBundleDiscoveryDone = true;
  }

  function wireOperationName(name, queryId) {
    if (X_OP_LEGACY_IDS[name] && X_OP_LEGACY_IDS[name] === queryId && X_OP_LEGACY_WIRE[name]) {
      return X_OP_LEGACY_WIRE[name];
    }
    return X_OP_WIRE[name] || name;
  }

  function mutationVariablesForRequest(name, queryId, variables) {
    const vars = variables && typeof variables === "object" ? variables : {};
    const legacy = X_OP_LEGACY_IDS[name] && X_OP_LEGACY_IDS[name] === queryId;
    if (legacy || (name === "CreateTweet" && queryId === "XDnXQiTvqHPuGYj-cyt0dQ")) {
      return vars.tweet_id || vars.source_tweet_id ? vars : legacyMutationVariables(name, vars);
    }
    return modernMutationVariables(name, vars);
  }

  function tweetIdFromVariables(variables) {
    const vars = variables || {};
    return String(vars.tweetId || vars.tweet_id || vars.source_tweet_id || "").trim();
  }

  function modernMutationVariables(name, variables) {
    const id = tweetIdFromVariables(variables);
    if (name === "FavoriteTweet" || name === "UnfavoriteTweet" || name === "CreateRetweet") {
      return { tweetId: id, engagementRequest: variables && variables.engagementRequest != null ? variables.engagementRequest : null };
    }
    if (name === "CreateBookmark" || name === "DeleteBookmark" || name === "DeleteRetweet") {
      return { tweetId: id };
    }
    if (name === "CreateTweet") {
      const reply = variables && variables.reply ? variables.reply : null;
      const next = {
        tweet_text: String((variables && variables.tweet_text) || ""),
        media: (variables && variables.media) || { media_entities: [], possibly_sensitive: false },
        semantic_annotation_ids: (variables && variables.semantic_annotation_ids) || [],
        dark_request: false,
        disallowed_reply_options: null
      };
      if (reply && reply.in_reply_to_tweet_id) {
        next.reply = {
          exclude_reply_user_ids: Array.isArray(reply.exclude_reply_user_ids) ? reply.exclude_reply_user_ids : [],
          in_reply_to_tweet_id: String(reply.in_reply_to_tweet_id)
        };
      }
      return next;
    }
    return variables || {};
  }

  function legacyMutationVariables(name, variables) {
    const id = tweetIdFromVariables(variables);
    if (name === "DeleteRetweet") return { source_tweet_id: id, dark_request: false };
    if (name === "UnfavoriteTweet") return { tweet_id: id, dark_request: false };
    if (name === "CreateRetweet") return { tweet_id: id, dark_request: false };
    if (name === "FavoriteTweet" || name === "CreateBookmark" || name === "DeleteBookmark") return { tweet_id: id };
    if (name === "CreateTweet") {
      return {
        tweet_text: String((variables && variables.tweet_text) || ""),
        reply: variables && variables.reply ? variables.reply : undefined,
        media: { media_entities: [], possibly_sensitive: false },
        semantic_annotation_ids: [],
        dark_request: false,
        disallowed_reply_options: null
      };
    }
    return variables || {};
  }

  function logMutationFailure(name, response) {
    const status = response && response.httpStatus;
    const errors = response && response.body && Array.isArray(response.body.errors) ? response.body.errors : [];
    const message = errors[0] && errors[0].message ? String(errors[0].message).slice(0, 180) : "";
    let body = "";
    try { body = JSON.stringify(response && response.body != null ? response.body : null); } catch { body = ""; }
    try {
      console.info("MorphX mutation failed", {
        operation: name,
        wire: response && response.wire || "",
        queryId: response && response.queryId || "",
        httpStatus: status || 0,
        message: message,
        body: body
      });
    } catch { /* ignore */ }
  }

  function readCt0() {
    const match = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function rememberGraphqlRequest(url) {
    const parsed = typeof parseGraphqlRequestUrl === "function" ? parseGraphqlRequestUrl(url) : null;
    if (!parsed) return null;
    xGraphqlHost = parsed.host;
    xLearnedOps[parsed.operation] = parsed;
    const logical = parsed.operation === "BookmarkTimeline" ? "Bookmarks" : parsed.operation;
    if (!xFolderOps[parsed.operation]) xFolderOps[parsed.operation] = parsed.queryId;
    if (logical !== parsed.operation && !xFolderOps[logical]) xFolderOps[logical] = parsed.queryId;
    return parsed;
  }

  function learnGraphqlFromPerformance() {
    try {
      for (const entry of performance.getEntriesByType("resource")) rememberGraphqlRequest(entry && entry.name);
    } catch { /* ignore */ }
  }

  function bookmarkReadOperation() {
    learnGraphqlFromPerformance();
    if (xLearnedOps.BookmarkTimeline || (X_FOLDER_OPS.BookmarkTimeline && X_FOLDER_OPS.BookmarkTimeline.length)) return "BookmarkTimeline";
    return "Bookmarks";
  }

  function opIds(name) {
    learnGraphqlFromPerformance();
    const ids = [];
    if (xLearnedOps[name] && xLearnedOps[name].queryId) ids.push(xLearnedOps[name].queryId);
    if (name === "Bookmarks" && xLearnedOps.BookmarkTimeline) ids.push(xLearnedOps.BookmarkTimeline.queryId);
    if (xFolderOps[name]) ids.push(xFolderOps[name]);
    const fallback = (X_FOLDER_OPS[name] || []).slice();
    if (!pageUsesClassicClient()) {
      const prefer = {
        CreateTweet: "I71RcOCR-8JJZwrAEM1ylQ",
        TweetDetail: "4JZY_uKkLE8UD637ceBc-A",
        SearchByRawQuery: "cYV_uJTpW2nt6m4PSKKRsQ"
      };
      if (prefer[name] && fallback.indexOf(prefer[name]) !== -1) {
        fallback.splice(fallback.indexOf(prefer[name]), 1);
        fallback.unshift(prefer[name]);
      }
    }
    for (const id of fallback) if (ids.indexOf(id) === -1) ids.push(id);
    return ids;
  }

  async function gqlOnce(id, name, variables, method, features, fieldToggles) {
    const headers = {
      authorization: "Bearer " + (xBearer || X_WEB_BEARER),
      "x-csrf-token": readCt0(),
      "x-twitter-auth-type": "OAuth2Session",
      "x-twitter-active-user": "yes",
      "x-twitter-client-language": (document.documentElement && document.documentElement.lang) || "en",
      "content-type": "application/json",
      accept: "application/json"
    };
    const featureSet = features || X_GQL_FEATURES;
    const learned = xLearnedOps[name];
    const relayOnly = name === "BookmarkTimeline" || name === "HomeLatestTimelineQuery" || (learned && learned.hasFeatures === false);
    headers["x-csrf-token"] = readCt0();
    const init = { method: method || "GET", credentials: "include", headers };
    let query = "";
    if ((method || "GET") === "GET") {
      const params = {
        variables: JSON.stringify(variables || {})
      };
      if (!relayOnly) params.features = JSON.stringify(featureSet);
      if (fieldToggles && !relayOnly) params.fieldToggles = JSON.stringify(fieldToggles);
      query = "?" + new URLSearchParams(params);
    } else {
      const body = { variables: variables || {}, features: featureSet, queryId: id };
      if (fieldToggles) body.fieldToggles = fieldToggles;
      init.body = JSON.stringify(body);
    }
    const hosts = [];
    if (learned && learned.host) hosts.push(learned.host);
    if (xGraphqlHost && hosts.indexOf(xGraphqlHost) === -1) hosts.push(xGraphqlHost);
    for (const host of ["https://api.x.com/graphql/", "https://x.com/i/api/graphql/"]) {
      if (hosts.indexOf(host) === -1) hosts.push(host);
    }
    let last = { httpStatus: 0, body: null };
    const write = String(method || "GET").toUpperCase() === "POST";
    for (const host of hosts) {
      const url = host + id + "/" + name + query;
      try {
        if (write) {
          const relayed = await pageWorldWrite(url, init);
          if (relayed) last = relayed;
          else {
            const res = await fetch(url, init);
            let body = null;
            try { body = await res.json(); } catch { body = null; }
            last = { httpStatus: res.status, body };
          }
        } else {
          const res = await fetch(url, init);
          let body = null;
          try { body = await res.json(); } catch { body = null; }
          last = { httpStatus: res.status, body };
        }
      } catch {
        last = { httpStatus: 0, body: null };
      }
      if (last.httpStatus >= 200 && last.httpStatus < 300) return last;
      if (last.httpStatus && last.httpStatus !== 404 && last.httpStatus !== 0) return last;
    }
    return last;
  }

  function pageWorldReplay(kind, op, cursor, seenTweetIds) {
    return new Promise((resolve) => {
      const id = "r" + Date.now() + Math.random().toString(16).slice(2);
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve({ httpStatus: 0, body: null, text: "replay timeout" });
      }, 12000);
      function onMessage(event) {
        const data = event && event.data;
        if (!data || data.source !== "xvt-replay-response" || data.id !== id) return;
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "xvt-replay-request",
        id: id,
        kind: kind,
        op: op || "",
        cursor: cursor || "",
        seenTweetIds: seenTweetIds || null
      }, "*");
    });
  }

  function pageWorldWrite(url, init) {
    return new Promise((resolve) => {
      const id = "w" + Date.now() + Math.random().toString(16).slice(2);
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 8000);
      function onMessage(event) {
        const data = event && event.data;
        if (!data || data.source !== "xvt-write-response" || data.id !== id) return;
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve({ httpStatus: data.httpStatus || 0, body: data.body || null });
      }
      window.addEventListener("message", onMessage);
      try {
        window.postMessage({
          source: "xvt-write-request",
          id: id,
          url: url,
          headers: init && init.headers || {},
          body: init && init.body || ""
        }, "*");
      } catch {
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(null);
      }
    });
  }

  async function gql(name, variables, method, features) {
    const write = String(method || "GET").toUpperCase() === "POST";
    let writeRetried = false;
    try { await discoverXOpsFromBundles(); } catch { /* use the fallback ids */ }
    const ids = opIds(name);
    let last = { httpStatus: 0, body: null, operation: name, queryId: "", variables: variables || {} };
    const featureSet = features || featuresForOperation(name);
    const toggles = togglesForOperation(name);
    if (!write && graphqlReadOpBlocked(graphqlReadSession, name)) {
      return { httpStatus: graphqlReadSession.blockedOps[name], body: null, operation: name, queryId: "", variables: variables || {} };
    }
    for (const id of ids) {
      const wire = write ? wireOperationName(name, id) : name;
      let vars = write ? mutationVariablesForRequest(name, id, variables) : variables;
      if (name === "TweetDetail" || name === "SearchByRawQuery" || name === "BookmarkTimeline" || name === "Bookmarks" || name === "HomeLatestTimelineQuery") {
        vars = relayProvidersForOperation(name, vars);
      }
      try { last = await gqlOnce(id, wire, vars, method, featureSet, toggles); }
      catch { last = { httpStatus: 0, body: null }; }
      last = Object.assign({}, last, { operation: name, wire: wire, queryId: id, variables: vars || {} });
      if (last.httpStatus === 401 || last.httpStatus === 403) {
        if (write) {
          logMutationFailure(name, last);
          if (!writeRetried) {
            writeRetried = true;
            try { last = await gqlOnce(id, wire, vars, method, featureSet, toggles); }
            catch { last = { httpStatus: 0, body: null }; }
            last = Object.assign({}, last, { operation: name, wire: wire, queryId: id, variables: vars || {} });
            if (last.httpStatus >= 200 && last.httpStatus < 300) return last;
          }
          logMutationFailure(name, last);
          return last;
        }
        continue;
      }
      if (last.httpStatus !== 404) {
        if (last.httpStatus >= 200 && last.httpStatus < 300) xFolderOps[name] = id;
        else if (write) logMutationFailure(name, last);
        return last;
      }
    }
    if (write) logMutationFailure(name, last);
    else if (last && (last.httpStatus === 401 || last.httpStatus === 403)) {
      noteGraphqlReadResult(graphqlReadSession, { name: name, tweetId: variables && variables.focalTweetId, status: last.httpStatus });
    }
    return last;
  }

  function placePlayTools(parent) {
    if (!parent || !playAllBtn) return;
    parent.append(playAllBtn, shuffleBtn, savedNote);
  }

  function applyXFolderChrome() {
    const savedBar = document.querySelector(".xvt-saved-bar");
    if (xFolderMode) {
      if (savedBar) savedBar.hidden = true;
      if (bookmarksSection) bookmarksSection.hidden = false;
      placePlayTools(bookmarksSection && bookmarksSection._actions);
      renderBookmarks();
      syncMoveBanner();
      applyBookmarksSection();
      return;
    }
    if (bookmarksSection) bookmarksSection.hidden = false;
    if (savedBar) savedBar.hidden = false;
    const localHost = savedBar && savedBar.querySelector(".xvt-saved-list");
    if (localHost && playAllBtn) localHost.parentElement.append(playAllBtn, shuffleBtn, savedNote);
    if (!xFolderView) setBookmarksCollapsed(true);
    renderSavedBar();
    applyBookmarksSection();
  }

  function bookmarkToggleText() {
    if (xFolderView === "folder") {
      const folder = xFolders.find((item) => String(item.id) === String(xFolderId));
      return bookmarkButtonLabel("folder", folder && folder.name);
    }
    return bookmarkButtonLabel(xFolderView, "");
  }

  function syncBookmarkToggleLabel() {
    if (!bookmarksToggleLabel) return;
    bookmarksToggleLabel.textContent = bookmarkToggleText();
  }

  function setBookmarksCollapsed(collapsed) {
    bookmarksCollapsed = !!collapsed;
    if (!bookmarksSection || !bookmarksToggle || !bookmarksArrow) return;
    bookmarksSection.classList.toggle("xvt-collapsed", bookmarksCollapsed);
    syncBookmarkToggleLabel();
    bookmarksToggle.setAttribute("aria-expanded", bookmarksCollapsed ? "false" : "true");
    const tip = bookmarksToggleTip(!bookmarksCollapsed);
    bookmarksToggle.title = tip;
    bookmarksToggle.setAttribute("aria-label", bookmarkToggleText() + ". " + tip);
    bookmarksArrow.textContent = bookmarksCollapsed ? "▸" : "▾";
  }

  function toggleBookmarksCollapsed() {
    setBookmarksCollapsed(!bookmarksCollapsed);
    prefTouched.xvt_bookmark_folders_open = true;
    persistUserPref(LS_BOOKMARKS_OPEN, !bookmarksCollapsed);
  }

  function syncMoveBanner() {
    if (!bookmarksBanner) return;
    const plan = localSaveMovePlan({
      mode: xFolderMode ? "x-folders" : "local",
      banner: xFolderBanner,
      localCount: Object.keys(normalizeLibrary(library).items).length
    });
    bookmarksBanner.hidden = !plan.show;
    if (!plan.show || bookmarksBanner.childElementCount) return;
    const move = el("button", { class: "xvt-btn xvt-btn-primary", type: "button", text: "Move to X folders" });
    const exp = el("button", { class: "xvt-btn", type: "button", text: "Export JSON first" });
    const later = el("button", { class: "xvt-btn", type: "button", text: "Not now" });
    move.addEventListener("click", () => { moveLocalSavesToX(); });
    exp.addEventListener("click", () => downloadLibrary());
    later.addEventListener("click", () => {
      xFolderBanner = "dismissed";
      persistUserPref(LS_XFOLDER_BANNER, "dismissed");
      bookmarksBanner.hidden = true;
    });
    bookmarksBanner.append(
      el("p", { text: "You have videos saved in Video Tube. Move them into your X folders?" }),
      el("div", { class: "xvt-bookmarks-banner-actions" }, [move, exp, later])
    );
  }

  function scrollBookmarkRow(direction) {
    if (!bookmarksList) return;
    bookmarksList.scrollBy({ left: direction * Math.max(180, bookmarksList.clientWidth * 0.7), behavior: "smooth" });
    setTimeout(updateBookmarkScroll, 250);
  }

  function markScrollRows() {
    const rows = $$(".xvt-pills, .xvt-topics, .xvt-bookmarks-actions, .xvt-saved-list, .xvt-channel-match-list");
    for (const row of rows) {
      const more = row.scrollWidth > row.clientWidth + 2;
      const atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
      row.classList.toggle("xvt-row-more", more && !atEnd);
    }
  }

  function updateBookmarkScroll() {
    if (!bookmarksList || !bookmarksLeft || !bookmarksRight) return;
    if (bookmarksCollapsed) {
      bookmarksLeft.hidden = true;
      bookmarksRight.hidden = true;
      return;
    }
    const overflow = bookmarksList.scrollWidth > bookmarksList.clientWidth + 2;
    const left = bookmarksList.scrollLeft;
    bookmarksLeft.hidden = !(overflow && left > 2);
    bookmarksRight.hidden = !(overflow && left + bookmarksList.clientWidth < bookmarksList.scrollWidth - 2);
  }

  function bookmarkChip(label, selected, onClick, mark) {
    const chip = el("button", {
      class: "xvt-chip xvt-bookmark-chip" + (mark === "folder" ? " xvt-folder-chip" : "") + (selected ? " xvt-chip-active" : ""),
      type: "button",
      title: label
    }, [el("span", { text: label })]);
    chip.addEventListener("click", (e) => {
      if (bookmarksList && bookmarksList.dataset.xvtDragged === "1") {
        delete bookmarksList.dataset.xvtDragged;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (chip.dataset.xvtLongPress === "1") {
        delete chip.dataset.xvtLongPress;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onClick();
    });
    return chip;
  }

  let folderMenu = null;

  function closeFolderMenu() {
    if (!folderMenu) return;
    folderMenu.hidden = true;
  }

  function openFolderMenu(anchor, folder) {
    if (!folder || !folder.id) return;
    closeCardMenu();
    closeSaveMenu();
    closeAppMenu();
    if (!folderMenu) {
      folderMenu = el("div", {
        id: "xvt-folder-menu", class: "xvt-float-panel xvt-card-menu", hidden: "",
        role: "menu", "aria-label": "Folder actions"
      });
      folderMenu.addEventListener("click", (e) => e.stopPropagation());
      folderMenu.addEventListener("contextmenu", (e) => e.preventDefault());
      document.documentElement.append(folderMenu);
    }
    folderMenu.replaceChildren();
    const del = el("button", {
      class: "xvt-menu-item", type: "button", role: "menuitem", text: "Delete folder"
    });
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      closeFolderMenu();
      confirmDeleteFolder(folder);
    });
    folderMenu.append(del);
    placeFloatingMenu(folderMenu, anchor);
  }

  function armFolderDelete(chip, folder) {
    const open = (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      chip.dataset.xvtLongPress = "1";
      openFolderMenu(chip, folder);
    };
    chip.addEventListener("contextmenu", open);
    let press = null;
    const clearPress = () => {
      if (!press) return;
      clearTimeout(press.timer);
      press = null;
    };
    const startPress = (x, y) => {
      clearPress();
      press = {
        x: x,
        y: y,
        timer: setTimeout(() => {
          press = null;
          open(null);
        }, 500)
      };
    };
    // A mouse uses the right-click menu. Android WebView often reports a
    // finger as a mouse pointer and does not fire contextmenu on a button,
    // so touchstart arms the same timer. The click that follows a long-press
    // is ignored via xvtLongPress.
    chip.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      startPress(e.clientX, e.clientY);
    });
    chip.addEventListener("touchstart", (e) => {
      const touch = e.changedTouches && e.changedTouches[0];
      if (!touch) return;
      startPress(touch.clientX, touch.clientY);
    }, { passive: true });
    chip.addEventListener("pointerup", clearPress);
    chip.addEventListener("pointercancel", clearPress);
    chip.addEventListener("touchend", clearPress);
    chip.addEventListener("touchcancel", clearPress);
    const moved = (x, y) => {
      if (!press) return;
      if (Math.abs(x - press.x) > 10 || Math.abs(y - press.y) > 10) clearPress();
    };
    chip.addEventListener("pointermove", (e) => moved(e.clientX, e.clientY));
    chip.addEventListener("touchmove", (e) => {
      const touch = e.changedTouches && e.changedTouches[0];
      if (touch) moved(touch.clientX, touch.clientY);
    }, { passive: true });
  }

  function folderRow(folder) {
    const on = xFolderView === "folder" && String(xFolderId) === String(folder.id);
    const chip = bookmarkChip(folder.name, on, () => openBookmarkList("folder", folder.id), folderChipMark("folder"));
    armFolderDelete(chip, folder);
    return chip;
  }

  function confirmDeleteFolder(folder) {
    if (!folder || !folder.id) return;
    const existing = document.getElementById("xvt-folder-confirm");
    if (existing) existing.remove();
    const copy = folderDeleteConfirm(folder.name);
    const cancel = el("button", { class: "xvt-btn", type: "button", text: copy.cancel });
    const ok = el("button", { class: "xvt-btn xvt-studio-delete-confirm", type: "button", text: copy.confirm });
    const dialog = el("div", {
      class: "xvt-studio-confirm", role: "dialog", "aria-modal": "true",
      "aria-label": copy.title
    }, [
      el("p", { class: "xvt-folder-confirm-title", text: copy.title }),
      el("p", { text: copy.detail }),
      el("div", { class: "xvt-studio-confirm-actions" }, [cancel, ok])
    ]);
    const backdrop = el("div", { id: "xvt-folder-confirm", class: "xvt-folder-confirm-backdrop" }, [dialog]);
    const close = () => backdrop.remove();
    cancel.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    ok.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
      deleteXFolder(folder);
    });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    backdrop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    document.documentElement.append(backdrop);
    cancel.focus();
  }

  async function deleteXFolder(folder) {
    const plan = deleteBookmarkFolderPlan(folder && folder.id);
    if (!plan.variables.bookmark_collection_id) return;
    let res = null;
    try { res = await gql(plan.operation, plan.variables, plan.method); }
    catch { res = { httpStatus: 0, body: null }; }
    const result = deleteBookmarkFolderResult(res);
    if (!result.ok) {
      showBookmarkToast(result.error || "X couldn't delete that folder.");
      return;
    }
    const key = String(folder.id);
    const viewingFolder = xFolderView === "folder" && String(xFolderId) === key;
    const viewingAll = xFolderView === "all";
    xFolders = foldersAfterDelete(xFolders, key);
    if (bookmarkCache.folders) bookmarkCache.folders.delete(key);
    bookmarkCache.timeline = null;
    bookmarkTimelinePending = null;
    renderBookmarks();
    try {
      const again = await fetchBookmarkFolderList();
      const access = xFolderAccessPlan(again);
      if (access.mode === "x-folders") {
        xFolders = access.folders;
        renderBookmarks();
      }
    } catch { /* the local list already dropped the folder */ }
    if (viewingFolder || viewingAll) openBookmarkList("all", "");
  }

  function renderBookmarks() {
    if (!bookmarksList) return;
    setBookmarksCollapsed(bookmarksCollapsed);
    syncBookmarkToggleLabel();
    bookmarksList.replaceChildren();
    if (!bookmarksCollapsed) {
      bookmarksList.append(bookmarkChip("All Bookmarks", xFolderView === "all", () => openBookmarkList("all", ""), folderChipMark("all")));
      for (const folder of xFolders) bookmarksList.append(folderRow(folder));
      bookmarksList.append(bookmarkChip("+ New folder", false, () => createXFolder(), folderChipMark("new")));
    }
    requestAnimationFrame(() => {
      updateBookmarkScroll();
      markScrollRows();
    });
  }

  function clearXFolderView() {
    xFolderView = "";
    xFolderId = "";
    xFolderVideos = [];
    if (homeItemsBeforeBookmarks) {
      items = homeItemsBeforeBookmarks;
      homeItemsBeforeBookmarks = null;
      if (homeCursorBeforeBookmarks) homeTimelineCursor = homeCursorBeforeBookmarks;
      if (homeOpBeforeBookmarks) homeTimelineOp = homeOpBeforeBookmarks;
      homeRestoreHoldUntil = Date.now() + 4000;
    }
    if (grid) {
      grid.replaceChildren();
      renderedIds = new Set();
    }
    featuredDirty = true;
    setEmptyCopy("live");
    if (xFolderMode) renderBookmarks();
    renderGrid();
    const wrap = overlay && overlay.querySelector(".xvt-grid-wrap");
    if (wrap) {
      const y = homeScrollBeforeBookmarks;
      wrap.scrollTop = y;
      requestAnimationFrame(() => { wrap.scrollTop = y; });
    }
    mxdbg("restored home list " + items.size + " scroll " + homeScrollBeforeBookmarks);
  }

  function renderXFolderGrid() {
    paintChannelLead();
    if (!grid) return;
    const videos = filterWatchItemsByLength(xFolderVideos, watchLengthFilter);
    const sig = xFolderView + ":" + xFolderId + "\n" + watchLengthFilter + "\n" + videos.map((v) => v.id).join(",");
    updateCount();
    if (sig === savedSig && grid.childElementCount === videos.length) return;
    savedSig = sig;
    grid.replaceChildren();
    renderedIds = new Set();
    if (featured) {
      featured.hidden = true;
      featured.replaceChildren();
      featuredKey = "";
    }
    setEmptyCopy(videos.length === 0 && bookmarkListLoading ? "bookmarks-loading" : (videos.length === 0 && watchLengthFilterOn() ? "length" : "bookmarks"));
    if (emptyMsg) emptyMsg.hidden = videos.length > 0;
    for (const video of videos) {
      items.set(video.id, video);
      grid.append(buildCard(video));
      renderedIds.add(video.id);
    }
    syncCardActions();
  }

  function bookmarkDebug(info) {
    try {
      const on = (typeof localStorage !== "undefined" && localStorage.getItem("xvtDebugBookmarks") === "1")
        || (typeof window !== "undefined" && window.xvtDebugBookmarks);
      if (!on) return;
      console.info("X Video Tube bookmarks:", "page", info.page, "entries", info.entries, "videos kept", info.videos);
    } catch { /* ignore */ }
  }

  function liveBookmarkRequest(token, kind, folderId) {
    return {
      token: token,
      currentToken: bookmarkLoadToken,
      view: xFolderView,
      requestKind: kind,
      viewFolder: xFolderId,
      requestFolder: folderId
    };
  }

  function bookmarkPageLog(part, videosKept, extra) {
    const page = part || {};
    return Object.assign({
      entries: (page.entryIds || []).length,
      tweetsParsed: page.tweetsParsed || 0,
      videosKept: videosKept,
      dropped: page.dropped || [],
      cursors: page.cursors || [],
      cursorUsed: page.cursor || ""
    }, extra || {});
  }

  function logBookmarksPage(res, prevCursor) {
    const part = readBookmarkPage(res && res.body);
    console.info("X Video Tube bookmarks:", bookmarkPageLog(part, (part.videos || []).length, {
      httpStatus: res ? res.httpStatus : 0,
      operation: res && res.operation || "Bookmarks",
      queryId: res && res.queryId || "",
      variables: res && res.variables || bookmarkVariables(prevCursor)
    }));
  }

  function bookmarkVariables(cursor) {
    const variables = { count: 20, includePromotedContent: false };
    if (cursor) variables.cursor = cursor;
    return variables;
  }

  function downloadBookmarksDebug(report) {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "x-video-tube-bookmarks-debug.json";
    document.documentElement.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function saveBookmarksDebugFile() {
    try { discoverXFolderOps(); } catch { /* ignore */ }
    const timeline = await collectBookmarkSource("all", "", { rawLimit: 3 });
    const folders = [];
    await bookmarkPool(xFolders.slice(), 3, async (folder) => {
      const result = await collectBookmarkSource("folder", folder.id, { rawLimit: 0 });
      folders.push({
        id: folder.id,
        name: folder.name,
        videosKept: result.videosKept,
        tweetsParsed: result.tweetsParsed,
        entries: result.entries,
        pages: result.pages.length,
        stoppedBecause: result.stoppedBecause
      });
    });
    let version = "";
    try { version = (extensionManifest() && extensionManifest().version) || ""; } catch { version = ""; }
    const report = {
      version,
      operation: "Bookmarks",
      stoppedBecause: timeline.stoppedBecause,
      pages: timeline.pages,
      folders
    };
    console.info("X Video Tube bookmarks:", report);
    downloadBookmarksDebug(report);
  }

  function capturedBookmarkBody() {
    drainGraphqlCaptures();
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      const body = capturedTweetBodies[i];
      const parsed = libraryBookmarksFromTimeline(body);
      if ((parsed.posts && parsed.posts.length) || captureBodyLooksLikeBookmarks(body)) return body;
    }
    return null;
  }

  async function replayCapturedBookmarkTimeline(cursor) {
    const replayed = await pageWorldReplay("bookmark", "", cursor || "", null);
    mxdbg("bookmark replay status " + (replayed && replayed.httpStatus) + " body " + String((replayed && replayed.text) || "").slice(0, 300));
    if (!replayed || !replayed.body) return replayed ? { httpStatus: replayed.httpStatus || 0, body: null, operation: "BookmarkTimeline" } : null;
    return { httpStatus: replayed.httpStatus || 0, body: replayed.body, operation: "BookmarkTimeline" };
    const captured = window.__xvtBookmarkTimelineRequest;
    if (!captured || !captured.url) {
      mxdbg("bookmark replay skipped; no captured BookmarkTimeline request");
      return null;
    }
    const replay = homeReplayRequest(captured, cursor || "");
    if (!cursor) {
      // First page keeps the original variables, including a missing cursor.
      if (replay.body) {
        try {
          const payload = JSON.parse(replay.body);
          if (payload.variables) delete payload.variables.cursor;
          replay.body = JSON.stringify(payload);
        } catch { /* keep the mirrored body */ }
      } else {
        try {
          const url = new URL(replay.url);
          const vars = JSON.parse(url.searchParams.get("variables") || "{}");
          delete vars.cursor;
          url.searchParams.set("variables", JSON.stringify(vars));
          replay.url = url.toString();
        } catch { /* keep the mirrored url */ }
      }
    }
    mxdbg("bookmark replay " + replay.method + " cursor " + (cursor ? "yes" : "no"));
    const headers = Object.assign({}, captured.headers || {});
    const init = { method: replay.method, credentials: "include", headers: headers };
    if (replay.method === "POST" && replay.body) init.body = replay.body;
    let response = null;
    try { response = await fetch(replay.url, init); }
    catch (err) {
      mxdbg("bookmark replay failed " + (err && err.message ? err.message : err));
      return null;
    }
    const text = await response.text();
    mxdbg("bookmark replay status " + response.status + " body " + String(text || "").slice(0, 300));
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    if (!response.ok || !body) return { httpStatus: response.status, body: body, operation: "BookmarkTimeline" };
    return { httpStatus: response.status, body: body, operation: "BookmarkTimeline" };
  }

  async function bookmarkRequest(kind, folderId, cursor) {
    drainGraphqlCaptures();
    if (kind !== "folder") {
      const replayed = await replayCapturedBookmarkTimeline(cursor);
      if (replayed && replayed.httpStatus >= 200 && replayed.httpStatus < 300 && replayed.body) return replayed;
    }
    if (kind !== "folder") {
      const op = bookmarkReadOperation();
      const variables = op === "BookmarkTimeline" ? { count: 20 } : { count: 20, includePromotedContent: false };
      if (cursor) variables.cursor = cursor;
      return gql(op, variables, "GET").then((res) => {
        if (res && res.httpStatus >= 200 && res.httpStatus < 300 && res.body) return res;
        if (op === "BookmarkTimeline" && res && (res.httpStatus === 404 || res.httpStatus === 400)) {
          const legacy = { count: 20, includePromotedContent: false };
          if (cursor) legacy.cursor = cursor;
          return gql("Bookmarks", legacy, "GET");
        }
        if (!cursor) {
          const body = capturedBookmarkBody();
          if (body) return { httpStatus: 200, body: body, operation: "BookmarkTimeline", queryId: "", variables: variables };
        }
        return res || { httpStatus: 0, body: null, operation: op, queryId: "", variables: variables };
      }).catch(() => {
        if (!cursor) {
          const body = capturedBookmarkBody();
          if (body) return { httpStatus: 200, body: body, operation: "BookmarkTimeline", queryId: "", variables: variables };
        }
        return { httpStatus: 0, body: null, operation: op, queryId: "", variables: variables };
      });
    }
    const op = "BookmarkFolderTimeline";
    const variables = { bookmark_collection_id: folderId, count: 20, includePromotedContent: false };
    if (cursor) variables.cursor = cursor;
    return gql(op, variables, "GET");
  }

  function setFolderLoadNote(done, total) {
    if (!bookmarksLoadNote) return;
    if (xFolderView !== "all" || !(total > 0) || done >= total) {
      bookmarksLoadNote.hidden = true;
      bookmarksLoadNote.textContent = "";
      return;
    }
    bookmarksLoadNote.hidden = false;
    bookmarksLoadNote.textContent = "Loading folders " + done + " of " + total;
  }

  function resetBookmarkCache() {
    bookmarkCache = { timeline: null, folders: new Map() };
    bookmarkTimelinePending = null;
  }

  function folderCacheEntry(folderId) {
    return bookmarkCache.folders.get(String(folderId || ""));
  }

  function keptBookmarkVideos(videos) {
    return (videos || []).filter((video) => video && !removedBookmarkIds.has(String(video.id)));
  }

  function cachedAllVideos(folders) {
    const groups = [{ videos: keptBookmarkVideos(bookmarkCache.timeline || []) }];
    for (const folder of folders || []) {
      const hit = folderCacheEntry(folder.id);
      if (hit && hit.done) groups.push({ videos: keptBookmarkVideos(hit.videos || []) });
    }
    return unionBookmarkVideos(groups);
  }

  function publishBookmarkVideos(videos) {
    xFolderVideos = videos;
    savedSig = "";
    renderXFolderGrid();
    if (!videos.length && xFolderView === "all" && bookmarksLoadNote && !bookmarksLoadNote.hidden && emptyMsg) {
      const title = emptyMsg.querySelector(".xvt-empty-title");
      const sub = emptyMsg.querySelector(".xvt-empty-sub");
      if (title) title.textContent = "Loading bookmarks...";
      if (sub) sub.textContent = bookmarksLoadNote.textContent;
      emptyMsg.hidden = false;
    }
  }

  async function collectBookmarkSource(kind, folderId, options) {
    const opts = options || {};
    const rawLimit = opts.rawLimit || 0;
    const videos = [];
    const seenEntries = new Set();
    const seen = new Set();
    const pages = [];
    let cursor = "";
    let stoppedBecause = "";
    let tweetsParsed = 0;
    let entries = 0;
    const maxPages = 31;
    for (let page = 1; page <= maxPages; page++) {
      const prevCursor = cursor;
      let res = null;
      try { res = await bookmarkRequest(kind, folderId, prevCursor); } catch { res = null; }
      const status = res ? res.httpStatus : 0;
      const part = readBookmarkPage(res && res.body);
      const batch = part.fallback ? bookmarkVideosFromTimeline(res && res.body) : (part.videos || []);
      tweetsParsed += part.tweetsParsed || 0;
      entries += (part.entryIds || []).length;
      let newEntries = 0;
      for (const id of part.entryIds || []) {
        if (!seenEntries.has(id)) { seenEntries.add(id); newEntries++; }
      }
      for (const video of batch) {
        if (!video || seen.has(video.id)) continue;
        seen.add(video.id);
        videos.push(video);
      }
      const next = part.cursor || nextBookmarkCursor(res && res.body);
      const summary = bookmarkPageLog(part, videos.length, {
        page,
        httpStatus: status,
        operation: (res && res.operation) || (kind === "folder" ? "BookmarkFolderTimeline" : "Bookmarks"),
        queryId: (res && res.queryId) || "",
        variables: (res && res.variables) || bookmarkVariables(prevCursor)
      });
      const record = { summary };
      if (page <= rawLimit) record.raw = res ? res.body : null;
      pages.push(record);
      console.info("X Video Tube bookmarks:", summary);
      const stop = bookmarkFetchStop({
        httpStatus: status,
        cursor: next,
        prevCursor,
        newEntries,
        entryIdsLength: (part.entryIds || []).length,
        page,
        maxPages
      });
      if (stop) { stoppedBecause = stop; break; }
      await waitMs(250);
      cursor = next;
    }
    if (!stoppedBecause) stoppedBecause = "page cap";
    return { videos, stoppedBecause, tweetsParsed, entries, pages, videosKept: videos.length };
  }

  function sourceStatus(result) {
    const first = result && result.pages && result.pages[0] && result.pages[0].summary;
    return first ? first.httpStatus : 0;
  }

  function ensureTimeline() {
    if (Array.isArray(bookmarkCache.timeline) && bookmarkCache.timeline.length) {
      return Promise.resolve({ videos: bookmarkCache.timeline, status: 200 });
    }
    if (bookmarkTimelinePending) return bookmarkTimelinePending;
    bookmarkTimelinePending = collectBookmarkSource("all", "", { rawLimit: 0 }).then((result) => {
      bookmarkTimelinePending = null;
      const status = sourceStatus(result);
      if (status >= 200 && status < 300 && result.videos.length) bookmarkCache.timeline = keptBookmarkVideos(result.videos);
      else bookmarkCache.timeline = null;
      return { videos: result.videos, status };
    }).catch(() => {
      bookmarkTimelinePending = null;
      return { videos: [], status: 0 };
    });
    return bookmarkTimelinePending;
  }

  function ensureFolderVideos(folderId) {
    const key = String(folderId || "");
    const hit = bookmarkCache.folders.get(key);
    if (hit && hit.done) return Promise.resolve(hit.videos || []);
    if (hit && hit.pending) return hit.pending;
    const pending = collectBookmarkSource("folder", key, { rawLimit: 0 }).then((result) => {
      const status = sourceStatus(result);
      if (status < 200 || status >= 300) {
        const current = bookmarkCache.folders.get(key);
        if (current && current.pending === pending) bookmarkCache.folders.delete(key);
        return [];
      }
      bookmarkCache.folders.set(key, { done: true, videos: keptBookmarkVideos(result.videos) });
      return result.videos;
    }).catch(() => {
      bookmarkCache.folders.delete(key);
      return [];
    });
    bookmarkCache.folders.set(key, { done: false, videos: [], pending });
    return pending;
  }

  async function loadAllBookmarkVideos(token) {
    const request = () => liveBookmarkRequest(token, "all", "");
    const folders = xFolders.slice();
    const doneCount = () => folders.filter((folder) => {
      const hit = folderCacheEntry(folder.id);
      return !!(hit && hit.done);
    }).length;
    const show = () => {
      if (!bookmarkPageApplies(request())) return;
      setFolderLoadNote(doneCount(), folders.length);
      publishBookmarkVideos(cachedAllVideos(folders));
    };
    if (Array.isArray(bookmarkCache.timeline)) show();
    const timeline = await ensureTimeline();
    if (!bookmarkPageApplies(request())) return;
    if (timeline.status === 404 || timeline.status === 422) {
      logXFolderFallback("endpoint");
      leaveXFolders();
      return;
    }
    show();
    const pending = folders.filter((folder) => {
      const hit = folderCacheEntry(folder.id);
      return !(hit && hit.done);
    });
    await bookmarkPool(pending, 3, async (folder) => {
      await ensureFolderVideos(folder.id);
      show();
    });
    if (!bookmarkPageApplies(request())) return;
    setFolderLoadNote(folders.length, folders.length);
    show();
  }

  function appendBookmarkPage(body, prevCursor, request) {
    if (!bookmarkPageApplies(request)) return;
    const part = readBookmarkPage(body);
    const batch = part.fallback ? bookmarkVideosFromTimeline(body) : part.videos;
    let newEntries = 0;
    for (const id of part.entryIds) {
      if (!bookmarkSeenEntries.has(id)) {
        bookmarkSeenEntries.add(id);
        newEntries++;
      }
    }
    const seen = new Set(xFolderVideos.map((video) => video.id));
    for (const video of batch) {
      if (!video || seen.has(video.id)) continue;
      seen.add(video.id);
      xFolderVideos.push(video);
    }
    const next = part.cursor || nextBookmarkCursor(body);
    if (!next || next === prevCursor || (prevCursor && part.entryIds.length && newEntries === 0)) bookmarkCursor = "";
    else bookmarkCursor = next;
    bookmarkPagesFetched++;
    bookmarkDebug({
      page: bookmarkPagesFetched,
      entries: part.entryIds.length,
      videos: xFolderVideos.length
    });
    if (request && request.requestKind === "all") {
      console.info("X Video Tube bookmarks:", bookmarkPageLog(part, xFolderVideos.length));
    }
    savedSig = "";
    renderXFolderGrid();
  }

  function continueBookmarkPages() {
    if (bookmarkLoading) return bookmarkLoading;
    if (!bookmarkCursor || !xFolderView) return Promise.resolve();
    const token = bookmarkLoadToken;
    const kind = xFolderView;
    const folderId = xFolderId;
    bookmarkLoading = (async () => {
      let pages = 0;
      while (bookmarkCursor && pages < 30) {
        if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
        const prev = bookmarkCursor;
        let res = null;
        try { res = await bookmarkRequest(kind, folderId, prev); } catch { res = null; }
        if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
        if (kind === "all") logBookmarksPage(res, prev);
        if (!res || res.httpStatus === 404 || res.httpStatus === 422 || res.httpStatus >= 500 || res.httpStatus === 0) {
          bookmarkCursor = "";
          return;
        }
        appendBookmarkPage(res.body, prev, liveBookmarkRequest(token, kind, folderId));
        pages++;
      }
    })();
    const pending = bookmarkLoading;
    pending.finally(() => { if (bookmarkLoading === pending) bookmarkLoading = null; });
    return pending;
  }

  function appendLibraryVideosToBookmarkGrid() {
    if (xFolderView !== "all") return;
    const seen = new Set(xFolderVideos.map((video) => video && video.id));
    for (const post of capturedBookmarkPosts) {
      if (!post || !libraryBookmarkIsVideo(post) || seen.has(post.id)) continue;
      const video = {
        id: post.id,
        url: post.url || ("https://x.com/" + String(post.handle || "i").replace(/^@/, "") + "/status/" + post.id),
        handle: post.handle || "",
        name: post.name || "",
        caption: post.text || "",
        poster: post.image || post.poster || "",
        avatar: post.avatar || "",
        duration: post.duration || ""
      };
      seen.add(post.id);
      xFolderVideos.push(video);
    }
  }

  async function loadBookmarkVideos(kind, folderId) {
    const token = ++bookmarkLoadToken;
    bookmarkListLoading = true;
    if (emptyMsg && !xFolderVideos.length) {
      setEmptyCopy("bookmarks-loading");
      emptyMsg.hidden = false;
    }
    bookmarkCursor = "";
    bookmarkLoading = null;
    bookmarkSeenEntries = new Set();
    bookmarkPagesFetched = 0;
    if (kind === "all") {
      try { await loadAllBookmarkVideos(token); }
      finally {
        if (token === bookmarkLoadToken) {
          appendLibraryVideosToBookmarkGrid();
          bookmarkListLoading = false;
          renderXFolderGrid();
        }
      }
      return;
    }
    setFolderLoadNote(0, 0);
    const cached = folderCacheEntry(folderId);
    if (cached && (cached.done || cached.pending)) {
      const videos = cached.done ? (cached.videos || []) : await cached.pending;
      if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
      publishBookmarkVideos(videos.slice());
      if (token === bookmarkLoadToken) bookmarkListLoading = false;
      return;
    }
    let res = null;
    try { res = await bookmarkRequest(kind, folderId, ""); } catch { res = null; }
    if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
    if (!res || res.httpStatus === 404 || res.httpStatus === 422) {
      if (token === bookmarkLoadToken) bookmarkListLoading = false;
      if (res && (res.httpStatus === 404 || res.httpStatus === 422)) {
        logXFolderFallback("endpoint");
        leaveXFolders();
      } else {
        xFolderVideos = [];
        savedSig = "";
        renderXFolderGrid();
      }
      return;
    }
    xFolderVideos = [];
    appendBookmarkPage(res.body, "", liveBookmarkRequest(token, kind, folderId));
    if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
    await continueBookmarkPages();
    if (!bookmarkPageApplies(liveBookmarkRequest(token, kind, folderId))) return;
    bookmarkCache.folders.set(String(folderId || ""), { done: true, videos: keptBookmarkVideos(xFolderVideos) });
    if (token === bookmarkLoadToken) bookmarkListLoading = false;
  }

  function openBookmarkList(kind, folderId) {
    if (mode === "theater") {
      leaveTheaterUI();
      theaterFrom = null;
    }
    savedFilter = null;
    if (!xFolderView) {
      homeItemsBeforeBookmarks = items;
      homeCursorBeforeBookmarks = homeTimelineCursor;
      homeOpBeforeBookmarks = homeTimelineOp;
      const wrap = overlay && overlay.querySelector(".xvt-grid-wrap");
      homeScrollBeforeBookmarks = wrap ? wrap.scrollTop : 0;
    }
    items = new Map();
    if (kind === "all") {
      bookmarkCache.timeline = null;
      bookmarkTimelinePending = null;
    }
    xFolderView = kind;
    xFolderId = folderId || "";
    xFolderVideos = [];
    savedSig = "";
    if (grid) {
      grid.replaceChildren();
      renderedIds = new Set();
    }
    if (emptyMsg) {
      const title = emptyMsg.querySelector(".xvt-empty-title");
      if (title) title.textContent = "Loading bookmarks...";
      emptyMsg.hidden = false;
    }
    if (!bookmarksSectionOpen) setBookmarksSectionOpen(true);
    renderBookmarks();
    applyVisibility();
    loadBookmarkVideos(kind, xFolderId);
  }

  function leaveXFolders() {
    bookmarkLoadToken++;
    bookmarkCursor = "";
    bookmarkLoading = null;
    resetBookmarkCache();
    setFolderLoadNote(0, 0);
    xFolderMode = false;
    xFolders = [];
    xFolderView = "";
    xFolderId = "";
    xFolderVideos = [];
    if (homeItemsBeforeBookmarks) {
      items = homeItemsBeforeBookmarks;
      homeItemsBeforeBookmarks = null;
    }
    applyXFolderChrome();
    if (libraryOpen) renderLibrary(true);
    scheduleRender();
  }

  function ensureXFolders() {
    if (xFoldersReady) return Promise.resolve();
    if (!xFolderLoad) xFolderLoad = refreshXFolders();
    return xFolderLoad;
  }

  async function fetchBookmarkFolderList() {
    drainGraphqlCaptures();
    if (capturedFolderBody) return { httpStatus: 200, body: capturedFolderBody, operation: "BookmarkFoldersSlice" };
    return { httpStatus: 0, body: null, operation: "BookmarkFoldersSlice" };
  }

  async function refreshXFolders() {
    try {
      discoverXFolderOps();
      if (!readCt0()) { leaveXFolders(); return; }
      const res = await fetchBookmarkFolderList();
      if (!res || !res.httpStatus) {
        leaveXFolders();
        xFoldersReady = false;
        return;
      }
      const plan = xFolderAccessPlan(res);
      if (plan.mode !== "x-folders") {
        if (plan.log) logXFolderFallback(plan.reason);
        leaveXFolders();
        return;
      }
      xFolderMode = true;
      xFolders = plan.folders;
      applyXFolderChrome();
    } catch {
      logXFolderFallback("request");
      leaveXFolders();
    } finally {
      xFoldersReady = !!capturedFolderBody;
      if (!xFoldersReady) xFolderLoad = null;
      if (libraryOpen) renderLibrary(true);
    }
  }

  async function createXFolder(thenSave) {
    const entered = window.prompt("New folder name:", "");
    if (entered == null) return null;
    const name = String(entered).replace(/\s+/g, " ").trim();
    if (!name) return null;
    const res = await gql("createBookmarkFolder", { name }, "POST");
    if (res.httpStatus === 404 || res.httpStatus === 422) {
      logXFolderFallback("endpoint");
      leaveXFolders();
      return null;
    }
    let id = createdFolderId(res.body);
    const again = await fetchBookmarkFolderList();
    const plan = xFolderAccessPlan(again);
    if (plan.mode === "x-folders") {
      xFolders = plan.folders;
      if (!id) {
        const match = xFolders.filter((folder) => folder.name.toLowerCase() === name.toLowerCase()).pop();
        if (match) id = match.id;
      }
      renderBookmarks();
    }
    if (id && thenSave) await addVideoToXFolder(thenSave, { id, name });
    else if (!id) setSavedNote("Couldn't create that folder.");
    return id ? { id, name } : null;
  }

  async function addVideoToXFolder(item, folder, surface) {
    const plan = folderAddPlan(item && item.id, folder && folder.id);
    const tell = (text) => {
      if (surface === "picker") showBookmarkToast(text);
      else setSavedNote(text);
    };
    if (!/^\d{1,30}$/.test(plan.variables.tweet_id) || !plan.variables.bookmark_collection_id) {
      tell(folderAddResult({ httpStatus: 400, body: null }, folder && folder.name).error);
      return false;
    }
    let res = null;
    try { res = await gql(plan.operation, plan.variables, plan.method); }
    catch { res = { httpStatus: 0, body: null }; }
    if (res && (res.httpStatus === 404 || res.httpStatus === 422)) {
      logXFolderFallback("endpoint");
      leaveXFolders();
    }
    const result = folderAddResult(res, folder && folder.name);
    if (!result.ok) {
      tell(result.error);
      return false;
    }
    const refresh = folderListRefreshPlan(xFolderView, xFolderId, folder.id);
    if (refresh.dropId) bookmarkCache.folders.delete(refresh.dropId);
    if (refresh.reload) openBookmarkList("folder", refresh.dropId);
    tell("Saved to " + folder.name + ".");
    noteLibraryBookmarkSaved(item);
    return true;
  }

  async function moveLocalSavesToX() {
    const plan = moveToXFoldersPlan(library, xFolders);
    const byName = new Map(xFolders.map((folder) => [folder.name.toLowerCase(), folder.id]));
    for (const create of plan.creates) {
      const res = await gql("createBookmarkFolder", { name: create.name }, "POST");
      const id = createdFolderId(res.body);
      if (id) byName.set(create.name.toLowerCase(), id);
    }
    const listed = await fetchBookmarkFolderList();
    const access = xFolderAccessPlan(listed);
    if (access.mode === "x-folders") {
      xFolders = access.folders;
      for (const folder of xFolders) byName.set(folder.name.toLowerCase(), folder.id);
    }
    for (const add of plan.adds) {
      const folderId = byName.get(add.folderName.toLowerCase());
      if (!folderId) continue;
      await gql("bookmarkTweetToFolder", { bookmark_collection_id: folderId, tweet_id: add.tweetId }, "POST");
    }
    xFolderBanner = "moved";
    persistUserPref(LS_XFOLDER_BANNER, "moved");
    if (bookmarksBanner) bookmarksBanner.hidden = true;
    renderBookmarks();
    setSavedNote("Moved saved videos into X folders.");
    libraryBookmarksStatus = "idle";
    if (libraryOpen) loadLibraryBookmarks();
  }

  function renderSavedBar() {
    if (!savedList) return;
    savedList.replaceChildren();
    const all = el("button", { class: "xvt-chip" + (savedFilter ? "" : " xvt-chip-active"), type: "button", text: "All videos" });
    all.addEventListener("click", () => { if (savedFilter) setSavedFilter(null); });
    const every = el("button", { class: "xvt-chip" + (savedFilter === "*" ? " xvt-chip-active" : ""), type: "button", text: "Saved" });
    every.addEventListener("click", () => { if (savedFilter !== "*") setSavedFilter("*"); });
    savedList.append(all, every);
    updateSavedToggle();
    for (const cat of library.categories) {
      const open = el("button", { class: "xvt-saved-open", type: "button", text: cat.name, title: "Show videos in " + cat.name });
      open.addEventListener("click", () => { if (savedFilter !== cat.id) setSavedFilter(cat.id); });
      const rename = el("button", {
        class: "xvt-saved-rename", type: "button", text: "✎",
        title: "Rename " + cat.name, "aria-label": "Rename " + cat.name
      });
      rename.addEventListener("click", (e) => {
        e.stopPropagation();
        const name = window.prompt("Rename category:", cat.name);
        if (name == null) return;
        const res = renameCategory(library, cat.id, name, Date.now());
        if (res.error) { window.alert(res.error); return; }
        persistLibrary(res.library);
      });
      const remove = el("button", {
        class: "xvt-saved-x", type: "button", text: "×",
        title: "Delete " + cat.name, "aria-label": "Delete " + cat.name
      });
      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!window.confirm('Delete category "' + cat.name + '"? Videos stay on X. They are only removed from this folder.')) return;
        const viewing = savedFilter === cat.id;
        const res = deleteCategory(library, cat.id, Date.now());
        if (viewing) savedFilter = null;
        persistLibrary(res.library);
        if (viewing) setSavedFilter(null);
      });
      const pill = el("span", { class: "xvt-saved-pill" + (savedFilter === cat.id ? " xvt-saved-current" : "") }, [open, rename, remove]);
      savedList.append(pill);
    }
  }

  function setSavedNote(text) {
    if (!savedNote) return;
    savedNote.textContent = text || "";
    if (savedNote._xvtTimer) clearTimeout(savedNote._xvtTimer);
    if (text) savedNote._xvtTimer = setTimeout(() => { if (savedNote) savedNote.textContent = ""; }, 4000);
  }

  function makeCategoryId() {
    return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function addCategoryFromPrompt() {
    const entered = window.prompt("New category name:", "");
    if (entered == null) return null;
    const res = createCategory(library, entered, makeCategoryId(), Date.now());
    if (res.error) { window.alert(res.error); return null; }
    persistLibrary(res.library);
    return res.category;
  }

  function optionalChrome() {
    try {
      if (typeof globalThis !== "undefined" && globalThis["chrome"]) return globalThis["chrome"];
    } catch { /* ignore */ }
    return null;
  }

  function storageSyncApi() {
    const root = optionalChrome();
    const sync = root && root["storage"] && root["storage"]["sync"];
    if (!sync || typeof sync.get !== "function" || typeof sync.set !== "function") return null;
    return sync;
  }

  function readLastError() {
    const root = optionalChrome();
    const runtime = root && root["runtime"];
    const err = runtime && runtime["lastError"];
    return err && err.message ? String(err.message) : "";
  }

  function writeLibrary(payload) {
    const plan = storageWritePlan(payload, { syncAvailable: !!storageSyncApi() });
    try { localStorage.setItem("xvtLibrary", JSON.stringify(payload)); } catch { /* ignore */ }
    chrome.storage.local.set({ xvtLibrary: payload, xvtLibraryArea: plan.area });
    if (plan.area !== "sync") return;
    const sync = storageSyncApi();
    try {
      sync.set({ xvtLibrary: payload }, () => {
        const fallback = storageFailurePlan(plan, readLastError());
        if (fallback.area !== "sync") chrome.storage.local.set({ xvtLibraryArea: "local" });
      });
    } catch { chrome.storage.local.set({ xvtLibraryArea: "local" }); }
  }

  function persistLocalJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
    try { chrome.storage.local.set({ [key]: value }); } catch { /* ignore */ }
  }

  function persistUserPref(key, value) {
    persistLocalJson(key, value);
  }

  function readUserPref(key) {
    return readLocalJson(key);
  }

  function readLocalJson(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function persistLibraryTags() {
    persistLocalJson(LIBRARY_TAGS_STORE, libraryTags);
  }

  function persistLibrarySources() {
    persistLocalJson(LIBRARY_SOURCES_STORE, librarySources);
  }

  function rememberLibrarySource(id, source) {
    const res = setLibrarySource(librarySources, id, source, Date.now());
    if (res.error) return;
    librarySources = res.sources;
    persistLibrarySources();
  }

  function loadLibraryMeta() {
    const apply = (tagsRaw, sourcesRaw) => {
      libraryTags = normalizeLibraryTags(tagsRaw || readLocalJson(LIBRARY_TAGS_STORE));
      librarySources = normalizeLibrarySources(sourcesRaw || readLocalJson(LIBRARY_SOURCES_STORE));
      if (libraryOpen) renderLibrary(true);
    };
    apply(readLocalJson(LIBRARY_TAGS_STORE), readLocalJson(LIBRARY_SOURCES_STORE));
    try {
      chrome.storage.local.get({ [LIBRARY_TAGS_STORE]: null, [LIBRARY_SOURCES_STORE]: null }, (stored) => {
        apply(stored && stored[LIBRARY_TAGS_STORE], stored && stored[LIBRARY_SOURCES_STORE]);
      });
    } catch {
      apply(null, null);
    }
  }

  function setLibraryNote(text) {
    if (!libraryNote) return;
    libraryNote.textContent = text || "";
    if (libraryNote._xvtTimer) clearTimeout(libraryNote._xvtTimer);
    if (text) libraryNote._xvtTimer = setTimeout(() => { if (libraryNote) libraryNote.textContent = ""; }, 4000);
  }

  function closeLibraryHelp() {
    libraryHelpOpen = false;
    if (libraryHelpCard) libraryHelpCard.hidden = true;
    if (libraryHelpBtn) {
      libraryHelpBtn.setAttribute("aria-expanded", "false");
      libraryHelpBtn.classList.remove("xvt-on");
    }
  }

  function openLibraryHelp() {
    libraryHelpOpen = true;
    if (libraryHelpCard) libraryHelpCard.hidden = false;
    if (libraryHelpBtn) {
      libraryHelpBtn.setAttribute("aria-expanded", "true");
      libraryHelpBtn.classList.add("xvt-on");
    }
  }

  function toggleLibraryHelp() {
    if (libraryHelpTogglePlan(libraryHelpOpen).open) openLibraryHelp();
    else closeLibraryHelp();
  }

  function closeLibraryPanel(restoreMode) {
    closeLibraryHelp();
    libraryOpen = false;
    if (libraryRoot) libraryRoot.hidden = true;
    if (restoreMode !== false) {
      applyViewChrome();
      scheduleRender();
    }
  }

  function openLibrary() {
    closeAppMenu();
    closeCreatorStudio();
    closeLibraryHelp();
    libraryOpen = true;
    libraryReturn = false;
    if (mode === "theater") {
      leaveTheaterUI();
      applyVisibility();
    }
    if (libraryRoot) libraryRoot.hidden = false;
    applyViewChrome();
    if (libraryBackBtn) {
      const label = libraryReturnLabel(viewMode);
      libraryBackBtn.textContent = label;
      libraryBackBtn.title = label;
      libraryBackBtn.setAttribute("aria-label", label);
    }
    if (librarySignedIn() && (libraryBookmarksStatus === "idle" || libraryBookmarksStatus === "signed-out")) {
      libraryBookmarksStatus = "loading";
    }
    renderLibrary(true);
    loadLibraryBookmarks();
    ensureXFolders().then(() => {
      if (libraryOpen) renderLibrary(true);
    }).catch(() => {});
  }

  function librarySignedIn() {
    return !!(signedInChromePresent() || readCt0());
  }

  function bookmarksCaptureUrl() {
    return "https://x.com/i/bookmarks";
  }

  function bookmarksPath(path) {
    const value = String(path || "");
    return value === "/i/history" || value === "/i/bookmarks" || value.indexOf("/i/bookmarks/") === 0;
  }

  function clickBookmarksTab(root) {
    const scope = root || document;
    const links = $$('a[href="/i/bookmarks"], a[href="/i/history"], a[href*="/i/bookmarks"], [role="tab"], [role="link"]', scope);
    for (const node of links) {
      const label = String(node.textContent || node.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      const href = String(node.getAttribute("href") || "");
      if (!/^bookmarks$/i.test(label) && href !== "/i/bookmarks" && href.indexOf("/i/history") !== 0) continue;
      try { node.click(); } catch { /* ignore */ }
      return true;
    }
    return false;
  }

  async function wakeBookmarksPage(root) {
    const scope = root || document;
    clickBookmarksTab(scope);
    try {
      const view = scope.defaultView || window;
      if (view && typeof view.scrollTo === "function") view.scrollTo(0, (scope.documentElement && scope.documentElement.scrollHeight) || 0);
    } catch { /* ignore */ }
  }

  let captureWindowBusy = false;
  let bookmarkCaptureDone = false;
  let bookmarkCaptureAt = 0;
  let bookmarkCaptureFailed = false;
  let libraryBookmarkRefresh = null;
  let bookmarkCaptureRequests = 0;

  function navigateBookmarksInApp() {
    const links = $$('a[href="/i/bookmarks"], a[href="/i/history"], a[data-testid="AppTabBar_Profile_Link"]');
    const link = links.find((node) => /\/i\/(bookmarks|history)/.test(String(node.getAttribute("href") || "")))
      || $$('a[href="/i/bookmarks"], a[href="/i/history"]')[0];
    if (link) {
      try { link.click(); return true; } catch { /* use history below */ }
    }
    try {
      history.pushState({}, "", "/i/bookmarks");
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      return true;
    } catch {
      return false;
    }
  }

  async function runBookmarkCaptureWindow(deadline) {
    const until = Number(deadline) || (Date.now() + 15000);
    while (Date.now() < until && !document.querySelector('[data-testid="primaryColumn"], a[href="/i/bookmarks"], a[href="/i/history"]')) {
      await waitMs(200);
    }
    if (!bookmarksPath(location.pathname)) navigateBookmarksInApp();
    let scrolled = false;
    let lastNav = Date.now();
    while (Date.now() < until) {
      drainGraphqlCaptures();
      if (bookmarksPath(location.pathname)) clickBookmarksTab(document);
      else if (Date.now() - lastNav > 1200) {
        navigateBookmarksInApp();
        lastNav = Date.now();
      }
      if (!scrolled && document.querySelector('[data-testid="primaryColumn"]')) {
        try { window.scrollTo(0, 800); } catch { /* ignore */ }
        scrolled = true;
      }
      if (capturedBookmarkPosts.length) return true;
      await waitMs(300);
    }
    return false;
  }

  async function captureBookmarksFromX() {
    restoreStoredBookmarks();
    drainGraphqlCaptures();
    if (capturedBookmarkPosts.length) return true;
    if (bookmarkCaptureDone || captureWindowBusy) return capturedBookmarkPosts.length > 0;
    if (graphqlRateLimitedUntil > Date.now()) return false;
    captureWindowBusy = true;
    const path = String(location.pathname || "");
    let popup = null;
    let pages = 0;
    let before = capturedBookmarkPosts.length;
    const seenCursors = [];
    try {
      if (!bookmarksPath(path)) {
        try { popup = window.open(bookmarksCaptureUrl(), "xvt-bookmarks-capture", "popup=yes,width=520,height=760"); } catch { popup = null; }
      } else {
        clickBookmarksTab(document);
      }
      bookmarkCaptureRequests = 0;
      const started = Date.now();
      for (let i = 0; i < 40 && Date.now() - started < 15000; i++) {
        drainGraphqlCaptures();
        restoreStoredBookmarks();
        const cursor = capturedBookmarkCursor || "";
        const plan = timelineCapturePlan({
          pages: pages,
          maxPages: 4,
          cursor: cursor,
          seenCursors: seenCursors,
          newIds: capturedBookmarkPosts.length - before,
          rateLimited: graphqlRateLimitedUntil > Date.now()
        });
        if (cursor && seenCursors.indexOf(cursor) === -1) seenCursors.push(cursor);
        if (!capturedBookmarkPosts.length && pages >= 2) break;
        if (plan.action === "stop" && (capturedBookmarkPosts.length || plan.reason !== "no-new-ids" || i > 2)) break;
        if (plan.action === "stop" && plan.reason === "rate-limit") break;
        before = capturedBookmarkPosts.length;
        pages++;
        try {
          if (popup && !popup.closed && pages <= 3) popup.scrollTo(0, popup.document.documentElement.scrollHeight);
          else if (!popup && pages <= 3) window.scrollTo(0, document.documentElement.scrollHeight);
        } catch { /* the popup is cross-document until X finishes the redirect */ }
        await waitMs(500);
      }
    } finally {
      try { if (popup && !popup.closed) popup.close(); } catch { /* ignore */ }
      captureWindowBusy = false;
      bookmarkCaptureDone = true;
      bookmarkCaptureAt = Date.now();
      bookmarkCaptureFailed = capturedBookmarkPosts.length === 0;
    }
    try { console.info("MorphX bookmark capture requests", bookmarkCaptureRequests, "items", capturedBookmarkPosts.length); } catch { /* ignore */ }
    if (!capturedBookmarkPosts.length && libraryBookmarkRefresh && libraryBookmarkRefresh.length) {
      for (const post of libraryBookmarkRefresh) {
        if (!post || !post.id || capturedBookmarkIds.has(post.id)) continue;
        capturedBookmarkIds.add(post.id);
        capturedBookmarkPosts.push(post);
      }
      persistGraphqlBookmarks();
    }
    libraryBookmarkRefresh = null;
    return capturedBookmarkPosts.length > 0;
  }

  async function fetchAllBookmarkPosts() {
    const posts = [];
    const seen = new Set();
    let cursor = "";
    for (let page = 0; page < 30; page++) {
      let res = null;
      try { res = await bookmarkRequest("all", "", cursor); } catch { res = null; }
      if (!res || res.httpStatus < 200 || res.httpStatus >= 300 || !res.body) {
        mxdbg("bookmark page " + (page + 1) + " failed status " + (res && res.httpStatus));
        break;
      }
      const parsed = libraryBookmarksFromTimeline(res.body);
      let added = 0;
      for (const post of parsed.posts || []) {
        if (!post || !post.id || seen.has(post.id)) continue;
        seen.add(post.id);
        posts.push(post);
        added++;
      }
      const next = parsed.cursor || nextBookmarkCursor(res.body);
      mxdbg("bookmark page " + (page + 1) + " status " + res.httpStatus + " added " + added + " total " + posts.length + " cursor " + (next ? "yes" : "no"));
      if (!next || next === cursor || (cursor && added === 0)) {
        mxdbg("bookmark paging stopped", { page: page + 1, next: !!next, added: added });
        break;
      }
      cursor = next;
      await waitMs(250);
    }
    return posts;
  }

  function refreshLibraryBookmarks() {
    libraryBookmarkRefresh = libraryBookmarks.slice();
    capturedBookmarkPosts.length = 0;
    capturedBookmarkIds.clear();
    capturedBookmarkCursor = "";
    bookmarkCaptureDone = false;
    bookmarkCaptureFailed = false;
    libraryBookmarksStatus = "loading";
    if (libraryOpen) renderLibrary(true);
    loadLibraryBookmarks();
  }

  async function loadLibraryBookmarks() {
    if (libraryBookmarksLoad) {
      libraryBookmarksReload = true;
      return libraryBookmarksLoad;
    }
    libraryBookmarksLoad = (async () => {
      if (!librarySignedIn()) {
        libraryBookmarks = [];
        libraryBookmarksStatus = "signed-out";
        if (libraryOpen) renderLibrary(true);
        return;
      }
      libraryBookmarksStatus = "loading";
      if (libraryOpen) renderLibrary(true);
      await restoreStoredBookmarks();
      drainGraphqlCaptures();
      const stale = !bookmarkCaptureAt || Date.now() - bookmarkCaptureAt > 60 * 60 * 1000;
      if (libraryBookmarkRefresh || stale || !capturedBookmarkPosts.length) {
        const fetched = await fetchAllBookmarkPosts();
        mxdbg("library bookmark fetch " + fetched.length + " stored " + capturedBookmarkPosts.length);
        if (fetched.length && fetched.length >= capturedBookmarkPosts.length) {
          capturedBookmarkPosts.length = 0;
          capturedBookmarkIds.clear();
          for (const post of fetched) {
            if (!post || !post.id || capturedBookmarkIds.has(post.id)) continue;
            capturedBookmarkIds.add(post.id);
            capturedBookmarkPosts.push(post);
          }
        } else if (fetched.length) {
          for (const post of fetched) {
            if (!post || !post.id || capturedBookmarkIds.has(post.id)) continue;
            capturedBookmarkIds.add(post.id);
            capturedBookmarkPosts.push(post);
          }
          bookmarkCaptureAt = Date.now();
          bookmarkCaptureFailed = false;
          persistGraphqlBookmarks();
        } else if (!capturedBookmarkPosts.length && !bookmarkCaptureFailed) {
          await captureBookmarksFromX();
        }
      }
      await restoreStoredBookmarks();
      drainGraphqlCaptures();
      const posts = capturedBookmarkPosts.slice();
      if (!posts.length && libraryBookmarks.length) {
        libraryBookmarksStatus = "ready";
      } else {
        libraryBookmarks = posts;
        libraryBookmarksStatus = posts.length ? "ready" : "empty";
      }
      if (libraryOpen) renderLibrary(true);
    })();
    try {
      await libraryBookmarksLoad;
    } finally {
      libraryBookmarksLoad = null;
      if (libraryBookmarksReload) {
        libraryBookmarksReload = false;
        if (libraryOpen) renderLibrary(true);
      }
    }
  }

  function noteLibraryBookmarkSaved(item) {
    libraryBookmarks = rememberLibraryBookmarkItem(libraryBookmarks, item);
    if (libraryBookmarksStatus !== "loading") {
      libraryBookmarksStatus = libraryBookmarks.length ? "ready" : libraryBookmarksStatus;
    }
    if (libraryOpen) {
      renderLibrary(true);
      loadLibraryBookmarks();
    } else {
      libraryBookmarksStatus = "idle";
    }
  }

  function noteLibraryBookmarkRemoved(id) {
    const clean = String(id || "").trim();
    if (!clean) return;
    libraryBookmarks = libraryBookmarks.filter((row) => row && row.id !== clean);
    if (libraryBookmarksStatus === "ready" && !libraryBookmarks.length) libraryBookmarksStatus = "empty";
    if (libraryOpen) renderLibrary(true);
  }

  function currentLibraryLocalItems() {
    const folderPlan = libraryLocalFolderFilterPlan(libraryLocalFolder, library.categories);
    libraryLocalFolder = folderPlan.folderId;
    return collectLibraryItems({
      library: library,
      mosaicLibrary: mosaicLibrary,
      tags: libraryTags,
      sources: librarySources,
      categoryId: folderPlan.active ? folderPlan.folderId : "*"
    });
  }

  function currentLibraryItems() {
    const folderPlan = libraryLocalFolderFilterPlan(libraryLocalFolder, library.categories);
    return libraryViewItems({
      filter: libraryFilter,
      localItems: currentLibraryLocalItems(),
      bookmarks: libraryBookmarks,
      localFolderActive: folderPlan.active
    });
  }

  function setLibraryLocalFolder(folderId) {
    const plan = libraryLocalFolderFilterPlan(folderId, library.categories);
    libraryLocalFolder = plan.folderId;
    if (libraryFilter === "bookmarks") libraryFilter = "all";
    renderLibrary(true);
  }

  function openLibraryXFolder(kind, folderId) {
    const plan = libraryXFolderOpenPlan(kind, folderId);
    if (!plan.open) return;
    closeLibraryHelp();
    closeLibraryPanel(false);
    if (viewMode !== "watch") setViewMode("watch");
    else applyViewChrome();
    dismissSavedFilter();
    openBookmarkList(plan.kind, plan.folderId);
  }

  function libraryFolderChip(label, on, onClick, color) {
    const btn = el("button", {
      class: "xvt-library-folder" + (on ? " xvt-on" : ""),
      type: "button",
      text: label,
      title: label,
      "aria-pressed": on ? "true" : "false"
    });
    if (color) btn.style.setProperty("--xvt-folder-color", color);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      onClick();
    });
    return btn;
  }

  function renderLibraryFolders() {
    if (!libraryFolders) return;
    const folderState = {
      categories: library.categories,
      signedIn: librarySignedIn(),
      folderMode: xFolderMode,
      folders: xFolders,
      activeLocal: libraryLocalFolder
    };
    const sections = libraryFolderSections(folderState);
    const sig = libraryFolderRenderSig(folderState);
    libraryFolders.hidden = !sections.showLocal && !sections.showX;
    if (!libraryFolderRenderPlan(libraryFolders.dataset.sig, sig).rebuild) return;
    libraryFolders.dataset.sig = sig;
    libraryFolders.replaceChildren();
    if (sections.showLocal) {
      const local = el("section", { class: "xvt-library-folder-section", "aria-label": sections.localTitle });
      local.append(el("h3", { class: "xvt-library-folder-title", text: sections.localTitle }));
      const row = el("div", { class: "xvt-library-folder-row" });
      row.append(libraryFolderChip("All saved", !libraryLocalFolder, () => setLibraryLocalFolder("")));
      for (const folder of sections.local) {
        row.append(libraryFolderChip(folder.name, libraryLocalFolder === folder.id, () => setLibraryLocalFolder(folder.id)));
      }
      local.append(row);
      libraryFolders.append(local);
    }
    if (sections.showX) {
      const remote = el("section", { class: "xvt-library-folder-section", "aria-label": sections.xTitle });
      remote.append(el("h3", { class: "xvt-library-folder-title", text: sections.xTitle }));
      const row = el("div", { class: "xvt-library-folder-row" });
      for (const folder of sections.xBookmarks) {
        row.append(libraryFolderChip(folder.name, false, () => openLibraryXFolder(folder.kind, folder.id), folder.color));
      }
      remote.append(row);
      libraryFolders.append(remote);
    }
  }

  function unsaveLibraryItem(item) {
    if (!item || !item.local) return;
    if (item.kind === "pinned") {
      persistMosaicLibrary(unpinMosaicItem(mosaicLibrary, item.id, "*", Date.now()).library);
      const nextTags = normalizeLibraryTags(libraryTags);
      delete nextTags.items[item.key];
      libraryTags = nextTags;
      persistLibraryTags();
      return;
    }
    let next = library;
    const cats = categoryIdsForVideo(next, item.id);
    const video = next.items[item.id] && next.items[item.id].video;
    for (const cid of cats) next = toggleVideoInCategory(next, video, cid, Date.now()).library;
    persistLibrary(next);
    const sources = normalizeLibrarySources(librarySources);
    delete sources.items[item.id];
    librarySources = sources;
    persistLibrarySources();
    const tags = normalizeLibraryTags(libraryTags);
    delete tags.items[item.key];
    libraryTags = tags;
    persistLibraryTags();
  }

  function promptLibraryTag(item) {
    if (!item || !item.local) return;
    const entered = window.prompt("Add a tag:", "");
    if (entered == null) return;
    const res = addLibraryTag(libraryTags, item.key, entered, Date.now());
    if (res.error) { setLibraryNote(res.error); return; }
    libraryTags = res.tags;
    persistLibraryTags();
    renderLibrary(true);
  }

  function openLibraryItem(item) {
    if (!item) return;
    const action = libraryOpenAction(item);
    libraryReturn = true;
    closeLibraryHelp();
    if (action === "mosaic-lightbox") {
      const pin = snapshotMosaicPin({
        id: item.postId || item.id,
        postId: item.postId || String(item.id || "").split(":")[0],
        image: item.image,
        url: item.url,
        handle: item.handle,
        name: item.name,
        avatar: item.avatar,
        timeText: item.timeText,
        caption: item.text
      });
      if (pin) openMosaicLightbox(pin);
      return;
    }
    closeLibraryPanel(false);
    if (action === "read-detail") {
      const post = snapshotReadPost({
        id: item.postId || item.id,
        url: item.url,
        handle: item.handle,
        name: item.name,
        avatar: item.avatar,
        timeText: item.timeText,
        text: item.text,
        photos: item.photos || (item.image ? [item.image] : []),
        hasVideo: !!item.duration,
        videoPoster: item.image,
        duration: item.duration
      });
      if (post) {
        setViewMode("read", true, { keepReturn: true });
        openReadDetail(post);
      }
      return;
    }
    setViewMode("watch");
    openTheater({
      id: item.id,
      url: item.url,
      handle: item.handle,
      name: item.name,
      caption: item.text,
      poster: item.image,
      avatar: item.avatar,
      duration: item.duration,
      timeText: item.timeText
    });
  }

  function buildLibraryCard(item) {
    const card = el("article", {
      class: "xvt-library-card xvt-library-" + item.kind,
      "data-xvt-library-key": item.key
    });
    const openAction = libraryOpenAction(item);
    const mediaLabel = openAction === "watch-stage" ? "Play in Watch" : openAction === "mosaic-lightbox" ? "Open image" : "Open in Read";
    const media = el("button", {
      class: "xvt-library-media", type: "button",
      title: mediaLabel,
      "aria-label": mediaLabel
    });
    if (item.image) {
      media.append(el("img", { src: item.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }));
    } else {
      const kindLabel = item.kind === "video" || (item.kind === "bookmark" && libraryBookmarkIsVideo(item))
        ? "Video"
        : item.kind === "pinned" ? "Pinned" : item.kind === "bookmark" ? "Bookmark" : "Post";
      media.append(el("span", { class: "xvt-library-kind", text: kindLabel }));
    }
    media.addEventListener("click", (e) => {
      e.preventDefault();
      openLibraryItem(item);
    });
    const name = el("div", { class: "xvt-library-name", text: item.name || item.handle || "Saved item" });
    const meta = el("div", { class: "xvt-library-meta", text: [item.handle, item.timeText, item.duration].filter(Boolean).join(" · ") });
    const text = el("p", { class: "xvt-library-text", text: item.text || "" });
    const tags = el("div", { class: "xvt-library-card-tags" });
    for (const tag of item.tags || []) {
      const chip = el("button", {
        class: "xvt-library-tag", type: "button", text: tag,
        title: "Filter by " + tag, "aria-label": "Filter by " + tag
      });
      chip.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        libraryTagFilter = libraryTagFilter === tag ? "" : tag;
        renderLibrary(true);
      });
      const remove = el("button", {
        class: "xvt-library-tag-x", type: "button", text: "×",
        title: "Remove tag " + tag, "aria-label": "Remove tag " + tag
      });
      remove.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        libraryTags = removeLibraryTag(libraryTags, item.key, tag, Date.now()).tags;
        persistLibraryTags();
        renderLibrary(true);
      });
      tags.append(el("span", { class: "xvt-library-tag-wrap" }, [chip, item.local ? remove : null]));
    }
    if (item.local) {
      const add = el("button", {
        class: "xvt-library-tag-add", type: "button", text: "+ Tag",
        title: "Add a tag", "aria-label": "Add a tag"
      });
      add.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        promptLibraryTag(item);
      });
      tags.append(add);
    }
    const open = el("a", {
      class: "xvt-library-open", href: item.url, target: "_blank", rel: "noopener noreferrer", text: "Open on X"
    });
    bindOpenOnXLink(open, item.url);
    const actions = el("div", { class: "xvt-library-actions" }, [open]);
    if (item.local) {
      const remove = el("button", {
        class: "xvt-library-remove", type: "button",
        text: item.kind === "pinned" ? "Unpin" : "Remove",
        title: item.kind === "pinned" ? "Unpin from Mosaic" : "Remove from Library",
        "aria-label": item.kind === "pinned" ? "Unpin from Mosaic" : "Remove from Library"
      });
      remove.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        unsaveLibraryItem(item);
      });
      actions.append(remove);
    }
    const body = el("div", { class: "xvt-library-card-body" }, [name, meta, text, tags, actions]);
    card.append(media, body);
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      openLibraryItem(item);
    });
    return card;
  }

  function renderLibraryHelpCard() {
    if (!libraryHelpCard) return;
    const copy = libraryHelpCopy();
    libraryHelpCard.replaceChildren();
    libraryHelpCard.append(el("h3", { class: "xvt-library-help-title", text: copy.title }));
    for (const section of copy.sections) {
      libraryHelpCard.append(
        el("div", { class: "xvt-library-help-heading", text: section.heading }),
        el("p", { class: "xvt-library-help-text", text: section.text })
      );
    }
  }

  function renderLibrary(force) {
    if (!libraryRoot || !libraryBody) return;
    if (libraryBackBtn) {
      const label = libraryReturnLabel(viewMode);
      libraryBackBtn.textContent = label;
      libraryBackBtn.title = label;
      libraryBackBtn.setAttribute("aria-label", label);
    }
    renderLibraryFolders();
    const folderPlan = libraryLocalFolderFilterPlan(libraryLocalFolder, library.categories);
    libraryLocalFolder = folderPlan.folderId;
    const localItems = collectLibraryItems({
      library: library,
      mosaicLibrary: mosaicLibrary,
      tags: libraryTags,
      sources: librarySources,
      categoryId: folderPlan.active ? folderPlan.folderId : "*"
    });
    const allLocalItems = folderPlan.active ? collectLibraryItems({
      library: library,
      mosaicLibrary: mosaicLibrary,
      tags: libraryTags,
      sources: librarySources
    }) : localItems;
    const sourceItems = libraryViewItems({
      filter: libraryFilter,
      localItems: localItems,
      bookmarks: libraryBookmarks,
      localFolderActive: folderPlan.active
    });
    const visible = filterLibraryItems(sourceItems, {
      filter: libraryFilter,
      query: libraryQuery,
      tag: libraryFilter === "bookmarks" ? "" : libraryTagFilter
    });
    const count = libraryUnifiedCount(allLocalItems, libraryBookmarks);
    const countEl = libraryRoot.querySelector(".xvt-library-count");
    if (countEl) countEl.textContent = count === 1 ? "1 item" : count + " items";
    const chips = libraryRoot.querySelector(".xvt-library-filters");
    if (chips) {
      for (const btn of chips.querySelectorAll(".xvt-library-filter")) {
        const on = btn.getAttribute("data-filter") === libraryFilter;
        btn.classList.toggle("xvt-on", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
    }
    const tagBar = libraryRoot.querySelector(".xvt-library-tagbar");
    if (tagBar) {
      tagBar.replaceChildren();
      const names = allLibraryTagNames(libraryTags);
      tagBar.hidden = !names.length || libraryFilter === "bookmarks";
      for (const tag of names) {
        const pill = el("button", {
          class: "xvt-library-tag-pill" + (libraryTagFilter === tag ? " xvt-on" : ""),
          type: "button", text: tag, title: "Filter by " + tag
        });
        pill.addEventListener("click", () => {
          libraryTagFilter = libraryTagFilter === tag ? "" : tag;
          renderLibrary(true);
        });
        tagBar.append(pill);
      }
    }
    const sig = [
      libraryFilter, libraryQuery, libraryTagFilter, libraryLocalFolder, libraryBookmarksStatus,
      xFolderMode ? "1" : "0",
      (xFolders || []).map((folder) => folder.id + ":" + folder.name).join(","),
      visible.map((item) => item.key + ":" + (item.tags || []).join(",")).join("|"),
      String(count)
    ].join("##");
    if (!force && libraryBody.dataset.sig === sig) return;
    libraryBody.dataset.sig = sig;
    libraryBody.replaceChildren();

    if (!visible.length) {
      const plan = libraryViewEmptyPlan({
        filter: libraryFilter,
        visibleCount: visible.length,
        query: libraryQuery,
        tag: libraryFilter === "bookmarks" ? "" : libraryTagFilter,
        localFolderActive: folderPlan.active,
        bookmarksStatus: libraryBookmarksStatus,
        signedIn: librarySignedIn(),
        bookmarkCount: libraryBookmarks.length,
        localCount: localItems.length
      });
      const copy = plan.copy || libraryEmptyCopy("empty");
      const empty = el("div", { class: "xvt-library-empty" }, [
        el("div", { class: "xvt-library-empty-title", text: copy.title }),
        el("div", { class: "xvt-library-empty-sub", text: copy.sub })
      ]);
      if (copy.href) {
        const link = el("a", {
          class: "xvt-library-open", href: copy.href, target: "_blank", rel: "noopener noreferrer",
          text: copy.action || "Open on X"
        });
        bindOpenOnXLink(link, copy.href);
        empty.append(link);
      }
      libraryBody.append(empty);
      return;
    }
    const gridEl = el("div", { class: "xvt-library-grid" });
    for (const item of visible) gridEl.append(buildLibraryCard(item));
    libraryBody.append(gridEl);
  }

  function downloadMorphxLibrary() {
    const json = exportMorphxLibrary({
      library: library,
      mosaicLibrary: mosaicLibrary,
      tags: libraryTags,
      sources: librarySources
    }, new Date().toISOString());
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: libraryExportFilename(new Date()) });
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setLibraryNote("Exported Library backup.");
    showBookmarkToast("Exported Library backup.");
  }

  function importMorphxLibraryFile(input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importMorphxLibrary({
        library: library,
        mosaicLibrary: mosaicLibrary,
        tags: libraryTags,
        sources: librarySources
      }, String(reader.result || ""), Date.now());
      if (res.error) {
        setLibraryNote(res.error);
        showBookmarkToast(res.error);
        return;
      }
      libraryTags = res.tags;
      librarySources = res.sources;
      persistLibraryTags();
      persistLibrarySources();
      persistMosaicLibrary(res.mosaicLibrary);
      persistLibrary(res.library);
      const message = "Imported " + res.imported + (res.imported === 1 ? " item." : " items.");
      setLibraryNote(message);
      showBookmarkToast(message);
      renderLibrary(true);
    };
    reader.onerror = () => {
      setLibraryNote("Couldn't read that file.");
      showBookmarkToast("Couldn't read that file.");
    };
    reader.readAsText(file);
  }

  function buildLibraryPanel() {
    if (libraryRoot) return libraryRoot;
    libraryBackBtn = el("button", {
      class: "xvt-btn xvt-library-back", type: "button", text: "Back to Watch",
      title: "Back to Watch", "aria-label": "Back to Watch"
    });
    libraryBackBtn.addEventListener("click", () => closeLibraryPanel(true));
    libraryHelpBtn = el("button", {
      class: "xvt-library-help-btn", type: "button", text: "?",
      title: "About Library", "aria-label": "About Library",
      "aria-expanded": "false", "aria-controls": "xvt-library-help"
    });
    libraryHelpBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleLibraryHelp();
    });
    libraryHelpCard = el("div", {
      id: "xvt-library-help", class: "xvt-library-help", hidden: "",
      role: "dialog", "aria-label": "About Library"
    });
    libraryHelpCard.addEventListener("click", (e) => e.stopPropagation());
    renderLibraryHelpCard();
    const refreshBtn = el("button", {
      class: "xvt-btn xvt-library-refresh", type: "button", text: "Refresh",
      title: "Capture bookmarks from X again"
    });
    refreshBtn.addEventListener("click", () => refreshLibraryBookmarks());
    const exportBtn = el("button", {
      class: "xvt-btn xvt-library-export", type: "button", text: "Export JSON",
      title: "Download a Library backup"
    });
    exportBtn.addEventListener("click", () => downloadMorphxLibrary());
    libraryImportInput = el("input", {
      class: "xvt-library-file", type: "file", accept: "application/json,.json",
      hidden: "", "aria-label": "Import Library JSON"
    });
    libraryImportInput.addEventListener("change", () => importMorphxLibraryFile(libraryImportInput));
    const importBtn = el("button", {
      class: "xvt-btn xvt-library-import", type: "button", text: "Import JSON",
      title: "Merge a Library backup"
    });
    importBtn.addEventListener("click", () => libraryImportInput.click());
    librarySearchField = el("input", {
      class: "xvt-library-search", type: "search", placeholder: "Search Library",
      "aria-label": "Search Library", autocomplete: "off"
    });
    librarySearchField.addEventListener("input", () => {
      libraryQuery = librarySearchField.value;
      renderLibrary(true);
    });
    const filters = el("div", { class: "xvt-library-filters", role: "group", "aria-label": "Library filters" });
    const filterDefs = [
      ["all", "All"],
      ["videos", "Videos"],
      ["posts", "Posts"],
      ["pinned", "Pinned"],
      ["bookmarks", "X Bookmarks"]
    ];
    for (const pair of filterDefs) {
      const btn = el("button", {
        class: "xvt-library-filter" + (pair[0] === "all" ? " xvt-on" : ""),
        type: "button", text: pair[1], "data-filter": pair[0],
        "aria-pressed": pair[0] === "all" ? "true" : "false"
      });
      btn.addEventListener("click", () => {
        libraryFilter = pair[0];
        if (libraryFilterNeedsBookmarks(libraryFilter) && (libraryBookmarksStatus === "idle" || libraryBookmarksStatus === "signed-out" || libraryBookmarksStatus === "unavailable")) {
          loadLibraryBookmarks();
        } else {
          renderLibrary(true);
        }
      });
      filters.append(btn);
    }
    const tagBar = el("div", { class: "xvt-library-tagbar", hidden: "", "aria-label": "Library tags" });
    libraryNote = el("div", { class: "xvt-library-note", role: "status" });
    libraryFolders = el("div", { class: "xvt-library-folders", hidden: "", "aria-label": "Library folders" });
    libraryBody = el("div", { class: "xvt-library-body" });
    const head = el("div", { class: "xvt-library-head" }, [
      libraryBackBtn,
      el("h2", { class: "xvt-library-title", text: "Library" }),
      el("span", { class: "xvt-library-count", text: "0 items" }),
      libraryHelpBtn,
      el("div", { class: "xvt-library-head-actions" }, [refreshBtn, exportBtn, importBtn, libraryImportInput])
    ]);
    const tools = el("div", { class: "xvt-library-tools" }, [librarySearchField, filters, tagBar, libraryNote]);
    libraryRoot = el("div", {
      id: "xvt-library", hidden: "", role: "dialog", "aria-label": "Library"
    }, [head, libraryHelpCard, tools, libraryFolders, libraryBody]);
    libraryRoot.addEventListener("click", (e) => {
      if (!libraryHelpOpen) return;
      if (e.target.closest(".xvt-library-help, .xvt-library-help-btn")) return;
      closeLibraryHelp();
    });
    return libraryRoot;
  }

  function persistLibrary(next) {
    library = normalizeLibrary(next);
    renderSavedBar();
    if (savedFilter) renderSavedView();
    refreshSaveAffordances();
    writeLibrary(library);
    if (libraryOpen) renderLibrary(true);
  }

  function loadSavedLibrary() {
    const cached = readLocalJson("xvtLibrary");
    if (cached) {
      library = normalizeLibrary(cached);
      renderSavedBar();
      refreshSaveAffordances();
    }
    chrome.storage.local.get({ xvtLibrary: null }, (local) => {
      let localValue = local && local.xvtLibrary;
      if (!localValue) localValue = readLocalJson("xvtLibrary");
      const apply = (value) => {
        library = normalizeLibrary(value);
        if (savedFilter && savedFilter !== "*" && !library.categories.some((c) => c.id === savedFilter)) {
          savedFilter = null;
        }
        renderSavedBar();
        refreshSaveAffordances();
        if (savedFilter) renderSavedView();
        syncMoveBanner();
        if (libraryOpen) renderLibrary(true);
      };
      const sync = storageSyncApi();
      if (!sync) { apply(localValue); return; }
      try {
        sync.get({ xvtLibrary: null }, (remote) => {
          const remoteValue = readLastError() ? null : remote && remote.xvtLibrary;
          apply(pickNewerLibrary(localValue, remoteValue));
        });
      } catch { apply(localValue); }
    });
  }

  function downloadLibrary() {
    const json = exportLibrary(library, new Date().toISOString());
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: "x-video-tube-saved-categories.json" });
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setSavedNote("Exported saved categories.");
  }

  function importLibraryFile(input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importLibrary(library, String(reader.result || ""), Date.now());
      if (res.error) { setSavedNote(res.error); return; }
      persistLibrary(res.library);
      setSavedNote("Imported " + res.addedCategories + " categories and " + res.addedVideos + " videos.");
    };
    reader.onerror = () => setSavedNote("Couldn't read that file.");
    reader.readAsText(file);
  }

  function ensureSaveMenu() {
    if (saveMenu) return saveMenu;
    saveMenu = el("div", { id: "xvt-save-menu", hidden: "", role: "menu", "aria-label": "Save to category" });
    saveMenu.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => closeSaveMenu());
    document.documentElement.append(saveMenu);
    return saveMenu;
  }

  function closeSaveMenu() {
    if (!saveMenu) return;
    saveMenu.hidden = true;
    saveMenuItem = null;
    saveAnchor = null;
  }

  function placeFloatingMenu(panel, anchor) {
    if (!panel || !anchor) return;
    panel.hidden = false;
    // The grid overlay is display:none in Watch Stage, so a menu inside it
    // would have no box. Keep pickers on the document, above the watch bar.
    const host = document.documentElement;
    host.append(panel);
    const rect = anchor.getBoundingClientRect();
    const plan = anchoredMenuPlan(
      { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      { width: Math.max(panel.offsetWidth || 0, 220), height: Math.max(panel.offsetHeight || 0, 56) },
      { width: window.innerWidth, height: window.innerHeight }
    );
    panel.classList.toggle("xvt-menu-sheet", plan.mode === "sheet");
    panel.style.zIndex = "2147483646";
    panel.style.maxHeight = plan.maxHeight + "px";
    if (plan.mode === "sheet") {
      panel.style.left = "0px";
      panel.style.right = "0px";
      panel.style.top = "auto";
      panel.style.bottom = "0px";
      panel.style.width = "100%";
      return;
    }
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.style.left = plan.left + "px";
    panel.style.top = plan.top + "px";
    panel.style.width = plan.width + "px";
  }

  function placeSaveMenu(anchor) {
    placeFloatingMenu(saveMenu, anchor);
  }

  function drawSaveMenu() {
    if (!saveMenu || !saveMenuItem) return;
    const item = saveMenuItem;
    saveMenu.replaceChildren();
    if (xFolderMode) {
      if (!xFolders.length) {
        saveMenu.append(el("p", { class: "xvt-save-empty", text: "Create a folder, then save this video into it." }));
      }
      for (const folder of xFolders) {
        const btn = el("button", { class: "xvt-menu-item", type: "button", role: "menuitem", text: "Save to " + folder.name });
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          closeSaveMenu();
          addVideoToXFolder(item, folder);
        });
        saveMenu.append(btn);
      }
      const create = el("button", { class: "xvt-btn xvt-save-new", type: "button", text: "+ New folder" });
      create.addEventListener("click", (e) => {
        e.stopPropagation();
        closeSaveMenu();
        createXFolder(item);
      });
      saveMenu.append(create);
      return;
    }
    if (!library.categories.length) {
      saveMenu.append(el("p", { class: "xvt-save-empty", text: "Create a category, then check it to save this video." }));
    }
    for (const cat of library.categories) {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.className = "xvt-save-check";
      box.checked = categoryIdsForVideo(library, item.id).indexOf(cat.id) !== -1;
      box.setAttribute("aria-label", cat.name);
      box.addEventListener("click", (e) => e.stopPropagation());
      box.addEventListener("change", (e) => {
        e.stopPropagation();
        const res = toggleVideoInCategory(library, item, cat.id, Date.now());
        if (res.error) { setSavedNote(res.error); box.checked = !box.checked; return; }
        persistLibrary(res.library);
        rememberLibrarySource(item.id, viewMode === "read" ? "read" : "watch");
      });
      saveMenu.append(el("label", { class: "xvt-save-row" }, [box, el("span", { text: cat.name })]));
    }
    const create = el("button", { class: "xvt-btn xvt-save-new", type: "button", text: "New category…" });
    create.addEventListener("click", (e) => {
      e.stopPropagation();
      const created = addCategoryFromPrompt();
      if (!created || !saveMenuItem) return;
      const res = toggleVideoInCategory(library, saveMenuItem, created.id, Date.now());
      if (!res.error) {
        persistLibrary(res.library);
        rememberLibrarySource(saveMenuItem.id, viewMode === "read" ? "read" : "watch");
      }
      drawSaveMenu();
      placeSaveMenu(saveAnchor);
    });
    saveMenu.append(create);
  }

  function openSaveMenu(anchor, item) {
    if (!item || !snapshotVideo(item)) {
      setSavedNote("This video can't be saved yet.");
      return;
    }
    saveMenuItem = item;
    saveAnchor = anchor;
    ensureSaveMenu();
    drawSaveMenu();
    placeSaveMenu(anchor);
  }

  function paintCardSave(card, videoId) {
    const btn = card && card.querySelector(".xvt-card-save");
    if (!btn) return;
    const on = categoryIdsForVideo(library, videoId).length > 0;
    btn.classList.toggle("xvt-on", on);
    btn.title = on ? "Saved in a category" : "Save to a category";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  function articleByIdMap() {
    const map = new Map();
    for (const article of tweetArticles()) {
      const link = permalinkOf(article);
      if (link && link.id && !map.has(link.id)) map.set(link.id, article);
    }
    return map;
  }

  function bookmarkFlagsFor(id, article) {
    const key = String(id || "");
    const flags = readBookmarkFlags(article);
    if (removedBookmarkIds.has(key)) return { hasBookmark: true, hasRemove: false, bookmarked: false, node: flags.node || null };
    if (addedBookmarkIds.has(key)) return { hasRemove: true, hasBookmark: false, bookmarked: true, node: flags.node || null };
    if (flags.hasRemove) return Object.assign({}, flags, { bookmarked: true });
    if (flags.hasBookmark) return Object.assign({}, flags, { bookmarked: false });
    return flags;
  }

  function watchChromeControl(node) {
    return !!(node && node.closest && node.closest("#xvt-watch-meta, #xvt-theater-bar, #xvt-overlay"));
  }

  function readBookmarkFlags(article) {
    if (!article) return { hasBookmark: false, hasRemove: false };
    const remove = $$('[data-testid="removeBookmark"]', article).find((node) => !watchChromeControl(node));
    if (remove) return { hasRemove: true, hasBookmark: false, node: remove };
    const add = $$('[data-testid="bookmark"]', article).find((node) => !watchChromeControl(node));
    if (add) return { hasBookmark: true, hasRemove: false, node: add };
    const buttons = $$("button, [role='button']", article).filter((button) => !watchChromeControl(button));
    for (const button of buttons) {
      const label = button.getAttribute("aria-label") || "";
      if (/remove bookmark|bookmarked/i.test(label)) return { hasRemove: true, hasBookmark: false, node: button };
    }
    for (const button of buttons) {
      const label = button.getAttribute("aria-label") || "";
      if (/^bookmark\b/i.test(label)) return { hasBookmark: true, hasRemove: false, node: button };
    }
    return { hasBookmark: false, hasRemove: false };
  }

  function clickNativeControl(article, testid, node) {
    const target = (testid && article && $(`[data-testid="${testid}"]`, article)) || node || null;
    if (!target) return false;
    try { target.click(); return true; } catch { return false; }
  }

  function activateBookmark(article) {
    const flags = readBookmarkFlags(article);
    const plan = bookmarkControlPlan(flags);
    if (plan.action !== "click") return false;
    return clickNativeControl(article, plan.testid, flags.node);
  }

  function closeCardMenu() {
    if (!cardMenu) return;
    cardMenu.hidden = true;
    cardMenuAnchor = null;
  }

  function openCardMenu(anchor, item) {
    if (!item || (!removeBookmarkVisible(item.id) && !pluginActionsFor("watch-card").length)) return;
    closeSaveMenu();
    if (!cardMenu) {
      cardMenu = el("div", {
        id: "xvt-card-menu", class: "xvt-float-panel xvt-card-menu", hidden: "",
        role: "menu", "aria-label": "Video actions"
      });
      cardMenu.addEventListener("click", (e) => e.stopPropagation());
      document.documentElement.append(cardMenu);
    }
    cardMenuAnchor = anchor;
    cardMenu.replaceChildren();
    if (removeBookmarkVisible(item.id)) {
      const remove = el("button", {
        class: "xvt-menu-item", type: "button", role: "menuitem", text: "Remove bookmark"
      });
      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        closeCardMenu();
        removeKnownBookmark(item);
      });
      cardMenu.append(remove);
    }
    for (const action of pluginActionsFor("watch-card")) {
      const btn = el("button", {
        class: "xvt-menu-item", type: "button", role: "menuitem", text: action.label
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeCardMenu();
        runDesktopPluginAction(action, item, btn, "watch");
      });
      cardMenu.append(btn);
    }
    placeFloatingMenu(cardMenu, anchor);
  }

  function bookmarkIdInCache(id) {
    const key = String(id || "");
    if (Array.isArray(bookmarkCache.timeline) && bookmarkCache.timeline.some((video) => video && video.id === key)) return true;
    for (const entry of bookmarkCache.folders.values()) {
      if (entry && entry.done && (entry.videos || []).some((video) => video && video.id === key)) return true;
    }
    return false;
  }

  function removeBookmarkVisible(id) {
    const key = String(id || "");
    const article = typeof findArticleById === "function" ? findArticleById(key) : null;
    const flags = bookmarkFlagsFor(key, article);
    const inView = (xFolderView === "all" || xFolderView === "folder") && xFolderVideos.some((video) => video && video.id === key);
    return showRemoveBookmark({
      id: key,
      view: inView ? xFolderView : "",
      inCache: bookmarkIdInCache(key),
      bookmarked: !!(flags && bookmarkControlPlan(flags).bookmarked),
      removed: removedBookmarkIds.has(key)
    });
  }

  function showBookmarkToast(message, undo, undoLabel) {
    if (!bookmarkToast || !bookmarkToastText || !bookmarkToastUndo) return;
    bookmarkToastText.textContent = message;
    bookmarkToastUndo.textContent = undoLabel || "Undo";
    bookmarkToastUndo.hidden = !undo;
    bookmarkUndo = undo || null;
    bookmarkToast.hidden = false;
    if (bookmarkToastTimer) clearTimeout(bookmarkToastTimer);
    bookmarkToastTimer = setTimeout(() => {
      if (bookmarkToast) bookmarkToast.hidden = true;
      bookmarkUndo = null;
    }, undo ? 6000 : 2800);
  }

  function dropCachedBookmark(id) {
    const next = bookmarkCacheWithout({
      timeline: bookmarkCache.timeline || [],
      folders: folderCachePlain()
    }, id);
    if (Array.isArray(bookmarkCache.timeline)) bookmarkCache.timeline = next.timeline;
    for (const [folderId, entry] of bookmarkCache.folders) {
      if (entry && entry.done) entry.videos = next.folders[folderId] || [];
    }
  }

  function folderCachePlain() {
    const folders = {};
    for (const [folderId, entry] of bookmarkCache.folders) {
      if (entry && entry.done) folders[folderId] = entry.videos || [];
    }
    return folders;
  }

  function restoreUnfolderedBookmark(video) {
    if (!video || !video.id) return;
    removedBookmarkIds.delete(String(video.id));
    if (Array.isArray(bookmarkCache.timeline)) {
      bookmarkCache.timeline = unionBookmarkVideos([{ videos: bookmarkCache.timeline }, { videos: [video] }]);
    }
    if (xFolderView === "all") {
      publishBookmarkVideos(unionBookmarkVideos([{ videos: xFolderVideos }, { videos: [video] }]));
    }
  }

  async function removeKnownBookmark(item) {
    const id = String(item && item.id || "");
    const plan = removeBookmarkPlan(id);
    if (!/^\d{1,30}$/.test(String(plan.variables.tweetId || plan.variables.tweet_id || ""))) return;
    closeCardMenu();
    const result = await runBookmarkMutation(plan, async (request) => {
      try { return await gql(request.operation, request.variables, request.method); }
      catch { return { httpStatus: 0, body: null }; }
    });
    if (!result.ok) {
      showBookmarkToast("Could not remove that bookmark.");
      return;
    }
    removedBookmarkIds.add(id);
    dropCachedBookmark(id);
    if (xFolderView === "all" || xFolderView === "folder") {
      publishBookmarkVideos(bookmarkListAfterRemove(xFolderVideos, id, result));
    }
    const video = item;
    showBookmarkToast("Removed from bookmarks", async () => {
      const undo = createBookmarkPlan(id);
      const restored = await runBookmarkMutation(undo, async (request) => {
        try { return await gql(request.operation, request.variables, request.method); }
        catch { return { httpStatus: 0, body: null }; }
      });
      if (!restored.ok) {
        showBookmarkToast("Could not restore that bookmark.");
        return;
      }
      restoreUnfolderedBookmark(video);
      syncCardActions();
      if (mode === "theater") syncWatchActions();
    });
    syncCardActions();
    if (mode === "theater") syncWatchActions();
  }

  function bookmarkTransport(request) {
    return gql(request.operation, request.variables, request.method).catch(() => ({ httpStatus: 0, body: null }));
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitForNativeBookmark(id) {
    const start = Date.now();
    while (Date.now() - start < 900) {
      const flags = readBookmarkFlags(findArticleById(id));
      if (bookmarkControlPlan(flags).bookmarked) return true;
      await waitMs(150);
    }
    return false;
  }

  function closeFolderPicker() {
    if (folderPickerTimer) clearTimeout(folderPickerTimer);
    folderPickerTimer = null;
    folderPickerItem = null;
    folderPickerAnchor = null;
    if (folderPicker) folderPicker.hidden = true;
  }

  function openFolderPicker(anchor, item, folders) {
    closeSaveMenu();
    closeCardMenu();
    closeFolderMenu();
    folderPickerItem = item;
    folderPickerAnchor = anchor && anchor.isConnected ? anchor : null;
    if (!folderPicker) {
      folderPicker = el("div", {
        id: "xvt-folder-picker",
        class: "xvt-float-panel",
        role: "dialog",
        "aria-label": "Add to folder",
        hidden: ""
      });
      folderPicker.addEventListener("click", (e) => e.stopPropagation());
      folderPicker.addEventListener("pointerdown", (e) => e.stopPropagation());
      document.documentElement.append(folderPicker);
    }
    if (folderPickerTimer) clearTimeout(folderPickerTimer);
    folderPicker.replaceChildren();
    folderPicker.append(el("p", { class: "xvt-folder-picker-title", text: "Add to folder" }));
    for (const folder of folders) {
      const btn = el("button", {
        class: "xvt-menu-item xvt-folder-pick",
        type: "button",
        text: folder.name,
        "aria-label": "Add to " + folder.name
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const chosen = folder;
        const target = folderPickerItem;
        closeFolderPicker();
        addVideoToXFolder(target, chosen, "picker");
      });
      folderPicker.append(btn);
    }
    const dismiss = el("button", {
      class: "xvt-menu-item xvt-folder-picker-dismiss",
      type: "button",
      text: "Not now"
    });
    dismiss.addEventListener("click", (e) => {
      e.stopPropagation();
      closeFolderPicker();
    });
    folderPicker.append(dismiss);
    if (folderPickerAnchor) placeFloatingMenu(folderPicker, folderPickerAnchor);
    else {
      folderPicker.hidden = false;
      folderPicker.classList.add("xvt-menu-sheet");
      folderPicker.style.left = "0px";
      folderPicker.style.right = "0px";
      folderPicker.style.top = "auto";
      folderPicker.style.bottom = "0px";
      folderPicker.style.width = "100%";
    }
    let coarse = false;
    try { coarse = window.matchMedia("(pointer: coarse)").matches; } catch { coarse = false; }
    if (!coarse) folderPickerTimer = setTimeout(() => closeFolderPicker(), 8000);
  }

  async function showFolderOffer(anchor, item) {
    try { await ensureXFolders(); } catch { /* ignore */ }
    const plan = bookmarkFolderOfferPlan({ bookmarked: false, bookmarkOk: true, folders: xFolders });
    if (!plan.show) {
      if (plan.note) showBookmarkToast(plan.note);
      return;
    }
    openFolderPicker(anchor, item, plan.folders);
  }

  function scheduleBookmarkPaint() {
    setTimeout(syncCardActions, 250);
    setTimeout(syncCardActions, 900);
    if (mode === "theater") {
      setTimeout(syncWatchActions, 250);
      setTimeout(syncWatchActions, 900);
    }
  }

  async function clearBookmark(item, article) {
    const id = String(item && item.id || "");
    closeFolderPicker();
    addedBookmarkIds.delete(id);
    removedBookmarkIds.add(id);
    syncCardActions();
    syncReadActions();
    if (mode === "theater") syncWatchActions();
    const removed = await runBookmarkMutation(removeBookmarkPlan(id), bookmarkTransport);
    if (!removed.ok) {
      const raw = readBookmarkFlags(article);
      if (raw.hasRemove && clickNativeControl(article, "removeBookmark", raw.node)) {
        removedBookmarkIds.add(id);
        scheduleBookmarkPaint();
        return true;
      }
    }
    if (!removed.ok) {
      removedBookmarkIds.delete(id);
      addedBookmarkIds.add(id);
      showBookmarkToast("Could not remove that bookmark.");
      syncCardActions();
      if (mode === "theater") syncWatchActions();
      return false;
    }
    removedBookmarkIds.add(id);
    dropCachedBookmark(id);
    noteLibraryBookmarkRemoved(id);
    syncCardActions();
    if (mode === "theater") syncWatchActions();
    return true;
  }

  async function addBookmarkAndOfferFolder(item, anchor) {
    const id = String(item && item.id || "");
    if (!/^\d{1,30}$/.test(id)) {
      setSavedNote("Bookmark on X isn't available for this video on the current page.");
      return false;
    }
    if (bookmarkAddBusy) return false;
    bookmarkAddBusy = true;
    removedBookmarkIds.delete(id);
    addedBookmarkIds.add(id);
    syncCardActions();
    syncReadActions();
    if (mode === "theater") syncWatchActions();
    try {
      const article = findArticleById(id);
      const raw = readBookmarkFlags(article);
      let clicked = false;
      if (raw.hasBookmark) clicked = clickNativeControl(article, "bookmark", raw.node);
      const result = await runBookmarkMutation(createBookmarkPlan(id), bookmarkTransport);
      let ok = !!(result && result.ok);
      if (!ok && clicked) ok = await waitForNativeBookmark(id);
      if (!ok && !clicked && raw.hasBookmark) {
        clicked = clickNativeControl(article, "bookmark", raw.node);
        if (clicked) ok = await waitForNativeBookmark(id);
      }
      if (!ok) {
        addedBookmarkIds.delete(id);
        syncCardActions();
        syncReadActions();
        showBookmarkToast("Couldn't bookmark that video.");
        return false;
      }
      removedBookmarkIds.delete(id);
      addedBookmarkIds.add(id);
      noteLibraryBookmarkSaved(item);
      syncCardActions();
      if (mode === "theater") syncWatchActions();
      await showFolderOffer(anchor, item);
      return true;
    } finally {
      bookmarkAddBusy = false;
    }
  }

  function bookmarkItem(item, anchor) {
    const id = String(item && item.id || "");
    const article = id && findArticleById(id);
    const flags = bookmarkFlagsFor(id, article);
    const plan = bookmarkControlPlan(flags);
    if (plan.bookmarked) return clearBookmark(item, article);
    return addBookmarkAndOfferFolder(item, anchor);
  }

  function syncCardActions() {
    const map = articleByIdMap();
    const cards = [];
    if (grid) cards.push(...grid.querySelectorAll(".xvt-card"));
    if (featured) cards.push(...featured.querySelectorAll(".xvt-card"));
    for (const card of cards) {
      const id = card.dataset.xvtId;
      paintCardSave(card, id);
      const plan = bookmarkControlPlan(bookmarkFlagsFor(id, map.get(id) || null));
      const view = bookmarkButtonView(plan.bookmarked, plan.available);
      const btn = card.querySelector(".xvt-card-xbookmark");
      if (!btn) continue;
      btn.classList.toggle("xvt-on", view.bookmarked);
      btn.classList.toggle("xvt-unavailable", !view.available);
      btn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
      btn.setAttribute("aria-label", view.label);
      btn.title = view.available ? view.label : "Bookmark on X isn't on this post yet";
      const more = card.querySelector(".xvt-card-more");
      if (more) more.hidden = !removeBookmarkVisible(id) && !pluginActionsFor("watch-card").length;
    }
  }

  function refreshSaveAffordances() {
    syncCardActions();
    syncReadActions();
    if (mode === "theater") syncWatchActions();
  }

  function paintLikeButton(btn, view) {
    if (!btn || !view) return;
    btn.classList.toggle("xvt-liked", !!view.liked);
    btn.classList.toggle("xvt-unavailable", !view.available);
    btn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
    btn.setAttribute("aria-label", view.ariaLabel || view.label);
    btn.title = view.available ? (view.ariaLabel || view.label) : "Like isn't available on this post yet";
    const label = btn.querySelector(".xvt-watch-action-label");
    if (label) label.textContent = view.label;
  }

  function paintBookmarkButton(btn, view) {
    if (!btn || !view) return;
    btn.classList.toggle("xvt-on", !!view.bookmarked);
    btn.classList.toggle("xvt-unavailable", !view.available);
    btn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
    btn.setAttribute("aria-label", view.label);
    btn.title = view.available ? view.label : "Bookmark on X isn't available on this post yet";
    const label = btn.querySelector(".xvt-watch-action-label");
    if (label) label.textContent = view.label;
  }

  function currentWatchItem() {
    if (theaterId && items.has(theaterId)) return items.get(theaterId);
    const article = typeof currentTheaterArticle === "function" ? currentTheaterArticle() : null;
    if (!article) return null;
    try {
      const data = extract(article);
      if (data && data.id) return data;
    } catch { /* ignore */ }
    const link = permalinkOf(article);
    if (!link) return null;
    let extra = {};
    try { extra = extractAny(article) || {}; } catch { extra = {}; }
    return {
      id: link.id, url: link.url, handle: extra.handle || "", name: extra.name || "",
      caption: extra.caption || "", avatar: extra.avatar || "", poster: "", duration: "", timeText: extra.timeText || ""
    };
  }

  function syncWatchActions() {
    if (mode !== "theater") return;
    const article = currentTheaterArticle();
    const info = article ? likeInfo(article) : null;
    const watchLikeId = String(theaterId || "");
    const liked = watchLikedIds.has(watchLikeId) ? !!watchLikedIds.get(watchLikeId) : !!(info && info.liked);
    const likeAvailable = /^\d{1,30}$/.test(watchLikeId) || !!(info && (info.liked || info.button));
    paintLikeButton(watchLikeBtn, likeButtonView(liked, likeAvailable));
    const watchItem = currentWatchItem();
    const watchBookmarkId = String(theaterId || (watchItem && watchItem.id) || "");
    const bookmarkPlan = watchBookmarkPlan(watchBookmarkId, article);
    paintBookmarkButton(watchBookmarkBtn, bookmarkButtonView(bookmarkPlan.bookmarked, bookmarkPlan.available));
    if (watchRemoveBtn) watchRemoveBtn.hidden = !removeBookmarkVisible(theaterId || (watchItem && watchItem.id));
    if (watchSaveBtn) {
      const on = !!(theaterId && categoryIdsForVideo(library, theaterId).length);
      watchSaveBtn.classList.toggle("xvt-on", on);
      watchSaveBtn.title = on ? "Saved in a category" : "Save to a category";
      watchSaveBtn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    if (watchShareBtn && watchShareBtn.dataset.copied !== "1") paintWatchShareButton(false);
    scheduleWatchFullLinkLookup();
    renderWatchPluginActions();
  }

  function currentWatchShareUrl() {
    const item = currentWatchItem();
    return canonicalWatchPostUrl({
      url: item && item.url,
      handle: item && item.handle,
      id: (item && item.id) || theaterId,
      fallbackUrl: currentPostUrl()
    });
  }

  function paintWatchShareButton(copied) {
    if (!watchShareBtn) return;
    const label = watchShareButtonLabel(copied);
    watchShareBtn.dataset.copied = copied ? "1" : "0";
    watchShareBtn.classList.toggle("xvt-copied", !!copied);
    watchShareBtn.setAttribute("aria-label", label);
    watchShareBtn.title = label;
    const span = watchShareBtn.querySelector(".xvt-watch-action-label");
    if (span) span.textContent = label;
  }

  function flashWatchShareCopied() {
    paintWatchShareButton(true);
    if (watchShareCopiedTimer) clearTimeout(watchShareCopiedTimer);
    watchShareCopiedTimer = setTimeout(() => {
      watchShareCopiedTimer = 0;
      paintWatchShareButton(false);
    }, 1600);
  }

  function copyTextFallback(text) {
    try {
      const field = document.createElement("textarea");
      field.value = text;
      field.setAttribute("readonly", "");
      field.setAttribute("aria-hidden", "true");
      field.style.position = "fixed";
      field.style.left = "-9999px";
      field.style.top = "0";
      document.documentElement.append(field);
      field.focus();
      field.select();
      const ok = document.execCommand("copy");
      field.remove();
      return !!ok;
    } catch {
      return false;
    }
  }

  async function copyWatchPostLink() {
    const url = currentWatchShareUrl();
    if (!url) {
      showBookmarkToast("Couldn't copy that link.");
      return;
    }
    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch { copied = false; }
    }
    if (!copied) copied = copyTextFallback(url);
    if (copied) flashWatchShareCopied();
    else showBookmarkToast("Couldn't copy that link.");
  }

  async function toggleWatchLike() {
    const item = currentWatchItem();
    const id = String((item && item.id) || theaterId || "");
    const article = currentTheaterArticle();
    const info = article ? likeInfo(article) : null;
    if (!/^\d{1,30}$/.test(id)) {
      paintLikeButton(watchLikeBtn, likeButtonView(false, false));
      return;
    }
    const liked = watchLikedIds.has(id) ? !!watchLikedIds.get(id) : !!(info && info.liked);
    paintLikeButton(watchLikeBtn, likeButtonView(!liked, true));
    let ok = false;
    try {
      const result = await runReadGraphqlAction(readLikeMutationPlan(id, liked));
      ok = !!result.ok;
    } catch {
      ok = false;
    }
    if (!ok && info && info.button) {
      try { info.button.click(); ok = true; } catch { ok = false; }
      await waitMs(280);
      const after = article ? likeInfo(currentTheaterArticle() || article) : null;
      if (after && !!after.liked === liked) ok = false;
    }
    if (!ok) {
      paintLikeButton(watchLikeBtn, likeButtonView(liked, true));
      showBookmarkToast("Couldn't update that like. Try again.");
      return;
    }
    watchLikedIds.set(id, !liked);
    paintLikeButton(watchLikeBtn, likeButtonView(!liked, true));
  }

  function watchBookmarkPlan(id, article) {
    const key = String(id || "");
    const flags = bookmarkFlagsFor(key, article);
    const plan = bookmarkControlPlan(flags);
    if (plan.available || !/^\d{1,30}$/.test(key)) return plan;
    const bookmarked = addedBookmarkIds.has(key) || (!removedBookmarkIds.has(key) && bookmarkIdInCache(key));
    return { action: "graphql", testid: null, bookmarked: bookmarked, available: true };
  }

  function toggleWatchBookmark(anchor) {
    const item = currentWatchItem();
    if (item && item.id) {
      bookmarkItem(item, anchor || watchBookmarkBtn);
      return;
    }
    const ok = activateBookmark(currentTheaterArticle());
    setTimeout(syncWatchActions, 250);
    setTimeout(syncWatchActions, 900);
    if (!ok) paintBookmarkButton(watchBookmarkBtn, bookmarkButtonView(false, false));
  }

  function currentWatchAuthorHandle() {
    const item = currentWatchItem();
    if (item && item.handle) return item.handle;
    if (watchMeta && watchMeta.dataset.handle) return watchMeta.dataset.handle;
    const article = currentTheaterArticle();
    const link = article ? permalinkOf(article) : null;
    return (link && link.handle) || "";
  }

  function watchFullLinkUrlsFromTweet(tweet) {
    const urls = [];
    const pack = tweetUrlEntities(tweet);
    const list = pack && Array.isArray(pack.urls) ? pack.urls : [];
    for (const item of list) {
      const expanded = String(item && (item.expanded_url || item.unwound_url) || "");
      const display = String(item && item.display_url || "");
      const href = /^https?:\/\//i.test(expanded) ? expanded : (displayUrlToHref(display) || String(item && item.url || ""));
      if (href) urls.push(href);
    }
    if (!urls.length) {
      for (const part of linkifyPlain(tweetFullText(tweet))) {
        if (part && part.kind === "url" && part.url) urls.push(part.url);
      }
    }
    return urls;
  }

  function watchFullLinkRepliesFromTweetDetail(body, focalId) {
    const focal = String(focalId || "").trim();
    const replies = [];
    const seen = new Set();
    const visited = new Set();
    const stack = [body];
    const takeTweet = (tweet) => {
      const node = readTweetNode(tweet) || tweet;
      if (!node || typeof node !== "object") return;
      const id = String(node.rest_id || node.id_str || "").trim();
      if (!/^\d{1,30}$/.test(id) || id === focal || seen.has(id)) return;
      const parentId = readTweetParentId(node);
      const conversationId = readTweetConversationId(node);
      if (focal && parentId !== focal && conversationId !== focal) return;
      seen.add(id);
      replies.push({
        id: id,
        handle: readTweetHandle(node),
        urls: watchFullLinkUrlsFromTweet(node)
      });
    };
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && (readTweetNode(packed.result) || packed.result);
      if (tweet) takeTweet(tweet);
      else if ((node.rest_id || node.id_str) && (node.legacy || node.full_text || node.text)) takeTweet(node);
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    replies.sort((a, b) => {
      try { return BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0; }
      catch { return String(a.id).localeCompare(String(b.id)); }
    });
    return replies;
  }

  function collectWatchFullLinkFrameReplies() {
    const replies = [];
    const frame = document.getElementById("xvt-status-capture");
    let doc = null;
    try { doc = frame && frame.contentDocument; } catch { doc = null; }
    if (!doc) return replies;
    for (const article of tweetArticles(doc)) {
      let reply;
      try { reply = extractReply(article); } catch { reply = null; }
      if (!reply) continue;
      replies.push({
        id: reply.id,
        handle: reply.handle,
        parts: reply.parts,
        urls: watchFullLinkUrlsFromParts(reply.parts)
      });
    }
    return replies;
  }

  function collectWatchFullLinkDomReplies() {
    const replies = [];
    const focal = currentTheaterArticle();
    for (const article of tweetArticles()) {
      if (focal && article === focal) continue;
      let reply;
      try { reply = extractReply(article); } catch { reply = null; }
      if (!reply) continue;
      replies.push({
        id: reply.id,
        handle: reply.handle,
        parts: reply.parts,
        urls: watchFullLinkUrlsFromParts(reply.parts)
      });
    }
    return replies;
  }

  function rememberWatchFullLink(statusId, url, graphqlDone) {
    const id = String(statusId || "");
    if (!/^\d{1,30}$/.test(id)) return;
    const prev = watchFullLinkCache.get(id) || { url: "", graphqlDone: false };
    watchFullLinkCache.set(id, {
      url: url || prev.url || "",
      graphqlDone: !!(graphqlDone || prev.graphqlDone)
    });
  }

  function paintWatchFullLinkButton() {
    if (!watchFullLinkBtn) return;
    const cached = theaterId ? watchFullLinkCache.get(String(theaterId)) : null;
    const view = watchFullLinkButtonView({
      url: mode === "theater" && cached ? cached.url : "",
      statusId: theaterId
    });
    watchFullLinkBtn.hidden = !view.visible;
    watchFullLinkBtn.dataset.href = view.href || "";
    watchFullLinkBtn.title = view.title || "Full link ↗";
    watchFullLinkBtn.setAttribute("aria-label", view.host ? ("Full link ↗ · " + view.host) : "Full link ↗");
    const host = watchFullLinkBtn.querySelector(".xvt-watch-full-link-host");
    if (host) {
      host.textContent = view.host ? ("· " + view.host) : "";
      host.hidden = !view.host;
    }
  }

  function hideWatchFullLinkButton() {
    watchFullLinkToken += 1;
    watchFullLinkPending = "";
    if (!watchFullLinkBtn) return;
    watchFullLinkBtn.hidden = true;
    watchFullLinkBtn.dataset.href = "";
    watchFullLinkBtn.title = "Full link ↗";
    watchFullLinkBtn.setAttribute("aria-label", "Full link ↗");
    const host = watchFullLinkBtn.querySelector(".xvt-watch-full-link-host");
    if (host) {
      host.textContent = "";
      host.hidden = true;
    }
  }

  function scanWatchFullLinkDom() {
    if (mode !== "theater" || !theaterId) return "";
    const found = watchFullLinkFromReplies(collectWatchFullLinkDomReplies(), currentWatchAuthorHandle(), theaterId);
    if (found) rememberWatchFullLink(theaterId, found, false);
    paintWatchFullLinkButton();
    return found;
  }

  async function fetchWatchFullLinkGraphql(statusId, token) {
    drainGraphqlCaptures();
    let detail = null;
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      if (readFocalFromTweetDetail(capturedTweetBodies[i], statusId)) {
        detail = { httpStatus: 200, body: capturedTweetBodies[i] };
        break;
      }
    }
    if (token !== watchFullLinkToken || String(theaterId) !== String(statusId) || mode !== "theater") return;
    const author = currentWatchAuthorHandle();
    if (!watchFullLinkHandle(author)) {
      paintWatchFullLinkButton();
      return;
    }
    let found = "";
    if (!detail && typeof requestTweetDetailCapture === "function") {
      requestTweetDetailCapture(statusId, "https://x.com/i/status/" + statusId);
      for (let attempt = 0; attempt < 16 && !detail; attempt++) {
        await waitMs(250);
        if (token !== watchFullLinkToken || String(theaterId) !== String(statusId) || mode !== "theater") return;
        drainGraphqlCaptures();
        for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
          if (readFocalFromTweetDetail(capturedTweetBodies[i], statusId)) {
            detail = { httpStatus: 200, body: capturedTweetBodies[i] };
            break;
          }
        }
        if (!detail && watchFullLinkFromReplies(collectWatchFullLinkFrameReplies(), author, statusId)) break;
      }
    }
    if (detail && detail.httpStatus >= 200 && detail.httpStatus < 300 && detail.body) {
      found = watchFullLinkFromReplies(
        watchFullLinkRepliesFromTweetDetail(detail.body, statusId),
        author,
        statusId
      );
    }
    if (!found) found = watchFullLinkFromReplies(collectWatchFullLinkDomReplies(), author, statusId);
    if (!found) found = watchFullLinkFromReplies(collectWatchFullLinkFrameReplies(), author, statusId);
    rememberWatchFullLink(statusId, found, true);
    paintWatchFullLinkButton();
  }

  function scheduleWatchFullLinkLookup() {
    if (mode !== "theater" || !theaterId) {
      hideWatchFullLinkButton();
      return;
    }
    const id = String(theaterId);
    const cached = watchFullLinkCache.get(id);
    if (cached && cached.url) {
      paintWatchFullLinkButton();
      return;
    }
    if (scanWatchFullLinkDom()) return;
    const plan = watchFullLinkLookupPlan({
      statusId: id,
      cachedUrl: cached && cached.url,
      graphqlDone: !!(cached && cached.graphqlDone),
      graphqlPending: watchFullLinkPending === id
    });
    if (!plan.fetchGraphql) {
      paintWatchFullLinkButton();
      return;
    }
    watchFullLinkPending = id;
    const token = ++watchFullLinkToken;
    fetchWatchFullLinkGraphql(id, token).finally(() => {
      if (watchFullLinkPending === id) watchFullLinkPending = "";
    });
  }

  function openWatchFullLink() {
    const href = watchFullLinkBtn && watchFullLinkBtn.dataset.href;
    const url = watchFullLinkSafeHttpUrl(href);
    if (!url) return;
    const desktop = window.xvtDesktop;
    if (desktop && typeof desktop.openExternalWindow === "function") {
      desktop.openExternalWindow(url);
      return;
    }
    const android = window.XvtAndroid;
    if (android && typeof android.openExternalWindow === "function") {
      android.openExternalWindow(url);
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // ---------------------------------------------------------------- theater
  function findArticleById(id) {
    for (const article of tweetArticles()) {
      const link = permalinkOf(article);
      if (link && link.id === id) return article;
    }
    return null;
  }

  // ---- v1.2 full-window watch stage -------------------------------------
  // Shared by the extension and the desktop app. X virtualizes the timeline
  // and unloads a player when a layout flush reports it off-screen. This
  // policy is pure so tests can lock it: never jump the feed to the top,
  // never strip stage marks and then read layout, and click Play when X has
  // only drawn a poster.

  /* WATCH_STAGE_POLICY_START */
  function theaterScrollPlan(state) {
    return {
      jumpToTop: false,
      scrollByVisualDelta: !!(state && state.connected && state.needsScroll)
    };
  }

  function isPlayLabel(label) {
    const text = String(label || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!text || text.includes("pause") || text.includes("playlist") || text.includes("replay")) return false;
    return text === "play" || text === "play video" || /^play\b/.test(text);
  }

  const POSTER_CLICK_LOCK_MS = 2000;

  function playbackPlan(state) {
    const hasVideo = !!(state && state.hasVideo);
    if (!hasVideo) {
      const recent = !!(state && typeof state.msSincePlayClick === "number" && state.msSincePlayClick < POSTER_CLICK_LOCK_MS);
      return { clickPlay: !!(state && state.hasPlayControl) && !recent, play: false, unmute: false };
    }
    // A remembered mute stays muted on the next video, including Autoplay.
    if (state && state.preferMuted) {
      return { clickPlay: false, play: !!(state && state.paused), unmute: false };
    }
    const preferVolume = (state && typeof state.preferVolume === "number" && state.preferVolume > 0)
      ? Math.min(1, state.preferVolume)
      : 1;
    const volume = state && typeof state.volume === "number" ? state.volume : preferVolume;
    const needsUnmute = !!(state && state.muted) || volume <= 0 || Math.abs(volume - preferVolume) > 0.05;
    return { clickPlay: false, play: !!(state && state.paused), unmute: needsUnmute };
  }

  const WATCH_SOUND_SETTLE_MS = 3500;

  function watchSoundPrefPlan(state) {
    const src = state && typeof state === "object" ? state : {};
    const raw = typeof src.volume === "number" && Number.isFinite(src.volume) ? src.volume : 1;
    const volume = Math.max(0, Math.min(1, raw));
    const muted = !!src.muted || volume === 0;
    return { muted, volume: volume > 0 ? volume : 1 };
  }

  function soundControlKind(label) {
    const text = String(label || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!text) return "";
    if (text.includes("unmute") || text.includes("audio is muted") || text.includes("turn on sound")) return "unmute";
    if (text.includes("mute") || text.includes("turn off sound") || text.includes("audio is on")) return "mute";
    return "";
  }

  // Carry the remembered mute/volume onto the next Watch video.
  // A browser autoplay block may start the picture muted, but it must not
  // rewrite a preferred "sound on" choice.
  function watchSoundHandoffPlan(state) {
    const pref = watchSoundPrefPlan(state && state.pref);
    const nextMuted = !!(state && state.nextMuted);
    const nextVolume = state && typeof state.nextVolume === "number" ? state.nextVolume : 1;
    const nextPaused = !state || state.nextPaused !== false;
    const blocked = !pref.muted && !!(state && state.autoplayBlocked);
    if (pref.muted) {
      return {
        muted: true,
        volume: pref.volume,
        play: nextPaused,
        unmute: false,
        mute: !nextMuted,
        showPill: false,
        keepPreference: true,
        preferMuted: true
      };
    }
    if (blocked) {
      return {
        muted: true,
        volume: pref.volume,
        play: true,
        unmute: false,
        mute: !nextMuted,
        showPill: true,
        keepPreference: true,
        preferMuted: false
      };
    }
    const needsUnmute = nextMuted || nextVolume <= 0 || Math.abs(nextVolume - pref.volume) > 0.05;
    return {
      muted: false,
      volume: pref.volume,
      play: nextPaused,
      unmute: needsUnmute,
      mute: false,
      showPill: false,
      keepPreference: true,
      preferMuted: false
    };
  }

  function watchSoundTogglePlan(state) {
    const current = watchSoundPrefPlan(state && state.pref);
    const nextMuted = state && typeof state.muted === "boolean" ? state.muted : !current.muted;
    return watchSoundPrefPlan({ muted: nextMuted, volume: current.volume });
  }

  // Record a mute/volume change only when it is the viewer's choice.
  // X remutes new players, sleep fade lowers volume, and a blocked autoplay
  // fallback mutes the picture — none of those rewrite the remembered state.
  function watchSoundUserChangePlan(state) {
    if (!state) return { remember: false };
    if (state.applying || state.sleepFade) return { remember: false };
    if (state.autoplayBlocked && state.muted) return { remember: false };
    if (state.soundControl || state.userGesture) {
      return { remember: true, pref: watchSoundPrefPlan(state) };
    }
    if (state.inSettle) {
      if (!state.muted && typeof state.volume === "number" && state.volume > 0) {
        return { remember: true, pref: watchSoundPrefPlan(state) };
      }
      return { remember: false };
    }
    return { remember: true, pref: watchSoundPrefPlan(state) };
  }

  function restagePlan(state) {
    if (!state || !state.articleConnected) return "lookup";
    if (!state.hasPlayer) return state.sameTarget ? "skip" : "mark-only";
    if (state.sameTarget && state.samePlayer && state.stagedAttr) {
      if (state.hasVideo && !state.innerStaged) return "tag-inners";
      return "skip";
    }
    return "retarget";
  }

  function isStatusUrl(url) {
    if (!url) return false;
    try {
      const path = new URL(String(url), "https://x.com").pathname;
      return /(?:^|\/)status(?:es)?\/\d+/.test(path);
    } catch { return false; }
  }

  // The feed, profile, or search page Watch Stage was opened from.
  // A /status/ permalink is never a return target.
  function gridReturnUrl(url) {
    if (!url || isStatusUrl(url)) return null;
    try {
      const u = new URL(String(url), "https://x.com");
      u.searchParams.delete("xvt");
      u.hash = "";
      return u.toString();
    } catch { return null; }
  }

  function rememberGridUrl(currentFrom, pageUrl) {
    return gridReturnUrl(currentFrom) || gridReturnUrl(pageUrl);
  }

  function theaterPermalink(url) {
    const base = String(url || "").split("#")[0];
    if (!base) return base;
    if (/[?&]xvt=theater(?:&|$)/.test(base)) return base;
    return base + (base.includes("?") ? "&" : "?") + "xvt=theater";
  }

  // Queue hops that are already on a post page replace the current history
  // entry. The first leave from the grid still pushes one entry, so the
  // saved feed stays underneath. `from` is always that feed, never a status URL.
  function queuePermalinkPlan(state) {
    const from = rememberGridUrl(state && state.theaterFrom, state && state.pageUrl);
    const onStatus = !!(state && state.onStatusPage);
    const queueHop = !!(state && state.queueHop) && onStatus;
    return {
      method: queueHop ? "replace" : "assign",
      url: theaterPermalink(state && state.targetUrl),
      from,
      saveGrid: !(state && gridReturnUrl(state.theaterFrom)) && !!from && !onStatus
    };
  }

  // Back to Video Grid. A saved feed URL is loaded directly. history.back()
  // only when this watch page is a single hop and there is no saved feed —
  // Autoplay used to push a history entry per video, and back() walked them.
  function exitTheaterPlan(state) {
    const from = gridReturnUrl(state && state.from);
    if (state && state.onPermalink && from) return { method: "replace", url: from };
    if (state && state.onPermalink && !from && state.historyLength > 1 && state.referrerSameHost) {
      return { method: "back", url: null };
    }
    return { method: "stay", url: null };
  }

  // "Exit fullscreen" must not count as the enter control. X's own button
  // keeps its player state in sync; the Fullscreen API is only a fallback.
  function fullscreenLabelKind(label) {
    const text = String(label || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!text.includes("full")) return "";
    if (text.includes("exit") || text.includes("close")) return "exit";
    if (text === "fullscreen" || text === "full screen" || text.startsWith("enter full") || text.startsWith("full screen") || text.startsWith("fullscreen")) return "enter";
    return "";
  }

  function fullscreenControlPlan(state) {
    const resume = !!(state && state.wasPlaying);
    // Enter with the Fullscreen API on the player that holds the controls.
    // X's bottom-right button is often absent until hover, and a synthetic
    // click does not start fullscreen. Exit goes through the API as well.
    if (state && state.inFullscreen) return { action: "exit-api", resume: resume, leaveWatch: false };
    return { action: "enter-api", resume: resume, leaveWatch: false };
  }

  // Esc leaves fullscreen first. It must not also close Watch Stage.
  function escapeWhileWatchingPlan(state) {
    if (state && state.inFullscreen) return { leaveWatch: false, exitFullscreen: true, closeComments: false };
    if (state && state.commentsOpen) return { leaveWatch: false, exitFullscreen: false, closeComments: true };
    return { leaveWatch: true, exitFullscreen: false, closeComments: false };
  }

  // Resume in place. Only seek when fullscreen restarted the file at 0.
  function fullscreenResumePlan(state) {
    if (!state || !state.wasPlaying || !state.paused) return { play: false, restoreTime: false };
    const restarted = typeof state.currentTime === "number" && typeof state.savedTime === "number" && state.savedTime > 1 && state.currentTime < 0.5;
    return { play: true, restoreTime: restarted };
  }

  // X pauses when the player enters or leaves fullscreen (its visibility check
  // treats the fullscreen frame as off-screen, often after the change event).
  // Keep a video that was already playing going for the whole fullscreen
  // session and a short beat after, unless the user paused it.
  function fullscreenPauseGuardPlan(state) {
    if (!state || !state.wasPlaying || state.userPaused || state.ended || !state.paused) return { play: false };
    if (state.inFullscreen) return { play: true };
    const recent = typeof state.msSinceChange === "number" && state.msSinceChange >= 0 && state.msSinceChange < 1600;
    return { play: recent };
  }

  // The bottom-right Exit Fullscreen control can sit under the stretched video.
  // A hit on that control, or on a button in that corner, must leave fullscreen
  // and must not be handled again by X (that second handler re-enters it).
  function exitFullscreenClickPlan(state) {
    if (!state || !state.inFullscreen) return { exit: false, stopEvent: false };
    // X's exit control does not leave a fullscreen session Watch Stage opened.
    // Any click on that button, or on the bottom-right control corner, exits.
    if (state.targetIsExit || state.hitExitControl || state.hitCornerButton) return { exit: true, stopEvent: true };
    return { exit: false, stopEvent: false };
  }

  function canonicalWatchPostUrl(state) {
    const next = state && typeof state === "object" ? state : {};
    const candidates = [next.url, next.fallbackUrl];
    for (const raw of candidates) {
      const text = String(raw || "").trim();
      if (!text) continue;
      try {
        const parsed = new URL(text, "https://x.com");
        const path = parsed.pathname || "";
        const named = path.match(/\/([^/]+)\/status(?:es)?\/(\d+)(?:\/|$)/i);
        if (named && named[1].toLowerCase() !== "i") {
          return "https://x.com/" + named[1] + "/status/" + named[2];
        }
        const bare = path.match(/\/status(?:es)?\/(\d+)(?:\/|$)/i);
        if (bare) return "https://x.com/i/status/" + bare[1];
      } catch { /* try the next candidate */ }
    }
    const handle = String(next.handle || "").replace(/^@+/, "").trim();
    const id = String(next.id || "").trim();
    if (/^[A-Za-z0-9_]{1,15}$/.test(handle) && /^\d{1,30}$/.test(id)) {
      return "https://x.com/" + handle + "/status/" + id;
    }
    if (/^\d{1,30}$/.test(id)) return "https://x.com/i/status/" + id;
    return "";
  }

  function watchShareButtonLabel(copied) {
    return copied ? "Copied" : "Copy link";
  }

  // X's poster cover hides after hasPlayed, but a leftover inset-0 cover can
  // stay painted over a decoding video. Hide it only after frames are up.
  function watchStageCoverPlan(state) {
    const playing = !!(state && state.playing);
    const framed = !!(state && (state.frameRendered || (state.readyState >= 2 && state.currentTime > 0) || state.timedOut));
    return { hideCover: playing && framed };
  }
  /* WATCH_STAGE_POLICY_END */

  /* WATCH_FULL_LINK_POLICY_START */
  function watchFullLinkHandle(raw) {
    return String(raw || "").replace(/^@+/, "").trim().toLowerCase();
  }

  function watchFullLinkHandlesMatch(a, b) {
    const left = watchFullLinkHandle(a);
    const right = watchFullLinkHandle(b);
    return !!left && left === right;
  }

  function watchFullLinkSafeHttpUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
      return parsed.href;
    } catch {
      return "";
    }
  }

  function watchFullLinkHostName(url) {
    const safe = watchFullLinkSafeHttpUrl(url);
    if (!safe) return "";
    try {
      return new URL(safe).hostname.replace(/^www\./i, "").toLowerCase();
    } catch {
      return "";
    }
  }

  function watchFullLinkStatusId(url) {
    try {
      const path = new URL(String(url || ""), "https://x.com").pathname || "";
      const match = path.match(/(?:^|\/)status(?:es)?\/(\d+)(?:\/|$)/i);
      return match ? match[1] : "";
    } catch {
      return "";
    }
  }

  function watchFullLinkIsMediaHost(host) {
    const name = String(host || "").toLowerCase();
    return name === "pic.x.com" || name === "pic.twitter.com"
      || name === "pbs.twimg.com" || name.endsWith(".pbs.twimg.com")
      || name === "video.twimg.com" || name.endsWith(".video.twimg.com");
  }

  function watchFullLinkIsXHost(host) {
    const name = String(host || "").toLowerCase().replace(/\.$/, "");
    return name === "x.com" || name.endsWith(".x.com") || name === "twitter.com" || name.endsWith(".twitter.com");
  }

  function watchFullLinkIsInternalX(url) {
    try {
      const parsed = new URL(url);
      if (!watchFullLinkIsXHost(parsed.hostname)) return false;
      const path = parsed.pathname || "";
      if (/^\/i(?:\/|$)/i.test(path)) return true;
      if (/^\/hashtag\//i.test(path)) return true;
      if (/^\/search(?:\/|$)/i.test(path)) return true;
      const mention = path.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
      if (mention && !/^(home|explore|search|i|settings|compose|messages|notifications|login|logout|signup)$/i.test(mention[1])) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function watchFullLinkKeepUrl(raw, statusId) {
    const safe = watchFullLinkSafeHttpUrl(raw);
    if (!safe) return "";
    const host = watchFullLinkHostName(safe);
    if (!host) return "";
    if (watchFullLinkIsMediaHost(host)) return "";
    if (watchFullLinkIsInternalX(safe)) return "";
    const same = String(statusId || "").trim();
    if (same && watchFullLinkStatusId(safe) === same) return "";
    return safe;
  }

  function watchFullLinkFromUrls(urls, statusId) {
    const list = Array.isArray(urls) ? urls : [];
    for (const raw of list) {
      const kept = watchFullLinkKeepUrl(raw, statusId);
      if (kept) return kept;
    }
    return "";
  }

  function watchFullLinkUrlsFromParts(parts) {
    const urls = [];
    for (const part of Array.isArray(parts) ? parts : []) {
      if (part && part.kind === "url" && part.url) urls.push(part.url);
    }
    return urls;
  }

  function watchFullLinkFromReplies(replies, authorHandle, statusId) {
    const author = watchFullLinkHandle(authorHandle);
    if (!author) return "";
    for (const reply of Array.isArray(replies) ? replies : []) {
      if (!reply || !watchFullLinkHandlesMatch(reply.handle, author)) continue;
      const urls = Array.isArray(reply.urls) && reply.urls.length
        ? reply.urls
        : watchFullLinkUrlsFromParts(reply.parts);
      const found = watchFullLinkFromUrls(urls, statusId);
      if (found) return found;
    }
    return "";
  }

  function watchFullLinkButtonView(state) {
    const next = state && typeof state === "object" ? state : {};
    const url = watchFullLinkKeepUrl(next.url, next.statusId);
    if (!url) return { visible: false, label: "Full link ↗", title: "", host: "", href: "" };
    return {
      visible: true,
      label: "Full link ↗",
      title: url,
      host: watchFullLinkHostName(url),
      href: url
    };
  }

  function watchFullLinkLookupPlan(state) {
    const next = state && typeof state === "object" ? state : {};
    const statusId = String(next.statusId || "").trim();
    if (!/^\d{1,30}$/.test(statusId)) return { scanDom: false, fetchGraphql: false, show: false };
    if (next.cachedUrl) return { scanDom: false, fetchGraphql: false, show: true };
    return {
      scanDom: true,
      fetchGraphql: !next.graphqlDone && !next.graphqlPending,
      show: false
    };
  }
  /* WATCH_FULL_LINK_POLICY_END */

  function clearStage() {
    $$('[data-xvt-stage-ancestor]').forEach((n) => n.removeAttribute("data-xvt-stage-ancestor"));
    $$('[data-xvt-stage-player]').forEach((n) => n.removeAttribute("data-xvt-stage-player"));
    $$('[data-xvt-stage-inner]').forEach((n) => n.removeAttribute("data-xvt-stage-inner"));
    $$("[data-xvt-cover-hidden]").forEach((n) => setWatchStageCoverHidden(n, false));
    stagePlayer = null;
  }

  function findPlayer(article) {
    if (!article) return null;
    return $('[data-testid="videoPlayer"]', article)
      || $('[data-testid="videoComponent"]', article)
      || $('[data-testid="previewInterstitial"]', article)
      || $('[aria-label="Video"]', article)
      || ($("video", article) && $("video", article).parentElement)
      || null;
  }

  function articleNeedsScroll(article) {
    try {
      if (!article || !article.isConnected) return false;
      const rect = article.getBoundingClientRect();
      const viewH = window.innerHeight || 0;
      if (viewH <= 0 || rect.height <= 0) return false;
      return !(rect.bottom > 64 && rect.top < viewH - 64);
    } catch { return false; }
  }

  // Off-screen posts are moved by their visual delta only. Jumping to y=0
  // (or scrollIntoView on a transformed cell) unmounts a lower post before
  // the player can start, which is the reload loop on older feed items.
  function revealTheaterArticle(article) {
    if (!article || !article.isConnected) return article || null;
    const plan = theaterScrollPlan({ connected: true, needsScroll: articleNeedsScroll(article) });
    if (!plan.scrollByVisualDelta) return article;
    const id = theaterId;
    try {
      const delta = article.getBoundingClientRect().top - 68;
      if (Math.abs(delta) > 2) window.scrollBy({ top: delta, behavior: "auto" });
    } catch { /* ignore */ }
    if (article.isConnected) return article;
    return (id && findArticleById(id)) || null;
  }

  function stampTheaterTarget(article) {
    $$("[data-xvt-theater-target]").forEach((n) => {
      if (n !== article) n.removeAttribute("data-xvt-theater-target");
    });
    article.setAttribute("data-xvt-theater-target", "1");
    const cell = article.closest('[data-testid="cellInnerDiv"]') || article.closest("li") || article.parentElement;
    $$("[data-xvt-theater-cell]").forEach((n) => {
      if (n !== cell) n.removeAttribute("data-xvt-theater-cell");
    });
    if (cell) cell.setAttribute("data-xvt-theater-cell", "1");
  }

  function tagStageInners(player) {
    const tagged = [];
    if (!player) return tagged;
    const video = $("video", player);
    if (video) {
      let w = video.parentElement;
      while (w && w !== player) {
        w.setAttribute("data-xvt-stage-inner", "1");
        tagged.push(w);
        w = w.parentElement;
      }
    }
    for (const d of $$('div[style*="padding-bottom"]', player)) {
      if (!d.querySelector('[role="slider"], button')) {
        d.setAttribute("data-xvt-stage-inner", "1");
        tagged.push(d);
      }
    }
    return tagged;
  }

  // Apply stage attributes before dropping any that belong to a player X
  // just replaced. Clearing first and then reading layout makes X's
  // IntersectionObserver unload the media and mount it again.
  function stageWithoutGap(article, player) {
    stampTheaterTarget(article);
    if (!player) {
      fillWatchMeta(article);
      return;
    }
    const keep = new Set([player]);
    player.setAttribute("data-xvt-stage-player", "1");
    let n = player.parentElement;
    while (n && n !== document.body && n !== document.documentElement) {
      n.setAttribute("data-xvt-stage-ancestor", "1");
      keep.add(n);
      n = n.parentElement;
    }
    for (const inner of tagStageInners(player)) keep.add(inner);
    for (const el of $$("[data-xvt-stage-player]")) {
      if (!keep.has(el)) el.removeAttribute("data-xvt-stage-player");
    }
    for (const el of $$("[data-xvt-stage-ancestor]")) {
      if (!keep.has(el)) el.removeAttribute("data-xvt-stage-ancestor");
    }
    for (const el of $$("[data-xvt-stage-inner]")) {
      if (!keep.has(el)) el.removeAttribute("data-xvt-stage-inner");
    }
    stagePlayer = player;
    fillWatchMeta(article);
  }

  function currentTheaterArticle() {
    const t = $("[data-xvt-theater-target]");
    if (t && t.isConnected) return t;
    return (theaterId && findArticleById(theaterId)) || (currentStatusId() ? firstTweetArticle() : null);
  }

  function fillWatchMeta(article) {
    const item = (theaterId && items.get(theaterId)) || null;
    let data = item;
    if (!data && article) { try { data = extract(article) || extractAny(article); } catch { data = null; } }
    data = data || {};
    if (data.avatar) { watchAvatar.src = data.avatar; watchAvatar.hidden = false; } else { watchAvatar.hidden = true; }
    const authorLines = cardAuthorLines(data);
    watchName.textContent = authorLines.author;
    watchName.hidden = !authorLines.author;
    watchHandle.textContent = authorLines.sub;
    watchHandle.hidden = !authorLines.sub;
    if (watchMeta) {
      watchMeta.dataset.handle = data.handle || "";
      const tip = data.handle ? `More videos from ${data.handle}` : "";
      watchAvatar.title = tip;
      const ab = watchMeta.querySelector(".xvt-watch-author");
      if (ab) ab.title = tip;
    }
    const shownCaption = data.id && translateShowing.get(data.id);
    paintWatchCaption(data, shownCaption);
    syncWatchTranslate(data);
    theaterTitleText.textContent = data.name ? `${data.name}${data.handle ? " · " + data.handle : ""}` : "Theater";
    updateWatchPinBtn();
    syncQueueIndex();
    attachAutoplayWatcher();
    syncWatchActions();
  }

  // Minimal metadata for a post whose video hasn't rendered a player yet.
  function extractAny(article) {
    const link = permalinkOf(article);
    if (!link) return null;
    const bits = tweetUserBits(article, link.handle);
    const known = capturedUserByHandle(bits.handle || link.handle);
    const text = tweetTextNodes(article, true)[0] || null;
    const resolved = (readAuthorNameOk(bits.name, bits.handle) && bits.name) || (known && known.name) || "";
    return {
      name: resolved || link.handle,
      handle: bits.handle || ("@" + link.handle),
      avatar: bits.avatar,
      timeText: link.timeEl ? link.timeEl.textContent.trim() : "",
      caption: text ? text.innerText.replace(/\s+/g, " ").trim() : "",
      captionFull: text ? watchCommentsCaptionText(text.innerText || "") : ""
    };
  }

  // ---- sound -------------------------------------------------------------
  function clearSoundTimers() { soundTimers.forEach(clearTimeout); soundTimers = []; }

  function saveWatchSoundPref() {
    ssSet(SS_WATCH_SOUND, watchSoundPrefPlan(watchSoundPref));
  }

  function loadWatchSoundPref() {
    const saved = ssGet(SS_WATCH_SOUND);
    if (saved) watchSoundPref = watchSoundPrefPlan(saved);
  }

  function findUnmuteButton(article) {
    const scope = $('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"]', article) || article;
    return $$('button, [role="button"]', scope).find((b) => {
      return soundControlKind(b.getAttribute("aria-label") || b.getAttribute("title") || "") === "unmute";
    }) || null;
  }

  function findMuteButton(article) {
    const scope = $('[data-testid="videoPlayer"], [data-testid="videoComponent"], [aria-label="Video"]', article) || article;
    return $$('button, [role="button"]', scope).find((b) => {
      return soundControlKind(b.getAttribute("aria-label") || b.getAttribute("title") || "") === "mute";
    }) || null;
  }

  function syncSoundPill() {
    if (!soundPill) return;
    soundPill.hidden = !(mode === "theater" && soundPillWanted);
    syncSoundPillFullscreen();
  }

  function syncSoundPillFullscreen() {
    if (!soundPill) return;
    const host = mode === "theater" ? (documentFullscreenHost() || documentFullscreenElement()) : null;
    if (host && host !== document.documentElement && host !== document.body) {
      if (soundPill.parentNode !== host) host.appendChild(soundPill);
      soundPill.classList.add("xvt-in-fullscreen");
      return;
    }
    if (soundPill.parentNode !== document.documentElement) document.documentElement.appendChild(soundPill);
    soundPill.classList.remove("xvt-in-fullscreen");
  }

  function rememberWatchSound(next) {
    watchSoundPref = watchSoundPrefPlan(next);
    saveWatchSoundPref();
  }

  function captureWatchSoundFromVideo(video, extra) {
    if (!video) return;
    const plan = watchSoundUserChangePlan(Object.assign({
      applying: applyingWatchSound,
      sleepFade: !!sleepFade,
      autoplayBlocked: watchSoundAutoplayBlocked,
      muted: !!video.muted,
      volume: video.volume,
      inSettle: Date.now() < watchSoundSettleUntil
    }, extra || {}));
    if (plan.remember) rememberWatchSound(plan.pref);
  }

  function onWatchSoundVolumeChange(e) {
    if (mode !== "theater") return;
    const video = e && e.target;
    if (!video || video !== stageVideo()) return;
    captureWatchSoundFromVideo(video);
    if (watchSoundPref.muted) {
      soundPillWanted = false;
      watchSoundAutoplayBlocked = false;
      syncSoundPill();
      return;
    }
    // During the settle window X often remutes. Put the remembered sound back
    // unless the browser blocked unmuted playback.
    if (!watchSoundAutoplayBlocked && Date.now() < watchSoundSettleUntil && (video.muted || video.volume <= 0)) {
      const article = currentTheaterArticle();
      if (article) applyWatchSoundPreference(article, video);
    }
  }

  function bindWatchSoundVideo(video) {
    if (!video || video.__xvtSoundBound) return;
    video.__xvtSoundBound = true;
    video.addEventListener("volumechange", onWatchSoundVolumeChange);
  }

  function applyWatchSoundPreference(article, video) {
    if (!video) return;
    applyingWatchSound = true;
    try {
      if (watchSoundPref.muted) {
        if (!video.muted) {
          const mute = findMuteButton(article);
          if (mute) { try { mute.click(); } catch { /* ignore */ } }
        }
        video.muted = true;
      } else if (!watchSoundAutoplayBlocked) {
        const wantVol = watchSoundPref.volume > 0 ? watchSoundPref.volume : 1;
        if (video.muted || video.volume <= 0 || Math.abs((video.volume || 0) - wantVol) > 0.05) {
          const unmute = findUnmuteButton(article);
          if (unmute && video.muted) { try { unmute.click(); } catch { /* ignore */ } }
          video.muted = false;
          video.volume = wantVol;
        }
      } else {
        video.muted = true;
      }
    } catch { /* ignore */ }
    applyingWatchSound = false;
  }

  function beginWatchSoundSettle() {
    watchSoundSettleUntil = Date.now() + WATCH_SOUND_SETTLE_MS;
    watchSoundAutoplayBlocked = false;
    watchSoundGestureDone = false;
    ensureWatchSoundKeeper();
  }

  function ensureWatchSoundKeeper() {
    if (watchSoundKeeper) return;
    watchSoundKeeper = setInterval(() => {
      if (mode !== "theater") {
        clearInterval(watchSoundKeeper);
        watchSoundKeeper = null;
        return;
      }
      const video = stageVideo();
      if (video) bindWatchSoundVideo(video);
      const settling = Date.now() < watchSoundSettleUntil;
      if (!settling && !watchSoundAutoplayBlocked && watchSoundPref.muted) {
        clearInterval(watchSoundKeeper);
        watchSoundKeeper = null;
        return;
      }
      const article = currentTheaterArticle();
      if (!article || !video) return;
      if (watchSoundPref.muted) {
        if (!video.muted) applyWatchSoundPreference(article, video);
        return;
      }
      if (watchSoundAutoplayBlocked) return;
      if (video.muted || video.volume <= 0) applyWatchSoundPreference(article, video);
    }, 300);
  }

  function restoreWatchSoundOnGesture(e) {
    if (mode !== "theater" || watchSoundPref.muted || watchSoundGestureDone) return;
    const target = e && e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
    if (target && target.closest && target.closest("#xvt-watch-controls")) return;
    const video = stageVideo();
    const silent = !!(video && (video.muted || video.volume <= 0));
    if (!watchSoundAutoplayBlocked && !soundPillWanted && !silent) return;
    const button = e && e.target && e.target.closest ? e.target.closest("button, [role='button']") : null;
    if (button && soundControlKind(button.getAttribute("aria-label") || button.getAttribute("title") || "") === "mute") return;
    watchSoundGestureDone = true;
    watchSoundAutoplayBlocked = false;
    soundPillWanted = false;
    syncSoundPill();
    const article = currentTheaterArticle();
    if (article) playWithSound(article, true);
  }

  function noteWatchSoundControl(e) {
    if (mode !== "theater") return;
    const target = e && e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
    if (target && target.closest && target.closest("#xvt-watch-controls")) return;
    const button = e && e.target && e.target.closest ? e.target.closest("button, [role='button']") : null;
    if (!button) return;
    const kind = soundControlKind(button.getAttribute("aria-label") || button.getAttribute("title") || "");
    if (!kind) return;
    watchSoundSettleUntil = 0;
    if (kind === "mute") {
      rememberWatchSound({ muted: true, volume: watchSoundPref.volume });
      watchSoundAutoplayBlocked = false;
      soundPillWanted = false;
    } else {
      rememberWatchSound({ muted: false, volume: watchSoundPref.volume || 1 });
      watchSoundAutoplayBlocked = false;
      soundPillWanted = false;
    }
    syncSoundPill();
  }

  function handoffWatchFullscreen(article) {
    const fs = documentFullscreenElement();
    if (!fs || !article) return;
    const target = fullscreenTarget(article);
    if (target && (fs === target || (target.contains && target.contains(fs)) || (fs.contains && fs.contains(target)))) {
      syncWatchMetaFullscreen();
      syncSoundPillFullscreen();
      return;
    }
    if (target) {
      const request = target.requestFullscreen || target.webkitRequestFullscreen;
      if (request) {
        try {
          const pending = request.call(target);
          if (pending && typeof pending.then === "function") {
            pending.then(() => {
              syncWatchMetaFullscreen();
              syncSoundPillFullscreen();
              const video = $("video", article);
              if (video) {
                bindWatchSoundVideo(video);
                applyWatchSoundPreference(article, video);
              }
            }).catch(() => { exitStageFullscreen(); });
            return;
          }
          syncWatchMetaFullscreen();
          syncSoundPillFullscreen();
          return;
        } catch { /* gesture required */ }
      }
    }
    // Autoplay cannot always re-enter fullscreen. Leave it so the next video
    // is visible, then re-apply the remembered sound on that player.
    exitStageFullscreen();
  }

  function findPlayButton(article) {
    if (!article) return null;
    const inThisPost = (node) => {
      const owner = node.closest("article");
      return !owner || owner === article;
    };
    const labeled = $$('button, [role="button"]', article).find((b) => inThisPost(b) && isPlayLabel(b.getAttribute("aria-label")));
    if (labeled) return labeled;
    return $$('[data-testid="playButton"], [data-testid="videoPlayButton"]', article).find(inThisPost) || null;
  }

  function videoInnersTagged(player) {
    const video = player ? $("video", player) : null;
    if (!video) return true;
    let w = video.parentElement;
    while (w && w !== player) {
      if (w.getAttribute("data-xvt-stage-inner") !== "1") return false;
      w = w.parentElement;
    }
    return true;
  }

  // Poster-only posts never mount <video> until X's Play control is clicked.
  // At most once every two seconds: a second click while the label still
  // says Play toggles the control off and looks like a reload loop.
  function clickPosterPlay(article) {
    const video = article ? $("video", article) : null;
    const button = video ? null : findPlayButton(article);
    const plan = playbackPlan({
      hasVideo: !!video,
      hasPlayControl: !!button,
      msSincePlayClick: Date.now() - lastPosterClick,
      paused: true,
      muted: true,
      volume: 0
    });
    if (!plan.clickPlay || !button) return false;
    lastPosterClick = Date.now();
    try { button.click(); } catch { /* ignore */ }
    return true;
  }

  // Apply the remembered mute/volume and play. The second argument is true
  // when called from a user gesture. A video that already matches the
  // remembered sound is left alone: calling play() or clicking Unmute again
  // makes X tear the media element down and reload it.
  function playWithSound(article, _gesture) {
    const video = $("video", article);
    if (!video) return clickPosterPlay(article);
    // Poster posts mount <video> after the Play click, past the first stage.
    attachAutoplayWatcher();
    bindWatchSoundVideo(video);
    const plan = playbackPlan({
      hasVideo: true,
      paused: !!video.paused,
      muted: !!video.muted,
      volume: video.volume,
      preferMuted: !!watchSoundPref.muted,
      preferVolume: watchSoundPref.volume,
      hasPlayControl: false,
      msSincePlayClick: Date.now() - lastPosterClick
    });
    const needsMute = !!watchSoundPref.muted && !video.muted;
    if (!plan.play && !plan.unmute && !needsMute && !(watchSoundAutoplayBlocked && video.paused)) return true;
    try {
      applyWatchSoundPreference(article, video);
      if (!video.paused) {
        revealWatchStagePicture(video);
        return true;
      }
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.then(() => {
          revealWatchStagePicture(video);
          if (!watchSoundPref.muted && !video.muted) {
            soundPillWanted = false;
            watchSoundAutoplayBlocked = false;
            syncSoundPill();
          }
        }).catch((err) => {
           if (err && err.name === "NotAllowedError") {
             // Browser blocked playback with sound (e.g. after navigation).
             // Start muted so the picture plays, keep the preferred "sound on"
             // state, and offer a one-click sound pill.
             try {
               applyingWatchSound = true;
               video.muted = true;
               applyingWatchSound = false;
               const p2 = video.play();
               if (p2 && typeof p2.catch === "function") p2.catch(() => {});
             } catch { applyingWatchSound = false; }
             if (!watchSoundPref.muted) {
               watchSoundAutoplayBlocked = true;
               soundPillWanted = true;
               syncSoundPill();
               ensureWatchSoundKeeper();
             }
           }
         });
      }
    } catch { /* ignore */ }
    revealWatchStagePicture(video);
    // A player that stays at 0:00 gets one more play attempt after the source settles.
    setTimeout(() => {
      if (mode !== "theater" || video !== stageVideo()) return;
      if (fullscreenGuard && fullscreenGuard.userPaused) return;
      if (!video.paused || video.currentTime > 0 || video.ended) return;
      try {
        const again = video.play();
        if (again && typeof again.catch === "function") again.catch(() => {});
      } catch { /* ignore */ }
    }, 1500);
    return true;
  }

  function isWatchStageCover(node, player) {
    if (!node || !player || node === player || node.tagName === "VIDEO") return false;
    if (node.querySelector && node.querySelector('button, [role="button"], [role="slider"]')) return false;
    const cls = String(node.className || "");
    if (node.matches && node.matches('img[alt="Video thumbnail"]')) return true;
    if (/\binset-0\b/.test(cls) && /\bz-10\b/.test(cls) && /bg-black/.test(cls)) return true;
    if (node.querySelector && node.querySelector('img[alt="Video thumbnail"]') && /\binset-0\b/.test(cls)) return true;
    return false;
  }

  function setWatchStageCoverHidden(node, hidden) {
    if (!node) return;
    if (hidden) {
      node.setAttribute("data-xvt-cover-hidden", "1");
      node.style.setProperty("opacity", "0", "important");
      node.style.setProperty("visibility", "hidden", "important");
      node.style.setProperty("pointer-events", "none", "important");
    } else if (node.getAttribute("data-xvt-cover-hidden") === "1") {
      node.removeAttribute("data-xvt-cover-hidden");
      node.style.removeProperty("opacity");
      node.style.removeProperty("visibility");
      node.style.removeProperty("pointer-events");
    }
  }

  function revealWatchStagePicture(video) {
    if (!video || mode !== "theater") return;
    const player = video.closest("[data-xvt-stage-player='1']") || video.closest('[aria-label="Video"]') || video.parentElement;
    if (!player) return;
    const apply = (timedOut) => {
      const plan = watchStageCoverPlan({
        playing: !video.paused && !video.ended,
        frameRendered: video.readyState >= 2 && video.videoWidth > 0,
        readyState: video.readyState,
        currentTime: video.currentTime,
        timedOut: !!timedOut
      });
      const covers = $$("div, img", player).filter((node) => isWatchStageCover(node, player));
      for (const node of covers) setWatchStageCoverHidden(node, plan.hideCover);
    };
    apply(false);
    if (typeof video.requestVideoFrameCallback === "function") {
      try { video.requestVideoFrameCallback(() => apply(false)); } catch { /* ignore */ }
    }
    video.addEventListener("playing", () => apply(false), { once: true });
    setTimeout(() => apply(true), 1200);
  }

  // Keep the remembered sound: X's React player sometimes re-mutes shortly
  // after starting. Restage only through markTheaterTarget, which will not
  // strip a settled player.
  function scheduleSoundRetries(getArticle, delays) {
    clearSoundTimers();
    for (const d of delays) {
      soundTimers.push(setTimeout(() => {
        if (mode !== "theater") return;
        const article = getArticle();
        if (!article || !article.isConnected) return;
        markTheaterTarget(article);
        if (!$("video", article)) { clickPosterPlay(article); return; }
        if (soundPillWanted && watchSoundPref.muted) return;
        playWithSound(article, false);
      }, d));
    }
  }

  function clearTheaterMarks() {
    clearStage();
    $$("[data-xvt-theater-target], .xvt-theater-target").forEach((n) => {
      n.removeAttribute("data-xvt-theater-target");
      n.classList.remove("xvt-theater-target");
    });
    $$("[data-xvt-theater-cell], .xvt-theater-cell").forEach((n) => {
      n.removeAttribute("data-xvt-theater-cell");
      n.classList.remove("xvt-theater-cell");
    });
  }

  function markTheaterTarget(article) {
    if (!article || !article.isConnected) return;
    const player = findPlayer(article);
    const plan = restagePlan({
      articleConnected: true,
      hasPlayer: !!player,
      sameTarget: article.getAttribute("data-xvt-theater-target") === "1",
      samePlayer: !!(player && stagePlayer === player && player.isConnected),
      stagedAttr: !!(player && player.getAttribute("data-xvt-stage-player") === "1"),
      hasVideo: !!(player && $("video", player)),
      innerStaged: videoInnersTagged(player)
    });
    if (plan === "skip" || plan === "lookup") return;
    if (plan === "tag-inners") { tagStageInners(player); return; }
    if (plan === "mark-only") {
      stampTheaterTarget(article);
      if (stagePlayer && !article.contains(stagePlayer)) {
        stagePlayer.removeAttribute("data-xvt-stage-player");
        stagePlayer = null;
      }
      fillWatchMeta(article);
      return;
    }
    stageWithoutGap(article, player);
  }

  function documentFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function fullscreenKindOf(node) {
    if (!node || !node.getAttribute) return "";
    return fullscreenLabelKind(node.getAttribute("aria-label") || node.getAttribute("title") || "");
  }

  function fullscreenButtons(root) {
    const buttons = $$("button, [role='button']", root || document);
    let enter = null;
    let exit = null;
    for (const button of buttons) {
      const kind = fullscreenKindOf(button);
      if (kind === "exit" && !exit) exit = button;
      else if (kind === "enter" && !enter) enter = button;
    }
    return { enter, exit };
  }

  function exitFullscreenClickState(e) {
    if (!documentFullscreenElement()) return { inFullscreen: false, hitExitControl: false, hitCornerButton: false };
    const fs = documentFullscreenElement();
    const rect = fs.getBoundingClientRect();
    const inCorner = e.clientX >= rect.right - 64 && e.clientY >= rect.bottom - 56;
    const stack = document.elementsFromPoint ? document.elementsFromPoint(e.clientX, e.clientY) : [];
    let hitExit = false;
    let hitCornerButton = false;
    const seen = new Set();
    for (const el of stack) {
      const button = el.closest ? el.closest("button, [role='button']") : null;
      if (!button || seen.has(button)) continue;
      seen.add(button);
      if (fullscreenKindOf(button) === "exit") hitExit = true;
      if (inCorner) hitCornerButton = true;
    }
    const targetButton = e.target && e.target.closest ? e.target.closest("button, [role='button']") : null;
    return {
      inFullscreen: true,
      hitExitControl: hitExit,
      hitCornerButton: hitCornerButton,
      targetIsExit: !!(targetButton && fullscreenKindOf(targetButton) === "exit")
    };
  }

  function leaveFullscreenFromClick(e) {
    const plan = exitFullscreenClickPlan(exitFullscreenClickState(e));
    if (!plan.exit) return false;
    if (plan.stopEvent) {
      e.preventDefault();
      e.stopPropagation();
    }
    holdFullscreenPlayback();
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) {
      const pending = exit.call(document);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    }
    return true;
  }

  let fullscreenResume = null;
  let fullscreenGuard = null;
  let fullscreenKeeper = null;

  function holdFullscreenPlayback() {
    const video = stageVideo();
    fullscreenResume = {
      wasPlaying: !!(video && !video.paused && !video.ended),
      time: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
      until: Date.now() + 1600
    };
  }

  function resumeFullscreenPlayback() {
    const hold = fullscreenResume;
    if (!hold || Date.now() > hold.until) return;
    const video = stageVideo();
    if (!video) return;
    const plan = fullscreenResumePlan({
      wasPlaying: hold.wasPlaying,
      paused: !!video.paused,
      currentTime: video.currentTime,
      savedTime: hold.time
    });
    if (!plan.play) return;
    try {
      if (plan.restoreTime) video.currentTime = hold.time;
      const pending = video.play();
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch { /* ignore */ }
  }

  function fullscreenGuardState(video) {
    if (!fullscreenGuard) return null;
    return {
      wasPlaying: fullscreenGuard.wasPlaying,
      userPaused: fullscreenGuard.userPaused,
      ended: !!(video && video.ended),
      inFullscreen: !!documentFullscreenElement(),
      msSinceChange: Date.now() - fullscreenGuard.at,
      paused: !!(video && video.paused)
    };
  }

  function bindFullscreenPauseGuard(video) {
    if (!video || video.__xvtFsGuard) return;
    video.__xvtFsGuard = true;
    video.addEventListener("pause", () => applyFullscreenGuard());
  }

  let fullscreenGuardApplying = false;

  function applyFullscreenGuard() {
    if (fullscreenGuardApplying) return;
    const video = stageVideo();
    bindFullscreenPauseGuard(video);
    const plan = fullscreenPauseGuardPlan(fullscreenGuardState(video));
    if (!plan.play || !video) return;
    fullscreenGuardApplying = true;
    const done = () => { fullscreenGuardApplying = false; };
    try {
      const pending = video.play();
      if (pending && typeof pending.finally === "function") pending.finally(done);
      else done();
    } catch { done(); }
  }

  function ensureFullscreenKeeper() {
    if (fullscreenKeeper) return;
    fullscreenKeeper = setInterval(() => {
      const video = stageVideo();
      const state = fullscreenGuardState(video);
      if (!state || (!state.inFullscreen && state.msSinceChange >= 1600)) {
        clearInterval(fullscreenKeeper);
        fullscreenKeeper = null;
        fullscreenGuard = null;
        return;
      }
      applyFullscreenGuard();
    }, 250);
  }

  function onFullscreenChange() {
    const video = stageVideo();
    const prev = fullscreenGuard;
    const heldPlaying = !!(fullscreenResume && Date.now() <= fullscreenResume.until && fullscreenResume.wasPlaying);
    const livePlaying = !!(video && !video.paused && !video.ended);
    fullscreenGuard = {
      wasPlaying: prev && prev.userPaused ? prev.wasPlaying : (heldPlaying || livePlaying || !!(prev && prev.wasPlaying)),
      userPaused: !!(prev && prev.userPaused),
      at: Date.now()
    };
    bindFullscreenPauseGuard(video);
    bindWatchSoundVideo(video);
    resumeFullscreenPlayback();
    applyFullscreenGuard();
    ensureFullscreenKeeper();
    syncWatchMetaFullscreen();
    syncWatchChromeFullscreen();
    syncSoundPillFullscreen();
    if (documentFullscreenElement()) revealFullscreenChrome();
    else hideFullscreenChrome(true);
    const article = currentTheaterArticle();
    if (article && video) applyWatchSoundPreference(article, video);
  }

  function documentFullscreenHost() {
    const fs = documentFullscreenElement();
    if (!fs || fs === document.documentElement || fs === document.body) return null;
    if (String(fs.tagName || "").toUpperCase() === "VIDEO") return null;
    return fs;
  }

  function syncWatchMetaFullscreen() {
    if (!watchMeta) return;
    const host = mode === "theater" ? documentFullscreenHost() : null;
    if (host) {
      if (watchMeta.parentNode !== host) host.appendChild(watchMeta);
      watchMeta.classList.add("xvt-in-fullscreen");
      return;
    }
    if (watchMeta.parentNode !== document.documentElement) document.documentElement.appendChild(watchMeta);
    watchMeta.classList.remove("xvt-in-fullscreen");
  }

  function noteFullscreenGesture(e) {
    const node = e.target && e.target.closest ? e.target.closest("button, [role='button'], video") : null;
    if (!node) return;
    const fullscreenControl = node.tagName !== "VIDEO" && !!fullscreenKindOf(node);
    if (fullscreenControl || (!documentFullscreenElement() && node.tagName === "VIDEO")) holdFullscreenPlayback();
    if (!fullscreenGuard || !documentFullscreenElement() || fullscreenControl) return;
    const label = (node.getAttribute && (node.getAttribute("aria-label") || node.getAttribute("title"))) || "";
    if (node.tagName === "VIDEO" || String(label).toLowerCase().includes("pause")) fullscreenGuard.userPaused = true;
    else if (isPlayLabel(label)) fullscreenGuard.userPaused = false;
  }

  function refreshTheaterTarget() {
    if (documentFullscreenElement()) return;
    if (mode !== "theater" || !theaterId) return;
    const wanted = findArticleById(theaterId) || (currentStatusId() === theaterId ? firstTweetArticle() : null);
    if (wanted) { markTheaterTarget(wanted); return; }
    const current = $("[data-xvt-theater-target]");
    if (current && current.isConnected) {
      const link = permalinkOf(current);
      if (link && String(link.id) === String(theaterId)) markTheaterTarget(current);
    }
  }

  function fullscreenTarget(article) {
    const player = (article && findPlayer(article)) || $("[data-xvt-stage-player='1']");
    const video = (article && $("video", article)) || stageVideo();
    // The fixed stage shell is the fullscreen element only when it actually
    // holds the <video>. An empty sibling (X's aspect-ratio spacer) fullscreens
    // as a black frame.
    if (player && (!video || player.contains(video))) return player;
    let node = video ? video.parentElement : null;
    while (node && node !== document.body && node !== document.documentElement) {
      if (node.querySelector("button, [role='button']")) return node;
      node = node.parentElement;
    }
    return (video && video.parentElement) || video || null;
  }

  function requestStageFullscreen(target) {
    if (!target) return;
    const request = target.requestFullscreen || target.webkitRequestFullscreen;
    if (!request) return;
    const pending = request.call(target);
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  }

  function exitStageFullscreen() {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit && documentFullscreenElement()) {
      const pending = exit.call(document);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    }
    const android = window.XvtAndroid;
    if (android && typeof android.exitFullscreen === "function") {
      try { android.exitFullscreen(); } catch { /* ignore */ }
    }
  }

  function leaveWatchFullscreen() {
    holdFullscreenPlayback();
    exitStageFullscreen();
    hideFullscreenChrome(true);
  }

  function fullscreenChromeNodes() {
    return [theaterBar, watchControls, watchMeta, exitFullscreenBtn].filter(Boolean);
  }

  function hideFullscreenChrome(force) {
    if (fullscreenChromeTimer) {
      clearTimeout(fullscreenChromeTimer);
      fullscreenChromeTimer = null;
    }
    if (!force && !documentFullscreenElement()) return;
    document.documentElement.classList.remove("xvt-fullscreen-chrome");
  }

  function revealFullscreenChrome() {
    if (mode !== "theater") return;
    if (!documentFullscreenElement() && !(window.XvtAndroid && window.XvtAndroid.fullscreenActive && window.XvtAndroid.fullscreenActive())) return;
    document.documentElement.classList.add("xvt-fullscreen-chrome");
    if (fullscreenChromeTimer) clearTimeout(fullscreenChromeTimer);
    fullscreenChromeTimer = setTimeout(() => hideFullscreenChrome(false), 4000);
  }

  function syncWatchChromeFullscreen() {
    const host = mode === "theater" ? (documentFullscreenHost() || (documentFullscreenElement() && documentFullscreenElement().tagName !== "VIDEO" ? documentFullscreenElement() : null)) : null;
    for (const node of fullscreenChromeNodes()) {
      if (!node) continue;
      if (host) {
        if (node.parentNode !== host) host.appendChild(node);
        node.classList.add("xvt-in-fullscreen");
      } else {
        if (node.parentNode !== document.documentElement) document.documentElement.appendChild(node);
        node.classList.remove("xvt-in-fullscreen");
      }
    }
    if (exitFullscreenBtn) exitFullscreenBtn.hidden = !(mode === "theater" && (!!documentFullscreenElement() || !!(window.XvtAndroid && window.XvtAndroid.fullscreenActive && window.XvtAndroid.fullscreenActive())));
    const on = !!documentFullscreenElement();
    const label = on ? "Exit fullscreen" : "Fullscreen";
    const fullBtn = theaterBar && theaterBar.querySelector(".xvt-full-btn");
    if (fullBtn) {
      fullBtn.textContent = label;
      fullBtn.setAttribute("aria-label", label);
    }
    if (watchFullCtrl) {
      watchFullCtrl.textContent = label;
      watchFullCtrl.setAttribute("aria-label", label);
      watchFullCtrl.title = label;
    }
  }

  function toggleTheaterFullscreen() {
    try {
      const article = currentTheaterArticle();
      const video = article ? $("video", article) : stageVideo();
      const wasPlaying = !!(video && !video.paused && !video.ended);
      const plan = fullscreenControlPlan({ inFullscreen: !!documentFullscreenElement(), wasPlaying });
      holdFullscreenPlayback();
      if (plan.action === "exit-api") { exitStageFullscreen(); return; }
      if (plan.action === "enter-api") requestStageFullscreen(fullscreenTarget(article));
    } catch { /* ignore */ }
  }

  function closeCreatorStudio() {
    studioOpen = false;
    studioToken++;
    if (studioRoot) studioRoot.hidden = true;
  }

  function studioMetric(label, text) {
    return el("div", { class: "xvt-studio-stat" }, [
      el("span", { class: "xvt-studio-stat-value", text: text }),
      el("span", { class: "xvt-studio-stat-label", text: label })
    ]);
  }

  function studioDeleteButton(video) {
    const btn = el("button", {
      class: "xvt-studio-trash", type: "button",
      title: "Delete video", "aria-label": "Delete video"
    }, [svg(["M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"])]);
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    btn.addEventListener("click", (e) => { stop(e); confirmDeleteStudio(video); });
    btn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") stop(e); });
    return btn;
  }

  function confirmDeleteStudio(video) {
    if (!studioRoot || !studioCanDelete(video, studioHandle)) return;
    const existing = studioRoot.querySelector(".xvt-studio-confirm-backdrop");
    if (existing) existing.remove();
    const cancel = el("button", { class: "xvt-btn", type: "button", text: "Cancel" });
    const ok = el("button", { class: "xvt-btn xvt-studio-delete-confirm", type: "button", text: "Delete" });
    const dialog = el("div", {
      class: "xvt-studio-confirm", role: "dialog", "aria-modal": "true",
      "aria-label": "Delete this post"
    }, [
      el("p", { text: "Delete this post? This removes it from X permanently." }),
      el("div", { class: "xvt-studio-confirm-actions" }, [cancel, ok])
    ]);
    const backdrop = el("div", { class: "xvt-studio-confirm-backdrop" }, [dialog]);
    const close = () => backdrop.remove();
    cancel.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    ok.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
      deleteStudioVideo(video);
    });
    backdrop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    });
    studioRoot.append(backdrop);
    cancel.focus();
  }

  async function deleteStudioVideo(video) {
    if (!studioCanDelete(video, studioHandle)) return;
    const plan = deleteTweetPlan(video.id);
    let res = null;
    try { res = await gql(plan.operation, plan.variables, plan.method); }
    catch { res = { httpStatus: 0, body: null }; }
    const result = deleteTweetResult(res);
    if (!result.ok) {
      studioDeleteError = result.error || "Could not delete that post.";
      renderCreatorStudio();
      return;
    }
    studioDeleteError = "";
    studioVideos = studioWithoutVideo(studioVideos, video.id);
    renderCreatorStudio();
  }

  function studioCard(video, featured) {
    const thumb = el("img", {
      class: "xvt-studio-thumb", alt: "", referrerpolicy: "no-referrer"
    });
    if (video.poster) thumb.src = video.poster;
    const stats = [
      ["Views", video.views],
      ["Likes", video.likes],
      ["Reposts", video.reposts],
      ["Replies", video.replies],
      ["Quotes", video.quotes],
      ["Bookmarks", video.bookmarks]
    ].map((pair) => el("span", { text: pair[0] + " " + formatStudioCount(pair[1]) }));
    const link = el("a", {
      class: "xvt-studio-link", href: video.url, target: "_blank", rel: "noopener noreferrer", text: "Open post"
    });
    link.addEventListener("click", (e) => e.stopPropagation());
    const card = el("article", {
      class: "xvt-studio-card" + (featured ? " xvt-studio-card-top" : ""),
      role: "button", tabindex: "0"
    }, [
      el("div", { class: "xvt-studio-thumb-wrap" }, [
        thumb,
        video.duration ? el("span", { class: "xvt-studio-duration", text: video.duration }) : null
      ]),
      el("div", { class: "xvt-studio-card-body" }, [
        el("p", { class: "xvt-studio-snippet", text: video.text || "Video" }),
        el("p", { class: "xvt-studio-date", text: video.date || "" }),
        el("div", { class: "xvt-studio-metrics" }, stats),
        el("p", { class: "xvt-studio-rate", text: "Engagement " + formatStudioRate(video.engagementRate) }),
        el("div", { class: "xvt-studio-actions" }, [
          link,
          studioDownloadButton(video),
          studioCanDelete(video, studioHandle) ? studioDeleteButton(video) : null
        ])
      ])
    ]);
    const play = () => {
      closeCreatorStudio();
      openTheater({
        id: video.id,
        url: video.url,
        handle: video.handle,
        name: video.name,
        caption: video.text,
        poster: video.poster,
        avatar: video.avatar,
        duration: video.duration
      });
    };
    card.addEventListener("click", play);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); play(); }
    });
    return card;
  }

  function showDownloadToast(message, sticky) {
    showBookmarkToast(message);
    if (sticky && bookmarkToastTimer) {
      clearTimeout(bookmarkToastTimer);
      bookmarkToastTimer = null;
    }
  }

  function saveMp4Anchor(blob, filename) {
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1500);
  }

  async function saveMp4Blob(url, filename, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("download failed");
    const total = Number(res.headers.get("content-length")) || 0;
    if (!res.body || typeof res.body.getReader !== "function") {
      saveMp4Anchor(await res.blob(), filename);
      return;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      received += step.value.length;
      if (total && onProgress) onProgress(Math.min(99, Math.round((received / total) * 100)));
    }
    saveMp4Anchor(new Blob(chunks, { type: "video/mp4" }), filename);
  }

  let studioDownloadBusy = false;

  async function downloadStudioVideo(video, button) {
    const plan = studioDownloadPlan(video);
    if (!plan.ok) {
      showBookmarkToast(plan.error);
      return;
    }
    if (studioDownloadBusy) return;
    studioDownloadBusy = true;
    if (button) button.disabled = true;
    const progress = (pct) => showDownloadToast("Downloading " + pct + "%", true);
    try {
      showDownloadToast("Downloading…", true);
      const desktop = window.xvtDesktop;
      if (desktop && typeof desktop.saveVideo === "function") {
        const stop = typeof desktop.onDownloadProgress === "function"
          ? desktop.onDownloadProgress((data) => {
            if (data && typeof data.percent === "number") progress(data.percent);
          })
          : null;
        let result = null;
        try {
          result = await desktop.saveVideo({ url: plan.url, filename: plan.filename });
        } finally {
          if (typeof stop === "function") stop();
        }
        if (result && result.cancelled) return;
        if (!result || result.ok !== true) {
          showBookmarkToast((result && result.error) || "Could not download this video.");
          return;
        }
        showBookmarkToast("Saved " + plan.filename);
        return;
      }
      const android = window.XvtAndroid;
      if (android && typeof android.saveVideo === "function") {
        const outcome = String(android.saveVideo(plan.url, plan.filename) || "");
        if (!/^\d+$/.test(outcome)) {
          showBookmarkToast("Could not save this video to Downloads.");
          return;
        }
        showBookmarkToast("Saving " + plan.filename + " to Downloads");
        return;
      }
      await saveMp4Blob(plan.url, plan.filename, progress);
      showBookmarkToast("Saved " + plan.filename);
    } catch {
      showBookmarkToast("Could not download this video.");
    } finally {
      studioDownloadBusy = false;
      if (button) button.disabled = false;
    }
  }

  function studioDownloadButton(video) {
    const button = el("button", {
      class: "xvt-studio-download", type: "button", text: "Download",
      title: "Download the highest quality MP4", "aria-label": "Download this video"
    });
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      downloadStudioVideo(video, button);
    });
    return button;
  }

  function renderCreatorStudio() {
    if (!studioBody) return;
    studioBody.replaceChildren();
    if (studioStatus === "loading") {
      studioBody.append(el("p", { class: "xvt-studio-note", text: "Loading your videos..." }));
      return;
    }
    if (studioStatus === "need-handle") {
      const ask = el("button", { class: "xvt-btn xvt-btn-primary", type: "button", text: "Enter @handle" });
      ask.addEventListener("click", () => {
        applyStudioHandlePrompt(window.prompt("Enter your X @handle:", studioHandle || ""));
      });
      studioBody.append(
        el("p", { class: "xvt-studio-note", text: "Sign in on X so Video Tube can read your handle, or enter it." }),
        el("div", { class: "xvt-studio-error-actions" }, [ask, studioAutoDetectHandleButton()])
      );
      return;
    }
    if (studioStatus === "error") {
      const retry = el("button", { class: "xvt-btn", type: "button", text: "Try again" });
      retry.addEventListener("click", () => loadCreatorStudio());
      studioBody.append(
        el("p", { class: "xvt-studio-note", text: studioError || "Could not load your videos." }),
        el("div", { class: "xvt-studio-error-actions" }, [retry, studioChangeHandleButton(), studioAutoDetectHandleButton()])
      );
      return;
    }
    const handleLine = el("p", { class: "xvt-studio-handle", text: studioName ? studioName + " @" + studioHandle : "@" + studioHandle });
    const tabs = el("div", { class: "xvt-studio-tabs", role: "tablist", "aria-label": "Creator Studio" }, [
      studioTabButton("content", "Content"),
      studioTabButton("analytics", "Analytics")
    ]);
    const handleActions = [handleLine, studioChangeHandleButton()];
    if (studioHandleOverrideActive() || studioHandleForced) handleActions.push(studioAutoDetectHandleButton());
    studioBody.append(
      el("div", { class: "xvt-studio-handle-row" }, handleActions),
      tabs
    );
    if (studioTab === "analytics") studioBody.append(renderStudioAnalytics());
    else studioBody.append(renderStudioContent());
  }

  function studioChangeHandleButton() {
    const btn = el("button", {
      class: "xvt-btn xvt-studio-change-handle",
      type: "button",
      text: "Change @handle",
      "aria-label": "Change @handle"
    });
    btn.addEventListener("click", () => {
      applyStudioHandlePrompt(window.prompt("Enter your X @handle:", studioHandle || ""));
    });
    return btn;
  }

  function studioAutoDetectHandleButton() {
    const btn = el("button", {
      class: "xvt-btn xvt-studio-auto-handle",
      type: "button",
      text: "Auto-detect",
      "aria-label": "Auto-detect signed-in @handle"
    });
    btn.addEventListener("click", () => resetStudioHandleToAutoDetect());
    return btn;
  }

  function resetStudioHandleToAutoDetect() {
    studioHandleOverrideClear();
    studioHandle = "";
    studioName = "";
    loadCreatorStudio();
  }

  function applyStudioHandlePrompt(entered) {
    const plan = studioHandleChangePlan(entered);
    if (plan.action === "cancel" || plan.action === "invalid") return;
    if (plan.action === "clear") {
      resetStudioHandleToAutoDetect();
      return;
    }
    studioHandleOverrideWrite(plan.handle);
    loadCreatorStudio(plan.handle);
  }

  function studioTabButton(id, label) {
    const on = studioTab === id;
    const btn = el("button", {
      class: "xvt-studio-tab" + (on ? " xvt-studio-tab-on" : ""),
      type: "button",
      role: "tab",
      "aria-selected": on ? "true" : "false",
      text: label
    });
    btn.addEventListener("click", () => {
      if (studioTab === id) return;
      studioTab = id;
      prefTouched.xvtStudioTab = true;
      persistUserPref(LS_STUDIO_TAB, id);
      renderCreatorStudio();
    });
    return btn;
  }

  function renderStudioContent() {
    if (!studioVideos.length) {
      return el("p", { class: "xvt-studio-note", text: "No videos on this account yet." });
    }
    const sorted = studioSort(studioVideos, studioSortKey);
    const plan = studioPagePlan(sorted.length, studioPage, studioPageSize);
    studioPage = plan.page;
    const pageItems = sorted.slice(plan.startIndex, plan.endIndex);
    const sort = el("select", { class: "xvt-studio-sort", "aria-label": "Sort videos" }, [
      el("option", { value: "date", text: "Date" }),
      el("option", { value: "views", text: "Views" }),
      el("option", { value: "likes", text: "Likes" }),
      el("option", { value: "engagement", text: "Engagement" })
    ]);
    sort.value = studioSortKey;
    sort.addEventListener("change", () => {
      studioSortKey = sort.value;
      studioPage = 1;
      renderCreatorStudio();
    });
    const rows = el("select", { class: "xvt-studio-sort", "aria-label": "Rows per page" }, [
      el("option", { value: "10", text: "10" }),
      el("option", { value: "30", text: "30" }),
      el("option", { value: "50", text: "50" })
    ]);
    rows.value = String(plan.pageSize);
    rows.addEventListener("change", () => {
      studioPageSize = studioRowsPlan(rows.value);
      studioPage = 1;
      prefTouched.xvtStudioPageSize = true;
      persistUserPref(LS_STUDIO_PAGE_SIZE, studioPageSize);
      renderCreatorStudio();
    });
    const prev = el("button", {
      class: "xvt-studio-page-btn", type: "button", text: "‹",
      "aria-label": "Previous page", title: "Previous page"
    });
    const next = el("button", {
      class: "xvt-studio-page-btn", type: "button", text: "›",
      "aria-label": "Next page", title: "Next page"
    });
    prev.disabled = !plan.hasPrev;
    next.disabled = !plan.hasNext;
    prev.addEventListener("click", () => { if (plan.hasPrev) { studioPage -= 1; renderCreatorStudio(); } });
    next.addEventListener("click", () => { if (plan.hasNext) { studioPage += 1; renderCreatorStudio(); } });
    return el("div", { class: "xvt-studio-panel" }, [
      studioDeleteError ? el("p", { class: "xvt-studio-error", text: studioDeleteError }) : null,
      el("div", { class: "xvt-studio-sort-row" }, [
        el("span", { text: "Sort" }),
        sort,
        el("span", { text: "Rows" }),
        rows,
        prev,
        el("span", { class: "xvt-studio-page-label", text: plan.label }),
        next
      ]),
      el("div", { class: "xvt-studio-cards" }, pageItems.map((video) => studioCard(video, false)))
    ]);
  }

  function renderStudioAnalytics() {
    const summary = studioSummary(studioVideos, studioFollowers);
    const tiles = el("div", { class: "xvt-studio-tiles" }, [
      studioMetric("Total video views", formatStudioCount(summary.views)),
      studioMetric("Average views", formatStudioCount(summary.averageViews == null ? null : Math.round(summary.averageViews))),
      studioMetric("Engagement rate", formatStudioRate(summary.engagementRate)),
      studioMetric("Followers", formatStudioCount(summary.followers))
    ]);
    const chartPlan = studioChartPlan(studioVideos, 24);
    let chart;
    if (chartPlan.empty) {
      chart = el("p", { class: "xvt-studio-note", text: "Not available" });
    } else {
      chart = el("div", { class: "xvt-studio-chart", "aria-label": "Views over time by post date" }, chartPlan.bars.map((barPlan) => {
        const bar = el("div", { class: "xvt-studio-bar", title: barPlan.title });
        bar.style.height = barPlan.height + "%";
        return el("div", { class: "xvt-studio-bar-col" }, [
          el("div", { class: "xvt-studio-bar-track" }, [bar]),
          el("span", { class: "xvt-studio-bar-label", text: barPlan.label })
        ]);
      }));
    }
    const top = studioTopVideos(studioVideos, 5);
    const topList = top.length
      ? el("ol", { class: "xvt-studio-top" }, top.map((video, index) => {
          const row = el("li", {}, [
            el("button", { class: "xvt-studio-top-btn", type: "button", text: (index + 1) + ". " + (video.text || "Video") }),
            el("span", { text: studioCountNoun(video.views, "view") })
          ]);
          row.querySelector("button").addEventListener("click", () => {
            closeCreatorStudio();
            openTheater({
              id: video.id, url: video.url, handle: video.handle, name: video.name,
              caption: video.text, poster: video.poster, avatar: video.avatar, duration: video.duration
            });
          });
          return row;
        }))
      : el("p", { class: "xvt-studio-note", text: "Not available" });
    const breakdown = studioBreakdown(studioVideos);
    const names = [
      ["likes", "Likes"],
      ["reposts", "Reposts"],
      ["replies", "Replies"],
      ["quotes", "Quotes"],
      ["bookmarks", "Bookmarks"]
    ];
    const breakdownRows = el("div", { class: "xvt-studio-break" }, names.map((pair) => el("div", { class: "xvt-studio-break-row" }, [
      el("span", { text: pair[1] }),
      el("span", { text: formatStudioCount(breakdown.totals[pair[0]]) }),
      el("span", { text: formatStudioRate(breakdown.shares[pair[0]]) })
    ])));
    const timing = studioBestTime(studioVideos, new Date().getTimezoneOffset());
    return el("div", { class: "xvt-studio-panel", "aria-label": "Stats" }, [
      tiles,
      el("h3", { class: "xvt-studio-heading", text: "Views over time" }),
      el("p", { class: "xvt-studio-note", text: "Video views by post date, oldest to newest." }),
      chart,
      el("h3", { class: "xvt-studio-heading", text: "Top 5 videos" }),
      topList,
      el("h3", { class: "xvt-studio-heading", text: "Engagement breakdown" }),
      el("p", { class: "xvt-studio-note", text: "Share is each total divided by likes, reposts, replies, quotes, and bookmarks." }),
      breakdownRows,
      el("h3", { class: "xvt-studio-heading", text: "Best posting time" }),
      el("p", { class: "xvt-studio-note", text: timing.enough ? "Best day: " + timing.day + ". Best hour: " + timing.hour + " local time." : "Not available" }),
      el("section", { class: "xvt-studio-cover", "aria-label": "Cover click-through" }, [
        el("h3", { class: "xvt-studio-heading", text: "Cover click-through" }),
        el("p", { class: "xvt-studio-note", text: "Coming with custom covers" })
      ]),
      renderStudioComments()
    ]);
  }

  function buildCreatorStudio() {
    const back = el("button", {
      class: "xvt-btn", type: "button", text: "Back", "aria-label": "Back to Video Tube"
    });
    back.addEventListener("click", () => closeCreatorStudio());
    studioBody = el("div", { class: "xvt-studio-body" });
    studioRoot = el("div", { id: "xvt-studio", hidden: "", role: "dialog", "aria-label": "Creator Studio" }, [
      el("div", { class: "xvt-studio-head" }, [
        back,
        el("h2", { class: "xvt-studio-title", text: "Creator Studio" }),
        el("span", { class: "xvt-studio-preview", text: "Preview" })
      ]),
      studioBody
    ]);
  }

  async function loadCreatorStudio(overrideHandle) {
    const token = ++studioToken;
    studioPage = 1;
    studioStatus = "loading";
    studioError = "";
    studioDeleteError = "";
    studioVideos = [];
    studioOwnPosts = [];
    studioUserId = "";
    renderCreatorStudio();
    if (arguments.length > 0) {
      const next = studioHandleNormalize(overrideHandle);
      if (next && studioHandleValid(next)) studioHandleOverrideWrite(next);
      else studioHandleOverrideClear();
    }
    let handle = "";
    if (studioHandleForced && studioHandleValid(studioHandleForced)) handle = studioHandleForced;
    else if (studioHandleOverrideActive()) handle = studioHandleForLoad(storedMyHandle(), "");
    if (!handle) {
      try { handle = await resolveMyHandle(); } catch { handle = detectMyHandle(); }
    }
    if (token !== studioToken) return;
    handle = studioHandleForLoad(studioHandleForced, handle);
    if (!handle) {
      studioHandle = "";
      studioName = "";
      studioStatus = "need-handle";
      renderCreatorStudio();
      return;
    }
    studioHandle = handle;
    try { discoverXFolderOps(); } catch { /* ignore */ }
    try { await discoverXOpsFromBundles(); } catch { /* ignore */ }
    let profileRes = null;
    try {
      profileRes = await gql("UserByScreenName", { screen_name: handle, withSafetyModeUserFields: true }, "GET");
    } catch { profileRes = null; }
    if (token !== studioToken) return;
    const profile = studioProfileFromBody(profileRes && profileRes.body);
    if (!profile.userId) {
      studioStatus = "error";
      studioError = "X did not return this account.";
      renderCreatorStudio();
      return;
    }
    studioHandle = profile.handle || handle;
    studioUserId = profile.userId || "";
    studioName = profile.name || "";
    studioFollowers = profile.followers;
    const videos = [];
    const seen = new Set();
    const takeVideos = (list) => {
      for (const video of list || []) {
        if (!video || seen.has(video.id)) continue;
        if (!studioVideoMatchesHandle(video, studioHandle)) continue;
        seen.add(video.id);
        videos.push(video);
      }
    };
    let lastStatus = 0;
    for (const op of studioTimelineOps()) {
      if (token !== studioToken) return;
      let cursor = "";
      let opVideos = 0;
      let opFailed = false;
      for (let page = 0; page < 8; page++) {
        if (token !== studioToken) return;
        const variables = op === "SearchTimeline" ? {
          rawQuery: "from:" + studioHandle + " filter:native_video",
          count: 20,
          querySource: "typed_query",
          product: "Latest"
        } : {
          userId: profile.userId,
          count: 20,
          includePromotedContent: false,
          withClientEventToken: false,
          withBirdwatchNotes: false,
          withVoice: true,
          withV2Timeline: true
        };
        if (cursor) variables.cursor = cursor;
        let res = null;
        try { res = await gqlTimeline(op, variables); } catch { res = null; }
        lastStatus = res && res.httpStatus || 0;
        const batch = studioVideosFromTimeline(res && res.body, studioHandle);
        if (!res || lastStatus >= 400 || lastStatus === 0) {
          opFailed = page === 0;
          break;
        }
        takeVideos(batch);
        opVideos += batch.length;
        const next = nextBookmarkCursor(res.body);
        if (!next || next === cursor) break;
        cursor = next;
      }
      if (opVideos > 0) break;
      if (!studioTimelineShouldFallback({ httpStatus: lastStatus, videoCount: opVideos }) && !opFailed) break;
    }
    if (!videos.length) {
      try { scan(); } catch { /* keep going with whatever the page already collected */ }
      for (const item of items.values()) takeVideos([studioVideoFromHarvestItem(item, studioHandle)]);
    }
    if (token !== studioToken) return;
    studioVideos = studioVideosForHandle(videos, studioHandle);
    if (videos.length) studioStatus = "ready";
    else if (lastStatus >= 400 || lastStatus === 0) {
      studioStatus = "error";
      studioError = "Could not load posts from X.";
    } else studioStatus = "empty";
    renderCreatorStudio();
    await loadStudioComments(token);
  }

  async function fetchStudioMentionsJson() {
    const plan = statsCommentMentionsRequest();
    const urls = [
      "https://x.com" + plan.path + "?" + plan.query,
      "https://api.x.com/2/notifications/mentions.json?" + plan.query
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          credentials: "include",
          headers: xAccountHeaders()
        });
        if (!res.ok) continue;
        try { return await res.json(); } catch { return null; }
      } catch { /* try the other host */ }
    }
    return null;
  }

  async function loadStudioComments(token) {
    const handle = studioHandleNormalize(studioHandle);
    const plans = statsCommentSearchPlans(handle);
    if (!plans.length) return;
    studioCommentsLoading = true;
    refreshStudioComments();
    try { await discoverXOpsFromBundles(); } catch { /* keep fallback query ids */ }
    const incoming = [];
    const posts = [];
    const ownParents = () => studioVideos.concat(posts);
    const takeComments = (body) => {
      for (const row of statsCommentsFromTimeline(body, handle, ownParents())) incoming.push(row);
    };
    const takeMentions = (body) => {
      for (const row of statsCommentsFromMentions(body, handle, ownParents())) incoming.push(row);
    };
    const takePosts = (body) => {
      for (const post of studioPostsFromTimeline(body, handle)) posts.push(post);
    };
    const userId = String(studioUserId || "").trim();
    const timelineVars = {
      count: 20,
      includePromotedContent: false,
      withClientEventToken: false,
      withBirdwatchNotes: false,
      withVoice: true,
      withV2Timeline: true
    };
    if (/^\d{1,30}$/.test(userId)) {
      for (const op of ["UserOriginalsTimeline", "UserTweets"]) {
        if (token !== studioToken) {
          studioCommentsLoading = false;
          return;
        }
        let timeline = null;
        try { timeline = await gqlTimeline(op, Object.assign({ userId }, timelineVars)); } catch { timeline = null; }
        if (timeline && timeline.httpStatus >= 200 && timeline.httpStatus < 300) takePosts(timeline.body);
      }
    }
    if (token !== studioToken) {
      studioCommentsLoading = false;
      return;
    }
    let originals = null;
    try {
      originals = await gqlTimeline("UserOriginalsTimeline", Object.assign({ screenName: handle }, timelineVars));
    } catch { originals = null; }
    if (originals && originals.httpStatus >= 200 && originals.httpStatus < 300) takePosts(originals.body);
    studioOwnPosts = posts.slice();
    const signedIn = detectMyHandle() || storedMyHandle() || "";
    if (statsCommentIsSignedInHandle(handle, signedIn)) {
      const mentions = await fetchStudioMentionsJson();
      if (token !== studioToken) {
        studioCommentsLoading = false;
        return;
      }
      if (mentions) takeMentions(mentions);
      let notices = null;
      try { notices = await gqlTimeline("NotificationsTimeline", statsCommentNotificationsPlan()); } catch { notices = null; }
      if (token !== studioToken) {
        studioCommentsLoading = false;
        return;
      }
      if (notices && notices.httpStatus >= 200 && notices.httpStatus < 300) takeMentions(notices.body);
    }
    for (const plan of plans) {
      if (token !== studioToken) {
        studioCommentsLoading = false;
        return;
      }
      for (const op of ["SearchByRawQuery"]) {
        let search = null;
        try { search = await gqlTimeline(op, plan); } catch { search = null; }
        if (search && search.httpStatus >= 200 && search.httpStatus < 300) takeComments(search.body);
      }
    }
    const replied = statsCommentPostsWithReplies(posts, 8);
    for (const video of studioVideos) {
      if (video && Number(video.replies) > 0 && !replied.some((post) => post.id === video.id)) {
        replied.push({ id: video.id, replies: video.replies });
      }
    }
    for (const post of replied.slice(0, 8)) {
      if (token !== studioToken) {
        studioCommentsLoading = false;
        return;
      }
      drainGraphqlCaptures();
      for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
        if (readFocalFromTweetDetail(capturedTweetBodies[i], post.id)) takeComments(capturedTweetBodies[i]);
      }
      if (!incoming.length) {
        const convPlan = statsCommentConversationPlan(post.id);
        if (!convPlan) continue;
        for (const op of ["SearchByRawQuery"]) {
          let conv = null;
          try { conv = await gqlTimeline(op, convPlan); } catch { conv = null; }
          if (conv && conv.httpStatus >= 200 && conv.httpStatus < 300) takeComments(conv.body);
        }
      }
    }
    if (token !== studioToken) {
      studioCommentsLoading = false;
      return;
    }
    if (incoming.length) {
      const merged = statsCommentsMergeFetched(statsComments, incoming, handle, ownParents());
      statsComments = mergeStatsComments([], merged);
      statsCommentsSig = statsComments.map((row) => row.id + ":" + (row.likes || "") + ":" + (row.text || "")).join(",");
      persistStatsComments();
    }
    studioCommentsLoading = false;
    refreshStudioComments();
  }

  function openCreatorStudio() {
    closeAppMenu();
    if (!studioRoot) return;
    studioOpen = true;
    studioRoot.hidden = false;
    loadCreatorStudio();
  }

  function openTheater(item) {
    if (item && (item.live || item.broadcastBadge === "LIVE")) {
      window.open(openOnXUrl(item.url || ("https://x.com/i/status/" + item.id)), "xvt-open-on-x");
      return;
    }
    if (item && item.id && !items.has(item.id)) items.set(item.id, item);
    stopHarvest();
    buildQueueFromGrid(item.id);
    theaterId = item.id;
    const article = findArticleById(item.id);
    if (article) {
      theaterFrom = null;
      const live = enterTheaterHere(article);
      if (!live) {
        // Scrolling the post into view recycled it. Open the permalink instead
        // of staging a detached node, which reloads forever.
        openWatchPermalink(item.url, { id: item.id, queueHop: false });
        return;
      }
      // Same user gesture: apply remembered sound + play synchronously.
      soundPillWanted = false;
      beginWatchSoundSettle();
      playWithSound(live, true);
      scheduleSoundRetries(() => currentTheaterArticle(), [250, 700, 1500]);
      return;
    }
    // The post was recycled out of X's virtualized DOM: open its permalink.
    openWatchPermalink(item.url, { id: item.id, queueHop: false });
  }

  function enterTheaterHere(article) {
    const live = revealTheaterArticle(article);
    if (!live || !live.isConnected) return null;
    mode = "theater";
    resetComments();
    lastPosterClick = 0;
    applyVisibility();
    markTheaterTarget(live);
    const item = items.get(theaterId);
    if (theaterOpenLink) bindOpenOnXLink(theaterOpenLink, item ? item.url : location.href);
    // Sound is started synchronously by openTheater (user gesture).
    return live;
  }

  function enterTheaterFromPermalink(pending) {
    stopHarvest();
    resetComments();
    theaterId = pending.id;
    restoreQueue(pending.id);
    loadWatchSoundPref();
    if (ssGet(SS_COMMENTS)) {
      ssDel(SS_COMMENTS);
      // Open the drawer once the status page is showing this post.
      setTimeout(() => { if (mode === "theater") openComments(); }, 1200);
    }
    theaterFrom = gridReturnUrl(pending.from);
    mode = "theater";
    lastPosterClick = 0;
    if (theaterOpenLink) bindOpenOnXLink(theaterOpenLink, pending.url || location.href);
    applyVisibility();
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      const article = findArticleById(theaterId) || firstTweetArticle();
      if (article) {
        clearInterval(timer);
        if (noteIfUnavailable(article, tries)) return;
        // Wait for the player itself, then enter the watch stage and play.
        waitForPlayerThenPlay(article, 0);
      } else if (noteIfUnavailable(null, tries)) {
        clearInterval(timer);
      } else if (tries > 30) {
        clearInterval(timer);
      }
    }, 300);
  }

  function waitForPlayerThenPlay(article, tries) {
    if (mode !== "theater") return;
    const a = (article && article.isConnected) ? article : currentTheaterArticle();
    if (!a) {
      if (noteIfUnavailable(null, tries)) return;
      if (tries <= 40) setTimeout(() => waitForPlayerThenPlay(article, tries + 1), 250);
      return;
    }
    if (noteIfUnavailable(a, tries)) return;
    // Stage the poster immediately so X keeps the post intersecting, then
    // click Play if <video> has not mounted yet.
    markTheaterTarget(a);
    const video = $("video", a);
    if (video) {
      soundPillWanted = false;
      beginWatchSoundSettle();
      playWithSound(a, false);
      scheduleSoundRetries(() => currentTheaterArticle(), [250, 700, 1500, 3000]);
      resumePlayback(takeResumeState(theaterId));
      return;
    }
    if (tries > 40) return;
    clickPosterPlay(a);
    setTimeout(() => waitForPlayerThenPlay(article, tries + 1), 250);
  }

  function saveGridForReturn() {
    ssSet(SS_RESTORE, { path: null, items: Array.from(items.values()) });
  }

  function leaveTheaterUI() {
    mode = "grid";
    cancelUpNext();
    closeComments();
    resetComments();
    clearSoundTimers();
    // Pause X's video so sound doesn't keep playing behind the grid.
    try {
      const v = stagePlayer ? $("video", stagePlayer) : null;
      if (v && !v.paused) v.pause();
    } catch { /* ignore */ }
    soundPillWanted = false;
    watchSoundAutoplayBlocked = false;
    if (watchSoundKeeper) { clearInterval(watchSoundKeeper); watchSoundKeeper = null; }
    theaterId = null;
    hideWatchFullLinkButton();
    syncWatchMetaFullscreen();
    clearTheaterMarks();
    ssDel(SS_RETURN);
    ssDel(SS_PENDING);
  }

  function exitTheater() {
    const from = theaterFrom;
    const onPermalink = !!currentStatusId();
    let referrerSameHost = false;
    try { referrerSameHost = !!(document.referrer && document.referrer.includes(location.hostname)); } catch { /* ignore */ }
    const plan = exitTheaterPlan({
      onPermalink,
      from,
      historyLength: history.length,
      referrerSameHost
    });
    leaveTheaterUI();
    theaterFrom = null;
    if (libraryReturn) {
      libraryReturn = false;
      applyVisibility();
      openLibrary();
      return;
    }
    if (plan.method === "replace" || plan.method === "assign") {
      // Load the saved feed directly. history.back() would stop on the previous
      // autoplayed video, because each of those used to push its own entry.
      // replace() also drops the watch page, so the browser Back button does
      // not walk back into it. X may handle this as a full load or as an SPA
      // route change; SS_RESTORE covers both.
      const restore = ssGet(SS_RESTORE);
      if (restore) {
        let path = null;
        try { path = new URL(plan.url, location.href).pathname; } catch { path = null; }
        ssSet(SS_RESTORE, { path, items: restore.items });
      }
      if (plan.method === "replace") navigateApp(plan.url, "replace");
      else navigateApp(plan.url);
      setTimeout(() => { restoreGridIfNeeded(); applyVisibility(); }, 1200);
      return;
    }
    if (plan.method === "back") {
      if (enabled) rememberCoverNext();
      history.back();
      setTimeout(() => { restoreGridIfNeeded(); applyVisibility(); }, 1200);
      return;
    }
    mode = "grid";
    if (!enabled) setEnabled(true);
    applyVisibility();
    scan();
    scheduleRender();
  }

  function restoreGridIfNeeded() {
    const restore = ssGet(SS_RESTORE);
    if (!restore) return;
    if (restore.path && restore.path !== location.pathname) return;
    if (currentStatusId()) return; // still on the permalink
    ssDel(SS_RESTORE);
    for (const it of restore.items || []) if (!items.has(it.id)) items.set(it.id, it);
    mode = "grid";
    scheduleRender();
  }

  // ---------------------------------------------------------------- harvesting
  // A gentle background scroll loop over X's feed underneath the overlay.
  const STEP_MS = 750;
  const STEP_PX = 2200;
  const AUTOFILL_TARGET = 16;
  const AUTOFILL_MAX_STEPS = 12;
  const MORE_TARGET = 8;
  const MORE_MAX_STEPS = 10;
  const MAX_EMPTY_STEPS = 3;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function gridShowing() {
    return enabled && mode === "grid" && pageAllowed() && !currentStatusId();
  }

  function showHarvestPill(text) {
    if (!harvestPill) return;
    harvestText.textContent = text;
    harvestPill.hidden = false;
    harvestPill.classList.remove("xvt-harvest-done");
    harvestPill.querySelector(".xvt-harvest-stop").hidden = false;
    if (loadMoreBtn) loadMoreBtn.disabled = true;
  }

  function hideHarvestPill(finalText) {
    if (!harvestPill) return;
    if (loadMoreBtn) loadMoreBtn.disabled = false;
    if (finalText) {
      harvestPill.hidden = false;
      harvestPill.classList.add("xvt-harvest-done");
      harvestPill.querySelector(".xvt-harvest-stop").hidden = true;
      harvestText.textContent = finalText;
      const pillRef = harvestPill;
      setTimeout(() => { if (!harvesting) pillRef.hidden = true; }, 4000);
    } else {
      harvestPill.hidden = true;
    }
  }

  function stopHarvest(finalText) {
    if (autoFillTimer) { clearTimeout(autoFillTimer); autoFillTimer = null; }
    if (!harvesting) { if (!finalText) hideHarvestPill(); return; }
    harvestRun++;          // the running loop sees this and exits
    harvesting = false;
    hideHarvestPill(finalText);
  }

  function mosaicHarvestProgressText(kind, state, limits) {
    const plan = limits || mosaicHarvestLimits(kind);
    if (kind === "more") return `Loading more... (+${Math.max(0, state.collected - state.before)})`;
    return `Loading images... (${Math.min(state.collected, plan.target)}/${plan.target})`;
  }

  function mosaicHarvestDoneText(kind, state) {
    if (kind === "auto") {
      return state.reason === "goal"
        ? `${state.collected} images loaded.`
        : `${state.collected} images so far. Use "Load More Images" for more.`;
    }
    const gained = Math.max(0, state.collected - state.before);
    return gained > 0 ? `Added ${gained} new ${gained === 1 ? "image" : "images"}.` : "No more images found right now.";
  }

  async function harvestMosaic(kind) {
    harvesting = true;
    mosaicHarvestTimedOut = false;
    const started = Date.now();
    const run = ++harvestRun;
    const limits = mosaicHarvestLimits(kind);
    const collected = () => mosaicItems.size;
    let cancelled = false;

    scan();
    seedMosaicFromReadItems();
    renderMosaic();
    if (collected() > 0 && harvestPill) harvestPill.hidden = true;
    let state = createMosaicHarvestState(kind, collected());
    showHarvestPill(mosaicHarvestProgressText(kind, state, limits));

    if (!state.done) {
      await sleep(limits.waitMs);
      if (run !== harvestRun) return;
      if (!gridShowing()) {
        harvesting = false;
        hideHarvestPill();
        return;
      }
      scan();
      renderMosaic();
      state = mosaicHarvestApplyScan(state, collected(), limits);
      showHarvestPill(mosaicHarvestProgressText(kind, state, limits));
    }

    while (!state.done) {
      if (Date.now() - started > 12000) {
        mosaicHarvestTimedOut = collected() === 0;
        state.done = true;
        break;
      }
      if (run !== harvestRun || !gridShowing()) { cancelled = true; break; }
      const moved = scrollUnderlying(limits.stepPx);
      await sleep(mosaicHarvestWaitMs(state.empty, limits));
      if (run !== harvestRun) { cancelled = true; break; }
      if (!gridShowing()) { cancelled = true; break; }
      scan();
      seedMosaicFromReadItems();
      renderMosaic();
      if (collected() <= state.collected) {
        await sleep(mosaicHarvestWaitMs(state.empty + 1, limits));
        if (run !== harvestRun) { cancelled = true; break; }
        if (!gridShowing()) { cancelled = true; break; }
        scan();
        renderMosaic();
      }
      state = mosaicHarvestApplyPass(state, { collected: collected(), scrollMoved: moved }, limits);
      showHarvestPill(mosaicHarvestProgressText(kind, state, limits));
    }

    if (run !== harvestRun) return;
    if (cancelled) {
      harvesting = false;
      hideHarvestPill();
      return;
    }
    harvesting = false;
    hideHarvestPill(mosaicHarvestDoneText(kind, state));
  }

  // kind: "auto" (fill up to 16 total) or "more" (add 8 new)
  async function harvest(kind) {
    if (harvesting || !gridShowing()) return;
    if (viewMode === "mosaic") return harvestMosaic(kind);
    harvesting = true;
    const run = ++harvestRun;
    const collected = () => viewMode === "read" ? readItems.size : items.size;
    const noun = viewMode === "read" ? "posts" : "videos";
    const before = collected();
    const maxSteps = kind === "auto" ? AUTOFILL_MAX_STEPS : MORE_MAX_STEPS;
    const goalReached = () => kind === "auto" ? collected() >= AUTOFILL_TARGET : collected() - before >= MORE_TARGET;
    const progress = () => kind === "auto"
      ? `Loading ${noun}... (${Math.min(collected(), AUTOFILL_TARGET)}/${AUTOFILL_TARGET})`
      : `Loading more... (+${collected() - before})`;

    showHarvestPill(progress());
    if (loadMoreStatus) loadMoreStatus.textContent = kind === "more" ? "Loading more..." : progress();
    let empty = 0;
    let steps = 0;
    let cancelled = false;

    while (!goalReached() && steps < maxSteps && empty < MAX_EMPTY_STEPS) {
      if (run !== harvestRun || !gridShowing()) { cancelled = true; break; }
      const sizeBefore = collected();
      if (viewMode !== "read") await requestHomeTimelineFromX();
      else scrollUnderlying(STEP_PX);
      steps++;
      await sleep(STEP_MS);
      if (run !== harvestRun) { cancelled = true; break; }
      if (!gridShowing()) { cancelled = true; break; }
      scan();
      if (viewMode === "read") renderReadList();
      else renderGrid();
      empty = collected() > sizeBefore ? 0 : empty + 1;
      showHarvestPill(progress());
    }

    if (run !== harvestRun) return; // stopped elsewhere (Stop, Theater, toggle, page change); UI already updated
    if (cancelled) {               // grid no longer showing
      harvesting = false;
      hideHarvestPill();
      return;
    }
    harvesting = false;
    const gained = collected() - before;
    let msg;
    if (kind === "auto") {
      msg = goalReached() ? `${collected()} ${noun} loaded.` : `${collected()} ${noun} so far. Use "${viewMode === "read" ? "Load More Posts" : "Load More Videos"}" for more.`;
    } else {
      msg = gained > 0 ? `Added ${gained} new ${gained === 1 ? noun.slice(0, -1) : noun}.` : `No more ${noun} found right now.`;
    }
    hideHarvestPill(msg);
    if (loadMoreStatus) loadMoreStatus.textContent = msg;
    if (kind === "more" && gained === 0) mxdbg("loadMore concluded no more emptySteps " + empty + " steps " + steps);
  }

  function documentMountReport() {
    const kids = [];
    try {
      const nodes = document.body ? document.body.children : [];
      for (let i = 0; i < nodes.length && i < 12; i++) {
        kids.push((nodes[i].tagName || "") + (nodes[i].id ? "#" + nodes[i].id : ""));
      }
    } catch { /* ignore */ }
    mxdbg("document mount", {
      href: String(location.href || ""),
      top: window === window.top,
      reactRoot: !!document.getElementById("react-root"),
      bodyChildren: kids
    });
  }

  function timelineSelectorReport() {
    const selectors = [
      '[data-testid="primaryColumn"]',
      'section[role="region"]',
      'div[aria-label^="Timeline"]',
      '[data-testid="cellInnerDiv"]',
      "#react-root"
    ];
    const hits = selectors.map((selector) => {
      const node = document.querySelector(selector);
      if (!node) return { selector: selector, found: false };
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {
        selector: selector,
        found: true,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        display: style.display,
        visibility: style.visibility
      };
    });
    mxdbg("timeline selectors", hits);
    return hits;
  }

  function findTimelineNode() {
    return document.querySelector('[data-testid="primaryColumn"]')
      || document.querySelector('div[aria-label^="Timeline"]')
      || document.querySelector('[data-testid="cellInnerDiv"]')
      || document.querySelector("#react-root");
  }

  function timelineVisibility() {
    timelineSelectorReport();
    const column = findTimelineNode();
    if (!column) return { found: false, visible: false, width: 0, height: 0, display: "", visibility: "" };
    const style = getComputedStyle(column);
    const rect = column.getBoundingClientRect();
    return {
      found: true,
      visible: style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      display: style.display,
      visibility: style.visibility,
      scrollHeight: column.scrollHeight,
      clientHeight: column.clientHeight
    };
  }

  function keepTimelineRendered() {
    documentMountReport();
    let column = findTimelineNode();
    if (!column && document.body) {
      column = Array.prototype.find.call(document.body.children, (node) => {
        const id = String(node.id || "");
        return id && id.indexOf("xvt-") !== 0 && node.id !== "xvt-overlay";
      }) || null;
    }
    if (!column) {
      mxdbg("timeline node missing; cannot park it off-screen");
      return null;
    }
    const host = document.getElementById("react-root") || column.closest('[data-testid="primaryColumn"]') || column;
    host.style.setProperty("position", "fixed", "important");
    host.style.setProperty("left", "-10000px", "important");
    host.style.setProperty("top", "0", "important");
    host.style.setProperty("width", "600px", "important");
    host.style.setProperty("height", "100vh", "important");
    host.style.setProperty("overflow", "auto", "important");
    host.style.setProperty("display", "block", "important");
    host.style.setProperty("visibility", "visible", "important");
    mxdbg("timeline parked off-screen", {
      width: Math.round(host.getBoundingClientRect().width),
      height: Math.round(host.getBoundingClientRect().height)
    });
    return host;
  }

  function scrollHomeTimelineToEnd() {
    const parked = keepTimelineRendered();
    const beforeY = window.scrollY;
    const column = parked || findTimelineNode();
    const se = document.scrollingElement || document.documentElement;
    const target = se || document.documentElement;
    mxdbg("loadMore scroll window", {
      target: target === document.body ? "body" : "scrollingElement",
      scrollHeight: target.scrollHeight,
      clientHeight: target.clientHeight,
      scrollYBefore: beforeY,
      timeline: timelineVisibility()
    });
    try {
      const height = Math.max(
        document.body ? document.body.scrollHeight : 0,
        document.documentElement ? document.documentElement.scrollHeight : 0
      );
      window.scrollTo(0, height);
      if (se) se.scrollTop = se.scrollHeight;
      window.dispatchEvent(new Event("scroll"));
      const wheelTarget = column || window;
      wheelTarget.dispatchEvent(new WheelEvent("wheel", { deltaY: 2800, bubbles: true, cancelable: true }));
      window.dispatchEvent(new WheelEvent("wheel", { deltaY: 2800, bubbles: true, cancelable: true }));
      if (column) {
        column.scrollTop = column.scrollHeight;
        column.dispatchEvent(new Event("scroll", { bubbles: true }));
        column.dispatchEvent(new WheelEvent("wheel", { deltaY: 2800, bubbles: true, cancelable: true }));
      }
    } catch (err) {
      mxdbg("loadMore scroll failed " + (err && err.message ? err.message : err));
    }
    mxdbg("loadMore scroll window after", { scrollYAfter: window.scrollY, moved: window.scrollY !== beforeY });
    return window.scrollY !== beforeY;
  }

  function withHomeCursor(variables, cursor) {
    const vars = Object.assign({}, variables || {});
    vars.cursor = cursor;
    if (vars.requestContext === "launch") delete vars.requestContext;
    return vars;
  }

  function withSeenTweetIds(variables) {
    const vars = Object.assign({}, variables || {});
    if (!Object.prototype.hasOwnProperty.call(vars, "seenTweetIds")) return vars;
    const ids = [];
    for (const id of items.keys()) {
      if (/^\d{1,30}$/.test(String(id))) ids.push(String(id));
    }
    vars.seenTweetIds = ids.slice(-100);
    return vars;
  }

  function homeReplayRequest(captured, cursor) {
    const method = String(captured.method || "GET").toUpperCase();
    if (method === "POST" && captured.body) {
      let payload = {};
      try { payload = JSON.parse(captured.body); } catch { payload = {}; }
      payload.variables = withHomeCursor(payload.variables, cursor);
      return { method: "POST", url: captured.url, body: JSON.stringify(payload) };
    }
    const url = new URL(captured.url, location.href);
    let vars = {};
    try { vars = JSON.parse(url.searchParams.get("variables") || "{}"); } catch { vars = {}; }
    url.searchParams.set("variables", JSON.stringify(withHomeCursor(vars, cursor)));
    return { method: "GET", url: url.toString(), body: "" };
  }

  async function replayCapturedHomeTimeline() {
    const cursor = homeTimelineCursor;
    const op = homeTimelineOp || "";
    const seen = [];
    for (const id of items.keys()) if (/^\d{1,30}$/.test(String(id))) seen.push(String(id));
    const replayed = await pageWorldReplay("home", op, cursor, seen.slice(-100));
    mxdbg("replay status " + (replayed && replayed.httpStatus) + " body " + String((replayed && replayed.text) || "").slice(0, 500));
    if (!cursor || !replayed || !replayed.body || replayed.httpStatus < 200 || replayed.httpStatus >= 300) {
      mxdbg("replay skipped cursor " + (cursor ? "yes" : "no") + " status " + (replayed && replayed.httpStatus));
      return 0;
    }
    ingestGraphqlCapture(op || "HomeTimeline", replayed.body, replayed.httpStatus);
    const beforeReplay = items.size;
    ingestWatchVideosFromCapture(replayed.body);
    return Math.max(0, items.size - beforeReplay);
    const captured = window.__xvtHomeTimelineRequest;
    if (!cursor || !captured || !captured.url) {
      mxdbg("replay skipped cursor " + (cursor ? "yes" : "no") + " request " + (captured && captured.url ? "yes" : "no"));
      return 0;
    }
    const headers = Object.assign({}, captured.headers || {});
    const replay = homeReplayRequest(captured, cursor);
    try {
      if (replay.body) {
        const payload = JSON.parse(replay.body);
        payload.variables = withSeenTweetIds(payload.variables);
        replay.body = JSON.stringify(payload);
      } else {
        const url = new URL(replay.url);
        const vars = JSON.parse(url.searchParams.get("variables") || "{}");
        url.searchParams.set("variables", JSON.stringify(withSeenTweetIds(vars)));
        replay.url = url.toString();
      }
    } catch { /* replay the mirrored request */ }
    let variablesText = "";
    try {
      if (replay.body) variablesText = JSON.stringify(JSON.parse(replay.body).variables || {});
      else variablesText = new URL(replay.url).searchParams.get("variables") || "";
    } catch { variablesText = ""; }
    mxdbg("replay " + replay.method + " " + replay.url.split("?")[0] + " variables " + variablesText);
    let response = null;
    try {
      const init = { method: replay.method, credentials: "include", headers: headers };
      if (replay.method === "POST" && replay.body) init.body = replay.body;
      response = await fetch(replay.url, init);
    } catch (err) {
      mxdbg("replay failed " + (err && err.message ? err.message : err));
      return 0;
    }
    const text = await response.text();
    mxdbg("replay status " + response.status + " body " + String(text || "").slice(0, 500));
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    const entries = body ? ((readBookmarkPage(body).entryIds || []).length) : 0;
    mxdbg("replay status " + response.status + " entries " + entries);
    if (!response.ok || !body) return 0;
    ingestGraphqlCapture("HomeTimeline", body, response.status);
    const before = items.size;
    ingestWatchVideosFromCapture(body);
    return Math.max(0, items.size - before);
  }

  async function requestHomeTimelineFromX() {
    if (homeTimelineLoading) return homeTimelineLoading;
    homeTimelineLoading = (async () => {
      const beforeSeq = homeCaptureSeq;
      const beforeCount = items.size;
      mxdbg("loadMore attempt method scroll-x-timeline items " + beforeCount);
      const timelinePresent = !!findTimelineNode();
      let moved = false;
      let reason = "timeout";
      if (timelinePresent) {
        moved = scrollHomeTimelineToEnd();
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          drainGraphqlCaptures();
          if (!xFolderView) seedWatchFromCaptures();
          if (homeCaptureSeq > beforeSeq) { reason = "captured-next-page"; break; }
          if (items.size > beforeCount) { reason = "items-grew"; break; }
          await waitMs(200);
        }
      } else {
        mxdbg("loadMore skip scroll; timeline node missing");
        reason = "no-timeline";
      }
      if (items.size <= beforeCount) {
        mxdbg("loadMore scroll did not add items moved " + (moved ? "yes" : "no") + "; replaying captured HomeTimeline");
        const replayed = await replayCapturedHomeTimeline();
        if (replayed > 0 || items.size > beforeCount) reason = "replayed-captured-request";
        else reason = reason === "timeout" ? "replay-empty" : reason;
      }
      scan();
      if (!xFolderView && viewMode !== "read" && viewMode !== "mosaic") renderGrid();
      const added = Math.max(0, items.size - beforeCount);
      if (!added) mxdbg("loadMore no more reason " + reason + " captures " + (homeCaptureSeq - beforeSeq));
      else mxdbg("loadMore added " + added + " reason " + reason);
      return added;
    })();
    try { return await homeTimelineLoading; }
    finally { homeTimelineLoading = null; }
  }

  function loadMore() { return harvest("more"); }

  // Auto-fill: after X's first batch renders, top the grid up to 16 videos.
  function scheduleAutoFill(delay = 2000) {
    if (autoFillTimer) clearTimeout(autoFillTimer);
    autoFillTimer = setTimeout(() => {
      autoFillTimer = null;
      if (!gridShowing() || harvesting) return;
      scan();
      if (viewMode === "read") renderReadList();
      else if (viewMode === "mosaic") renderMosaic();
      else renderGrid();
      const ready = viewMode === "read" ? readItems.size : viewMode === "mosaic" ? mosaicItems.size : items.size;
      if (ready < AUTOFILL_TARGET) harvest("auto");
    }, delay);
  }

  // Scrolls X's page underneath the overlay. Uses the window first; if the page
  // itself doesn't move, falls back to the largest scrollable container.
  function scrollUnderlying(px) {
    const beforeWindow = window.scrollY;
    const se = document.scrollingElement;
    const beforeSe = se ? se.scrollTop : 0;
    window.scrollBy({ top: px, behavior: "auto" });
    if (se && Math.abs(window.scrollY - beforeWindow) < 1 && se.scrollHeight > se.clientHeight + 1) {
      se.scrollTop += px;
    }
    let best = null;
    let beforeBest = 0;
    if (Math.abs(window.scrollY - beforeWindow) < 1) {
      for (const n of $$("div, main, section")) {
        if (n.closest("#xvt-overlay")) continue;
        const st = getComputedStyle(n);
        if ((st.overflowY === "auto" || st.overflowY === "scroll") && n.scrollHeight > n.clientHeight + 1) {
          if (!best || n.clientHeight > best.clientHeight) best = n;
        }
      }
      if (best) {
        beforeBest = best.scrollTop;
        best.scrollTop += px;
      }
    }
    const afterBest = best ? best.scrollTop : 0;
    return Math.abs(window.scrollY - beforeWindow) >= 1
      || !!(se && Math.abs(se.scrollTop - beforeSe) >= 1)
      || Math.abs(afterBest - beforeBest) >= 1;
  }

  // Auto-harvest a little when the user reaches the bottom of the grid.
  function onGridScroll(e) {
    const w = e.target;
    if (w && viewMode === "read" && !readDetailId) {
      readListScroll = w.scrollTop;
      readListScrollSaved = true;
    }
    if (!w || harvesting || !enabled || mode !== "grid") return;
    if (xFolderView) {
      if (bookmarkCursor && w.scrollTop + w.clientHeight >= w.scrollHeight - 240) continueBookmarkPages();
      return;
    }
    if (w.scrollHeight <= w.clientHeight + 1) return; // nothing to scroll yet
    if (w.scrollTop + w.clientHeight >= w.scrollHeight - 200) {
      if (onGridScroll.cooldown) return;
      onGridScroll.cooldown = true;
      if (loadMoreStatus) loadMoreStatus.textContent = "Loading more...";
      loadMore().finally(() => setTimeout(() => { onGridScroll.cooldown = false; }, 4000));
    }
  }

  // ---------------------------------------------------------------- routing
  function onRouteChange() {
    const now = location.pathname + location.search;
    if (now === lastPath) return;
    const prevStatus = lastPath.match(STATUS_RE);
    lastPath = now;

    const pending = ssGet(SS_PENDING);
    if (pending && currentStatusId() === pending.id) {
      ssDel(SS_PENDING);
      enterTheaterFromPermalink(pending);
      return;
    }

    if (mode === "theater") {
      // Left theater by navigating elsewhere inside X.
      if (currentStatusId() !== theaterId) { leaveTheaterUI(); theaterFrom = null; }
    }

    const nativeRecord = readNativePostRecord();
    const statusNow = currentStatusId();
    if (nativeRecord && (!statusNow || String(nativeRecord.id) !== String(statusNow)) && !nativePostQuery(location.search)) {
      clearNativePostBypass();
    }

    if (!currentStatusId()) {
      if (!prevStatus || prevStatus) resetCollection();
      restoreGridIfNeeded();
    }
    applyVisibility();
    applyPendingHomeTab();
    updateActiveChips();
    restoreSearchFilters();
    syncSearchFieldFromLocation();
    homeSearchClearActive();
    syncSearchFiltersPanel();
    renderSearchFilterChip();
    renderPinnedBar();
    refreshChannelMatches();
    setTimeout(scan, 600);
    if (!currentStatusId()) scheduleAutoFill(2500);
  }

  function applyUpdateNotice(plan) {
    const show = !!(plan && plan.show);
    const text = plan && plan.text || "";
    if (updateBanner) updateBanner.hidden = !show;
    if (updateMenuNote) updateMenuNote.hidden = !show;
    if (updateBannerText) updateBannerText.textContent = text;
    if (updateMenuText) updateMenuText.textContent = text;
    for (const btn of [gridMenuBtn, watchMenuBtn]) {
      if (btn) btn.classList.toggle("xvt-update-pending", show);
    }
  }

  function dismissUpdateNotice() {
    if (!updateRemote) {
      applyUpdateNotice({ show: false, text: "" });
      return;
    }
    try { chrome.storage.local.set({ xvtUpdateDismissed: updateRemote }); } catch { /* ignore */ }
    applyUpdateNotice({ show: false, text: "" });
  }

  function shellVersion() {
    try {
      const desktop = window.xvtDesktop && window.xvtDesktop.appVersion;
      if (desktop) return String(desktop);
    } catch { /* ignore */ }
    try {
      const android = window.XvtAndroid && window.XvtAndroid.appVersion;
      if (typeof android === "function") {
        const value = android.call(window.XvtAndroid);
        if (value) return String(value);
      }
    } catch { /* ignore */ }
    return "";
  }

  function runningAppVersion() {
    const shell = shellVersion();
    if (shell) return shell;
    const manifest = extensionManifest();
    return manifest && manifest.version || "";
  }

  function versionLine() {
    const text = versionLabel(runningAppVersion());
    const line = el("div", { class: "xvt-version", text: text });
    if (!text) line.hidden = true;
    return line;
  }

  function extensionManifest() {
    try {
      const getManifest = chrome.runtime.getManifest;
      return typeof getManifest === "function" ? getManifest() : null;
    } catch {
      return null;
    }
  }

  function readManualInstall() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (manual) => { if (!settled) { settled = true; resolve(!!manual); } };
      const manifest = extensionManifest();
      const updateUrl = manifest && manifest.update_url || "";
      if (typeof window !== "undefined" && window.xvtDesktop) { finish(false); return; }
      let getSelf = null;
      try { getSelf = chrome.management.getSelf; } catch { getSelf = null; }
      if (typeof getSelf !== "function") {
        finish(manualInstallPlan({ updateUrl: updateUrl }));
        return;
      }
      try {
        const pending = getSelf((info) => {
          if (!info || !info.installType) finish(manualInstallPlan({ updateUrl: updateUrl }));
          else finish(manualInstallPlan({ installType: info.installType, updateUrl: updateUrl }));
        });
        if (pending && typeof pending.then === "function") {
          pending.then((info) => finish(manualInstallPlan({ installType: info && info.installType, updateUrl: updateUrl })))
            .catch(() => finish(manualInstallPlan({ updateUrl: updateUrl })));
        }
      } catch {
        finish(manualInstallPlan({ updateUrl: updateUrl }));
      }
    });
  }

  async function fetchRemoteVersion() {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
    try {
      const res = await fetch(UPDATE_MANIFEST_URL, ctrl ? { signal: ctrl.signal, cache: "no-store" } : { cache: "no-store" });
      if (!res || !res.ok) return "";
      return versionFromManifestText(await res.text());
    } catch {
      return "";
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function checkExtensionUpdate(stored) {
    try {
      const saved = stored || {};
      const manual = await readManualInstall();
      const runningManifest = extensionManifest();
      const running = runningManifest && runningManifest.version || "";
      const remote = String(saved.xvtUpdateRemote || "");
      const dismissed = String(saved.xvtUpdateDismissed || "");
      updateRemote = remote;
      applyUpdateNotice(updateNoticePlan({
        manual: manual,
        remoteVersion: remote,
        runningVersion: running,
        dismissedVersion: dismissed
      }));
      if (!shouldCheckForUpdate({ manual: manual, checkedAt: Number(saved.xvtUpdateCheckedAt) || 0, now: Date.now() })) return;
      const latest = await fetchRemoteVersion();
      if (!latest) return;
      updateRemote = latest;
      try { chrome.storage.local.set({ xvtUpdateCheckedAt: Date.now(), xvtUpdateRemote: latest }); } catch { /* ignore */ }
      applyUpdateNotice(updateNoticePlan({
        manual: manual,
        remoteVersion: latest,
        runningVersion: running,
        dismissedVersion: dismissed
      }));
    } catch { /* ignore */ }
  }

  function hydrateLocalPrefs() {
    applyAutoTranslate(readAutoTranslateStored(null));
    autoplay = autoplayPlan(prefReadStored(readUserPref(LS_AUTOPLAY), null));
    loadWatchSoundPref();
    sleepChoice = sleepChoicePlan(prefReadStored(readUserPref(LS_SLEEP_CHOICE), "off"));
    const localPins = readUserPref(LS_PINNED);
    if (localPins) pinnedChannels = normalizePinned(localPins);
    const localFoldersOpen = readUserPref(LS_BOOKMARKS_OPEN);
    if (localFoldersOpen !== null && localFoldersOpen !== undefined) {
      bookmarksCollapsed = !bookmarkFoldersOpenPlan(localFoldersOpen, null);
    }
    const localStudioSize = readUserPref(LS_STUDIO_PAGE_SIZE);
    if (localStudioSize !== null && localStudioSize !== undefined) studioPageSize = studioRowsPlan(localStudioSize);
    const localStudioTab = readUserPref(LS_STUDIO_TAB);
    if (localStudioTab) studioTab = studioTabPlan(localStudioTab);
    const localBanner = readUserPref(LS_XFOLDER_BANNER);
    if (localBanner) xFolderBanner = String(localBanner);
    restoreViewMode();
    restoreChromeMenus();
    restoreBookmarksSection();
  }

  function applyStoredUserPrefs(s) {
    const stored = s && typeof s === "object" ? s : {};
    enabled = stored.xvtEnabled !== false;
    if (stored.xvtChromeMenus === true || stored.xvtChromeMenus === false) {
      chromeMenusExtensionStored = stored.xvtChromeMenus;
      let localMenus = null;
      try { localMenus = localStorage.getItem(LS_CHROME_MENUS); } catch { localMenus = null; }
      if (chromeMenusStoredFlag(localMenus) === null) mirrorChromeMenusOpen(stored.xvtChromeMenus);
    }
    if (stored.xvtBookmarksSectionOpen === true || stored.xvtBookmarksSectionOpen === false) {
      bookmarksSectionExtensionStored = stored.xvtBookmarksSectionOpen;
      let localSection = null;
      try { localSection = localStorage.getItem(LS_BOOKMARKS_SECTION); } catch { localSection = null; }
      if (!bookmarksSectionTouched && bookmarksSectionStoredFlag(localSection) === null) {
        mirrorBookmarksSectionOpen(stored.xvtBookmarksSectionOpen);
      }
    }
    if (!prefTouched.xvtPinnedChannels) {
      const pins = prefReadStored(readUserPref(LS_PINNED), stored.xvtPinnedChannels);
      pinnedChannels = normalizePinned(pins || []);
      if (!readUserPref(LS_PINNED) && Array.isArray(stored.xvtPinnedChannels) && stored.xvtPinnedChannels.length) {
        try { localStorage.setItem(LS_PINNED, JSON.stringify(pinnedChannels)); } catch { /* ignore */ }
      }
    }
    if (!prefTouched.xvtAutoplay) {
      autoplay = autoplayPlan(prefReadStored(readUserPref(LS_AUTOPLAY), stored.xvtAutoplay));
      if (readUserPref(LS_AUTOPLAY) === null && prefStoredFlag(stored.xvtAutoplay) === false) {
        try { localStorage.setItem(LS_AUTOPLAY, JSON.stringify(false)); } catch { /* ignore */ }
      }
    }
    if (!prefTouched.xvtAutoTranslate) {
      applyAutoTranslate(readAutoTranslateStored(stored.xvtAutoTranslate, stored.xvtAutoTranslateUserSet));
      let localTranslate = null;
      let localTranslateSet = null;
      try { localTranslate = localStorage.getItem(LS_AUTO_TRANSLATE); } catch { localTranslate = null; }
      try { localTranslateSet = localStorage.getItem(LS_AUTO_TRANSLATE_SET); } catch { localTranslateSet = null; }
      if (prefStoredFlag(localTranslateSet) === null && prefStoredFlag(stored.xvtAutoTranslateUserSet) === true) {
        try { localStorage.setItem(LS_AUTO_TRANSLATE_SET, "1"); } catch { /* ignore */ }
        if (prefStoredFlag(stored.xvtAutoTranslate) !== null) {
          try { localStorage.setItem(LS_AUTO_TRANSLATE, stored.xvtAutoTranslate ? "1" : "0"); } catch { /* ignore */ }
        }
      } else if (prefStoredFlag(localTranslate) === null && prefStoredFlag(stored.xvtAutoTranslate) === true) {
        try { localStorage.setItem(LS_AUTO_TRANSLATE, "1"); } catch { /* ignore */ }
      }
    }
    if (!prefTouched.xvtSleepChoice) {
      sleepChoice = sleepChoicePlan(prefReadStored(readUserPref(LS_SLEEP_CHOICE), stored.xvtSleepChoice));
      if (readUserPref(LS_SLEEP_CHOICE) === null && stored.xvtSleepChoice && stored.xvtSleepChoice !== "off") {
        try { localStorage.setItem(LS_SLEEP_CHOICE, JSON.stringify(sleepChoice)); } catch { /* ignore */ }
      }
    }
    if (!prefTouched.xvt_bookmark_folders_open) {
      bookmarksCollapsed = !bookmarkFoldersOpenPlan(
        prefReadStored(readUserPref(LS_BOOKMARKS_OPEN), stored.xvt_bookmark_folders_open),
        stored.xvtBookmarksCollapsed
      );
    }
    if (!prefTouched.xvtStudioPageSize) {
      studioPageSize = studioRowsPlan(prefReadStored(readUserPref(LS_STUDIO_PAGE_SIZE), stored.xvtStudioPageSize));
    }
    if (!prefTouched.xvtStudioTab) {
      studioTab = studioTabPlan(prefReadStored(readUserPref(LS_STUDIO_TAB), stored.xvtStudioTab));
    }
    if (stored.xvtViewMode) viewModeExtensionStored = stored.xvtViewMode;
    if (!prefTouched.xvtViewMode) {
      let localMode = null;
      try { localMode = localStorage.getItem(LS_VIEW_MODE); } catch { localMode = null; }
      if (!localMode && stored.xvtViewMode) {
        try { localStorage.setItem(LS_VIEW_MODE, normalizeViewMode(stored.xvtViewMode)); } catch { /* ignore */ }
      }
    }
    xFolderBanner = String(prefReadStored(readUserPref(LS_XFOLDER_BANNER), stored.xvtXFolderBanner) || "");
  }

  /* DESKTOP_PLUGINS_START */
  function desktopPluginBridge() {
    const desktop = window.xvtDesktop;
    if (!desktop || typeof desktop.listPlugins !== "function" || typeof desktop.runPluginAction !== "function") return null;
    return desktop;
  }

  function pluginActionsFor(surface) {
    if (!desktopPluginBridge()) return [];
    const out = [];
    for (const plugin of pluginsCache) {
      if (!plugin || plugin.enabled === false) continue;
      for (const action of plugin.actions || []) {
        if (action && action.surface === surface) {
          out.push({
            pluginId: plugin.id,
            id: action.id,
            label: action.label,
            surface: action.surface,
            busyLabel: action.busyLabel || ""
          });
        }
      }
    }
    return out;
  }

  function pluginMediaUrlFromWatch() {
    const article = typeof currentTheaterArticle === "function" ? currentTheaterArticle() : null;
    const video = article && article.querySelector ? article.querySelector("video") : null;
    const candidates = [];
    if (video) {
      candidates.push(video.currentSrc, video.src);
      for (const source of video.querySelectorAll("source")) candidates.push(source.src);
    }
    for (const raw of candidates) {
      const url = String(raw || "").trim();
      if (/^https:\/\//i.test(url) && (/\.mp4(?:$|\?)/i.test(url) || /\.m3u8(?:$|\?)/i.test(url))) return url;
    }
    return "";
  }

  function pluginImageList(source) {
    const out = [];
    const seen = new Set();
    const push = (raw) => {
      const url = String(raw || "").trim();
      if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
      seen.add(url);
      out.push(url);
    };
    const lists = [source && source.images, source && source.photos];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        push(item);
        if (out.length >= 8) return out;
      }
    }
    if (!out.length) push(source && (source.image || source.poster || source.videoPoster || source.mediaUrl));
    return out;
  }

  function pluginPdfFields(source) {
    return {
      text: String((source && (source.text || source.caption || source.title)) || ""),
      authorName: String((source && (source.authorName || source.name)) || ""),
      timestamp: String((source && (source.timestamp || source.datetime || source.timeText)) || ""),
      images: pluginImageList(source)
    };
  }

  function pluginReadCardPayload(post) {
    const photos = Array.isArray(post && post.photos) ? post.photos.slice() : [];
    if (post && post.videoPoster && photos.indexOf(post.videoPoster) === -1) photos.push(post.videoPoster);
    return {
      postUrl: (post && post.url) || ("https://x.com/i/status/" + ((post && post.id) || "")),
      title: String((post && (post.title || post.text)) || ""),
      text: String((post && post.text) || ""),
      author: String((post && (post.handle || post.name)) || ""),
      authorName: String((post && post.name) || ""),
      timestamp: String((post && (post.datetime || post.timeText)) || ""),
      images: photos,
      mediaUrl: "",
      mode: "read"
    };
  }

  function pluginMosaicCardPayload(pin) {
    return {
      postUrl: String((pin && pin.url) || ""),
      title: String((pin && (pin.caption || pin.name)) || ""),
      text: String((pin && pin.caption) || ""),
      author: String((pin && (pin.handle || pin.name)) || ""),
      authorName: String((pin && pin.name) || ""),
      timestamp: String((pin && (pin.datetime || pin.timeText)) || ""),
      images: pluginImageList(pin),
      mediaUrl: String((pin && pin.image) || ""),
      mode: "mosaic"
    };
  }

  function pluginPayloadFromItem(item, modeName) {
    const postUrl = canonicalWatchPostUrl({
      url: item && item.url,
      handle: item && item.handle,
      id: item && item.id,
      fallbackUrl: typeof currentPostUrl === "function" ? currentPostUrl() : ""
    });
    return {
      postUrl,
      title: String((item && (item.caption || item.title || item.text)) || ""),
      author: String((item && (item.handle || item.name)) || ""),
      mediaUrl: modeName === "watch" ? pluginMediaUrlFromWatch() : String((item && item.mediaUrl) || ""),
      mode: modeName || "watch",
      ...pluginPdfFields(item)
    };
  }

  function pluginTweetFromDetail(body, focalId) {
    const focal = String(focalId || "").trim();
    if (!/^\d{1,30}$/.test(focal) || !body || typeof body !== "object") return null;
    const visited = new Set();
    const stack = [body];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }
      const packed = node.tweet_results || node.tweetResult;
      const tweet = packed && typeof unwrapTweet === "function" ? unwrapTweet(packed.result) : null;
      if (tweet && String(tweet.rest_id || tweet.id_str || "") === focal) return tweet;
      if (String(node.rest_id || node.id_str || "") === focal && (node.legacy || node.extended_entities || node.counts || node.details || node.media_entities2)) return node;
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] === "tweet_results" || keys[i] === "tweetResult") continue;
        stack.push(node[keys[i]]);
      }
    }
    return null;
  }

  function pluginDirectMp4(url) {
    const text = String(url || "").trim();
    return /^https:\/\//i.test(text) && /\.mp4(?:$|\?)/i.test(text) ? text : "";
  }

  async function resolveWatchPluginMediaUrl(item, currentUrl) {
    const fromPlayer = pluginDirectMp4(currentUrl) || pluginDirectMp4(pluginMediaUrlFromWatch());
    if (fromPlayer) return fromPlayer;
    const id = String((item && item.id) || (typeof theaterId !== "undefined" ? theaterId : "") || "").trim();
    if (!/^\d{1,30}$/.test(id) || typeof gqlTimeline !== "function" || typeof statsCommentTweetDetailPlan !== "function") {
      return String(currentUrl || pluginMediaUrlFromWatch() || "");
    }
    drainGraphqlCaptures();
    let detail = null;
    for (let i = capturedTweetBodies.length - 1; i >= 0; i--) {
      if (pluginTweetFromDetail(capturedTweetBodies[i], id)) {
        detail = { body: capturedTweetBodies[i] };
        break;
      }
    }
    if (detail && detail.body && typeof studioDownloadSource === "function") {
      const tweet = pluginTweetFromDetail(detail.body, id);
      const source = tweet ? studioDownloadSource(tweet) : null;
      const mp4 = pluginDirectMp4(source && source.url);
      if (mp4) return mp4;
    }
    return String(currentUrl || pluginMediaUrlFromWatch() || "");
  }

  async function pluginPayloadAtClick(item, modeName) {
    if (item && item.postUrl && item.mode && item.mode !== "watch") {
      return {
        postUrl: String(item.postUrl || ""),
        title: String(item.title || ""),
        author: String(item.author || ""),
        mediaUrl: String(item.mediaUrl || ""),
        mode: String(item.mode || modeName || ""),
        text: String(item.text || item.title || ""),
        authorName: String(item.authorName || ""),
        timestamp: String(item.timestamp || ""),
        images: pluginImageList(item)
      };
    }
    const liveItem = modeName === "watch" && typeof currentWatchItem === "function"
      ? (currentWatchItem() || item)
      : item;
    const payload = pluginPayloadFromItem(liveItem, modeName);
    if (modeName === "watch") payload.mediaUrl = await resolveWatchPluginMediaUrl(liveItem, payload.mediaUrl);
    return payload;
  }

  function pluginSurfaceButtons(surface, payload, className) {
    return pluginActionsFor(surface).map((action) => {
      const btn = el("button", {
        class: className + " xvt-plugin-action",
        type: "button",
        text: action.label,
        title: action.label,
        "aria-label": action.label
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        runDesktopPluginAction(action, payload, btn, payload && payload.mode);
      });
      return btn;
    });
  }

  function renderWatchPluginActions() {
    if (!watchActionsEl || !desktopPluginBridge()) return;
    for (const node of [...watchActionsEl.querySelectorAll(".xvt-plugin-action")]) node.remove();
    for (const action of pluginActionsFor("watch-player")) {
      const btn = el("button", {
        class: "xvt-watch-action xvt-plugin-action",
        type: "button",
        title: action.label,
        "aria-label": action.label
      }, [el("span", { class: "xvt-watch-action-label", text: action.label })]);
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        runDesktopPluginAction(action, typeof currentWatchItem === "function" ? currentWatchItem() : null, btn, "watch");
      });
      watchActionsEl.append(btn);
    }
  }

  async function runDesktopPluginAction(action, itemOrPayload, button, modeName) {
    const bridge = desktopPluginBridge();
    if (!bridge || !action || pluginActionBusy) return;
    pluginActionBusy = true;
    const label = button && button.querySelector ? button.querySelector(".xvt-watch-action-label") : null;
    const previous = label ? label.textContent : (button ? button.textContent : "");
    const busy = String((action && action.busyLabel) || "Running…");
    if (button) button.disabled = true;
    if (label) label.textContent = busy;
    else if (button) button.textContent = busy;
    try {
      const mode = modeName || (itemOrPayload && itemOrPayload.mode) || "watch";
      const payload = await pluginPayloadAtClick(itemOrPayload, mode);
      const result = await bridge.runPluginAction(action.pluginId, action.id, payload || {});
      const message = (result && result.message) || (result && result.ok ? "Done." : "The plugin could not finish.");
      if (result && result.ok && result.filePath && typeof bridge.showItemInFolder === "function") {
        showBookmarkToast(message, () => bridge.showItemInFolder(result.filePath), "Open folder");
      } else {
        showBookmarkToast(message);
      }
    } catch (err) {
      showBookmarkToast((err && err.message) || "The plugin could not finish.");
    } finally {
      pluginActionBusy = false;
      if (button) button.disabled = false;
      if (label) label.textContent = previous;
      else if (button && previous) button.textContent = previous;
    }
  }

  function buildPluginsModal() {
    const closeBtn = el("button", { class: "xvt-help-close", type: "button", text: "×", title: "Close plugins", "aria-label": "Close plugins" });
    closeBtn.addEventListener("click", () => closePluginsModal());
    const installBtn = el("button", { class: "xvt-btn xvt-btn-primary xvt-plugins-install", type: "button", text: "Install Plugin…" });
    installBtn.addEventListener("click", () => installDesktopPlugin());
    const folderBtn = el("button", { class: "xvt-btn xvt-plugins-folder", type: "button", text: "Open Folder" });
    folderBtn.addEventListener("click", () => openDesktopPluginsFolder());
    const list = el("div", { class: "xvt-plugins-list", id: "xvt-plugins-list" });
    const empty = el("p", { class: "xvt-plugins-empty", text: "No plugins installed yet. Install a local plugin folder or a .zip archive. Plugins stay on this computer and run only in MorphX Desktop." });
    const dialog = el("div", { class: "xvt-help-dialog xvt-plugins-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Plugins" }, [
      el("div", { class: "xvt-help-head" }, [el("span", { class: "xvt-help-title", text: "Plugins" }), closeBtn]),
      el("div", { class: "xvt-plugins-toolbar" }, [installBtn, folderBtn]),
      el("div", { class: "xvt-help-body xvt-plugins-body" }, [empty, list])
    ]);
    dialog.addEventListener("click", (e) => e.stopPropagation());
    const modal = el("div", { id: "xvt-plugins-modal", hidden: "" }, [dialog]);
    modal.addEventListener("click", () => closePluginsModal());
    return modal;
  }

  function renderPluginsModal() {
    if (!pluginsModal) return;
    const list = pluginsModal.querySelector("#xvt-plugins-list");
    const empty = pluginsModal.querySelector(".xvt-plugins-empty");
    if (!list || !empty) return;
    list.replaceChildren();
    empty.hidden = pluginsCache.length > 0;
    for (const plugin of pluginsCache) {
      const toggle = el("button", {
        class: "xvt-btn xvt-plugins-toggle" + (plugin.enabled ? " xvt-on" : ""),
        type: "button",
        text: plugin.enabled ? "On" : "Off",
        "aria-pressed": plugin.enabled ? "true" : "false"
      });
      toggle.addEventListener("click", () => setDesktopPluginEnabled(plugin.id, !plugin.enabled));
      const remove = el("button", { class: "xvt-btn xvt-plugins-remove", type: "button", text: "Remove" });
      remove.addEventListener("click", () => removeDesktopPlugin(plugin.id));
      list.append(el("article", { class: "xvt-plugins-item" }, [
        el("div", { class: "xvt-plugins-copy" }, [
          el("div", { class: "xvt-plugins-name", text: plugin.name + "  " + plugin.version }),
          el("div", { class: "xvt-plugins-desc", text: plugin.description || "" })
        ]),
        el("div", { class: "xvt-plugins-item-actions" }, [toggle, remove])
      ]));
    }
  }

  async function loadDesktopPlugins() {
    const bridge = desktopPluginBridge();
    if (!bridge) {
      pluginsCache = [];
      return;
    }
    try {
      const list = await bridge.listPlugins();
      pluginsCache = Array.isArray(list) ? list : [];
    } catch {
      pluginsCache = [];
    }
    renderPluginsModal();
    renderWatchPluginActions();
    if (typeof refreshSaveAffordances === "function") refreshSaveAffordances();
  }

  async function openPluginsModal() {
    if (!desktopPluginBridge() || !pluginsModal) return;
    closeAppMenu();
    pluginsOpen = true;
    pluginsModal.hidden = false;
    await loadDesktopPlugins();
  }

  function closePluginsModal() {
    pluginsOpen = false;
    if (pluginsModal) pluginsModal.hidden = true;
  }

  async function installDesktopPlugin() {
    const bridge = desktopPluginBridge();
    if (!bridge || typeof bridge.installPlugin !== "function") return;
    const result = await bridge.installPlugin();
    if (result && result.error) showBookmarkToast(result.error);
    await loadDesktopPlugins();
  }

  async function openDesktopPluginsFolder() {
    const bridge = desktopPluginBridge();
    if (!bridge || typeof bridge.openPluginsFolder !== "function") return;
    await bridge.openPluginsFolder();
  }

  async function setDesktopPluginEnabled(id, enabled) {
    const bridge = desktopPluginBridge();
    if (!bridge) return;
    await bridge.setPluginEnabled(id, enabled);
    await loadDesktopPlugins();
  }

  async function removeDesktopPlugin(id) {
    const bridge = desktopPluginBridge();
    if (!bridge) return;
    await bridge.removePlugin(id);
    await loadDesktopPlugins();
  }
  /* DESKTOP_PLUGINS_END */

  // ---------------------------------------------------------------- init
  function init() {
    // Open on X popups stay on X's own page. xvt=native covers the first load,
    // and the window name covers later redirects that drop the query.
    if (embeddedGraphqlFrame()) return;
    if (bookmarkCaptureWindow()) {
      const deadline = Date.now() + 15000;
      const finish = () => { try { window.close(); } catch { /* ignore */ } };
      setTimeout(finish, 15000);
      if (window.name === "xvt-timeline-capture") {
        runProfileCaptureWindow(deadline).then(finish, finish);
        return;
      }
      runBookmarkCaptureWindow(deadline).then(finish, finish);
      return;
    }
    if (openOnXPopupWindow() || nativePostQuery(location.search)) return;
    let bootedWatch = false;
    try {
      const flag = localStorage.getItem("xvtEnabled");
      if (flag === "0" || flag === "false") enabled = false;
    } catch { /* ignore */ }
    hydrateLocalPrefs();
    buildUI();
    loadDesktopPlugins();
    restoreViewMode();
    restoreChromeMenus();
    updateAutoplayBtn();
    updateSleepBtn();
    setBookmarksCollapsed(bookmarksCollapsed);
    restoreBookmarksSection();
    // Show the grid or Watch Stage before stored settings answer. The
    // document-start cover stays up until this adds xvt-overlay-on or xvt-theater.
    const pendingNow = pendingWatchEntry();
    if (pendingNow) {
      ssDel(SS_PENDING);
      enabled = true;
      bootedWatch = true;
      enterTheaterFromPermalink(pendingNow);
    } else {
      applyVisibility();
    }
    loadSavedLibrary();
    loadMosaicLibrary();
    loadLibraryMeta();
    overlay.querySelector(".xvt-grid-wrap").addEventListener("scroll", onGridScroll, { passive: true });

    chrome.storage.local.get({
      ...STORE_DEFAULTS,
      xvtPinnedChannels: [],
      xvtAutoplay: true,
      xvtSleepChoice: "off",
      xvtBookmarksCollapsed: false,
      xvt_bookmark_folders_open: null,
      xvtXFolderBanner: "",
      xvtUpdateCheckedAt: 0,
      xvtUpdateRemote: "",
      xvtUpdateDismissed: "",
      xvtStudioPageSize: 30,
      xvtStudioTab: "content",
      xvtAutoTranslate: null,
      xvtAutoTranslateUserSet: null,
      xvtChromeMenus: null,
      xvtBookmarksSectionOpen: null,
      xvtViewMode: null
    }, (s) => {
      applyStoredUserPrefs(s);
      checkExtensionUpdate(s);
      ensureXFolders();
      const handed = takeSleepHandoff();
      if (handed.resume && handed.choice !== "off") {
        sleepActive = true;
        sleepRunning = handed.choice;
        sleepDeadline = handed.deadline || 0;
        ensureSleepTick();
      }
      renderPinnedBar();
      backfillPinnedProfiles();
      updateAutoplayBtn();
      updateSleepBtn();
      setBookmarksCollapsed(bookmarksCollapsed);
      restoreBookmarksSection();

      // Arrived on a permalink from a grid card? The early path above already
      // entered Watch Stage when the flag was in sessionStorage or the URL.
      if (bootedWatch) {
        enabled = true;
      } else {
        const pending = ssGet(SS_PENDING);
        const params = new URLSearchParams(location.search);
        if (pending && currentStatusId() === pending.id) {
          ssDel(SS_PENDING);
          enabled = true;
          enterTheaterFromPermalink(pending);
        } else if (params.get("xvt") === "theater" && currentStatusId()) {
          enabled = true;
          enterTheaterFromPermalink({ id: currentStatusId(), url: location.href.split("?")[0], from: null });
        } else {
          restoreGridIfNeeded();
        }
      }
      restoreViewMode();
      resumeChannelCapture();
      if (viewMode === "read" && currentStatusId()) {
        const openStatusPost = () => {
          const statusPost = readItems.get(currentStatusId());
          if (statusPost && readDetailId !== statusPost.id) openReadDetail(statusPost);
        };
        openStatusPost();
        setTimeout(openStatusPost, 800);
        setTimeout(openStatusPost, 2000);
      }
      restoreChromeMenus();
      restoreBookmarksSection();
      applyVisibility();
      applyPendingHomeTab();
      updateActiveChips();
      restoreStatsComments();
      scan();
      scanStatsComments();
      scheduleRender();
      refreshChannelMatches();
      applyViewChrome();
      if (mode === "grid") scheduleAutoFill(2500);
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.xvtEnabled) {
        setEnabled(changes.xvtEnabled.newValue !== false, false);
      }
      if (area === "local" && changes.xvtPinnedChannels) {
        pinnedChannels = normalizePinned(changes.xvtPinnedChannels.newValue);
        try { localStorage.setItem(LS_PINNED, JSON.stringify(pinnedChannels)); } catch { /* ignore */ }
        renderPinnedBar();
        updateWatchPinBtn();
        paintChannelLead();
        backfillPinnedProfiles();
      }
      if (area === "local" && changes.xvtAutoplay && !playAll) {
        autoplay = changes.xvtAutoplay.newValue !== false;
        try { localStorage.setItem(LS_AUTOPLAY, JSON.stringify(autoplay)); } catch { /* ignore */ }
        updateAutoplayBtn();
        if (!autoplay) cancelUpNext();
      }
      if (area === "local" && (changes.xvtAutoTranslate || changes.xvtAutoTranslateUserSet)) {
        const nextValue = changes.xvtAutoTranslate ? changes.xvtAutoTranslate.newValue : undefined;
        const nextSet = changes.xvtAutoTranslateUserSet ? changes.xvtAutoTranslateUserSet.newValue : true;
        applyAutoTranslate(autoTranslatePlan(nextValue, nextSet));
        try { localStorage.setItem(LS_AUTO_TRANSLATE, autoTranslate ? "1" : "0"); } catch { /* ignore */ }
        try { localStorage.setItem(LS_AUTO_TRANSLATE_SET, "1"); } catch { /* ignore */ }
      }
      if (area === "local" && changes.xvtChromeMenus) {
        chromeMenusExtensionStored = changes.xvtChromeMenus.newValue;
        if (!chromeMenusTouched) {
          mirrorChromeMenusOpen(changes.xvtChromeMenus.newValue === true);
          restoreChromeMenus();
        }
      }
      if (area === "local" && changes.xvtBookmarksSectionOpen) {
        bookmarksSectionExtensionStored = changes.xvtBookmarksSectionOpen.newValue;
        if (!bookmarksSectionTouched) {
          mirrorBookmarksSectionOpen(changes.xvtBookmarksSectionOpen.newValue === true);
          restoreBookmarksSection();
        }
      }
      if (area === "local" && changes.xvtViewMode && !prefTouched.xvtViewMode) {
        viewModeExtensionStored = changes.xvtViewMode.newValue;
        restoreViewMode();
        scan();
      }
      if (area === "local" && changes.xvtSleepChoice && !sleepActive && !sleepFade) {
        sleepChoice = sleepChoicePlan(changes.xvtSleepChoice.newValue);
        try { localStorage.setItem(LS_SLEEP_CHOICE, JSON.stringify(sleepChoice)); } catch { /* ignore */ }
        updateSleepBtn();
      }
      if ((area === "local" || area === "sync") && changes.xvtLibrary && changes.xvtLibrary.newValue) {
        const next = normalizeLibrary(changes.xvtLibrary.newValue);
        if (next.updatedAt !== library.updatedAt || libraryScore(next) !== libraryScore(library)) {
          library = pickNewerLibrary(library, next);
          renderSavedBar();
          refreshSaveAffordances();
          if (savedFilter) renderSavedView();
        }
      }
    });

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === "xvt-command-toggle") { toggle(); sendResponse({ enabled }); }
      return false;
    });

    // Watch X for newly rendered posts.
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target && m.target.id && String(m.target.id).startsWith("xvt")) continue;
        if (m.addedNodes.length || m.removedNodes.length) { scheduleScan(); scheduleCommentsScan(); scheduleStatsCommentsScan(); break; }
      }
      onRouteChange();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    document.addEventListener("pointerup", (e) => {
      if (mode !== "theater" || !documentFullscreenElement()) return;
      const target = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
      if (target && target.closest && target.closest("button, a, input, #xvt-watch-controls, #xvt-watch-meta, #xvt-theater-bar, #xvt-exit-fullscreen")) return;
      revealFullscreenChrome();
    }, true);
    document.addEventListener("pointerdown", noteFullscreenGesture, true);
    document.addEventListener("pointerdown", restoreWatchSoundOnGesture, true);
    document.addEventListener("keydown", restoreWatchSoundOnGesture, true);
    document.addEventListener("click", (e) => {
      noteWatchSoundControl(e);
      noteFullscreenGesture(e);
      leaveFullscreenFromClick(e);
    }, true);

    window.addEventListener("popstate", () => setTimeout(onRouteChange, 50));
    setInterval(onRouteChange, 700); // catches X's pushState navigations

    // Keyboard: Alt+V toggles, Esc closes Help / Comments, then leaves Theater.
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && searchFiltersOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeSearchFiltersPanel(false);
        return;
      }
      if (e.key === "Escape" && mosaicLightbox) {
        e.preventDefault();
        e.stopPropagation();
        closeMosaicLightbox();
        return;
      }
      if (e.key === "Escape" && mosaicPinMenu) {
        e.preventDefault();
        e.stopPropagation();
        closeMosaicPinMenu();
        return;
      }
      if (e.key === "Escape" && document.getElementById("xvt-pin-menu")) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById("xvt-pin-menu").remove();
        return;
      }
      if (e.key === "Escape" && document.getElementById("xvt-pin-confirm")) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById("xvt-pin-confirm").remove();
        return;
      }
      if (e.key === "Escape" && pinnedPanelOpen) {
        e.preventDefault();
        e.stopPropagation();
        closePinnedPanel();
        return;
      }
      if (e.key === "Escape" && document.getElementById("xvt-folder-confirm")) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById("xvt-folder-confirm").remove();
        return;
      }
      if (e.key === "Escape" && folderMenu && !folderMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeFolderMenu();
        return;
      }
      if (e.key === "Escape" && (appMenuOpen || savedOpen || sleepMenuOpen)) {
        e.preventDefault();
        e.stopPropagation();
        closeAppMenu();
        closeSavedPanel();
        closeSleepMenu();
        return;
      }
      if (e.key === "Escape" && saveMenu && !saveMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeSaveMenu();
        return;
      }
      if (e.key === "Escape" && folderPicker && !folderPicker.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeFolderPicker();
        return;
      }
      if (e.key === "Escape" && pluginsOpen) {
        e.preventDefault();
        e.stopPropagation();
        closePluginsModal();
        return;
      }
      if (e.key === "Escape" && helpOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeHelp();
        return;
      }
      if (e.key === "Escape" && libraryHelpOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeLibraryHelp();
        return;
      }
      if (e.key === "Escape" && libraryOpen && !readDetailId && !mosaicLightbox) {
        e.preventDefault();
        e.stopPropagation();
        closeLibraryPanel(true);
        return;
      }
      if (e.key === "Escape" && readDetailEscapeAction({
        lightbox: !!mosaicLightbox,
        pinMenu: !!mosaicPinMenu,
        saveMenu: !!(saveMenu && !saveMenu.hidden),
        helpOpen: !!helpOpen,
        folderMenu: !!(folderMenu && !folderMenu.hidden),
        detailOpen: !!readDetailId
      }) === "back-to-read") {
        e.preventDefault();
        e.stopPropagation();
        backToReadList();
        return;
      }
      const readNavAction = readDetailNavKeyAction({
        key: e.key,
        typing: isTyping(e.target),
        modalOpen: readDetailModalOpen(),
        detailOpen: viewMode === "read" && !!readDetailId
      });
      if (readNavAction === "prev" || readNavAction === "next") {
        e.preventDefault();
        e.stopPropagation();
        goReadDetailNav(readNavAction === "prev" ? -1 : 1);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyV" || e.key === "v" || e.key === "V" || e.key === "√")) {
        e.preventDefault();
        // Debounce in case the extension shortcut command also fires.
        const t = Date.now();
        if (t - (window.__xvtLastToggle || 0) > 400) { window.__xvtLastToggle = t; toggle(); }
        return;
      }
      if (fullscreenGuard && !isTyping(e.target) && (e.code === "Space" || e.key === "k" || e.key === "K")) {
        const video = stageVideo();
        fullscreenGuard.userPaused = !!(video && !video.paused);
      }
      if (mode === "theater" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !isTyping(e.target) && !helpOpen) {
        if (e.code === "KeyN") { e.preventDefault(); e.stopPropagation(); goQueue(1); return; }
        if (e.code === "KeyP") { e.preventDefault(); e.stopPropagation(); goQueue(-1); return; }
      }
      if (e.key === "Escape" && mode === "theater" && !isTyping(e.target)) {
        const escapePlan = escapeWhileWatchingPlan({
          inFullscreen: !!documentFullscreenElement(),
          commentsOpen
        });
        if (escapePlan.exitFullscreen) {
        e.preventDefault();
        leaveWatchFullscreen();
        return;
      }
        if (escapePlan.closeComments) { e.preventDefault(); closeComments(); return; }
        if (escapePlan.leaveWatch) exitTheater();
      }
    }, true);
  }

  // Wrap toggle so the command path shares the debounce.
  const origToggle = toggle;
  toggle = function () {
    const t = Date.now();
    if (t - (window.__xvtLastToggleCmd || 0) < 400) return;
    window.__xvtLastToggleCmd = t;
    origToggle();
  };

  if (typeof window !== "undefined") drainGraphqlCaptures();

  if (document.documentElement) init();
  else document.addEventListener("DOMContentLoaded", init, { once: true });
})();

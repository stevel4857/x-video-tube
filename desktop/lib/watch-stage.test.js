const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const contentPath = path.join(__dirname, "..", "..", "content.js");
const cssPath = path.join(__dirname, "..", "..", "content.css");
const content = fs.readFileSync(contentPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");

function loadPolicy() {
  const start = content.indexOf("/* WATCH_STAGE_POLICY_START */");
  const end = content.indexOf("/* WATCH_STAGE_POLICY_END */");
  assert.ok(start !== -1 && end > start, "watch-stage policy block missing");
  const body = content.slice(start + "/* WATCH_STAGE_POLICY_START */".length, end);
  return new Function(
    body + "\nreturn { theaterScrollPlan, playbackPlan, restagePlan, isPlayLabel, POSTER_CLICK_LOCK_MS, isStatusUrl, gridReturnUrl, rememberGridUrl, theaterPermalink, queuePermalinkPlan, exitTheaterPlan, fullscreenLabelKind, fullscreenControlPlan, escapeWhileWatchingPlan, fullscreenResumePlan, fullscreenPauseGuardPlan, exitFullscreenClickPlan, canonicalWatchPostUrl, watchShareButtonLabel, watchStageCoverPlan };"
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

const policy = loadPolicy();

test("an on-screen post is not scrolled and the feed is not jumped to the top", () => {
  assert.deepEqual(policy.theaterScrollPlan({ connected: true, needsScroll: false }), {
    jumpToTop: false,
    scrollByVisualDelta: false
  });
});

test("an off-screen mounted post is moved by its visual delta only", () => {
  assert.deepEqual(policy.theaterScrollPlan({ connected: true, needsScroll: true }), {
    jumpToTop: false,
    scrollByVisualDelta: true
  });
});

test("a detached post is not scrolled", () => {
  const plan = policy.theaterScrollPlan({ connected: false, needsScroll: true });
  assert.equal(plan.jumpToTop, false);
  assert.equal(plan.scrollByVisualDelta, false);
});

test("a poster Play control is clicked once and video.play is not called", () => {
  const first = policy.playbackPlan({
    hasVideo: false,
    hasPlayControl: true,
    msSincePlayClick: policy.POSTER_CLICK_LOCK_MS + 1,
    paused: true,
    muted: true,
    volume: 0
  });
  assert.deepEqual(first, { clickPlay: true, play: false, unmute: false });

  for (const ms of [0, 250, 700, 1500, policy.POSTER_CLICK_LOCK_MS - 1]) {
    const again = policy.playbackPlan({
      hasVideo: false,
      hasPlayControl: true,
      msSincePlayClick: ms,
      paused: true,
      muted: true,
      volume: 0
    });
    assert.equal(again.clickPlay, false, "clicked again at " + ms + "ms");
    assert.equal(again.play, false, "play() at " + ms + "ms");
  }
});

test("a paused video plays and unmutes, and a playing one is left alone", () => {
  const paused = policy.playbackPlan({
    hasVideo: true, paused: true, muted: true, volume: 0, hasPlayControl: true, msSincePlayClick: 0
  });
  assert.equal(paused.clickPlay, false);
  assert.equal(paused.play, true);
  assert.equal(paused.unmute, true);

  // Timeline autoplay is already running, just muted. Don't call play() again.
  const muted = policy.playbackPlan({
    hasVideo: true, paused: false, muted: true, volume: 1, hasPlayControl: false, msSincePlayClick: 0
  });
  assert.deepEqual(muted, { clickPlay: false, play: false, unmute: true });

  const settled = policy.playbackPlan({
    hasVideo: true, paused: false, muted: false, volume: 1, hasPlayControl: true, msSincePlayClick: 0
  });
  assert.deepEqual(settled, { clickPlay: false, play: false, unmute: false });
});

test("play labels match X's Play control and ignore pause, replay, and playback menus", () => {
  for (const label of ["Play", "Play video", "Play this video", "  PLAY  "]) {
    assert.equal(policy.isPlayLabel(label), true, label);
  }
  for (const label of ["Pause", "Pause video", "Replay", "Playback speed", "Unmute", "Add to playlist", "", null]) {
    assert.equal(policy.isPlayLabel(label), false, String(label));
  }
});

test("a settled player is not restaged, and a swap retargets without clearing first", () => {
  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: true, sameTarget: true, samePlayer: true,
    stagedAttr: true, hasVideo: true, innerStaged: true
  }), "skip");

  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: true, sameTarget: true, samePlayer: false,
    stagedAttr: false, hasVideo: true, innerStaged: false
  }), "retarget");

  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: true, sameTarget: true, samePlayer: true,
    stagedAttr: true, hasVideo: true, innerStaged: false
  }), "tag-inners");
});

test("a poster shell is marked once, then left alone until a player exists", () => {
  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: false, sameTarget: false, samePlayer: false,
    stagedAttr: false, hasVideo: false, innerStaged: false
  }), "mark-only");
  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: false, sameTarget: true, samePlayer: false,
    stagedAttr: false, hasVideo: false, innerStaged: true
  }), "skip");
});

test("a disconnected article is looked up instead of clearing the stage", () => {
  assert.equal(policy.restagePlan({
    articleConnected: false, hasPlayer: true, sameTarget: true, samePlayer: true,
    stagedAttr: true, hasVideo: true, innerStaged: true
  }), "lookup");
});

test("opening a lower on-screen poster does not loop play or restage", () => {
  const scroll = policy.theaterScrollPlan({ connected: true, needsScroll: false });
  assert.equal(scroll.jumpToTop, false);
  assert.equal(scroll.scrollByVisualDelta, false);

  const click = policy.playbackPlan({
    hasVideo: false, hasPlayControl: true, msSincePlayClick: 10_000,
    paused: true, muted: true, volume: 0
  });
  assert.equal(click.clickPlay, true);
  assert.equal(click.play, false);

  const start = policy.playbackPlan({
    hasVideo: true, hasPlayControl: false, msSincePlayClick: 800,
    paused: true, muted: true, volume: 1
  });
  assert.equal(start.play, true);
  assert.equal(start.unmute, true);

  const settledPlay = policy.playbackPlan({
    hasVideo: true, hasPlayControl: false, msSincePlayClick: 1500,
    paused: false, muted: false, volume: 1
  });
  assert.deepEqual(settledPlay, { clickPlay: false, play: false, unmute: false });
  assert.equal(policy.restagePlan({
    articleConnected: true, hasPlayer: true, sameTarget: true, samePlayer: true,
    stagedAttr: true, hasVideo: true, innerStaged: true
  }), "skip");
});

test("watch-stage entry does not jump the timeline or force layout while marks are down", () => {
  const guarded = [
    "revealTheaterArticle",
    "enterTheaterHere",
    "switchWatchTo",
    "markTheaterTarget",
    "stageWithoutGap",
    "scheduleSoundRetries",
    "refreshTheaterTarget",
    "playWithSound",
    "waitForPlayerThenPlay"
  ];
  for (const name of guarded) {
    const body = fnBody(content, name);
    assert.doesNotMatch(body, /scrollTo\s*\(/, name + " jumps the feed");
    assert.doesNotMatch(body, /scrollIntoView\s*\(/, name + " uses scrollIntoView");
    assert.doesNotMatch(body, /getComputedStyle\s*\(/, name + " forces layout");
    assert.doesNotMatch(body, /clearStage\s*\(/, name + " strips stage marks");
    assert.doesNotMatch(body, /clearTheaterMarks\s*\(/, name + " strips theater marks");
  }
  assert.match(fnBody(content, "clearTheaterMarks"), /clearStage\s*\(/);
  assert.match(fnBody(content, "playWithSound"), /clickPosterPlay\s*\(/);
  assert.match(fnBody(content, "waitForPlayerThenPlay"), /clickPosterPlay\s*\(/);
  assert.match(fnBody(content, "revealTheaterArticle"), /theaterScrollPlan\s*\(/);
  assert.match(fnBody(content, "markTheaterTarget"), /restagePlan\s*\(/);
  assert.match(fnBody(content, "markTheaterTarget"), /stagePlayer && !article\.contains\(stagePlayer\)/);
  assert.match(fnBody(content, "refreshTheaterTarget"), /findArticleById\(theaterId\)/);
  assert.equal(content.includes("function tryPlay("), false);
  assert.equal(content.includes("function stageThePlayer("), false);
  assert.equal(content.includes("function expandTheaterPlayer("), false);
});

test("autoplay and next return to the original grid instead of the previous video", () => {
  const grid = "https://x.com/stevenknowsweb";
  const videos = [
    "https://x.com/stevenknowsweb/status/101",
    "https://x.com/stevenknowsweb/status/102",
    "https://x.com/stevenknowsweb/status/103"
  ];
  let theaterFrom = null;
  let pageUrl = grid;
  let onStatus = false;
  const history = [grid];

  videos.forEach((target, i) => {
    const plan = policy.queuePermalinkPlan({
      theaterFrom,
      pageUrl,
      onStatusPage: onStatus,
      targetUrl: target,
      queueHop: i > 0
    });
    assert.equal(plan.from, grid, "grid url on hop " + i);
    assert.equal(policy.isStatusUrl(plan.from), false, "from is a post on hop " + i);
    assert.equal(plan.url, target + "?xvt=theater");
    if (i === 0) {
      assert.equal(plan.method, "assign");
      assert.equal(plan.saveGrid, true);
      history.push(plan.url);
    } else {
      assert.equal(plan.method, "replace");
      assert.equal(plan.saveGrid, false);
      history[history.length - 1] = plan.url;
    }
    theaterFrom = plan.from;
    pageUrl = plan.url;
    onStatus = true;
  });

  assert.deepEqual(history, [grid, videos[2] + "?xvt=theater"]);
  const exit = policy.exitTheaterPlan({
    onPermalink: true,
    from: theaterFrom,
    historyLength: 9,
    referrerSameHost: true
  });
  assert.deepEqual(exit, { method: "replace", url: grid });
});

test("theaterFrom stays the original grid across queue hops", () => {
  const grids = [
    "https://x.com/home",
    "https://x.com/search?q=from%3Astevenknowsweb+filter%3Anative_video&f=live"
  ];
  for (const grid of grids) {
    let from = policy.rememberGridUrl(null, grid);
    assert.equal(policy.isStatusUrl(from), false, grid);
    for (const status of [
      "https://x.com/stevenknowsweb/status/201",
      "https://x.com/stevenknowsweb/status/202?xvt=theater",
      "https://twitter.com/stevenknowsweb/status/203"
    ]) {
      from = policy.rememberGridUrl(from, status);
      assert.equal(policy.isStatusUrl(from), false, status);
      assert.equal(new URL(from).pathname, new URL(grid).pathname, grid);
    }
    assert.equal(policy.gridReturnUrl(from), from);
  }
  assert.equal(policy.gridReturnUrl("https://x.com/home?xvt=theater"), "https://x.com/home");
  assert.equal(policy.gridReturnUrl("https://x.com/a/status/1"), null);
  assert.equal(policy.rememberGridUrl("https://x.com/a/status/1", "https://x.com/b/status/2"), null);
});

test("exit goes straight to a saved feed and only uses back with no feed url", () => {
  assert.deepEqual(policy.exitTheaterPlan({
    onPermalink: true,
    from: "https://x.com/home",
    historyLength: 6,
    referrerSameHost: true
  }), { method: "replace", url: "https://x.com/home" });

  const statusFrom = policy.exitTheaterPlan({
    onPermalink: true,
    from: "https://x.com/stevenknowsweb/status/102?xvt=theater",
    historyLength: 6,
    referrerSameHost: true
  });
  assert.equal(statusFrom.method, "back");
  assert.equal(statusFrom.url, null);

  assert.deepEqual(policy.exitTheaterPlan({
    onPermalink: false,
    from: "https://x.com/home",
    historyLength: 4,
    referrerSameHost: true
  }), { method: "stay", url: null });

  assert.equal(policy.exitTheaterPlan({
    onPermalink: true,
    from: null,
    historyLength: 2,
    referrerSameHost: true
  }).method, "back");
  assert.equal(policy.exitTheaterPlan({
    onPermalink: true,
    from: null,
    historyLength: 2,
    referrerSameHost: false
  }).method, "stay");
});

test("queue hops replace history and the first leave from the grid does not", () => {
  const fromFeed = policy.queuePermalinkPlan({
    theaterFrom: null,
    pageUrl: "https://x.com/home",
    onStatusPage: false,
    targetUrl: "https://x.com/a/status/1",
    queueHop: true
  });
  assert.equal(fromFeed.method, "assign");
  assert.equal(fromFeed.from, "https://x.com/home");
  assert.equal(fromFeed.saveGrid, true);

  const hop = policy.queuePermalinkPlan({
    theaterFrom: "https://x.com/home",
    pageUrl: "https://x.com/a/status/1?xvt=theater",
    onStatusPage: true,
    targetUrl: "https://x.com/b/status/2",
    queueHop: true
  });
  assert.equal(hop.method, "replace");
  assert.equal(hop.from, "https://x.com/home");
  assert.equal(hop.saveGrid, false);

  const go = fnBody(content, "goQueue");
  const moved = fnBody(content, "moveToQueueIndex");
  const switched = fnBody(content, "switchWatchTo");
  const exit = fnBody(content, "exitTheater");
  assert.match(go, /moveToQueueIndex\s*\(/);
  assert.match(moved, /queueHop:\s*true/);
  assert.doesNotMatch(go, /location\.assign\s*\(/);
  assert.doesNotMatch(moved, /location\.assign\s*\(/);
  assert.doesNotMatch(switched, /location\.assign\s*\(/);
  assert.match(switched, /queueHop:\s*true/);
  assert.match(fnBody(content, "openWatchPermalink"), /queuePermalinkPlan\s*\(/);
  assert.match(fnBody(content, "openWatchPermalink"), /navigateApp\(plan\.url, "replace"\)/);
  assert.match(fnBody(content, "navigateApp"), /location\.replace\s*\(/);
  assert.match(fnBody(content, "navigateApp"), /rememberCoverNext\s*\(/);
  assert.match(exit, /exitTheaterPlan\s*\(/);
  assert.match(exit, /navigateApp\(plan\.url, "replace"\)/);
  assert.doesNotMatch(exit, /history\.length\s*>\s*1/);
  assert.match(fnBody(content, "enterTheaterFromPermalink"), /gridReturnUrl\s*\(/);
});

test("stage target is a data attribute so X replacing className cannot drop it", () => {
  assert.match(content, /setAttribute\("data-xvt-theater-target", "1"\)/);
  assert.match(content, /setAttribute\("data-xvt-theater-cell", "1"\)/);
  assert.match(css, /\[data-xvt-theater-target\]/);
  assert.match(css, /\[data-xvt-theater-cell\]/);
  assert.doesNotMatch(css, /\.xvt-theater-target\b/);
  assert.doesNotMatch(css, /\.xvt-theater-cell\b/);
  assert.match(css, /position:\s*fixed\s*!important/);
});

test("fullscreen uses X's own control and keeps a playing video playing", () => {
  assert.equal(policy.fullscreenLabelKind("Fullscreen"), "enter");
  assert.equal(policy.fullscreenLabelKind("Full screen"), "enter");
  assert.equal(policy.fullscreenLabelKind("Exit fullscreen"), "exit");
  assert.equal(policy.fullscreenLabelKind("Exit full screen"), "exit");
  assert.equal(policy.fullscreenLabelKind("Pause"), "");

  const enter = policy.fullscreenControlPlan({ inFullscreen: false, wasPlaying: true });
  assert.equal(enter.action, "enter-api");
  assert.equal(enter.resume, true);
  assert.equal(enter.leaveWatch, false);

  const exit = policy.fullscreenControlPlan({ inFullscreen: true, wasPlaying: true });
  assert.equal(exit.action, "exit-api");
  assert.equal(exit.leaveWatch, false);
  assert.equal(policy.fullscreenControlPlan({ inFullscreen: false, wasPlaying: false }).resume, false);
});

test("escape leaves fullscreen without leaving Watch Stage, and playback resumes in place", () => {
  const watching = policy.escapeWhileWatchingPlan({ inFullscreen: true, commentsOpen: false });
  assert.equal(watching.exitFullscreen, true);
  assert.equal(watching.leaveWatch, false);

  const comments = policy.escapeWhileWatchingPlan({ inFullscreen: false, commentsOpen: true });
  assert.equal(comments.closeComments, true);
  assert.equal(comments.leaveWatch, false);

  const grid = policy.escapeWhileWatchingPlan({ inFullscreen: false, commentsOpen: false });
  assert.equal(grid.leaveWatch, true);
  assert.equal(grid.exitFullscreen, false);

  const held = policy.fullscreenResumePlan({ wasPlaying: true, paused: true, currentTime: 12, savedTime: 12.4 });
  assert.deepEqual(held, { play: true, restoreTime: false });
  const restarted = policy.fullscreenResumePlan({ wasPlaying: true, paused: true, currentTime: 0, savedTime: 12.4 });
  assert.deepEqual(restarted, { play: true, restoreTime: true });
  const stillPlaying = policy.fullscreenResumePlan({ wasPlaying: true, paused: false, currentTime: 4, savedTime: 4 });
  assert.deepEqual(stillPlaying, { play: false, restoreTime: false });
  const userPaused = policy.fullscreenResumePlan({ wasPlaying: false, paused: true, currentTime: 4, savedTime: 4 });
  assert.equal(userPaused.play, false);

  const xPausedInFullscreen = policy.fullscreenPauseGuardPlan({
    wasPlaying: true, userPaused: false, ended: false, inFullscreen: true, msSinceChange: 900, paused: true
  });
  assert.equal(xPausedInFullscreen.play, true);
  const viewerPaused = policy.fullscreenPauseGuardPlan({
    wasPlaying: true, userPaused: true, ended: false, inFullscreen: true, msSinceChange: 900, paused: true
  });
  assert.equal(viewerPaused.play, false);
  const leaving = policy.fullscreenPauseGuardPlan({
    wasPlaying: true, userPaused: false, ended: false, inFullscreen: false, msSinceChange: 200, paused: true
  });
  assert.equal(leaving.play, true);
  const settled = policy.fullscreenPauseGuardPlan({
    wasPlaying: true, userPaused: false, ended: false, inFullscreen: false, msSinceChange: 2000, paused: true
  });
  assert.equal(settled.play, false);
  assert.match(content, /fullscreenPauseGuardPlan\s*\(/);
  assert.match(content, /video\.addEventListener\("pause"/);

  assert.match(fnBody(content, "toggleTheaterFullscreen"), /fullscreenControlPlan\s*\(/);
  assert.match(fnBody(content, "toggleTheaterFullscreen"), /requestStageFullscreen\s*\(/);
  assert.match(fnBody(content, "requestStageFullscreen"), /requestFullscreen/);
  assert.match(content, /class: "xvt-btn xvt-full-btn"/);
  assert.match(content, /text: "Fullscreen"/);
  assert.match(content, /prevBtn,\s*nextBtn,\s*queuePos,\s*autoplayBtn,\s*sleepBtn,\s*theaterFull/);
  assert.match(content, /class: "xvt-btn xvt-autoplay-btn"/);
  assert.doesNotMatch(fnBody(content, "buildAppMenu"), /autoplayBtn/);
  assert.match(fnBody(content, "updateAutoplayBtn"), /"Autoplay on"/);
  assert.match(fnBody(content, "updateAutoplayBtn"), /"Autoplay off"/);
  assert.match(fnBody(content, "updateAutoplayBtn"), /aria-pressed/);
  assert.match(fnBody(content, "updateAutoplayBtn"), /xvt-active/);
  assert.match(content, /xvtAutoplay/);
  assert.match(css, /\.xvt-autoplay-btn\.xvt-active\s*\{[^}]*background:\s*var\(--xvt-accent\)/);
  assert.match(fnBody(content, "refreshTheaterTarget"), /documentFullscreenElement\s*\(/);
  assert.match(content, /fullscreenchange/);
  assert.match(content, /escapeWhileWatchingPlan\s*\(/);
  assert.match(fnBody(content, "fullscreenTarget"), /player\.contains\(video\)/);
  assert.match(css, /:fullscreen[\s\S]{0,900}display:\s*block\s*!important/);
  assert.match(css, /:fullscreen video[\s\S]{0,800}position:\s*absolute\s*!important/);
  assert.match(css, /:fullscreen video[\s\S]{0,900}object-fit:\s*contain\s*!important/);
  assert.match(css, /:fullscreen video[\s\S]{0,900}opacity:\s*1\s*!important/);
  assert.match(css, /video:fullscreen[\s\S]{0,240}position:\s*fixed\s*!important/);
  assert.doesNotMatch(css, /:fullscreen video[\s\S]{0,400}position:\s*static/);

  const covered = policy.exitFullscreenClickPlan({ inFullscreen: true, hitExitControl: true, hitCornerButton: false, targetIsExit: false });
  assert.deepEqual(covered, { exit: true, stopEvent: true });
  const ownButton = policy.exitFullscreenClickPlan({ inFullscreen: true, hitExitControl: true, hitCornerButton: true, targetIsExit: true });
  assert.deepEqual(ownButton, { exit: true, stopEvent: true });
  const corner = policy.exitFullscreenClickPlan({ inFullscreen: true, hitExitControl: false, hitCornerButton: true });
  assert.equal(corner.exit, true);
  const videoClick = policy.exitFullscreenClickPlan({ inFullscreen: true, hitExitControl: false, hitCornerButton: false });
  assert.equal(videoClick.exit, false);
  assert.equal(policy.exitFullscreenClickPlan({ inFullscreen: false, hitExitControl: true }).exit, false);
  assert.match(content, /leaveFullscreenFromClick\s*\(/);
  assert.match(content, /exitFullscreen\s*\|\|\s*document\.webkitExitFullscreen/);
  assert.match(content, /id: "xvt-exit-fullscreen"/);
  assert.match(content, /text: "Exit fullscreen"/);
  assert.match(fnBody(content, "syncWatchChromeFullscreen"), /watchFullCtrl/);
  assert.match(fnBody(content, "syncWatchChromeFullscreen"), /Exit fullscreen/);
  assert.match(fnBody(content, "leaveWatchFullscreen"), /exitStageFullscreen/);
  assert.match(fnBody(content, "exitStageFullscreen"), /XvtAndroid/);
  assert.match(fnBody(content, "revealFullscreenChrome"), /xvt-fullscreen-chrome/);
  assert.match(css, /#xvt-exit-fullscreen/);
});

test("Watch Stage Copy link uses the canonical X post URL and a Copied label", () => {
  assert.equal(
    policy.canonicalWatchPostUrl({ url: "https://x.com/ada/status/111?xvt=theater" }),
    "https://x.com/ada/status/111"
  );
  assert.equal(
    policy.canonicalWatchPostUrl({ url: "https://twitter.com/ada/status/111#frag" }),
    "https://x.com/ada/status/111"
  );
  assert.equal(
    policy.canonicalWatchPostUrl({ handle: "@grace", id: "222" }),
    "https://x.com/grace/status/222"
  );
  assert.equal(policy.canonicalWatchPostUrl({ id: "333" }), "https://x.com/i/status/333");
  assert.equal(policy.canonicalWatchPostUrl({}), "");
  assert.equal(policy.watchShareButtonLabel(false), "Copy link");
  assert.equal(policy.watchShareButtonLabel(true), "Copied");
  assert.match(content, /id: "xvt-watch-share"/);
  assert.match(content, /text: "Copy link"/);
  assert.match(content, /watchLikeBtn, watchSaveBtn, watchBookmarkBtn, watchRemoveBtn, watchShareBtn, watchFullLinkBtn/);
  assert.match(fnBody(content, "copyWatchPostLink"), /navigator\.clipboard\.writeText/);
  assert.match(fnBody(content, "copyWatchPostLink"), /copyTextFallback/);
  assert.match(fnBody(content, "copyWatchPostLink"), /canonicalWatchPostUrl|currentWatchShareUrl/);
  assert.match(fnBody(content, "flashWatchShareCopied"), /Copied|watchShareButtonLabel/);
  assert.match(fnBody(content, "syncWatchMetaFullscreen"), /xvt-in-fullscreen/);
  assert.match(css, /#xvt-watch-share/);
  assert.match(css, /#xvt-watch-meta\.xvt-in-fullscreen/);
  const ui = content.slice(content.indexOf("watchShareBtn = el"), content.indexOf("watchShareBtn = el") + 700);
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
});

test("Watch Stage hides a leftover picture cover only after frames are rendering", () => {
  assert.deepEqual(policy.watchStageCoverPlan({ playing: false, readyState: 4, currentTime: 0 }), { hideCover: false });
  assert.deepEqual(policy.watchStageCoverPlan({ playing: true, readyState: 1, currentTime: 0 }), { hideCover: false });
  assert.deepEqual(policy.watchStageCoverPlan({ playing: true, readyState: 4, currentTime: 1.2 }), { hideCover: true });
  assert.deepEqual(policy.watchStageCoverPlan({ playing: true, frameRendered: true }), { hideCover: true });
  assert.deepEqual(policy.watchStageCoverPlan({ playing: true, timedOut: true }), { hideCover: true });
  assert.match(content, /requestVideoFrameCallback/);
  assert.match(fnBody(content, "revealWatchStagePicture"), /watchStageCoverPlan\s*\(/);
  assert.match(fnBody(content, "playWithSound"), /revealWatchStagePicture\s*\(/);
  assert.match(fnBody(content, "isWatchStageCover"), /Video thumbnail/);
  assert.match(fnBody(content, "clearStage"), /data-xvt-cover-hidden/);
});

test("Watch card captions expand over the video and Open on X uses the shared in-app opener", () => {
  assert.match(content, /class: "xvt-card-caption"/);
  assert.match(content, /toggleCardCaption\(card\)/);
  assert.match(content, /collapseCardCaptions\(\)/);
  assert.match(content, /root\.querySelectorAll\("\.xvt-card-caption"\)/);
  assert.match(css, /repeat\(auto-fill, minmax\(280px, 1fr\)\)/);
  assert.doesNotMatch(css, /content: "Full"/);
  assert.match(css, /\.xvt-card-caption \{/);
  assert.match(content, /function openOnXSurface\(/);
  assert.match(content, /openOnXWindow\(href\)/);
  assert.match(content, /window\.open\(href, "xvt-open-on-x"/);
  assert.match(content, /XvtAndroid/);
  const captionClick = content.slice(content.indexOf("title.addEventListener(\"click\""), content.indexOf("title.addEventListener(\"click\"") + 220);
  assert.match(captionClick, /stopPropagation/);
  assert.doesNotMatch(captionClick, /openTheater/);
  assert.match(content, /xvt-card-caption:not\(\[hidden\]\)/);
  assert.match(content, /openTheater\(item\);/);
  assert.match(css, /\.xvt-card-caption\[hidden\] \{ display: none !important; pointer-events: none !important; \}/);
  assert.match(content, /xvt-watch-caption-open/);
  assert.match(css, /\.xvt-watch-caption\.xvt-watch-caption-open/);
});

test("Watch Stage ancestors drop isolation so the picture paints above the backdrop", () => {
  const start = css.indexOf('html.xvt-theater [data-xvt-stage-ancestor="1"]');
  const block = css.slice(start, css.indexOf("}", start) + 1);
  assert.match(block, /isolation:\s*auto\s*!important/);
  assert.match(block, /z-index:\s*auto\s*!important/);
  assert.match(block, /opacity:\s*1\s*!important/);
  assert.match(css, /#xvt-watch-backdrop[\s\S]{0,180}z-index:\s*2147483002/);
  assert.match(css, /\[data-xvt-stage-player="1"\][\s\S]{0,500}z-index:\s*2147483005/);
  assert.match(content, /data-xvt-stage-ancestor/);
});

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
    body + "\nreturn { theaterScrollPlan, playbackPlan, restagePlan, isPlayLabel, POSTER_CLICK_LOCK_MS };"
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
  assert.equal(content.includes("function tryPlay("), false);
  assert.equal(content.includes("function stageThePlayer("), false);
  assert.equal(content.includes("function expandTheaterPlayer("), false);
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

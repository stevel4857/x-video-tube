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
    body + "\nreturn { playbackPlan, watchSoundPrefPlan, watchSoundHandoffPlan, watchSoundTogglePlan, watchSoundUserChangePlan, soundControlKind, WATCH_SOUND_SETTLE_MS };"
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

function simulateAutoplayAdvance(pref, nextStart, extra) {
  const handoff = policy.watchSoundHandoffPlan(Object.assign({
    pref,
    nextMuted: nextStart.muted,
    nextVolume: nextStart.volume,
    nextPaused: nextStart.paused !== false,
    autoplay: true
  }, extra || {}));
  return {
    pref: policy.watchSoundPrefPlan(pref),
    next: {
      muted: handoff.muted,
      volume: handoff.volume,
      play: handoff.play,
      unmute: handoff.unmute,
      mute: handoff.mute,
      showPill: handoff.showPill
    },
    keepPreference: handoff.keepPreference
  };
}

test("sound on stays unmuted when autoplay advances to the next video", () => {
  const pref = policy.watchSoundPrefPlan({ muted: false, volume: 0.65 });
  const xStartsMuted = { muted: true, volume: 1, paused: true };
  const result = simulateAutoplayAdvance(pref, xStartsMuted);

  assert.equal(result.keepPreference, true);
  assert.equal(result.pref.muted, false);
  assert.equal(result.next.muted, false);
  assert.equal(result.next.unmute, true);
  assert.equal(result.next.mute, false);
  assert.equal(result.next.volume, 0.65);
  assert.equal(result.next.showPill, false);

  const playing = policy.playbackPlan({
    hasVideo: true,
    paused: false,
    muted: false,
    volume: 0.65,
    preferMuted: false,
    preferVolume: 0.65
  });
  assert.equal(playing.unmute, false);
  assert.equal(playing.play, false);
});

test("sound off stays muted when autoplay advances to the next video", () => {
  const pref = policy.watchSoundPrefPlan({ muted: true, volume: 0.8 });
  const xStartsUnmuted = { muted: false, volume: 1, paused: true };
  const result = simulateAutoplayAdvance(pref, xStartsUnmuted);

  assert.equal(result.keepPreference, true);
  assert.equal(result.pref.muted, true);
  assert.equal(result.next.muted, true);
  assert.equal(result.next.mute, true);
  assert.equal(result.next.unmute, false);
  assert.equal(result.next.volume, 0.8);
  assert.equal(result.next.showPill, false);

  const plan = policy.playbackPlan({
    hasVideo: true,
    paused: true,
    muted: true,
    volume: 0,
    preferMuted: true,
    preferVolume: 0.8
  });
  assert.equal(plan.unmute, false);
  assert.equal(plan.play, true);
});

test("toggling mute or unmute during playback, including fullscreen, updates the next video", () => {
  let pref = policy.watchSoundPrefPlan({ muted: false, volume: 1 });

  pref = policy.watchSoundTogglePlan({ pref, muted: true, fullscreen: true });
  assert.equal(pref.muted, true);
  let next = simulateAutoplayAdvance(pref, { muted: true, volume: 1, paused: true }, { fullscreen: true });
  assert.equal(next.next.muted, true);
  assert.equal(next.next.unmute, false);

  pref = policy.watchSoundTogglePlan({ pref, muted: false, fullscreen: true });
  assert.equal(pref.muted, false);
  next = simulateAutoplayAdvance(pref, { muted: true, volume: 1, paused: true }, { fullscreen: true });
  assert.equal(next.next.muted, false);
  assert.equal(next.next.unmute, true);
  assert.equal(next.next.volume, 1);

  const userMute = policy.watchSoundUserChangePlan({
    muted: true,
    volume: 1,
    soundControl: true,
    fullscreen: true
  });
  assert.equal(userMute.remember, true);
  assert.equal(userMute.pref.muted, true);

  const userUnmute = policy.watchSoundUserChangePlan({
    muted: false,
    volume: 0.4,
    soundControl: true,
    fullscreen: true
  });
  assert.equal(userUnmute.remember, true);
  assert.equal(userUnmute.pref.muted, false);
  assert.equal(userUnmute.pref.volume, 0.4);
});

test("a blocked unmuted autoplay keeps the preferred sound-on state", () => {
  const pref = policy.watchSoundPrefPlan({ muted: false, volume: 1 });
  const blocked = policy.watchSoundHandoffPlan({
    pref,
    nextMuted: true,
    nextVolume: 1,
    nextPaused: true,
    autoplayBlocked: true
  });
  assert.equal(blocked.muted, true);
  assert.equal(blocked.showPill, true);
  assert.equal(blocked.keepPreference, true);
  assert.equal(blocked.preferMuted, false);

  const fallback = policy.watchSoundUserChangePlan({
    muted: true,
    volume: 1,
    autoplayBlocked: true,
    inSettle: true
  });
  assert.equal(fallback.remember, false);

  const xRemute = policy.watchSoundUserChangePlan({
    muted: true,
    volume: 1,
    inSettle: true
  });
  assert.equal(xRemute.remember, false);
});

test("Watch Stage applies remembered sound on autoplay, next, and fullscreen", () => {
  assert.equal(policy.soundControlKind("Unmute"), "unmute");
  assert.equal(policy.soundControlKind("Mute"), "mute");
  assert.equal(policy.soundControlKind("Play"), "");
  assert.ok(policy.WATCH_SOUND_SETTLE_MS >= 1500);

  assert.match(fnBody(content, "playWithSound"), /preferMuted/);
  assert.match(fnBody(content, "playWithSound"), /applyWatchSoundPreference/);
  assert.match(fnBody(content, "playWithSound"), /watchSoundAutoplayBlocked/);
  assert.match(fnBody(content, "playWithSound"), /watchSoundPref\.muted/);
  assert.doesNotMatch(fnBody(content, "playWithSound"), /video\.volume = 1\.0/);

  assert.match(fnBody(content, "switchWatchTo"), /beginWatchSoundSettle/);
  assert.match(fnBody(content, "switchWatchTo"), /playWithSound/);
  assert.match(fnBody(content, "switchWatchTo"), /handoffWatchFullscreen/);
  assert.match(fnBody(content, "moveToQueueIndex"), /captureWatchSoundFromVideo/);
  assert.match(fnBody(content, "onVideoFinished"), /captureWatchSoundFromVideo/);
  assert.match(fnBody(content, "openWatchPermalink"), /saveWatchSoundPref/);
  assert.match(fnBody(content, "enterTheaterFromPermalink"), /loadWatchSoundPref/);
  assert.match(fnBody(content, "onFullscreenChange"), /applyWatchSoundPreference/);
  assert.match(fnBody(content, "onFullscreenChange"), /bindWatchSoundVideo/);
  assert.match(content, /noteWatchSoundControl/);
  assert.match(content, /restoreWatchSoundOnGesture/);
  assert.match(content, /id: "xvt-watch-controls"/);
  assert.match(content, /function toggleWatchMute\(/);
  assert.match(content, /function toggleWatchPlayback\(/);
  assert.match(css, /#xvt-watch-controls/);
  assert.match(fnBody(content, "restoreWatchSoundOnGesture"), /video\.muted/);
  assert.match(fnBody(content, "restoreWatchSoundOnGesture"), /watchSoundGestureDone/);
  assert.match(fnBody(content, "restoreWatchSoundOnGesture"), /#xvt-watch-controls/);
  assert.match(fnBody(content, "noteWatchSoundControl"), /#xvt-watch-controls/);
  assert.match(fnBody(content, "toggleWatchMute"), /watchSoundGestureDone/);
  assert.match(css, /@media \(max-width: 480px\) \{[\s\S]*#xvt-watch-controls \.xvt-watch-volume \{ display: none; \}/);
  assert.match(content, /xvt:watchSound/);
  assert.match(css, /#xvt-sound-pill\.xvt-in-fullscreen/);

  const ui = [
    fnBody(content, "playWithSound"),
    fnBody(content, "watchSoundHandoffPlan"),
    fnBody(content, "noteWatchSoundControl")
  ].join("\n");
  assert.doesNotMatch(ui, /YouTube|Pinterest|TikTok|Reddit/i);
});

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
    body + "\nreturn { playAllPlan, queueStepPlan, advanceEnabled, positionLabel, postLooksUnavailable, sleepChoicePlan, sleepButtonView, sleepShouldStartFade, sleepFadePlan, sleepHandoffPlan };"
  )();
}

const api = loadFeatures();

function video(id) {
  return { id, url: "https://x.com/ada/status/" + id, name: "Video " + id };
}

test("Play All keeps list order, drops duplicates and unavailable posts, and can shuffle", () => {
  const list = [video("1"), video("2"), { id: "2", url: "https://x.com/ada/status/2" }, { id: "3", unavailable: true }, video("4")];
  const straight = api.playAllPlan(list, {});
  assert.equal(straight.playAll, true);
  assert.deepEqual(straight.queue.map((row) => row.id), ["1", "2", "4"]);
  assert.equal(straight.index, 0);

  const empty = api.playAllPlan([], { shuffle: true });
  assert.equal(empty.playAll, false);
  assert.equal(empty.index, -1);

  const many = ["1", "2", "3", "4", "5", "6"].map(video);
  const once = api.playAllPlan(many, { shuffle: true, seed: 7 });
  const twice = api.playAllPlan(many, { shuffle: true, seed: 7 });
  assert.deepEqual(once.queue.map((row) => row.id), twice.queue.map((row) => row.id));
  assert.notDeepEqual(once.queue.map((row) => row.id), ["1", "2", "3", "4", "5", "6"]);
});

test("the queue advances through Play All, skips deleted posts, and stops at the end", () => {
  const ids = ["a", "b", "c", "d"];
  const base = { ids, unavailable: ["b"], playAll: true, advance: true, autoplay: false };

  assert.equal(api.advanceEnabled({ playAll: true, advance: true, autoplay: false }), true);
  assert.equal(api.advanceEnabled({ playAll: true, advance: false, autoplay: true }), false);
  assert.equal(api.advanceEnabled({ playAll: false, autoplay: false }), false);

  const next = api.queueStepPlan(Object.assign({}, base, { index: 0, delta: 1, manual: false }));
  assert.deepEqual(next, { action: "go", index: 2 });

  const skipped = api.queueStepPlan(Object.assign({}, base, { index: 0, delta: 1, manual: true, unavailable: ["b", "c"] }));
  assert.equal(skipped.index, 3);

  const back = api.queueStepPlan(Object.assign({}, base, { index: 3, delta: -1, manual: true, unavailable: ["c"] }));
  assert.equal(back.index, 1);

  const stopped = api.queueStepPlan({ ids, index: 3, delta: 1, manual: true, unavailable: [], playAll: true, advance: true });
  assert.equal(stopped.action, "stop");

  const held = api.queueStepPlan({ ids, index: 0, delta: 1, manual: false, playAll: true, advance: false, autoplay: true });
  assert.equal(held.action, "stay");

  const normal = api.queueStepPlan({ ids, index: 0, delta: 1, manual: false, playAll: false, autoplay: true, unavailable: [] });
  assert.equal(normal.action, "go");

  assert.equal(api.positionLabel(2, 12), "3 of 12");
  assert.equal(api.positionLabel(0, 1), "");
  assert.equal(api.postLooksUnavailable("This Post was deleted by the Post author."), true);
  assert.equal(api.postLooksUnavailable("A normal caption"), false);
});

test("the sleep timer remembers a duration, fades out, and does not resume after a reload", () => {
  assert.equal(api.sleepChoicePlan(30), "30");
  assert.equal(api.sleepChoicePlan("30"), "30");
  assert.equal(api.sleepChoicePlan("end"), "end");
  assert.equal(api.sleepChoicePlan("nope"), "off");

  const started = Date.parse("2026-12-13T21:00:00Z");
  const running = api.sleepButtonView({ active: true, running: "30", deadline: started + 30 * 60 * 1000, now: started });
  assert.equal(running.label, "30:00");
  assert.equal(running.title, "Sleep timer, 30:00 left");
  assert.equal(running.fired, false);

  const done = api.sleepButtonView({ active: true, running: "15", deadline: started, now: started + 1000 });
  assert.equal(done.fired, true);

  const end = api.sleepButtonView({ active: true, running: "end", now: started });
  assert.equal(end.label, "End");
  assert.equal(end.title, "Sleep timer, end of this video");

  const idle = api.sleepButtonView({ active: false, running: "30", deadline: started, now: started });
  assert.equal(idle.active, false);
  assert.equal(idle.label, "");

  assert.equal(api.sleepShouldStartFade({ active: true, choice: "30", remainingMs: 0 }), true);
  assert.equal(api.sleepShouldStartFade({ active: true, choice: "30", remainingMs: 5000 }), false);
  assert.equal(api.sleepShouldStartFade({ active: true, choice: "end", ended: true }), true);
  assert.equal(api.sleepShouldStartFade({ active: true, choice: "end", duration: 100, currentTime: 91 }), true);
  assert.equal(api.sleepShouldStartFade({ active: true, choice: "end", duration: 100, currentTime: 20 }), false);
  assert.equal(api.sleepShouldStartFade({ active: true, fading: true, choice: "30", remainingMs: 0 }), false);

  const begin = api.sleepFadePlan({ now: 0, startedAt: 0, fromVolume: 1, durationMs: 10000 });
  assert.equal(begin.volume, 1);
  assert.equal(begin.done, false);
  const mid = api.sleepFadePlan({ now: 5000, startedAt: 0, fromVolume: 1, durationMs: 10000 });
  assert.ok(Math.abs(mid.volume - 0.5) < 0.001);
  const faded = api.sleepFadePlan({ now: 10000, startedAt: 0, fromVolume: 0.8, durationMs: 10000 });
  assert.equal(faded.volume, 0);
  assert.equal(faded.pause, true);
  assert.equal(faded.stopPlayback, true);

  assert.deepEqual(api.sleepHandoffPlan({ handoff: true, active: true, choice: "45", deadline: 99 }), {
    resume: true, choice: "45", deadline: 99
  });
  assert.equal(api.sleepHandoffPlan({ handoff: false, active: true, choice: "45", deadline: 99 }).resume, false);
  assert.equal(api.sleepHandoffPlan(null).resume, false);
});
